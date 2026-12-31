import {validInstallation} from '../src/installation-types.ts';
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
test("the portal accepts Waitron's block and refuses a malformed one",async()=>{
 const waitronBlock={ground:'law',rule:'Synthetic law, article 1',facts:'A synthetic fact.',explanation:'Article 1 forbids it.',reportLed:true,authority:null,orderReference:null,orderDate:null,scope:null,challenge:null,since:'2026-12-22T10:00:00.000Z',ownerBlocked:false};
 const calls:string[]=[];
 const c=new RemoteController(()=>{},async<T>(path:string):Promise<ApiResult<T>>=>{
  calls.push(path);return {ok:true,value:{...view,guestMenu:{...menu,state:'blocked',waitronBlock}} as T};
 });
 c.account('owner');await c.open(id);await c.shareGuestMenuAgain();
 assert.deepEqual(calls,['/remote-access/status']);
 const valid=(patch:object)=>validRemoteView({...view,guestMenu:{...menu,state:'blocked',waitronBlock,...patch}});
 const order={...waitronBlock,ground:'order',rule:null,facts:null,authority:'Synthetic authority',orderReference:'1/2026',orderDate:'2026-12-21',scope:'Spain',challenge:'Appeal to the synthetic court.'};
 for(const block of [waitronBlock,{...waitronBlock,ground:'terms',reportLed:false},{...waitronBlock,ownerBlocked:true},order,{...order,scope:null}])assert.equal(valid({waitronBlock:block}),true);
 assert.equal(valid({waitronBlock:{...waitronBlock,contactEmail:'contact@example.test'}}),true);
 for(const contactEmail of ['','contact','javascript:alert(1)',null,7])assert.equal(valid({waitronBlock:{...waitronBlock,contactEmail}}),false,String(contactEmail));
 assert.equal(valid({state:'off'}),false,'a block with sharing allowed contradicts itself');
 for(const wrong of [null,'text',[],{}])assert.equal(valid({waitronBlock:wrong}),false);
 for(const patch of [{ground:'other'},{rule:''},{rule:'x'.repeat(1001)},{facts:' '},{facts:'x'.repeat(4001)},{explanation:''},{explanation:'x'.repeat(4001)},{scope:'Spain'},{scope:undefined},{challenge:'Appeal.'},
  {reportLed:'yes'},{since:'yesterday'},{since:undefined},{facts:null},{authority:'An authority'},{orderReference:'1'},{orderDate:'2026-12-21'},{ownerBlocked:'no'},{ownerBlocked:undefined}])assert.equal(valid({waitronBlock:{...waitronBlock,...patch}}),false,JSON.stringify(patch).slice(0,40));
 for(const patch of [{rule:'A law.'},{facts:'Our own facts.'},{authority:null},{authority:'x'.repeat(501)},{orderReference:' '},{orderReference:'x'.repeat(201)},{orderDate:null},{orderDate:'2026-02-30'},{orderDate:'21 Dec 2026'},{scope:undefined},{scope:' '},{scope:7},{scope:'x'.repeat(501)},{challenge:null},{challenge:' '},{challenge:'x'.repeat(1001)}])
  assert.equal(valid({waitronBlock:{...order,...patch}}),false,JSON.stringify(patch).slice(0,40));
});
test('a listed installation can say that Waitron blocked its menu, and nothing else in that place',()=>{
 const services=['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'ready',health:'healthy',failure:null,observedAt:null}));
 const id='12345678-1234-4234-8234-123456789abc';
 const installation={installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'production',revision:0,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,services};
 assert.equal(validInstallation(installation),true);assert.equal(validInstallation({...installation,menuBlockedByWaitron:true}),true);
 for(const menuBlockedByWaitron of [false,'yes',null])assert.equal(validInstallation({...installation,menuBlockedByWaitron}),false);
});
test('sharing actions bind the venue and discard a reply after the account changes',async()=>{
 const calls:{path:string;body?:Record<string,unknown>}[]=[];
 let finish:((result:ApiResult<unknown>)=>void)|undefined,hold=false;
 const c=new RemoteController(()=>{},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
  calls.push({path,body});
  if(path==='/remote-access/status')return {ok:true,value:{...view,guestMenu:{...menu,state:'blocked'}} as T};
  if(hold)return new Promise(resolve=>{finish=resolve as typeof finish;});
  return {ok:true,value:{...menu,revision:2,state:'off'} as T};
 });
 c.account('owner');await c.open(id);await c.shareGuestMenuAgain();
 assert.deepEqual(calls.at(-1),{path:'/guest-menu/enable',body:{venueId}});
 assert.equal(c.view?.guestMenu?.state,'off');
 await c.open(id);hold=true;const enabling=c.shareGuestMenuAgain();c.account('other');
 assert.ok(finish);finish({ok:true,value:{...menu,revision:3,state:'off'}});await enabling;
 assert.equal(c.view,undefined);
});
