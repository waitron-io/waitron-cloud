import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AccountSecurityController} from '../src/account-security-controller.ts';
import type {ApiResult} from '../src/api.ts';

test('credential changes clear secrets, publish accepted email guidance and end a changed-password session',async()=>{
  const calls:{path:string;body?:Record<string,unknown>}[]=[],ended:string[]=[];
  const request=async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{calls.push({path,body});return {ok:true,value:{status:'accepted'} as T};};
  const c=new AccountSecurityController(()=>{},reason=>{ended.push(reason??'expired');},request);c.account('owner');
  c.newEmail='new@example.test';await c.change('email','es');
  assert.deepEqual(calls[0],{path:'/security/email',body:{email:'new@example.test',locale:'es'}});
  assert.equal(c.notice,'emailChangeSent');assert.equal(c.newEmail,'');assert.equal(ended.length,0);
  c.newPassword='A synthetic replacement password';await c.change('password','en');
  assert.equal(c.newPassword,'');assert.deepEqual(ended,['signedOut']);assert.equal(c.notice,'passwordChanged');
});
test('credential changes fence replies after navigation and never replay an uncertain write',async()=>{
  let finish:(v:ApiResult<unknown>)=>void=()=>{};let calls=0;
  const c=new AccountSecurityController(()=>{},()=>{throw new Error('stale reply ended the new account');},async<T>()=>{calls++;return new Promise<ApiResult<T>>(resolve=>{finish=resolve as typeof finish;});});
  c.account('first');c.newPassword='A synthetic replacement password';const pending=c.change('password','en');c.account('second');finish({ok:true,value:undefined});await pending;
  assert.equal(c.newPassword,'');assert.equal(c.notice,undefined);assert.equal(calls,1);
  const uncertain=new AccountSecurityController(()=>{},()=>{},async()=>({ok:false,status:0,code:'network_error',retryAfterMs:0}));
  uncertain.account('owner');uncertain.newEmail='new@example.test';await uncertain.change('email','en');
  assert.equal(uncertain.error,'credentialChangeUncertain');assert.equal(uncertain.newEmail,'');
});

for(const [kind,status,code,want] of [['password',503,'password_screening_unavailable','unavailable'],['password',503,'temporarily_unavailable','unavailable'],['email',503,'temporarily_unavailable','unavailable'],['verify',403,'proof_required','emailChangeInvalid']] as const)
  test(`credential ${kind} ${code} gives its own guidance`,async()=>{
    const controller=new AccountSecurityController(()=>{},()=>{},async()=>({ok:false,status,code,retryAfterMs:1000}));
    controller.account('owner');controller.newEmail='new@example.test';controller.newPassword='A synthetic replacement password';await controller.change(kind,'en','a'.repeat(43));
    assert.equal(controller.error,want);
    if(kind==='email')assert.equal(controller.newEmail,'new@example.test');
    if(kind==='password')assert.equal(controller.newPassword,'A synthetic replacement password');
  });

const current = {id: '12345678-1234-4234-8234-123456789abc', createdAt: '2026-09-26T00:00:00.000Z',
  lastUsedAt: '2026-09-26T00:20:00.000Z', expiresAt: '2026-09-26T00:50:00.000Z', current: true};
const other = {id: '22345678-1234-4234-8234-123456789abc', createdAt: '2026-09-25T22:00:00.000Z',
  lastUsedAt: '2026-09-26T00:10:00.000Z', expiresAt: '2026-09-26T00:40:00.000Z', current: false};

test('account changes fence late session lists', async () => {
  let finish: ((value: ApiResult<{sessions: typeof current[]}>) => void) | undefined;
  const request = <T>(): Promise<ApiResult<T>> => new Promise(resolve => {
    finish = resolve as (value: ApiResult<{sessions: typeof current[]}>) => void;
  });
  const controller = new AccountSecurityController(() => {}, () => {}, request);
  controller.account('owner');
  const loading = controller.load();
  controller.account('different');
  finish?.({ok: true, value: {sessions: [current]}});
  await loading;
  assert.deepEqual(controller.sessions, []);
  assert.equal(controller.loaded, false);
  assert.equal(controller.pending, false);
});

