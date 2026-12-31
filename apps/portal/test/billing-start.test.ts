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
 p.setCard('succeeded');
 const result=await post('/api/account/billing/start',{venueId,dueNowCents:'1210'});
 assert.equal(result.status,200);
 const saved=await result.json();
 assert.ok(validBillingView(saved));
 assert.equal(saved.venues[0]?.planChosen,true);
 assert.deepEqual(saved.venues[0]?.firstPayment,{state:'succeeded',grossCents:1210});
 assert.equal(saved.venues[0]?.paymentMethods?.lastFour,'0123');
});

test('only a pending card may offer a validated test bank form',()=>{
 const bankStep={mechanism:['iframe','browser'],method:'POST',redirect_url:'https://portal.test/account/billing/bank-return',url:'https://eu-test.oppwa.com/check',payload:{creq:'example'}};
 const view=(step:unknown,state='pending',extra={})=>({venues:[{venueId:'11111111-1111-4111-8111-111111111111',
  level:'registered',canStartTrial:false,trial:null,firstPayment:{state,grossCents:1210,bankStep:step},...extra}]});
 assert.ok(validBillingView(view({...bankStep,extra:true})));
 for(const bad of [{mechanism:'popup'},{method:'GET'},{url:'http://eu-test.oppwa.com/'},{url:'https://eu-test.oppwa.com@other.test/'},
  {payload:[]},{payload:{}},{payload:{creq:42}},{mechanism:['unknown']}])assert.equal(validBillingView(view({...bankStep,...bad})),false);
 assert.equal(validBillingView(view(bankStep,'succeeded')),false);
 assert.equal(validBillingView(view(bankStep,'pending',{debitSentOn:'2026-12-31'})),false);
});
