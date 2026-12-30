import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {applySesFeedback} from '../../registration/src/ses-feedback-store.ts';
import {transaction} from '../../registration/src/transaction.ts';
import {keys} from '../../registration/test/fixtures/mail-attempt.ts';
import {seedRelayProviderHistory} from '../../registration/test/fixtures/paid-history.ts';
import {dailyReportTotals,invoice,invoiceLogo} from '../../registration/test/fixtures/paid-relay.ts';
import {relayFixture} from './fixtures/relay.ts';

type Venue=Awaited<ReturnType<Awaited<ReturnType<typeof relayFixture>>['venue']>>;
async function restaurant(t:test.TestContext,live:boolean){
 const f=await relayFixture();t.after(()=>f.close());
 const box=await f.venue(undefined,live);
 async function submit(body:{messageId:string},detached:object={},from=box){
  const reply=await f.request('submit',{...from.proof('email-submit',body),...detached});
  return [reply.status,reply.body.error??reply.body.state];
 }
 const rows=async(messageId:string)=>(await f.db.pool.query(`SELECT
  (SELECT count(*)::int FROM relay_messages WHERE message_id=$1) AS queued,
  (SELECT count(*)::int FROM relay_reservations WHERE message_id=$1) AS admitted,
  (SELECT count(*)::int FROM billing_allowance_reservations WHERE operation_id=$1 AND state='spent') AS recorded`,[messageId])).rows[0];
 const message=(change:object={},from:Venue=box)=>({...from.body,locale:'en',messageId:randomUUID(),...change});
 return {f,box,submit,rows,message};
}

for(const live of [true,false])test(`a ${live?'live':'practice'} restaurant sends every kind with no price plan`,async t=>{
 const c=await restaurant(t,live);
 for(const table of ['billing_businesses','billing_allowance_versions'])assert.equal((await c.f.db.pool.query(`SELECT 1 FROM ${table}`)).rowCount,0,table);
 const receipt=invoice(c.message()),plain=invoice(c.message()),{proof,logo}=invoiceLogo();
 const branded={...plain.body,logo:proof,facts:{...plain.body.facts,privacy:{...plain.body.facts.privacy,issuerName:'Café Norte SL'}}};
 const report=dailyReportTotals(c.message()),reset=c.message(),{code:_code,...notice}=c.message();
 const ready={...notice,version:2,class:'collection_ready',facts:{orderNumber:42}};
 const booking={...notice,messageId:randomUUID(),version:2,class:'booking_confirmed',
  facts:{businessDay:'2031-02-14',arrival:'2031-02-14T23:30:00Z',party:2,guestName:'Alex',venueAddress:'',venuePhone:'',holdMinutes:0}};
 assert.deepEqual(await c.submit(receipt.body,receipt.detached),[202,'queued']);
 assert.deepEqual(await c.submit(branded,{...plain.detached,logo}),[202,'queued']);
 for(const body of [report,ready,booking,reset])assert.deepEqual(await c.submit(body),[202,'queued']);
 const mail=await c.f.deliver();
 assert.deepEqual((await mail(receipt.body)).files,['A-1.pdf']);
 const own=await mail(branded);
 assert.deepEqual(own.files,['A-1.pdf','logo.png']);
 for(const part of [own.text,own.html])assert.ok(part.includes('Café Norte SL uses your name'),part);
 assert.ok((await mail(report)).text.includes('https://manage.example.test/sales/daily-report/2026-11-29'));
 const overnight=await mail(booking);
 for(const part of [overnight.html,overnight.text])assert.match(part.replaceAll(' ',' '),/Friday night, 00:30 .Sat 15 Feb/);
 assert.equal((await mail(ready)).subject,'Your order 42 is ready');
 assert.ok((await mail(reset)).text.includes(reset.code));
 for(const {messageId} of [receipt.body,branded,report,ready,booking,reset])assert.deepEqual(await c.rows(messageId),{queued:1,admitted:1,recorded:1});
});

test('a live box and a practice box of one owner cannot use each other’s number',async t=>{
 const c=await restaurant(t,true),practice=await c.f.venue(c.box);
 for(const [from,other] of [[c.box,practice],[practice,c.box]] as const){
  const borrowed=c.message({grantId:other.grant.id},from);
  assert.deepEqual(await c.submit(borrowed,{},from),[403,'grant_unavailable']);
  assert.deepEqual(await c.rows(borrowed.messageId),{queued:0,admitted:0,recorded:0});
  assert.deepEqual(await c.submit(c.message({},from),{},from),[202,'queued']);
 }
});

test('a live restaurant is paused after two complaints, sees them and resumes, and nobody else is paused',async t=>{
 const c=await restaurant(t,true),practice=await c.f.venue(c.box),other=await c.f.venue(undefined,true),{pool}=c.f.db;
 const ask=async(change:object={},from:Venue=c.box)=>{
  const reply=await c.f.request('/api/installations/configuration',from.proof('configuration',{servicesVersion:2,...change}));
  return {status:reply.status,pause:reply.body.emailRelay?.paidPause,failed:reply.body.emailRelay?.paidFailures?.entries.map((entry:{messageId:string})=>entry.messageId).sort()};
 };
 const bill=(from=c.box)=>{const {body,detached}=invoice(c.message({},from));return c.submit(body,detached,from);};
 const {accountId,organisationId,venueId,installationId}=c.box;
 const {rows:[{legal_business_id:businessId}]}=await pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[venueId]);
 const send=await seedRelayProviderHistory(pool,{accountId,organisationId,businessId,venueId,installationId},'2099-01-01T00:00:00.000Z');
 const complained:string[]=[];
 for(let i=0;i<2;i++){
  assert.deepEqual(await bill(),[202,'queued'],`before complaint ${i+1}`);
  const {message,queue,feedback:{config,event}}=await send(true,new Date().toISOString(),randomBytes(32).toString('base64url'));
  await queue();complained.push(message);
  assert.equal(await applySesFeedback(pool,config,keys,{...event,kind:'complaint',snsId:randomUUID(),eventId:randomUUID(),eventTime:new Date().toISOString()},
   transaction,{paidMailComplaintMinimum:2}),'applied');
 }
 assert.deepEqual(await bill(),[403,'paid_mail_paused']);
 for(const from of [practice,other]){
  assert.deepEqual(await bill(from),[202,'queued']);
  assert.equal((await ask({},from)).pause,undefined);
 }
 assert.deepEqual(await c.submit(c.message()),[202,'queued'],'a password reset still leaves');

 const {pause,failed}=await ask({paidMailFailures:true});
 assert.deepEqual(failed,complained.sort());
 assert.deepEqual(pause,{pauseId:pause?.pauseId,operatorRequired:false});
 assert.equal((await ask({resumePaidMail:pause.pauseId},practice)).status,400);
 assert.deepEqual(await bill(),[403,'paid_mail_paused']);
 assert.deepEqual(await ask({resumePaidMail:pause.pauseId}),{status:200,pause:undefined,failed:undefined});
 assert.deepEqual(await bill(),[202,'queued']);
});