test('a lost revoke reply is reconciled by the passive session list', async () => {
  let sessions = [current, other];
  const calls: {path: string; body?: Record<string, unknown>}[] = [];
  const request = async <T>(path: string, body?: Record<string, unknown>): Promise<ApiResult<T>> => {
    calls.push({path, body});
    if (path === '/sessions') return {ok: true, value: {sessions} as T};
    sessions = [current];
    return {ok: false, status: 0, code: 'network_error', retryAfterMs: 0};
  };
  const controller = new AccountSecurityController(() => {}, () => {}, request);
  controller.account('owner');
  await controller.load();
  await controller.revoke(other.id);
  assert.deepEqual(calls.slice(-2), [{path: '/sessions/revoke', body: {id: other.id}}, {path: '/sessions', body: undefined}]);
  assert.deepEqual(controller.sessions, [current]);
  assert.equal(controller.notice, 'sessionRevoked');
  assert.equal(controller.error, undefined);
});

test('current-session loss and stale authority trigger the normal session recheck', async () => {
  let ended = 0;
  let response: ApiResult<unknown> = {ok: false, status: 0, code: 'network_error', retryAfterMs: 0};
  const request = async <T>(path: string): Promise<ApiResult<T>> => {
    if (path === '/sessions/revoke') return response as ApiResult<T>;
    return {ok: false, status: 401, code: 'unauthenticated', retryAfterMs: 0};
  };
  const controller = new AccountSecurityController(() => {}, () => { ended++; }, request);
  controller.account('owner');
  controller.sessions = [current]; controller.loaded = true;
  await controller.revoke(current.id);
  assert.equal(ended, 1);
  assert.equal(controller.error, undefined);

  response = {ok: false, status: 401, code: 'unauthenticated', retryAfterMs: 0};
  controller.sessions = [other]; controller.loaded = true;
  await controller.revoke(other.id);
  assert.equal(ended, 2);
});

test('an unavailable initial list remains explicitly retryable', async () => {
  let available = false;
  const request = async <T>(): Promise<ApiResult<T>> => available
    ? {ok: true, value: {sessions: [current]} as T}
    : {ok: false, status: 503, code: 'temporarily_unavailable', retryAfterMs: 0};
  const controller = new AccountSecurityController(() => {}, () => {}, request);
  controller.account('owner');
  await controller.load();
  assert.equal(controller.loaded, false);
  assert.equal(controller.error, 'unavailable');
  available = true;
  await controller.load();
  assert.equal(controller.loaded, true);
  assert.deepEqual(controller.sessions, [current]);
  controller.fence();
  assert.equal(controller.loaded, false);
});

test('a failed reconciliation marks a stale session list for retry', async () => {
  let lists = 0;
  const request = async <T>(path: string): Promise<ApiResult<T>> => {
    if (path === '/sessions/revoke') return {ok: true, value: undefined as T};
    if (lists++ === 0) return {ok: true, value: {sessions: [current, other]} as T};
    return {ok: false, status: 503, code: 'temporarily_unavailable', retryAfterMs: 0};
  };
  const controller = new AccountSecurityController(() => {}, () => {}, request);
  controller.account('owner');
  await controller.load();
  await controller.revoke(other.id);
  assert.equal(controller.error, 'sessionRevokeUncertain');
  assert.equal(controller.loaded, false);
  assert.deepEqual(controller.sessions, []);
});

for(const [status,cause] of [[408,'Interrupted'],[413,'Size'],[415,'Format']] as const)test(`session revoke body refusal ${status} survives reconciliation`,async()=>{
 const calls:{path:string;body?:Record<string,unknown>}[]=[];
 const c=new AccountSecurityController(()=>{},()=>assert.fail('session stays signed in'),async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
  calls.push({path,body});return body?{ok:false,status,code:'invalid_input',retryAfterMs:0}:{ok:true,value:{sessions:[other]} as T};
 });
 c.account('owner');c.sessions=[other];await c.revoke(other.id);
 assert.equal(c.error,`sessionRevokeRequest${cause}`);assert.equal(c.pending,false);assert.equal(c.notice,undefined);
 assert.deepEqual(calls,[{path:'/sessions/revoke',body:{id:other.id}},{path:'/sessions',body:undefined}]);
});

test('credential checks keep invalid entries local and send a 15-character password',async()=>{
  const sent:unknown[]=[];
  const c=new AccountSecurityController(()=>{},()=>{},async<T>(_path:string,body?:Record<string,unknown>)=>{
    sent.push(body);return {ok:true,value:undefined as T};
  });
  c.account('owner');
  for(const [value,error] of [['1234567890123😀','passwordHelp'],['😀'.repeat(257),'passwordLong']] as const){
    c.newPassword=value;
    await c.change('password','en');
    assert.equal(sent.length,0);
    assert.equal(c.newPassword,value);
    assert.equal(c.fieldError.password,error);
  }
  c.newEmail='broken@';
  await c.change('email','en');
  assert.equal(sent.length,0);
  assert.equal(c.newEmail,'broken@');
  assert.equal(c.fieldError.email,'emailError');
  c.newPassword='12345678901234😀';
  await c.change('password','en');
  assert.deepEqual(sent,[{password:'12345678901234😀',locale:'en'}]);
  assert.equal(c.fieldError.password,undefined);
});

