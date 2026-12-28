import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {RemoteAccessStore} from '../src/placement.ts';
import {randomBytes,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {after,before,test} from 'node:test';
import {transaction} from '@waitron-cloud/registration';
import {guestMenuFixture,registerGuestMenuInstallation} from './fixtures/guest-menu.ts';

const failure='Menu block failed; check the command, its input, the current blocks, the database and migrations\n';
const contactFailure='Menu block failed; set CLOUD_CONTACT_EMAIL to a valid email address\n';
const secret='private-menu-block-sentinel';
const law={ground:'law',rule:'Synthetic law, article 1',facts:`${secret} facts`,explanation:'Synthetic article 1 forbids it.',reportLed:true};
const reasons={ground:'order',explanation:law.explanation,reportLed:false,authority:'Synthetic authority',orderReference:'1/2026',orderDate:'2026-12-21',scope:'Spain',challenge:'Appeal to the synthetic court.'};
let f:Awaited<ReturnType<typeof guestMenuFixture>>,connection:string;
before(async()=>{
 f=await guestMenuFixture(undefined,'production');
 const url=new URL(f.db.pool.options.connectionString!);
 // The child reads its settings only from this address, so it must name the test's schema.
 if(f.db.pool.options.options)url.searchParams.set('options',f.db.pool.options.options);
 connection=url.href;
});
after(async()=>f?.db.close());

async function run(args:string[],input='',env:Record<string,string|undefined>={}){
 const child=spawn(process.execPath,[fileURLToPath(new URL('../src/menu-block-cli.ts',import.meta.url)),...args],
  {env:{...process.env,NODE_ENV:'production',DATABASE_URL:connection,CLOUD_CONTACT_EMAIL:'contact@example.test',CLOUD_EMAIL_KEYS:JSON.stringify(f.db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test',CLOUD_OPERATOR_ACCOUNT_ID:'',...env},stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';
 child.stdout.on('data',data=>{stdout+=data;});child.stderr.on('data',data=>{stderr+=data;});
 // A refused command can exit before it reads its input.
 child.stdin.on('error',()=>{});child.stdin.end(input);
 const code=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 return {code,stdout,stderr};
}
const refused=(stderr=failure)=>({code:1,stdout:'',stderr});
const {scope:_scope,...unlimited}=reasons;
const rows=async()=>(await f.db.pool.query('SELECT id FROM menu_blocks')).rowCount;

for(const [name,given,empty] of [['a production venue',law,{authority:null,orderReference:null,orderDate:null,scope:null,challenge:null}],['a demo',reasons,{rule:null,facts:null}],
 ['a venue under an order with no limit of place',unlimited,{rule:null,facts:null,scope:null}]] as const)
 test(`the operator blocks, lists and lifts ${name}`,async()=>{
  const {venueId}=await registerGuestMenuInstallation(f.db.pool,f.owner,name==='a demo'?'test':'production');
  if(name==='a demo')await f.db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[venueId,f.owner.accountId]);
  const input=JSON.stringify({venueId,...given});
  const placed=await run(['block'],input);
  assert.equal(placed.code,0,placed.stderr);
  const value=JSON.parse(placed.stdout);
  assert.deepEqual({...value,id:'',createdAt:''},{id:'',venueId,...given,...empty,createdAt:'',liftedAt:null,ownerEmail:'waiting'});
  assert.deepEqual(await run(['block'],input),refused(),'a second block is refused');
  assert.deepEqual(JSON.parse((await run(['list',venueId])).stdout),{current:[value],past:[]});
  const lifted=await run(['lift',venueId],'',{CLOUD_CONTACT_EMAIL:undefined,CLOUD_EMAIL_KEYS:undefined});
  assert.equal(lifted.code,0,lifted.stderr);
  const past=JSON.parse(lifted.stdout);
  assert.equal(past.id,value.id);assert.ok(past.liftedAt);
  assert.deepEqual(await run(['lift',venueId]),refused());
  const all=JSON.parse((await run(['list'],'',{CLOUD_CONTACT_EMAIL:undefined})).stdout);
  assert.deepEqual(all.past.find((row:{id:string})=>row.id===value.id),past);
 });

test('the block, its email and the operator to alert are saved together, and list follows the email',async()=>{
 const {venueId}=await registerGuestMenuInstallation(f.db.pool,f.owner,'production');
 const placed=JSON.parse((await run(['block'],JSON.stringify({venueId,...reasons}),{CLOUD_OPERATOR_ACCOUNT_ID:f.owner.accountId})).stdout);
 const {rows:[mail]}=await f.db.pool.query('SELECT * FROM menu_block_emails m JOIN email_outbox e ON e.id=m.outbox_id WHERE m.block_id=$1',[placed.id]);
 assert.equal(mail.alert_account_id,f.owner.accountId);
 const message=f.db.outbox.open(mail);
 assert.ok('contactEmail' in message&&message.contactEmail==='contact@example.test');
 await f.db.pool.query("UPDATE email_outbox SET status='failed',payload=NULL,key_id=NULL,finished_at=clock_timestamp() WHERE id=$1",[mail.id]);
 assert.equal(JSON.parse((await run(['list',venueId])).stdout).current[0].ownerEmail,'failed');
});

test('reports lists what has not reached us, without the text, and needs no email settings',async()=>{
 const message={email:'contact@example.test',form:'report',address:`https://${secret}.example.test/`,text:secret,childAbuse:false,name:secret,from:'guest@example.test',sentAt:new Date().toISOString()} as const;
 const ids:string[]=[];
 for(const form of ['report','contact','report'] as const){
  await transaction(f.db.pool,client=>f.db.outbox.enqueueContactMessage(client,form==='report'?message:{...message,form,address:null,name:null}));
  ids.push((await f.db.pool.query('SELECT outbox_id FROM contact_messages WHERE outbox_id<>ALL($1::uuid[])',[ids])).rows[0].outbox_id);
 }
 const settle=(id:string,status:string)=>f.db.pool.query('UPDATE email_outbox SET status=$2,payload=NULL,key_id=NULL,finished_at=clock_timestamp() WHERE id=$1',[id,status]);
 await settle(ids[1]!,'expired');await settle(ids[2]!,'sent');
 const {code,stdout,stderr}=await run(['reports'],'',{CLOUD_CONTACT_EMAIL:undefined,CLOUD_EMAIL_KEYS:undefined});
 assert.equal(code,0,stderr);
 const list=JSON.parse(stdout) as {sentAt:string}[];
 assert.deepEqual(list,[{form:'report',sentAt:list[0]!.sentAt,outcome:'waiting'},{form:'contact',sentAt:list[1]!.sentAt,outcome:'failed'}]);
 assert.deepEqual(await run(['reports',f.venueId]),refused());
});

test('a venue without an owner is blocked, and the output says nobody was emailed',async()=>{
 const {venueId}=await registerGuestMenuInstallation(f.db.pool,f.owner,'production');
 await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
 try{
  const value=JSON.parse((await run(['block'],JSON.stringify({venueId,...reasons}))).stdout);
  assert.deepEqual([value.venueId,value.ownerEmail,value.warning],
   [venueId,null,'The menu is blocked, but the venue has no owner to email. Send the reasons another way.']);
 }finally{await f.db.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.owner.accountId]);}
});

async function withoutEmailState(args:string[],input=''){
 await f.db.pool.query('ALTER TABLE email_outbox RENAME COLUMN status TO unreadable_status');
 try{return await run(args,input);}
 finally{await f.db.pool.query('ALTER TABLE email_outbox RENAME COLUMN unreadable_status TO status');}
}

test('a block whose email state cannot be read is refused and records nothing',async()=>{
 const {venueId}=await registerGuestMenuInstallation(f.db.pool,f.owner,'production'),count=await rows();
 const block=await withoutEmailState(['block'],JSON.stringify({venueId,...reasons}));
 assert.equal(await rows(),count);
 assert.deepEqual(block,refused());
});

test('a lift whose email state cannot be read is refused and the block stands',async()=>{
 const {venueId}=await registerGuestMenuInstallation(f.db.pool,f.owner,'production');
 const placed=await run(['block'],JSON.stringify({venueId,...reasons}));
 assert.equal(placed.code,0,placed.stderr);
 const lift=await withoutEmailState(['lift',venueId]);
 assert.deepEqual(JSON.parse((await run(['list',venueId])).stdout),{current:[JSON.parse(placed.stdout)],past:[]});
 assert.deepEqual(lift,refused());
});

test('a connection that fails after the block is saved does not report a failure',async()=>{
 const {venueId}=await registerGuestMenuInstallation(f.db.pool,f.owner,'production');
 const broken=`import {createRequire} from 'node:module';const {Pool}=createRequire(${JSON.stringify(import.meta.url)})('pg'),{end}=Pool.prototype;
  Pool.prototype.end=async function(){this.emit('error',new Error('late'));await end.call(this);throw new Error('late');};`;
 const placed=await run(['block'],JSON.stringify({venueId,...reasons}),{NODE_OPTIONS:`--import=data:text/javascript,${encodeURIComponent(broken)}`});
 assert.deepEqual([placed.code,placed.stderr],[0,'']);
 assert.equal(JSON.parse(placed.stdout).venueId,venueId);
});

test('a block without usable email settings is refused by name and records nothing',async()=>{
 const count=await rows(),input=JSON.stringify({venueId:f.venueId,...reasons});
 const pair='CLOUD_EMAIL_KEYS and CLOUD_EMAIL_ACTIVE_KEY_ID to a matching set of keys';
 await Promise.all(([
  [{CLOUD_EMAIL_KEYS:undefined},'CLOUD_EMAIL_KEYS'],[{CLOUD_EMAIL_ACTIVE_KEY_ID:''},'CLOUD_EMAIL_ACTIVE_KEY_ID'],
  [{CLOUD_EMAIL_KEYS:secret},pair],[{CLOUD_EMAIL_ACTIVE_KEY_ID:secret},pair],
  [{CLOUD_OPERATOR_ACCOUNT_ID:secret},'CLOUD_OPERATOR_ACCOUNT_ID to a lowercase account UUID, or leave it empty'],
 ] as const).map(async([env,setting])=>assert.deepEqual(await run(['block'],input,env),refused(`Menu block failed; set ${setting}\n`))));
 assert.equal(await rows(),count);
});

test('a block without a valid contact address is refused by name and records nothing',async()=>{
 const count=await rows(),input=JSON.stringify({venueId:f.venueId,...reasons});
 await Promise.all([undefined,'','not-an-address',secret].map(async value=>
  assert.deepEqual(await run(['block'],input,{CLOUD_CONTACT_EMAIL:value}),refused(contactFailure))));
 assert.equal(await rows(),count);
});

test('malformed commands and input fail with one fixed line and record nothing',async()=>{
 const count=await rows(),input={venueId:f.venueId,...reasons},{challenge:_,...incomplete}=input;
 const texts=['',secret,'null',JSON.stringify(incomplete),JSON.stringify({...input,authority:' '}),JSON.stringify({...input,extra:secret}),JSON.stringify({...input,venueId:randomUUID()}),JSON.stringify({...input,ground:'terms'}),JSON.stringify({...input,facts:law.facts}),JSON.stringify({...input,rule:law.rule}),JSON.stringify({...input,orderDate:'2026-02-30'})];
 await Promise.all(texts.map(async text=>assert.deepEqual(await run(['block'],text),refused(),text)));
 const commands=[[],['stop'],['block',f.venueId],['lift'],['lift',secret],['lift',f.venueId,'extra'],['list',secret],['list',f.venueId,'extra']];
 await Promise.all(commands.map(async args=>assert.deepEqual(await run(args,JSON.stringify(input)),refused(),args.join(' '))));
 assert.equal(await rows(),count);
});

test('a missing or unreachable database and a changed migration are refused without leaks',async()=>{
 const input=JSON.stringify({venueId:f.venueId,...reasons}),count=await rows();
 await Promise.all([undefined,'',secret,`https://user:${secret}@127.0.0.1/db`,`postgres://user:${secret}@127.0.0.1:1/db`].map(async value=>
  assert.deepEqual(await run(['block'],input,{DATABASE_URL:value}),refused())));
 const {rows:[last]}=await f.db.pool.query('SELECT name,digest FROM schema_migrations ORDER BY name DESC LIMIT 1');
 await f.db.pool.query("UPDATE schema_migrations SET digest='changed' WHERE name=$1",[last.name]);
 try{assert.deepEqual(await run(['block'],input),refused());}
 finally{await f.db.pool.query('UPDATE schema_migrations SET digest=$2 WHERE name=$1',[last.name,last.digest]);}
 assert.equal(await rows(),count);
});

test('disabling a disputed name keeps it reserved and restores the printed address without blocking the menu',async()=>{
 const {pool}=f.db,{venueId,installationId}=f;
 const cellId=randomUUID(),remote=new RemoteAccessStore(pool),key=()=>randomBytes(32).toString('base64');
 await remote.createCell({id:cellId,country:'ES',provider:'aws',environment:'production',suffix:'names.example.test',
  subnet:49,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const {publicHostname:generated}=await remote.provision(installationId,cellId,key());
 const hostname='north.names.example.test',reason='This address is disputed.',args=['disable-name',venueId];
 await pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)',[venueId,hostname]);
 await pool.query(`UPDATE installation_services SET state='ready',configuration=configuration || jsonb_build_object(
  'publicHostname',$2::text,'publicHostnames',ARRAY[$3::text,$2::text]) WHERE installation_id=$1 AND service='remote_access'`,
  [installationId,hostname,generated]);
 await assert.rejects(remote.createCell({id:randomUUID(),country:'ES',provider:'aws',environment:'production',
  suffix:'other.example.test',subnet:50,publicKey:key(),endpoint:hostname+':51820'}),/hostname_conflict/);
 const input=JSON.stringify({hostname,reason}),count=await rows();
 assert.deepEqual(await run(args,input,{CLOUD_CONTACT_EMAIL:''}),refused(contactFailure));
 assert.deepEqual(await run(args,JSON.stringify({hostname:generated,reason})),refused());
 assert.deepEqual(await run(args,JSON.stringify({hostname,reason:' '})),refused());
 const reply=await transaction(pool,async client=>{
  await client.query('SELECT id FROM venues WHERE id=$1 FOR KEY SHARE',[venueId]);
  const url=new URL(connection);
  url.searchParams.set('options',(url.searchParams.get('options')??'')+' -c lock_timeout=1500');
  return run(args,input,{DATABASE_URL:url.href});
 });
 assert.equal(reply.code,0,reply.stderr);
 const claim=(await pool.query('SELECT * FROM venue_names WHERE venue_id=$1',[venueId])).rows[0];
 assert.equal(claim.hostname,hostname);
 assert.equal(claim.reason,reason);
 assert.ok(claim.disabled_at instanceof Date);
 const {state,configuration}=(await pool.query("SELECT state,configuration FROM installation_services WHERE installation_id=$1 AND service='remote_access'",[installationId])).rows[0];
 assert.equal(state,'ready');
 assert.equal(configuration.publicHostname,generated);
 assert.equal(configuration.publicHostnames,undefined);
 assert.equal(await rows(),count);
 assert.deepEqual(await run(args,input),refused());
});
