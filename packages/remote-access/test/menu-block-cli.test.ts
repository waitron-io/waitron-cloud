import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {after,before,test} from 'node:test';
import {guestMenuFixture,registerGuestMenuInstallation} from './fixtures/guest-menu.ts';

const failure='Menu block failed; check the command, its input, the current blocks, the database and migrations\n';
const contactFailure='Menu block failed; set CLOUD_CONTACT_EMAIL to a valid email address\n';
const secret='private-menu-block-sentinel';
const law={ground:'law',rule:'Synthetic law, article 1',facts:`${secret} facts`,explanation:'Synthetic article 1 forbids it.',reportLed:true};
const reasons={...law,ground:'order',rule:'Synthetic authority, order 1/2026, 21 December 2026',reportLed:false,scope:'Spain',challenge:'Appeal to the synthetic court.'};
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
  {env:{...process.env,NODE_ENV:'production',DATABASE_URL:connection,CLOUD_CONTACT_EMAIL:'contact@example.test',...env},stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';
 child.stdout.on('data',data=>{stdout+=data;});child.stderr.on('data',data=>{stderr+=data;});
 // A refused command can exit before it reads its input.
 child.stdin.on('error',()=>{});child.stdin.end(input);
 const code=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 return {code,stdout,stderr};
}
const refused=(stderr=failure)=>({code:1,stdout:'',stderr});
const rows=async()=>(await f.db.pool.query('SELECT id FROM menu_blocks')).rowCount;

for(const [name,given,empty] of [['a production venue',law,{scope:null,challenge:null}],['a demo',reasons,{}]] as const)
 test(`the operator blocks, lists and lifts ${name}`,async()=>{
  const {venueId}=await registerGuestMenuInstallation(f.db.pool,f.owner,name==='a demo'?'test':'production');
  if(name==='a demo')await f.db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[venueId,f.owner.accountId]);
  const input=JSON.stringify({venueId,...given});
  const placed=await run(['block'],input);
  assert.equal(placed.code,0,placed.stderr);
  const value=JSON.parse(placed.stdout);
  assert.deepEqual({...value,id:'',createdAt:''},{id:'',venueId,...given,...empty,createdAt:'',liftedAt:null});
  assert.deepEqual(await run(['block'],input),refused(),'a second block is refused');
  assert.deepEqual(JSON.parse((await run(['list',venueId])).stdout),{current:[value],past:[]});
  const lifted=await run(['lift',venueId],'',{CLOUD_CONTACT_EMAIL:undefined});
  assert.equal(lifted.code,0,lifted.stderr);
  const past=JSON.parse(lifted.stdout);
  assert.equal(past.id,value.id);assert.ok(past.liftedAt);
  assert.deepEqual(await run(['lift',venueId]),refused());
  const all=JSON.parse((await run(['list'],'',{CLOUD_CONTACT_EMAIL:undefined})).stdout);
  assert.deepEqual(all.past.find((row:{id:string})=>row.id===value.id),past);
 });

test('a block without a valid contact address is refused by name and records nothing',async()=>{
 const count=await rows(),input=JSON.stringify({venueId:f.venueId,...reasons});
 await Promise.all([undefined,'','not-an-address',secret].map(async value=>
  assert.deepEqual(await run(['block'],input,{CLOUD_CONTACT_EMAIL:value}),refused(contactFailure))));
 assert.equal(await rows(),count);
});

test('malformed commands and input fail with one fixed line and record nothing',async()=>{
 const count=await rows(),input={venueId:f.venueId,...reasons},{scope:_,...incomplete}=input;
 const texts=['',secret,'null',JSON.stringify(incomplete),JSON.stringify({...input,rule:' '}),JSON.stringify({...input,extra:secret}),JSON.stringify({...input,venueId:randomUUID()}),JSON.stringify({...input,ground:'terms'})];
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
