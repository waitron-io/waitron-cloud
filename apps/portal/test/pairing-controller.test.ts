import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PairingController} from '../src/pairing-controller.ts';
import type {ApiResult} from '../src/api.ts';
import {translations} from '../src/locale.ts';
const requestId='12345678-1234-4234-8234-123456789abc';
const business={organisationId:requestId,legalBusinessId:'22345678-1234-4234-8234-123456789abc',organisationName:'Café Sol',legalBusinessName:'Sol SL',countryCode:'ES'};
const view={requestId,venueId:'32345678-1234-4234-8234-123456789abc',environment:'test',expiresAt:new Date(Date.now()+600000).toISOString(),state:'awaiting_cloud'};
for(const [status,cause] of [[408,'Interrupted'],[413,'Size'],[415,'Format']] as const)for(const action of ['inspect','approve'] as const)
test(`${action} explains request-body refusal ${status} and retains the entered pairing details`,async()=>{
  const controller=new PairingController(()=>{},async<T>():Promise<ApiResult<T>>=>({ok:false,status,code:'invalid_input',retryAfterMs:0}));
  controller.open(requestId);controller.account('owner');controller.code='12345678';controller.businesses=[business];controller.selected=business.legalBusinessId;controller.view={...view,environment:'test',state:'awaiting_cloud'};const prior=controller.view;
  await controller[action]();
  assert.equal(controller.error,`${action==='approve'?'pairingApprove':'pairing'}Request${cause}`);assert.equal(controller.pending,false);
  assert.equal(controller.view,prior);assert.equal(controller.code,'12345678');assert.equal(controller.selected,business.legalBusinessId);
  for(const locale of ['en','es'] as const){
    const c=translations[locale];assert.equal(c[controller.error!],c[`requestBody${cause}`]+(status===408?` ${action==='approve'?c.pairApprove:c.pairInspect}.`:''));
  }
});
test('inspection never approves; approval uses only an offered business and stays recoverable after a lost reply',async()=>{
  const calls:{path:string;body?:Record<string,unknown>}[]=[];let lose=false;
  const controller=new PairingController(()=>{},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
    calls.push({path,body});
    return lose?{ok:false,status:0,code:'network_error',retryAfterMs:0}:{ok:true,value:(path.endsWith('businesses')?{businesses:[business]}:path.endsWith('inspect')?view:{...view,...business,state:'awaiting_local'}) as T};
  });
  controller.open(requestId);controller.account('account');await controller.load();
  assert.equal(controller.selected,business.legalBusinessId);controller.code='12345678';
  await controller.inspect();assert.equal(controller.view?.venueId,view.venueId);assert.equal(calls.filter(c=>c.path.endsWith('approve')).length,0);
  controller.selected='not-offered';await controller.approve();assert.equal(calls.filter(c=>c.path.endsWith('approve')).length,0);
  controller.selected=business.legalBusinessId;lose=true;await controller.approve();assert.equal(controller.error,'pairUncertain');assert.equal(controller.code,'12345678');
  lose=false;await controller.approve();assert.equal(controller.view?.state,'awaiting_local');
  assert.deepEqual(calls.at(-1)?.body,{requestId,code:'12345678',organisationId:business.organisationId,legalBusinessId:business.legalBusinessId});
});
test('an account change clears private choices and fences delayed replies while preserving the pending request',async()=>{
  let release!:(value:ApiResult<unknown>)=>void;
  const controller=new PairingController(()=>{},<T>()=>new Promise<ApiResult<T>>(resolve=>{release=resolve as typeof release;}));
  controller.open(requestId);controller.account('first');const loading=controller.load();
  controller.code='12345678';controller.account(undefined);assert.equal(controller.code,'');assert.equal(controller.requestId,requestId);
  controller.account('second');release({ok:true,value:{businesses:[business]}});await loading;
  assert.deepEqual(controller.businesses,[]);assert.equal(controller.pending,false);
});
test('rate limits prevent writes, invalid code is local, and a mismatched reply never becomes confirmable',async t=>{
  let elapsed=0;t.mock.method(performance,'now',()=>elapsed);
  let calls=0;let limited=true;
  const controller=new PairingController(()=>{},async<T>():Promise<ApiResult<T>>=>{calls++;return limited?{ok:false,status:429,code:'rate_limited',retryAfterMs:60000}:{ok:true,value:{...view,requestId:business.legalBusinessId} as T};});
  controller.open(requestId);controller.account('first');controller.code='bad';await controller.inspect();assert.equal(calls,0);assert.equal(controller.codeError,true);
  controller.code='12345678';await controller.inspect();assert.equal(controller.error,'limited');await controller.inspect();assert.equal(calls,1);
  elapsed=60000;limited=false;await controller.inspect();assert.equal(controller.error,'unavailable');assert.equal(controller.view,undefined);
});
test('changing accounts while approval waits discards the old approval',async()=>{
  let finish!:(value:ApiResult<unknown>)=>void;
  const controller=new PairingController(()=>{},async<T>(path:string):Promise<ApiResult<T>>=>{
    if(path.endsWith('approve'))return new Promise(resolve=>{finish=resolve as typeof finish;});
    return {ok:true,value:(path.endsWith('businesses')?{businesses:[business]}:view) as T};
  });
  controller.open(requestId);controller.account('first');await controller.load();controller.code='12345678';await controller.inspect();
  const approval=controller.approve();controller.account('second');finish({ok:true,value:{...view,...business,state:'awaiting_local'}});await approval;
  assert.equal(controller.view,undefined);assert.equal(controller.code,'');assert.deepEqual(controller.businesses,[]);
});
test('multiple businesses require an explicit choice from the permitted list',async()=>{
  const second={...business,organisationId:'42345678-1234-4234-8234-123456789abc',legalBusinessId:'52345678-1234-4234-8234-123456789abc',organisationName:'Other group',legalBusinessName:'Other SL'};
  const approvals:Record<string,unknown>[]=[];
  const controller=new PairingController(()=>{},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
    if(path.endsWith('approve'))approvals.push(body!);
    return {ok:true,value:(path.endsWith('businesses')?{businesses:[business,second]}:path.endsWith('inspect')?view:{...view,...second,state:'awaiting_local'}) as T};
  });
  controller.open(requestId);controller.account('owner');await controller.load();assert.equal(controller.selected,'');
  controller.code='12345678';await controller.inspect();await controller.approve();assert.equal(approvals.length,0);assert.equal(controller.error,'pairChoice');
  controller.selected=second.legalBusinessId;await controller.approve();assert.equal(approvals.at(-1)?.organisationId,second.organisationId);
});
for(const mismatch of [
  {organisationId:view.venueId}, {legalBusinessId:view.venueId},
  {venueId:business.legalBusinessId}, {state:'awaiting_cloud'},
])test(`approval rejects changed binding ${JSON.stringify(mismatch)} and retains the choice for retry`,async()=>{
  const controller=new PairingController(()=>{},async<T>(path:string):Promise<ApiResult<T>>=>({ok:true,value:(path.endsWith('businesses')?{businesses:[business]}:path.endsWith('inspect')?view:{...view,...business,state:'awaiting_local',...mismatch}) as T}));
  controller.open(requestId);controller.account('owner');await controller.load();controller.code='12345678';await controller.inspect();await controller.approve();
  assert.equal(controller.error,'unavailable');assert.equal(controller.view?.state,'awaiting_cloud');assert.equal(controller.view?.venueId,view.venueId);assert.equal(controller.selected,business.legalBusinessId);
});

