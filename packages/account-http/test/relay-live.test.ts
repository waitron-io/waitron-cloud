import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {dailyReportTotals,invoice,invoiceLogo} from '../../registration/test/fixtures/paid-relay.ts';
import {relayFixture} from './fixtures/relay.ts';

// No restaurant here has a price plan, and every worker runs in the ordinary plan mode.
async function live(t:test.TestContext){
 const f=await relayFixture();t.after(()=>f.close());
 const box=await f.venue(undefined,true),practice=await f.venue(box);
 for(const table of ['billing_businesses','billing_allowance_versions'])assert.equal((await f.db.pool.query(`SELECT 1 FROM ${table}`)).rowCount,0,table);
 async function submit(body:{messageId:string},detached:object={},from=box){
  const reply=await f.request('submit',{...from.proof('email-submit',body),...detached});
  return [reply.status,reply.body.error??reply.body.state];
 }
 const rows=async(messageId:string)=>(await f.db.pool.query(`SELECT
  (SELECT count(*)::int FROM relay_messages WHERE message_id=$1) AS queued,
  (SELECT count(*)::int FROM relay_reservations WHERE message_id=$1) AS admitted,
  (SELECT count(*)::int FROM billing_allowance_reservations WHERE operation_id=$1 AND state='spent') AS recorded`,[messageId])).rows[0];
 const {token,...common}=box.body;
 const message=(change:object)=>({...common,locale:'en',messageId:randomUUID(),...change});
 return {f,box,practice,submit,rows,message,token};
}
const once={queued:1,admitted:1,recorded:1},none={queued:0,admitted:0,recorded:0};

test('a live restaurant sends its invoices, reports and Ready without a price plan',async t=>{
 const c=await live(t);
 const receipt=invoice({...c.message({}),token:c.token}),report=dailyReportTotals({...c.message({}),token:c.token});
 const {proof,logo}=invoiceLogo(),plain=invoice({...c.message({}),token:c.token});
 const branded={...plain.body,logo:proof,facts:{...plain.body.facts,privacy:{...plain.body.facts.privacy,issuerName:'Café Norte SL'}}};
 const ready=c.message({version:2,class:'collection_ready',facts:{orderNumber:42}});
 assert.deepEqual(await c.submit(receipt.body,receipt.detached),[202,'queued']);
 assert.deepEqual(await c.submit(branded,{...plain.detached,logo}),[202,'queued']);
 const stuck={...report,messageId:randomUUID(),facts:{...report.facts,stuckOrders:{numbers:[2,4,6,8],more:3}}};
 for(const body of [report,stuck,ready])assert.deepEqual(await c.submit(body),[202,'queued']);
 const mail=await c.f.deliver();
 const sent=await mail(receipt.body);
 assert.match(sent.text,/^Invoice A\/1 · DUPLICATE$/m);assert.deepEqual(sent.files,['A-1.pdf']);
 const own=await mail(branded);
 assert.deepEqual(own.files,['A-1.pdf','logo.png']);
 for(const part of [own.text,own.html])assert.ok(part.includes('Café Norte SL uses your name'),part);
 assert.ok((await mail(report)).text.includes('https://manage.example.test/sales/daily-report/2026-11-29'));
 const missing='The box could not close orders 2, 4, 6, 8 and 3 more at the end of the day.',named=await mail(stuck);
 for(const part of [named.text,named.html])assert.ok(part.includes(missing),part);
 assert.equal((await mail(report)).text.includes('could not close'),false);
 assert.equal((await mail(ready)).subject,'Your order 42 is ready');
 for(const {messageId} of [receipt.body,branded,report,stuck,ready])assert.deepEqual(await c.rows(messageId),once);
});

test('a live invitation opens the address the box asks for',async t=>{
 const c=await live(t),remote='https://staff-cafe.example.test';
 await c.f.db.pool.query("INSERT INTO installation_services(installation_id,service,state,configuration) VALUES($1,'remote_access','ready',$2)",
  [c.box.installationId,{staffHostname:'staff-cafe.example.test'}]);
 const plain=c.message({class:'invitation',code:'123456'}),asked=c.message({class:'invitation',code:'123456',dashboardOrigin:remote});
 for(const body of [plain,asked])assert.deepEqual(await c.submit(body),[202,'queued']);
 const mail=await c.f.deliver();
 assert.ok((await mail(plain)).text.includes('\nDashboard: https://manage.example.test\n'));
 assert.ok((await mail(asked)).text.includes(`\nDashboard: ${remote}\n`));
});

test('a live restaurant cannot send a secret in a link',async t=>{
 const c=await live(t);
 for(const kind of ['invitation','password_reset']){
  const refused=c.message({class:kind,token:c.token});
  assert.deepEqual(await c.submit(refused),[400,'invalid_message'],kind);
  assert.deepEqual(await c.rows(refused.messageId),none,kind);
  assert.deepEqual(await c.submit(c.message({class:kind,code:'123456'})),[202,'queued'],kind);
  assert.deepEqual(await c.submit({...c.practice.body,messageId:randomUUID(),class:kind} as {messageId:string},{},c.practice),[202,'queued'],kind);
 }
});

test('a live box and a practice box cannot use each other’s permission',async t=>{
 const c=await live(t),kind={class:'password_reset',code:'123456'};
 for(const [from,other] of [[c.box,c.practice],[c.practice,c.box]] as const){
  const own=c.message({...kind,grantId:from.grant.id}),borrowed=c.message({...kind,grantId:other.grant.id});
  assert.deepEqual(await c.submit(borrowed,{},from),[403,'grant_unavailable']);
  assert.deepEqual(await c.rows(borrowed.messageId),none);
  assert.deepEqual(await c.submit(own,{},from),[202,'queued']);
 }
});

test('the same signed live message is recorded once',async t=>{
 const c=await live(t),body=c.message({class:'password_reset',code:'123456'});
 const envelope=c.box.proof('email-submit',body);
 for(const status of [202,200])assert.equal((await c.f.request('submit',envelope)).status,status);
 assert.deepEqual(await c.rows(body.messageId),once);
});
