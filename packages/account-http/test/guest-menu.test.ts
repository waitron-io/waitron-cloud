import {setRecoveryScope} from '../../registration/test/fixtures/recovery-scope.ts';
import {createSession} from '@waitron-cloud/identity';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {guestMenuFixture} from '../../remote-access/test/fixtures/guest-menu.ts';
import {transaction} from '@waitron-cloud/registration';
import {createAccountApp} from '../src/app.ts';
import {completeEmailProof,emailLoginPolicy} from './fixtures.ts';

test('only the venue owner with exact Origin and CSRF can stop and re-enable guest sharing',async()=>{
 const f=await guestMenuFixture(),origin='https://cloud.example.test';
 try{
  const app=createAccountApp({pool:f.db.pool,outbox:f.db.outbox,liveGuestMenu:true,planMode:'test-venue-levels',factor:{keys:null,policy:emailLoginPolicy},config:{portalOrigin:origin,production:false,rateKey:f.db.rateKey,trustedProxyIps:[],requireEnrollment:false}});
  const bindings={incoming:{socket:{remoteAddress:'192.0.2.1'}}} as HttpBindings;
  const loginHeaders={origin,'content-type':'application/json'};
  const login=await completeEmailProof(f.db,await app.request(origin+'/api/account/login',{method:'POST',headers:loginHeaders,body:JSON.stringify({email:f.email,password:f.password})},bindings),body=>app.request(origin+'/api/account/login/email',{method:'POST',headers:loginHeaders,body:JSON.stringify(body)},bindings));
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '),csrf=/__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!;
  const send=(action:string,body:Record<string,string>={venueId:f.venueId},extra:Record<string,string>={})=>app.request(origin+'/api/account/guest-menu/'+action,{method:'POST',headers:{...loginHeaders,cookie,'x-csrf-token':csrf,...extra},body:JSON.stringify(body)},bindings);
  assert.equal((await send('takedown',{venueId:randomUUID()})).status,403);
  assert.equal((await send('takedown',undefined,{origin:'https://foreign.example.test'})).status,403);
  assert.equal((await send('takedown',undefined,{'x-csrf-token':'wrong'})).status,403);
  assert.equal((await send('takedown',{venueId:f.venueId,unexpected:'field'})).status,400);
  assert.equal((await send('invalid')).status,404);
  const stopped=await send('takedown');assert.equal(stopped.status,200);
  const value=await stopped.json();assert.equal(value.state,'blocked');assert.equal(value.venueId,f.venueId);
  assert.deepEqual(await (await send('takedown')).json(),value);
  const enabled=await send('enable');assert.equal(enabled.status,200);assert.equal((await enabled.json()).state,'off');
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
  assert.equal((await send('takedown')).status,403);
  await f.db.pool.query("UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()-interval '1 second'");
  assert.equal((await send('takedown')).status,401);
 }finally{await f.db.close();}
});

test('a test owner can block a live menu before any sharing state exists', async () => {
 const f=await guestMenuFixture(),origin='https://cloud.example.test';
 try{
  const session=await transaction(f.db.pool,c=>createSession(c,f.owner.accountId));
  const options={pool:f.db.pool,outbox:f.db.outbox,planMode:'test-venue-levels' as const,
   config:{portalOrigin:origin,production:false,rateKey:f.db.rateKey,trustedProxyIps:[]}};
  const app=createAccountApp({...options,liveGuestMenu:true});
  const send=(path:string,body:object,csrfToken=session.csrfToken,target=app)=>target.request(origin+'/api/account/'+path,{
   method:'POST',headers:{origin,'content-type':'application/json',cookie:'__Host-cloud_session='+session.token,'x-csrf-token':csrfToken},
   body:JSON.stringify(body)
  },{incoming:{socket:{remoteAddress:'192.0.2.4'}}} as HttpBindings);
  const takedown='guest-menu/takedown',venue={venueId:f.venueId};
  assert.equal((await send(takedown,venue,session.csrfToken,createAccountApp(options))).status,503);
  const status=await send('remote-access/status',{installationId:f.installationId});
  assert.equal(status.status,200);
  assert.deepEqual((await status.json()).guestMenu,{version:1,venueId:f.venueId,live:true,revision:0,state:'off'});
  assert.equal((await send(takedown,venue,'wrong')).status,403);
  assert.equal((await send(takedown,{venueId:randomUUID()})).status,403);
  const stopped=await send(takedown,venue);
  assert.equal(stopped.status,200);
  const blocked=await stopped.json();assert.equal(blocked.state,'blocked');assert.equal(blocked.venueId,f.venueId);
  const enabled=await send('guest-menu/enable',venue);
  assert.equal(enabled.status,200);
  assert.equal((await enabled.json()).state,'off');
  await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[f.venueId]);
  assert.equal((await send(takedown,venue)).status,403);
 }finally{await f.db.close();}
});

test('recovered scope: guest sharing cannot be changed outside the recovered business',async()=>{
 const f=await guestMenuFixture();try{
  const origin='https://cloud.example.test',app=createAccountApp({pool:f.db.pool,outbox:f.db.outbox,liveGuestMenu:true,planMode:'test-venue-levels',config:{portalOrigin:origin,production:false,rateKey:f.db.rateKey,trustedProxyIps:[]}});
  const session=await transaction(f.db.pool,c=>createSession(c,f.owner.accountId));
  const send=()=>app.request(origin+'/api/account/guest-menu/takedown',{method:'POST',headers:{origin,'content-type':'application/json',cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken},body:JSON.stringify({venueId:f.venueId})},{incoming:{socket:{remoteAddress:'192.0.2.3'}}} as HttpBindings);
  await setRecoveryScope(f.db.pool,f.owner.accountId);assert.equal((await send()).status,403);
  await setRecoveryScope(f.db.pool,f.owner.accountId,f.owner.organisationId);assert.equal((await send()).status,200);
 }finally{await f.db.close();}
});
