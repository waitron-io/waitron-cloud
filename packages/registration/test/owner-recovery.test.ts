import {databaseClock} from './fixtures/database-clock.ts';
import {setTimeout as delay} from 'node:timers/promises';
import {requireAccountActionProof,invalidateAccountActionProof} from '../src/account-action-proof.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign,createHash} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import {database} from '../../account-http/test/fixtures.ts';
import {setRecoveryScope} from './fixtures/recovery-scope.ts';
import {resetSchema} from './fixtures/reset-schema.ts';
import {RegistrationStore,SignupStore,transaction} from '../src/index.ts';
import {PasswordRecoveryStore} from '../src/password-recovery.ts';
import {AccountBusinessStore} from '../src/account-businesses.ts';
import {OwnerRecoveryStore,type OwnerRecoveryBinding} from '../src/owner-recovery.ts';
import {InstallationStore} from '../src/installations.ts';
import {EmailWorker} from '../src/email-outbox.ts';
import {EmailDeliveryError} from '../src/email-delivery.ts';
import {HistoryCleanup} from '../src/history-cleanup.ts';
import {AuthenticatorFactorStore} from '../src/authenticator-factor.ts';
import {actionTestTotp} from './fixtures/action-proof.ts';
import {createLocalAccountMailer} from '../src/local-mailer.ts';
import {createLeaseIssuer,encodeMachine,type MachineAction,type SignedEnvelope} from '../src/installation-proof.ts';
import {createSession,login,resolveSession,withEnrollmentPolicy} from '@waitron-cloud/identity';
const origin='https://cloud.example.test',password='An original long recovery password',replacement='A new screened recovery password';
const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
let db:Awaited<ReturnType<typeof database>>,store:OwnerRecoveryStore,reset:PasswordRecoveryStore;
let owner:{accountId:string;organisationId:string;legalBusinessId:string},box:Awaited<ReturnType<typeof installation>>&{lease?:SignedEnvelope},token:string;
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
async function installation(target=owner){
 const key=generateKeyPairSync('ed25519'),publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const r=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:publicKey,venueId:'',environment:'test',organisationId:target.organisationId,legalBusinessId:target.legalBusinessId};
 await r.start(binding);await r.approveCloud(binding,target.accountId);await r.approveLocal(binding,randomUUID());
 return {...await r.complete(binding),key,publicKey};
}
function proof(action:MachineAction,body:unknown={},operationId:string=randomUUID(),lease:SignedEnvelope|null|undefined=box.lease){
 const bytes=encodeMachine({origin,action,installationId:box.installationId,operationId,issuedAt:Date.now(),lease:lease?JSON.stringify(lease):'',body:JSON.stringify(body)});
 return {payload:bytes.toString('base64url'),signature:sign(null,bytes,box.key.privateKey).toString('base64url')};
}
async function mail(){
 await reset.request('owner@example.test');const row=(await db.pool.query("SELECT * FROM email_outbox WHERE kind='password_reset' ORDER BY created_at DESC LIMIT 1")).rows[0];
 const message=db.outbox.open(row);assert.ok('token' in message);return message.token;
}
async function selected(){await store.begin(token);return store.select(token,box.installationId);}
async function approve(request:OwnerRecoveryBinding){return store.machine('owner-recovery-approve',proof('owner-recovery-approve',{request,approvedBy:randomUUID()},request.requestId));}
before(async()=>{db=await database();});after(async()=>db?.close());
beforeEach(async()=>{
 await resetSchema(db.pool);
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('owner@example.test');const message=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='verification'")).rows[0]);assert.ok('token' in message);
 owner=await signup.complete(message.token,{password,organisationName:'Sol',legalBusinessName:'Sol SL',countryCode:'ES'});
 const installed=await installation();
 const machine=new InstallationStore(db.pool,issuer,origin),renewed=await machine.execute('renew',(()=>{box={...installed,lease:undefined};return proof('renew',{},randomUUID(),undefined);})());
 box={...installed,lease:renewed.lease};
 store=new OwnerRecoveryStore(db.pool,db.outbox,{origin,countryCode:'ES',issuer});reset=new PasswordRecoveryStore(db.pool,db.outbox);token=await mail();
});

