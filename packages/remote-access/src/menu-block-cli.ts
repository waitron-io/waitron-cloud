import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {text} from 'node:stream/consumers';
import {Pool,type PoolClient} from 'pg';
import {EmailOutbox,migrationNames,normaliseEmail,transaction} from '@waitron-cloud/registration';
import {isUuid} from './manifest.ts';
import {blockMenuAndEmailOwner,liftMenuBlock,listMenuBlocks,menuBlockOwnerEmails,parseMenuBlock,type MenuBlock} from './menu-block.ts';

/** Refuses with the setting's name, never its value. */
function refuse(setting:string):never{failure=`Menu block failed; set ${setting}`;throw new Error();}

function blockSettings(env:NodeJS.ProcessEnv){
 const contactEmail=normaliseEmail(env.CLOUD_CONTACT_EMAIL)??refuse('CLOUD_CONTACT_EMAIL to a valid email address');
 const operatorAccountId=env.CLOUD_OPERATOR_ACCOUNT_ID||undefined;
 if(operatorAccountId&&!isUuid(operatorAccountId))refuse('CLOUD_OPERATOR_ACCOUNT_ID to a lowercase account UUID, or leave it empty');
 for(const name of ['CLOUD_EMAIL_KEYS','CLOUD_EMAIL_ACTIVE_KEY_ID'])if(!env[name])refuse(name);
 try{
  return {contactEmail,operatorAccountId,outbox:new EmailOutbox({activeKeyId:env.CLOUD_EMAIL_ACTIVE_KEY_ID!,keys:JSON.parse(env.CLOUD_EMAIL_KEYS!)})};
 }catch{return refuse('CLOUD_EMAIL_KEYS and CLOUD_EMAIL_ACTIVE_KEY_ID to a matching set of keys');}
}

let pool:Pool|undefined,result:unknown,failure:string|undefined;
const failed='Menu block failed; check the command, its input, the current blocks, the database and migrations';
try{
 const [mode,venueId,...extra]=process.argv.slice(2);
 if(extra.length||(venueId!==undefined&&!isUuid(venueId))
  ||!(mode==='block'?venueId===undefined:mode==='lift'?venueId!==undefined:mode==='reports'?venueId===undefined:mode==='list'))throw new Error();
 const settings=mode==='block'?blockSettings(process.env):undefined;
 const connection=new URL(process.env.DATABASE_URL??'');
 if(!['postgres:','postgresql:'].includes(connection.protocol)||!connection.hostname)throw new Error();
 // The reasons come from standard input so they reach neither shell history nor the process list.
 const input=mode==='block'?parseMenuBlock(JSON.parse(await text(process.stdin))):undefined;
 // Bound cumulative transaction waits as well as each individual statement.
 connection.searchParams.set('options',`${connection.searchParams.get('options')??''} -c statement_timeout=10000 -c transaction_timeout=10000`);
 pool=new Pool({connectionString:connection.href,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
 // The outcome comes from the queries: a connection lost after a commit must not report a failure.
 pool.on('error',()=>{});
 const {rows}=await pool.query<{name:string;digest:string}>('SELECT name,digest FROM schema_migrations');
 if(rows.length!==migrationNames.length)throw new Error();
 for(const name of migrationNames){
  const digest=createHash('sha256').update(await readFile(new URL(`../../registration/migrations/${name}`,import.meta.url))).digest('hex');
  if(!rows.some(row=>row.name===name&&row.digest===digest))throw new Error();
 }
 const withEmails=async(client:Pool|PoolClient,blocks:MenuBlock[])=>{
  const emails=await menuBlockOwnerEmails(client,blocks.map(block=>block.id));
  return blocks.map(block=>({...block,ownerEmail:emails.get(block.id)??null}));
 };
 if(input&&settings){
  const {outbox,...options}=settings;
  const [placed]=await transaction(pool,async client=>withEmails(client,[await blockMenuAndEmailOwner(client,outbox,input,options)]));
  result=placed!.ownerEmail?placed:{...placed,warning:'The menu is blocked, but the venue has no owner to email. Send the reasons another way.'};
 }else if(mode==='lift')[result]=await transaction(pool,async client=>withEmails(client,[await liftMenuBlock(client,venueId!)]));
 else if(mode==='reports')result=(await pool.query(`SELECT m.form,e.created_at AS "sentAt",CASE WHEN e.status IN ('pending','processing') THEN 'waiting' ELSE 'failed' END AS outcome
  FROM contact_messages m JOIN email_outbox e ON e.id=m.outbox_id WHERE e.status<>'sent' ORDER BY e.created_at,e.id`)).rows;
 else{
  const blocks=await withEmails(pool,await listMenuBlocks(pool,venueId));
  result={current:blocks.filter(block=>!block.liftedAt),past:blocks.filter(block=>block.liftedAt)};
 }
}catch{failure??=failed;}
finally{await pool?.end().catch(()=>{});}
if(failure){
 console.error(failure);
 process.exitCode=1;
}else console.log(JSON.stringify(result,null,1));
