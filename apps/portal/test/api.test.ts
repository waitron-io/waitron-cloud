import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountRequest } from '../src/api.ts';

test('credential writes send CSRF and validate accepted and completed responses',async t=>{
  const previousLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),previousDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=synthetic-proof'}});
  t.after(()=>{for(const [key,value] of [['location',previousLocation],['document',previousDocument]] as const){if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}});
  let reply=Response.json({status:'accepted'},{status:202}),calls=0;
  t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{calls++;assert.equal((init?.headers as Record<string,string>)['X-CSRF-Token'],'synthetic-proof');return reply;});
  assert.equal((await accountRequest('/security/email',{email:'new@example.test'})).ok,true);
  reply=Response.json({status:'other'},{status:202});assert.equal((await accountRequest('/security/email',{email:'new@example.test'})).ok,false);
  for(const path of ['/security/password','/security/email/verify']){reply=new Response(null,{status:204});assert.equal((await accountRequest(path,{})).ok,true);}
  reply=Response.json({error:'password_screening_unavailable'},{status:503});
  assert.deepEqual(await accountRequest('/security/password',{}),{ok:false,status:503,code:'password_screening_unavailable',retryAfterMs:0});
  assert.equal(calls,5);
});
test('account requests, sign-in included, say when the device has more than one touch point, and only then', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else Reflect.deleteProperty(globalThis, 'navigator'); });
  let headers = new Headers();
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init?: RequestInit) => { headers = new Headers(init?.headers); return Response.json({}); });
  for (const [maxTouchPoints, sent] of [[5, 'true'], [2, 'true'], [1, null], [0, null], [undefined, null]] as const) {
    Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {maxTouchPoints}});
    for (const [path, body] of [['/session', undefined], ['/login', {}], ['/login/factor', {}], ['/login/email', {}], ['/login/recovery', {}], ['/passkeys/authentication/verify', {}], ['/email-code/password', {}], ['/signup/complete', {}]] as const) {
      await accountRequest(path, body);
      assert.equal(headers.get('x-waitron-multi-touch'), sent, `${path} ${maxTouchPoints}`);
    }
  }
});
test('account requests never retry writes and distinguish transport failures', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('private network detail'); });
  assert.deepEqual(await accountRequest('/signup/request', {email: 'owner@example.test',locale:'es'}),
    {ok:false,status:0,code:'network_error',retryAfterMs:0});
  assert.equal(calls, 1);
});
test('account requests validate success bodies and honor both Retry-After forms', async t => {
  t.mock.method(performance, 'now', () => 0);
  const replies = [new Response('{}'), new Response('{"error":"rate_limited"}', {status:429,headers:{'retry-after':'90'}}),
    new Response('{"error":"temporarily_unavailable"}', {status:503,headers:{'retry-after':new Date(Date.now()+60_000).toUTCString()}})];
  t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  assert.equal((await accountRequest('/session')).ok, false);
  const limited = await accountRequest('/signup/request', {email:'owner@example.test'});
  assert.deepEqual(limited, {ok:false,status:429,code:'rate_limited',retryAfterMs:90_000});
  const unavailable = await accountRequest('/session');
  assert.ok(!unavailable.ok && unavailable.retryAfterMs > 58_000);
});
test('pairing reads validate named businesses and writes carry CSRF and bound views',async t=>{
  const org='12345678-1234-4234-8234-123456789abc',business='22345678-1234-4234-8234-123456789abc';
  const view={requestId:org,venueId:business,environment:'test',expiresAt:new Date().toISOString(),state:'awaiting_cloud'};
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=browser-proof'}});
  t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const) {if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
  let response:unknown={businesses:[{organisationId:org,legalBusinessId:business,organisationName:'Café Sol',legalBusinessName:'Sol SL',countryCode:'ES'}]};
  let options:RequestInit|undefined;
  t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{options=init;return Response.json(response);});
  assert.equal((await accountRequest('/pairing/businesses')).ok,true);
  response={businesses:[{organisationId:org,legalBusinessId:business,organisationName:'',legalBusinessName:'Sol SL',countryCode:'ES'}]};
  assert.equal((await accountRequest('/pairing/businesses')).ok,false);
  response=view;assert.equal((await accountRequest('/pairing/inspect',{requestId:org,code:'12345678'})).ok,true);
  assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],'browser-proof');
  for(const bad of [{...view,state:'other'},{...view,venueId:'x'},{...view,state:'awaiting_local'},{...view,environment:'preproduction'},{...view,expiresAt:'not-a-date'}]){
    response=bad;assert.equal((await accountRequest('/pairing/approve',{})).ok,false);
  }
  response={...view,state:'awaiting_local',organisationId:org,legalBusinessId:business,organisationName:'Café Sol',legalBusinessName:'Sol SL'};
  assert.equal((await accountRequest('/pairing/approve',{})).ok,true);
});

