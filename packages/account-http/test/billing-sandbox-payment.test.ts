import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import type {BillingEvent} from '@waitron-cloud/registration';
import {seedSandboxCharge} from './fixtures/billing-sandbox-charge.ts';
import {database} from './fixtures.ts';
import {chargeSumupSandbox} from '../src/billing-sandbox-payment.ts';
import {createSumupSandboxPaymentClient} from '../src/billing-method-providers.ts';

let db:Awaited<ReturnType<typeof database>>;
before(async()=>{db=await database();});
after(async()=>db?.close());
const merchant='MSYNTHETIC';
const event=():BillingEvent=>({key:randomUUID(),occurredAt:'2026-11-01T10:00:00.000Z',source:{kind:'internal'}});
function fixture(taxNumber?:string|null){
 return seedSandboxCharge(db.pool,{id:randomUUID(),kind:'card',provider:'sumup',providerAccountId:'sumup-sandbox:'+merchant,
  customerId:'synthetic-customer',methodId:randomUUID(),mandateId:null},taxNumber);
}

type Fixture=Awaited<ReturnType<typeof fixture>>;
function provider(f:Fixture,options:{lost?:'POST'|'PUT';status?:'PENDING'|'FAILED';deselect?:boolean;preflightFailsOnce?:boolean;replaceDuringPreflight?:boolean}={}){
 const writes:string[]=[],checkoutId=randomUUID();
 let checkout:Record<string,unknown>|undefined,preflightFails=options.preflightFailsOnce;
 const fetcher:typeof fetch=async(input,init)=>{
  const url=new URL(String(input)),verb=init?.method;
  assert.equal(url.origin,'https://api.sumup.com');
  if(url.pathname==='/v0.1/me'){
   if(preflightFails){preflightFails=false;return new Response(null,{status:503});}
   if(options.replaceDuringPreflight)await f.store.execute(f.scope,event(),{type:'set_method',method:{...f.method,id:randomUUID(),methodId:randomUUID()}});
   return Response.json({merchant_profile:{merchant_code:merchant,extdev:true}});
  }
  if(verb==='POST'){
   assert.equal(url.pathname,'/v0.1/checkouts');
   writes.push(verb);
   const body=JSON.parse(String(init?.body));
   const attempt=(await f.attempts()).find(item=>item.state==='pending');
   assert.equal(body.checkout_reference,attempt?.attemptId);
   checkout={...body,id:checkoutId,status:'PENDING'};
   if(options.deselect)await f.store.execute(f.scope,event(),{type:'set_method',method:null});
  }else if(verb==='PUT'){
   assert.equal(url.pathname,'/v0.1/checkouts/'+checkoutId);
   writes.push(verb);
   assert.ok((await f.attempts()).some(item=>item.state==='pending'&&item.providerPaymentId===checkoutId));
   assert.equal(JSON.parse(String(init?.body)).token,f.method.methodId);
   assert.ok(checkout);
   checkout.status=options.status??'PAID';
  }else if(url.pathname==='/v0.1/checkouts'){
   assert.equal(url.searchParams.get('checkout_reference'),(await f.attempts())[0]?.attemptId);
   return Response.json(checkout?[checkout]:[]);
  }else assert.equal(url.pathname,'/v0.1/checkouts/'+checkoutId);
  if(verb&&(verb==='POST'||verb==='PUT')&&verb===options.lost)return new Response(null,{status:503});
  return Response.json(verb==='PUT'?{...checkout,status:'PAID'}:checkout);
 };
 return {client:createSumupSandboxPaymentClient({sumupKey:'sandbox',fetcher}),writes};
}

async function charge(f:Fixture,client:ReturnType<typeof provider>['client'],requestKey=f.requestKey){
 return chargeSumupSandbox({pool:db.pool,client,scope:f.scope,chargeId:f.chargeId,requestKey});
}

