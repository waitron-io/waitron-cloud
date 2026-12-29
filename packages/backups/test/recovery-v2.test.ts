import {BackupWorker} from '../src/worker.ts';
import {bufferObject} from '../src/object-transfer.ts';
import {setVerificationPolicy} from '../src/verification-admission.ts';
import {verificationOutput} from './fixtures/verification.ts';
import {BackupCatalogue} from '../src/catalogue.ts';
import {receipt} from '../src/storage.ts';
import {test,before,after} from 'node:test';
import {endSession,login} from '@waitron-cloud/identity';
import {prepareConnectionProof} from '../../registration/test/fixtures/action-proof.ts';
import {transaction} from '@waitron-cloud/registration';
import assert from 'node:assert/strict';
import {createPublicKey,verify,generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {ManagedStreams} from '../src/managed-streams.ts';
import {admitPointFixture,verifyPointFixture} from './fixtures/verification.ts';
import {requestPayloadV2,recoveryPayloadV2} from '../src/recovery-v2.ts';
import {database} from '../../account-http/test/fixtures.ts';
import {RecoveryRequests,verifyRecoveryRequest,requestPayload} from '../src/recovery-request.ts';
import {BackupRecovery} from '../src/recovery.ts';
import {fixtureTarget} from './fixtures/verification.ts';
import {anotherCopy,machineTarget,otherTarget,recoveryFixture,origin} from './fixtures/recovery-v2.ts';
let db:Awaited<ReturnType<typeof database>>;
before(async()=>{db=await database();});after(async()=>db?.close());
test('preparation recovery approves only the owner’s labelled preparation venue',async()=>{
 const other=await recoveryFixture(db),f=await recoveryFixture(db),t=machineTarget();
 const requests=new RecoveryRequests(db.pool,f.vault,origin,undefined,'existing',true);
 await requests.machine('start',t.envelope('start'));
 await assert.rejects(requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input),/permission_denied/);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.installed.venueId]);
 await assert.rejects(requests.approve(t.id,t.code,other.session.token,other.session.csrfToken,f.input),/permission_denied/);
 const approved=await requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 assert.equal(approved.operation?.venueId,f.installed.venueId);
 assert.equal(approved.operation?.pointId,f.point.id);
});
test('preparation recovery refuses new and previously saved continuous requests',async()=>{
 const t=machineTarget(),f=await recoveryFixture(db);
 const requests=new RecoveryRequests(db.pool,f.vault,origin,undefined,'existing',true);
 const legacy=t.envelope('start','',Date.now(),origin,1);
 await assert.rejects(requests.machine('start',legacy),/permission_denied/);
 assert.equal((await db.pool.query('SELECT id FROM backup_recovery_requests WHERE id=$1',[t.id])).rowCount,0);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.installed.venueId]);
 await f.requests.machine('start',legacy);
 await assert.rejects(requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input),/permission_denied/);
});
test('preparation recovery stops listing copies and releasing keys when the venue loses its label',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.installed.venueId]);
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const recovery=new BackupRecovery(db.pool,f.vault,origin,undefined,'existing',true);
 assert.deepEqual((await recovery.points(t.id,t.envelope('points'))).points.map(p=>p.id),[f.point.id]);
 await db.pool.query('UPDATE venues SET venue_kind=NULL WHERE id=$1',[f.installed.venueId]);
 await assert.rejects(recovery.points(t.id,t.envelope('points')),/permission_denied/);
 await assert.rejects(recovery.target(t.id,'read',t.envelope('read',f.point.digest)),/permission_denied/);
});
test('accepted recovery retains its authorising session beyond prompt and browser idle deadlines',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const saved=(await db.pool.query('SELECT * FROM backup_recoveries WHERE id=$1',[t.id])).rows[0];
 const session=(await db.pool.query('SELECT id,action_security_revision FROM cloud_sessions WHERE account_id=$1',[f.owner.accountId])).rows[0];
 assert.equal(saved.cloud_session_id,session.id);assert.equal(saved.cloud_security_revision,session.action_security_revision);
 await db.pool.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp()-interval '31 minutes',action_proved_at=clock_timestamp()-interval '11 minutes' WHERE id=$1",[session.id]);
 const access=await f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));
 assert('keys' in access);assert.equal(access.keys.recoveryKey,f.capture.keys.recoveryKey);
});
test('recovery credential release rechecks the saved authorising session after sign-out',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 await transaction(db.pool,client=>endSession(client,f.session.token));
 await assert.rejects(f.recovery.target(t.id,'read',t.envelope('read',f.point.digest)),/session_unavailable/);
 assert.equal((await f.requests.machine('status',t.envelope('status'))).state,'approved');
});
test('a fresh proved session reauthorises the same accepted recovery after sign-out',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const prior=(await db.pool.query('SELECT cloud_session_id FROM backup_recoveries WHERE id=$1',[t.id])).rows[0];
 await transaction(db.pool,client=>endSession(client,f.session.token));
 const {email}=(await db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1',[f.owner.accountId])).rows[0];
 const session=await transaction(db.pool,client=>login(client,{email,password:'a long enough recovery password'}));
 await prepareConnectionProof(db.pool,f.owner.accountId,session.token);
 assert.equal((await f.requests.approve(t.id,t.code,session.token,session.csrfToken,f.input)).operationId,t.id);
 const saved=(await db.pool.query('SELECT cloud_session_id FROM backup_recoveries WHERE id=$1',[t.id])).rows[0];
 assert.notEqual(saved.cloud_session_id,prior.cloud_session_id);
 const access=await f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));assert('keys' in access);
 assert.equal(access.point.id,f.point.id);assert.equal(access.keys.recoveryKey,f.capture.keys.recoveryKey);
});
test('concurrent accepted reads, cancellation and sign-out keep account-first lock order',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const blocker=await db.secondPool.connect();let operations:Promise<unknown>[]=[];
 try{
  await blocker.query('BEGIN');await blocker.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR SHARE',[f.owner.accountId]);
  operations=Array.from({length:6},()=>f.recovery.target(t.id,'read',t.envelope('read',f.point.digest)));for(const pending of operations)void pending.catch(()=>{});
  const until=Date.now()+3000;let waiting=0;
  while(Date.now()<until){waiting=(await db.secondPool.query("SELECT count(*) AS count FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[db.schema])).rows[0].count*1;if(waiting===6)break;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(waiting,6,'all reads must reach the held account before cancellation and sign-out');
  operations.push(f.recovery.close(f.session.token,f.session.csrfToken,t.id),transaction(db.pool,client=>endSession(client,f.session.token)));for(const pending of operations)void pending.catch(()=>{});
  await blocker.query('COMMIT');
  for(const result of await Promise.allSettled(operations))if(result.status==='rejected')assert.match(result.reason.message,/^(session_unavailable|backup\.unavailable)$/);
 }finally{await blocker.query('ROLLBACK');blocker.release();await Promise.allSettled(operations);}
});
test('absolute session expiry during the archive-key wait still prevents disclosure',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 await db.pool.query("UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()+interval '5 seconds' WHERE account_id=$1",[f.owner.accountId]);
 const blocker=await db.secondPool.connect(),blockerId=(await blocker.query('SELECT pg_backend_pid() AS id')).rows[0].id;let pending:Promise<unknown>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('LOCK backup_key_versions IN ACCESS EXCLUSIVE MODE');
  pending=f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));const refused=assert.rejects(pending,/session_expired/);void refused.catch(()=>{});
  const until=Date.now()+8000;let waiting=false,expired=false;
  while(Date.now()<until){if((await db.secondPool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[db.schema,blockerId])).rowCount){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert(waiting,'delivery reaches the held archive-key lookup');
  while(Date.now()<until){if((await db.secondPool.query('SELECT clock_timestamp()>=absolute_expires_at AS expired FROM cloud_sessions WHERE account_id=$1',[f.owner.accountId])).rows[0].expired){expired=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert(expired,'the database clock crosses the absolute session deadline');
  await blocker.query('COMMIT');await refused;
 }finally{await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});}
});
test('v2 accepts the complete pinned 8-owner target in Waitron signed request bytes',()=>{
 const t=machineTarget();assert.equal(t.target.modules.length,8);
 const proof=t.envelope('start');const claims=verifyRecoveryRequest(origin,'start',proof);
 assert.equal(claims.id,t.id);assert.equal(claims.publicKey,t.publicKey);
 assert.deepEqual(JSON.parse(Buffer.from(proof.payload,'base64url').toString()),['waitron-cloud-recovery-request-v2',origin,t.id,'start',t.publicKey,t.code,fixtureTarget.digest,JSON.parse(Buffer.from(proof.payload,'base64url').toString()).at(-1)]);
});
test('v2 persists exact target and key, accepts 32 owners, and never downgrades or substitutes a target',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(otherTarget());
 const pending=await f.requests.machine('start',t.envelope('start'));assert.equal(pending.version,2);assert.equal(pending.state,'awaiting_owner');
 const row=(await db.pool.query('SELECT * FROM backup_recovery_requests WHERE id=$1',[t.id])).rows[0];
 assert.equal(row.protocol_version,2);assert.deepEqual(row.verification_target,t.target);assert.equal(row.public_key,t.publicKey);assert.notEqual(row.code_hash,t.code);
 assert.deepEqual(await f.requests.machine('start',t.envelope('start')),pending);
 assert.deepEqual(await f.requests.machine('status',t.envelope('status')),pending);
 await assert.rejects(f.requests.machine('status',t.envelope('status','',Date.now(),origin,1)),/conflict|invalid_proof/);
 const original=t.target;t.target=fixtureTarget;await assert.rejects(f.requests.machine('start',t.envelope('start')),/conflict/);t.target=original;
 const different=machineTarget(t.target);different.id=t.id;await assert.rejects(f.requests.machine('start',different.envelope('start')),/conflict/);
 assert.deepEqual((await db.pool.query('SELECT verification_target FROM backup_recovery_requests WHERE id=$1',[t.id])).rows[0].verification_target,original);
 const legacy=machineTarget();await f.requests.machine('start',legacy.envelope('start','',Date.now(),origin,1));
 await assert.rejects(f.requests.machine('start',legacy.envelope('start')),/conflict/);
});
for(const fault of ['origin','action','signature','clock','target','missing-target','mixed-version'] as const)test(`v2 request refuses ${fault} before storing a request`,async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),proof=t.envelope('start','',fault==='clock'?Date.now()-120000:Date.now(),fault==='origin'?'https://other.test':origin);
 if(fault==='signature')proof.signature='A'.repeat(86);
 if(fault==='target')proof.target=otherTarget();
 if(fault==='missing-target')delete (proof as unknown as Record<string,unknown>).target;
 if(fault==='mixed-version')(proof as unknown as Record<string,unknown>).version=1;
 await assert.rejects(f.requests.machine(fault==='action'?'status':'start',proof),/invalid_proof/);
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_recovery_requests WHERE id=$1',[t.id])).rows[0].count,'0');
});
test('v2 snapshot returns the persisted descriptor on info/read/restored and refuses v1 proofs',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));
 const approved=await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);assert.equal(approved.state,'approved');
 const saved=(await db.pool.query('SELECT * FROM backup_recoveries WHERE id=$1',[t.id])).rows[0];assert.deepEqual(saved.verification_target,t.target);assert(saved.verification_attempt_id);
 const a=(await db.pool.query('SELECT * FROM backup_verification_attempts WHERE id=$1',[saved.verification_attempt_id])).rows[0];
 const expected={protocol:'backup-data-restore/v1',target:t.target,policyDigest:t.target.policyDigest,requestDigest:a.request_digest,archiveSha256:f.point.digest,archiveBytes:f.point.size,pointId:f.point.id};
 for(const action of ['info','read','restored'] as const){
  const result=await f.recovery.target(t.id,action as 'read',t.envelope(action,action==='info'?'':f.point.digest));
  assert.equal(result.version,2);assert.deepEqual(result.verification,expected);assert(Buffer.byteLength(JSON.stringify(result))<=65536);
  await assert.rejects(f.recovery.target(t.id,action as 'read',t.envelope(action,action==='info'?'':f.point.digest,Date.now(),origin,1)),/invalid_proof/);
 }
 assert.equal((await f.recovery.status(f.session.token,t.id)).status,'restored');
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);
});
test('a v1 request cannot approve a currently qualified snapshot, and release-off v2 cannot approve',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start','',Date.now(),origin,1));
 await assert.rejects(f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input),/unverified/);
 const v2=machineTarget();await f.requests.machine('start',v2.envelope('start'));await db.pool.query('UPDATE backup_verification_policy SET release_ready=false');
 await assert.rejects(f.requests.approve(v2.id,v2.code,f.session.token,f.session.csrfToken,f.input),/unverified/);
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_recoveries WHERE id=ANY($1::uuid[])',[[t.id,v2.id]])).rows[0].count,'0');
});
test('request signature time is rechecked after an acknowledged request-row lock wait',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));
 const blocker=await db.secondPool.connect(),blockerId=(await blocker.query('SELECT pg_backend_pid() AS id')).rows[0].id,proof=t.envelope('status');let pending:Promise<unknown>|undefined;
 const now=Date.now;let advance=0;
 try{
  await blocker.query('BEGIN');await blocker.query('SELECT id FROM backup_recovery_requests WHERE id=$1 FOR UPDATE',[t.id]);
  pending=f.requests.machine('status',proof);const refused=assert.rejects(pending,/invalid_proof/);void refused.catch(()=>{});
  const until=now()+3000;let waiting=false;while(now()<until){if((await db.secondPool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[db.schema,blockerId])).rowCount){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}assert(waiting,'request must wait on the acknowledged blocker');
  advance=61000;Date.now=()=>now()+advance;await blocker.query('COMMIT');await refused;
 }finally{Date.now=now;await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});}
});