for(const code of ['venue_in_other_business','venue_went_live'])test(`API ${code}: only a 403 reply to an approval names the reason`,async t=>{
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=browser-proof'}});
  t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const) {if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
  let status=403;t.mock.method(globalThis,'fetch',async()=>Response.json({error:code},{status}));
  assert.deepEqual(await accountRequest('/pairing/approve',{}),{ok:false,status,code,retryAfterMs:0});
  assert.deepEqual(await accountRequest('/pairing/inspect',{}),{ok:false,status,code:'unexpected_response',retryAfterMs:0});
  status=400;assert.deepEqual(await accountRequest('/pairing/approve',{}),{ok:false,status,code:'unexpected_response',retryAfterMs:0});
});

test('passkey requests validate nested ceremony replies and carry CSRF only for account management', async t => {
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=browser-proof'}});
  t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const) {if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
  const ceremonyId='12345678-1234-4234-8234-123456789abc';
  let response:unknown={ceremonyId,options:{challenge:'challenge',rpId:'cloud.example.test',userVerification:'required'}};
  const requests:RequestInit[]=[];
  t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{requests.push(init!);return Response.json(response);});
  assert.equal((await accountRequest('/passkeys/authentication/options',{})).ok,true);
  assert.equal((requests.at(-1)?.headers as Record<string,string>)['X-CSRF-Token'],undefined);
  response={ceremonyId,options:{challenge:'challenge'}};
  assert.equal((await accountRequest('/passkeys/registration/options',{password:'secret'})).ok,false);
  response={ceremonyId,options:{challenge:'challenge',rp:{id:'cloud.example.test',name:'Waitron Cloud'},user:{id:'user',name:'owner@example.test',displayName:'owner@example.test'},pubKeyCredParams:[{type:'public-key',alg:-7}]}};
  assert.equal((await accountRequest('/passkeys/registration/options',{password:'secret'})).ok,true);
  assert.equal((requests.at(-1)?.headers as Record<string,string>)['X-CSRF-Token'],'browser-proof');
  response={id:ceremonyId,createdAt:new Date().toISOString(),lastUsedAt:null};
  assert.equal((await accountRequest('/passkeys/registration/verify',{ceremonyId,response:{id:'credential'}})).ok,true);
  assert.deepEqual(JSON.parse(String(requests.at(-1)?.body)),{ceremonyId,response:{id:'credential'}});
  response={passkeys:[{id:ceremonyId,createdAt:'not-a-date',lastUsedAt:null}]};
  assert.equal((await accountRequest('/passkeys')).ok,false);
});

test('account security requests validate session summaries and send CSRF on revoke', async t => {
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=browser-proof'}});
  t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const) {if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
  const id='12345678-1234-4234-8234-123456789abc';
  const summary={id,createdAt:'2026-09-26T00:00:00.000Z',lastUsedAt:'2026-09-26T00:20:00.000Z',expiresAt:'2026-09-26T00:50:00.000Z',current:true};
  let response=new Response(JSON.stringify({sessions:[summary]}),{headers:{'content-type':'application/json'}});
  let options:RequestInit|undefined;
  t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{options=init;return response;});
  assert.equal((await accountRequest('/sessions')).ok,true);
  response=Response.json({sessions:[summary,...Array.from({length:100},(_,index)=>({...summary,
    id:`12345678-1234-4234-8234-${String(index+1).padStart(12,'0')}`,current:false}))]});
  assert.equal((await accountRequest('/sessions')).ok,true);
  response=Response.json({sessions:[{...summary,current:'yes'}]});
  assert.equal((await accountRequest('/sessions')).ok,false);
  response=new Response(null,{status:204});
  assert.equal((await accountRequest('/sessions/revoke',{id})).ok,true);
  assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],'browser-proof');
});

