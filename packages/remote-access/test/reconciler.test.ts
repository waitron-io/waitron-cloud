import assert from 'node:assert/strict';
import {createHash,createPrivateKey,generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {crypto as acmeCrypto} from 'acme-client';
import forge from 'node-forge';
import {Pool} from 'pg';
import {insertVenueInstallation,RegistrationStore,SignupStore,transaction} from '@waitron-cloud/registration';
import {setTimeout as delay} from 'node:timers/promises';
import {database} from '../../account-http/test/fixtures.ts';
import {RemoteAccessStore} from '../src/placement.ts';
import {RemoteConfigurationReconciler} from '../src/reconciler.ts';
import {verifyManifest} from '../src/manifest.ts';
import {seedStaffCertificate} from './fixtures/staff-certificate.ts';

const peerKey=()=>randomBytes(32).toString('base64');
let db:Awaited<ReturnType<typeof database>>,placements:RemoteAccessStore,sequence=0;

before(async()=>{db=await database();placements=new RemoteAccessStore(db.pool);});
after(async()=>{await db?.close();});

async function installation(){
 const email=`reconciler-${++sequence}@example.test`,signup=new SignupStore(db.pool,db.outbox);await signup.request(email);
 const mail=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='verification' ORDER BY created_at DESC LIMIT 1")).rows[0]);assert.ok('token' in mail);
 const owner=await signup.complete(mail.token,{password:'a long enough test password',organisationName:'Cafés',legalBusinessName:'Cafés SL',countryCode:'ES'});
 const binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test' as const,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 const registrations=new RegistrationStore(db.pool);await registrations.start(binding);await registrations.approveCloud(binding,owner.accountId);await registrations.approveLocal(binding,randomUUID());return registrations.complete(binding);
}

test('scheduling projects stable route and certificate targets for active placements',async()=>{
 const cell={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'reconcile.example.test',subnet:41,publicKey:peerKey(),endpoint:'gateway.reconcile.example.test:51820'};
 await placements.createCell(cell);
 for(let n=0;n<2;n++){const current=await installation(),placed=await placements.provision(current.installationId,cell.id,peerKey());const [,csr]=await acmeCrypto.createCsr({commonName:placed.staffHostname,altNames:[placed.staffHostname]});await seedStaffCertificate(db.pool,current.installationId,csr.toString());}
 const worker=new RemoteConfigurationReconciler(db.pool);
 assert.equal(await worker.schedule(),7);
 const first=await db.pool.query(`SELECT kind,target_id,desired_digest,status,enabled FROM remote_configuration_jobs ORDER BY kind,target_id`);
 assert.equal(first.rowCount,7);
 assert.deepEqual(first.rows.map(row=>row.kind),['certificate_public','certificate_public','certificate_staff','certificate_staff','name','name','route']);
 for(const row of first.rows){assert.match(row.desired_digest,/^[a-f0-9]{64}$/);assert.equal(row.status,'pending');assert.equal(row.enabled,true);}
 assert.equal(await worker.schedule(),0);
 const second=await db.pool.query('SELECT kind,target_id,desired_digest FROM remote_configuration_jobs ORDER BY kind,target_id');
 assert.deepEqual(second.rows,first.rows.map(({kind,target_id,desired_digest})=>({kind,target_id,desired_digest})));
});

async function onePlacement(subnet:number){
 await db.pool.query('TRUNCATE remote_configuration_jobs');
 const cell={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:`reconcile-${subnet}.example.test`,subnet,publicKey:peerKey(),endpoint:`gateway-${subnet}.reconcile.example.test:51820`};
 await placements.createCell(cell);const current=await installation(),placed=await placements.provision(current.installationId,cell.id,peerKey());const [,csr]=await acmeCrypto.createCsr({commonName:placed.staffHostname,altNames:[placed.staffHostname]});await seedStaffCertificate(db.pool,current.installationId,csr.toString());return {...current,cell,placement:placed};
}

test('a successor name job retries while the preparation DNS write is in flight', {timeout: 10000}, async()=>{
 const source=await onePlacement(101),destination={...source.cell,id:randomUUID(),environment:'production',
  subnet:102,suffix:'reconcile-real.example.test',endpoint:'gateway.real.example.test:51820',publicKey:peerKey()};
 await placements.createCell(destination);
 let entered!:()=>void,release!:()=>void;
 const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const answers=new Map<string,string>();
 const first=new RemoteConfigurationReconciler(db.pool,{pointName:async(name,target)=>{
  if(name===source.placement.publicHostname){entered();await gate;}
  answers.set(name,target);
 }});
 const successorWorker=new RemoteConfigurationReconciler(db.secondPool,{pointName:async(name,target)=>{answers.set(name,target);}});
 const selectName=(id:string)=>db.pool.query(`UPDATE remote_configuration_jobs SET available_at=CASE
  WHEN kind='name' AND target_id=$1 THEN clock_timestamp() ELSE clock_timestamp()+interval '1 day' END`,[id]);
 await first.schedule();await selectName(source.installationId);
 const writing=first.runOnce();
 try{
  await Promise.race([started,writing.then(()=>{throw Error('preparation DNS write did not start');})]);
  // Model the committed route move while exercising the real workers and claims on either side.
  const successor=await transaction(db.pool,async client=>{
   const next=await insertVenueInstallation(client,source.venueId,peerKey(),source.installationId);
   await client.query("UPDATE venues SET environment='production' WHERE id=$1",[source.venueId]);
   await client.query("UPDATE remote_placements SET installation_id=$2,cell_id=$3,address='10.77.102.2' WHERE venue_id=$1",
    [source.venueId,next.id,destination.id]);
   return next.id;
  });
  await successorWorker.schedule();await selectName(successor);
  const competing=successorWorker.runOnce();
  assert.equal(await Promise.race([competing,delay(3000,'name writer waiting for lock',{ref:false})]),true);
  release();await writing;
  const {rows:[job]}=await db.pool.query(`SELECT attempts,failures,applied_digest,last_error,available_at<=clock_timestamp()+interval '5 seconds' AS retry_soon
   FROM remote_configuration_jobs WHERE kind='name' AND target_id=$1`,[successor]);
  assert.deepEqual(job,{attempts:0,failures:'0',applied_digest:null,last_error:null,retry_soon:true});
  await selectName(successor);
  assert.equal(await successorWorker.runOnce(),true);
  assert.equal(answers.get(source.placement.publicHostname),'gateway.real.example.test');
 }finally{release();await writing;}
});

test('a reporting name job holds its organisation lock through the installation check', {timeout: 10000}, async t=>{
 const source=await onePlacement(63);
 let entered!:()=>void,resume!:()=>void;
 const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{resume=resolve;});
 const worker=new RemoteConfigurationReconciler(db.pool,{forwardReports:true,pointName:async name=>{
  if(name===source.placement.staffHostname){entered();await gate;}
 }});
 await worker.schedule();
 await db.pool.query(`UPDATE remote_configuration_jobs SET available_at=CASE WHEN kind='name' AND target_id=$1
  THEN clock_timestamp() ELSE clock_timestamp()+interval '1 day' END`,[source.installationId]);
 const installation=await db.secondPool.connect(),writing=worker.runOnce();
 try{
  await Promise.race([started,writing.then(()=>{throw Error('staff DNS write did not start');})]);
  await installation.query('BEGIN');
  const {rows:[locked]}=await installation.query('SELECT pg_backend_pid() AS pid FROM installations WHERE id=$1 FOR UPDATE',[source.installationId]);
  resume();
  await t.waitFor(async()=>{
   const {rows:[{waiting}]}=await db.pool.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
    WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))) AS waiting`,[db.schema,locked.pid]);
   assert.equal(waiting,true);
  },{timeout:3000});
  await assert.rejects(db.secondPool.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE NOWAIT',[source.organisationId]),{code:'55P03'});
 }finally{resume();await installation.query('ROLLBACK');installation.release();await writing;}
});

const csrKeys=new Map<string,string>();
async function csrAndCertificate(hostname:string,days=90){
 const [keyBytes,csrBytes]=await acmeCrypto.createCsr({commonName:hostname,altNames:[hostname]}),key=keyBytes.toString(),csr=csrBytes.toString();
 csrKeys.set(csr,key);return {key,csr,certificate:certificateFor(key,csr,hostname,days)};
}
function certificateFor(key:string,csr:string,hostname:string,days:number){
 const request=forge.pki.certificationRequestFromPem(csr);
 const certificate=forge.pki.createCertificate();certificate.publicKey=request.publicKey!;certificate.serialNumber=randomBytes(8).toString('hex');certificate.setSubject(request.subject.attributes);certificate.setIssuer([{name:'commonName',value:'Synthetic certificate authority'}]);
 certificate.validity.notBefore=new Date(Date.now()-90*86400000);certificate.validity.notAfter=new Date(Date.now()+days*86400000);certificate.setExtensions([{name:'subjectAltName',altNames:[{type:2,value:hostname}]}]);certificate.sign(forge.pki.privateKeyFromPem(key));
 return forge.pki.certificateToPem(certificate);
}

function memoryArtifacts(target:{installationId:string;placement:{staffHostname:string;publicHostname:string}}){
 const csrs=new Map<string,string>(),certificates=new Map<string,string>(),publications:string[]=[],requestId=randomUUID();
 async function setCsr(id:string,kind:'staff'|'public',csr:string){csrs.set(`${id}:${kind}`,csr);if(kind==='staff')await seedStaffCertificate(db.pool,id,csr,certificates.get(`${id}:staff`)??null,requestId);}
 async function setCertificate(id:string,kind:'staff'|'public',value:string){certificates.set(`${id}:${kind}`,value);if(kind==='staff')await seedStaffCertificate(db.pool,id,csrs.get(`${id}:staff`)!,value,requestId);}
 async function readCertificate(id:string,kind:'staff'|'public'){return kind==='public'?certificates.get(`${id}:public`):(await db.pool.query('SELECT certificate FROM staff_certificate_exchange WHERE installation_id=$1',[id])).rows[0]?.certificate;}
 return {csrs,certificates,setCsr,setCertificate,readCertificate,async publications(){const value=await readCertificate(target.installationId,'staff');return [...publications,...(value&&value!==certificates.get(`${target.installationId}:staff`)?[`${target.installationId}:staff`]:[])];},adapter:{
  async readPublicCertificate(id:string){const csr=csrs.get(`${id}:public`),certificate=certificates.get(`${id}:public`);return csr&&certificate?{csr,pem:csrKeys.get(csr)!+certificate}:undefined;},
  async publishPublicCertificate(id:string,_venueId:string,_cells:string[],copy:{pem:string;csr:string}){publications.push(`${id}:public`);csrs.set(`${id}:public`,copy.csr);csrKeys.set(copy.csr,createPrivateKey(copy.pem).export({type:'pkcs8',format:'pem'}).toString());certificates.set(`${id}:public`,copy.pem.slice(copy.pem.indexOf('-----BEGIN CERTIFICATE-----')));return {copied:_cells,complete:true};},
  async publishManifest(){throw new Error('unexpected_route');},
 },target};
}

test('duplicate workers claim one target and an expired lease cannot acknowledge over its replacement',async()=>{
 const current=await onePlacement(42);let entered!:()=>void,release!:()=>void,replacementEntered!:()=>void,releaseReplacement!:()=>void,executions=0;
 const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const replacementStarted=new Promise<void>(resolve=>{replacementEntered=resolve;}),replacementGate=new Promise<void>(resolve=>{releaseReplacement=resolve;});
 const first=new RemoteConfigurationReconciler(db.pool,{execute:async()=>{executions++;entered();await gate;}});await first.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'route' OR target_id<>$1",[current.cell.id]);
 const old=first.runOnce();await started;
 const duplicate=await new RemoteConfigurationReconciler(db.pool,{execute:async()=>{executions++;}}).runOnce();
 assert.equal(duplicate,false);assert.equal(executions,1);
 await db.pool.query("UPDATE remote_configuration_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE kind='route' AND target_id=$1",[current.cell.id]);
 const replacement=new RemoteConfigurationReconciler(db.pool,{execute:async(_job,{isCurrent})=>{assert.equal(await isCurrent(),true);executions++;replacementEntered();await replacementGate;}}).runOnce();await replacementStarted;
 release();await old;const duringReplacement=(await db.pool.query("SELECT status,runs,attempts,applied_digest=desired_digest AS applied FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[current.cell.id])).rows[0];assert.deepEqual(duringReplacement,{status:'running',runs:'2',attempts:2,applied:null});
 releaseReplacement();assert.equal(await replacement,true);
 const row=(await db.pool.query("SELECT status,runs,attempts,applied_digest=desired_digest AS applied FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[current.cell.id])).rows[0];
 assert.deepEqual(row,{status:'pending',runs:'2',attempts:0,applied:true});assert.equal(executions,2);
});

test('an expired eighth claim is parked instead of becoming invisible to workers',async()=>{
 const current=await onePlacement(51),worker=new RemoteConfigurationReconciler(db.pool);await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET status='running',attempts=8,claim_id=$2,lease_until=clock_timestamp()-interval '1 second' WHERE kind='route' AND target_id=$1",[current.cell.id,randomUUID()]);
 assert.equal(await worker.runOnce(),true);
 const row=(await db.pool.query("SELECT status,attempts,last_error FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[current.cell.id])).rows[0];assert.deepEqual(row,{status:'failed',attempts:8,last_error:'reconcile_failed'});
 const status=await db.pool.query("SELECT count(*) FILTER(WHERE enabled AND status='failed')::integer AS failed FROM remote_configuration_jobs");assert.equal(status.rows[0].failed,1);
});

test('eight failures park one target while another target progresses',async()=>{
 const current=await onePlacement(43);let failedRuns=0,otherRuns=0;
 const worker=new RemoteConfigurationReconciler(db.pool,{execute:async job=>{if(job.kind==='certificate_staff'){failedRuns++;throw new Error('private provider detail');}if(job.kind==='certificate_public')otherRuns++;}});await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff' OR target_id<>$1",[current.installationId]);
 for(let attempt=0;attempt<8;attempt++){
  await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp() WHERE kind='certificate_staff' AND target_id=$1",[current.installationId]);
  assert.equal(await worker.runOnce(),true);
 }
 const failed=(await db.pool.query("SELECT status,attempts,failures,last_error FROM remote_configuration_jobs WHERE kind='certificate_staff' AND target_id=$1",[current.installationId])).rows[0];
 assert.deepEqual(failed,{status:'failed',attempts:8,failures:'8',last_error:'reconcile_failed'});assert.equal(failedRuns,8);
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp() WHERE kind='certificate_public' AND target_id=$1",[current.installationId]);
 assert.equal(await worker.runOnce(),true);assert.equal(otherRuns,1);
});

test('changed desired state resets a parked target and revocation disables certificate work',async()=>{
 const current=await onePlacement(44),worker=new RemoteConfigurationReconciler(db.pool,{execute:async()=>{throw new Error('fail');}});await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET status='failed',attempts=8,available_at=clock_timestamp()-interval '1 day' WHERE kind='certificate_staff' AND target_id=$1",[current.installationId]);
 const previous=(await db.pool.query("SELECT desired_digest FROM remote_configuration_jobs WHERE kind='certificate_staff' AND target_id=$1",[current.installationId])).rows[0].desired_digest;
 await db.pool.query("UPDATE remote_hostnames SET hostname='new-staff.reconcile.example.test' WHERE venue_id=$1 AND kind='staff'",[current.venueId]);
 await db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[current.installationId]);
 const [,replacementCsr]=await acmeCrypto.createCsr({commonName:'new-staff.reconcile.example.test',altNames:['new-staff.reconcile.example.test']});await seedStaffCertificate(db.pool,current.installationId,replacementCsr.toString());
 assert.ok(await worker.schedule());
 const changed=(await db.pool.query("SELECT desired_digest,status,attempts,enabled FROM remote_configuration_jobs WHERE kind='certificate_staff' AND target_id=$1",[current.installationId])).rows[0];
 assert.notEqual(changed.desired_digest,previous);assert.deepEqual({status:changed.status,attempts:changed.attempts,enabled:changed.enabled},{status:'pending',attempts:0,enabled:true});
 const routeBefore=(await db.pool.query("SELECT desired_digest FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[current.cell.id])).rows[0].desired_digest;
 const revoked=await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[current.installationId]);assert.equal(revoked.rowCount,1);
 const active=await db.pool.query('SELECT 1 FROM remote_placements p JOIN installations i ON i.id=p.installation_id WHERE p.cell_id=$1 AND i.revoked_at IS NULL',[current.cell.id]);assert.equal(active.rowCount,0);
 assert.ok(await worker.schedule());
 const certificates=await db.pool.query("SELECT enabled FROM remote_configuration_jobs WHERE target_id=$1 AND kind LIKE 'certificate_%'",[current.installationId]);
 assert.deepEqual(certificates.rows,[{enabled:false},{enabled:false}]);
 const routeAfter=(await db.pool.query("SELECT desired_digest FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[current.cell.id])).rows[0].desired_digest;
 assert.notEqual(routeAfter,routeBefore);assert.equal(routeAfter,createHash('sha256').update('[]').digest('hex'));
});

test('a hostname change during issuance fences the late chain and retains prior material',async()=>{
 const current=await onePlacement(45),memory=memoryArtifacts(current),material=await csrAndCertificate(current.placement.staffHostname),prior='usable-prior-chain';
 await memory.setCsr(current.installationId,'staff',material.csr);await memory.setCertificate(current.installationId,'staff',prior);
 let entered!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const worker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>{entered();await gate;return material.certificate;}});await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff' OR target_id<>$1",[current.installationId]);
 const running=worker.runOnce();await started;
 await db.pool.query("UPDATE remote_hostnames SET hostname='changed.reconcile.example.test' WHERE venue_id=$1 AND kind='staff'",[current.venueId]);
 await db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[current.installationId]);
 release();await running;
 assert.deepEqual(await memory.publications(),[]);assert.equal(await memory.readCertificate(current.installationId,'staff'),prior);
 const job=(await db.pool.query("SELECT status,last_error,applied_digest FROM remote_configuration_jobs WHERE kind='certificate_staff' AND target_id=$1",[current.installationId])).rows[0];
 assert.deepEqual(job,{status:'pending',last_error:'reconcile_failed',applied_digest:null});
});

test('a revision-only change during issuance fences the late chain',async()=>{
 const current=await onePlacement(48),memory=memoryArtifacts(current),material=await csrAndCertificate(current.placement.staffHostname,1),renewed=certificateFor(material.key,material.csr,current.placement.staffHostname,90);
 await memory.setCsr(current.installationId,'staff',material.csr);await memory.setCertificate(current.installationId,'staff',material.certificate);
 let entered!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const worker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>{entered();await gate;return renewed;}});await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff' OR target_id<>$1",[current.installationId]);
 const running=worker.runOnce();await started;await db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[current.installationId]);release();await running;
 assert.deepEqual(await memory.publications(),[]);assert.equal(await memory.readCertificate(current.installationId,'staff'),material.certificate);
});

for(const length of [64,65]){
 test(`public certificate request uses the expected names for a ${length}-character hostname`,async()=>{
  const current=await onePlacement(length),memory=memoryArtifacts(current);
  const hostname='a'.repeat(length-13)+'.example.test';
  assert.equal(hostname.length,length);
  const revision=await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[current.installationId]);
  await placements.setHostname(current.installationId,'public',hostname,Number(revision.rows[0].configuration_revision),async()=>[current.placement.publicHostname]);
  const signer=await acmeCrypto.createPrivateRsaKey();
  const worker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async target=>{
   return certificateFor(signer.toString(),target.csr,target.hostname,90);
  }});
  await worker.schedule();
  await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_public' OR target_id<>$1",[current.installationId]);
  assert.equal(await worker.runOnce(),true);
  const csr=memory.csrs.get(`${current.installationId}:public`);
  assert.ok(csr,'the certificate was issued and published');
  assert.deepEqual(acmeCrypto.readCsrDomains(csr),{commonName:length===64?hostname:null,altNames:[hostname]});
  const certificate=await memory.readCertificate(current.installationId,'public');
  assert.ok(certificate);
  assert.equal(forge.pki.certificateFromPem(certificate).subject.getField('CN')?.value,length===64?hostname:undefined);
 });
}

test('certificate checks skip usable material, renew expiring material and retain it on issuer failure',async()=>{
 const current=await onePlacement(46),memory=memoryArtifacts(current),usable=await csrAndCertificate(current.placement.staffHostname,90),expiring=await csrAndCertificate(current.placement.publicHostname,1);
 await memory.setCsr(current.installationId,'staff',usable.csr);await memory.setCertificate(current.installationId,'staff',usable.certificate);
 await memory.setCsr(current.installationId,'public',expiring.csr);await memory.setCertificate(current.installationId,'public',expiring.certificate);
 let issues=0;const worker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async target=>{issues++;assert.equal(target.kind,'public');return certificateFor(expiring.key,target.csr,target.hostname,90);}});await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind NOT LIKE 'certificate_%' OR target_id<>$1",[current.installationId]);
 assert.equal(await worker.runOnce(),true);assert.equal(await worker.runOnce(),true);assert.equal(issues,1);assert.deepEqual(await memory.publications(),[`${current.installationId}:public`,`${current.installationId}:public`]);
 await memory.setCsr(current.installationId,'public',expiring.csr);await memory.setCertificate(current.installationId,'public',expiring.certificate);await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp() WHERE kind='certificate_public' AND target_id=$1",[current.installationId]);
 const failed=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>{throw new Error('provider secret');}});await failed.runOnce();
 assert.equal(await memory.readCertificate(current.installationId,'public'),expiring.certificate);assert.deepEqual(await memory.publications(),[`${current.installationId}:public`,`${current.installationId}:public`,`${current.installationId}:public`]);
});

test('concurrent certificate completions do not require a second pool connection each',async()=>{
 const current=await onePlacement(52),memory=memoryArtifacts(current),staff=await csrAndCertificate(current.placement.staffHostname,1),publicMaterial=await csrAndCertificate(current.placement.publicHostname,1);
 await memory.setCsr(current.installationId,'staff',staff.csr);await memory.setCertificate(current.installationId,'staff',staff.certificate);await memory.setCsr(current.installationId,'public',publicMaterial.csr);await memory.setCertificate(current.installationId,'public',publicMaterial.certificate);
 const limited=new Pool({connectionString:process.env.TEST_DATABASE_URL!,options:`-c search_path=${db.schema}`,max:2,connectionTimeoutMillis:500});
 try{
  let entered=0,release!:()=>void;const bothEntered=new Promise<void>(resolve=>{release=resolve;});
  const worker=new RemoteConfigurationReconciler(limited,{artifacts:memory.adapter,issueCertificate:async target=>{if(++entered===2)release();await bothEntered;const material=target.kind==='staff'?staff:publicMaterial;return certificateFor(material.key,target.csr,target.hostname,90);}});await worker.schedule();
  await limited.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind NOT LIKE 'certificate_%' OR target_id<>$1",[current.installationId]);
  assert.deepEqual(await Promise.all([worker.runOnce(),worker.runOnce()]),[true,true]);assert.deepEqual((await memory.publications()).sort(),[`${current.installationId}:public`,`${current.installationId}:public`,`${current.installationId}:staff`]);
 }finally{await limited.end();}
});

test('shutdown during certificate issuance retains material without consuming an attempt',async()=>{
 const current=await onePlacement(53),memory=memoryArtifacts(current),material=await csrAndCertificate(current.placement.staffHostname,1),renewed=certificateFor(material.key,material.csr,current.placement.staffHostname,90),controller=new AbortController();
 await memory.setCsr(current.installationId,'staff',material.csr);await memory.setCertificate(current.installationId,'staff',material.certificate);
 let entered!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const worker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>{entered();await gate;return renewed;}});await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff' OR target_id<>$1",[current.installationId]);
 const running=worker.runOnce(controller.signal);await started;controller.abort();release();await running;
 assert.deepEqual(await memory.publications(),[]);const row=(await db.pool.query("SELECT status,attempts,failures,last_error FROM remote_configuration_jobs WHERE kind='certificate_staff' AND target_id=$1",[current.installationId])).rows[0];assert.deepEqual(row,{status:'pending',attempts:0,failures:'0',last_error:null});
});

test('changed desired state is refused before certificate issuance or route signing',async()=>{
 const current=await onePlacement(54),memory=memoryArtifacts(current),material=await csrAndCertificate(current.placement.staffHostname,1);await memory.setCsr(current.installationId,'staff',material.csr);await memory.setCertificate(current.installationId,'staff',material.certificate);
 let issues=0;const certificateWorker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>{issues++;return certificateFor(material.key,material.csr,current.placement.staffHostname,90);}});await certificateWorker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff' OR target_id<>$1",[current.installationId]);await db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[current.installationId]);
 assert.equal(await certificateWorker.runOnce(),true);assert.equal(issues,0);assert.deepEqual(await memory.publications(),[]);
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=CASE WHEN kind='route' AND target_id=$1 THEN clock_timestamp() ELSE clock_timestamp()+interval '1 day' END",[current.cell.id]);await db.pool.query('UPDATE remote_placements SET peer_public_key=$2 WHERE installation_id=$1',[current.installationId,peerKey()]);
 const published:string[]= [];let keyReads=0;const routeWorker=new RemoteConfigurationReconciler(db.pool,{artifacts:{...memory.adapter,async publishManifest(_cellId:string,envelope:string){published.push(envelope);}},signingKeyForCell:async()=>{keyReads++;return generateKeyPairSync('ed25519').privateKey;}});
 assert.equal(await routeWorker.runOnce(),true);assert.equal(keyReads,0);assert.deepEqual(published,[]);
});

test('a changed CSR or expired claim cannot publish a completed issuance',async()=>{
 const current=await onePlacement(47),memory=memoryArtifacts(current),original=await csrAndCertificate(current.placement.staffHostname,1),changed=await csrAndCertificate(current.placement.staffHostname,1),renewed=certificateFor(original.key,original.csr,current.placement.staffHostname,90);
 await memory.setCsr(current.installationId,'staff',original.csr);await memory.setCertificate(current.installationId,'staff',original.certificate);
 let release!:()=>void,entered!:()=>void;let gate=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>(resolve=>{entered=resolve;});
 let worker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>{entered();await gate;return renewed;}});await worker.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff' OR target_id<>$1",[current.installationId]);
 let running=worker.runOnce();await started;await memory.setCsr(current.installationId,'staff',changed.csr);release();await running;assert.deepEqual(await memory.publications(),[]);
 await memory.setCsr(current.installationId,'staff',original.csr);await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp() WHERE kind='certificate_staff' AND target_id=$1",[current.installationId]);
 gate=new Promise<void>(resolve=>{release=resolve;});started=new Promise<void>(resolve=>{entered=resolve;});worker=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>{entered();await gate;return renewed;}});
 running=worker.runOnce();await started;await db.pool.query("UPDATE remote_configuration_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE kind='certificate_staff' AND target_id=$1",[current.installationId]);
 release();await running;assert.deepEqual(await memory.publications(),[]);assert.equal(await memory.readCertificate(current.installationId,'staff'),original.certificate);
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp() WHERE kind='certificate_staff' AND target_id=$1",[current.installationId]);
 const replacement=new RemoteConfigurationReconciler(db.pool,{artifacts:memory.adapter,issueCertificate:async()=>renewed});
 assert.equal(await replacement.runOnce(),true);assert.deepEqual(await memory.publications(),[`${current.installationId}:staff`]);
});

test('route workers publish one signed current manifest and refresh it after five minutes',async()=>{
 const current=await onePlacement(49),signing=generateKeyPairSync('ed25519'),published:string[]=[];
 const artifacts={async readPublicCertificate(){throw new Error('unexpected_certificate');},async publishPublicCertificate(){throw new Error('unexpected_certificate');},async publishManifest(cellId:string,envelope:string){assert.equal(cellId,current.cell.id);published.push(envelope);}};
 const options={artifacts,signingKeyForCell:async(cellId:string)=>{assert.equal(cellId,current.cell.id);return signing.privateKey;}};
 const first=new RemoteConfigurationReconciler(db.pool,options),second=new RemoteConfigurationReconciler(db.pool,options);await first.schedule();
 await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'route' OR target_id<>$1",[current.cell.id]);
 assert.deepEqual((await Promise.all([first.runOnce(),second.runOnce()])).sort(),[false,true]);const after=await db.pool.query("SELECT status,last_error,desired_digest,attempts FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[current.cell.id]);assert.equal(published.length,1,JSON.stringify(after.rows[0]));
 const manifest=verifyManifest(JSON.parse(published[0]!),signing.publicKey,current.cell.id);assert.equal(manifest.routes.length,1);assert.equal(manifest.routes[0]!.installationId,current.installationId);
 const job=(await db.pool.query("SELECT status,applied_digest=desired_digest AS applied,extract(epoch FROM available_at-clock_timestamp()) AS wait_seconds FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[current.cell.id])).rows[0];
 assert.equal(job.status,'pending');assert.equal(job.applied,true);assert.ok(Number(job.wait_seconds)>299&&Number(job.wait_seconds)<=300);
});

async function waitForDatabaseLock(pattern:string,count=1){
 for(let attempt=0;attempt<300;attempt++){
  const n=(await db.secondPool.query("SELECT count(*)::integer AS n FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE $2",[db.schema,pattern])).rows[0].n;
  if(n>=count)return;await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.fail('expected database lock wait: '+pattern);
}

test('reporting certificate completion and scheduling cannot deadlock each other',async()=>{
 const current=await onePlacement(61),memory=memoryArtifacts(current),material=await csrAndCertificate(current.placement.staffHostname,1),renewed=certificateFor(material.key,material.csr,current.placement.staffHostname,90);
 await memory.setCsr(current.installationId,'staff',material.csr);await memory.setCertificate(current.installationId,'staff',material.certificate);
 let reads=0,entered!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>entered=resolve),gate=new Promise<void>(resolve=>release=resolve);
 const connect=db.pool.connect.bind(db.pool);
 const observed={query:db.pool.query.bind(db.pool),async connect(){
  const client=await connect(),query=client.query,releaseClient=client.release;
  client.query=async function(this:typeof client,...args:unknown[]){if(typeof args[0]==='string'&&args[0].startsWith('UPDATE staff_certificate_exchange SET certificate=')){reads++;entered();await gate;}return Reflect.apply(query,this,args);} as typeof client.query;
  client.release=function(...args:Parameters<typeof releaseClient>){client.query=query;client.release=releaseClient;return Reflect.apply(releaseClient,client,args);};return client;
 }} as unknown as Pool;
 const worker=new RemoteConfigurationReconciler(observed,{forwardReports:true,artifacts:memory.adapter,issueCertificate:async()=>renewed});
 await worker.schedule();await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff' OR target_id<>$1",[current.installationId]);
 const running=worker.runOnce();let scheduling:Promise<number>|undefined;
 try{
  await started;scheduling=worker.schedule();await waitForDatabaseLock('INSERT INTO remote_configuration_jobs%');release();
  const outcomes=await Promise.allSettled([running,scheduling]);assert(outcomes.every(o=>o.status==='fulfilled'),JSON.stringify(outcomes));assert.deepEqual(await memory.publications(),[`${current.installationId}:staff`]);
  const row=(await db.pool.query("SELECT failures,last_error,applied_digest=desired_digest AS applied FROM remote_configuration_jobs WHERE kind='certificate_staff' AND target_id=$1",[current.installationId])).rows[0];
  assert.deepEqual(row,{failures:'0',last_error:null,applied:true});
 }finally{release();await Promise.allSettled([running,...(scheduling?[scheduling]:[])]);}
});

test('reporting concurrent staff and public certificate completions serialize without lock upgrades',async()=>{
 const current=await onePlacement(62),memory=memoryArtifacts(current),staff=await csrAndCertificate(current.placement.staffHostname,1),publicMaterial=await csrAndCertificate(current.placement.publicHostname,1);
 for(const [kind,material] of [['staff',staff],['public',publicMaterial]] as const){await memory.setCsr(current.installationId,kind,material.csr);await memory.setCertificate(current.installationId,kind,material.certificate);}
 let issues=0,entered!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>entered=resolve),gate=new Promise<void>(resolve=>release=resolve);
 const worker=new RemoteConfigurationReconciler(db.pool,{forwardReports:true,artifacts:memory.adapter,issueCertificate:async target=>{if(++issues===2)entered();await gate;const m=target.kind==='staff'?staff:publicMaterial;return certificateFor(m.key,target.csr,target.hostname,90);}});
 await worker.schedule();await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind NOT LIKE 'certificate_%' OR target_id<>$1",[current.installationId]);
 const running=Promise.all([worker.runOnce(),worker.runOnce()]),held=await db.secondPool.connect();
 try{
  await started;await held.query('BEGIN');await held.query('SELECT 1 FROM installations WHERE id=$1 FOR SHARE',[current.installationId]);release();
  await waitForDatabaseLock('%FROM installations%FOR % OF i%',2);await held.query('COMMIT');await running;
  assert.deepEqual((await memory.publications()).sort(),[`${current.installationId}:public`,`${current.installationId}:public`,`${current.installationId}:staff`]);
  assert.deepEqual((await db.pool.query("SELECT failures,last_error,applied_digest=desired_digest AS applied FROM remote_configuration_jobs WHERE target_id=$1 AND kind LIKE 'certificate_%' ORDER BY kind",[current.installationId])).rows,[{failures:'0',last_error:null,applied:true},{failures:'0',last_error:null,applied:true}]);
 }finally{release();await held.query('ROLLBACK');held.release();await running;}
});

test('route worker signs the printed name alongside a custom domain and withdraws only the custom domain',async()=>{
 const current=await onePlacement(112),signing=generateKeyPairSync('ed25519'),published:string[]=[];
 const artifacts={...memoryArtifacts(current).adapter,async publishManifest(cellId:string,envelope:string){
  assert.equal(cellId,current.cell.id);published.push(envelope);
 }};
 const worker=new RemoteConfigurationReconciler(db.pool,{artifacts,signingKeyForCell:async()=>signing.privateKey});
 async function publish(hostname?:string){
  if(hostname){
   const revision=(await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[current.installationId])).rows[0].configuration_revision;
   await placements.setHostname(current.installationId,'public',hostname,Number(revision),async()=>[current.placement.publicHostname]);
  }
  await worker.schedule();
  await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'route' OR target_id<>$1",[current.cell.id]);
  assert.equal(await worker.runOnce(),true);
  assert.equal(published.length,1);
  return verifyManifest(JSON.parse(published.pop()!),signing.publicKey,current.cell.id).routes[0]!;
 }
 const custom=await publish('menu.cafe.example');
 assert.deepEqual(custom.publicHostnames,['menu.cafe.example',current.placement.publicHostname]);
 const replacement='printed.cafe.example';
 await db.pool.query("UPDATE remote_hostnames SET assigned_hostname=$1 WHERE venue_id=$2 AND kind='public'",[replacement,current.venueId]);
 assert.equal((await publish()).publicHostnames[1],replacement);
 await db.pool.query("UPDATE remote_hostnames SET assigned_hostname=$1 WHERE venue_id=$2 AND kind='public'",[current.placement.publicHostname,current.venueId]);
 const restored=await publish(current.placement.publicHostname);
 assert.deepEqual(restored.publicHostnames,[current.placement.publicHostname]);
 const choice='north'+current.placement.publicHostname.slice(current.placement.publicHostname.indexOf('.'));
 await db.pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)',[current.venueId,choice]);
 const claimed=await publish();
 assert.equal(claimed.chosenHostname,choice);
 assert.deepEqual(claimed.publicHostnames,[choice,current.placement.publicHostname]);
});
