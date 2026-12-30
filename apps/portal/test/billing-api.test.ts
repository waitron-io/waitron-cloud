import {BillingController} from '../src/billing-controller.ts';
import type {BillingVenue} from '../src/billing-types.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountRequest} from '../src/api.ts';
import {validBillingView} from '../src/billing-types.ts';

const venueId='11111111-1111-4111-8111-111111111111';
test('billing reads and trial writes send browser proof and accept only complete venue views',async t=>{
 const prior=['location','document'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=proof'}});
 t.after(()=>{for(const [key,value] of prior){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}});
 const venue={venueId,level:'registered',trial:null,canStartTrial:true};
 let value:unknown={venues:[venue]},status=200;const calls:{url:unknown;init:RequestInit|undefined}[]=[];
 t.mock.method(globalThis,'fetch',async(url:unknown,init?:RequestInit)=>{calls.push({url,init});return Response.json(value,{status});});
 assert.deepEqual(await accountRequest('/billing/read',{}),{ok:true,value:{venues:[venue]}});
 assert.equal(calls[0]!.url,'/api/account/billing/read');assert.equal(calls[0]!.init?.method,'POST');
 assert.equal((calls[0]!.init?.headers as Record<string,string>)['X-CSRF-Token'],'proof');
 const active={...venue,level:'connected',canStartTrial:false,trial:{level:'connected',startedOn:'2026-11-07',endsOn:'2026-12-07',state:'active',extended:false}};
 value={venues:[active]};assert.equal((await accountRequest('/billing/start-trial',{venueId})).ok,true);
 assert.deepEqual(JSON.parse(String(calls.at(-1)!.init?.body)),{venueId});
 value={venues:[{...venue,level:'hosted',canStartTrial:false}]};assert.equal((await accountRequest('/billing/read',{})).ok,true);
 for(const bad of [{...venue,venueId:'foreign'}, {...venue,canStartTrial:'yes'}, {...venue,level:'other'}, {...active,trial:{...active.trial,endsOn:'2026-02-30'}}, {...active,trial:{...active.trial,endsOn:'2026-11-07'}}]){
  value={venues:[bad]};assert.equal((await accountRequest('/billing/read',{})).ok,false);
 }
 value={venues:[venue,venue]};assert.equal((await accountRequest('/billing/read',{})).ok,false);
 value={error:'conflict',venues:[active]};status=409;
 assert.deepEqual(await accountRequest('/billing/start-trial',{venueId}),{ok:false,status:409,code:'conflict',retryAfterMs:0});
});

test('billing recognises malformed JSON only on its own 400 responses',async t=>{
 const prior=['location','document'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:''}});
 t.after(()=>{for(const [key,value] of prior){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}});
 let body:Record<string,string>={error:'invalid_input',reason:'malformed_json'},status=400;
 t.mock.method(globalThis,'fetch',async()=>Response.json(body,{status}));
 const invalid={ok:false,status,code:'invalid_input',retryAfterMs:0};
 assert.deepEqual(await accountRequest('/billing/read',{}),{...invalid,code:'malformed_json'});
 assert.deepEqual(await accountRequest('/alerts',{}),invalid);
 status=415;assert.deepEqual(await accountRequest('/billing/read',{}),{...invalid,status});
 status=400;body={error:'invalid_input'};assert.deepEqual(await accountRequest('/billing/read',{}),invalid);
});

test('billing retry delays subtract time spent reading the response body',async t=>{
 let elapsed=0;t.mock.method(performance,'now',()=>elapsed);
 const prior=['location','document'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:''}});
 t.after(()=>{for(const [key,value] of prior){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}});
 const response=new Response(null,{status:429,headers:{'retry-after':'10'}});
 t.mock.method(response,'json',async()=>{elapsed=4000;return {error:'rate_limited'};});
 t.mock.method(globalThis,'fetch',async()=>response);
 assert.deepEqual(await accountRequest('/billing/read',{}),{ok:false,status:429,code:'rate_limited',retryAfterMs:6000});
});

