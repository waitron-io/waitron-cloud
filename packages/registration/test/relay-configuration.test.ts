import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {InstallationStore} from '../src/installations.ts';
import {switchPreparationVenue} from '../src/pairing.ts';
import {RelayControl} from '../src/relay-control.ts';
import {applySesFeedback} from '../src/ses-feedback-store.ts';
import {transaction} from '../src/transaction.ts';
import {keys} from './fixtures/mail-attempt.ts';
import {seedRelayProviderHistory} from './fixtures/paid-history.ts';
import {emailOff,emailOn,handOver,type Box} from './fixtures/relay-connection.ts';
import {fixture} from './fixtures/relay-worker.ts';

const refused={name:'RelayError',code:'grant_unavailable'};

async function setup(t:test.TestContext,sending=true){
 const f=await fixture();t.after(()=>f.close());
 // No price plan and no published allowance anywhere in this file.
 const store=new InstallationStore(f.pool,f.issuer,'http://localhost',undefined,'existing',sending);
 const signed=(box:Box,body:object={})=>box.proof('configuration',{servicesVersion:2,...body});
 const ask=async(box:Box,body?:object)=>(await store.execute('configuration',signed(box,body))).emailRelay;
 async function box(live=false,previous?:Box){
  const made=await f.venue(previous,live);
  await f.pool.query('UPDATE installations SET management_origin=NULL WHERE id=$1',[made.installation]);
  return made;
 }
 const address=async(of:Box)=>(await f.pool.query('SELECT management_origin FROM installations WHERE id=$1',[of.installation])).rows[0].management_origin;
 return {f,store,signed,ask,box,address};
}

for(const live of [false,true]){
 const kind=live?'live':'practice';
 test(`a ${kind} box that states its address sends, and a repeated question cannot bring an old address back`,async t=>{
  const c=await setup(t),box=await c.box(live);
  assert.deepEqual(await c.ask(box),emailOff(box.installation));
  await assert.rejects(box.submit(),refused);
  const first=c.signed(box,{managementOrigin:'https://192.168.10.10:3000'});
  const answer=await c.store.execute('configuration',first);
  assert.deepEqual(answer.emailRelay,emailOn(box.installation));
  assert.equal(Object.hasOwn(answer,'staffEmailApproval'),false);
  await box.submit();
  await c.ask(box,{managementOrigin:'https://waitron.local:3000'});
  await c.store.execute('configuration',first);
  assert.equal(await c.address(box),'https://waitron.local:3000');
 });
 test(`a ${kind} box at an address Cloud cannot use hears that email is off until it states a usable one`,async t=>{
  const c=await setup(t),box=await c.box(live);
  for(const managementOrigin of ['https://cafe.example.test','http://192.168.10.10','https://waitron.local/path','waitron']){
   assert.deepEqual(await c.ask(box,{managementOrigin}),emailOff(box.installation),managementOrigin);
   assert.equal(await c.address(box),null,managementOrigin);
  }
  await assert.rejects(box.submit(),refused);
  await assert.rejects(c.ask(box,{resumePaidMail:randomUUID()}),{code:'permission_denied'});
  await assert.rejects(c.ask(box,{managementOrigin:7}),{code:'invalid_proof'});
  await c.ask(box,{managementOrigin:'https://waitron.local'});
  assert.deepEqual(await c.ask(box,{managementOrigin:'https://cafe.example.test'}),emailOn(box.installation));
  assert.equal(await c.address(box),'https://waitron.local');
  await box.submit();
  await assert.rejects(box.submit({class:'invitation',dashboardOrigin:'https://cafe.example.test'}),{code:'invalid_message'});
  await box.submit({class:'invitation',dashboardOrigin:'https://waitron.local'});
 });
 test(`a ${kind} box may ask what could not be delivered and resume its paused mail, with no price plan`,async t=>{
  const c=await setup(t),box=await c.box(live);
  await c.ask(box,{managementOrigin:'https://waitron.local'});
  assert.deepEqual(await c.ask(box,{paidMailFailures:true}),{...emailOn(box.installation),paidFailures:{entries:[],olderCount:0}});
  await assert.rejects(c.ask(box,{resumePaidMail:randomUUID()}),{code:'conflict'});
  const {rows:[{pause_id}]}=await c.f.pool.query(`INSERT INTO paid_mail_pauses(pause_id,venue_id,reason,operator_required,paused_at)
   VALUES($1,$2,'hard_bounce',false,clock_timestamp()) RETURNING pause_id`,[randomUUID(),box.grant.venueId]);
  assert.deepEqual((await c.ask(box))?.paidPause,{pauseId:pause_id,operatorRequired:false});
  assert.deepEqual(await c.ask(box,{resumePaidMail:pause_id}),emailOn(box.installation));
 });
}