test('literal Ed25519 vectors match both Waitron v2 namespaces and preserve v1 bytes',()=>{
 const id='11111111-1111-4111-8111-111111111111',key='MCowBQYDK2VwAyEAiojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w',digest='27b6669fe7367c9619bd71fb7ac6ce0edcd97d5a7f3c6e83d953468ed62932c5';
 const request='["waitron-cloud-recovery-request-v2","https://cloud.test","11111111-1111-4111-8111-111111111111","start","MCowBQYDK2VwAyEAiojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w","12345678","27b6669fe7367c9619bd71fb7ac6ce0edcd97d5a7f3c6e83d953468ed62932c5",1700000000000]';
 const recovery='["waitron-cloud-recovery-v2","https://cloud.test","11111111-1111-4111-8111-111111111111","read","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","27b6669fe7367c9619bd71fb7ac6ce0edcd97d5a7f3c6e83d953468ed62932c5",1700000000000]';
 assert.equal(requestPayloadV2(origin,id,'start',key,'12345678',digest,1700000000000).toString(),request);
 assert.equal(recoveryPayloadV2(origin,id,'read','a'.repeat(64),digest,1700000000000).toString(),recovery);
 assert.equal(requestPayload(origin,id,'start',key,'12345678',1700000000000).toString(),'["waitron-cloud-recovery-request-v1","https://cloud.test","11111111-1111-4111-8111-111111111111","start","MCowBQYDK2VwAyEAiojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w","12345678",1700000000000]');
 const publicKey=createPublicKey({key:Buffer.from(key,'base64url'),format:'der',type:'spki'});
 assert(verify(null,Buffer.from(request),publicKey,Buffer.from('ED83OK8nmfr_cdkQDdAgpKypF7cRUhVmSK-h01U7bnsxkpnAbNxgR19DSIMMBS2SUOhNUau1OvXAFMQOhFe4Dg','base64url')));
 assert(verify(null,Buffer.from(recovery),publicKey,Buffer.from('c6axk-1kSspEaLvLfbtWKSQ6PIoALHOdY4goXheo-x-jkbHamg6GgIzRxVwy0PHuEhfiePs6dU9dIz2Cc99DBA','base64url')));
});
for(const fault of ['origin','signature','clock','digest','target','missing-target','mixed-version','action'] as const)test(`v2 target actions refuse ${fault} without keys or a restored report`,async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 for(const action of ['info','read','restored'] as const){
  const proof=t.envelope(action,action==='info'?'':fault==='digest'?'b'.repeat(64):f.point.digest,fault==='clock'?Date.now()-120000:Date.now(),fault==='origin'?'https://other.test':origin);
  if(fault==='signature')proof.signature='A'.repeat(86);
  if(fault==='target')proof.target=otherTarget();
  if(fault==='missing-target')delete (proof as unknown as Record<string,unknown>).target;
  if(fault==='mixed-version')(proof as unknown as Record<string,unknown>).version=1;
  if(fault==='digest'&&action==='info')continue;
  await assert.rejects(f.recovery.target(t.id,(fault==='action'?(action==='info'?'read':'info'):action) as 'read',proof),/invalid_proof/);
  assert.equal((await db.pool.query('SELECT status FROM backup_recoveries WHERE id=$1',[t.id])).rows[0].status,'pending');
 }
});