test('authenticator responses use exact unions and matching status codes; management alone carries CSRF',async t=>{
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=browser-proof'}});
  t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const){if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
  const token='A'.repeat(43),expiresAt='2030-01-01T00:00:00.000Z';
  const challenge={factorRequired:true,challengeToken:token,expiresAt};
  let value:unknown=challenge,status=202,options:RequestInit|undefined;
  t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{options=init;return status===204?new Response(null,{status}):Response.json(value,{status});});
  assert.equal((await accountRequest('/login',{email:'owner@example.test',password:'current'})).ok,true);
  assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],undefined);
  for(const bad of [{...challenge,accountId:'owner'},{...challenge,factorRequired:false},{...challenge,challengeToken:'x'},{...challenge,expiresAt:'bad'}]){value=bad;assert.equal((await accountRequest('/login',{})).ok,false);}
  value=challenge;assert.equal((await accountRequest('/login/factor',{})).ok,false);status=200;assert.equal((await accountRequest('/login',{})).ok,false);
  value={accountId:'owner'};status=202;assert.equal((await accountRequest('/login',{})).ok,false);
  status=200;assert.equal((await accountRequest('/login/factor',{})).ok,true);
  assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],undefined);
  value={active:true,version:1,recoveryCodesRemaining:10,available:true};assert.equal((await accountRequest('/authenticator')).ok,true);
  for(const bad of [{active:true,version:0,recoveryCodesRemaining:10,available:true},{active:true,version:1,recoveryCodesRemaining:11,available:true},{active:true,version:1,recoveryCodesRemaining:10,available:true,secret:'private'}]){value=bad;assert.equal((await accountRequest('/authenticator')).ok,false);}
  const begin={pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP',expiresAt};
  value=begin;assert.equal((await accountRequest('/authenticator/begin',{password:'current'})).ok,true);
  assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],'browser-proof');
  for(const bad of [{...begin,pendingToken:'x'},{...begin,expiresAt:'bad'}]){value=bad;assert.equal((await accountRequest('/authenticator/begin',{})).ok,false);}
  for(const uri of ['https://totp/Cloud?secret=JBSWY3DPEHPK3PXP','otpauth://hotp/Cloud?secret=JBSWY3DPEHPK3PXP','otpauth://totp/Cloud?secret=OTHER','otpauth://user@totp/Cloud?secret=JBSWY3DPEHPK3PXP','otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP#extra']){value={...begin,uri};assert.equal((await accountRequest('/authenticator/begin',{})).ok,false);}
  const codes=Array.from({length:10},(_,i)=>i.toString(16).padStart(32,'0').toUpperCase());
  value={status:'changed',active:true,recoveryCodes:codes};assert.equal((await accountRequest('/authenticator/activate',{})).ok,true);assert.equal((await accountRequest('/authenticator/regenerate',{})).ok,true);
  value={status:'changed',active:true,recoveryCodes:[...codes.slice(1),codes[1]]};assert.equal((await accountRequest('/authenticator/activate',{})).ok,false);
  value={status:'changed',active:true,recoveryCodes:[...codes.slice(1),'not-a-code']};assert.equal((await accountRequest('/authenticator/activate',{})).ok,false);
  value={status:'changed',active:false};assert.equal((await accountRequest('/authenticator/remove',{})).ok,true);
  status=204;assert.equal((await accountRequest('/authenticator/cancel',{pendingToken:token})).ok,true);
});