test('mailbox proof changes purpose, offers owned paired boxes and freezes the exact binding',async()=>{
 assert.deepEqual(await store.machine('owner-recovery-read',proof('owner-recovery-read')), {requests:[]});
 const begun=await store.begin(token);assert.equal(begun.state,'choose');assert.deepEqual(begun.venues.map(v=>v.installationId),[box.installationId]);
 await assert.rejects(reset.complete(token,replacement),/reset_unavailable/);
 const request=await store.select(token,box.installationId);
 assert.deepEqual(request,{requestId:begun.requestId,accountId:owner.accountId,email:'owner@example.test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId,venueId:box.venueId,installationId:box.installationId,publicKey:box.publicKey,environment:'test',countryCode:'ES',expiresAt:(await db.pool.query('SELECT expires_at FROM password_reset_requests WHERE token_hash=$1',[digest(token)])).rows[0].expires_at.toISOString()});
 assert.deepEqual(await store.machine('owner-recovery-read',proof('owner-recovery-read')),{requests:[request]});
 assert.deepEqual(await store.select(token,box.installationId),request);
 const second=await installation();await assert.rejects(store.select(token,second.installationId),/recovery_unavailable/);
 assert.equal((await db.pool.query('SELECT count(*) FROM installation_operations')).rows[0].count,'1','recovery polls add no metered operation');
});

test('owner recovery can list a paired box with details still missing',async()=>{
 await db.pool.query('UPDATE organisations SET name=NULL WHERE id=$1',[owner.organisationId]);
 await db.pool.query('UPDATE legal_businesses SET name=NULL WHERE id=$1',[owner.legalBusinessId]);
 const {venues}=await store.begin(token);
 assert.deepEqual(venues,[{installationId:box.installationId,venueId:box.venueId,organisationName:'',businessName:''}]);
});

test('email recovery is offered only without a recently active box in the allowed scope',async()=>{
 assert.deepEqual((await store.begin(token)).emailRecovery,{state:'box_required'});
 await assert.rejects(store.startEmail(token,'en'),/recovery_unavailable/);
 await db.pool.query("UPDATE installations SET last_contact_at=clock_timestamp()-interval '16 minutes' WHERE id=$1",[box.installationId]);
 const begun=await store.begin(token);
 assert.deepEqual(begun.emailRecovery,{state:'available'});
 assert.deepEqual(begun.venues.map(venue=>venue.installationId),[box.installationId]);
 const organisationId=randomUUID(),legalBusinessId=randomUUID();
 await db.pool.query('INSERT INTO organisations(id) VALUES($1)',[organisationId]);
 await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[legalBusinessId,organisationId]);
 await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[owner.accountId,organisationId]);
 const second=await installation({...owner,organisationId,legalBusinessId});
 await db.pool.query('UPDATE installations SET last_contact_at=clock_timestamp() WHERE id=$1',[second.installationId]);
 assert.deepEqual((await store.begin(token)).emailRecovery,{state:'box_required'});
 await db.pool.query('UPDATE cloud_accounts SET recovery_organisation_id=$2 WHERE id=$1',[owner.accountId,owner.organisationId]);
 const restricted=await store.begin(token);
 assert.deepEqual(restricted.emailRecovery,{state:'available'});
 assert.deepEqual(restricted.venues.map(venue=>venue.installationId),[box.installationId]);
 await db.pool.query("INSERT INTO platform_permissions(account_id,permission) VALUES($1,'test.permission')",[owner.accountId]);
 assert.equal((await store.begin(token)).emailRecovery,undefined);
 await assert.rejects(store.startEmail(token,'en'),/recovery_unavailable/);
});