test('the operator’s stop turns the answer off until sending resumes',async t=>{
 const c=await setup(t),box=await c.box(),control=new RelayControl(c.f.pool);
 await control.stop();
 const off=emailOff(box.installation);
 assert.deepEqual(await c.ask(box),off);
 await assert.rejects(box.submit(),{code:'relay_disabled'});
 assert.deepEqual(await c.ask(box,{managementOrigin:'https://waitron.local'}),off);
 await assert.rejects(c.ask(box,{resumePaidMail:randomUUID()}),{code:'permission_denied'});
 await control.resume();
 assert.deepEqual(await c.ask(box),emailOn(box.installation));
});

test('a Cloud with nothing set up to send answers no grant and takes no question about delivery',async t=>{
 const c=await setup(t,false),box=await c.box();
 for(const body of [{},{managementOrigin:'https://waitron.local'}])assert.deepEqual(await c.ask(box,body),{version:1,grant:null});
 for(const body of [{paidMailFailures:true},{resumePaidMail:randomUUID()}])await assert.rejects(c.ask(box,body),{code:'invalid_proof'});
});

test('a new owner changes neither the answer nor the saved address',async t=>{
 const c=await setup(t),box=await c.box(),next=(await c.box()).account;
 await c.ask(box,{managementOrigin:'https://waitron.local'});
 await transaction(c.f.pool,client=>handOver(client,box,next));
 assert.deepEqual(await c.ask(box),emailOn(box.installation));
 assert.equal(await c.address(box),'https://waitron.local');
 await box.submit();
});

/** Sends one paid email from the box, whose recipient then complains. */
async function complaints({f}:Awaited<ReturnType<typeof setup>>,box:Box){
 const {rows:[{legal_business_id:businessId}]}=await f.pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[box.grant.venueId]);
 const send=await seedRelayProviderHistory(f.pool,{accountId:box.account,organisationId:box.organisation,businessId,venueId:box.grant.venueId,installationId:box.installation},'2099-01-01T00:00:00.000Z');
 return async()=>{
  const {message,queue,feedback:{config,event}}=await send(true,new Date().toISOString(),randomBytes(32).toString('base64url'));
  await queue();
  return {message,complain:()=>applySesFeedback(f.pool,config,keys,{...event,kind:'complaint',snsId:randomUUID(),eventId:randomUUID(),eventTime:new Date().toISOString()},
   transaction,{paidMailComplaintMinimum:2})};
 };
}

test('a replacement box keeps the pause and the failed emails, and a live box starts with neither',async t=>{
 const c=await setup(t),box=await c.box(),email=await complaints(c,box);
 await c.ask(box,{managementOrigin:'https://waitron.local'});
 const [first,second,late]=[await email(),await email(),await email()];
 for(const sent of [first,second])assert.equal(await sent.complain(),'applied');
 const heard=async(from:Box)=>{const reply=await c.ask(from,{paidMailFailures:true});return {pause:reply?.paidPause,failed:reply?.paidFailures?.entries.map(entry=>entry.messageId).sort()};};
 const before=await heard(box);
 assert.equal(before.pause?.operatorRequired,false);
 assert.deepEqual(before.failed,[first.message,second.message].sort());

 const replacement=await c.box(false,box);
 assert.deepEqual(await heard(replacement),{...before,pause:undefined});
 await assert.rejects(c.ask(replacement,{resumePaidMail:before.pause!.pauseId}),{code:'permission_denied'});
 await c.ask(replacement,{managementOrigin:'https://waitron.local'});
 assert.deepEqual(await heard(replacement),before);

 const live=await c.f.venue(replacement,true);
 assert.deepEqual(await heard(live),{pause:undefined,failed:[]});
 await assert.rejects(c.ask(live,{resumePaidMail:before.pause!.pauseId}),{code:'conflict'});
 assert.equal(await late.complain(),'applied');
 assert.deepEqual(await heard(live),{pause:undefined,failed:[]});
 const own=await(await complaints(c,live))();
 assert.equal(await own.complain(),'applied');
 assert.deepEqual(await heard(live),{pause:undefined,failed:[own.message]});
});

test('a complaint read while the restaurant goes live pauses nothing',async t=>{
 const c=await setup(t),box=await c.box(),email=await complaints(c,box),venueId=box.grant.venueId;
 const first=await email(),second=await email();
 await first.complain();
 await c.f.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[venueId]);
 const holder=await c.f.pool.connect();
 try{
  await holder.query('BEGIN');
  await switchPreparationVenue(holder,{accountId:box.account,venueId,sourceInstallationId:box.installation,publicKey:randomUUID()},async()=>{});
  const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
  const pending=second.complain();pending.catch(()=>{});
  for(const end=Date.now()+4000;;await delay(10)){
   if((await c.f.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount)break;
   assert.ok(Date.now()<end,'the complaint waits for the switch');
  }
  await holder.query('COMMIT');
  assert.equal(await pending,'applied');
 }finally{await holder.query('ROLLBACK');holder.release();}
 assert.deepEqual((await c.f.pool.query('SELECT reason FROM paid_mail_pauses')).rows,[]);
});
