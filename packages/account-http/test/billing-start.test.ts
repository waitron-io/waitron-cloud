import {Pool} from 'pg';
import {createTestBillingMethodClient} from '../src/billing-method-providers.ts';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {addDays,BillingStore,BillingPriceStore,LifecycleStore,OwnerTransferStore} from '@waitron-cloud/registration';
import {db,owner,app,request,start,verify,provider} from './billing-route-fixture.ts';

const choose='/api/account/billing/start',trial='/api/account/billing/start-trial';
const tax={legalName:'Test Cafe',address:'Main Street 1',taxNumber:'12345678Z'};
async function publish(){
 await new BillingPriceStore(db.pool).publish({revision:1,effectiveFrom:'2000-01-01',currency:'EUR',prices:{connectedMonthlyCents:1000,hostedMonthlyCents:2000},vatRateBasisPoints:2100});
}
async function setup(){
 const f=await owner(),p=provider(),target=app(f,p),venueId=f.venueId;
 const post=(path:string,body:object=path===choose?{venueId,dueNowCents:'1210'}:{venueId})=>request(target,f.session,path,body);
 const read=async()=> (await (await post('/api/account/billing/read',{})).json()).venues;
 const saveTax=async()=>assert.equal((await post('/api/account/billing/tax/save',{venueId,...tax})).status,200);
 async function saveMethod(){
  assert.equal((await post(start,{venueId,kind:'direct_debit'})).status,200);
  p.setResult({state:'verified',methodId:'token_'+p.calls[0]!.id,mandateId:'mandate_'+p.calls[0]!.id,lastFour:'0094'});
  assert.equal((await post(verify)).status,200);
 }
 return {...f,p,post,read,saveTax,saveMethod};
}

test('Billing suggests the venue address until the business saves its own',async()=>{
 const f=await setup();
 await db.pool.query('UPDATE venues SET setup_address=$2 WHERE id=$1',[f.venueId,JSON.stringify(['Market Street 2','','28001','Madrid','Madrid'])]);
 assert.equal((await f.read())[0].taxProfile.address,'Market Street 2, 28001, Madrid, Madrid');
 assert.equal((await db.pool.query('SELECT billing_address FROM legal_businesses WHERE id=$1',[f.legalBusinessId])).rows[0].billing_address,null);
 await f.saveTax();
 assert.equal((await f.read())[0].taxProfile.address,tax.address);
});

test('Start requires a published price and a verified method',async()=>{
 const f=await setup();
 assert.equal((await f.post(trial)).status,200);
 await f.saveTax();
 await f.saveMethod();
 assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'1210'})).status,409);
 assert.equal((await f.read())[0].planChosen,false);

 await publish();
 assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'1210'})).status,200);
 const other=await setup();
 assert.equal((await other.post(trial)).status,200);
 await other.saveTax();
 assert.equal((await other.post(start,{venueId:other.venueId,kind:'card'})).status,200);
 assert.equal((await other.post(choose,{venueId:other.venueId,dueNowCents:'1210'})).status,409);
 assert.equal((await other.read())[0].planChosen,false);
});

test('Start bills only the chosen venue once for the month after its trial',async()=>{
 await publish();
 const f=await setup(),sibling=randomUUID();
 const {venueId,organisationId,legalBusinessId,post,read}=f;
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[sibling,organisationId,legalBusinessId]);
 for(const id of [venueId,sibling])assert.equal((await post(trial,{venueId:id})).status,200);
 const before=await read();
 await f.saveMethod();
 assert.equal((await post(choose,{venueId:f.venueId,dueNowCents:'1210'})).status,409);
 await f.saveTax();
 const other=await owner();
 assert.equal((await request(app(other),other.session,choose,{dueNowCents:'1210',venueId})).status,403);
 assert.equal((await post(choose,{dueNowCents:'1210',venueId:other.venueId})).status,403);
 for(const row of await read()){
  assert.equal(row.planChosen,false);
  assert.equal(row.paymentMethods.lastFour,'0094');
 }
 const calls=f.p.calls.length;
 const selected=before.find((v:{venueId:string})=>v.venueId===venueId);
 assert.equal(selected.dueNowCents,1210);
 assert.equal((await post(choose,{venueId,dueNowCents:'0'})).status,409);
 f.p.setDebit('succeeded');
 for(let i=0;i<2;i++){
  const result=await post(choose,{venueId:f.venueId,dueNowCents:'1210'});
  assert.equal(result.status,200);
  const saved=await result.json();
  assert.deepEqual(saved.venues,await read());
 }
 const after=await read();
 assert.equal(after.length,2);
 for(const row of after){
  assert.equal(row.planChosen,row.venueId===venueId);
  assert.deepEqual(row.trial,before.find((v:{venueId:string})=>v.venueId===row.venueId).trial);
 }
 const period=await db.pool.query(`SELECT venue_id,from_date::text AS first,(until_date-1)::text AS last,
  until_date=(from_date+interval '1 month')::date AS full_month FROM billing_paid_periods WHERE organisation_id=$1`,[organisationId]);
 const last=period.rows[0]?.last;
 assert.deepEqual(period.rows,[{venue_id:venueId,first:selected.trial.endsOn,last,full_month:true}]);
 assert.equal(after.find((v:{venueId:string})=>v.venueId===venueId).lastPaidDay,last);
 assert.equal((await post(stop,{venueId})).status,200);
 const cleared=(await read()).find((v:{venueId:string})=>v.venueId===venueId);
 assert.equal(cleared.planChosen,false);
 assert.deepEqual(cleared.trial,before.find((v:{venueId:string})=>v.venueId===venueId).trial);
 assert.equal(cleared.stoppingOn,last);
 assert.equal((await post(keep,{venueId})).status,200);
 assert.equal((await read()).find((v:{venueId:string})=>v.venueId===venueId).stoppingOn,undefined);
 assert.deepEqual(f.p.debits,['collect']);
 assert.equal((await post(choose,{venueId,dueNowCents:'1210'})).status,200);
 assert.equal(f.p.calls.length,calls);
 for(const table of ['billing_charges','billing_payment_attempts','billing_paid_periods'])
  assert.equal((await db.pool.query('SELECT 1 FROM '+table+' WHERE organisation_id=$1',[organisationId])).rowCount,1);
 assert.equal((await db.pool.query('SELECT 1 FROM billing_venues WHERE organisation_id=$1 AND scheduled_on IS NOT NULL',[organisationId])).rowCount,0);
 const second=async()=> (await read()).find((v:{venueId:string})=>v.venueId===sibling);
 assert.equal((await post(choose,{venueId:sibling,dueNowCents:'0'})).status,200);
 assert.equal((await second()).sharedLastDay,last);
 assert.equal((await post(stop,{venueId:sibling})).status,200);
 assert.equal((await second()).stoppingOn,last);
 assert.deepEqual(f.p.debits,['collect']);
});

test('Start refuses a venue outside a trial and a business with a production venue',async()=>{
 await publish();
 const f=await setup();
 await f.saveTax();
 await f.saveMethod();
 assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'1210'})).status,409);
 assert.equal((await f.post(trial)).status,200);
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'production')",[randomUUID(),f.organisationId,f.legalBusinessId]);
 assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'1210'})).status,403);
 assert.equal((await f.read()).find((v:{venueId:string})=>v.venueId===f.venueId).planChosen,false);
});