test('one pending email warning can be cancelled from the mailbox and started again',async()=>{
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[box.installationId]);
 assert.deepEqual((await store.begin(token)).emailRecovery,{state:'available'});
 assert.deepEqual(await store.startEmail(token,'es'),{state:'waiting'});
 await assert.rejects(reset.complete(token,replacement),/reset_unavailable/);
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE purpose<>'email_recovery'");
 const again=await mail();
 assert.deepEqual((await store.begin(again)).emailRecovery,{state:'waiting'});
 assert.deepEqual(await store.startEmail(again,'es'),{state:'waiting'});
 const warnings=await db.pool.query("SELECT * FROM email_outbox WHERE kind='email_recovery'");
 assert.equal(warnings.rowCount,1);
 const warning=db.outbox.open(warnings.rows[0]);
 assert.ok('token' in warning);
 assert.equal(warning.email,'owner@example.test');
 assert.equal(warning.locale,'es');
 await assert.rejects(reset.complete(warning.token,replacement),/reset_unavailable/);
 await store.cancelEmail(warning.token);
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE purpose<>'email_recovery'");
 const retry=await mail();
 assert.deepEqual((await store.begin(retry)).emailRecovery,{state:'available'});
 await store.startEmail(retry,'es');
 assert.equal((await db.pool.query("SELECT count(*) FROM email_outbox WHERE kind='email_recovery'")).rows[0].count,'2');
 const worker=new EmailWorker(db.pool,db.outbox,createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)}));
 while(await worker.runOnce()){}
 assert.equal((await db.pool.query('SELECT status FROM email_outbox WHERE id=$1',[warnings.rows[0].id])).rows[0].status,'cancelled');
 assert.equal((await db.pool.query("SELECT count(*) FROM email_outbox WHERE kind='email_recovery' AND status='sent'")).rows[0].count,'1');
});

test('email recovery needs the delivered warning, 72 hours and a fresh reset link, and limits later sign-ins until enrollment',async()=>{
 const previous=await transaction(db.pool,c=>login(c,{email:'owner@example.test',password}));
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[box.installationId]);
 await store.begin(token);await store.startEmail(token);
 const warning=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='email_recovery'")).rows[0]);
 assert.ok('token' in warning);
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE purpose<>'email_recovery'");
 const early=await mail();
 assert.deepEqual((await store.begin(early)).emailRecovery,{state:'waiting'});
 await assert.rejects(store.completeEmail(early,replacement),/recovery_unavailable/);
 const worker=new EmailWorker(db.pool,db.outbox,createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)}));
 while(await worker.runOnce()){}
 const delivered=(await db.pool.query("SELECT status,finished_at FROM email_outbox WHERE kind='email_recovery'")).rows[0];
 assert.equal(delivered.status,'sent');
 assert.deepEqual((await store.begin(early)).emailRecovery,{state:'waiting',readyAt:new Date(delivered.finished_at.getTime()+72*60*60_000).toISOString()});
 await db.pool.query("UPDATE email_outbox SET finished_at=clock_timestamp()-interval '73 hours' WHERE kind='email_recovery'");
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '74 hours' WHERE token_hash=$1",[digest(early)]);
 await assert.rejects(store.completeEmail(early,replacement),/recovery_unavailable/);
 const fresh=await mail();
 assert.equal((await store.begin(fresh)).emailRecovery?.state,'ready');
 await new InstallationStore(db.pool,issuer,origin).execute('renew',proof('renew',{},randomUUID(),null));
 await assert.rejects(store.completeEmail(fresh,replacement),/recovery_unavailable/);
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[box.installationId]);
 const result=await store.completeEmail(fresh,replacement);
 assert.equal(result.accountId,owner.accountId);
 assert.equal((await db.pool.query('SELECT recovery_organisation_id FROM cloud_accounts WHERE id=$1',[owner.accountId])).rows[0].recovery_organisation_id,null);
 await assert.rejects(transaction(db.pool,c=>resolveSession(c,previous.token)),/session_unavailable/);
 const subsequent=await transaction(db.pool,c=>login(c,{email:'owner@example.test',password:replacement}));
 for(const session of [result,subsequent]){
  await assert.rejects(transaction(db.pool,c=>resolveSession(c,session.token)),/enrollment_required/);
  assert.equal((await transaction(db.pool,c=>withEnrollmentPolicy({required:false,allowEnrollment:true},()=>resolveSession(c,session.token)))).enrollmentRequired,true);
 }
 await assert.rejects(store.completeEmail(fresh,replacement),/recovery_unavailable/);
 await assert.rejects(store.cancelEmail(warning.token),/recovery_unavailable/);
 const factor=new AuthenticatorFactorStore(db.pool,{activeKeyId:'test',keys:{test:'07'.repeat(32)}},
  {pendingLifetimeMs:300_000,enrolmentAttempts:3},db.outbox);
 await withEnrollmentPolicy({required:false,allowEnrollment:true},async()=>{
  const pending=await factor.begin(result);
  assert.equal((await factor.activate(result,pending.pendingToken,actionTestTotp(pending.secret))).active,true);
 });
 assert.equal((await db.pool.query('SELECT recovery_enrollment_required FROM cloud_accounts WHERE id=$1',[owner.accountId])).rows[0].recovery_enrollment_required,false);
});

