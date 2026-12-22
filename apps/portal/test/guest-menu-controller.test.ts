import assert from 'node:assert/strict';
import {test} from 'node:test';
import {RemoteController} from '../src/remote-controller.ts';
import {validRemoteView} from '../src/remote-types.ts';
import type {ApiResult} from '../src/api.ts';
import {accountRequest} from '../src/api.ts';
const id='12345678-1234-4234-8234-123456789abc',venueId='22345678-1234-4234-8234-123456789abc';
const menu={version:1,venueId,live:true,revision:1,state:'off'};
const view={installationId:id,revision:1,revoked:false,names:null,guestMenu:menu,service:{state:'unconfigured',health:'unknown',observedAt:null,validUntil:null}};

test('the real portal decoder accepts guest sharing confirmations',async t=>{
 const previousLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),previousDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=synthetic-proof'}});
 t.after(()=>{for(const [key,value] of [['location',previousLocation],['document',previousDocument]] as const){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}});
 let headers:Record<string,string>|undefined;
 t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{headers=init?.headers as Record<string,string>;return Response.json({...menu,state:'blocked'});});
 const result=await accountRequest('/guest-menu/takedown',{venueId});
 assert.equal(headers?.['X-CSRF-Token'],'synthetic-proof');assert.equal(result.ok,true);
});

test('the portal validates the venue and live sharing state',()=>{
 assert.equal(validRemoteView(view),true);
 for(const patch of [{venueId:'wrong'},{live:false},{state:'current'},{state:'unknown'},{revision:-1}])assert.equal(validRemoteView({...view,guestMenu:{...menu,...patch}}),false);
});
test("the portal accepts Waitron's block and refuses a malformed one",()=>{
 const waitronBlock={ground:'law',rule:'Synthetic law, article 1',facts:'A synthetic fact.',explanation:'Article 1 forbids it.',reportLed:true,scope:null,challenge:null,since:'2026-12-22T10:00:00.000Z'};
 const valid=(patch:object)=>validRemoteView({...view,guestMenu:{...menu,state:'blocked',waitronBlock,...patch}});
 const order={...waitronBlock,ground:'order',scope:'Spain',challenge:'Appeal to the synthetic court.'};
 for(const block of [waitronBlock,{...waitronBlock,ground:'terms',reportLed:false},order])assert.equal(valid({waitronBlock:block}),true);
 assert.equal(valid({state:'off'}),false,'a block with sharing allowed contradicts itself');
 for(const wrong of [null,'text',[],{}])assert.equal(valid({waitronBlock:wrong}),false);
 for(const patch of [{ground:'other'},{rule:''},{rule:'x'.repeat(1001)},{facts:' '},{facts:'x'.repeat(4001)},{explanation:''},{explanation:'x'.repeat(4001)},{scope:'Spain'},{scope:undefined},{challenge:'Appeal.'},
  {reportLed:'yes'},{since:'yesterday'},{since:undefined}])assert.equal(valid({waitronBlock:{...waitronBlock,...patch}}),false,JSON.stringify(patch).slice(0,40));
 for(const patch of [{scope:null},{scope:7},{scope:'x'.repeat(501)},{challenge:null},{challenge:' '},{challenge:'x'.repeat(1001)}])
  assert.equal(valid({waitronBlock:{...order,...patch}}),false,JSON.stringify(patch).slice(0,40));
});
test('sharing actions bind the venue and discard a reply after the account changes',async()=>{
 const calls:{path:string;body?:Record<string,unknown>}[]=[];
 let finish:((result:ApiResult<unknown>)=>void)|undefined,hold=false;
 const c=new RemoteController(()=>{},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
  calls.push({path,body});
  if(path==='/remote-access/status')return {ok:true,value:view as T};
  if(hold)return new Promise(resolve=>{finish=resolve as typeof finish;});
  return {ok:true,value:{...menu,revision:2,state:'blocked'} as T};
 });
 c.account('owner');await c.open(id);await c.setGuestMenuBlocked(true);
 assert.deepEqual(calls.at(-1),{path:'/guest-menu/takedown',body:{venueId}});
 assert.equal(c.view?.guestMenu?.state,'blocked');
 hold=true;const enabling=c.setGuestMenuBlocked(false);c.account('other');
 assert.ok(finish);finish({ok:true,value:{...menu,revision:3,state:'off'}});await enabling;
 assert.equal(c.view,undefined);
});