test('ownership transfer clears the choice and method for both owners but preserves billing history',async()=>{
 await publish();
 const from=await setup(),to=await setup();
 await from.saveTax();
 await from.saveMethod();
 assert.equal((await from.post(trial)).status,200);
 assert.equal((await from.post(choose,{venueId:from.venueId,dueNowCents:'1210'})).status,200);
 const previous=(await from.read())[0];
 assert.equal(previous.planChosen,true);
 assert.equal(previous.paymentMethods.lastFour,'0094');
 const history=async()=> (await db.pool.query('SELECT * FROM billing_payment_methods WHERE organisation_id=$1',[from.organisationId])).rows;
 const methods=await history();
 assert.equal(methods.length,1);
 assert.equal((await from.post(start,{venueId:from.venueId,kind:'card'})).status,200);
 const setups=async()=> (await db.pool.query('SELECT 1 FROM billing_method_setups WHERE organisation_id=$1',[from.organisationId])).rowCount;
 assert.equal(await setups(),1);
 const store=new OwnerTransferStore(db.pool,db.outbox);
 const email=(await db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1',[to.accountId])).rows[0].email;
 const offer=await store.create(from.session.token,from.session.csrfToken,from.organisationId,email);
 await store.decide(to.session.token,to.session.csrfToken,offer.id,'accept');
 assert.equal(await setups(),0);
 assert.deepEqual(await from.read(),[]);
 assert.equal((await from.post(choose,{venueId:from.venueId,dueNowCents:'1210'})).status,403);
 const received=(await to.read()).find((v:{venueId:string})=>v.venueId===from.venueId);
 assert.equal(received.planChosen,false);
 assert.deepEqual(received.paymentMethods,{selected:null,setup:null});
 assert.deepEqual(received.trial,previous.trial);
 assert.equal((await to.post(choose,{dueNowCents:'1210',venueId:from.venueId})).status,409);
 assert.deepEqual(await history(),methods);
});

for(const reason of ['already paid','leaving','scheduled exit','removed','invalid Spanish tax number','changed provider account'])
 test('Start refuses the request for this reason - '+reason,async()=>{
  await publish();
  const f=await setup(),venueId=f.venueId;
  await f.saveTax();
  await f.saveMethod();
  assert.equal((await f.post(trial)).status,200);
  let choosePlan=()=>f.post(choose,{venueId:f.venueId,dueNowCents:'1210'});
  switch(reason){
   case 'already paid':
    await db.pool.query("UPDATE billing_venues SET level='connected' WHERE venue_id=$1",[venueId]);
    break;
   case 'scheduled exit':
    await new LifecycleStore(db.pool).request({venueId,operationId:randomUUID(),expectedRevision:0,kind:'cancel',
     effectiveEndAt:new Date(Date.now()+86400000).toISOString(),fingerprint:'b'.repeat(64)});
    break;
   case 'leaving':
    await new LifecycleStore(db.pool).request({venueId,operationId:randomUUID(),expectedRevision:0,kind:'delete',fingerprint:'b'.repeat(64)});
    break;
   case 'removed':
    await db.pool.query('INSERT INTO installations(id,venue_id,public_key,portal_removed_at) VALUES($1,$2,$3,clock_timestamp())',[randomUUID(),venueId,randomUUID()]);
    break;
   case 'invalid Spanish tax number':
    await db.pool.query("UPDATE legal_businesses SET country_code='ES',tax_number='invalid' WHERE id=$1",[f.legalBusinessId]);
    break;
   case 'changed provider account':
    choosePlan=()=>request(app(f,f.p,true,db.pool,'stripe-test:acct_other'),f.session,choose,{dueNowCents:'1210',venueId});
    break;
  }
  assert.equal((await choosePlan()).status,409);
  assert.deepEqual((await db.pool.query('SELECT plan_chosen FROM billing_venues WHERE venue_id=$1',[venueId])).rows,[{plan_chosen:false}]);
 });

async function expiredTrial(days=31){
 await publish();
 const f=await setup();
 const {venueId,organisationId,legalBusinessId}=f;
 const store=new BillingStore(db.pool),scope={organisationId,legalBusinessId};
 const on=addDays(new Date().toISOString().slice(0,10),-days);
 const event=()=>({key:randomUUID(),occurredAt:on+'T00:00:00.000Z',source:{kind:'internal' as const}});
 await store.execute(scope,event(),{type:'ensure_business'});
 await store.transition(scope,event(),{type:'start_trial',venueId,level:'connected',on});
 await f.saveTax();
 await f.saveMethod();
 return f;
}

for(const pending of [false,true])test('refusal preserves trial and permits retry, debit sent '+pending,async()=>{
 const f=await expiredTrial(3);
 const before=(await f.read())[0];
 f.p.setDebit(pending?'pending':'failed');
 const first=await startQuotedPlan(f);
 if(pending){
  assert.ok(first.debitSentOn);
  assert.equal((await f.post(stop)).status,200);
  f.p.setDebit('failed');
 }
 const refused=(await f.read())[0];
 assert.deepEqual(refused.firstPayment,{grossCents:1210,state:'failed'});
 assert.equal(refused.planChosen,false);
 assert.equal(refused.planEnded,undefined);
 assert.deepEqual(refused.trial,before.trial);
 assert.equal(refused.dueNowCents,1210);
 assert.deepEqual((await db.pool.query('SELECT level,lapsed_on,scheduled_on FROM billing_venues WHERE venue_id=$1',[f.venueId])).rows,
  [{level:'registered',lapsed_on:null,scheduled_on:null}]);
 f.p.setDebit('succeeded');
 assert.equal((await startQuotedPlan(f)).firstPayment.state,'succeeded');
 assert.equal((await db.pool.query('SELECT 1 FROM billing_charges WHERE first_venue_id=$1',[f.venueId])).rowCount,1);
});

for(const state of ['succeeded','failed'] as const)
test('Refresh resolves a missing debit reply once - '+state,async()=>{
 const f=await expiredTrial();
 const first=(await (await f.post(choose)).json()).venues[0];
 assert.deepEqual(f.p.debits,['collect']);
 assert.deepEqual(first.firstPayment,{grossCents:1210,state:'pending'});
 assert.equal(first.debitSentOn,undefined);
 f.p.setDebit('pending');
 const sent=(await f.read())[0];
 assert.equal(sent.debitSentOn,new Date().toISOString().slice(0,10));
 assert.equal(sent.level,'connected');
 assert.equal(sent.planChosen,true);
 assert.equal(sent.lastPaidDay,undefined);
 assert.equal((await f.post(choose)).status,200);
 const off=app(f,f.p,false);
 assert.equal((await request(off,f.session,'/api/account/billing/read',{})).status,200);
 assert.equal((await request(off,f.session,choose,{venueId:f.venueId})).status,503);
 assert.deepEqual(f.p.debits,['collect','find']);
 f.p.setDebit(state);
 const final=(await f.read())[0];
 assert.deepEqual(final.firstPayment,{grossCents:1210,state});
 assert.equal(final.debitSentOn,undefined);
 assert.equal(final.level,state==='failed'?'registered':'connected');
 const periods=await db.pool.query('SELECT (until_date-1)::text AS last FROM billing_paid_periods WHERE venue_id=$1',[f.venueId]);
 assert.equal(periods.rowCount,state==='failed'?0:1);
 assert.equal(final.lastPaidDay,periods.rows[0]?.last);
 assert.deepEqual((await f.read())[0],final);
 assert.deepEqual(f.p.debits,['collect','find','read']);
 if(state==='failed'){
  assert.equal((await new LifecycleStore(db.pool).read(f.venueId)).state,'exit preparing');
  f.p.setDebit('succeeded');
  assert.equal((await (await f.post(choose)).json()).venues[0].level,'connected');
  assert.equal((await new LifecycleStore(db.pool).read(f.venueId)).state,'active');
 }
});

test('after trial two simultaneous Starts and a replay reserve one payment for the selected venue',async()=>{
 const f=await expiredTrial(),{venueId,organisationId}=f;
 const off=app(f,f.p,false);
 for(let i=0;i<2;i++)assert.equal((await request(off,f.session,choose,{venueId})).status,503);
 assert.equal((await db.pool.query('SELECT 1 FROM billing_charges WHERE organisation_id=$1',[organisationId])).rowCount,0);
 const responses=await Promise.all([f.post(choose),f.post(choose)]);
 assert.deepEqual(responses.map(response=>response.status),[200,200]);
 assert.equal((await f.post(choose)).status,200);
 const bills=await db.pool.query(`SELECT l.venue_id,c.gross_cents,a.request_key FROM billing_charges c
  JOIN billing_charge_lines l ON l.charge_id=c.id JOIN billing_payment_attempts a ON a.charge_id=c.id
  WHERE c.organisation_id=$1`,[organisationId]);
 assert.deepEqual(f.p.debits,['collect']);
 assert.equal(bills.rowCount,1);
 assert.equal(bills.rows[0].venue_id,venueId);
 assert.equal(Number(bills.rows[0].gross_cents),1210);
});

for(const state of ['failed','succeeded','pending'] as const)
test('Start at a second venue after the first payment is '+state,async()=>{
 await publish();
 const f=await setup(),second=randomUUID();
 const {venueId,organisationId,legalBusinessId}=f;
 const store=new BillingStore(db.pool),scope={organisationId,legalBusinessId};
 const on=addDays(new Date().toISOString().slice(0,10),-31);
 const event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[second,organisationId,legalBusinessId]);
 await store.execute(scope,event(),{type:'ensure_business'});
 for(const id of [venueId,second])await store.transition(scope,event(),{type:'start_trial',venueId:id,level:'connected',on});
 await f.saveTax();
 await f.saveMethod();
 f.p.setDebit(state);
 assert.equal((await f.post(choose)).status,200);
 const attempts=async()=> (await db.pool.query(`SELECT a.id,c.first_venue_id FROM billing_charges c
  JOIN billing_payment_attempts a ON a.charge_id=c.id WHERE c.organisation_id=$1`,[organisationId])).rows;
 const other=(await f.read()).find((v:{venueId:string})=>v.venueId===second);
 assert.equal(other.paymentPending,state==='pending'?true:undefined);
 const due=other.dueNowCents;
 assert.equal(due,state==='failed'?1210:0);
 if(!due)assert.equal((await f.post(choose,{venueId:second,dueNowCents:'1210'})).status,409);
 assert.equal((await f.post(choose,{dueNowCents:state==='failed'?'1210':'0',venueId:second})).status,200);
 const bills=await attempts();
 assert.deepEqual(bills.map(row=>row.first_venue_id).sort(),state==='failed'?[venueId,second].sort():[venueId]);
 if(state!=='failed')assert.equal((await f.read()).find((v:{venueId:string})=>v.venueId===second).planChosen,true);
});