test('translation consent accepts complete venue choices and refuses malformed or contradictory replies',async t=>{
 const venueId='12345678-1234-4234-8234-123456789abc';
 const choice={venueId,consented:true,consentedAt:'2026-10-14T10:00:00.000Z'};
 let value:unknown={consents:[choice]},status=200;
 t.mock.method(globalThis,'fetch',async()=>Response.json(value,{status}));
 assert.deepEqual(await accountRequest('/translation-consent'),{ok:true,value:{consents:[choice]}});
 for(const valid of [{consents:[]},{consents:[{venueId,consented:false,consentedAt:null}]}]){
  value=valid;assert.equal((await accountRequest('/translation-consent')).ok,true);
 }
 for(const invalid of [null,{},[],{consents:{}},{consents:[null]},
  {consents:[{...choice,venueId:'bad'}]},{consents:[{...choice,consented:'yes'}]},
  {consents:[{...choice,consentedAt:null}]},{consents:[{...choice,consentedAt:'bad'}]},
  {consents:[{...choice,consented:false}]},{consents:[choice,choice]}]){
  value=invalid;assert.deepEqual(await accountRequest('/translation-consent'),{ok:false,status:503,code:'unexpected_response',retryAfterMs:0});
 }
 value={consents:[choice]};status=202;assert.equal((await accountRequest('/translation-consent')).ok,false);
});

test('translation consent writes carry the unique browser token and never retry',async t=>{
 const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
 const document={cookie:'__Host-cloud_csrf=browser-proof'};
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:document});
 t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const){if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
 let options:RequestInit|undefined,calls=0;
 t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{calls++;options=init;return Response.json({consents:[]});});
 const body={venueId:'12345678-1234-4234-8234-123456789abc',choice:'agree',consentVersion:'providers-2027-01-01'};
 await accountRequest('/translation-consent',body);
 assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],'browser-proof');
 assert.equal(options?.method,'POST');assert.equal(options?.body,JSON.stringify(body));assert.equal(options?.credentials,'same-origin');assert.equal(calls,1);
 document.cookie='__Host-cloud_csrf=one; __Host-cloud_csrf=two';await accountRequest('/translation-consent',body);
 assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],'');
 await accountRequest('/translation-consent');assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],undefined);assert.equal(options?.method,'GET');
});

for (const path of ['/session', '/session/activity']) test(`${path} accepts only absent or true trial discovery hints`, async t => {
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:'__Host-cloud_csrf=browser-proof'}});
  t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const){if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
  const session={accountId:'owner',expiresAt:'2030-01-01T12:00:00Z'};
  let value:unknown=session;
  t.mock.method(globalThis,'fetch',async()=>Response.json(value));
  for(const valid of [session,{...session,billingTrialAvailable:true}]){
    value=valid;assert.equal((await accountRequest(path,path.endsWith('activity')?{}:undefined)).ok,true);
  }
  for(const hint of [false,null,'true',1,{}]){
    value={...session,billingTrialAvailable:hint};
    assert.equal((await accountRequest(path,path.endsWith('activity')?{}:undefined)).ok,false);
  }
});


test('email login validates a challenge response and only accepts a session answer on completion',async t=>{
  const challenge={emailRequired:true,challengeToken:'A'.repeat(43),expiresAt:'2030-01-01T00:00:00.000Z'};
  let status=202,body:unknown=challenge;
  t.mock.method(globalThis,'fetch',async()=>Response.json(body,{status}));
  assert.deepEqual(await accountRequest('/login',{}),{ok:true,value:challenge});
  for(const bad of [{...challenge,emailRequired:false},{...challenge,factorRequired:true},{...challenge,challengeToken:'x'}]){
    body=bad;assert.equal((await accountRequest('/login',{})).ok,false);
  }
  body=challenge;assert.equal((await accountRequest('/login/email',{})).ok,false);
  status=200;body={accountId:'owner'};assert.deepEqual(await accountRequest('/login/email',{}),{ok:true,value:body});
});

