import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BillingPriceStore} from '@waitron-cloud/registration';
import {app,db,owner,provider,request,start,verify} from '../../../packages/account-http/test/billing-route-fixture.ts';
import {validBillingView} from '../src/billing-types.ts';

test('the portal accepts a trial choice with a verified card from the Billing API',async()=>{
 const f=await owner(),p=provider(),target=app(f,p),venueId=f.venueId;
 const post=(path:string,body:object={venueId})=>request(target,f.session,path,body);
 await new BillingPriceStore(db.pool).publish({revision:1,effectiveFrom:'2000-01-01',currency:'EUR',prices:{connectedMonthlyCents:1000,hostedMonthlyCents:2000},vatRateBasisPoints:2100});
 assert.equal((await post('/api/account/billing/start-trial')).status,200);
 assert.equal((await post('/api/account/billing/tax/save',{venueId,legalName:'Test Cafe',address:'Main Street 1',taxNumber:'12345678Z'})).status,200);
 assert.equal((await post(start,{venueId,kind:'card'})).status,200);
 p.setResult({state:'verified',methodId:'token_'+p.calls[0]!.id,mandateId:null,lastFour:'0123'});
 assert.equal((await post(verify)).status,200);
 const result=await post('/api/account/billing/start',{venueId,dueNowCents:'0'});
 assert.equal(result.status,200);
 const saved=await result.json();
 assert.ok(validBillingView(saved));
 assert.equal(saved.venues[0]?.planChosen,true);
 assert.equal(saved.venues[0]?.paymentMethods?.lastFour,'0123');
});