async function expiredCard(days=31){
 const f=await expiredTrial(days);
 assert.equal((await f.post(start,{venueId:f.venueId,kind:'card'})).status,200);
 f.p.setResult({state:'verified',methodId:randomUUID(),mandateId:null,lastFour:'0095'});
 assert.equal((await f.post(verify)).status,200);
 return f;
}

test('a refused card stops service and a same-day retry pays the same bill once',async()=>{
 const f=await expiredCard();
 f.p.setCard('failed');
 const first=await f.post(choose);
 assert.equal(first.status,200);
 const declined=(await first.json()).venues[0];
 assert.deepEqual(declined.firstPayment,{grossCents:1210,state:'failed'});
 assert.equal(declined.level,'registered');
 assert.equal((await new LifecycleStore(db.pool).read(f.venueId)).state,'exit preparing');
 f.p.setCard('succeeded');
 const paid=(await (await f.post(choose)).json()).venues[0];
 assert.equal(paid.level,'connected');
 assert.equal(paid.firstPayment.state,'succeeded');
 assert.ok(paid.lastPaidDay);
 assert.equal((await new LifecycleStore(db.pool).read(f.venueId)).state,'active');
 assert.deepEqual(f.p.cards,Array(2).fill(['open 1210','create','process','read']).flat());
 assert.deepEqual(f.p.debits,[]);
 const attempts=await db.pool.query('SELECT charge_id,request_key FROM billing_payment_attempts WHERE organisation_id=$1',[f.organisationId]);
 assert.equal(attempts.rowCount,2);
 assert.equal(attempts.rows[0].charge_id,attempts.rows[1].charge_id);
 assert.notEqual(attempts.rows[0].request_key,attempts.rows[1].request_key);
});

test('Start and Refresh offer the same bank form until payment without processing twice',async()=>{
 const f=await expiredCard(25);
 const step={mechanism:['iframe','browser'],method:'POST',redirect_url:'https://cloud.example.test/account/billing/bank-return',url:'https://eu-test.oppwa.com/check',payload:{creq:'example'}};
 let checkout={},paid=false,writes=0;
 const client=createTestBillingMethodClient({stripeKey:'sk_test_synthetic',sumupKey:'sandbox',portalOrigin:'https://cloud.example.test',
  fetcher:async(input,init)=>{
   if(String(input).endsWith('/me'))return Response.json({merchant_profile:{merchant_code:'MSYNTHETIC',extdev:true}});
   if(init?.method==='POST'){
    writes++;
    checkout={...JSON.parse(String(init.body)),id:'bank_checkout',status:'PENDING'};
    return Response.json(checkout);
   }
   if(init?.method==='PUT'){writes++;return Response.json({next_step:step});}
   return Response.json(paid?{...checkout,status:'PAID'}:{...checkout,next_step:step});
  }});
 const target=app(f,f.p,true,db.pool,undefined,client);
 const read=async()=> (await (await request(target,f.session,'/api/account/billing/read',{})).json()).venues[0].firstPayment;
 const started=await request(target,f.session,choose,{dueNowCents:'1210',venueId:f.venueId});
 const pending={state:'pending',grossCents:1210,bankStep:step};
 assert.deepEqual((await started.json()).venues[0].firstPayment,pending);
 assert.deepEqual(await read(),pending);
 paid=true;
 assert.deepEqual(await read(),{state:'succeeded',grossCents:1210});
 assert.equal(writes,2);
});

test('Refresh reads a pending card without processing it again or granting service early',async()=>{
 const f=await expiredCard();
 const first=await f.post(choose);
 assert.equal(first.status,200);
 const waiting=(await first.json()).venues[0];
 assert.equal(waiting.firstPayment.state,'pending');
 assert.equal(waiting.debitSentOn,undefined);
 assert.equal(waiting.level,'registered');
 f.p.setCard('succeeded');
 const paid=(await f.read())[0];
 assert.equal(paid.level,'connected');
 assert.equal(paid.firstPayment.state,'succeeded');
 assert.deepEqual(f.p.cards,['open 1210','create','process','read','open 1210','read']);
});