test('email recognition eligibility is optional and accepts only literal true',async t=>{
 const challenge={emailRequired:true,challengeToken:'A'.repeat(43),expiresAt:'2030-01-01T00:00:00.000Z',rememberBrowserAllowed:true};let body:unknown=challenge;
 t.mock.method(globalThis,'fetch',async()=>Response.json(body,{status:202}));
 assert.deepEqual(await accountRequest('/login',{}),{ok:true,value:challenge});
 for(const flag of [false,'true',1,null]){body={...challenge,rememberBrowserAllowed:flag};assert.equal((await accountRequest('/login',{})).ok,false);}
});


test('recovery-code replies distinguish creation, preserved codes and removal',async t=>{
 const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
 Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:''}});
 t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const){if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
 const codes=Array.from({length:10},(_,i)=>i.toString(16).padStart(32,'0').toUpperCase());
 let value:unknown={status:'changed',active:false,recoveryCodes:codes};
 t.mock.method(globalThis,'fetch',async()=>Response.json(value));
 assert.equal((await accountRequest('/authenticator/regenerate',{})).ok,true);
 assert.equal((await accountRequest('/authenticator/remove',{})).ok,false);
 value={status:'changed',active:true};assert.equal((await accountRequest('/authenticator/activate',{})).ok,true);
 assert.equal((await accountRequest('/authenticator/regenerate',{})).ok,false);
 value={status:'changed',active:false};assert.equal((await accountRequest('/authenticator/activate',{})).ok,false);
 value={accountId:'owner'};assert.equal((await accountRequest('/login/recovery',{})).ok,true);
 value={accountId:'owner',recoveryCodes:codes};assert.equal((await accountRequest('/login/recovery',{})).ok,false);
});

for (const path of ['/session', '/session/activity']) test(`${path} rejects malformed enrollment restrictions`, async t => {
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{cookie:''}});
  t.after(()=>{for(const [key,prior] of [['location',priorLocation],['document',priorDocument]] as const){if(prior)Object.defineProperty(globalThis,key,prior);else Reflect.deleteProperty(globalThis,key);}});
  let value:unknown;
  t.mock.method(globalThis,'fetch',async()=>Response.json(value));
  const session={accountId:'owner',expiresAt:'2030-01-01T12:00:00Z'};
  for(const hint of [false,'true',1,null]){
    value={...session,enrollmentRequired:hint};assert.equal((await accountRequest(path,path.endsWith('activity')?{}:undefined)).ok,false);
  }
  value={...session,enrollmentRequired:true};assert.equal((await accountRequest(path,path.endsWith('activity')?{}:undefined)).ok,true);
});

test('a sent code is accepted only with its token, its end and a wait of 0 to 60 whole seconds', async t => {
  const good = {token: 't'.repeat(43), expiresAt: new Date().toISOString(), resendInSeconds: 60};
  let status = 202, body: object = good;
  t.mock.method(globalThis, 'fetch', async () => Response.json(body, {status}));
  for (body of [good, {...good, resendInSeconds: 0}]) assert.deepEqual(await accountRequest('/email-code/request', {}), {ok: true, value: body});
  for (body of [{...good, token: 't'}, {...good, expiresAt: 'soon'}, {...good, resendInSeconds: 61}, {...good, resendInSeconds: -1}, {...good, resendInSeconds: 1.5}, {...good, resendInSeconds: '60'}])
    assert.equal((await accountRequest('/email-code/request', {})).ok, false, JSON.stringify(body));
  body = good; status = 200;
  assert.equal((await accountRequest('/email-code/request', {})).ok, false);
});
for (const [path, status, code, passes] of [
  ['request', 400, 'browser_check_failed', true], ['request', 503, 'browser_check_failed', true], ['request', 429, 'signup_rate_limited', true],
  ['request', 429, 'email_code_limited', true], ['request', 403, 'forbidden', true], ['request', 400, 'email_code_limited', false],
  ['check', 429, 'email_code_limited', false], ['password', 400, 'browser_check_failed', false],
] as const)
  test(`${status} ${code} from /email-code/${path} ${passes ? 'reaches the page' : 'is not expected there'}`, async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({error: code}, {status}));
    const result = await accountRequest('/email-code/' + path, {});
    assert.equal(!result.ok && result.code, passes ? code : 'unexpected_response');
  });