test('ordinary password reset retires the delayed attempt and its pending warning',async()=>{
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[box.installationId]);
 await store.begin(token);await store.startEmail(token);
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE purpose<>'email_recovery'");
 const ordinary=await mail();
 await reset.complete(ordinary,replacement);
 const attempt=(await db.pool.query("SELECT consumed_at FROM password_reset_requests WHERE purpose='email_recovery'")).rows[0];
 assert.ok(attempt.consumed_at);
 const worker=new EmailWorker(db.pool,db.outbox,createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)}));
 while(await worker.runOnce()){}
 assert.equal((await db.pool.query("SELECT status FROM email_outbox WHERE kind='email_recovery'")).rows[0].status,'cancelled');
});

test('a rejected warning and an expired attempt each allow a fresh start',async()=>{
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[box.installationId]);
 await store.begin(token);await store.startEmail(token);
 const local=createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)});
 const worker=new EmailWorker(db.pool,db.outbox,{...local,async sendEmailRecovery(){throw new EmailDeliveryError('delivery_rejected');}});
 while(await worker.runOnce()){}
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE purpose<>'email_recovery'");
 const next=await mail();
 assert.deepEqual((await store.begin(next)).emailRecovery,{state:'failed'});
 await assert.rejects(store.completeEmail(next,replacement),/recovery_unavailable/);
 assert.deepEqual(await store.startEmail(next),{state:'waiting'});
 assert.equal((await db.pool.query("SELECT count(*) FROM password_reset_requests WHERE purpose='email_recovery' AND consumed_at IS NULL")).rows[0].count,'1');
 await db.pool.query(`UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '8 days',
   expires_at=clock_timestamp()-interval '1 day' WHERE purpose='email_recovery' AND consumed_at IS NULL`);
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE purpose<>'email_recovery'");
 const expired=await mail();
 assert.deepEqual((await store.begin(expired)).emailRecovery,{state:'available'});
 assert.deepEqual(await store.startEmail(expired),{state:'waiting'});
});

test('mail history cleanup keeps the warning while its recovery attempt is live',async()=>{
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[box.installationId]);
 await store.begin(token);await store.startEmail(token);
 const worker=new EmailWorker(db.pool,db.outbox,createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)}));
 while(await worker.runOnce()){}
 const warning=(await db.pool.query("UPDATE email_outbox SET finished_at=clock_timestamp()-interval '73 hours' WHERE kind='email_recovery' RETURNING id")).rows[0];
 const clean=()=>new HistoryCleanup(db.pool).run({cutoffs:{emailDeliveries:new Date(Date.now()-1_000).toISOString()},chunkSize:100},{apply:true});
 await clean();
 assert.equal((await db.pool.query('SELECT id FROM email_outbox WHERE id=$1',[warning.id])).rowCount,1);
 await db.pool.query("UPDATE password_reset_requests SET consumed_at=clock_timestamp() WHERE recovery_warning_id=$1",[warning.id]);
 await clean();
 assert.equal((await db.pool.query('SELECT id FROM email_outbox WHERE id=$1',[warning.id])).rowCount,0);
});