test('tax profile reads and save replies accept exact nullable strings but reject malformed profiles',async t=>{
 const prior=['location','document'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=proof'}});
 t.after(()=>{for(const [key,value] of prior){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}});
 const profile={legalName:'Retained\nname',address:null,taxNumber:'TEST-1'},venue={venueId,level:'registered',trial:null,canStartTrial:true};
 let taxProfile:unknown=profile;
 t.mock.method(globalThis,'fetch',async()=>Response.json({venues:[{...venue,taxProfile}]}));
 for(const path of ['/billing/read','/billing/tax/save'])assert.deepEqual(await accountRequest(path,{}),{ok:true,value:{venues:[{...venue,taxProfile:profile}]}});
 for(const malformed of [null,{}, {...profile,legalName:1},{...profile,address:[]},{...profile,extra:'not allowed'}]){
  taxProfile=malformed;assert.equal((await accountRequest('/billing/read',{})).ok,false);assert.equal((await accountRequest('/billing/tax/save',{})).ok,false);
 }
});

test('a published Connected price requires both EUR totals in whole cents',()=>{
 const venue={venueId,level:'registered',trial:null,canStartTrial:true};
 const price={currency:'EUR',netCents:1000,grossCents:1210};
 assert.equal(validBillingView({venues:[venue]}),true);
 assert.equal(validBillingView({venues:[{...venue,connectedPrice:price}]}),true);
 assert.equal(validBillingView({venues:[{...venue,connectedPrice:{currency:'EUR',netCents:0,grossCents:0}}]}),true);
 for(const connectedPrice of [null,{currency:'EUR',grossCents:1210},{...price,currency:'USD'},
  {...price,netCents:-1},{...price,grossCents:1210.5},{...price,grossCents:Number.MAX_SAFE_INTEGER+1},
  {...price,grossCents:999},{...price,revision:1}]){
  assert.equal(validBillingView({venues:[{...venue,connectedPrice}]}),false);
 }
});

test('Billing accepts the last free day of an ended trial only as a calendar date',()=>{
 const venue={venueId,level:'registered',trial:null,canStartTrial:false};
 const accepts=(endedTrialLastDay:string)=>validBillingView({venues:[{...venue,endedTrialLastDay}]});
 assert.equal(accepts('2028-02-29'),true);
 assert.equal(accepts('2027-02-29'),false);
});

test('one Start saves the tax details first and reads back a lost plan reply without repeating it',async t=>{
 const prior=['location','document'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=proof'}});
 t.after(()=>{for(const [key,value] of prior){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}});
 const taxProfile={legalName:'Cafe',address:'Main Street',taxNumber:'12345678Z'};
 const venue:BillingVenue={venueId,level:'registered',trial:null,canStartTrial:false,taxProfile,dueNowCents:1210,
  connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},paymentMethods:{selected:'card',setup:null},planChosen:false};
 const calls:unknown[]=[];
 let reply='saved';
 t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
  const route=url.slice('/api/account'.length);
  calls.push([route,JSON.parse(String(init.body))]);
  if(reply==='refused')return Response.json({error:'invalid_input'},{status:400});
  if(route==='/billing/start'){
   if(reply==='lost')throw new Error('lost');
   if(reply==='invalid')return Response.json({venues:[{...venue,planChosen:'yes'}]});
  }
  return Response.json({venues:[{...venue,planChosen:route!=='/billing/tax/save'}]});
 });
 for(reply of ['saved','lost','invalid','refused']){
  const controller=new BillingController(()=>{});
  controller.account('owner');
  controller.venues=[venue];controller.select(venueId);
  controller.editTax('address','');
  await controller.startPlan();
  assert.equal(controller.taxInvalid,'address');assert.deepEqual(calls,[]);
  controller.editTax('address',taxProfile.address);
  await controller.startPlan();
  if(reply==='refused'){
   assert.deepEqual(calls.splice(0),[['/billing/tax/save',{venueId,...taxProfile}]]);
   assert.equal(controller.error,'billingTaxInvalid');
   assert.equal(controller.venue?.planChosen,false);
   continue;
  }
  assert.deepEqual(calls.splice(0),[['/billing/tax/save',{venueId,...taxProfile}],['/billing/start',{venueId,dueNowCents:'1210'}],...(reply==='saved'?[]:[['/billing/read',{}]])]);
  assert.equal(controller.venue?.planChosen,true);
  assert.equal(controller.error,undefined);
 }
});