test('a compromised password stays in its field with the refusal until edited',async()=>{
  const c=new AccountSecurityController(()=>{},()=>{},async()=>({ok:false,status:400,code:'password_compromised',retryAfterMs:0}));
  c.account('owner');
  c.newPassword='A synthetic compromised password';
  await c.change('password','en');
  assert.equal(c.newPassword,'A synthetic compromised password');
  assert.equal(c.fieldError.password,'passwordCompromised');
  c.fence();
  assert.equal(c.fieldError.password,undefined);
  assert.equal(c.newPassword,'');
});

test('an expired session during password save still follows the session expiry flow',async()=>{
  const ended:string[]=[];
  const c=new AccountSecurityController(()=>{},reason=>ended.push(reason??'expired'),async()=>({
    ok:false,status:401,code:'session_expired',retryAfterMs:0,
  }));
  c.account('owner');c.newPassword='A synthetic replacement password';
  await c.change('password','en');
  assert.deepEqual(ended,['expired']);
  assert.equal(c.notice,undefined);
});

for(const failure of ['network_error','unauthenticated'] as const)
for(const state of ['live','ended','unknown'] as const)test(`lost password reply (${failure}) when the session is ${state}`,async()=>{
  const paths:string[]=[],ended:string[]=[];
  const c=new AccountSecurityController(()=>{},()=>{ended.push(c.notice??'');},async<T>(path:string):Promise<ApiResult<T>>=>{
    paths.push(path);
    if(path==='/security/password'&&failure==='unauthenticated')return {ok:false,status:401,code:failure,retryAfterMs:0};
    if(path==='/session'&&state==='live')return {ok:true,value:{accountId:'owner'} as T};
    return {ok:false,status:path==='/session'&&state==='ended'?401:0,code:'network_error',retryAfterMs:0};
  });
  c.account('owner');c.newPassword='A synthetic replacement password';
  await c.change('password','en');
  assert.deepEqual(paths,['/security/password','/session']);
  assert.deepEqual(ended,state==='ended'?['credentialChangeUncertain']:[]);
  assert.equal(c.error,state==='live'?'requestFailed':state==='unknown'?'credentialChangeUncertain':undefined);
  assert.equal(c.newPassword,state==='live'?'A synthetic replacement password':'');
});

test('an unexplained refusal of a password that passed both length checks does not repeat the minimum',async()=>{
  const c=new AccountSecurityController(()=>{},()=>{},async()=>({ok:false,status:400,code:'invalid_input',retryAfterMs:0}));
  c.account('owner');c.newPassword='A synthetic rejected password';
  await c.change('password','en');
  assert.deepEqual([c.fieldError.password,c.error,c.newPassword],[undefined,'requestFailed','A synthetic rejected password']);
});

for(const status of [502,503,504])test('an unreadable password reply checks the session once: '+status,async()=>{
  const paths:string[]=[];
  const c=new AccountSecurityController(()=>{},()=>{},async path=>{
    paths.push(path);return {ok:false,status,code:'unexpected_response',retryAfterMs:0};
  });
  c.account('owner');c.newPassword='A synthetic replacement password';
  await c.change('password','en');
  assert.deepEqual(paths,['/security/password','/session']);
  assert.equal(c.error,'credentialChangeUncertain');
});

for(const lost of [false,true])test('a '+(lost?'lost':'repeated')+' email confirmation shows uncertainty at sign-out when the session ended',async()=>{
  const paths:string[]=[],notices:string[]=[];
  const c=new AccountSecurityController(()=>{},()=>notices.push(c.notice??''),async path=>{
    paths.push(path);
    if(lost&&path==='/security/email/verify')return {ok:false,status:0,code:'network_error',retryAfterMs:0};
    return {ok:false,status:401,code:'unauthenticated',retryAfterMs:0};
  });
  c.account('owner');
  await c.change('verify','en','confirmation-token');
  assert.deepEqual(notices,['credentialChangeUncertain']);
  assert.deepEqual(paths,['/security/email/verify','/session']);
});