for(const [code,expected] of [[' 12345678','12345678'],['12345678 ','12345678'],[' 12345678 ','12345678'],['\t01234567\n','01234567']] as const)for(const approve of [false,true])
test(`${approve?'approval':'inspection'} trims outer whitespace from ${JSON.stringify(code)}`,async()=>{
  const calls:{path:string;body?:Record<string,unknown>}[]=[];
  const controller=new PairingController(()=>{},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
    calls.push({path,body});
    return {ok:true,value:(path.endsWith('businesses')?{businesses:[business]}:path.endsWith('approve')?{...view,...business,state:'awaiting_local'}:view) as T};
  });
  controller.open(requestId);controller.account('owner');await controller.load();
  if(approve){controller.code='12345678';await controller.inspect();}
  controller.code=code;await (approve?controller.approve():controller.inspect());
  assert.equal(controller.error,undefined);assert.equal(controller.codeError,false);
  assert.equal(controller.code,expected);
  assert.deepEqual(calls.at(-1),{path:approve?'/pairing/approve':'/pairing/inspect',body:approve
    ?{requestId,code:expected,organisationId:business.organisationId,legalBusinessId:business.legalBusinessId}
    :{requestId,code:expected}});
  assert.equal(controller.view?.state,approve?'awaiting_local':'awaiting_cloud');
});
for(const code of ['1234 5678','1234\t5678','1234567','123456789','        ','１２３４５６７８'])for(const approve of [false,true])
test(`${approve?'approval':'inspection'} still refuses malformed code ${JSON.stringify(code)} locally`,async()=>{
  const calls:string[]=[];
  const controller=new PairingController(()=>{},async<T>(path:string):Promise<ApiResult<T>>=>{
    calls.push(path);return {ok:true,value:(path.endsWith('businesses')?{businesses:[business]}:view) as T};
  });
  controller.open(requestId);controller.account('owner');await controller.load();
  if(approve){controller.code='12345678';await controller.inspect();}
  const before=calls.length;controller.code=code;await (approve?controller.approve():controller.inspect());
  assert.equal(controller.error,'pairCodeError');assert.equal(controller.codeError,true);assert.equal(calls.length,before);
});

