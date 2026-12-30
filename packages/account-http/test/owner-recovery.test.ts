import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,randomBytes} from 'node:crypto';
import {test,before,after} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {createLeaseIssuer,PasswordRecoveryStore} from '@waitron-cloud/registration';
import {connectedVenue,database} from '../../translation/test/fixtures.ts';
import {createAccountApp} from '../src/app.ts';
let db:Awaited<ReturnType<typeof database>>;
const origin='https://cloud.example.test',issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
before(async()=>{db=await database();});after(async()=>db?.close());
let address=10;
const iphone={'user-agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'};
const device=async(accountId:string)=>(await db.pool.query('SELECT signed_in_on FROM cloud_sessions WHERE account_id=$1 AND ended_at IS NULL',[accountId])).rows;
async function fixture(operator=false){
 const box=await connectedVenue(db,issuer,origin),email=(await db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1',[box.accountId])).rows[0].email;
 const reset=async()=>{
  await new PasswordRecoveryStore(db.pool,db.outbox).request(email);
  const mail=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='password_reset' ORDER BY created_at DESC LIMIT 1")).rows[0]);assert.ok('token' in mail);
  return mail.token;
 };
 const token=await reset();
 const config={portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[],countryCode:'ES' as const,requireEnrollment:true};
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,config,leaseIssuer:issuer,operatorAccountId:operator?box.accountId:undefined});
 const bindings={incoming:{socket:{remoteAddress:'192.0.2.'+(++address)}}} as HttpBindings;
 const call=(path:string,body:unknown={},headers:Record<string,string>={},method='POST')=>{const h=new Headers({origin,'content-type':'application/json',...headers});if(headers.origin==='')h.delete('origin');return app.request(origin+path,{method,headers:h,...(method==='GET'?{}:{body:JSON.stringify(body)})},bindings);};
 const browser=(action:string,body:unknown={token},headers:Record<string,string>={})=>call('/api/account/owner-recovery/'+action,body,headers);
 const machine=(action:string,body:unknown={},operationId=randomUUID())=>call('/api/installations/'+action,box.proof(action,body,operationId,box.lease),{origin:''});
 return {box,token,reset,app,call,browser,machine};
}
test('the configured Cloud operator has no delayed recovery even without a platform permission row',async()=>{
 const f=await fixture(true);
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[f.box.installationId]);
 const begun=await f.browser('begin');
 assert.equal(begun.status,200);
 assert.equal((await begun.json()).emailRecovery,undefined);
 assert.equal((await f.browser('email-start')).status,404);
});
test('HTTP delayed recovery cancels only by same-origin POST and sets cookies only on completion',async()=>{
 const f=await fixture();
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[f.box.installationId]);
 await f.browser('begin');
 const started=await f.browser('email-start',{token:f.token,locale:'en'});
 assert.equal(started.status,200);assert.equal(started.headers.getSetCookie().length,0);
 const row=(await db.pool.query("SELECT * FROM email_outbox WHERE kind='email_recovery' ORDER BY created_at DESC LIMIT 1")).rows[0];
 const warning=db.outbox.open(row);assert.ok('token' in warning);
 assert.equal((await f.call('/api/account/owner-recovery/email-cancel',{}, {},'GET')).status,405);
 assert.equal((await f.browser('email-cancel',{token:warning.token},{origin:'https://foreign.example.test'})).status,403);
 const cancelled=await f.browser('email-cancel',{token:warning.token});
 assert.equal(cancelled.status,200);assert.equal(cancelled.headers.getSetCookie().length,0);
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE account_id=$1",[f.box.accountId]);
 const next=await f.reset();await f.browser('begin',{token:next});
 assert.equal((await f.browser('email-start',{token:next})).status,200);
 await db.pool.query(`UPDATE email_outbox e SET status='sent',payload=NULL,key_id=NULL,finished_at=clock_timestamp()-interval '73 hours'
   FROM password_reset_requests r WHERE r.recovery_warning_id=e.id AND r.account_id=$1 AND r.consumed_at IS NULL`,[f.box.accountId]);
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE account_id=$1",[f.box.accountId]);
 const fresh=await f.reset();await f.browser('begin',{token:fresh});
 const done=await f.browser('email-complete',{token:fresh,password:'A new long enough password'},iphone);
 assert.equal(done.status,200);assert.deepEqual(await device(f.box.accountId),[{signed_in_on:'safari/iphone'}]);assert.equal(done.headers.getSetCookie().length,2);
 assert.deepEqual(await done.json(),{accountId:f.box.accountId,enrollmentRequired:true});
});
test('HTTP mailbox, signed box and completion issue only enrollment cookies, without renewing request authority',async()=>{
 const f=await fixture(),begun=await f.browser('begin');assert.equal(begun.status,200,await begun.clone().text());
 assert.equal(begun.headers.getSetCookie().length,0);assert.equal((await begun.json()).venues[0].installationId,f.box.installationId);
 const selected=await f.browser('select',{token:f.token,installationId:f.box.installationId});assert.equal(selected.status,200);
 const request=await selected.json();
 for(let n=0;n<8;n++)assert.equal((await f.browser('status')).status,200);
 const read=await f.machine('owner-recovery-read');assert.equal(read.status,200);assert.deepEqual(await read.json(),{requests:[request]});
 const approved=await f.machine('owner-recovery-approve',{request,approvedBy:randomUUID()},request.requestId);assert.equal(approved.status,200);
 const conflict=await f.machine('owner-recovery-refuse',{request,refusedBy:randomUUID()},request.requestId);assert.equal(conflict.status,409);
 const done=await f.browser('complete',{token:f.token,password:'A long screened replacement password',locale:'es'},iphone);assert.equal(done.status,200,await done.clone().text());
 assert.deepEqual(await device(f.box.accountId),[{signed_in_on:'safari/iphone'}]);
 assert.deepEqual(await done.json(),{accountId:f.box.accountId,enrollmentRequired:true});
 const cookies=done.headers.getSetCookie();assert.equal(cookies.length,2);assert.ok(cookies.some(c=>c.startsWith('__Host-cloud_session=')&&c.includes('HttpOnly')&&c.includes('Secure')));
 const cookie=cookies.map(c=>c.split(';')[0]).join('; ');
 const session=await f.call('/api/account/session',{}, {cookie},'GET');assert.equal(session.status,200);assert.equal((await session.json()).enrollmentRequired,true);
 assert.equal((await f.call('/api/account/installations',{}, {cookie},'GET')).status,403);
 assert.equal((await f.browser('complete',{token:f.token,password:'A long screened replacement password'})).status,404);
});
test('HTTP recovery checks origin, method, exact fields and independent status and completion limits',async()=>{
 const f=await fixture();
 assert.equal((await f.browser('begin',undefined,{origin:'https://foreign.example.test'})).status,403);
 assert.equal((await f.call('/api/account/owner-recovery/begin',{}, {},'GET')).status,405);
 assert.equal((await f.browser('begin',{token:f.token,accountId:f.box.accountId})).status,400);
 assert.equal((await f.browser('begin',{token:'bad'})).status,404);
 assert.equal((await f.browser('owner-recovery-read')).status,404);
 const rate=await fixture();for(let n=0;n<10;n++)assert.equal((await rate.browser('status')).status,404);
 const limited=await rate.browser('status');assert.equal(limited.status,429);assert.ok(Number(limited.headers.get('retry-after'))>0);
 for(let n=0;n<10;n++)assert.equal((await rate.browser('complete',{token:rate.token,password:'A new long enough password'})).status,404);
 assert.equal((await rate.browser('complete',{token:rate.token,password:'A new long enough password'})).status,429);
});


for(const action of ['status','complete'])test(action+' enforces IP and token limits independently',async()=>{
  const byIp=await fixture();
  for(let n=0;n<=10;n++){
   const response=await byIp.browser(action,{token:randomBytes(32).toString('base64url'),...(action==='complete'?{password:'A new long enough password'}:{})});
   assert.equal(response.status,n<10?404:429,action+' IP limit across different tokens');
  }
  const byToken=await fixture();
  for(let n=0;n<=10;n++){
   const response=await byToken.app.request(origin+'/api/account/owner-recovery/'+action,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({token:byToken.token,...(action==='complete'?{password:'A new long enough password'}:{})})},{incoming:{socket:{remoteAddress:'198.51.100.'+(n+1)}}} as HttpBindings);
   assert.equal(response.status,n<10?404:429,action+' token limit across different IPs');
  }
});
