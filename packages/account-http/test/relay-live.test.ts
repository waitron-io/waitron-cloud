import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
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
 assert.deepEqual(await c.submit(receipt.body,receipt.detached),[202,'queued']);
 assert.deepEqual(await c.submit(branded,{...plain.detached,logo}),[202,'queued']);
 for(const body of [report,ready,reset])assert.deepEqual(await c.submit(body),[202,'queued']);
 const mail=await c.f.deliver();
 assert.deepEqual((await mail(receipt.body)).files,['A-1.pdf']);
 const own=await mail(branded);
 assert.deepEqual(own.files,['A-1.pdf','logo.png']);
 for(const part of [own.text,own.html])assert.ok(part.includes('Café Norte SL uses your name'),part);
 assert.ok((await mail(report)).text.includes('https://manage.example.test/sales/daily-report/2026-11-29'));
 assert.equal((await mail(ready)).subject,'Your order 42 is ready');
 assert.ok((await mail(reset)).text.includes(reset.code));
 for(const {messageId} of [receipt.body,branded,report,ready,reset])assert.deepEqual(await c.rows(messageId),{queued:1,admitted:1,recorded:1});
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