test('cancellation and completion cannot both succeed on the same attempt',async()=>{
 await db.pool.query('UPDATE installations SET last_contact_at=NULL WHERE id=$1',[box.installationId]);
 await store.begin(token);await store.startEmail(token);
 const warning=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='email_recovery'")).rows[0]);
 assert.ok('token' in warning);
 await db.pool.query("UPDATE email_outbox SET status='sent',payload=NULL,key_id=NULL,finished_at=clock_timestamp()-interval '73 hours' WHERE kind='email_recovery'");
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '2 minutes' WHERE purpose<>'email_recovery'");
 const fresh=await mail();await store.begin(fresh);
 const [cancelled,completed]=await Promise.allSettled([store.cancelEmail(warning.token),store.completeEmail(fresh,replacement)]);
 const outcome=[cancelled,completed].map(result=>result.status).sort();
 assert.deepEqual(outcome,['fulfilled','rejected']);
 const refused=cancelled.status==='rejected'?cancelled:completed;
 assert.ok(refused.status==='rejected'&&refused.reason?.code==='recovery_unavailable');
 assert.equal((await db.pool.query('SELECT count(*) FROM cloud_sessions')).rows[0].count,completed.status==='fulfilled'?'1':'0');
});

test('approved recovery replaces lost authority once and issues enrollment-only access for the same account',async()=>{
 const other=randomUUID(),business=randomUUID(),unrelated=randomUUID();
 await db.pool.query('INSERT INTO organisations(id) VALUES($1),($2)',[other,unrelated]);
 await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES'),($3,$4,'ES')",[business,other,randomUUID(),unrelated]);
 await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,false)',[owner.accountId,other]);
 const old=await transaction(db.pool,c=>login(c,{email:'owner@example.test',password}));
 await db.pool.query("INSERT INTO cloud_authenticator_factors(account_id,version,secret_generation,secret_envelope) VALUES($1,1,$2,'lost-ciphertext')",[owner.accountId,randomUUID()]);
 const request=await selected();
 await assert.rejects(store.complete(token,replacement),/recovery_unavailable/);
 assert.deepEqual(await approve(request),{requestId:request.requestId,state:'approved'});
 const result=await store.complete(token,replacement);
 assert.equal(result.accountId,owner.accountId);assert.match(result.token,/^[\w-]{43}$/);
 await withEnrollmentPolicy({required:true,allowEnrollment:true},()=>transaction(db.pool,c=>requireAccountActionProof(c,result.token,result.csrfToken)));
 await assert.rejects(transaction(db.pool,c=>resolveSession(c,old.token)),/session_unavailable/);
 await assert.rejects(transaction(db.pool,c=>resolveSession(c,result.token)),/enrollment_required/);
 assert.equal((await withEnrollmentPolicy({required:false,allowEnrollment:true},()=>transaction(db.pool,c=>resolveSession(c,result.token)))).enrollmentRequired,true);
 assert.equal((await db.pool.query('SELECT recovery_organisation_id FROM cloud_accounts WHERE id=$1',[owner.accountId])).rows[0].recovery_organisation_id,null);
 assert.equal((await db.pool.query('SELECT count(*) FROM cloud_authenticator_factors WHERE secret_envelope IS NOT NULL')).rows[0].count,'0');
 assert.equal((await db.pool.query("SELECT count(*) FROM email_outbox WHERE kind='password_changed'")).rows[0].count,'1');
 assert.equal((await db.pool.query('SELECT count(*) FROM password_reset_requests WHERE account_id=$1 AND consumed_at IS NULL',[owner.accountId])).rows[0].count,'0');
 await assert.rejects(store.complete(token,replacement),/recovery_unavailable/);
 assert.equal((await db.pool.query('SELECT count(*) FROM cloud_sessions WHERE ended_at IS NULL')).rows[0].count,'1');
 const factor=new AuthenticatorFactorStore(db.pool,{activeKeyId:'test',keys:{test:'07'.repeat(32)}},
  {pendingLifetimeMs:300_000,enrolmentAttempts:3},db.outbox);
 await withEnrollmentPolicy({required:false,allowEnrollment:true},async()=>{
  const pending=await factor.begin(result);
  await factor.activate(result,pending.pendingToken,actionTestTotp(pending.secret));
 });
 const fresh=await transaction(db.pool,c=>createSession(c,result.accountId));
 const visible=await new AccountBusinessStore(db.pool,'ES').list(fresh.token);
 assert.deepEqual(visible.businesses.map(b=>b.id).sort(),[owner.legalBusinessId,business].sort());
 assert.equal(visible.organisations.find(o=>o.id===other)?.canRegister,false);
});

