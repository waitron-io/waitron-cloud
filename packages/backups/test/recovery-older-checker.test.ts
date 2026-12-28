import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {database} from '../../account-http/test/fixtures.ts';
import {takesCopyCheckedBy} from '../src/recovery-v2.ts';
import {backupVerificationTargetDigests,type BackupTargetModule,type BackupVerificationTarget} from '../src/verification-protocol.ts';
import {fixtureTarget} from './fixtures/verification.ts';
import {machineTarget,recoveryFixture} from './fixtures/recovery-v2.ts';
let db:Awaited<ReturnType<typeof database>>;
before(async()=>{db=await database();});after(async()=>db?.close());

function describedBy(modules:readonly BackupTargetModule[],runtime:BackupVerificationTarget['runtime']):BackupVerificationTarget{
 return {version:1,runtime,modules,...backupVerificationTargetDigests({runtime,modules})};
}
// The values and cases of Waitron's apps/server/src/cloud-recovery-v2.test.ts, so both halves answer alike.
const module=(name:string,over:Partial<BackupTargetModule>={}):BackupTargetModule=>({name,packageVersion:'1.2.3',requires:{},schema:2,migrationTable:'__'+name,migrationDigest:'a'.repeat(64),semanticsVersion:1,policyDigest:'b'.repeat(64),...over});
const checker=(...modules:BackupTargetModule[])=>describedBy(modules,{release:'older',revision:'d'.repeat(40),fingerprint:'e'.repeat(64)});
const box=describedBy([module('core'),module('payments')],{release:'2026.10.20',revision:'e'.repeat(40),fingerprint:'f'.repeat(64)});
const c='c'.repeat(64);
const identity:Partial<BackupTargetModule>[]=[{packageVersion:'1.2.4'},{requires:{payments:'*'}},{migrationTable:'__renamed'},{semanticsVersion:2}];
for(const [name,checked,taken] of [
 ['the same description',box,true],
 ['the same database from another release',checker(module('core'),module('payments')),true],
 ['a lower number in one module, whose contents and data checks then differ',checker(module('core',{schema:1,migrationDigest:c,policyDigest:c}),module('payments')),true],
 ['a module only the box has',checker(module('core')),true],
 ['a module the box lacks',checker(module('core'),module('payments'),module('workforce')),false],
 ['a higher number beside a lower one',checker(module('core',{schema:1}),module('payments',{schema:3})),false],
 ['other migration contents under the same number beside a lower number',checker(module('core',{schema:1}),module('payments',{migrationDigest:c})),false],
 ['other data checks under the same number',checker(module('core',{policyDigest:c}),module('payments')),false],
 ...identity.flatMap(other=>[2,1].map(schema=>[`${JSON.stringify(other)} under number ${schema}`,checker(module('core',{schema,...other}),module('payments')),false] as const)),
] as const)test(`a box ${taken?'takes':'refuses'} a copy whose checker had ${name}`,()=>{
 assert.equal(takesCopyCheckedBy(box,checked),taken);
});

/** A box whose `core` module, or whole module list, differs from the checker's. */
function boxWith(core:Partial<BackupTargetModule>,modules:readonly BackupTargetModule[]=fixtureTarget.modules){
 return machineTarget(describedBy(modules.map(m=>m.name==='core'?{...m,...core}:m),{release:'another',revision:'d'.repeat(40),fingerprint:'e'.repeat(64)}));
}
test('a newer box is offered the copy with the checker’s description and signs with its own',async()=>{
 const f=await recoveryFixture(db),t=boxWith({schema:2,migrationDigest:c,policyDigest:c}),{token,csrfToken}=f.session,venueId=f.installed.venueId;
 await f.requests.machine('start',t.envelope('start'));
 assert.deepEqual((await f.requests.inspect(t.id,t.code,token,csrfToken,{venueId})).snapshotCheck,{venueId,status:'checked'});
 await f.requests.approve(t.id,t.code,token,csrfToken,f.input);
 await f.requests.approve(t.id,t.code,token,csrfToken,f.input);
 assert.deepEqual((await f.recovery.points(t.id,t.envelope('points'))).points.map(p=>p.id),[f.point.id]);
 const attempt=(await db.pool.query('SELECT a.* FROM backup_recoveries r JOIN backup_verification_attempts a ON a.id=r.verification_attempt_id WHERE r.id=$1',[t.id])).rows[0];
 const verification={protocol:'backup-data-restore/v1',target:fixtureTarget,policyDigest:fixtureTarget.policyDigest,requestDigest:attempt.request_digest,archiveSha256:f.point.digest,archiveBytes:f.point.size,pointId:f.point.id};
 const selected=await f.recovery.select(t.id,t.envelope('select',f.point.id));
 assert('point' in selected);
 assert.deepEqual(selected.verification,verification);
 const signedAs=(target:BackupVerificationTarget)=>Object.assign(Object.create(t),{target}) as typeof t;
 for(const action of ['info','read','restored'] as const){
  const digest=action==='info'?'':f.point.digest;
  assert.deepEqual((await f.recovery.target(t.id,action as 'read',t.envelope(action,digest))).verification,verification);
  await assert.rejects(f.recovery.target(t.id,action as 'read',signedAs(fixtureTarget).envelope(action,digest)),/invalid_proof/);
 }
 const saved=(await db.pool.query('SELECT verification_target FROM backup_recoveries WHERE id=$1',[t.id])).rows[0];
 assert.deepEqual(saved.verification_target,t.target);assert.deepEqual(attempt.request.target,fixtureTarget);
});
for(const [name,t] of [
 ['is older',boxWith({schema:0})],
 ['lacks a module',boxWith({},fixtureTarget.modules.filter((m:BackupTargetModule)=>m.name!=='bookings'))],
 ['has changed migration contents',boxWith({migrationDigest:c})],
] as const)test(`a box that ${name} is offered no copy`,async()=>{
 const f=await recoveryFixture(db),{token,csrfToken}=f.session,venueId=f.installed.venueId;
 await f.requests.machine('start',t.envelope('start'));
 assert.deepEqual((await f.requests.inspect(t.id,t.code,token,csrfToken,{venueId})).snapshotCheck,{venueId,status:'none'});
 await assert.rejects(f.requests.approve(t.id,t.code,token,csrfToken,f.input),/unverified/);
 await f.requests.approve(t.id,t.code,token,csrfToken,{source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.deepEqual((await f.recovery.points(t.id,t.envelope('points'))).points,[]);
 await assert.rejects(f.recovery.select(t.id,t.envelope('select',f.point.id)),/invalid_input/);
});
test('no copy is offered while Cloud has no checker',async()=>{
 const f=await recoveryFixture(db),t=machineTarget(),venueId=f.installed.venueId;
 await f.requests.machine('start',t.envelope('start'));
 await db.pool.query('UPDATE backup_verification_policy SET revision=0,target=NULL,verifier_image=NULL,release_ready=false WHERE id=1');
 assert.deepEqual((await f.requests.inspect(t.id,t.code,f.session.token,f.session.csrfToken,{venueId})).snapshotCheck,{venueId,status:'none'});
});
