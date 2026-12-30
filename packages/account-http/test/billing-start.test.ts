import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {validBillingView} from '../../../apps/portal/src/billing-types.ts';
import {BillingPriceStore} from '@waitron-cloud/registration';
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
  assert.equal(validBillingView(saved),true);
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