test('Refresh can finish a refused debit if cancellation was interrupted',async()=>{
 const f=await expiredTrial();
 f.p.setDebit('pending');
 assert.equal((await f.post(choose)).status,200);
 f.p.setDebit('failed');
 await db.pool.query("ALTER TABLE data_lifecycle_operations ADD CONSTRAINT refuse_cancel CHECK(kind<>'cancel') NOT VALID");
 try{
  assert.equal((await f.post('/api/account/billing/read',{})).status,503);
 }finally{
  await db.pool.query('ALTER TABLE data_lifecycle_operations DROP CONSTRAINT refuse_cancel');
 }
 const final=(await f.read())[0];
 assert.equal(final.firstPayment.state,'failed');
 assert.equal(final.level,'registered');
 assert.equal((await new LifecycleStore(db.pool).read(f.venueId)).state,'exit preparing');
});

test('with payments off a due card and repeated Start leave the trial, choice and billing records alone',async()=>{
 const f=await expiredCard(),off=app(f,f.p,false);
 const snapshot=async()=>Promise.all(['billing_venues','billing_trials','billing_charges','billing_hosted_days',
  'billing_payment_attempts','billing_paid_periods'].map(async table=>
  (await db.pool.query('SELECT * FROM '+table+' WHERE organisation_id=$1',[f.organisationId])).rows));
 const before=await snapshot();
 for(let i=0;i<2;i++){
  assert.equal((await request(off,f.session,choose,{venueId:f.venueId})).status,503);
  assert.equal((await request(off,f.session,'/api/account/billing/read',{})).status,200);
 }
 assert.deepEqual(await snapshot(),before);
 assert.deepEqual(f.p.cards,[]);
 assert.deepEqual(f.p.debits,[]);
});

test('overlapping Refresh calls both return the confirmed debit',async()=>{
 const f=await expiredTrial();
 f.p.setDebit('pending');
 assert.equal((await f.post(choose)).status,200);
 let release!:()=>void; const both=new Promise<void>(resolve=>{release=resolve;});
 let reads=0;
 f.p.setPause(async()=>{if(++reads===2)release();await both;});
 f.p.setDebit('succeeded');
 const replies=await Promise.all([1,2].map(()=>f.post('/api/account/billing/read',{})));
 for(const reply of replies){assert.equal(reply.status,200);assert.equal((await reply.json()).venues[0].firstPayment.state,'succeeded');}
 assert.deepEqual(f.p.debits,['collect','read','read']);
});

test('a mismatched debit reply leaves Billing readable and the payment pending',async()=>{
 const f=await expiredTrial();
 assert.equal((await f.post(choose)).status,200);
 f.p.setPause(async()=>{throw new Error('billing_methods.provider_mismatch');});
 const response=await f.post('/api/account/billing/read',{});
 assert.equal(response.status,200);
 const [row]=(await response.json()).venues;
 assert.equal(row.firstPayment.state,'pending');
 assert.equal(row.level,'registered');
 assert.deepEqual(f.p.debits,['collect','find']);
});

for(const kind of ['card','debit'])test(kind+' checks the provider before reservation and can retry an outage',async()=>{
 const f=kind==='card'?await expiredCard():await expiredTrial();
 const calls:string[]=[];
 let down=true;
 const client=createTestBillingMethodClient({stripeKey:'sk_test_synthetic',sumupKey:'sandbox',portalOrigin:'https://cloud.example.test',
  fetcher:async(input,init)=>{
   const url=new URL(String(input));
   calls.push(init?.method+' '+url.pathname);
   if(down||init?.method==='POST')return new Response(null,{status:503});
   if(url.pathname==='/v0.1/checkouts')return Response.json([]);
   if(url.pathname==='/v1/account')return Response.json({id:'acct_synthetic'});
   if(url.pathname==='/v1/balance')return Response.json({livemode:false});
   return Response.json({merchant_profile:{merchant_code:'MSYNTHETIC',extdev:true}});
  }});
 const target=app(f,f.p,true,db.pool,undefined,client);
 const press=()=>request(target,f.session,choose,{dueNowCents:'1210',venueId:f.venueId});
 const attempts=async()=> (await db.pool.query('SELECT 1 FROM billing_payment_attempts WHERE organisation_id=$1',[f.organisationId])).rowCount;
 const first=await press();
 assert.equal(await attempts(),0);
 assert.equal(first.status,503);
 down=false;
 assert.equal((await press()).status,200);
 assert.equal(await attempts(),1);
 assert.deepEqual(calls,kind==='card'?['GET /v0.1/me','GET /v0.1/me','POST /v0.1/checkouts','GET /v0.1/checkouts']
  :['GET /v1/account','GET /v1/account','GET /v1/balance','POST /v1/payment_intents']);
});

test('a venue leaving during collection keeps its cancellation when the debit succeeds',async()=>{
 const f=await expiredTrial(),lifecycle=new LifecycleStore(db.pool);
 f.p.setDebit('succeeded');
 f.p.setPause(async()=>{
  await lifecycle.request({venueId:f.venueId,operationId:randomUUID(),expectedRevision:0,kind:'cancel',fingerprint:'c'.repeat(64)});
 });
 const result=await f.post(choose);
 assert.equal(result.status,200);
 const [row]=(await result.json()).venues;
 assert.equal(row.firstPayment.state,'succeeded');
 assert.equal(row.level,'registered');
 assert.equal((await lifecycle.read(f.venueId)).state,'exit preparing');
});

for(const outcome of ['paid','pending then paid','pending then refused'] as const)
test('a refused venue chooses again while another venue has '+outcome,async()=>{
 const f=await expiredTrial(),{venueId,organisationId,legalBusinessId}=f,second=randomUUID();
 const lifecycle=new LifecycleStore(db.pool);
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[second,organisationId,legalBusinessId]);
 await new BillingStore(db.pool).transition({organisationId,legalBusinessId},
  {key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},
  {type:'start_trial',venueId:second,level:'connected',on:addDays(new Date().toISOString().slice(0,10),-31)});
 f.p.setDebit('failed');
 assert.equal((await f.post(choose)).status,200);
 const stopped=await lifecycle.read(venueId);
 assert.equal(stopped.state,'exit preparing');
 f.p.setDebit(outcome==='paid'?'succeeded':'pending');
 assert.equal((await f.post(choose,{venueId:second,dueNowCents:'1210'})).status,200);
 assert.deepEqual(await lifecycle.read(venueId),stopped);
 const retry=await f.post(choose,{venueId,dueNowCents:'0'});
 assert.equal(retry.status,200);
 assert.equal((await retry.json()).venues.find((v:{venueId:string})=>v.venueId===venueId).planChosen,true);
 assert.deepEqual(f.p.debits,['collect','collect']);
 if(outcome!=='paid'){
  assert.deepEqual(await lifecycle.read(venueId),stopped);
  f.p.setDebit(outcome==='pending then paid'?'succeeded':'failed');
  await f.read();
 }
 if(outcome==='pending then refused')assert.deepEqual(await lifecycle.read(venueId),stopped);
 else {
  assert.equal((await lifecycle.read(venueId)).state,'active');
  assert.equal((await f.read()).find((v:{venueId:string})=>v.venueId===venueId).level,'connected');
  assert.equal((await f.post(choose)).status,200);
 }
});

