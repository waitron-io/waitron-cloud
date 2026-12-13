import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountRequest} from '../src/api.ts';

test('operator search accepts only venue summaries and the expected owner email',async t=>{
 const id='12345678-1234-4234-8234-123456789abc',email='owner@example.test';
 const venue={id,name:'Café Mirador',stopped:false},detail={...venue,ownerAccountId:id};
 const report={installationId:id,reportId:id,reportedAt:'2026-12-13T09:42:00.000Z',version:'1.24.0'};
 for(const [key,value] of [['location',{protocol:'https:'}],['document',{cookie:'__Host-cloud_csrf=browser-proof'}]] as const){
  const previous=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(()=>previous?Object.defineProperty(globalThis,key,previous):Reflect.deleteProperty(globalThis,key));
 }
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