test('refusal is permanent and decision retries must retain their exact body and purpose',async()=>{
 const request=await selected(),body={request,refusedBy:randomUUID()},envelope=proof('owner-recovery-refuse',body,request.requestId);
 assert.deepEqual(await store.machine('owner-recovery-refuse',envelope),{requestId:request.requestId,state:'refused'});
 assert.deepEqual(await store.machine('owner-recovery-refuse',envelope),{requestId:request.requestId,state:'refused'});
 await assert.rejects(approve(request),/conflict/);
 await assert.rejects(store.machine('owner-recovery-refuse',proof('owner-recovery-refuse',{...body,refusedBy:randomUUID()},request.requestId)),/conflict/);
 await assert.rejects(store.complete(token,replacement),/recovery_unavailable/);
 assert.deepEqual(await store.machine('owner-recovery-read',proof('owner-recovery-read')),{requests:[]});
 assert.equal((await db.pool.query('SELECT count(*) FROM cloud_sessions')).rows[0].count,'0');
});

test('machine approval needs the exact frozen binding, decision id, signature and lease',async()=>{
 const request=await selected(),approvedBy=randomUUID();
 for(const [field,value] of Object.entries({...request,requestId:randomUUID(),accountId:randomUUID(),email:'other@example.test',organisationId:randomUUID(),legalBusinessId:randomUUID(),venueId:randomUUID(),installationId:randomUUID(),publicKey:'foreign-key',environment:'production',countryCode:'FR',expiresAt:new Date(Date.now()+1_000_000).toISOString()})){
  if(value===request[field as keyof OwnerRecoveryBinding])continue;
  await assert.rejects(store.machine('owner-recovery-approve',proof('owner-recovery-approve',{request:{...request,[field]:value},approvedBy},request.requestId)),/invalid_proof|unavailable/);
 }
 await assert.rejects(store.machine('owner-recovery-approve',proof('owner-recovery-approve',{request,approvedBy})),/invalid_proof/);
 await assert.rejects(store.machine('owner-recovery-approve',proof('owner-recovery-approve',{request,approvedBy},request.requestId,null)),/invalid_proof/);
 const signed=proof('owner-recovery-approve',{request,approvedBy},request.requestId);await assert.rejects(store.machine('owner-recovery-approve',{...signed,signature:'x'.repeat(86)}),/invalid_proof/);
 assert.equal((await db.pool.query('SELECT recovery_decision FROM password_reset_requests WHERE token_hash=$1',[digest(token)])).rows[0].recovery_decision,null);
 assert.deepEqual(await store.machine('owner-recovery-approve',signed),{requestId:request.requestId,state:'approved'});
 assert.deepEqual(await store.machine('owner-recovery-approve',signed),{requestId:request.requestId,state:'approved'});
});

test('only completing a fresh box recovery lifts an earlier business restriction',async()=>{
 await setRecoveryScope(db.pool,owner.accountId,owner.organisationId);
 const restriction=async()=>(await db.pool.query('SELECT recovery_organisation_id FROM cloud_accounts WHERE id=$1',[owner.accountId])).rows[0].recovery_organisation_id;
 await approve(await selected());
 assert.equal(await restriction(),owner.organisationId);
 const result=await store.complete(token,replacement);
 assert.equal(await restriction(),null);
 await assert.rejects(transaction(db.pool,c=>resolveSession(c,result.token)),/enrollment_required/);
});