test('approval refuses a valid requested target different from the qualified archive target',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(otherTarget());await f.requests.machine('start',t.envelope('start'));
 await assert.rejects(f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input),/unverified/);
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_recoveries WHERE id=$1',[t.id])).rows[0].count,'0');
 assert.equal((await db.pool.query('SELECT operation_id FROM backup_recovery_requests WHERE id=$1',[t.id])).rows[0].operation_id,null);
});
test('target delivery refuses when a stored operation target differs from its selected immutable attempt',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 t.target=otherTarget();await db.pool.query('UPDATE backup_recoveries SET verification_target=$2 WHERE id=$1',[t.id,t.target]);
 await assert.rejects(f.recovery.target(t.id,'read',t.envelope('read',f.point.digest)),/unverified/);
 assert.equal((await db.pool.query('SELECT status FROM backup_recoveries WHERE id=$1',[t.id])).rows[0].status,'pending');
});

test('owner replay cannot substitute a newer verification attempt for the approved operation',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const saved=(await db.pool.query('SELECT verification_attempt_id FROM backup_recoveries WHERE id=$1',[t.id])).rows[0];
 await verifyPointFixture(db.pool,f.catalogue,f.point.id);
 assert.equal((await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input)).operationId,t.id);
 assert.deepEqual((await db.pool.query('SELECT verification_attempt_id FROM backup_recoveries WHERE id=$1',[t.id])).rows[0],saved);
});
test('v2 snapshot negotiation cannot silently select the continuous protocol',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),signer=generateKeyPairSync('ed25519'),nodeId=randomUUID(),stored=new Map<string,Buffer>(),streamId=f.installed.venueId;
 const streams=new ManagedStreams(db.pool,f.vault,{async provision(){return {writerReference:'writer',readerReference:'reader',writerCredentials:{accessKeyId:'write',secretAccessKey:'secret'}};},async read(_r,_l,key){const bytes=stored.get(key);if(!bytes)throw Error('missing');return bytes;}});
 const revision=(await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].configuration_revision;
 const configured=await streams.configure(f.installed.installationId,revision,{sourceNodeId:nodeId,pointerSignerPublicKey:signer.publicKey.export({type:'spki',format:'der'}).toString('base64')});
 const writtenAt=new Date().toISOString(),generation=`gen-2-${nodeId}-${writtenAt.replace(/[-:.]/g,'').replace(/\d{3}Z$/,'Z')}`,body={streamId,term:2,nodeId,generation,writtenAt};
 const signed=Buffer.from(JSON.stringify({pointer:{generation,nodeId,streamId,term:2,writtenAt},purpose:'waitron.stream.pointer.v1'}));
 stored.set(`${configured.bucket.prefix}current.json`,Buffer.from(JSON.stringify({body,signature:sign(null,signed,signer.privateKey).toString('base64')})));
 await streams.observe(f.installed.installationId,configured.configurationRevision);
 assert((await f.recovery.catalogue(f.session.token,f.installed.venueId)).continuousRecovery);
 await f.requests.machine('start',t.envelope('start'));
 await assert.rejects(f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,{source:'continuous',venueId:f.installed.venueId,oldServerUnavailable:true,acceptDataLoss:true}),/unverified/);
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_recoveries WHERE id=$1',[t.id])).rows[0].count,'0');
});