for(const kind of ['card','debit','existing debit'])test(kind+' creation refused or uncertain',async()=>{
 const f=kind==='card'?await expiredCard():await expiredTrial();
 const client=createTestBillingMethodClient({stripeKey:'sk_test_synthetic',sumupKey:'sandbox',portalOrigin:'https://cloud.example.test',
  fetcher:async(input,init)=>{
   const url=new URL(String(input));
   if(init?.method==='POST')return Response.json(kind==='card'?{message:'Validation error',error_code:'MISSING',param:'merchant_code'}:
    {error:{type:'invalid_request_error',...(kind==='existing debit'?{payment_intent:{id:'pi_existing'}}:{})}},{status:400});
   if(url.pathname==='/v0.1/checkouts')return Response.json([]);
   if(url.pathname==='/v1/account')return Response.json({id:'acct_synthetic'});
   if(url.pathname==='/v1/balance')return Response.json({livemode:false});
   return Response.json({merchant_profile:{merchant_code:'MSYNTHETIC',extdev:true}});
  }});
 const response=await request(app(f,f.p,true,db.pool,undefined,client),f.session,choose,{dueNowCents:'1210',venueId:f.venueId});
 if(kind==='existing debit'){
  assert.equal((await response.json()).venues[0].firstPayment.state,'pending');
  assert.equal((await f.post(choose)).status,200);
  assert.deepEqual(f.p.debits,[]);
  return;
 }
 assert.equal((await response.json()).venues[0].firstPayment.state,'failed');
 assert.deepEqual((await db.pool.query('SELECT provider_payment_id FROM billing_payment_attempts WHERE organisation_id=$1',[f.organisationId])).rows,[{provider_payment_id:null}]);
 f.p.setDebit('succeeded');
 f.p.setCard('succeeded');
 assert.equal((await (await f.post(choose)).json()).venues[0].firstPayment.state,'succeeded');
});

test('Refresh shares one deadline across provider reads and returns the pending view',async()=>{
 const f=await expiredTrial();
 assert.equal((await f.post(choose)).status,200);
 const client=createTestBillingMethodClient({stripeKey:'sk_test_synthetic',sumupKey:'sandbox',portalOrigin:'https://cloud.example.test',
  fetcher:async(input,init)=>{
   await new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(resolve,5500);
    init?.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new Error());},{once:true});
   });
   return Response.json(String(input).endsWith('/account')?{id:'acct_synthetic'}:String(input).endsWith('/balance')?{livemode:false}:{data:[]});
  }});
 const before=Date.now();
 const response=await request(app(f,f.p,true,db.pool,undefined,client),f.session,'/api/account/billing/read',{});
 assert.equal((await response.json()).venues[0].firstPayment.state,'pending');
 assert.ok(Date.now()-before<15000);
});

test('Start finishes a debit after Refresh has already seen it pending',async()=>{
 const f=await expiredTrial();
 f.p.setPause(async()=>{
  f.p.setPause(async()=>{});
  f.p.setDebit('pending');
  assert.equal((await f.read())[0].firstPayment.state,'pending');
  f.p.setDebit('succeeded');
 });
 const started=await f.post(choose);
 assert.equal(started.status,200);
 assert.equal((await started.json()).venues[0].firstPayment.state,'succeeded');
 assert.deepEqual(f.p.debits,['collect','find']);
});

for(const replace of [true,false])test('parallel Starts recheck the selected method, replaced '+replace,async()=>{
 const f=await expiredTrial(),store=new BillingStore(db.pool),scope={organisationId:f.organisationId,legalBusinessId:f.legalBusinessId};
 const method=(await store.business(scope)).paymentMethod!;
 let release!:()=>void,checks=0,writes=0;
 const ready=new Promise<void>(resolve=>{release=resolve;});
 const client=createTestBillingMethodClient({stripeKey:'sk_test_synthetic',sumupKey:'sandbox',portalOrigin:'https://cloud.example.test',
  fetcher:async(input,init)=>{
   if(init?.method==='POST'){writes++;return new Response(null,{status:503});}
   if(String(input).endsWith('/account'))return Response.json({id:'acct_synthetic'});
   if(++checks===2){
    if(replace)await store.execute(scope,{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},
     {type:'set_method',method:{...method,id:randomUUID(),methodId:randomUUID()}});
    release();
   }
   await ready;return Response.json({livemode:false});
  }});
 const target=app(f,f.p,true,db.pool,undefined,client);
 const replies=await Promise.all([1,2].map(()=>request(target,f.session,choose,{dueNowCents:'1210',venueId:f.venueId})));
 assert.deepEqual(replies.map(r=>r.status),replace?[409,409]:[200,200]);
 assert.equal(writes,replace?0:1);
});

