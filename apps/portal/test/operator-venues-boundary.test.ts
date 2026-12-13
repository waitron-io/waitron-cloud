import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {accountRequest} from '../src/api.ts';
import {OperatorVenuesController} from '../src/operator-venues-controller.ts';

const id='12345678-1234-4234-8234-123456789abc',email='owner@example.test';
const venue={id,name:'Café Mirador',stopped:false},detail={...venue,ownerAccountId:id};
const report={installationId:id,reportId:id,reportedAt:'2026-12-13T09:42:00.000Z',version:'1.24.0'};

function setBrowserProof(t:TestContext){
 for(const [key,value] of [['location',{protocol:'https:'}],['document',{cookie:'__Host-cloud_csrf=browser-proof'}]] as const){
  const previous=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(()=>previous?Object.defineProperty(globalThis,key,previous):Reflect.deleteProperty(globalThis,key));
 }
}

test('operator search accepts only venue summaries and the expected owner email',async t=>{
 setBrowserProof(t);
 let reply:unknown;
 t.mock.method(globalThis,'fetch',async()=>Response.json(reply));
 const read=(suffix:string,body:Record<string,string>)=>accountRequest('/operator/venues/'+suffix,body);

 reply={venues:[detail]};
 assert.deepEqual(await read('read',{venueId:id}),{ok:true,value:reply});
 assert.equal((await read('read',{query:'mirador'})).ok,false);
 reply={venues:[{...detail,ownerAccountId:'unexpected'}]};
 assert.equal((await read('read',{venueId:id})).ok,false);
 reply={venues:[venue]};
 assert.equal((await read('read',{query:'mirador'})).ok,true);

 reply={reports:[report]};
 assert.deepEqual(await read('reports/find',{venueId:id}),{ok:true,value:reply});
 for(const invalid of [{...report,description:'Private details'},{...report,reportedAt:'yesterday'},{...report,version:'v1'}]){
  reply={reports:[invalid]};
  assert.equal((await read('reports/find',{venueId:id})).ok,false);
 }
 reply={email};
 assert.deepEqual(await read('owner-account/reveal-email',{venueId:id,ownerAccountId:id}),{ok:true,value:reply});
 for(const invalid of [{email:''},{email:'not an email'},{email,accountId:id}]){
  reply=invalid;
  assert.equal((await read('owner-account/reveal-email',{venueId:id,ownerAccountId:id})).ok,false);
 }
});

test('a rate-limited email reveal tells the operator to wait',async t=>{
 setBrowserProof(t);
 t.mock.method(globalThis,'fetch',async (url:string)=>{
  if(url.endsWith('/read'))return Response.json({venues:[detail]});
  if(url.endsWith('/reports/find'))return Response.json({reports:[report]});
  assert.ok(url.endsWith('/owner-account/reveal-email'));
  return Response.json({error:'rate_limited'},{status:429,headers:{'retry-after':'30'}});
 });
 const operator=new OperatorVenuesController(()=>{});
 operator.account('operator');
 await operator.read(id);
 await operator.revealEmail();
 assert.equal(operator.emailError,'limited');
 assert.equal(operator.ownerEmail,undefined);
 assert.ok(operator.waiting>0);
 operator.clear();
 await operator.read(id);
 assert.equal(operator.error,'limited');
});

test('a rate-limited report list explains the shared wait',{timeout:3000},async t=>{
 setBrowserProof(t);
 t.mock.method(globalThis,'fetch',async (url:string)=>{
  if(url.endsWith('/read'))return Response.json({venues:[detail]});
  assert.ok(url.endsWith('/reports/find'));
  return Response.json({error:'rate_limited'},{status:429,headers:{'retry-after':'30'}});
 });
 let finish!:()=>void;
 const limited=new Promise<void>(resolve=>{finish=resolve;});
 const operator=new OperatorVenuesController(()=>{if(operator.waiting)finish();});
 operator.account('operator');
 await operator.read(id);
 await limited;
 assert.equal(operator.reportsError,'limited');
 assert.ok(operator.waiting>0);
});

test('a blank search shows the hint without using the operator request limit',async t=>{
 setBrowserProof(t);
 const send=t.mock.method(globalThis,'fetch',async()=>Response.json({error:'invalid_input'},{status:400}));
 const operator=new OperatorVenuesController(()=>{});
 operator.account('operator');
 await operator.search('   ');
 assert.equal(operator.error,'operatorVenueSearchHint');
 assert.equal(send.mock.callCount(),0);
});