test('v2 proof expiry during an acknowledged archive-key wait prevents key disclosure',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();await f.requests.machine('start',t.envelope('start'));await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const blocker=await db.secondPool.connect(),blockerId=(await blocker.query('SELECT pg_backend_pid() AS id')).rows[0].id,proof=t.envelope('read',f.point.digest),now=Date.now;let pending:Promise<unknown>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('LOCK backup_key_versions IN ACCESS EXCLUSIVE MODE');
  pending=f.recovery.target(t.id,'read',proof);const refused=assert.rejects(pending,/invalid_proof/);void refused.catch(()=>{});
  const until=now()+3000;let waiting=false;while(now()<until){if((await db.secondPool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[db.schema,blockerId])).rowCount){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}assert(waiting,'delivery must reach the acknowledged key blocker');
  Date.now=()=>now()+61000;await blocker.query('COMMIT');await refused;
 }finally{Date.now=now;await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});}
});

test('box sees eligible newest-first copies and can replace a named approval before read',async()=>{
 const other=await recoveryFixture(db),f=await recoveryFixture(db),t=machineTarget();
 const newer=await anotherCopy(db.pool,f),stale=await anotherCopy(db.pool,f),unchecked=await anotherCopy(db.pool,f,{checked:false});
 await f.requests.machine('start',t.envelope('start'));
 const approval=await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const list=await f.recovery.points(t.id,t.envelope('points'));
 assert.deepEqual(list.points.map(p=>p.id),[stale.id,newer.id,f.point.id]);
 await db.pool.query('UPDATE backup_points SET deleting=true WHERE id=$1',[stale.id]);
 for(const id of [other.point.id,unchecked.id,stale.id]){
  await assert.rejects(f.recovery.select(t.id,t.envelope('select',id)),/invalid_input/);
 }
 const info=await f.recovery.target(t.id,'info',t.envelope('info'));
 assert.equal(info.source.kind==='snapshot'&&info.source.pointId,f.point.id);
 const selected=await f.recovery.select(t.id,t.envelope('select',newer.id));
 assert('point' in selected);
 assert.equal(selected.point.id,newer.id);
 assert.equal(selected.verification?.archiveSha256,newer.digest);
 assert.equal(selected.operationExpiresAt,approval.operation?.expiresAt);
 await f.recovery.target(t.id,'restored',t.envelope('restored',newer.digest));
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',f.point.id)),/conflict/);
});

