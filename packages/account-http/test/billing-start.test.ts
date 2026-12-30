import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {BillingPriceStore,LifecycleStore,OwnerTransferStore} from '@waitron-cloud/registration';
import {db,owner,app,request,start,verify,provider} from './billing-route-fixture.ts';

const choose='/api/account/billing/start',trial='/api/account/billing/start-trial';
const tax={legalName:'Test Cafe',address:'Main Street 1',taxNumber:'12345678Z'};
async function publish(){
 await new BillingPriceStore(db.pool).publish({revision:1,effectiveFrom:'2000-01-01',currency:'EUR',prices:{connectedMonthlyCents:1000,hostedMonthlyCents:2000},vatRateBasisPoints:2100});
}
async function setup(){
 const f=await owner(),p=provider(),target=app(f,p),venueId=f.venueId;
 const post=(path:string,body:object={venueId})=>request(target,f.session,path,body);
 const read=async()=> (await (await post('/api/account/billing/read',{})).json()).venues;
 const saveTax=async()=>assert.equal((await post('/api/account/billing/tax/save',{venueId,...tax})).status,200);
 async function saveMethod(){
  assert.equal((await post(start,{venueId,kind:'direct_debit'})).status,200);
  p.setResult({state:'verified',methodId:'token_'+p.calls[0]!.id,mandateId:'mandate_'+p.calls[0]!.id,lastFour:'0094'});
  assert.equal((await post(verify)).status,200);
 }
 return {...f,p,post,read,saveTax,saveMethod};
}

test('Start requires a published price and a verified method',async()=>{
 const f=await setup();
 assert.equal((await f.post(trial)).status,200);
 await f.saveTax();
 await f.saveMethod();
 assert.equal((await f.post(choose)).status,409);
 assert.equal((await f.read())[0].planChosen,false);

 await publish();
 assert.equal((await f.post(choose)).status,200);
 const other=await setup();
 assert.equal((await other.post(trial)).status,200);
 await other.saveTax();
 assert.equal((await other.post(start,{venueId:other.venueId,kind:'card'})).status,200);
 assert.equal((await other.post(choose)).status,409);
 assert.equal((await other.read())[0].planChosen,false);
});

test('Start saves only the chosen trial venue and never bills, schedules or shortens the trial',async()=>{
 await publish();
 const f=await setup(),sibling=randomUUID();
 const {venueId,organisationId,legalBusinessId,post,read}=f;
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[sibling,organisationId,legalBusinessId]);
 for(const id of [venueId,sibling])assert.equal((await post(trial,{venueId:id})).status,200);
 const before=await read();
 await f.saveMethod();
 assert.equal((await post(choose)).status,409);
 await f.saveTax();
 const other=await owner();
 assert.equal((await request(app(other),other.session,choose,{venueId})).status,403);
 assert.equal((await post(choose,{venueId:other.venueId})).status,403);
 for(const row of await read()){
  assert.equal(row.planChosen,false);
  assert.equal(row.paymentMethods.lastFour,'0094');
 }
 const calls=f.p.calls.length;
 for(let i=0;i<2;i++){
  const result=await post(choose);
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
 assert.equal(f.p.calls.length,calls);
 for(const table of ['billing_charges','billing_payment_attempts','billing_paid_periods'])
  assert.equal((await db.pool.query('SELECT 1 FROM '+table+' WHERE organisation_id=$1',[organisationId])).rowCount,0);
 assert.equal((await db.pool.query('SELECT 1 FROM billing_venues WHERE organisation_id=$1 AND scheduled_on IS NOT NULL',[organisationId])).rowCount,0);
});

test('Start refuses a venue outside a trial and a business with a production venue',async()=>{
 await publish();
 const f=await setup();
 await f.saveTax();
 await f.saveMethod();
 assert.equal((await f.post(choose)).status,409);
 assert.equal((await f.post(trial)).status,200);
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'production')",[randomUUID(),f.organisationId,f.legalBusinessId]);
 assert.equal((await f.post(choose)).status,403);
 assert.equal((await f.read()).find((v:{venueId:string})=>v.venueId===f.venueId).planChosen,false);
});

test('ownership transfer clears the choice and method for both owners but preserves billing history',async()=>{
 await publish();
 const from=await setup(),to=await setup();
 await from.saveTax();
 await from.saveMethod();
 assert.equal((await from.post(trial)).status,200);
 assert.equal((await from.post(choose)).status,200);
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
 assert.equal((await from.post(choose)).status,403);
 const received=(await to.read()).find((v:{venueId:string})=>v.venueId===from.venueId);
 assert.equal(received.planChosen,false);
 assert.deepEqual(received.paymentMethods,{selected:null,setup:null});
 assert.deepEqual(received.trial,previous.trial);
 assert.equal((await to.post(choose,{venueId:from.venueId})).status,409);
 assert.deepEqual(await history(),methods);
});

for(const reason of ['ended trial','already paid','leaving','removed','invalid Spanish tax number','changed provider account'])
 test('Start refuses the request for this reason - '+reason,async()=>{
  await publish();
  const f=await setup(),venueId=f.venueId;
  await f.saveTax();
  await f.saveMethod();
  assert.equal((await f.post(trial)).status,200);
  let choosePlan=()=>f.post(choose);
  switch(reason){
   case 'ended trial':
    await db.pool.query("UPDATE billing_trials SET started_on='2020-01-01',ends_on='2020-01-31' WHERE venue_id=$1",[venueId]);
    break;
   case 'already paid':
    await db.pool.query("UPDATE billing_venues SET level='connected' WHERE venue_id=$1",[venueId]);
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
    choosePlan=()=>request(app(f,f.p,true,db.pool,'stripe-test:acct_other'),f.session,choose,{venueId});
    break;
  }
  assert.equal((await choosePlan()).status,409);
  assert.deepEqual((await db.pool.query('SELECT plan_chosen FROM billing_venues WHERE venue_id=$1',[venueId])).rows,[{plan_chosen:false}]);
 });
