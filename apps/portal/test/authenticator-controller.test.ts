import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {AuthenticatorController} from '../src/authenticator-controller.ts';
import type {ApiResult} from '../src/api.ts';
const module = await import('../src/authenticator-controller.ts').catch(() => null);
const token='A'.repeat(43), expiresAt='2030-01-01T00:00:00.000Z';
const status={active:true,version:1,recoveryCodesRemaining:10,available:true};
const codes=Array.from({length:10},(_,i)=>i.toString(16).padStart(32,'0').toUpperCase());
const changed={status:'changed',active:true,recoveryCodes:codes};
function controller(replies: ApiResult<unknown>[], calls: {path:string;body:unknown}[] = []) {
  assert.ok(module?.AuthenticatorController,'authenticator controller is available');
  return new module.AuthenticatorController(()=>{},async <T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
    calls.push({path,body});assert.ok(replies.length,'unexpected request');return replies.shift()! as ApiResult<T>;
  });
}
const ok=(value:unknown):ApiResult<unknown>=>({ok:true,value});
const lost:ApiResult<unknown>={ok:false,status:0,code:'network_error',retryAfterMs:0};
const enrolment={pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP',expiresAt};
for(const kind of ['totp','recovery'] as const)for(const action of ['completeLogin'] as const){
  test(`${action} removes whitespace from ${kind} proof and preserves recovery hyphens`,async()=>{
    const calls:{path:string;body:unknown}[]=[];
    const c=controller([ok(action==='completeLogin'?{accountId:'owner'}:action==='begin'?enrolment:changed)],calls);
    c.account('owner');c.status=status;c.challenge={factorRequired:true,challengeToken:token,expiresAt};c.enrolment=enrolment;
    c.password=' current password ';c.proofKind=kind;
    c.proofCode=kind==='totp'?' \t123\u00a0456\n ':' ABCDEF01- 23456789-\tABCDEF01-23456789\n';c.confirmation=' \t654 321\n';
    await c[action]();
    const proof={kind,code:kind==='totp'?'123456':'ABCDEF01-23456789-ABCDEF01-23456789'};
    assert.deepEqual(calls,[{path:action==='completeLogin'?'/login/factor':`/authenticator/${action}`,body:action==='completeLogin'
      ?{challengeToken:token,proof}:{password:' current password ',proof,...(action==='activate'?{pendingToken:token,code:'654321'}:{})}}]);
    assert.equal(c.proofCode,'');assert.equal(c.confirmation,'');assert.equal(c.password,'');
  });
  test(`${action} keeps state and sends nothing for whitespace-only ${kind} proof`,async()=>{
    const calls:{path:string;body:unknown}[]=[];const c=controller([ok(changed)],calls);
    c.account('owner');c.status=status;c.challenge={factorRequired:true,challengeToken:token,expiresAt};c.enrolment=enrolment;
    c.password='current';c.proofKind=kind;c.proofCode=' \t\u00a0\n ';c.confirmation='654321';
    assert.equal(await c[action](),false);
    assert.deepEqual(calls,[]);assert.equal(c.pending,false);assert.equal(c.challenge?.challengeToken,token);
    assert.equal(c.enrolment,enrolment);assert.equal(c.password,'current');assert.equal(c.confirmation,'654321');
  });
}
for(const active of [false,true])test(`activation sends nothing for blank confirmation with active factor ${active}`,async()=>{
  const calls:{path:string;body:unknown}[]=[];const c=controller([ok(changed)],calls);
  c.account('owner');c.status={...status,active};c.enrolment=enrolment;c.password='current';c.proofCode='123456';c.confirmation=' \t\u00a0\n ';
  assert.equal(await c.activate(),false);assert.deepEqual(calls,[]);assert.equal(c.pending,false);assert.equal(c.enrolment,enrolment);
});
test('first enrolment and activation need no existing-factor proof',async()=>{
  const calls:{path:string;body:unknown}[]=[];const c=controller([ok(enrolment),ok(changed)],calls);
  c.account('owner');c.status={...status,active:false};c.password='current';await c.begin();
  c.password='current';c.confirmation=' 654 321 ';await c.activate();
  assert.deepEqual(calls,[{path:'/authenticator/begin',body:{}},
    {path:'/authenticator/activate',body:{pendingToken:token,code:'654321'}}]);
});
test('password second step stays in memory and failed completion is never automatically retried',async()=>{
  const calls:{path:string;body:unknown}[]=[];const c=controller([ok({factorRequired:true,challengeToken:token,expiresAt}),lost],calls);
  assert.equal(await c.startLogin('owner@example.test','password'),'factor');assert.equal(c.challenge?.challengeToken,token);
  c.proofCode=codes[0]!;c.proofKind='recovery';
  assert.equal(await c.completeLogin(),'reconcile');assert.equal(c.challenge,undefined);assert.equal(c.proofCode,'');
  assert.equal(await c.completeLogin(),false);assert.equal(calls.length,2);
  assert.deepEqual(calls[1],{path:'/login/factor',body:{challengeToken:token,proof:{kind:'recovery',code:codes[0]}}});
});
test('full login success, explicit refusals and Retry-After remain distinct',async()=>{
  const c=controller([ok({accountId:'owner'}),{ok:false,status:429,code:'rate_limited',retryAfterMs:60_000}]);
  assert.equal(await c.startLogin('owner@example.test','password'),'authenticated');
  assert.equal(await c.startLogin('owner@example.test','password'),false);assert.equal(c.error,'limited');
  assert.ok(c.retryAt>Date.now()+59_000);assert.equal(await c.startLogin('owner@example.test','password'),false);
});
test('management reply remains available to the caller after self-revocation fences account state',async()=>{
  const c=controller([ok(status),ok({pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Waitron%20Cloud:owner?secret=JBSWY3DPEHPK3PXP&issuer=Waitron%20Cloud',expiresAt}),ok(changed)]);
  c.account('owner');await c.load();c.password='current';c.proofKind='recovery';c.proofCode=codes[1]!;await c.begin();
  assert.ok(c.enrolment);assert.equal(c.password,'');assert.equal(c.proofCode,'');
  c.password='current';c.proofCode=codes[2]!;c.confirmation='123456';const reply=await c.activate();
  assert.deepEqual(reply,changed);c.account(undefined);assert.deepEqual(reply,changed);
  assert.equal(c.enrolment,undefined);assert.equal(c.password,'');assert.equal(c.confirmation,'');assert.equal(c.status,undefined);
});
test('lost management reply clears authority and requires sign-in and status reconciliation',async()=>{
  const calls:{path:string;body:unknown}[]=[];const c=controller([ok(status),lost],calls);
  c.account('owner');await c.load();c.password='current';c.proofCode='123456';
  assert.equal(await c.regenerate(),'reconcile');assert.equal(c.error,'factorChangeUncertain');
  assert.equal(c.password,'');assert.equal(c.proofCode,'');assert.equal(await c.regenerate(),false);assert.equal(calls.length,2);
});
test('fencing cancels stale login, status and enrolment replies and clears all temporary input',async()=>{
  assert.ok(module?.AuthenticatorController,'authenticator controller is available');
  for(const operation of ['startLogin','load','begin'] as const){
    let resolve!:(value:ApiResult<unknown>)=>void;const c=new module.AuthenticatorController(()=>{},async<T>():Promise<ApiResult<T>>=>new Promise(r=>{resolve=r as typeof resolve;}));
    c.account('owner');c.password='secret';c.proofCode='123456';c.confirmation='654321';
    const pending=operation==='startLogin'?c.startLogin('owner@example.test','secret'):c[operation]();
    c.fence();resolve(ok(operation==='load'?status:operation==='begin'?{pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP',expiresAt}:{factorRequired:true,challengeToken:token,expiresAt}));await pending;
    assert.equal(c.challenge,undefined);assert.equal(c.enrolment,undefined);assert.equal(c.status,undefined);assert.equal(c.password,'');assert.equal(c.proofCode,'');assert.equal(c.confirmation,'');assert.equal(c.pending,false);
  }
});
test('cancel, removal and regeneration send fresh authority and erase pending state',async()=>{
  const calls:{path:string;body:unknown}[]=[];const enrolment={pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP',expiresAt};
  const c=controller([ok(status),ok(enrolment),ok(undefined),ok(changed),ok({status:'changed',active:false})],calls);
  c.account('owner');await c.load();c.password='current';c.proofCode='123456';await c.begin();await c.cancel();
  assert.equal(c.enrolment,undefined);assert.deepEqual(calls[2],{path:'/authenticator/cancel',body:{pendingToken:token}});
  c.password='fresh';c.proofKind='recovery';c.proofCode=codes[0]!;assert.deepEqual(await c.regenerate(),changed);
  assert.deepEqual(calls[3],{path:'/authenticator/regenerate',body:{}});
  c.account('owner');c.status=status;c.password='fresh';c.proofCode=codes[1]!;
  assert.deepEqual(await c.remove(),{status:'changed',active:false});assert.equal(c.password,'');
});

test('a browser replay refusal after a lost committed management reply reconciles the ended session',async()=>{
  const calls:{path:string;body:unknown}[]=[];const c=controller([ok(status),{ok:false,status:403,code:'credentials_invalid',retryAfterMs:0},{ok:false,status:401,code:'unauthenticated',retryAfterMs:0}],calls);
  c.account('owner');await c.load();c.password='current';c.proofCode='123456';
  assert.equal(await c.regenerate(),'reconcile');assert.equal(c.error,'factorChangeUncertain');assert.deepEqual(calls.map(v=>v.path),['/authenticator','/authenticator/regenerate','/session']);
});
test('a refused management proof keeps a confirmed live account and never repeats the write',async()=>{
  const calls:{path:string;body:unknown}[]=[];const c=controller([ok(status),{ok:false,status:403,code:'credentials_invalid',retryAfterMs:0},ok({accountId:'owner',expiresAt})],calls);
  c.account('owner');await c.load();c.password='current';c.proofCode='123456';assert.equal(await c.remove(),false);assert.equal(c.error,'credentials');
  assert.deepEqual(calls.map(v=>v.path),['/authenticator','/authenticator/remove','/session']);
});
test('completion refusals also reconcile cookies without reusing consumed proof',async()=>{
  const c=controller([ok({factorRequired:true,challengeToken:token,expiresAt}),{ok:false,status:401,code:'credentials_invalid',retryAfterMs:0}]);
  await c.startLogin('owner@example.test','password');c.proofCode='123456';assert.equal(await c.completeLogin(),'reconcile');assert.equal(c.challenge,undefined);assert.equal(c.error,'credentials');
});

test('fencing also refuses delayed completions, active changes, cancellation and session reconciliation',async()=>{
  assert.ok(module?.AuthenticatorController,'authenticator controller is available');
  for(const operation of ['completeLogin','activate','remove','regenerate','cancel'] as const){
    let resolve!:(value:ApiResult<unknown>)=>void,changedCalls=0;const c:AuthenticatorController=new module.AuthenticatorController(()=>{changedCalls++;},async<T>():Promise<ApiResult<T>>=>new Promise(r=>{resolve=r as typeof resolve;}));
    c.account('owner');c.status=status;c.password='current';c.proofCode='123456';c.confirmation='654321';
    c.challenge={factorRequired:true,challengeToken:token,expiresAt};c.enrolment={pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP',expiresAt};
    const pending=c[operation]();c.fence();resolve(ok(operation==='completeLogin'?{accountId:'owner'}:operation==='cancel'?undefined:operation==='remove'?{status:'changed',active:false}:changed));
    const result=await pending;assert.equal(result,operation==='cancel'?undefined:false);assert.equal(c.challenge,undefined);assert.equal(c.enrolment,undefined);assert.equal(c.status,undefined);assert.equal(changedCalls,1,'stale responses cannot repaint the new view');
  }
  let resolve!:(value:ApiResult<unknown>)=>void;let calls=0;
  const c=new module.AuthenticatorController(()=>{},async<T>():Promise<ApiResult<T>>=>{
    if(calls++===0)return {ok:false,status:403,code:'credentials_invalid',retryAfterMs:0};
    return new Promise(r=>{resolve=r as typeof resolve;});
  });c.account('owner');c.status=status;c.password='current';c.proofCode='123456';const pending=c.regenerate();
  await new Promise(r=>setImmediate(r));c.fence();resolve({ok:false,status:401,code:'unauthenticated',retryAfterMs:0});assert.equal(await pending,false);assert.equal(c.error,undefined);
});

test('sign-in invalid input is a validation refusal rather than a service outage',async()=>{
  let redraws=0;
  const c=new module!.AuthenticatorController(()=>{redraws++;},async()=>({ok:false,status:400,code:'invalid_input',retryAfterMs:0}));
  assert.equal(await c.startLogin('ana..garcia@example.com','secret'),false);
  assert.equal(c.error,'invalid');assert.equal(c.pending,false);assert.equal(redraws,2);
});

for(const action of ['completeLogin'] as const)for(const kind of ['totp','recovery'] as const){
  test(`${action}: blank ${kind} proof gives feedback without a request or lost input`,async()=>{
    let redraws=0,requests=0;
    const c=new module!.AuthenticatorController(()=>{redraws++;},async()=>{requests++;return lost;});
    c.account('owner');c.status=status;c.challenge={factorRequired:true,challengeToken:token,expiresAt};c.enrolment=enrolment;
    c.password=' current password ';c.proofKind=kind;c.proofCode=' \t\u00a0\n ';c.confirmation='654321';
    assert.equal(await c[action](),false);
    assert.equal(c.error,'factorCodeRequired');assert.equal(redraws,1);assert.equal(requests,0);assert.equal(c.pending,false);
    assert.equal(c.requiredField,'proof');
    assert.equal(c.password,' current password ');assert.equal(c.proofCode,' \t\u00a0\n ');assert.equal(c.confirmation,'654321');
    assert.equal(c.enrolment,enrolment);assert.equal(c.challenge?.challengeToken,token);
  });
}
for(const active of [false,true])test(`activation: blank new code gives feedback with active factor ${active}`,async()=>{
  let redraws=0,requests=0;
  const c=new module!.AuthenticatorController(()=>{redraws++;},async()=>{requests++;return lost;});
  c.account('owner');c.status={...status,active};c.enrolment=enrolment;c.password='current';c.proofCode='123456';c.confirmation=' \t\u00a0\n ';
  assert.equal(await c.activate(),false);assert.equal(c.error,'factorCodeRequired');assert.equal(redraws,1);assert.equal(requests,0);
  assert.equal(c.pending,false);assert.equal(c.enrolment,enrolment);assert.equal(c.password,'current');assert.equal(c.proofCode,'123456');
});
for(const action of ['completeLogin','begin','activate','remove','regenerate'] as const)for(const gate of ['pending','cooldown'] as const){
  test(`${action}: blank input cannot replace an error during ${gate}`,async()=>{
    let redraws=0,requests=0;
    const c=new module!.AuthenticatorController(()=>{redraws++;},async()=>{requests++;return {ok:false,status:429,code:'rate_limited',retryAfterMs:60_000};});
    c.account('owner');if(gate==='cooldown'){await c.load();redraws=0;requests=0;}c.status=status;c.challenge={factorRequired:true,challengeToken:token,expiresAt};c.enrolment=enrolment;c.error='limited';
    c.pending=gate==='pending';
    await c[action]();assert.equal(c.error,'limited');assert.equal(redraws,0);assert.equal(requests,0);assert.equal(c.pending,gate==='pending');
  });
}

for(const action of ['completeLogin'] as const){
  test(`${action}: correcting missing input clears feedback before the request settles`,async()=>{
    let redraws=0,resolve!:(reply:ApiResult<unknown>)=>void;
    const calls:{path:string;body:unknown}[]=[];
    const c=new module!.AuthenticatorController(()=>{redraws++;},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
      calls.push({path,body});return new Promise(r=>{resolve=r as typeof resolve;});
    });
    c.account('owner');c.status=status;c.challenge={factorRequired:true,challengeToken:token,expiresAt};c.enrolment=enrolment;
    c.proofCode=action==='completeLogin'?'':'123 456';c.confirmation='654 321';
    await c[action]();assert.equal(c.error,action==='completeLogin'?'factorCodeRequired':'requiredPassword');assert.deepEqual(calls,[]);
    c.password=' current password ';c.proofCode='123 456';
    const pending=c[action]();assert.equal(c.pending,true);assert.equal(c.error,undefined);assert.equal(redraws,2);
    assert.equal(c.requiredField,undefined);
    assert.deepEqual(calls,[{path:action==='completeLogin'?'/login/factor':`/authenticator/${action}`,body:action==='completeLogin'
      ?{challengeToken:token,proof:{kind:'totp',code:'123456'}}
      :{password:' current password ',proof:{kind:'totp',code:'123456'},...(action==='activate'?{pendingToken:token,code:'654321'}:{})}}]);
    resolve(ok(action==='completeLogin'?{accountId:'owner'}:action==='begin'?enrolment:changed));await pending;
    assert.equal(c.error,undefined);assert.equal(c.pending,false);
  });
}
for(const context of [
  {action:'completeLogin',missing:'challenge'},
  {action:'begin',missing:'account'},
  {action:'activate',missing:'account'},
  {action:'remove',missing:'account'},
  {action:'regenerate',missing:'account'},
  {action:'activate',missing:'enrolment'},
] as const)for(const input of ['blank','filled'] as const){
  test(`${context.action}: missing ${context.missing} stays inert with ${input} input`,async()=>{
    let redraws=0,requests=0;
    const c=new module!.AuthenticatorController(()=>{redraws++;},async()=>{requests++;return lost;});
    if(context.missing!=='account')c.account('owner');c.status=status;
    if(context.missing!=='challenge')c.challenge={factorRequired:true,challengeToken:token,expiresAt};
    if(context.missing!=='enrolment')c.enrolment=enrolment;
    c.password=input==='filled'?'current':'';c.proofCode=input==='filled'?'123456':'';c.confirmation=input==='filled'?'654321':'';
    assert.equal(await c[context.action](),context.action==='begin'?undefined:false);
    assert.equal(c.error,undefined);assert.equal(redraws,0);assert.equal(requests,0);assert.equal(c.pending,false);
    assert.equal(c.password,input==='filled'?'current':'');assert.equal(c.proofCode,input==='filled'?'123456':'');
  });
}

for(const reset of ['fence','account','load'] as const)test(`required field moves between missing inputs and clears on ${reset}`,async t=>{
  let elapsed=0;t.mock.method(performance,'now',()=>elapsed);
  const c=controller([{ok:false,status:429,code:'rate_limited',retryAfterMs:60_000},ok(status)]);c.account('owner');c.status=status;c.enrolment=enrolment;
  await c.activate();assert.equal(c.requiredField,'confirmation');assert.equal(c.error,'factorCodeRequired');
  c.pending=true;c.password='';await c.activate();assert.equal(c.requiredField,'confirmation');
  c.pending=false;await c.load();c.requiredField='confirmation';await c.activate();assert.equal(c.requiredField,'confirmation');
  elapsed=60_000;
  if(reset==='fence')c.fence();else if(reset==='account')c.account('other');else await c.load();
  assert.equal(c.requiredField,undefined);assert.equal(c.error,undefined);
});

for(const [status,cause] of [[408,'Interrupted'],[413,'Size'],[415,'Format']] as const)for(const action of ['startLogin','completeLogin','begin','activate','remove','regenerate','cancel'] as const)test(`${action} body refusal ${status} explains the cause`,async()=>{
 const calls:{path:string;body:unknown}[]=[];
 const statusFixture={active:true,version:1,recoveryCodesRemaining:10,available:true};
 const c=controller([{ok:false,status,code:'invalid_input',retryAfterMs:0}],calls);
 c.account('owner');c.status={...statusFixture,active:true};c.challenge={factorRequired:true,challengeToken:token,expiresAt};c.enrolment=enrolment;
 c.password='current';c.proofCode='123456';c.confirmation='654321';
 if(action==='startLogin')await c.startLogin('owner@example.test','current');else await c[action]();
 assert.equal(c.error,`${action==='startLogin'?'factorSignIn':action==='completeLogin'?'factorVerify':'factor'}Request${cause}`);
 assert.equal(c.pending,false);assert.equal(calls.length,1);assert.equal(c.password,'');assert.equal(c.proofCode,'');
 assert.equal(calls[0]?.path,action==='startLogin'?'/login':action==='completeLogin'?'/login/factor':`/authenticator/${action}`);
});


test('email sign-in keeps its browser challenge and posts the six-digit mailbox code to its own completion route',async()=>{
  const calls:{path:string;body:unknown}[]=[];
  const c=controller([ok({emailRequired:true,challengeToken:token,expiresAt}),ok({accountId:'owner'})],calls);
  assert.equal(await c.startLogin('owner@example.test','password'),'factor');
  assert.equal(c.challenge?.challengeToken,token);c.proofKind='totp';c.proofCode=' 000 123 ';
  assert.equal(await c.completeLogin(),'authenticated');assert.equal(c.challenge,undefined);assert.equal(c.proofCode,'');
  assert.deepEqual(calls[1],{path:'/login/email',body:{challengeToken:token,code:'000123'}});
});


test('a password-only mailbox check keeps its challenge and cannot use a saved recovery code',async()=>{
  const calls:{path:string;body:unknown}[]=[];
  const c=controller([ok({emailRequired:true,challengeToken:token,expiresAt,rememberBrowserAllowed:true}),{ok:false,status:401,code:'credentials_invalid',retryAfterMs:0},ok({accountId:'owner'})],calls);
  await c.startLogin('owner@example.test','password');c.proofKind='recovery';c.proofCode='A'.repeat(32);
  assert.equal(await c.completeLogin(),false);assert.equal(calls.length,1);
  c.proofCode='123456';assert.equal(await c.completeLogin(),false);assert.equal(c.challenge?.challengeToken,token);
  c.proofCode='654321';assert.equal(await c.completeLogin(),'authenticated');assert.equal(calls.length,3);
});

for(const code of ['12345','1234567','12345a','123456'])test(`an emailed code ${code} that is malformed or refused is marked under its field`,async()=>{
  const calls:{path:string;body:unknown}[]=[],refused={ok:false,status:401,code:'credentials_invalid',retryAfterMs:0} as const;
  const c=controller([ok({emailRequired:true,challengeToken:token,expiresAt}),refused],calls);
  await c.startLogin('owner@example.test','password');c.proofCode=code;
  assert.equal(await c.completeLogin(),false);assert.deepEqual([c.error,c.requiredField,calls.length],['connectCodeWrong','proof',code==='123456'?2:1]);
});
test('a recovery code in place of the emailed one keeps its own sentences',async()=>{
  const refused={ok:false,status:401,code:'credentials_invalid',retryAfterMs:0} as const;
  const c=controller([ok({emailRequired:true,challengeToken:token,expiresAt}),refused]);
  await c.startLogin('owner@example.test','password');c.proofKind='recovery';c.proofCode='ABC';
  assert.equal(await c.completeLogin(),false);assert.deepEqual([c.error,c.requiredField],['factorCodeInvalid','proof']);
  c.proofCode='A'.repeat(32);assert.equal(await c.completeLogin(),false);assert.deepEqual([c.error,c.requiredField],['connectCodeWrong',undefined]);
});

test('remember browser is explicit, applies only to the email step and clears on navigation',async()=>{
 const calls:{path:string;body:unknown}[]=[],c=controller([ok({emailRequired:true,challengeToken:token,expiresAt}),ok({accountId:'owner'})],calls);
 assert.equal(c.rememberBrowser,false);c.rememberBrowser=true;
 await c.startLogin('owner@example.test','password');c.proofCode='123456';await c.completeLogin();
 assert.deepEqual(calls[1],{path:'/login/email',body:{challengeToken:token,code:'123456',rememberBrowser:true}});
 c.fence();assert.equal(c.rememberBrowser,false);
});


test('a saved recovery code completes a passkey fallback without remembering a browser',async()=>{
 const calls:{path:string;body:unknown}[]=[],c=controller([ok({emailRequired:true,challengeToken:token,expiresAt}),ok({accountId:'owner'})],calls);
 await c.startLogin('owner@example.test','password');c.proofKind='recovery';c.proofCode='A'.repeat(32);c.rememberBrowser=true;
 assert.equal(await c.completeLogin(),'authenticated');
 assert.deepEqual(calls[1],{path:'/login/recovery',body:{challengeToken:token,code:'A'.repeat(32)}});
 assert.equal(c.proofCode,'');assert.equal(c.challenge,undefined);
});


test('a new password challenge starts on its ordinary code choice after recovery use',async()=>{
 const c=controller([ok({emailRequired:true,challengeToken:token,expiresAt})]);c.proofKind='recovery';
 await c.startLogin('owner@example.test','password');assert.equal(c.proofKind,'totp');
});

for (const failed of [false, true]) test('an older load cannot restore a removed app after a fresh read, failed=' + failed, async () => {
  let release!: () => void;
  const old = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  assert.ok(module);
  const c = new module.AuthenticatorController(() => {}, async <T>() => {
    const active = first;
    first = false;
    if (active) await old;
    else if (failed) return lost as ApiResult<T>;
    return {ok: true, value: {...status, active} as T};
  });
  c.account('owner');
  const loading = c.load();
  assert.equal(await c.reread(), !failed);
  release();
  await loading;
  assert.equal(c.status?.active, failed);
  assert.equal(c.pending, false);
});