test('approval for the venue does not list copies checked for a different target',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(otherTarget());
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,{...f.input,pointId:undefined,source:'snapshot',venueId:f.installed.venueId});
 assert.deepEqual((await f.recovery.points(t.id,t.envelope('points'))).points,[]);
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',f.point.id)),/invalid_input/);
});

test('a selection waiting behind a download follows it and refuses the earlier copy afterwards',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),other=await anotherCopy(db.pool,f);
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const blocker=await db.secondPool.connect();
 const blockerId=(await blocker.query('SELECT pg_backend_pid() AS id')).rows[0].id;
 const until=Date.now()+3000;
 let read:ReturnType<typeof f.recovery.target>|undefined,select:ReturnType<typeof f.recovery.select>|undefined;
 try{
  await blocker.query('BEGIN');
  await blocker.query('SELECT venue_id FROM backup_locations WHERE venue_id=$1 FOR UPDATE',[f.installed.venueId]);
  read=f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));
  void read.catch(()=>{});
  while(!(await db.secondPool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[db.schema,blockerId])).rowCount){
   assert(Date.now()<until,'read reached the venue lock after taking the account lock');
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  select=f.recovery.select(t.id,t.envelope('select',other.id));
  void select.catch(()=>{});
  while((await db.secondPool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND cardinality(pg_blocking_pids(pid))>0',[db.schema])).rowCount!==2){
   assert(Date.now()<until,'selection waits behind the download');
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  await blocker.query('COMMIT');
  const downloaded=await read;
  assert.equal('point' in downloaded&&downloaded.point.id,f.point.id);
  const chosen=await select;
  assert('point' in chosen);
  assert.equal(chosen.point.id,other.id);
 }finally{
  await blocker.query('ROLLBACK');
  blocker.release();
  await Promise.allSettled([read,select]);
 }
 const retry=await f.recovery.select(t.id,t.envelope('select',other.id));
 assert('point' in retry);
 assert.equal(retry.point.id,other.id);
 for(const action of ['read','restored'] as const)await assert.rejects(f.recovery.target(t.id,action as 'read',t.envelope(action,f.point.digest)),/invalid_proof/);
});