for(const state of ['current','pending','stopped','expired','cancelled while pending','trial pending','before pending month','trial paid'] as const)
test('Start at a second venue with the other venue '+state,async()=>{
 const future=state.startsWith('trial');
 const f=await expiredTrial(future||state==='before pending month'?25:31),{venueId,organisationId,legalBusinessId}=f,second=randomUUID();
 const store=new BillingStore(db.pool),scope={organisationId,legalBusinessId};
 const today=new Date().toISOString().slice(0,10);
 const event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[second,organisationId,legalBusinessId]);
 await store.transition(scope,event(),{type:'start_trial',venueId:second,level:'connected',on:addDays(today,future?-25:-31)});
 const waiting=state.includes('pending'),separate=state==='before pending month'||state==='stopped'||state==='expired';
 f.p.setDebit(waiting?'pending':'succeeded');
 assert.equal((await f.post(choose)).status,200);
 if(state==='stopped')await store.execute(scope,event(),{type:'set_venue',venueId,expectedRevision:(await store.venue(scope,venueId)).revision,
  value:{level:'registered',connectedFrom:null,lapsedOn:today,scheduledLevel:null,scheduledOn:null}});
 const clock=state==='expired'?new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${db.schema},pg_catalog`}):undefined;
 try{
  if(clock){
   await clock.query(`CREATE FUNCTION ${db.schema}.clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT pg_catalog.clock_timestamp()+interval '32 days'$$`);
   assert.equal((await clock.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day,addDays(today,32));
   await clock.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp(),absolute_expires_at=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[f.accountId]);
  }
  const target=app(f,f.p,true,clock??db.pool);
  const press=()=>request(target,f.session,choose,{dueNowCents:separate?'1210':'0',venueId:second});
  assert.equal((await press()).status,200);
  assert.deepEqual(f.p.debits,separate?['collect','collect']:['collect']);
  if(waiting&&!separate){
   assert.equal((await store.venue(scope,second)).level,'registered');
   if(state==='cancelled while pending')await new LifecycleStore(db.pool).request({venueId:second,operationId:randomUUID(),
    expectedRevision:0,kind:'cancel',fingerprint:'a'.repeat(64)});
   f.p.setDebit('succeeded');
   await f.read();
  }
  const joined=await store.venue(scope,second);
  if(state==='cancelled while pending'){assert.equal(joined.level,'registered');return;}
  assert.equal(joined.level,'connected');
  assert.equal(joined.connectedFrom,future?addDays(today,5):state==='expired'?addDays(today,32):today);
  assert.equal((await press()).status,200);
  assert.deepEqual(await store.venue(scope,second),joined);
  assert.equal(f.p.debits.filter(action=>action==='collect').length,separate?2:1);
 }finally{
  await clock?.end();
  if(clock)await db.pool.query(`DROP FUNCTION IF EXISTS ${db.schema}.clock_timestamp()`);
 }
});

for(const days of [120,160])test('winter return waits for confirmation and keeps the original download cutoff, trial started '+days+' days ago',async()=>{
 const f=await expiredTrial(days),life=new LifecycleStore(db.pool);
 const end=addDays(new Date().toISOString().slice(0,10),30-days);
 f.p.setDebit('pending');
 const start=await f.post(choose);
 assert.equal(start.status,200);
 assert.equal((await start.json()).venues[0].level,'registered');
 const stopped=await life.read(f.venueId);
 assert.equal(stopped.effectiveEndAt,end+'T00:00:00.000Z');
 assert.equal(stopped.deadlineAt,addDays(end,90)+'T00:00:00.000Z');
 f.p.setDebit('failed');
 assert.equal((await f.read())[0].level,'registered');
 assert.deepEqual(await life.read(f.venueId),stopped);
 f.p.setDebit('succeeded');
 assert.equal((await f.post(choose)).status,200);
 assert.equal((await f.read())[0].level,'connected');
 assert.equal((await life.read(f.venueId)).state,'active');
 assert.equal((await f.post(choose)).status,200);
 assert.deepEqual(f.p.debits,['collect','read','collect']);
});

for(const again of [true,false])test('a winter cancellation needs a fresh Start, repeated before confirmation '+again,async()=>{
 const f=await expiredTrial(),life=new LifecycleStore(db.pool),venueId=f.venueId;
 const cancel=(expectedRevision:number)=>life.request({venueId,operationId:randomUUID(),expectedRevision,
  kind:'cancel',fingerprint:'c'.repeat(64),effectiveEndAt:'2020-01-31T00:00:00.000Z'});
 await cancel(0);
 f.p.setDebit('pending');
 assert.equal((await f.post(choose)).status,200);
 await cancel(1);
 if(again)assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'0'})).status,200);
 f.p.setDebit('succeeded');
 const [row]=await f.read();
 assert.equal(row.planChosen,again);
 assert.equal(row.level,again?'connected':'registered');
 assert.equal((await life.read(venueId)).state,again?'active':'exit preparing');
 assert.equal((await f.post(choose,{venueId,dueNowCents:'0'})).status,200);
 assert.equal((await f.read())[0].level,'connected');
 assert.equal((await life.read(venueId)).state,'active');
 assert.deepEqual(f.p.debits,['collect','read']);
});

for(const reason of ['delete','remove'])test('winter return preserves '+reason,async()=>{
 const f=await expiredTrial(160),venueId=f.venueId;
 if(reason==='delete')await new LifecycleStore(db.pool).request({venueId,operationId:randomUUID(),expectedRevision:0,kind:'delete',fingerprint:'b'.repeat(64)});
 else await db.pool.query('INSERT INTO installations(id,venue_id,public_key,portal_removed_at) VALUES($1,$2,$3,clock_timestamp())',[randomUUID(),venueId,randomUUID()]);
 assert.equal((await f.post(choose)).status,409);
 assert.deepEqual(f.p.debits,[]);
});

for(const share of [false,true])test('winter return after a paid month without a trial, sharing a pending bill '+share,async()=>{
 await publish();
 const f=await setup(),{venueId,organisationId,legalBusinessId}=f,scope={organisationId,legalBusinessId};
 const store=new BillingStore(db.pool),life=new LifecycleStore(db.pool);
 const event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
 await f.saveTax();
 await f.saveMethod();
 const on='2020-01-01',chargeId=randomUUID(),attemptId=randomUUID();
 await store.execute(scope,event(),{type:'set_venue',venueId,expectedRevision:0,
  value:{level:'connected',connectedFrom:on,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
 await store.execute(scope,event(),{type:'freeze_charge',kind:'renewal',chargeId,firstVenueId:venueId,
  renewalDate:on,connectedUntil:'2020-02-01',window:{from:on,through:on},priceRevision:1});
 await store.execute(scope,event(),{type:'begin_attempt',chargeId,attemptId,methodId:(await store.business(scope)).paymentMethod!.id,requestKey:randomUUID()});
 await store.execute(scope,event(),{type:'observe_payment',attemptId,providerPaymentId:randomUUID(),state:'succeeded',expectedRevision:0});
 await store.execute(scope,event(),{type:'set_venue',venueId,expectedRevision:1,
  value:{level:'registered',connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
 await life.request({venueId,operationId:randomUUID(),expectedRevision:0,kind:'cancel',fingerprint:'c'.repeat(64),effectiveEndAt:'2020-02-01T00:00:00.000Z'});
 f.p.setDebit('pending');
 if(share){
  const second=randomUUID();
  await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[second,organisationId,legalBusinessId]);
  await store.transition(scope,event(),{type:'start_trial',venueId:second,level:'connected',on:addDays(new Date().toISOString().slice(0,10),-31)});
  assert.equal((await f.post(choose,{venueId:second,dueNowCents:'1210'})).status,200);
 }
 assert.equal((await f.post(choose,{venueId,dueNowCents:share?'0':'1210'})).status,200);
 assert.equal((await store.venue(scope,venueId)).level,'registered');
 f.p.setDebit('succeeded');
 await f.read();
 assert.deepEqual(f.p.debits,['collect','read']);
 assert.equal((await store.venue(scope,venueId)).level,'connected');
 assert.equal((await life.read(venueId)).state,'active');
});

for(const again of [true,false])test('Start after cancellation of a connected debit, before confirmation '+again,async()=>{
 const f=await expiredTrial(),life=new LifecycleStore(db.pool);
 f.p.setDebit('pending');
 assert.equal((await (await f.post(choose)).json()).venues[0].level,'connected');
 await life.request({venueId:f.venueId,operationId:randomUUID(),expectedRevision:0,kind:'cancel',fingerprint:'c'.repeat(64)});
 if(again)assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'0'})).status,200);
 f.p.setDebit('succeeded');
 assert.equal((await f.read())[0].planChosen,again);
 if(!again){
  assert.equal((await life.read(f.venueId)).state,'exit preparing');
  assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'0'})).status,200);
 }
 assert.equal((await life.read(f.venueId)).state,'active');
 assert.deepEqual(f.p.debits,['collect','read']);
});

test('Start refuses a stale trial choice or price before reserving payment',async()=>{
 const f=await expiredTrial(),venueId=f.venueId;
 assert.equal((await f.post(choose,{venueId})).status,400);
 for(const dueNowCents of ['0','1209']){
  const stale=await f.post(choose,{venueId,dueNowCents});
  assert.equal(stale.status,409);
  assert.equal((await stale.json()).venues[0].dueNowCents,1210);
 }
 assert.deepEqual(f.p.debits,[]);
 assert.equal((await db.pool.query('SELECT 1 FROM billing_charges WHERE organisation_id=$1',[f.organisationId])).rowCount,0);
 assert.equal((await f.post(choose,{venueId,dueNowCents:'1210'})).status,200);
 assert.deepEqual(f.p.debits,['collect']);
});

test('a refused payment shows the frozen price for a retry today',async()=>{
 const f=await expiredTrial();
 f.p.setDebit('failed');
 assert.equal((await f.post(choose)).status,200);
 await new BillingPriceStore(db.pool).publish({revision:2,effectiveFrom:new Date().toISOString().slice(0,10),currency:'EUR',
  prices:{connectedMonthlyCents:500,hostedMonthlyCents:2000},vatRateBasisPoints:2100});
 assert.deepEqual((await f.read())[0].connectedPrice,{currency:'EUR',netCents:1000,grossCents:1210});
 assert.equal((await f.read())[0].dueNowCents,1210);
 assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:'605'})).status,409);
 assert.equal((await f.post(choose)).status,200);
});

test('a saved choice can start for zero when its trial ends after another venue paid',async()=>{
 await publish();
 const f=await setup(),second=randomUUID();
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[second,f.organisationId,f.legalBusinessId]);
 for(const venueId of [f.venueId,second])assert.equal((await f.post(trial,{venueId})).status,200);
 await f.saveTax();await f.saveMethod();
 const chooseSecond=()=>f.post(choose,{venueId:second,dueNowCents:'0'});
 // The saved choice must still be outside the paying venue's month when the debit succeeds.
 const trialEnd=(await f.read()).find((v:{venueId:string})=>v.venueId===second).trial.endsOn;
 await new BillingStore(db.pool).execute({organisationId:f.organisationId,legalBusinessId:f.legalBusinessId},
  {key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},
  {type:'extend_trial',venueId:second,level:'connected',expectedEnd:trialEnd});
 await db.pool.query('UPDATE billing_venues SET plan_chosen=true WHERE venue_id=$1',[second]);
 const expire=(id:string)=>db.pool.query("UPDATE billing_trials SET started_on=(now() AT TIME ZONE 'UTC')::date-31,ends_on=(now() AT TIME ZONE 'UTC')::date-1 WHERE venue_id=$1",[id]);
 await expire(f.venueId);f.p.setDebit('succeeded');
 const first=(await f.read()).find((v:{venueId:string})=>v.venueId===f.venueId);
 assert.ok(first.dueNowCents>0);
 assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:String(first.dueNowCents)})).status,200);
 await expire(second);
 const readSecond=async()=> (await f.read()).find((v:{venueId:string})=>v.venueId===second);
 const row=await readSecond();
 assert.equal(row.level,'registered');assert.equal(row.planChosen,true);assert.equal(row.dueNowCents,0);
 assert.equal(row.paymentPending,undefined);
 assert.equal(row.sharedLastDay,undefined);
 assert.equal((await chooseSecond()).status,200);
 assert.equal((await readSecond()).level,'connected');assert.deepEqual(f.p.debits,['collect']);
 const payingVenue=async()=> (await f.read()).find((v:{venueId:string})=>v.venueId===f.venueId);
 const paid=await payingVenue();
 assert.ok(paid.lastPaidDay);
 assert.equal(paid.sharedLastDay,undefined);
 assert.equal((await readSecond()).sharedLastDay,paid.lastPaidDay);
 for(const action of [stop,keep]){
  assert.equal((await f.post(action,{venueId:second})).status,200);
  const joined=await readSecond();
  assert.equal(joined.stoppingOn,action===stop?paid.lastPaidDay:undefined);
  assert.equal(joined.planChosen,action===keep);
  assert.equal(joined.level,'connected');
  assert.equal(joined.lastPaidDay,undefined);
  assert.deepEqual(await payingVenue(),paid);
 }
 await new LifecycleStore(db.pool).request({venueId:f.venueId,operationId:randomUUID(),expectedRevision:0,kind:'cancel',fingerprint:'a'.repeat(64)});
 assert.equal((await readSecond()).sharedLastDay,paid.lastPaidDay);
 for(const action of [stop,keep])assert.equal((await f.post(action,{venueId:second})).status,200);
 assert.deepEqual(f.p.debits,['collect']);
});

async function startQuotedPlan(f:Awaited<ReturnType<typeof expiredTrial>>){
 const dueNowCents=String((await f.read())[0].dueNowCents);
 const response=await f.post(choose,{venueId:f.venueId,dueNowCents});
 assert.equal(response.status,200);
 return (await response.json()).venues[0];
}

test('only a debit refused after service started reports that the plan ended',async()=>{
 const immediate=await expiredTrial();
 immediate.p.setDebit('failed');
 const refused=await startQuotedPlan(immediate);
 assert.equal(refused.firstPayment.state,'failed');
 assert.equal(refused.planEnded,undefined);
 const f=await expiredTrial();
 f.p.setDebit('pending');
 const sent=await startQuotedPlan(f);
 assert.equal(sent.level,'connected');
 assert.equal(sent.lastPaidDay,undefined);
 const early=await expiredTrial(27);
 early.p.setDebit('pending');
 await startQuotedPlan(early);
 early.p.setDebit('failed');
 assert.equal((await early.read())[0].planEnded,undefined);
 const clock=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${db.schema},pg_catalog`});
 try{
  await clock.query(`CREATE FUNCTION ${db.schema}.clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT pg_catalog.clock_timestamp()+interval '4 days'$$`);
  await clock.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp(),absolute_expires_at=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[f.accountId]);
  f.p.setDebit('failed');
  const read=async()=> (await (await request(app(f,f.p,true,clock),f.session,'/api/account/billing/read',{})).json()).venues[0];
  await clock.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp(),absolute_expires_at=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[early.accountId]);
  const later=(await (await request(app(early,early.p,true,clock),early.session,'/api/account/billing/read',{})).json()).venues[0];
  assert.equal(later.trial,null);
  assert.equal(later.planEnded,undefined);
  const ended=await read();
  assert.equal(ended.firstPayment.state,'failed');
  assert.equal(ended.level,'registered');
  assert.equal(ended.planEnded,true);
  assert.deepEqual(await read(),ended);
 }finally{
  await clock.end();
  await db.pool.query(`DROP FUNCTION IF EXISTS ${db.schema}.clock_timestamp()`);
 }
});