function linkedPairing(businessesReady?: Promise<void>) {
  const inspections: unknown[] = [];
  const controller = new PairingController(() => {}, async <T>(path: string, body?: Record<string, unknown>): Promise<ApiResult<T>> => {
    if (path === '/pairing/businesses') {
      await businessesReady;
      return {ok: true, value: {businesses: [business]} as T};
    }
    assert.equal(path, '/pairing/inspect');
    inspections.push(body);
    return {ok: true, value: view as T};
  });
  controller.open(requestId, '01234567');
  return {controller, inspections};
}

test('a linked code checks once after the first account and business list arrive', async () => {
  const {controller, inspections} = linkedPairing();
  controller.account(undefined);
  await controller.load();
  assert.deepEqual(inspections, []);
  assert.equal(controller.code, '');
  controller.account('first', false);
  await controller.load();
  assert.deepEqual(inspections, []);
  assert.equal(controller.loaded, false);
  controller.account('first');
  assert.equal(controller.code, '');
  await Promise.all([controller.load(), controller.load()]);
  await controller.load();
  assert.deepEqual(inspections, [{requestId, code: '01234567'}]);
  assert.deepEqual(controller.view, view);
});

for (const exit of ['sign out', 'switch accounts', 'replace the request', 'leave the journey'] as const) {
  test(`a linked code does not carry over when you ${exit}`, async () => {
    const {controller, inspections} = linkedPairing();
    controller.account('first');
    if (exit === 'sign out') controller.account(undefined);
    if (exit === 'replace the request') controller.open(business.legalBusinessId);
    if (exit === 'leave the journey') controller.discardLinkedCode();
    controller.account(exit === 'switch accounts' ? 'second' : 'first');
    await controller.load();
    assert.deepEqual(inspections, []);
    assert.equal(controller.code, '');
    assert.equal(controller.loaded, true);
  });
}

test('a session outage fences the pending business list and keeps the unchecked code for the same account', async () => {
  let releaseBusinesses!: () => void;
  const businessesReady = new Promise<void>(resolve => { releaseBusinesses = resolve; });
  const {controller, inspections} = linkedPairing(businessesReady);
  controller.account('first');
  const loading = controller.load();
  controller.suspend();
  releaseBusinesses();
  await loading;
  assert.equal(controller.loaded, false);
  assert.deepEqual(inspections, []);

  controller.account('first');
  await controller.load();
  assert.deepEqual(inspections, [{requestId, code: '01234567'}]);
  assert.deepEqual(controller.view, view);
});

test('a final refusal ends completion checks while a temporary failure permits another read',async()=>{
  let calls=0;
  const controller=new PairingController(()=>{},async()=>{
    calls++;
    return {ok:false,status:calls===1?503:calls===2?408:400,code:'pairing_unavailable',retryAfterMs:0};
  });
  controller.open(requestId);controller.account('owner');controller.code='12345678';
  controller.view={...view,...business,environment:'test',state:'awaiting_local'};
  await controller.checkCompletion();
  assert.equal(controller.error,undefined);
  await controller.checkCompletion();
  assert.equal(controller.error,undefined);
  await controller.checkCompletion();
  assert.equal(controller.error,'pairUnavailable');
  await controller.checkCompletion();
  assert.equal(calls,3);
});

test('a late completion cannot connect a different business or account',async()=>{
  let release!:()=>void;
  const approved={...view,...business,environment:'test',state:'awaiting_local'} as const;
  const controller=new PairingController(()=>{},async<T>()=>{
    await new Promise<void>(resolve=>{release=resolve;});
    return {ok:true,value:{...approved,state:'complete',legalBusinessId:controller.view?requestId:business.legalBusinessId} as T};
  });
  controller.open(requestId);controller.account('owner');controller.code='12345678';
  controller.view=approved;
  const wrong=controller.checkCompletion();release();await wrong;
  assert.equal(controller.view,approved);
  const late=controller.checkCompletion();controller.account('second');release();await late;
  assert.equal(controller.view,undefined);
});

test('completion checks respect the server retry delay',async()=>{
  let calls=0;
  const controller=new PairingController(()=>{},async()=>{
    calls++;
    return {ok:false,status:429,code:'rate_limited',retryAfterMs:60000};
  });
  controller.open(requestId);controller.account('owner');controller.code='12345678';
  controller.view={...view,...business,environment:'test',state:'awaiting_local'};
  await controller.checkCompletion();
  await controller.checkCompletion();
  assert.equal(calls,1);
  assert.equal(controller.error,undefined);
  assert.ok(controller.waiting>0);
});
