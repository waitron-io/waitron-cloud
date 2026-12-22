import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {text} from 'node:stream/consumers';
import {Pool} from 'pg';
import {migrationNames,normaliseEmail,transaction} from '@waitron-cloud/registration';
import {isUuid} from './manifest.ts';
import {blockMenu,liftMenuBlock,listMenuBlocks,parseMenuBlock} from './menu-block.ts';

let pool:Pool|undefined,result:unknown,failure:string|undefined;
const failed='Menu block failed; check the command, its input, the current blocks, the database and migrations';
try{
 const [mode,venueId,...extra]=process.argv.slice(2);
 if(extra.length||(venueId!==undefined&&!isUuid(venueId))
  ||!(mode==='block'?venueId===undefined:mode==='lift'?venueId!==undefined:mode==='list'))throw new Error();
 if(mode==='block'&&!normaliseEmail(process.env.CLOUD_CONTACT_EMAIL)){
  failure='Menu block failed; set CLOUD_CONTACT_EMAIL to a valid email address';
  throw new Error();
 }
 const connection=new URL(process.env.DATABASE_URL??'');
 if(!['postgres:','postgresql:'].includes(connection.protocol)||!connection.hostname)throw new Error();
 // The reasons come from standard input so they reach neither shell history nor the process list.
 const input=mode==='block'?parseMenuBlock(JSON.parse(await text(process.stdin))):undefined;
 // Bound cumulative transaction waits as well as each individual statement.
 connection.searchParams.set('options',`${connection.searchParams.get('options')??''} -c statement_timeout=10000 -c transaction_timeout=10000`);
 pool=new Pool({connectionString:connection.href,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
 pool.on('error',()=>{failure??=failed;});
 const {rows}=await pool.query<{name:string;digest:string}>('SELECT name,digest FROM schema_migrations');
 if(rows.length!==migrationNames.length)throw new Error();
 for(const name of migrationNames){
  const digest=createHash('sha256').update(await readFile(new URL(`../../registration/migrations/${name}`,import.meta.url))).digest('hex');
  if(!rows.some(row=>row.name===name&&row.digest===digest))throw new Error();
 }
 if(input)result=await transaction(pool,client=>blockMenu(client,input));
 else if(mode==='lift')result=await transaction(pool,client=>liftMenuBlock(client,venueId!));
 else{
  const blocks=await listMenuBlocks(pool,venueId);
  result={current:blocks.filter(block=>!block.liftedAt),past:blocks.filter(block=>block.liftedAt)};
 }
}catch{failure??=failed;}
finally{try{await pool?.end();}catch{failure??=failed;}}
if(failure){
 console.error(failure);
 process.exitCode=1;
}else console.log(JSON.stringify(result,null,1));
