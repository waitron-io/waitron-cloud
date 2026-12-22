import {setRecoveryScope} from '../../registration/test/fixtures/recovery-scope.ts';
import {createSession} from '@waitron-cloud/identity';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {guestMenuFixture,registerGuestMenuInstallation} from '../../remote-access/test/fixtures/guest-menu.ts';
import {createLeaseIssuer,transaction} from '@waitron-cloud/registration';
import {RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {startGuestMenuAuthority} from '@waitron-cloud/remote-access/guest-menu';
import {blockMenu,liftMenuBlock} from '@waitron-cloud/remote-access/menu-block';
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

test('only the pilot production venue owner can see and change its guest menu block',async t=>{
 const f=await guestMenuFixture(undefined,'production'),origin='https://cloud.example.test';
 t.after(()=>f.db.close());
 const other=await registerGuestMenuInstallation(f.db.pool,f.owner,'production');
 const stranger=await guestMenuFixture(f.db,'production');
 const ownerSession=await transaction(f.db.pool,c=>createSession(c,f.owner.accountId));
 const strangerSession=await transaction(f.db.pool,c=>createSession(c,stranger.owner.accountId));
 const config={portalOrigin:origin,production:true,rateKey:f.db.rateKey,trustedProxyIps:[]};
 const options={pool:f.db.pool,outbox:f.db.outbox,planMode:'existing' as const,config};
 const pilot={...options,productionGuestMenuVenueId:f.venueId};
 const app=createAccountApp(pilot),off=createAccountApp(options);
 const send=(path:string,body:object,session=ownerSession,target=app)=>target.request(origin+'/api/account/'+path,{
  method:'POST',headers:{origin,'content-type':'application/json',cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken},
  body:JSON.stringify(body)
 },{incoming:{socket:{remoteAddress:'192.0.2.4'}}} as HttpBindings);
 const status='remote-access/status',takedown='guest-menu/takedown',venue={venueId:f.venueId},installation={installationId:f.installationId};
 assert.equal((await send(takedown,venue,ownerSession,off)).status,503);
 assert.equal((await (await send(status,installation,ownerSession,off)).json()).guestMenu,undefined);
 assert.equal((await send(takedown,{venueId:other.venueId})).status,403);
 assert.equal((await (await send(status,{installationId:other.installationId})).json()).guestMenu,undefined);
 assert.equal((await send(status,installation,strangerSession)).status,403);
 assert.equal((await send(takedown,venue,strangerSession)).status,403);
 await f.db.pool.query("UPDATE installations SET lease_expires_at=now()+interval '10 minutes' WHERE id=$1",[f.installationId]);
 await f.db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='remote_access'",[f.installationId]);
 await f.db.pool.query(`INSERT INTO installation_observations(installation_id,service,revision,health,observed_at)
  SELECT id,'remote_access',configuration_revision,'healthy',now() FROM installations WHERE id=$1`,[f.installationId]);
 const oldView=await (await send(status,installation,ownerSession,off)).json();
 assert.equal(oldView.service.health,'healthy');
 const pilotView=await (await send(status,installation)).json();
 assert.equal(pilotView.service.state,'ready');
 assert.equal(pilotView.service.health,'unknown');
 assert.equal(pilotView.service.validUntil,null);
 const stopped=await send(takedown,venue);
 assert.equal(stopped.status,200);
 assert.deepEqual((await (await send(status,installation)).json()).guestMenu,
  {version:1,venueId:f.venueId,live:true,revision:1,state:'blocked'});
 const enabled=await send('guest-menu/enable',venue);
 assert.equal(enabled.status,200);
 assert.equal((await enabled.json()).state,'off');
});

test('ordinary Cloud owners can stop and re-enable their menu at the gateway',async t=>{
 const f=await guestMenuFixture(undefined,'production'),origin='https://cloud.example.test';
 t.after(()=>f.db.close());
 const member=await guestMenuFixture(f.db),otherOwner=await guestMenuFixture(f.db);
 await f.db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id) VALUES($1,$2)',[member.owner.accountId,f.owner.organisationId]);
 const session=(id:string)=>transaction(f.db.pool,c=>createSession(c,id));
 const [owner,staff,stranger]=await Promise.all([session(f.owner.accountId),session(member.owner.accountId),session(otherOwner.owner.accountId)]);
 const cells={production:randomUUID(),preparation:randomUUID()},key=()=>randomBytes(32).toString('base64'),store=new RemoteAccessStore(f.db.pool);
 await store.createCell({id:cells.production,country:'ES',provider:'aws',environment:'production',suffix:'menu.example.test',
  subnet:28,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const route=await store.provision(f.installationId,cells.production,key());
 const authority=await startGuestMenuAuthority(f.db.pool.options,'127.0.0.1',0,cells);t.after(()=>authority.close());
 const issuer=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 const app=createAccountApp({pool:f.db.pool,outbox:f.db.outbox,leaseIssuer:createLeaseIssuer(issuer),
  config:{portalOrigin:origin,production:true,rateKey:f.db.rateKey,trustedProxyIps:[]},tunnelProvision:{mode:'customer',cells}});
 const post=(path:string,body:object,session=owner,requestOrigin=origin)=>app.request(origin+'/api/account/'+path,{
  method:'POST',headers:{origin:requestOrigin,'content-type':'application/json',cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken},
  body:JSON.stringify(body),
 },{incoming:{socket:{remoteAddress:'192.0.2.4'}}} as HttpBindings);
 const check=()=>fetch(`http://127.0.0.1:${authority.port}/guest-menu/${f.venueId}/${f.installationId}/${cells.production}/${route.publicHostname}`);
 const venue={venueId:f.venueId},stop='guest-menu/takedown';
 assert.equal((await check()).status,204);
 assert.equal((await post(stop,venue)).status,200);
 assert.equal((await check()).status,404);
 const response=await post('remote-access/status',{installationId:f.installationId});
 assert.equal((await response.json()).guestMenu.state,'blocked');
 assert.equal((await post('guest-menu/enable',venue)).status,200);
 assert.equal((await post(stop,venue,staff)).status,403);
 assert.equal((await post(stop,venue,stranger)).status,403);
 assert.equal((await post(stop,venue,owner,'https://wrong.example.test')).status,403);
 assert.equal((await check()).status,204);

 const other={venueId:otherOwner.venueId};
 assert.equal((await post(stop,other,stranger)).status,403);
 await f.db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[other.venueId]);
 assert.equal((await post(stop,other,stranger)).status,200);
 await f.db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[other.venueId,otherOwner.owner.accountId]);
 assert.equal((await post('guest-menu/enable',other,stranger)).status,200);
 await f.db.pool.query("UPDATE venues SET demo_expires_at=now()-interval '1 second' WHERE id=$1",[other.venueId]);
 assert.equal((await post(stop,other,stranger)).status,403);
});