test('concurrent starts for the same charge send one payment and create one paid period',async()=>{
 const f=await fixture(),p=provider(f);
 const attempts=await Promise.allSettled([charge(f,p.client),charge(f,p.client),charge(f,p.client,randomUUID())]);
 assert.ok(attempts.some(r=>r.status==='fulfilled'&&r.value?.state==='succeeded'));
 assert.deepEqual(p.writes,['POST','PUT']);
 const [attempt]=await f.attempts();
 assert.equal(attempt?.state,'succeeded');
 assert.equal((await f.attempts()).length,1);
 assert.deepEqual(await f.paid(),[{level:'connected',chargeId:f.chargeId,attemptId:attempt!.attemptId,from:'2026-11-01',until:'2026-12-01'}]);
});

test('a lost checkout creation reply allows reads only on this call and replay',async()=>{
 const f=await fixture(),p=provider(f,{lost:'POST'});
 await charge(f,p.client);await charge(f,p.client);
 assert.deepEqual(p.writes,['POST']);
 assert.deepEqual((await f.attempts()).map(a=>a.state),['pending']);
 assert.deepEqual(await f.paid(),[]);
});

test('a lost processing reply can be confirmed by reading the bound checkout',async()=>{
 const f=await fixture(),p=provider(f,{lost:'PUT'});
 assert.equal((await charge(f,p.client))?.state,'succeeded');
 assert.equal((await charge(f,p.client))?.state,'succeeded');
 assert.deepEqual(p.writes,['POST','PUT']);
 assert.equal((await f.paid()).length,1);
});

test('a paid processing response cannot create history while the checkout read is pending',async()=>{
 const f=await fixture(),p=provider(f,{status:'PENDING'});
 assert.equal((await charge(f,p.client))?.state,'pending');
 assert.deepEqual(p.writes,['POST','PUT']);
 assert.deepEqual(await f.paid(),[]);
});

test('removing the selected card before processing prevents the payment write',async()=>{
 const f=await fixture(),p=provider(f,{deselect:true});
 assert.equal((await charge(f,p.client))?.state,'pending');
 assert.deepEqual(p.writes,['POST']);
 assert.deepEqual(await f.paid(),[]);
});

test('missing saved tax details prevent attempt reservation and provider writes',async()=>{
 const f=await fixture(null),p=provider(f);
 await assert.rejects(()=>charge(f,p.client),/billing_sandbox.tax_details_required/);
 assert.deepEqual(await f.attempts(),[]);
 assert.deepEqual(p.writes,[]);
});


test('SumUp preflight failure leaves the request key available for the next call',async()=>{
 const f=await fixture(),p=provider(f,{preflightFailsOnce:true});
 await assert.rejects(()=>charge(f,p.client),/billing_methods.provider_unavailable/);
 assert.deepEqual(await f.attempts(),[]);
 assert.deepEqual(p.writes,[]);
 assert.equal((await charge(f,p.client))?.state,'succeeded');
 assert.deepEqual(p.writes,['POST','PUT']);
});

test('a confirmed failed checkout creates no paid history and permits a new request key',async()=>{
 const f=await fixture(),declined=provider(f,{status:'FAILED'});
 assert.equal((await charge(f,declined.client))?.state,'failed');
 assert.deepEqual(declined.writes,['POST','PUT']);
 assert.deepEqual(await f.paid(),[]);
 const retry=provider(f);
 assert.equal((await charge(f,retry.client,randomUUID()))?.state,'succeeded');
 assert.deepEqual((await f.attempts()).map(a=>a.state).sort(),['failed','succeeded']);
 assert.equal((await f.paid()).length,1);
});


test('changing the card during preflight refuses a reservation for the newer card',async()=>{
 const f=await fixture(),p=provider(f,{replaceDuringPreflight:true});
 await assert.rejects(()=>charge(f,p.client),/billing_sandbox.saved_card_required/);
 assert.deepEqual(await f.attempts(),[]);
 assert.deepEqual(p.writes,[]);
});

test('standalone checkout keeps a rejected creation pending for reconciliation',async()=>{
 const f=await fixture();
 const client=createSumupSandboxPaymentClient({sumupKey:'sandbox',fetcher:async(input,init)=>{
  if(init?.method==='POST')return Response.json({error_code:'INVALID_REQUEST'},{status:400});
  return Response.json(String(input).endsWith('/me')?{merchant_profile:{merchant_code:merchant,extdev:true}}:[]);
 }});
 assert.equal((await charge(f,client)).state,'pending');
 assert.deepEqual(await f.paid(),[]);
});