test('scope-limited A account refuses B selection and completion without recovery effects',async()=>{
 const a=owner.organisationId,orgB=randomUUID(),businessB=randomUUID();
 await db.pool.query('INSERT INTO organisations(id) VALUES($1)',[orgB]);await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[businessB,orgB]);
 await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[owner.accountId,orgB]);
 const oldOwner=owner;owner={...owner,organisationId:orgB,legalBusinessId:businessB};const b=await installation();owner=oldOwner;
 await db.pool.query('UPDATE cloud_accounts SET recovery_organisation_id=$2 WHERE id=$1',[owner.accountId,a]);
 await store.begin(token);await assert.rejects(store.select(token,b.installationId),/recovery_scope_limited/);
 assert.equal((await db.pool.query('SELECT recovery_binding FROM password_reset_requests WHERE token_hash=$1',[digest(token)])).rows[0].recovery_binding,null);
 await db.pool.query('UPDATE cloud_accounts SET recovery_organisation_id=NULL WHERE id=$1',[owner.accountId]);
 const boxA=box;box={...b,lease:undefined};box.lease=(await new InstallationStore(db.pool,issuer,origin).execute('renew',proof('renew',{},randomUUID(),undefined))).lease;
 const request=await store.select(token,b.installationId);await approve(request);
 await db.pool.query('UPDATE cloud_accounts SET recovery_organisation_id=$2 WHERE id=$1',[owner.accountId,a]);
 await assert.rejects(store.complete(token,replacement),/recovery_scope_limited/);box=boxA;
 assert.equal((await db.pool.query('SELECT consumed_at FROM password_reset_requests WHERE token_hash=$1',[digest(token)])).rows[0].consumed_at,null);
 assert.equal((await db.pool.query('SELECT count(*) FROM cloud_sessions')).rows[0].count,'0');
});