test('another checked copy can be chosen after a download until the restore is recorded',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),other=await anotherCopy(db.pool,f);
 const venueApproval={source:'snapshot' as const,venueId:f.installed.venueId,oldServerUnavailable:true,acceptDataLoss:true};
 const approve=(input:Parameters<typeof f.requests.approve>[4])=>f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,input);
 await f.requests.machine('start',t.envelope('start'));
 const expiresAt=(await approve(f.input)).operation?.expiresAt;
 await f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));
 const first=await f.recovery.select(t.id,t.envelope('select',f.point.id));
 assert('point' in first);
 assert.equal(first.point.id,f.point.id);
 const selected=await f.recovery.select(t.id,t.envelope('select',other.id));
 assert('point' in selected);
 assert.equal(selected.point.id,other.id);
 assert.equal(selected.operationExpiresAt,expiresAt);
 for(const action of ['read','restored'] as const)await assert.rejects(f.recovery.target(t.id,action as 'read',t.envelope(action,f.point.digest)),/invalid_proof/);
 await assert.rejects(approve(f.input),/conflict/);
 assert.equal((await approve(venueApproval)).operation?.pointId,other.id);
 await verifyPointFixture(db.pool,f.catalogue,other.id);
 const downloaded=await f.recovery.target(t.id,'read',t.envelope('read',other.digest));
 assert.deepEqual(downloaded.verification,selected.verification);
 assert.equal('point' in downloaded&&downloaded.point.id,other.id);
 assert.equal(downloaded.operationExpiresAt,expiresAt);
 await f.recovery.target(t.id,'restored',t.envelope('restored',other.digest));
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',f.point.id)),/conflict/);
});

test('a restored report signed for identical bytes records the chosen copy',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),other=await anotherCopy(db.pool,f,{bytes:f.objects.get(f.point.objectKey)!});
 assert.notEqual(other.id,f.point.id);
 assert.equal(other.digest,f.point.digest);
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 await f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));
 await f.recovery.select(t.id,t.envelope('select',other.id));
 await f.recovery.target(t.id,'restored',t.envelope('restored',f.point.digest));
 assert.deepEqual((await db.pool.query('SELECT status,point_id FROM backup_recoveries WHERE id=$1',[t.id])).rows,[{status:'restored',point_id:other.id}]);
});

for(const end of ['closed','expired'] as const)test(`a ${end} recovery refuses another copy after a download`,async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),other=await anotherCopy(db.pool,f);
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 await f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));
 if(end==='closed')await f.recovery.close(f.session.token,f.session.csrfToken,t.id);
 else await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[t.id]);
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',other.id)),/unavailable/);
});

test('clean-up can remove a copy the box moved on from but keeps the chosen copy',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),chosen=await anotherCopy(db.pool,f),newest=await anotherCopy(db.pool,f);
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 await f.recovery.target(t.id,'read',t.envelope('read',f.point.digest));
 await f.recovery.select(t.id,t.envelope('select',chosen.id));
 const cleanup=()=>f.catalogue.cleanupOne(f.installed.venueId,new Date(Date.now()+400*86400000));
 assert.equal(await cleanup(),f.point.id);
 assert.equal(await cleanup(),null);
 assert.deepEqual([f.point,chosen,newest].map(p=>f.objects.has(p.objectKey)),[false,true,true]);
 await f.recovery.close(f.session.token,f.session.csrfToken,t.id);
 assert.equal(await cleanup(),chosen.id);
});

test('box listing and new selections share the entry and whole-response size limits',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();
 const copies=async(count:number,offset:number,modules:Record<string,number>)=>{
  const points=await Promise.all(Array.from({length:count},(_,i)=>anotherCopy(db.pool,f,{checked:false,modules,capturedAt:new Date(Date.parse(f.point.capturedAt)+offset+i).toISOString()})));
  await Promise.all(points.map(p=>admitPointFixture(db.pool,p.id)));
  return points.reverse().map(p=>p.id);
 };
 await db.pool.query("UPDATE backup_points SET weekly=true,paris_only=true,paris_month='2026-07-01' WHERE id=$1",[f.point.id]);
 await db.pool.query("UPDATE backup_jobs SET status='completed' WHERE target_id=$1",[f.point.id]);
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 const ids=await copies(51,1,{core:1});
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,{source:'snapshot',venueId:f.installed.venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const list=await f.recovery.points(t.id,t.envelope('points'));
 assert.deepEqual(list.points.map(p=>p.id),ids.slice(0,50));
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',ids[50])),/invalid_input/);
 assert.equal(list.monthsToCheck,undefined);
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',f.point.id)),/invalid_input/);
 await db.pool.query('UPDATE backup_points SET deleting=true WHERE id=ANY($1::uuid[])',[ids.slice(49)]);
 assert.equal((await f.recovery.points(t.id,t.envelope('points'))).monthsToCheck?.[0]?.id,f.point.id);
 const modules=Object.fromEntries(Array.from({length:64},(_,i)=>['owner-'+String(i).padStart(3,'0')+'a'.repeat(54),1]));
 const large=await copies(16,52,modules);
 const bounded=await f.recovery.points(t.id,t.envelope('points'));
 assert(Buffer.byteLength(JSON.stringify(bounded))<=65536);
 assert(bounded.points.length>0&&bounded.points.length<large.length);
 assert.deepEqual(bounded.points.map(p=>p.id),large.slice(0,bounded.points.length));
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',large[bounded.points.length])),/invalid_input/);
});