const stop='/api/account/billing/stop',keep='/api/account/billing/keep';
for(const outcome of ['failed','succeeded'] as const)
test('Stop and Keep while the first debit is sent, then stopped when it '+outcome,async()=>{
 const f=await expiredTrial(),{venueId}=f;
 f.p.setDebit('pending');
 const sent=await startQuotedPlan(f);
 const last=(await db.pool.query('SELECT (connected_until-1)::text AS day FROM billing_charges WHERE first_venue_id=$1',[venueId])).rows[0].day;
 assert.equal(sent.debitLastDay,last);
 assert.equal(sent.lastPaidDay,undefined);
 const other=await owner();
 for(const action of [stop,keep]){
  assert.equal((await request(app(other),other.session,action,{venueId})).status,403);
  assert.equal((await request(app(f,f.p,false),f.session,action,{venueId})).status,503);
 }
 for(const action of [stop,keep,stop]){
  const response=await f.post(action);
  assert.equal(response.status,200);
  const plan=(await response.json()).venues[0];
  assert.equal(plan.planChosen,action===keep);
  assert.equal(plan.stoppingOn,action===stop?last:undefined);
  assert.equal(plan.level,'connected');
  assert.equal(plan.lastPaidDay,undefined);
 }
 assert.deepEqual(f.p.debits,['collect']);
 assert.equal((await f.post(choose,{venueId,dueNowCents:'0'})).status,409);
 f.p.setDebit(outcome);
 const final=(await f.read())[0];
 assert.equal(final.level,outcome==='failed'?'registered':'connected');
 assert.equal(final.lastPaidDay,outcome==='failed'?undefined:last);
 assert.equal(final.stoppingOn,outcome==='failed'?undefined:last);
 assert.equal(final.planChosen,false);
 assert.deepEqual(f.p.debits,['collect','read']);
 if(outcome==='succeeded'){
  const kept=(await (await f.post(keep)).json()).venues[0];
  assert.equal(kept.stoppingOn,undefined);
  assert.equal(kept.lastPaidDay,last);
  assert.equal(kept.planChosen,true);
  assert.deepEqual(f.p.debits,['collect','read']);
 }
});

