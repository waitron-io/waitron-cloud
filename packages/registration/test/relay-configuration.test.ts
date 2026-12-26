import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {InstallationStore} from '../src/installations.ts';
import {RelayControl} from '../src/relay-control.ts';
import {transaction} from '../src/transaction.ts';
import {handOver,type Box} from './fixtures/relay-connection.ts';
import {fixture} from './fixtures/relay-worker.ts';

const refused={name:'RelayError',code:'grant_unavailable'};
const hint=(box:Box)=>({id:box.installation,revision:1,expiresAt:'9999-12-31T23:59:59.999Z',enabled:true,
 paid:true,collectionMail:true,dailyReportStuckOrders:true,invoiceBranding:true,remoteLinks:true});

async function setup(t:test.TestContext,sending=true){
 const f=await fixture();t.after(()=>f.close());
 // No price plan and no published allowance anywhere in this file.
 const store=new InstallationStore(f.pool,f.issuer,'http://localhost',undefined,'existing',sending);
 const signed=(box:Box,body:object={})=>box.proof('configuration',{servicesVersion:2,...body});
 const ask=async(box:Box,body?:object)=>(await store.execute('configuration',signed(box,body))).emailRelay;
 async function box(live=false){
  const made=await f.venue(undefined,live);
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
  assert.deepEqual(await c.ask(box),{version:1,grant:hint(box)});
  await assert.rejects(box.submit(),refused);
  const first=c.signed(box,{managementOrigin:'https://192.168.10.10:3000'});
  const answer=await c.store.execute('configuration',first);
  assert.deepEqual(answer.emailRelay,{version:1,grant:hint(box)});
  assert.equal(Object.hasOwn(answer,'staffEmailApproval'),false);
  await box.submit();
  await c.ask(box,{managementOrigin:'https://waitron.local:3000'});
  await c.store.execute('configuration',first);
  assert.equal(await c.address(box),'https://waitron.local:3000');
 });
 test(`a ${kind} box at an address Cloud cannot use hears that email is on, and its emails are refused`,async t=>{
  const c=await setup(t),box=await c.box(live);
  for(const managementOrigin of ['https://cafe.example.test','http://192.168.10.10','https://waitron.local/path','waitron']){
   assert.deepEqual(await c.ask(box,{managementOrigin}),{version:1,grant:hint(box)},managementOrigin);
   assert.equal(await c.address(box),null,managementOrigin);
  }
  await assert.rejects(box.submit(),refused);
  await assert.rejects(c.ask(box,{managementOrigin:7}),{code:'invalid_proof'});
  await c.ask(box,{managementOrigin:'https://waitron.local'});
  await c.ask(box,{managementOrigin:'https://cafe.example.test'});
  assert.equal(await c.address(box),'https://waitron.local');
 });
 test(`a ${kind} box may ask what could not be delivered and resume its paused mail, with no price plan`,async t=>{
  const c=await setup(t),box=await c.box(live);
  assert.deepEqual(await c.ask(box,{paidMailFailures:true}),{version:1,grant:hint(box),paidFailures:{entries:[],olderCount:0}});
  await assert.rejects(c.ask(box,{resumePaidMail:randomUUID()}),{code:'conflict'});
  const {rows:[{pause_id}]}=await c.f.pool.query(`INSERT INTO paid_mail_pauses(pause_id,venue_id,reason,operator_required,paused_at)
   VALUES($1,$2,'hard_bounce',false,clock_timestamp()) RETURNING pause_id`,[randomUUID(),box.grant.venueId]);
  assert.deepEqual((await c.ask(box))?.paidPause,{pauseId:pause_id,operatorRequired:false});
  assert.deepEqual(await c.ask(box,{resumePaidMail:pause_id}),{version:1,grant:hint(box)});
 });
}

test('the operator’s stop turns the answer off until sending resumes',async t=>{
 const c=await setup(t),box=await c.box(),control=new RelayControl(c.f.pool);
 await control.stop();
 const off={version:1,grant:{id:box.installation,revision:1,expiresAt:hint(box).expiresAt,enabled:false}};
 assert.deepEqual(await c.ask(box),off);
 assert.deepEqual(await c.ask(box,{managementOrigin:'https://waitron.local'}),off);
 await assert.rejects(c.ask(box,{resumePaidMail:randomUUID()}),{code:'permission_denied'});
 await control.resume();
 assert.deepEqual(await c.ask(box),{version:1,grant:hint(box)});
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
 assert.deepEqual(await c.ask(box),{version:1,grant:hint(box)});
 assert.equal(await c.address(box),'https://waitron.local');
 await box.submit();
});