test("an owner's Allow leaves Waitron's block in place and shows its reasons",async t=>{
 const f=await guestMenuFixture(undefined,'production'),origin='https://cloud.example.test';
 t.after(()=>f.db.close());
 const session=await transaction(f.db.pool,c=>createSession(c,f.owner.accountId));
 const cells={production:randomUUID(),preparation:randomUUID()},key=()=>randomBytes(32).toString('base64'),store=new RemoteAccessStore(f.db.pool);
 await store.createCell({id:cells.production,country:'ES',provider:'aws',environment:'production',suffix:'menu.example.test',
  subnet:29,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const route=await store.provision(f.installationId,cells.production,key());
 const authority=await startGuestMenuAuthority(f.db.pool.options,'127.0.0.1',0,cells);t.after(()=>authority.close());
 const issuer=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 const app=createAccountApp({pool:f.db.pool,outbox:f.db.outbox,leaseIssuer:createLeaseIssuer(issuer),
  config:{portalOrigin:origin,production:true,rateKey:f.db.rateKey,trustedProxyIps:[]},tunnelProvision:{mode:'customer',cells}});
 const post=async(path:string,body:object)=>{
  const response=await app.request(origin+'/api/account/'+path,{method:'POST',headers:{origin,'content-type':'application/json',
   cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken},body:JSON.stringify(body)},
   {incoming:{socket:{remoteAddress:'192.0.2.4'}}} as HttpBindings);
  assert.equal(response.status,200);return response.json();
 };
 const served=async()=>(await fetch(`http://127.0.0.1:${authority.port}/guest-menu/${f.venueId}/${f.installationId}/${cells.production}/${route.publicHostname}`)).status;
 const venue={venueId:f.venueId},reasons={ground:'terms',rule:'Synthetic terms, section 4',facts:'A synthetic fact.',explanation:'Section 4 forbids it.',reportLed:true,authority:null,orderReference:null,orderDate:null,scope:null,challenge:null} as const;
 const {createdAt}=await transaction(f.db.pool,c=>blockMenu(c,{...venue,...reasons}));
 const blocked={version:1,...venue,live:true,revision:0,state:'blocked',waitronBlock:{...reasons,since:createdAt,ownerBlocked:false}};
 const listed=async()=>(await (await app.request(origin+'/api/account/installations',{headers:{cookie:'__Host-cloud_session='+session.token}},
  {incoming:{socket:{remoteAddress:'192.0.2.4'}}} as HttpBindings)).json()).installations.map((i:{menuBlockedByWaitron?:true})=>i.menuBlockedByWaitron);
 assert.deepEqual(await listed(),[true]);
 await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false');
 assert.deepEqual(await listed(),[undefined],'only the owner is told');
 await f.db.pool.query('UPDATE organisation_memberships SET is_owner=true');
 assert.deepEqual(await post('guest-menu/enable',venue),blocked);
 assert.equal(await served(),404);
 assert.deepEqual((await post('remote-access/status',{installationId:f.installationId})).guestMenu,blocked);
 assert.deepEqual(await post('guest-menu/takedown',venue),{...blocked,revision:1,waitronBlock:{...blocked.waitronBlock,ownerBlocked:true}});
 assert.deepEqual(await post('guest-menu/enable',venue),{...blocked,revision:2});
 assert.equal(await served(),404);
 await transaction(f.db.pool,c=>liftMenuBlock(c,f.venueId));
 assert.deepEqual(await listed(),[undefined]);
 assert.equal(await served(),204);
 assert.deepEqual((await post('remote-access/status',{installationId:f.installationId})).guestMenu,{version:1,...venue,live:true,revision:2,state:'off'});
});

test("Waitron's block carries the public contact address in every reply that shows it",async t=>{
 const f=await guestMenuFixture();t.after(()=>f.db.close());
 const session=await transaction(f.db.pool,c=>createSession(c,f.owner.accountId));
 const app=createAccountApp({pool:f.db.pool,outbox:f.db.outbox,liveGuestMenu:true,planMode:'test-venue-levels',
  config:{portalOrigin:'http://localhost',production:false,rateKey:f.db.rateKey,trustedProxyIps:[],contactEmail:'contact@example.test'}});
 const post=async(path:string,body:object)=>{
  const response=await app.request('http://localhost/api/account/'+path,{method:'POST',headers:{origin:'http://localhost','content-type':'application/json',
   cookie:'cloud_session='+session.token,'x-csrf-token':session.csrfToken},body:JSON.stringify(body)},
   {incoming:{socket:{remoteAddress:'192.0.2.4'}}} as HttpBindings);
  assert.equal(response.status,200);return response.json();
 };
 const venue={venueId:f.venueId},status=async()=>(await post('remote-access/status',{installationId:f.installationId})).guestMenu;
 assert.equal(JSON.stringify(await status()).includes('contact@example.test'),false);
 await transaction(f.db.pool,c=>blockMenu(c,{...venue,ground:'law',rule:'Synthetic law, article 1',facts:'A synthetic fact.',explanation:'Article 1 forbids it.',reportLed:false,
  authority:null,orderReference:null,orderDate:null,scope:null,challenge:null}));
 for(const menu of [await status(),await post('guest-menu/takedown',venue),await post('guest-menu/enable',venue)])
  assert.equal(menu.waitronBlock.contactEmail,'contact@example.test');
});

test('the production menu setting requires a production account in existing plan mode',()=>{
 const config={portalOrigin:'https://cloud.example.test',production:true,rateKey:'01'.repeat(32),trustedProxyIps:[]};
 for(const [options, expected] of [
  [{config:{...config,production:false}},/production_guest_menu/],
  [{planMode:'test-venue-levels' as const},/production_guest_menu/],
  [{liveGuestMenu:true},/production_guest_menu/],
 ] as const){
  const unused={pool:null!,outbox:null!};
  assert.throws(()=>createAccountApp({...unused,config,productionGuestMenuVenueId:randomUUID(),...options}),expected);
 }
});