test('completion rechecks expiry, enabled account, email, password, ownership, country, venue and current pairing',async()=>{
 const request=await selected();await approve(request);
 const hash=(await db.pool.query('SELECT password_hash FROM cloud_credentials WHERE account_id=$1',[owner.accountId])).rows[0].password_hash;
 const cases:[string,unknown[],string,unknown[]][]=[
  ['UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[owner.accountId],'UPDATE cloud_accounts SET disabled_at=NULL WHERE id=$1',[owner.accountId]],
  ["UPDATE cloud_credentials SET email='changed@example.test' WHERE account_id=$1",[owner.accountId],"UPDATE cloud_credentials SET email='owner@example.test' WHERE account_id=$1",[owner.accountId]],
  ['UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1',[owner.accountId],'UPDATE cloud_credentials SET email_verified_at=clock_timestamp() WHERE account_id=$1',[owner.accountId]],
  ['UPDATE cloud_credentials SET password_hash=NULL WHERE account_id=$1',[owner.accountId],'UPDATE cloud_credentials SET password_hash=$2 WHERE account_id=$1',[owner.accountId,hash]],
  ['UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[owner.accountId],'UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[owner.accountId]],
  ["UPDATE legal_businesses SET country_code='FR' WHERE id=$1",[owner.legalBusinessId],"UPDATE legal_businesses SET country_code='ES' WHERE id=$1",[owner.legalBusinessId]],
  ["UPDATE venues SET environment='production' WHERE id=$1",[box.venueId],"UPDATE venues SET environment='test' WHERE id=$1",[box.venueId]],
  ['UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[box.installationId],'UPDATE installations SET revoked_at=NULL WHERE id=$1',[box.installationId]],
  ["UPDATE installations SET public_key='changed-key' WHERE id=$1",[box.installationId],'UPDATE installations SET public_key=$2 WHERE id=$1',[box.installationId,box.publicKey]],
 ];
 for(const [change,args,restore,restoreArgs] of cases){await db.pool.query(change,args);try{await assert.rejects(store.complete(token,replacement),/recovery_unavailable/,change);}finally{await db.pool.query(restore,restoreArgs);}}
 await db.pool.query("UPDATE password_reset_requests SET created_at=clock_timestamp()-interval '31 minutes',expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1",[digest(token)]);
 await assert.rejects(store.complete(token,replacement),/recovery_unavailable/);
 assert.equal((await db.pool.query('SELECT count(*) FROM cloud_sessions')).rows[0].count,'0');
 assert.equal((await db.pool.query("SELECT count(*) FROM email_outbox WHERE kind='password_changed'")).rows[0].count,'0');
});

test('security changes invalidate a pending box recovery without changing the account restriction',async()=>{
 const request=await selected();await approve(request);
 await transaction(db.pool,c=>invalidateAccountActionProof(c,owner.accountId,undefined,db.outbox));
 await assert.rejects(store.complete(token,replacement),/recovery_unavailable/);
 assert.equal((await db.pool.query('SELECT recovery_organisation_id FROM cloud_accounts WHERE id=$1',[owner.accountId])).rows[0].recovery_organisation_id,null);
});

test('expiry during the notification lock wait rolls back recovery and its new session',async()=>{
 const request=await selected();await approve(request);let clock=Date.now();
 const timed=new OwnerRecoveryStore(databaseClock(db.pool,()=>clock),db.outbox,{origin,countryCode:'ES',issuer});
 const blocker=await db.pool.connect();let completion:Promise<void>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('LOCK TABLE email_outbox IN SHARE MODE');
  completion=assert.rejects(timed.complete(token,replacement),/recovery_unavailable/);
  let waiting=false;for(let n=0;n<200;n++){
   if((await db.pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'INSERT INTO email_outbox%'",[db.schema])).rowCount){waiting=true;break;}await delay(20);
  }
  assert.equal(waiting,true,'completion reached the actual outbox lock');clock=Date.parse(request.expiresAt)+1;
  await blocker.query('COMMIT');await completion;
 }finally{await blocker.query('ROLLBACK');blocker.release();await completion;}
 assert.equal((await db.pool.query('SELECT recovery_organisation_id FROM cloud_accounts WHERE id=$1',[owner.accountId])).rows[0].recovery_organisation_id,null);
 assert.equal((await db.pool.query('SELECT count(*) FROM cloud_sessions')).rows[0].count,'0');
 assert.equal((await db.pool.query("SELECT count(*) FROM email_outbox WHERE kind='password_changed'")).rows[0].count,'0');
});

test('password screening refusal leaves guarded recovery available for an acceptable replacement',async()=>{
 const request=await selected();await approve(request);let mode:'compromised'|'unavailable'|'acceptable'='compromised';
 const screened=new OwnerRecoveryStore(db.pool,db.outbox,{origin,countryCode:'ES',issuer,screening:{async check(){if(mode==='unavailable')throw Error('synthetic outage');return mode;}}});
 await assert.rejects(screened.complete(token,replacement),/password_compromised/);mode='unavailable';await assert.rejects(screened.complete(token,replacement),/password_screening_unavailable/);
 assert.equal((await db.pool.query('SELECT consumed_at FROM password_reset_requests WHERE token_hash=$1',[digest(token)])).rows[0].consumed_at,null);
 mode='acceptable';await screened.complete(token,replacement);
 assert.equal((await transaction(db.pool,c=>login(c,{email:'owner@example.test',password:replacement}))).accountId,owner.accountId);
});


test('accepted approval survives its transport lease but a later box revocation still refuses completion',async()=>{
 const now=Date.now();
 box.lease=issuer.issue({origin,leaseId:randomUUID(),installationId:box.installationId,venueId:box.venueId,environment:'test',publicKey:box.publicKey,issuedAt:now-55*60_000,expiresAt:now+5*60_000});
 const request=await selected();await approve(request);
 const timed=new OwnerRecoveryStore(databaseClock(db.pool,()=>now+6*60_000),db.outbox,{origin,countryCode:'ES',issuer});
 assert.equal((await timed.status(token)).state,'approved');
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[box.installationId]);
 await assert.rejects(timed.complete(token,replacement),/recovery_unavailable/);
 assert.equal((await db.pool.query('SELECT consumed_at FROM password_reset_requests WHERE token_hash=$1',[digest(token)])).rows[0].consumed_at,null);
 await db.pool.query('UPDATE installations SET revoked_at=NULL WHERE id=$1',[box.installationId]);
 assert.equal((await timed.complete(token,replacement)).accountId,owner.accountId);
});