test('an explicit selection can refresh a superseded check until the first admitted read',async()=>{
 const f=await recoveryFixture(db),t=machineTarget();
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,f.input);
 const original=await f.recovery.select(t.id,t.envelope('select',f.point.id));
 await verifyPointFixture(db.pool,f.catalogue,f.point.id);
 const updated=await f.recovery.select(t.id,t.envelope('select',f.point.id));
 assert('point' in updated);
 assert('point' in original);
 assert.equal(updated.point.id,original.point.id);
 assert.equal(updated.operationExpiresAt,original.operationExpiresAt);
 assert.notEqual(updated.verification?.requestDigest,original.verification?.requestDigest);
 assert.deepEqual((await f.recovery.target(t.id,'read',t.envelope('read',f.point.digest))).verification,updated.verification);
 await verifyPointFixture(db.pool,f.catalogue,f.point.id);
 assert.deepEqual(await f.recovery.select(t.id,t.envelope('select',f.point.id)),updated);
});

test('live recovery opt-in is signed and cannot change on retry or status',async()=>{
 const {requests}=await recoveryFixture(db),box=machineTarget();
 function live(action:'start'|'status',option='live'){
  const proof=box.envelope(action);
  const fields=JSON.parse(Buffer.from(proof.payload,'base64url').toString());
  const bytes=Buffer.from(JSON.stringify([...fields,option]));
  return {...proof,payload:bytes.toString('base64url'),signature:box.sign(bytes)};
 }
 const start=live('start');
 await assert.rejects(requests.machine('start',{...start,signature:box.envelope('start').signature}),/invalid_proof/);
 await assert.rejects(requests.machine('start',live('start','other')),/invalid_proof/);
 const pending=await requests.machine('start',start);
 assert.equal(pending.state,'awaiting_owner');
 assert.deepEqual(await requests.machine('status',live('status')),pending);
 for(const action of ['start','status'] as const)await assert.rejects(requests.machine(action,box.envelope(action)),/conflict/);
});

