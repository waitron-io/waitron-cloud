import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {SMTPServer} from 'smtp-server';
import {BillingStore,EmailOutbox,RelayMessages,RelayWorker,RelayControl,type BillingLevel} from '../src/index.ts';
import {createAccountApp} from '../../account-http/src/app.ts';
import {runVenueMailSigning} from '../../remote-access/src/venue-mail-signing.ts';
import {fakeVenueMailProviders} from '../../remote-access/test/fixtures/venue-mail-signing.ts';
import {fixture} from './fixtures/relay-worker.ts';
import {deferred} from './fixtures/relay-stop-barrier.ts';
import {transaction} from '../src/transaction.ts';
const mode='test-venue-levels';
const api={RelayMessages,RelayWorker} as any;
async function setup(t:any){
 const f=await fixture();t.after(()=>f.close());const v=await f.venue();
 const row=(await f.pool.query('SELECT venue_id FROM installations WHERE id=$1',[v.installation])).rows[0];
 const scope={organisationId:v.organisation,legalBusinessId:(await f.pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[row.venue_id])).rows[0].legal_business_id};
 const billing=new BillingStore(f.pool),event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
 await billing.execute(scope,event(),{type:'ensure_business'});
 const set=async(level:BillingLevel)=>{const old=await billing.venue(scope,row.venue_id);await billing.transition(scope,event(),{type:'set_venue',venueId:row.venue_id,expectedRevision:old.revision,value:{level,connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});};
 const messages:RelayMessages=new api.RelayMessages(f.pool,f.issuer,'http://localhost',f.relay,undefined,mode);
 return {...f,v,venueId:row.venue_id,set,messages};
}
async function smtp(t:any){
 const captured:string[]=[],server=new SMTPServer({disabledCommands:['AUTH','STARTTLS'],logger:false,onData(stream,_session,done){let raw='';stream.on('data',b=>raw+=b);stream.on('end',()=>{captured.push(raw);done();});}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>server.close(resolve)));
 const address=server.server.address();assert.ok(address&&typeof address!=='string');return {captured,port:address.port};
}
for(const level of ['registered','connected','hosted'] as const)test(`venue relay stays basic at ${level} with one reservation and SMTP handoff`,async t=>{
 const f=await setup(t),s=await smtp(t);await f.set(level);
 await f.set(level==='registered'?'hosted':'registered');await f.set(level);
 const body={version:1,messageId:randomUUID(),grantId:f.v.grant.id,grantRevision:1,class:'password_reset',recipient:`${randomUUID()}@example.test`,displayName:'Ana',locale:'es-ES',timeZone:'Europe/Madrid',expiresAt:new Date(Date.now()+1800000).toISOString(),code:'123456'},envelope=f.v.proof('email-submit',body);
 assert.equal((await f.messages.execute('email-submit',envelope)).created,true);
 assert.equal((await f.messages.execute('email-submit',envelope)).created,false);
 const worker=new api.RelayWorker(f.pool,{...f.config,smtpPort:s.port},mode);assert.equal(await worker.runOnce(),true);
 assert.deepEqual([(await f.row(body.messageId)).state,(await f.row(body.messageId)).attempts,s.captured.length],['accepted',1,1]);
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'1');
 assert.equal((await f.pool.query('SELECT count(*) FROM installation_services')).rows[0].count,'0');
});
// A price plan change locks the venue and then its boxes; the other order here could deadlock with it.
for(const operation of ['messages','HTTP','handoff'] as const)test(`venue relay ${operation} waits for the venue before locking its box`,async t=>{
 const f=await setup(t),s=await smtp(t);await f.set('registered');
 const body=await f.v.submit();
 const blocker=await f.pool.connect();
 let done=false,pending:Promise<unknown>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[f.venueId]);
  const blockerPid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  if(operation==='messages')pending=f.messages.execute('email-submit',f.v.proof('email-submit',body));
  else if(operation==='HTTP'){
   const app=createAccountApp({pool:f.pool,outbox:{} as any,config:{portalOrigin:'http://localhost',production:false,rateKey:'ab'.repeat(32),trustedProxyIps:[]},relay:f.relay,leaseIssuer:f.issuer,planMode:mode});
   pending=Promise.resolve(app.request('http://localhost/v1/installations/email/submit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(f.v.proof('email-submit',body))},{incoming:{socket:{remoteAddress:'203.0.113.1'}}} as any)).then(response=>{assert.equal(response.status,200);});
  }
  else pending=new api.RelayWorker(f.pool,{...f.config,smtpPort:s.port},mode).runOnce();
  void pending!.then(()=>{done=true;},()=>{done=true;});
  let blocked=false;
  for(let n=0;n<100&&!done;n++){
   blocked=!!(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[blockerPid])).rowCount;
   if(blocked)break;await delay(10);
  }
  assert.equal(blocked,true,'relay must wait for the venue');assert.equal(done,false);
  await transaction(f.pool,async c=>{assert.equal((await c.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE NOWAIT',[f.v.installation])).rowCount,1);});
  await blocker.query('COMMIT');await pending;
  assert.equal(s.captured.length,operation==='handoff'?1:0);
 }finally{try{await blocker.query('ROLLBACK');await pending;}finally{blocker.release();}}
});
for(const change of ['removed box','owner removed','ended pass','stop'] as const)test(`venue relay preserves ${change} refusal after level transition`,async t=>{
 const f=await setup(t),s=await smtp(t);await f.set('hosted');const body=await f.v.submit();await f.set('registered');
 if(change==='stop')await new RelayControl(f.pool).stop();
 else await f.pool.query(change==='removed box'?'UPDATE installations SET revoked_at=clock_timestamp()':change==='owner removed'?'DELETE FROM organisation_memberships':"UPDATE installations SET lease_expires_at=clock_timestamp()-interval '1 second'");
 const worker=new api.RelayWorker(f.pool,{...f.config,smtpPort:s.port},mode);
 assert.equal(await worker.runOnce(),change!=='stop');assert.equal((await f.row(body.messageId)).state,change==='stop'?'queued':'cancelled');
 assert.equal(s.captured.length,0);assert.equal((await f.pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'1');
});
function venueEmailSettings(f:Awaited<ReturnType<typeof setup>>,options:Partial<Parameters<typeof createAccountApp>[0]>={}) {
 const origin='http://localhost';
 const app=createAccountApp({pool:f.pool,outbox:{} as any,config:{portalOrigin:origin,production:false,rateKey:'ab'.repeat(32),trustedProxyIps:[]},planMode:mode,...options});
 return (action:'status'|'save'|'clear-reply'|'save-domain'|'check-dns',session:typeof f.v.session,body:Record<string,string>)=>app.request(origin+(action==='status'?'/api/account/remote-access/status':`/api/account/venue-email/${action}`),{
  method:'POST',headers:{origin,'content-type':'application/json',cookie:`cloud_session=${session.token}`,'x-csrf-token':session.csrfToken},body:JSON.stringify(body),
 },{incoming:{socket:{remoteAddress:'203.0.113.1'}}} as any);
}
test('a Connected venue owner can save the Waitron reply address',async t=>{
 const f=await setup(t);await f.set('connected');
 const request=venueEmailSettings(f),installationId=f.v.installation;
 const before=await request('status',f.v.session,{installationId});
 assert.equal(before.status,200);assert.deepEqual((await before.json()).venueEmail,{replyTo:null});
 const saved=await request('save',f.v.session,{installationId,replyTo:'office@example.test'});
 assert.equal(saved.status,200);assert.deepEqual(await saved.json(),{replyTo:'office@example.test'});
 const read=await request('status',f.v.session,{installationId});
 assert.equal(read.status,200);assert.deepEqual((await read.json()).venueEmail,{replyTo:'office@example.test'});
});
test('only the venue owner can read or change its Waitron reply address',async t=>{
 const f=await setup(t);await f.set('hosted');
 const other=await f.venue(),request=venueEmailSettings(f),installationId=f.v.installation;
 const saved=await request('save',f.v.session,{installationId,replyTo:'office@example.test'});
 assert.equal(saved.status,200);
 assert.equal((await request('status',other.session,{installationId})).status,403);
 assert.equal((await request('save',other.session,{installationId,replyTo:'other@example.test'})).status,403);
 await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.v.account]);
 assert.equal((await request('save',f.v.session,{installationId,replyTo:'other@example.test'})).status,403);
});
test('Registered venues cannot save the Waitron reply address',async t=>{
 const f=await setup(t);await f.set('registered');
 const request=venueEmailSettings(f),installationId=f.v.installation;
 const before=await request('status',f.v.session,{installationId});
 assert.equal(before.status,200);assert.equal((await before.json()).venueEmail,undefined);
 const refusal=await request('save',f.v.session,{installationId,replyTo:'office@example.test'});
 assert.equal(refusal.status,403);assert.deepEqual(await refusal.json(),{error:'venue_email_connected_required'});
});

test('a Connected owner can clear the Waitron reply address',async t=>{
 const f=await setup(t);await f.set('connected');
 const request=venueEmailSettings(f),installationId=f.v.installation;
 assert.equal((await request('save',f.v.session,{installationId,replyTo:'office@example.test'})).status,200);
 const clear=await request('save',f.v.session,{installationId,replyTo:''});
 assert.equal(clear.status,200);assert.deepEqual(await clear.json(),{replyTo:null});
 const read=await request('status',f.v.session,{installationId});
 assert.equal(read.status,200);assert.deepEqual((await read.json()).venueEmail,{replyTo:null});
});

test('a test owner keeps a DNS alias for mailbox edits and replaces it for domain changes',async t=>{
 const f=await setup(t);await f.set('connected');
 const request=venueEmailSettings(f,{venueMailDnsSuffix:'cloud.example.test'}),installationId=f.v.installation;
 const save=(address:string)=>request('save-domain',f.v.session,{installationId,address});
 const response=await save('Bookings@Cafe.Example.Test');
 assert.equal(response.status,200);
 const saved=await response.json(),[alias]=saved.domain.records;
 const selector=alias.name.split('.')[0];
 assert.match(selector,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
 assert.deepEqual(saved,{replyTo:null,domain:{address:'bookings@cafe.example.test',records:[{
  type:'CNAME',name:`${selector}._domainkey.cafe.example.test`,value:`${selector}.mail.cloud.example.test`,
 }]}});
 const mailbox=await save('office@cafe.example.test');
 assert.equal(mailbox.status,200);
 assert.deepEqual((await mailbox.json()).domain,{address:'office@cafe.example.test',records:[alias]});
 const moved=await save('office@bistro.example.test');
 assert.equal(moved.status,200);
 const current=await moved.json();
 assert.notEqual(current.domain.records[0].value,alias.value);
 const status=await request('status',f.v.session,{installationId});
 assert.deepEqual((await status.json()).venueEmail,current);
 assert.equal((await request('save',f.v.session,{installationId,replyTo:'replies@example.test'})).status,200);
 const defaultReply=await request('clear-reply',f.v.session,{installationId});
 assert.equal(defaultReply.status,200);
 assert.deepEqual(await defaultReply.json(),{replyTo:null,domain:current.domain});
 const signing=fakeVenueMailProviders('cloud.example.test',['bistro.example.test']);
 const options={...signing.options,outbox:new EmailOutbox({activeKeyId:'test',keys:{test:'a'.repeat(64)}})};
 assert.equal(await runVenueMailSigning(f.pool,f.venueId,options),'verified');
 const cleared=await request('save',f.v.session,{installationId,replyTo:''});
 assert.equal(cleared.status,200);
 assert.deepEqual(await cleared.json(),{replyTo:null,domain:{address:null,records:[]}});
 assert.equal(await runVenueMailSigning(f.pool,f.venueId,options),'retired');
 assert.deepEqual(signing.writes,['ses create','dns create','ses delete','dns delete']);
});

test('the test-inbox sender follows the latest matching claim through delayed DNS',async t=>{
 const f=await setup(t),other=await f.venue();
 await f.set('connected');
 const installationId=f.v.installation,venueMailDnsSuffix='cloud.example.test';
 const address='bookings@cafe.example.test';
 const entered=deferred(),released=deferred();
 let target='';
 const request=venueEmailSettings(f,{venueMailDnsSuffix,relay:{...f.relay,testInbox:true},leaseIssuer:f.issuer,
  remoteResolve:async()=>{entered.resolve();await released.promise;return [target];}});
 const raw=await request('save-domain',f.v.session,{installationId,address});
 assert.equal(raw.status,200);
 const saved=await raw.json();
 target=saved.domain.records[0].value;
 assert.deepEqual(saved.sender,{address:'relay@example.test',signing:'not_started'});
 const uncaptured=await venueEmailSettings(f,{venueMailDnsSuffix})('status',f.v.session,{installationId});
 assert.equal((await uncaptured.json()).venueEmail.sender,undefined);
 assert.equal((await request('status',other.session,{installationId})).status,403);
 assert.equal((await request('check-dns',other.session,{installationId})).status,403);
 const checking=Promise.resolve(request('check-dns',f.v.session,{installationId}));
 const fake=fakeVenueMailProviders(venueMailDnsSuffix,['cafe.example.test']);
 const run=()=>runVenueMailSigning(f.pool,f.venueId,{...fake.options,
  outbox:new EmailOutbox({activeKeyId:'test',keys:{test:'a'.repeat(64)}})});
 try{
  await Promise.race([entered.promise,checking.then(()=>assert.fail('Check did not reach DNS'))]);
  assert.equal(await run(),'verified');
 }finally{released.resolve();}
 const checked=await checking;
 assert.equal(checked.status,200);
 assert.deepEqual((await checked.json()).sender,{address,signing:'verified'});

 const identity=fake.identities.get('cafe.example.test')!;
 fake.identities.set('cafe.example.test',{...identity,verified:false,lost:true});
 const diagnostics=t.mock.method(console,'error',()=>{});
 const outcome=await run().finally(()=>diagnostics.mock.restore());
 assert.equal(outcome,'held');
 assert.equal(diagnostics.mock.callCount(),2);
 assert.match(String(diagnostics.mock.calls[0]?.arguments[0]),/lost signing verification/);
 assert.match(String(diagnostics.mock.calls[1]?.arguments[0]),/^SES reports signing failed/);
 const status=async()=>(await (await request('status',f.v.session,{installationId})).json()).venueEmail.sender;
 assert.deepEqual(await status(),{address:'relay@example.test',signing:'failed'});
 await f.pool.query('UPDATE venue_mail_signing SET ses_failed=false WHERE venue_id=$1',[f.venueId]);
 assert.deepEqual(await status(),{address:'relay@example.test',signing:'waiting'});
 const moved=await request('save-domain',f.v.session,{installationId,address:'bookings@bistro.example.test'});
 assert.equal(moved.status,200);
 assert.deepEqual((await moved.json()).sender,{address:'relay@example.test',signing:'not_started'});
});

test('a reselected sender on the same domain cannot use an old signing selector',async t=>{
 const f=await setup(t),s=await smtp(t);await f.set('connected');
 const request=venueEmailSettings(f,{venueMailDnsSuffix:'cloud.example.test'}),installationId=f.v.installation;
 const choose=()=>request('save-domain',f.v.session,{installationId,address:'office@cafe.example.test'});
 assert.equal((await choose()).status,200);
 const fake=fakeVenueMailProviders('cloud.example.test',['cafe.example.test']);
 const outbox=new EmailOutbox({activeKeyId:'test',keys:{test:'a'.repeat(64)}});
 assert.equal(await runVenueMailSigning(f.pool,f.venueId,{...fake.options,outbox}),'verified');
 assert.equal((await request('save',f.v.session,{installationId,replyTo:''})).status,200);
 assert.equal((await choose()).status,200);
 const body=await f.v.submit();
 const worker=new RelayWorker(f.pool,{...f.config,smtpPort:s.port},mode);
 assert.equal(await worker.runOnce(),true);
 assert.equal((await f.row(body.messageId)).state,'accepted');
 assert.equal(s.captured[0]?.split('\r\n').find(line=>line.startsWith('From: ')),'From: Waitron <relay@example.test>');
});

test('an owner can see and clear the active reply address after domain setup is disabled',async t=>{
 const f=await setup(t);await f.set('connected');
 const installationId=f.v.installation,address='bookings@cafe.example.test';
 const request=venueEmailSettings(f,{venueMailDnsSuffix:'cloud.example.test'});
 const replyOnly=venueEmailSettings(f);
 assert.equal((await request('save-domain',f.v.session,{installationId,address})).status,200);
 const status=await replyOnly('status',f.v.session,{installationId});
 assert.equal(status.status,200);
 assert.deepEqual((await status.json()).venueEmail,{replyTo:address});
 const clear=await replyOnly('save',f.v.session,{installationId,replyTo:''});
 assert.equal(clear.status,200);assert.deepEqual(await clear.json(),{replyTo:null});
 assert.deepEqual((await (await request('status',f.v.session,{installationId})).json()).venueEmail,{replyTo:null,domain:{address:null,records:[]}});
});

test('venue domain setup rejects ineligible requests before resolving DNS',async t=>{
 const f=await setup(t),other=await f.venue(),installationId=f.v.installation;
 const body={installationId,address:'office@cafe.example.test'};
 let lookups=0;
 const request=venueEmailSettings(f,{venueMailDnsSuffix:'cloud.example.test',remoteResolve:async()=>{lookups++;return [];}});
 await f.set('connected');
 assert.equal((await venueEmailSettings(f)('save-domain',f.v.session,body)).status,404);
 assert.equal((await request('save-domain',other.session,body)).status,403);
 assert.equal((await request('check-dns',other.session,{installationId})).status,403);
 assert.equal((await request('save-domain',{...f.v.session,csrfToken:other.session.csrfToken},body)).status,403);
 await f.pool.query("INSERT INTO remote_country_zones(country,environment,suffix) VALUES('ES','test','country.example.test')");
 await f.pool.query(`INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint)
  VALUES($1,'ES','aws','test','cell.example.test',7,'fixture-key','gateway.example.test:51820')`,[randomUUID()]);
 for(const domain of ['child.cloud.example.test','child.waitron.io','child.waitron.cloud','child.country.example.test','child.cell.example.test']){
  assert.equal((await request('save-domain',f.v.session,{installationId,address:`office@${domain}`})).status,400,domain);
 }
 await f.set('registered');
 assert.equal((await request('save-domain',f.v.session,body)).status,403);
 await f.set('hosted');
 await f.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[installationId]);
 assert.equal((await request('save-domain',f.v.session,body)).status,403);
 assert.equal((await request('check-dns',f.v.session,{installationId})).status,403);
 assert.equal(lookups,0);
});

test('venue DNS checks distinguish answers, failures, and a changed alias',async t=>{
 const f=await setup(t);await f.set('connected');
 const installationId=f.v.installation;
 let resolve:(name:string)=>Promise<string[]>=async()=>[];
 const request=venueEmailSettings(f,{venueMailDnsSuffix:'cloud.example.test',remoteResolve:name=>resolve(name)});
 const save=(address:string)=>request('save-domain',f.v.session,{installationId,address});
 const check=async()=>request('check-dns',f.v.session,{installationId});
 const saved=await save('office@cafe.example.test');
 assert.equal(saved.status,200);
 const {domain:{records:[alias]}}=await saved.json();
 for(const [answer,status] of [[[alias.value.toUpperCase()+'.'],'verified'],[['wrong.example.test'],'unverified'],['ENOTFOUND','unverified'],['ENODATA','unverified'],['ETIMEOUT','unknown']] as const){
  resolve=async name=>{
   assert.equal(name,alias.name);
   if(typeof answer==='string')throw Object.assign(new Error(answer),{code:answer});
   return [...answer];
  };
  const response=await check();
  assert.equal(response.status,200);
  assert.deepEqual((await response.json()).domain.records,[{...alias,status}]);
 }
 const entered=deferred(),released=deferred();
 resolve=async()=>{entered.resolve();await released.promise;return [alias.value];};
 const checking=check();
 try{
  await Promise.race([entered.promise,checking.then(()=>assert.fail('Check did not reach the resolver'))]);
  assert.equal((await save('office@bistro.example.test')).status,200);
 }finally{released.resolve();}
 assert.equal((await checking).status,409);
});