test('a scheduled stop reports the last day of the plan even when processed late',async()=>{
 const f=await expiredTrial(),{venueId,organisationId,legalBusinessId}=f;
 f.p.setDebit('succeeded');
 const paid=await startQuotedPlan(f);
 const stopping=(await (await f.post(stop)).json()).venues[0];
 assert.equal(stopping.stoppingOn,paid.lastPaidDay);
 const clock=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${db.schema},pg_catalog`});
 try{
  await clock.query(`CREATE FUNCTION ${db.schema}.clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT pg_catalog.clock_timestamp()+interval '32 days'$$`);
  await clock.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp(),absolute_expires_at=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[f.accountId]);
  const overdue=(await (await request(app(f,f.p,true,clock),f.session,'/api/account/billing/read',{})).json()).venues[0];
  assert.equal(overdue.planChangeUnavailable,true);
  assert.equal(overdue.lastPaidDay,undefined);
  assert.equal(overdue.stoppingOn,undefined);
  const result=await new BillingStore(clock).applyRenewal({organisationId,legalBusinessId},venueId,addDays(paid.lastPaidDay,1),0);
  assert.equal(result.status,'downgraded');
  const ended=(await (await request(app(f,f.p,true,clock),f.session,'/api/account/billing/read',{})).json()).venues[0];
  assert.equal(ended.level,'registered');
  assert.equal(ended.stoppedLastDay,paid.lastPaidDay);
  assert.equal(ended.stoppingOn,undefined);
  assert.equal(ended.planEnded,undefined);
 }finally{
  await clock.end();
  await db.pool.query(`DROP FUNCTION IF EXISTS ${db.schema}.clock_timestamp()`);
 }
});

test('a cancelled venue hides Keep and refuses it',async()=>{
 const f=await expiredTrial();
 f.p.setDebit('succeeded');
 await startQuotedPlan(f);
 assert.equal((await f.post(stop)).status,200);
 await new LifecycleStore(db.pool).request({venueId:f.venueId,operationId:randomUUID(),expectedRevision:0,kind:'cancel',fingerprint:'a'.repeat(64)});
 const cancelled=(await f.read())[0];
 assert.equal(cancelled.stoppingOn,undefined);
 assert.equal(cancelled.planChangeUnavailable,true);
 assert.equal((await f.post(keep)).status,409);
});

test('a pending trial card cannot be stopped and a refusal leaves the free days intact',async()=>{
 const f=await expiredCard(4);
 const before=(await f.read())[0];
 const pending=await startQuotedPlan(f);
 assert.equal(pending.firstPayment.state,'pending');
 assert.equal((await f.post(stop)).status,409);
 f.p.setCard('failed');
 const failed=(await f.read())[0];
 assert.equal(failed.firstPayment.state,'failed');
 assert.deepEqual(failed.trial,before.trial);
 assert.equal(failed.planChosen,false);
 f.p.setCard('succeeded');
 const paid=await startQuotedPlan(f);
 assert.equal(paid.firstPayment.state,'succeeded');
 assert.ok(paid.lastPaidDay>before.trial.endsOn);
});

test('the trial quote and charge use the price on the first paid day',async()=>{
 const f=await expiredTrial(3);
 const before=(await f.read())[0];
 await new BillingPriceStore(db.pool).publish({revision:3,effectiveFrom:before.trial.endsOn,currency:'EUR',
  prices:{connectedMonthlyCents:1500,hostedMonthlyCents:2000},vatRateBasisPoints:2100});
 assert.equal((await f.read())[0].dueNowCents,1815);
 assert.equal((await f.post(choose,{venueId:f.venueId,dueNowCents:String(before.dueNowCents)})).status,409);
 assert.deepEqual(f.p.debits,[]);
 f.p.setDebit('succeeded');
 const paid=await startQuotedPlan(f);
 assert.deepEqual(paid.firstPayment,{grossCents:1815,state:'succeeded'});
 assert.ok(paid.lastPaidDay);
 assert.equal(before.quotedLastDay,paid.lastPaidDay);
});

import {generateKeyPairSync} from 'node:crypto';
import {createLeaseIssuer} from '@waitron-cloud/registration';
import {BackupKeyVault} from '../../backups/src/keys.ts';
import {createAccountApp} from '../src/app.ts';
import {prepareConnectionProof} from '../../registration/test/fixtures/action-proof.ts';
for(const state of ['pending','succeeded','card','sibling'] as const)test('no trial backup end after Start '+state,async()=>{
 const f=state==='card'?await expiredCard(25):await expiredTrial(25);
 const venueId=state==='sibling'?randomUUID():f.venueId;
 if(state==='sibling'){
  await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venueId,f.organisationId,f.legalBusinessId]);
  assert.equal((await f.post(trial,{venueId})).status,200);
 }
 const unused=()=>{throw Error('unexpected storage access');};
 const target=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:'https://cloud.example.test',production:true,rateKey:db.rateKey,trustedProxyIps:[]},
  planMode:'test-venue-levels',billingAccount:{accountIds:[f.accountId]},
  leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),
  captures:{vault:new BackupKeyVault(Buffer.alloc(32)),objects:unused,grant:unused}});
 const read=async()=> (await (await request(target,f.session,'/api/account/billing/read',{})).json()).venues.find((v:{venueId:string})=>v.venueId===venueId);
 const before=await read();
 assert.equal(before.backupEnd.scheduled,false);
 const expected=state==='succeeded'?'succeeded':'pending';
 if(state==='card')f.p.setCard('pending');else f.p.setDebit(expected);
 const payer=(v:{venueId:string})=>v.venueId===f.venueId;
 const dueNowCents=String((await f.read()).find(payer).dueNowCents);
 const charged=await f.post(choose,{venueId:f.venueId,dueNowCents});
 assert.equal(charged.status,200);
 assert.equal((await charged.json()).venues.find(payer).firstPayment.state,expected);
 if(state==='sibling')assert.equal((await f.post(choose,{venueId,dueNowCents:'0'})).status,200);
 await prepareConnectionProof(db.pool,f.accountId,f.session.token);
 const reply=await request(target,f.session,'/api/account/billing/schedule-test-backup-end',{venueId,trialEndsOn:before.trial.endsOn});
 assert.deepEqual([reply.status,(await read()).backupEnd],[409,undefined]);
});

import {queueBillingTrialReminders} from '../../registration/src/billing-trial-reminders.ts';
test('the last free day reminder skips a venue that already paid',async()=>{
 const f=await expiredTrial(29);
 const scan=async()=>{
  await queueBillingTrialReminders(db.pool,db.outbox);
  return (await db.pool.query("SELECT * FROM email_outbox WHERE kind='billing_trial_reminder'")).rows.filter(row=>{const message=db.outbox.open(row);return "venueId" in message&&message.venueId===f.venueId;});
 };
 const [notice]=await scan();
 assert.ok(notice);
 await db.pool.query('DELETE FROM email_outbox WHERE id=$1',[notice.id]);
 f.p.setDebit('succeeded');
 assert.equal((await startQuotedPlan(f)).firstPayment.state,'succeeded');
 assert.equal((await scan()).length,0);
});