async function retainedMonths(){
 const f=await recoveryFixture(db),t=machineTarget();
 const spain={endpoint:'https://s3.eu-south-2.amazonaws.com',region:'eu-south-2',bucket:'waitron-es-snapshot-333333333333-eu-south-2'};
 const paris={endpoint:'https://s3.eu-west-3.amazonaws.com',region:'eu-west-3',bucket:'waitron-es-snapshot-333333333333-eu-west-3'};
 const months=[],retained=new Map<string,Buffer>();
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[f.installed.installationId]);
 const cleanup=new BackupCatalogue(db.pool,f.vault,()=>({...f.store,async copyMonthly(key:string){
  const bytes=await f.store.read(key);
  retained.set(key,bytes);
  return receipt(bytes);
 }}));
 for(const day of ['2026-07-05','2026-08-05','2026-09-05','2026-09-12']){
  const file=await anotherCopy(db.pool,f,{capturedAt:day+'T00:00:00.000Z'});
  await db.pool.query('UPDATE backup_captures SET created_at=$2 WHERE id=$1',[file.id,file.capturedAt]);
  while(await cleanup.cleanupOne(f.installed.venueId)){}
  months.push(file);
 }
 const week=months.pop()!;
 assert.deepEqual([...retained.keys()],months.map(file=>file.objectKey));
 for(const file of months)assert(!f.objects.has(file.objectKey));
 await db.pool.query('UPDATE backup_locations SET endpoint=$2,region=$3,bucket=$4 WHERE venue_id=$1',[f.installed.venueId,spain.endpoint,spain.region,spain.bucket]);
 await f.requests.machine('start',t.envelope('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,{source:'snapshot',venueId:f.installed.venueId,oldServerUnavailable:true,acceptDataLoss:true});
 return {f,t,months,week,retained,spain,paris};
}
test('approved recovery reads each retained month from Paris and the current week from Spain',async()=>{
 const {f,t,months,week,retained,spain,paris}=await retainedMonths();
 for(const file of [...months,week]){
  await f.recovery.select(t.id,t.envelope('select',file.id));
  const read=await f.recovery.target(t.id,'read',t.envelope('read',file.digest));
  assert('keys' in read);
  assert.deepEqual(read.location,file===week?spain:paris);
  assert.equal(read.keys.recoveryKey,f.capture.keys.recoveryKey);
  const bytes=(read.location.bucket===paris.bucket?retained:f.objects).get(read.point.objectKey);
  assert.ok(bytes);
  assert.equal(receipt(bytes).digest,file.digest);
 }
});

test('after a checker change the oldest chosen month runs once before queued Spanish files and survives approval expiry',async()=>{
 const {f,t,months,retained,paris}=await retainedMonths(),oldest=months[0]!;
 const venueId=f.installed.venueId,reads:string[]=[];
 const list=()=>f.recovery.points(t.id,t.envelope('points'));
 const {operationExpiresAt}=await list();
 const never=await anotherCopy(db.pool,f,{checked:false});
 assert.equal((await db.pool.query('SELECT 1 FROM backup_point_qualification WHERE point_id=$1',[never.id])).rowCount,1);
 await db.pool.query("UPDATE backup_points SET weekly=true,paris_only=true,paris_month='2026-06-01' WHERE id=$1",[never.id]);
 await db.pool.query("INSERT INTO backup_jobs(kind,venue_id,target_id,status) VALUES('verify',$1,$2,'completed')",[venueId,never.id]);
 await transaction(db.pool,c=>setVerificationPolicy(c,fixtureTarget,'local.waitron-verifier@sha256:'+'5'.repeat(64),false));
 assert.equal((await list()).monthsToCheck,undefined);
 await transaction(db.pool,c=>setVerificationPolicy(c,fixtureTarget,'local.waitron-verifier@sha256:'+'5'.repeat(64),true));
 const menu=await list();
 assert.deepEqual(menu.points,[]);
 assert.deepEqual(menu.monthsToCheck,[...months].reverse().map(({id,capturedAt})=>({id,capturedAt,venueId,status:'unchecked'})));
 assert((await db.pool.query("SELECT id FROM backup_jobs WHERE venue_id=$1 AND kind='verify' AND status='pending'",[venueId])).rows.length>0);
 const select=()=>f.recovery.select(t.id,t.envelope('select',oldest.id));
 for(const response of await Promise.all([select(),select()]))assert.deepEqual(response,{version:2,checking:oldest.id,operationExpiresAt});
 assert.equal((await list()).monthsToCheck?.at(-1)?.status,'checking');
 await assert.rejects(f.recovery.target(t.id,'read',t.envelope('read')),/selection_required/);
 const worker=new BackupWorker(db.pool,new BackupCatalogue(db.pool,f.vault,()=>({...f.store,async stageMonth(key:string){
  reads.push(key);return bufferObject(retained.get(key)!);
 }})),async(_s,_k,r)=>verificationOutput(r),'month');
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[t.id]);
 assert(await worker.runOnce());
 assert.deepEqual(reads,[oldest.objectKey]);
 assert.deepEqual((await db.pool.query("SELECT status FROM backup_jobs WHERE target_id=$1",[oldest.id])).rows,[{status:'completed'}]);
 await assert.rejects(select(),/unavailable/);
 const next=machineTarget();
 await f.requests.machine('start',next.envelope('start'));
 await f.requests.approve(next.id,next.code,f.session.token,f.session.csrfToken,{source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.deepEqual((await f.recovery.points(next.id,next.envelope('points'))).points.map(p=>p.id),[oldest.id]);
 await f.recovery.select(next.id,next.envelope('select',oldest.id));
 const grant=await f.recovery.target(next.id,'read',next.envelope('read',oldest.digest));
 assert('keys' in grant);
 assert.deepEqual(grant.location,paris);
});

test('a failed month can be retried explicitly but a damaged one stays refused under the same checker',async()=>{
 const {f,t,months,retained}=await retainedMonths(),month=months[0]!;
 await f.recovery.select(t.id,t.envelope('select',month.id));
 await transaction(db.pool,c=>setVerificationPolicy(c,fixtureTarget,'local.waitron-verifier@sha256:'+'5'.repeat(64),true));
 const select=()=>f.recovery.select(t.id,t.envelope('select',month.id));
 const state=async()=>(await f.recovery.points(t.id,t.envelope('points'))).monthsToCheck?.at(-1)?.status;
 const worker=new BackupWorker(db.pool,new BackupCatalogue(db.pool,f.vault,()=>({...f.store,async stageMonth(key:string){
  return bufferObject(retained.get(key)!);
 }})),async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid'),'month');
 await select();
 const bytes=retained.get(month.objectKey)!;
 retained.delete(month.objectKey);
 assert(await worker.runOnce());
 assert.equal(await state(),'failed');
 assert.equal((await db.pool.query('SELECT status FROM backup_jobs WHERE target_id=$1',[month.id])).rows[0].status,'completed');
 retained.set(month.objectKey,bytes);
 await select();
 assert(await worker.runOnce());
 assert.equal(await state(),'damaged');
 await assert.rejects(select(),/invalid_input/);
 assert.equal((await db.pool.query('SELECT status FROM backup_jobs WHERE target_id=$1',[month.id])).rows[0].status,'completed');
});
