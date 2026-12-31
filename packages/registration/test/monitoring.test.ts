import {accountMail} from '../src/account-mail.ts';
import type {ServiceAlert} from '../src/service-alert.ts';
import {waitLock} from './fixtures/relay-stop-barrier.ts';
import {monitorConfigFromEnv} from '../src/monitor-config.ts';
import {createLocalAccountMailer} from '../src/local-mailer.ts';
import {captured} from './fixtures/captured-mail.ts';

import {resetSchema} from './fixtures/reset-schema.ts';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {test,before,after,beforeEach} from 'node:test';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {database} from '../../account-http/test/fixtures.ts';
import {SignupStore,RegistrationStore,EmailWorker,transaction,insertVenueInstallation} from '../src/index.ts';
import {MonitorWorker} from '../src/monitoring.ts';
let db:Awaited<ReturnType<typeof database>>,monitor:MonitorWorker;
let owner:{accountId:string;organisationId:string;legalBusinessId:string},venue:{installationId:string;venueId:string};
const sent:unknown[]=[];
before(async()=>{db=await database();});after(async()=>db?.close());
beforeEach(async()=>{
 await resetSchema(db.pool);sent.length=0;
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('monitor@example.test');
 const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
 owner=await signup.complete(mail.token,{password:'A sufficiently long password',organisationName:'Sol',legalBusinessName:'Sol SL',countryCode:'ES'});
 const r=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 await r.start(binding);await r.approveCloud(binding,owner.accountId);await r.approveLocal(binding,randomUUID());venue=await r.complete(binding);
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='remote_access'",[venue.installationId]);
 await db.pool.query("INSERT INTO account_alert_preferences(account_id,enabled,locale) VALUES($1,true,'en')",[owner.accountId]);
 monitor=new MonitorWorker(db.pool,db.outbox);
});
async function due(){await db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');}
async function contact(seconds:number){await db.pool.query("UPDATE installations SET last_contact_at=clock_timestamp()-$1*interval '1 second' WHERE id=$2",[seconds,venue.installationId]);await due();}
async function alerts(){return(await db.pool.query("SELECT * FROM email_outbox WHERE kind='service_alert' ORDER BY created_at,id")).rows;}
async function deliver(){const worker=new EmailWorker(db.pool,db.outbox,{async sendVerification(){},async sendPasswordReset(){},async sendPasswordChanged(){},async sendServiceAlert(message:unknown){sent.push(message);}});for(let n=0;n<20&&await worker.runOnce();n++);}
test('fresh configured venues have one concurrent observation and no warning mail',async()=>{
 await Promise.all([monitor.schedule(),monitor.schedule()]);
 const other=new MonitorWorker(db.secondPool,db.outbox);
 assert.equal((await Promise.all([monitor.runOnce(),other.runOnce()])).filter(Boolean).length,1);
 assert.equal((await db.pool.query('SELECT count(*) FROM venue_monitors')).rows[0].count,'1');
 assert.equal((await alerts()).length,0);assert.equal((await monitor.status()).due,0);
});
test('contact threshold persists one opening and suppresses repeated scans across restart',async()=>{
 await monitor.schedule();await contact(899);await monitor.runOnce();assert.equal((await alerts()).length,0);
 await contact(901);await monitor.runOnce();assert.equal((await alerts()).length,1);
 const message=db.outbox.open((await alerts())[0]);assert('issue' in message);assert.equal(message.issue,'disconnected');
 monitor=new MonitorWorker(db.secondPool,db.outbox);await due();await monitor.runOnce();assert.equal((await alerts()).length,1);
});
test('recovery mail follows a sent opening and a later failure opens a new revision',async()=>{
 await monitor.schedule();await contact(901);await monitor.runOnce();await deliver();assert.equal(sent.length,1);
 await contact(0);await monitor.runOnce();await deliver();assert.equal(sent.length,2);
 assert.equal((sent[1] as {state:string}).state,'recovered');
 await contact(901);await monitor.runOnce();await deliver();assert.equal(sent.length,3);
 assert.equal(new Set((await alerts()).map(r=>r.id)).size,3);
});
test('an undelivered opening is cancelled on recovery without sending a recovery mail',async()=>{
 await monitor.schedule();await contact(901);await monitor.runOnce();await contact(0);await monitor.runOnce();await deliver();
 assert.equal(sent.length,0);assert.equal((await alerts()).length,1);assert.equal((await alerts())[0].status,'cancelled');
});
for(const change of ['owner','preference','disabled','email','verified','revoked','service'])test('queued alert cancels after an earlier '+change+' change',async()=>{
 await monitor.schedule();await contact(901);await monitor.runOnce();
 const changes={
  owner:"UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1",
  preference:"UPDATE account_alert_preferences SET enabled=false WHERE account_id=$1",
  disabled:"UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1",
  email:"UPDATE cloud_credentials SET email='changed@example.test' WHERE account_id=$1",
  verified:"UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1",
  revoked:"UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1",
  service:"UPDATE installation_services SET state='unconfigured' WHERE installation_id=$1",
 };
 await db.pool.query(changes[change as keyof typeof changes],[['revoked','service'].includes(change)?venue.installationId:owner.accountId]);
 await deliver();assert.equal(sent.length,0);assert.equal((await alerts())[0].status,'cancelled');
});

test('the alert migration preserves outbox failure and claim constraints',async()=>{
 await assert.rejects(db.pool.query('UPDATE email_outbox SET failures=attempts+1'),/check constraint/);
 await assert.rejects(db.pool.query("UPDATE email_outbox SET status='processing'"),/check constraint/);
});
async function snapshot(verification:string,seconds=0){
 const id=randomUUID();
 await db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','monitor','local') ON CONFLICT DO NOTHING",[venue.venueId,venue.installationId]);
 await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'test-only-unused-key') ON CONFLICT DO NOTHING",[venue.venueId]);
 await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)',[id,venue.venueId,venue.installationId]);
 await db.pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification) VALUES($1,$2,$3,1,'snapshot',$1::uuid::text,$4,1,clock_timestamp()-$5*interval '1 second','daily',$6,'{}',$7)",[id,venue.venueId,venue.installationId,'a'.repeat(64),seconds,randomUUID(),verification]);return id;
}
async function kinds(){return(await db.pool.query("SELECT kind FROM venue_incidents WHERE status='open' ORDER BY kind")).rows.map(r=>r.kind);}
async function remoteRoute(){
 const cell=randomUUID();
 await db.pool.query("INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint) VALUES($1,'ES','aws','test','monitor.example.test',55,'fixture-key','gateway.example.test:51820')",[cell]);
 await db.pool.query("INSERT INTO remote_country_zones(country,environment,suffix) SELECT country,environment,min(suffix) FROM remote_cells GROUP BY country,environment ON CONFLICT(country,environment) DO NOTHING");
 await db.pool.query("INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,'10.77.55.2','fixture-peer',443)",[venue.venueId,venue.installationId,cell]);
 await db.pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES('staff.monitor.example.test',$1,'staff','staff.monitor.example.test'),('public.monitor.example.test',$1,'public','public.monitor.example.test')",[venue.venueId]);
}
async function remoteObservation(service:'public'|'staff',status:'healthy'|'failed',secondsOld=0,certificateDays=31){
 const hostname=`${service}.monitor.example.test`,failure=status==='failed'?'timeout':null;
 await db.pool.query(`INSERT INTO remote_probe_observations
  (installation_id,venue_id,service,configuration_revision,hostname,status,checked_at,elapsed_ms,failure,certificate_not_before,certificate_not_after,certificate_fingerprint256,last_success_at,last_failure_at,last_failure)
  VALUES($1,$2,$3,0,$4,$5,clock_timestamp()-$6*interval '1 second',12,$7,
   CASE WHEN $5='healthy' THEN clock_timestamp()-interval '1 day' END,
   CASE WHEN $5='healthy' THEN clock_timestamp()+$8*interval '1 day' END,
   CASE WHEN $5='healthy' THEN 'AA:BB' END,
   CASE WHEN $5='healthy' THEN clock_timestamp()-$6*interval '1 second' END,
   CASE WHEN $5='failed' THEN clock_timestamp()-$6*interval '1 second' END,$7)
  ON CONFLICT(installation_id,service) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,failure=excluded.failure,
   certificate_not_before=COALESCE(excluded.certificate_not_before,remote_probe_observations.certificate_not_before),
   certificate_not_after=COALESCE(excluded.certificate_not_after,remote_probe_observations.certificate_not_after),
   certificate_fingerprint256=COALESCE(excluded.certificate_fingerprint256,remote_probe_observations.certificate_fingerprint256)`,[venue.installationId,venue.venueId,service,hostname,status,secondsOld,failure,certificateDays]);
}
async function checkSnapshot(id:string,invalid=false,customerSnapshotsOnly=false){
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[id]);
 await admitPointFixture(db.pool,id,invalid?'invalid':'passed',invalid?'archive_invalid':'none',customerSnapshotsOnly);
}
test('weekly backups warn once after eight days and recover on a checked replacement',async()=>{
 await db.pool.query(`UPDATE installation_services SET state='ready',configuration='{"schedule":"weekly"}' WHERE service='retained_snapshots'`);
 await monitor.schedule();await contact(0);
 const last=await snapshot('verified',144*3600);await checkSnapshot(last);
 await monitor.runOnce();assert.deepEqual(await kinds(),[]);assert.deepEqual(await alerts(),[]);
 await db.pool.query("UPDATE backup_points SET captured_at=clock_timestamp()-interval '191 hours' WHERE id=$1",[last]);
 await checkSnapshot(last);await due();
 await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE backup_points SET captured_at=clock_timestamp()-interval '193 hours' WHERE id=$1",[last]);
 await checkSnapshot(last);await due();await monitor.runOnce();await due();await monitor.runOnce();
 await deliver();
 assert.deepEqual(sent.map(m=>(m as {state:string}).state),['open']);
 assert.equal((sent[0] as {issue:string}).issue,'snapshot_stale');
 const warning=sent[0] as ServiceAlert;
 assert.match(accountMail(new URL('https://cloud.example.test'),'service_alert',warning).text,/last eight days/);
 assert.match(accountMail(new URL('https://cloud.example.test'),'service_alert',{...warning,locale:'es'}).text,/últimos ocho días/);
 const next=await snapshot('verified',72*3600);await checkSnapshot(next);
 await due();await monitor.runOnce();await deliver();
 assert.deepEqual(sent.map(m=>(m as {state:string}).state),['open','recovered']);
});

test('missing-snapshot grace and failed-verification grace use independent durable clocks',async()=>{
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");
 await monitor.schedule();await contact(0);await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=clock_timestamp()-interval '47 hours 59 minutes 59 seconds'");await due();await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=clock_timestamp()-interval '48 hours 1 second'");await due();await monitor.runOnce();assert.deepEqual(await kinds(),['snapshot_stale']);
 const good=await snapshot('verified',5);await checkSnapshot(good);await due();await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 const bad=await snapshot('failed');await checkSnapshot(bad,true);await due();await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE venue_monitors SET failure_since=clock_timestamp()-interval '299 seconds'");await due();await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE venue_monitors SET failure_since=clock_timestamp()-interval '301 seconds'");await due();await monitor.runOnce();assert.deepEqual(await kinds(),['verification_failed']);
 await db.pool.query("UPDATE backup_points SET verification='verified' WHERE id=$1",[bad]);await checkSnapshot(bad);await due();await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE backup_points SET deleting=true WHERE id=$1",[bad]);await db.pool.query("UPDATE backup_points SET captured_at=clock_timestamp()-interval '48 hours 1 second' WHERE id=$1",[good]);await checkSnapshot(good);await due();await monitor.runOnce();assert.deepEqual(await kinds(),['snapshot_stale']);
});
test('revocation suppresses an open incident without a recovery notice',async()=>{
 await monitor.schedule();await contact(901);await monitor.runOnce();await deliver();
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');await due();await monitor.runOnce();await deliver();
 assert.deepEqual(await kinds(),[]);assert.equal(sent.length,1);assert.equal((await alerts()).length,1);
 assert.equal((await db.pool.query('SELECT status FROM venue_incidents')).rows[0].status,'suppressed');
});
test('unconfigured and production installations are not scheduled; stale checks become unknown',async()=>{
 await db.pool.query("UPDATE installation_services SET state='unconfigured'");assert.equal(await monitor.schedule(),0);
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='remote_access'");await db.pool.query("UPDATE venues SET environment='production'");assert.equal(await monitor.schedule(),0);
 await db.pool.query("UPDATE venues SET environment='test'");assert.equal(await monitor.schedule(),1);assert.equal((await monitor.status()).unknown,1);
 await monitor.runOnce();assert.equal((await monitor.status()).unknown,0);
 await db.pool.query("UPDATE venue_monitors SET checked_at=clock_timestamp()-interval '5 minutes 1 second'");assert.equal((await monitor.status()).unknown,1);
});

test('a configured demo menu does not schedule venue service alerts',async()=>{
 await db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[venue.venueId,owner.accountId]);
 assert.equal(await monitor.schedule(),0);
 await db.pool.query('INSERT INTO venue_monitors(venue_id) VALUES($1)',[venue.venueId]);
 await contact(901);
 assert.equal(await monitor.runOnce(),true);
 assert.equal((await alerts()).length,0);
});

async function remoteServiceAfterCheck() {
 await due();
 assert.equal(await monitor.runOnce(), true);
 return (await db.pool.query(`SELECT s.state,s.configuration,i.configuration_revision AS revision
  FROM installation_services s JOIN installations i ON i.id=s.installation_id
  WHERE i.id=$1 AND s.service='remote_access'`, [venue.installationId])).rows[0];
}

async function healthyRemoteRoute() {
 await remoteRoute();
 await remoteObservation('public', 'healthy');
 await remoteObservation('staff', 'healthy');
 assert.equal(await monitor.schedule(), 1);
}

test('fresh remote probes set readiness and restore it after a failed probe', async () => {
 const configuration = {publicHostname: 'public.monitor.example.test', staffHostname: 'staff.monitor.example.test'};
 await db.pool.query("UPDATE installation_services SET state='provisioning',configuration=$1 WHERE service='remote_access'", [configuration]);
 await healthyRemoteRoute();
 assert.deepEqual(await remoteServiceAfterCheck(), {state: 'ready', configuration, revision: 0});
 await remoteObservation('public', 'failed');
 assert.deepEqual(await remoteServiceAfterCheck(), {state: 'provisioning', configuration, revision: 0});
 await remoteObservation('public', 'healthy');
 assert.deepEqual(await remoteServiceAfterCheck(), {state: 'ready', configuration, revision: 0});
});

for (const [reason, loseEvidence] of [
 ['staff probe fails', () => remoteObservation('staff', 'failed')],
 ['public observation goes stale', () => remoteObservation('public', 'healthy', 301)],
 ['staff certificate expires', () => remoteObservation('staff', 'healthy', 0, -1)],
 ['staff certificate is not valid yet', () => db.pool.query("UPDATE remote_probe_observations SET certificate_not_before=clock_timestamp()+interval '30 seconds' WHERE service='staff'")],
 ['public observation goes missing', () => db.pool.query("DELETE FROM remote_probe_observations WHERE service='public'")],
 ['the custom staff record moves', async () => {
  await db.pool.query("UPDATE remote_hostnames SET hostname='staff.cafe.example.test',record_moved_at=clock_timestamp() WHERE kind='staff'");
  await db.pool.query("UPDATE remote_probe_observations SET hostname='staff.cafe.example.test' WHERE service='staff'");
 }],
] as const) {
 test(`remote access leaves ready when ${reason}`, async () => {
  await healthyRemoteRoute();
  await loseEvidence();
  assert.equal((await remoteServiceAfterCheck()).state, 'provisioning');
 });
}

test('remote access recovery can run while mail delivery reads the incident', async () => {
 await healthyRemoteRoute();
 await remoteObservation('public', 'failed');
 assert.equal((await remoteServiceAfterCheck()).state, 'provisioning');
 const {id} = (await db.pool.query("SELECT id FROM venue_incidents WHERE venue_id=$1 AND kind='public_route_failed'", [venue.venueId])).rows[0];
 await remoteObservation('public', 'healthy');
 await due();
 const reader = await db.secondPool.connect();
 let check: Promise<boolean> | undefined;
 try {
  await reader.query('BEGIN');
  const {pid} = (await reader.query('SELECT pg_backend_pid() AS pid')).rows[0];
  await reader.query('SELECT id FROM installations WHERE id=$1 FOR SHARE', [venue.installationId]);
  await reader.query('SELECT service FROM installation_services WHERE installation_id=$1 ORDER BY service FOR SHARE', [venue.installationId]);
  check = monitor.runOnce();
  void check.catch(() => {});
  let blocked = false;
  for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
   blocked = Boolean((await db.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))', [pid])).rowCount);
   if (!blocked) await delay(10);
  }
  assert.ok(blocked, 'the monitor reached the service row held by the alert reader');
  await reader.query('SELECT id FROM venue_incidents WHERE id=$1 FOR SHARE', [id]);
 } finally {
  try { await reader.query('ROLLBACK'); } finally { reader.release(); }
  if (check) assert.equal(await check, true);
 }
});

test('a healthy observation from an old configuration cannot promote remote access', async () => {
 await healthyRemoteRoute();
 await db.pool.query("UPDATE installation_services SET state='provisioning' WHERE service='remote_access'");
 await db.pool.query('UPDATE installations SET configuration_revision=1 WHERE id=$1', [venue.installationId]);
 await db.pool.query("UPDATE remote_probe_observations SET configuration_revision=1 WHERE service='staff'");
 assert.equal((await remoteServiceAfterCheck()).state, 'provisioning');
});

test('healthy probes leave unconfigured and failed remote access alone', async () => {
 await healthyRemoteRoute();
 for (const state of ['unconfigured', 'failed']) {
  await db.pool.query("UPDATE installation_services SET state=$1 WHERE service='remote_access'", [state]);
  assert.equal((await remoteServiceAfterCheck()).state, state);
 }
});

test('stale route evidence reports stale probes without certificate warnings',async()=>{
 await remoteRoute();await remoteObservation('public','healthy',301,5);await remoteObservation('staff','healthy',301,60);await monitor.schedule();await contact(0);await monitor.runOnce();
 assert.deepEqual(await kinds(),['public_probe_stale','staff_probe_stale']);
 const notices=await alerts();assert.deepEqual(notices.map(row=>(db.outbox.open(row) as {issue:string}).issue).sort(),['public_probe_stale','staff_probe_stale']);
});

test('remote evidence records unknown, failure, recovery and revocation independently of contact',async()=>{
 await remoteRoute();await monitor.schedule();await contact(0);await monitor.runOnce();
 assert.deepEqual(await kinds(),['public_probe_stale','staff_probe_stale']);let notices=await alerts();assert.deepEqual(notices.map(row=>(db.outbox.open(row) as {issue:string}).issue).sort(),['public_probe_stale','staff_probe_stale']);

 await remoteObservation('public','failed');await remoteObservation('staff','healthy');await due();await monitor.runOnce();
 assert.deepEqual(await kinds(),['public_route_failed']);notices=await alerts();assert.equal(notices.length,3);assert.equal((db.outbox.open(notices[2]) as {issue:string}).issue,'public_route_failed');
 assert.equal((await db.pool.query('SELECT last_contact_at>clock_timestamp()-interval \'5 seconds\' AS fresh FROM installations WHERE id=$1',[venue.installationId])).rows[0].fresh,true);

 await remoteObservation('public','healthy');await due();const restarted=new MonitorWorker(db.pool,db.outbox);await restarted.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE remote_probe_observations SET checked_at=clock_timestamp()-interval '301 seconds'");await due();await restarted.runOnce();assert.deepEqual(await kinds(),['public_probe_stale','staff_probe_stale']);

 await remoteObservation('public','healthy',0,-1);await remoteObservation('staff','healthy',0,29);await due();
 const concurrent=new MonitorWorker(db.secondPool,db.outbox,{probeStaleSeconds:300});
 await db.pool.query(`CREATE TABLE remote_incident_gate(id integer PRIMARY KEY);INSERT INTO remote_incident_gate VALUES(1);
  CREATE FUNCTION pause_remote_incident() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM id FROM remote_incident_gate WHERE id=1 FOR UPDATE;RETURN NEW;END $$;
  CREATE TRIGGER pause_remote_incident BEFORE INSERT ON venue_incidents FOR EACH ROW EXECUTE FUNCTION pause_remote_incident()`);
 const gate=await db.secondPool.connect();let released=false,first:Promise<boolean>|undefined;
 try{
  await gate.query('BEGIN');await gate.query('SELECT id FROM remote_incident_gate WHERE id=1 FOR UPDATE');first=restarted.runOnce();let blocked=false;
  for(let n=0;n<100;n++){const waiting=await db.pool.query("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'INSERT INTO venue_incidents%'");if(Number(waiting.rows[0].count)){blocked=true;break;}await delay(10);}
  assert.equal(blocked,true);assert.equal(await concurrent.runOnce(),false);await gate.query('COMMIT');released=true;assert.equal(await first,true);
 }finally{
  if(!released)await gate.query('ROLLBACK');gate.release();await first?.catch(()=>{});
  await db.pool.query('DROP TRIGGER IF EXISTS pause_remote_incident ON venue_incidents;DROP FUNCTION IF EXISTS pause_remote_incident();DROP TABLE IF EXISTS remote_incident_gate');
 }
 assert.deepEqual(await kinds(),[]);
 const revisions=await db.pool.query("SELECT kind,revision FROM venue_incidents WHERE kind LIKE '%probe_stale' ORDER BY kind");assert.deepEqual(revisions.rows.map(row=>[row.kind,row.revision]),[['public_probe_stale',4],['staff_probe_stale',4]]);
 assert.throws(()=>new MonitorWorker(db.pool,db.outbox,{probeStaleSeconds:0}),/invalid_monitor_config/);

 await remoteObservation('public','failed');await due();await restarted.runOnce();assert.deepEqual(await kinds(),['public_route_failed']);
 await remoteObservation('public','healthy',0,-1);await db.pool.query("UPDATE installation_services SET state='unconfigured' WHERE installation_id=$1 AND service='remote_access'",[venue.installationId]);await due();await restarted.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='remote_access'",[venue.installationId]);await due();await restarted.runOnce();assert.deepEqual(await kinds(),[]);
 const hostnames=(await db.pool.query('DELETE FROM remote_hostnames WHERE venue_id=$1 RETURNING *',[venue.venueId])).rows,placement=(await db.pool.query('DELETE FROM remote_placements WHERE installation_id=$1 RETURNING *',[venue.installationId])).rows[0];await due();await restarted.runOnce();assert.deepEqual(await kinds(),[]);
 await db.pool.query('INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[placement.venue_id,placement.installation_id,placement.cell_id,placement.address,placement.peer_public_key,placement.port,placement.created_at]);
 for(const hostname of hostnames)await db.pool.query('INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES($1,$2,$3,$4)',[hostname.hostname,hostname.venue_id,hostname.kind,hostname.assigned_hostname]);
 await due();await restarted.runOnce();assert.deepEqual(await kinds(),[]);

 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[venue.installationId]);await due();await restarted.runOnce();
 assert.deepEqual(await kinds(),[]);assert.equal((await db.pool.query("SELECT count(*) FROM venue_incidents WHERE kind LIKE 'public_%' OR kind LIKE 'staff_%'")).rows[0].count,'3');
 assert.equal((await db.pool.query("SELECT count(*) FROM venue_incidents WHERE (kind LIKE 'public_%' OR kind LIKE 'staff_%') AND status<>'suppressed'")).rows[0].count,'0');
});

test('remote alerts deduplicate transitions and recheck opt-in, route and revocation before delivery',async()=>{
 await remoteRoute();await remoteObservation('public','failed');await remoteObservation('staff','healthy');await monitor.schedule();await contact(0);await monitor.runOnce();
 let rows=await alerts();assert.equal(rows.length,1);let opened=db.outbox.open(rows[0]);assert('issue' in opened);assert.equal(opened.issue,'public_route_failed');assert.equal(opened.state,'open');assert.equal(typeof opened.checkedAt,'string');
 await due();await monitor.runOnce();assert.equal((await alerts()).length,1);await deliver();assert.equal(sent.length,1);
 await remoteObservation('public','healthy');await due();await monitor.runOnce();await deliver();assert.equal(sent.length,2);assert.equal((sent[1] as {state:string}).state,'recovered');

 await remoteObservation('public','failed');await due();await monitor.runOnce();await db.pool.query('UPDATE account_alert_preferences SET enabled=false');await deliver();
 rows=await alerts();assert.equal(rows.length,3);assert.equal(rows[2].status,'cancelled');assert.equal(sent.length,2);
 await db.pool.query('UPDATE account_alert_preferences SET enabled=true');await remoteObservation('public','healthy');await due();await monitor.runOnce();assert.equal((await alerts()).length,3);

 await remoteObservation('public','failed');await due();await monitor.runOnce();const hostnames=(await db.pool.query('DELETE FROM remote_hostnames WHERE venue_id=$1 RETURNING *',[venue.venueId])).rows,placement=(await db.pool.query('DELETE FROM remote_placements WHERE installation_id=$1 RETURNING *',[venue.installationId])).rows[0];await deliver();
 rows=await alerts();assert.equal(rows.length,4);assert.equal(rows[3].status,'cancelled');assert.equal(sent.length,2);
 await db.pool.query('INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[placement.venue_id,placement.installation_id,placement.cell_id,placement.address,placement.peer_public_key,placement.port,placement.created_at]);
 for(const hostname of hostnames)await db.pool.query('INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES($1,$2,$3,$4)',[hostname.hostname,hostname.venue_id,hostname.kind,hostname.assigned_hostname]);
 await remoteObservation('public','healthy');await due();await monitor.runOnce();await remoteObservation('public','failed');await due();await monitor.runOnce();await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[venue.installationId]);await deliver();
 rows=await alerts();assert.equal(rows.length,5);assert.equal(rows[4].status,'cancelled');assert.equal(sent.length,2);
});

for(const change of ['owner','preference','hostname','placement','superseded','revoked'] as const)test(`queued remote alert cancels after an earlier ${change} change`,async()=>{
 await remoteRoute();await remoteObservation('public','failed');await remoteObservation('staff','healthy');await monitor.schedule();await contact(0);await monitor.runOnce();
 if(change==='owner')await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[owner.accountId]);
 if(change==='preference')await db.pool.query('UPDATE account_alert_preferences SET enabled=false WHERE account_id=$1',[owner.accountId]);
 if(change==='hostname')await db.pool.query("DELETE FROM remote_hostnames WHERE venue_id=$1 AND kind='public'",[venue.venueId]);
 if(change==='placement'){await db.pool.query('DELETE FROM remote_hostnames WHERE venue_id=$1',[venue.venueId]);await db.pool.query('DELETE FROM remote_placements WHERE installation_id=$1',[venue.installationId]);}
 if(change==='revoked')await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[venue.installationId]);
 if(change==='superseded')await replaceBox();
 await deliver();assert.equal(sent.length,0);const rows=await alerts();assert.equal(rows.length,1);assert.equal(rows[0].status,'cancelled');
});

test('monitor CLI observes durable incidents and reports status without sending mail',async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 const run=async(mode:string)=>JSON.parse((await promisify(execFile)(process.execPath,['packages/registration/src/monitor-cli.ts',mode],{cwd:new URL('../../../',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:url.href,...(mode==='--once'?{CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test'}:{})}})).stdout);
 assert.equal((await run('--status')).venues,0);await contact(901);await run('--once');
 assert.equal((await run('--status')).incidents,1);assert.equal((await alerts()).length,1);assert.equal((await alerts())[0].status,'pending');
 assert.equal((await run('--once')).incidents,1);assert.equal((await alerts()).length,1);
 await assert.rejects(promisify(execFile)(process.execPath,['packages/registration/src/monitor-cli.ts','--once'],{cwd:new URL('../../../',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:url.href,CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test',CLOUD_REMOTE_PROBE_STALE_SECONDS:'0'}}),error=>typeof error==='object'&&error!==null&&'stderr' in error&&String(error.stderr).includes('remote monitoring threshold configuration'));
 await assert.rejects(promisify(execFile)(process.execPath,['packages/registration/src/monitor-cli.ts','--once'],{cwd:new URL('../../../',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:url.href,CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test',CLOUD_SILENT_BOX_ALERTS:'1'}}),error=>typeof error==='object'&&error!==null&&'stderr' in error&&String(error.stderr).includes('CLOUD_PORTAL_ORIGIN'));
});
test('incident creation rolls back if mail enqueue fails, then resumes exactly once',async()=>{
 await monitor.schedule();await contact(901);
 await db.pool.query("ALTER TABLE email_outbox ADD CONSTRAINT fixture_reject_alert CHECK(kind<>'service_alert')");
 try{await assert.rejects(monitor.runOnce(),/check constraint/);assert.equal((await db.pool.query('SELECT count(*) FROM venue_incidents')).rows[0].count,'0');assert.equal((await db.pool.query('SELECT checked_at FROM venue_monitors')).rows[0].checked_at,null);}
 finally{await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT fixture_reject_alert');}
 assert.equal((await db.pool.query('SELECT next_check_at>clock_timestamp() AS delayed FROM venue_monitors')).rows[0].delayed,true);
 await due();const other=new MonitorWorker(db.secondPool,db.outbox);await Promise.all([monitor.runOnce(),other.runOnce()]);assert.equal((await alerts()).length,1);
});
test('opting in during an incident waits for future transitions and delivery retries do not queue duplicates',async()=>{
 await db.pool.query('UPDATE account_alert_preferences SET enabled=false');await monitor.schedule();await contact(901);await monitor.runOnce();assert.equal((await alerts()).length,0);
 await db.pool.query('UPDATE account_alert_preferences SET enabled=true');await due();await monitor.runOnce();assert.equal((await alerts()).length,0);
 await contact(0);await monitor.runOnce();assert.equal((await alerts()).length,0);
 await contact(901);await monitor.runOnce();
 const worker=new EmailWorker(db.pool,db.outbox,{async sendVerification(){},async sendPasswordReset(){},async sendPasswordChanged(){},async sendServiceAlert(){throw Error('private-provider-detail');}});
 for(let n=0;n<10&&await worker.runOnce();n++);
 const row=(await alerts())[0];assert.equal(row.status,'pending');assert.equal(row.failures,1);assert.equal(row.last_error,'delivery_failed');assert(!JSON.stringify(row).includes('private-provider-detail'));
 await due();await monitor.runOnce();assert.equal((await alerts()).length,1);
});
test('an ownership change before handoff authority locks prevents transport dispatch',async()=>{
 await monitor.schedule();await contact(901);await monitor.runOnce();
 const worker=new EmailWorker(db.pool,db.outbox,{async sendVerification(){},async sendPasswordReset(){},async sendPasswordChanged(){},async sendServiceAlert(message:unknown){sent.push(message);}});
 await worker.runOnce();
 let entered!:()=>void,release!:()=>void;const started=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{release=r;});
 const original=db.pool.connect;
 db.pool.connect=(async()=>{
  const client=await Reflect.apply(original,db.pool,[]);let paused=false;
  return new Proxy(client,{get(connection,property){
   if(property==='query')return async(sql:string,args?:unknown[])=>{
    const result=await connection.query(sql,args);
    if(!paused&&sql.startsWith('SELECT p.locale FROM service_alert_deliveries')){paused=true;entered();await gate;}
    return result;
   };
   const value=Reflect.get(connection,property);return typeof value==='function'?value.bind(connection):value;
  }});
 }) as typeof db.pool.connect;
 const pending=worker.runOnce();
 try{await started;await db.secondPool.query('UPDATE organisation_memberships SET is_owner=false');}
 finally{release();await pending;db.pool.connect=original;}
 assert.equal(sent.length,0);assert.equal((await alerts())[0].status,'cancelled');
});
test('a first opt-out while delivery waits for the incident cancels the alert',async()=>{
 await db.pool.query('DELETE FROM account_alert_preferences');
 await monitor.schedule();await contact(901);await monitor.runOnce();
 let sending:Promise<void>|undefined;
 try{
  await transaction(db.secondPool,async gate=>{
   const {pid}=(await gate.query('SELECT pg_backend_pid() AS pid')).rows[0];
   await gate.query('SELECT id FROM venue_incidents FOR UPDATE');
   sending=deliver();
   await waitLock(db.pool,db.schema,'FROM venue_incidents WHERE id=',pid);
   await transaction(db.pool,async client=>{
    await client.query("SET LOCAL lock_timeout='1s'");
    await client.query('INSERT INTO account_alert_preferences(account_id,enabled) VALUES($1,false)',[owner.accountId]);
   });
  });
 }finally{await sending;}
 assert.equal(sent.length,0);assert.equal((await alerts())[0].status,'cancelled');
});
test('a new owner receives no recovery for an opening sent to a former owner',async()=>{
 await monitor.schedule();await contact(901);await monitor.runOnce();await deliver();assert.equal(sent.length,1);
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('new-owner@example.test');const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1')).rows[0]);assert('token' in mail);
 const next=await signup.complete(mail.token,{password:'A sufficiently long password',organisationName:'Luna',legalBusinessName:'Luna SL',countryCode:'ES'});
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[owner.accountId]);
 await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[next.accountId,owner.organisationId]);
 await db.pool.query("INSERT INTO account_alert_preferences(account_id,enabled,locale) VALUES($1,true,'es')",[next.accountId]);
 await contact(0);await monitor.runOnce();await deliver();assert.equal(sent.length,1);assert.equal((await alerts()).length,1);
});
test('changing email language preserves the queued alert and renders the current preference',async()=>{
 await monitor.schedule();await contact(901);await monitor.runOnce();await db.pool.query("UPDATE account_alert_preferences SET locale='es'");await deliver();
 assert.equal(sent.length,1);assert.equal((sent[0] as {locale:string}).locale,'es');assert.equal((await alerts())[0].status,'sent');
});
test('single-owner alert uses bounded statements and remains atomic across restart',async()=>{
 const emails=['monitor@example.test'];
 await db.pool.query(`CREATE TABLE fixture_alert_statement_counts(name text PRIMARY KEY,calls integer NOT NULL DEFAULT 0);
  INSERT INTO fixture_alert_statement_counts(name) VALUES('outbox'),('deliveries');
  CREATE FUNCTION fixture_count_alert_statement() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN UPDATE fixture_alert_statement_counts SET calls=calls+1 WHERE name=TG_ARGV[0];RETURN NULL;END$$;
  CREATE TRIGGER fixture_count_alert_outbox AFTER INSERT ON email_outbox FOR EACH STATEMENT EXECUTE FUNCTION fixture_count_alert_statement('outbox');
  CREATE TRIGGER fixture_count_alert_deliveries AFTER INSERT ON service_alert_deliveries FOR EACH STATEMENT EXECUTE FUNCTION fixture_count_alert_statement('deliveries')`);
 try{
  await monitor.schedule();await contact(901);await monitor.runOnce();
  let rows=await alerts();assert.equal(rows.length,emails.length);
  const statements=await db.pool.query('SELECT name,calls FROM fixture_alert_statement_counts ORDER BY name');
  assert.deepEqual(statements.rows.map(row=>[row.name,row.calls]),[['deliveries',1],['outbox',1]]);
  for(const row of rows)for(const email of [emails[0]!,emails.at(-1)!])assert(!row.payload.includes(Buffer.from(email)));
  const restarted=new MonitorWorker(db.secondPool,db.outbox);await due();await restarted.runOnce();assert.equal((await alerts()).length,emails.length);
  const worker=new EmailWorker(db.pool,db.outbox,{async sendVerification(){},async sendPasswordReset(){},async sendPasswordChanged(){},async sendServiceAlert(message:unknown){sent.push(message);}});
  while(await worker.runOnce()){}assert.equal(sent.length,emails.length);
  await db.pool.query('ALTER TABLE service_alert_deliveries ADD CONSTRAINT fixture_reject_recovery CHECK(revision<>2)');
  await contact(0);await assert.rejects(restarted.runOnce(),/check constraint/);
  rows=await alerts();assert.equal(rows.length,emails.length);
  const incident=(await db.pool.query("SELECT status,revision FROM venue_incidents WHERE kind='disconnected'")).rows[0];assert.deepEqual(incident,{status:'open',revision:1});
 }finally{
  await db.pool.query('ALTER TABLE service_alert_deliveries DROP CONSTRAINT IF EXISTS fixture_reject_recovery');
  await db.pool.query('DROP TRIGGER IF EXISTS fixture_count_alert_outbox ON email_outbox;DROP TRIGGER IF EXISTS fixture_count_alert_deliveries ON service_alert_deliveries;DROP FUNCTION IF EXISTS fixture_count_alert_statement();DROP TABLE IF EXISTS fixture_alert_statement_counts');
 }
});
test('four slow monitor claims have enough database connections to finish one batch',async()=>{
 for(let n=0;n<3;n++){
  const r=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
  await r.start(binding);await r.approveCloud(binding,owner.accountId);await r.approveLocal(binding,randomUUID());const added=await r.complete(binding);
  await db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='remote_access'",[added.installationId]);
 }
 await monitor.schedule();
 await db.pool.query(`CREATE FUNCTION fixture_slow_monitor_batch() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM pg_sleep(5.5);RETURN NEW;END$$;
  CREATE TRIGGER fixture_slow_monitor_batch BEFORE UPDATE ON venue_monitors FOR EACH ROW EXECUTE FUNCTION fixture_slow_monitor_batch()`);
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 const child=spawn(process.execPath,['packages/registration/src/monitor-cli.ts'],{cwd:new URL('../../../',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:url.href,CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test'},stdio:['ignore','ignore','pipe']});
 let errors='';child.stderr.on('data',value=>{errors+=String(value);});const exited=new Promise<number|null>(resolve=>child.once('exit',resolve));
 try{
  let checked=0;
  for(let n=0;n<140;n++){
   checked=Number((await db.pool.query('SELECT count(*) FROM venue_monitors WHERE checked_at IS NOT NULL')).rows[0].count);
   if(checked===4||errors.includes('retrying')||child.exitCode!==null)break;
   await delay(50);
  }
  assert.equal(errors.includes('retrying'),false,errors);
  assert.equal(checked,4);
  assert.equal(child.exitCode,null);
 }finally{
  child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(timer);}
  await db.pool.query('DROP TRIGGER IF EXISTS fixture_slow_monitor_batch ON venue_monitors;DROP FUNCTION IF EXISTS fixture_slow_monitor_batch()');
 }
});
test('continuous monitoring skips locked installations and survives a failed observation',async()=>{
 const r=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 await r.start(binding);await r.approveCloud(binding,owner.accountId);await r.approveLocal(binding,randomUUID());const other=await r.complete(binding);
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='remote_access'",[other.installationId]);
 await monitor.schedule();await contact(901);await db.pool.query("UPDATE venue_monitors SET next_check_at=clock_timestamp()-interval '1 day' WHERE venue_id=$1",[venue.venueId]);
 const lock=await db.secondPool.connect();await lock.query('BEGIN');await lock.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[venue.installationId]);
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 const child=spawn(process.execPath,['packages/registration/src/monitor-cli.ts'],{cwd:new URL('../../../',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:url.href,CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test'},stdio:['ignore','ignore','pipe']});
 let errors='';child.stderr.on('data',v=>{errors+=String(v);});const exited=new Promise<number|null>(resolve=>child.once('exit',resolve));
 const observed=async()=>{for(let n=0;n<100;n++){if((await db.pool.query('SELECT checked_at FROM venue_monitors WHERE venue_id=$1',[other.venueId])).rows[0].checked_at)return true;if(child.exitCode!==null)return false;await new Promise(r=>setTimeout(r,50));}return false;};
 let unlocked=false;
 try{
  assert(await observed(),'A locked installation must not block another venue');assert.equal(child.exitCode,null);
  await lock.query('COMMIT');unlocked=true;
  await db.pool.query("ALTER TABLE email_outbox ADD CONSTRAINT fixture_fail_alert CHECK(kind<>'service_alert')");
  await db.pool.query("UPDATE venue_monitors SET checked_at=NULL,next_check_at=clock_timestamp() WHERE venue_id=$1",[other.venueId]);
  await db.pool.query("UPDATE venue_monitors SET next_check_at=clock_timestamp()-interval '1 day' WHERE venue_id=$1",[venue.venueId]);
  for(let n=0;n<100&&!errors.includes('retrying');n++){if(child.exitCode!==null)break;await new Promise(r=>setTimeout(r,50));}
  assert(errors.includes('retrying'),'A failed observation must enter retry backoff');assert.equal(child.exitCode,null);
  await db.pool.query("UPDATE venue_monitors SET checked_at=NULL,next_check_at=clock_timestamp() WHERE venue_id=$1",[other.venueId]);assert(await observed());
  assert.equal((await db.pool.query('SELECT checked_at FROM venue_monitors WHERE venue_id=$1',[venue.venueId])).rows[0].checked_at,null);
  assert.equal((await db.pool.query('SELECT count(*) FROM venue_incidents')).rows[0].count,'0');
 }finally{
  if(!unlocked)await lock.query('ROLLBACK');lock.release();child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(timer);}
  await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS fixture_fail_alert');
 }
});

test('only_completed_invalid_alerts: legacy flags cannot recover freshness or open failed-copy incidents',async()=>{
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");
 await monitor.schedule();await contact(0);await monitor.runOnce();
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=clock_timestamp()-interval '49 hours'");
 const id=await snapshot('verified');await due();await monitor.runOnce();
 assert.deepEqual(await kinds(),['snapshot_stale']);
 await db.pool.query("UPDATE backup_points SET verification='failed' WHERE id=$1",[id]);
 await due();await monitor.runOnce();await db.pool.query("UPDATE venue_monitors SET failure_since=clock_timestamp()-interval '301 seconds'");
 await due();await monitor.runOnce();assert.deepEqual(await kinds(),['snapshot_stale']);
 await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[id]);
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');await admitPointFixture(db.pool,id,'invalid','archive_invalid');
 await due();await monitor.runOnce();await db.pool.query("UPDATE venue_monitors SET failure_since=clock_timestamp()-interval '301 seconds'");
 await due();await monitor.runOnce();assert.deepEqual(await kinds(),['snapshot_stale','verification_failed']);
});

for(const change of ['unavailable','policy','superseding-pending','deleted','new-invalid','grace-reset'] as const)test('unavailable_never_sends_failed_copy_mail after '+change,async()=>{
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");
 const id=await snapshot('pending');await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[id]);
 await admitPointFixture(db.pool,id,'invalid','archive_invalid');
 await monitor.schedule();await contact(0);await monitor.runOnce();
 await db.pool.query("UPDATE venue_monitors SET failure_since=clock_timestamp()-interval '301 seconds'");await due();await monitor.runOnce();
 assert.equal((await alerts()).length,1);
 if(change==='unavailable'){
  // An inconclusive recheck after a success must not retain a false failed-copy notice.
  await admitPointFixture(db.pool,id);await admitPointFixture(db.pool,id,'unavailable','deadline');
 }
 if(change==='policy'){await admitPointFixture(db.pool,id);await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');}
 if(change==='superseding-pending')await snapshot('pending');
 if(change==='new-invalid'){const newer=await snapshot('pending');await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[newer]);await admitPointFixture(db.pool,newer,'invalid','archive_invalid');}
 if(change==='grace-reset')await db.pool.query('UPDATE venue_monitors SET failure_since=clock_timestamp()');
 if(change==='deleted')await db.pool.query('UPDATE backup_points SET deleting=true WHERE id=$1',[id]);
 // Do not run the monitor: delivery must recheck the actual backup, not its old incident row.
 await deliver();assert.equal(sent.length,0);assert.equal((await alerts())[0].status,'cancelled');
});

test('unavailable_never_sends_failed_copy_mail: a queued recovery needs a current success',async()=>{
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");
 const id=await snapshot('pending');await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[id]);
 await admitPointFixture(db.pool,id,'invalid','archive_invalid');await monitor.schedule();await contact(0);await monitor.runOnce();
 await db.pool.query("UPDATE venue_monitors SET failure_since=clock_timestamp()-interval '301 seconds'");await due();await monitor.runOnce();await deliver();assert.equal(sent.length,1);
 await admitPointFixture(db.pool,id);await due();await monitor.runOnce();assert.equal((await alerts()).length,2);
 await admitPointFixture(db.pool,id,'unavailable','deadline');await deliver();assert.equal(sent.length,1);assert.equal((await alerts())[1].status,'cancelled');
});

test('current snapshot evidence is rechecked before a queued stale-snapshot notice is sent',async()=>{
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");
 await monitor.schedule();await contact(0);await monitor.runOnce();
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=clock_timestamp()-interval '49 hours'");await due();await monitor.runOnce();
 assert.equal((await alerts()).length,1);
 const id=await snapshot('pending');await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[id]);await admitPointFixture(db.pool,id);
 await deliver();assert.equal(sent.length,0);assert.equal((await alerts())[0].status,'cancelled');
});

test('only_completed_invalid_alerts: an inconclusive recheck preserves a completed invalid verdict',async()=>{
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");
 const id=await snapshot('pending');await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[id]);
 await admitPointFixture(db.pool,id,'invalid','archive_invalid');await admitPointFixture(db.pool,id,'unavailable','deadline');
 await monitor.schedule();await contact(0);await monitor.runOnce();
 await db.pool.query("UPDATE venue_monitors SET failure_since=clock_timestamp()-interval '301 seconds'");await due();await monitor.runOnce();
 await deliver();assert.equal(sent.length,1);assert.equal((sent[0] as {issue:string}).issue,'verification_failed');
 assert.equal((await db.pool.query('SELECT current_verification,last_reason FROM backup_point_qualification WHERE point_id=$1',[id])).rows[0].current_verification,'failed');
});

test('certificates inside the former warning window raise no owner incident or mail',async()=>{
 await remoteRoute();await remoteObservation('public','healthy',0,5);await remoteObservation('staff','healthy',0,1);
 await monitor.schedule();await contact(0);assert.equal(await monitor.runOnce(),true);
 assert.equal((await alerts()).length,0);
 assert.deepEqual((await db.pool.query("SELECT kind FROM venue_incidents WHERE kind LIKE '%certificate_expiring'")).rows,[]);
});

for (const locale of ['en', 'es'] as const) {
 test(`a moved custom record reaches the opted-in ${locale} owner once and then recovers`, async () => {
  await remoteRoute();
  await db.pool.query('UPDATE account_alert_preferences SET locale=$1', [locale]);
  await remoteObservation('staff', 'healthy');
  await remoteObservation('public', 'healthy');
  await db.pool.query(`UPDATE remote_hostnames SET hostname='staff.cafe.example.test',record_moved_at=clock_timestamp() WHERE kind='staff'`);
  await db.pool.query(`UPDATE remote_probe_observations SET hostname='staff.cafe.example.test',certificate_not_after='2026-12-01T12:00:00Z' WHERE service='staff'`);
  await monitor.schedule();
  await contact(0);
  await monitor.runOnce();
  assert.deepEqual(await kinds(), ['staff_record_moved']);

  await deliver();
  assert.equal(sent.length, 1);
  assert.partialDeepStrictEqual(sent[0], {
   email: 'monitor@example.test', locale, issue: 'staff_record_moved', state: 'open',
   hostname: 'staff.cafe.example.test', target: 'staff.monitor.example.test',
  });

  assert.equal(Object.hasOwn(sent[0] as object,'certificateNotAfter'),false);

  await db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1');
  await due();
  await monitor.runOnce();
  assert((await kinds()).includes('staff_record_moved'));
  const recordMail = async () => (await db.pool.query(`SELECT d.state FROM service_alert_deliveries d
    JOIN venue_incidents i ON i.id=d.incident_id WHERE i.kind='staff_record_moved' ORDER BY d.revision`)).rows;
  assert.deepEqual(await recordMail(), [{state: 'open'}]);

  await db.pool.query("UPDATE remote_hostnames SET record_moved_at=NULL WHERE kind='staff'");
  await due();
  await monitor.runOnce();
  await deliver();
  assert.equal((await kinds()).includes('staff_record_moved'), false);
  assert.deepEqual(await recordMail(), [{state: 'open'}, {state: 'recovered'}]);
 });
}

test('an assigned name does not open a record-moved incident', async () => {
 await remoteRoute();
 await db.pool.query("UPDATE remote_hostnames SET record_moved_at=clock_timestamp() WHERE kind='public'");
 await monitor.schedule();
 await contact(0);
 await monitor.runOnce();
 assert.equal((await kinds()).includes('public_record_moved'), false);
 assert.equal((await db.pool.query("SELECT 1 FROM venue_incidents WHERE kind='public_record_moved'")).rowCount, 0);
});


test('a queued opening is cancelled when the record is fixed before mail handoff',async()=>{
 await remoteRoute();
 await remoteObservation('staff','healthy');
 await remoteObservation('public','healthy');
 await db.pool.query("UPDATE remote_hostnames SET hostname='staff.cafe.example.test',record_moved_at=clock_timestamp() WHERE kind='staff'");
 await monitor.schedule();await contact(0);await monitor.runOnce();
 const queued=(await alerts()).find(row=>(db.outbox.open(row) as {issue:string}).issue==='staff_record_moved');
 assert.equal(queued.status,'pending');
 await db.pool.query("UPDATE remote_hostnames SET record_moved_at=NULL WHERE kind='staff'");
 await deliver();
 assert.equal(sent.some(message=>(message as {issue:string}).issue==='staff_record_moved'),false);
 assert.equal((await db.pool.query('SELECT status FROM email_outbox WHERE id=$1',[queued.id])).rows[0].status,'cancelled');
});

const order=(id:string,gone=true)=>db.pool.query('UPDATE backup_points SET deleting=true,ordered_at=clock_timestamp(),deleted_at=CASE WHEN $2 THEN clock_timestamp() END WHERE id=$1',[id,gone]);
const HOUR=3600;
async function checked(hours:number,invalid=false){const id=await snapshot('pending',hours*HOUR);await checkSnapshot(id,invalid);return id;}
async function watchCopies(){await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");await monitor.schedule();await contact(0);}
/** Two looks with the five minutes between them that a failed check waits. */
async function look(){await due();await monitor.runOnce();await db.pool.query("UPDATE venue_monitors SET failure_since=failure_since-interval '301 seconds'");await due();await monitor.runOnce();}

for(const gone of [false,true])test(`an owner who deletes the newest good copy gets no backup alert, ${gone?'when it is gone':'while it is being deleted'}`,async()=>{
 await watchCopies();await checked(5*24);const newest=await checked(1);await look();assert.deepEqual(await kinds(),[]);
 await order(newest,gone);await look();assert.deepEqual(await kinds(),[],'the older copy is five days old');
 await checked(30,true);await look();assert.deepEqual(await kinds(),[],'the older copy failed its check');
 await db.pool.query("UPDATE backup_points SET captured_at=clock_timestamp()-interval '49 hours' WHERE id=$1",[newest]);await look();
 assert.deepEqual(await kinds(),['snapshot_stale','verification_failed'],'nothing good arrived for two days');
 await deliver();assert.deepEqual(sent.map(mail=>(mail as {issue:string}).issue).sort(),['snapshot_stale','verification_failed']);
});
test('a deleted copy that never passed its check hides no old backup',async()=>{
 await watchCopies();await checked(5*24);const unchecked=await snapshot('pending');await look();assert.deepEqual(await kinds(),['snapshot_stale']);
 await order(unchecked);await look();assert.deepEqual(await kinds(),['snapshot_stale']);
});
test('deleting the newer of two failed copies neither closes the alert nor sends another',async()=>{
 await watchCopies();await checked(30,true);const newest=await checked(1,true);await look();await deliver();
 assert.equal(sent.filter(mail=>(mail as {issue:string}).issue==='verification_failed').length,1);
 const incident=async()=>(await db.pool.query("SELECT status,revision FROM venue_incidents WHERE kind='verification_failed'")).rows[0],open=await incident();assert.equal(open.status,'open');
 await order(newest);await due();await monitor.runOnce();assert.deepEqual(await incident(),open);
 await look();await deliver();assert.deepEqual(await incident(),open);assert.equal(sent.filter(mail=>(mail as {issue:string}).issue==='verification_failed').length,1);
});
for(const good of [false,true])test(`the last look before sending ${good?'drops both alerts once a good copy arrived, though its owner deleted it':'keeps both alerts when the copy left failed too'}`,async()=>{
 await watchCopies();await checked(30,true);const newest=await checked(1,true);
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=clock_timestamp()-interval '49 hours'");await look();assert.equal((await alerts()).length,2);
 await order(good?await checked(0.5):newest);await deliver();
 assert.deepEqual(sent.map(mail=>(mail as {issue:string}).issue).sort(),good?[]:['snapshot_stale','verification_failed']);
});
test('deleting the failed copy above a good one closes the alert, and an email still waiting is not sent',async()=>{
 await watchCopies();await checked(30);const failed=await checked(1,true);await look();assert.deepEqual(await kinds(),['verification_failed']);
 await order(failed);await deliver();assert.deepEqual(sent,[]);await due();await monitor.runOnce();assert.deepEqual(await kinds(),[]);
});
test('the all-clear still goes when the owner has deleted the good copy that brought it',async()=>{
 await watchCopies();await checked(30,true);await look();await deliver();assert.equal(sent.length,1);
 const good=await checked(1);await due();await monitor.runOnce();assert.deepEqual(await kinds(),[]);
 await order(good);await deliver();assert.equal(sent.length,2);
});
for(const why of ['the checker has changed since','its check left no evidence'])test(`an ordered copy marked verified hides no backup alert when ${why}`,async()=>{
 await watchCopies();const evidence=why!=='its check left no evidence',good=async(hours:number)=>evidence?checked(hours):snapshot('verified',hours*HOUR);
 const newest=await good(1);await look();if(evidence)await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=clock_timestamp()-interval '49 hours'");await look();assert.deepEqual(await kinds(),['snapshot_stale']);
 await order(newest);await look();assert.deepEqual(await kinds(),['snapshot_stale']);
 await deliver();assert.deepEqual(sent.map(mail=>(mail as {issue:string}).issue),['snapshot_stale']);
});
test('an ordered copy whose pass no longer counts hides no failed copy under it',async()=>{
 await watchCopies();await checked(30,true);const newest=await checked(1);await look();assert.deepEqual(await kinds(),[]);
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');await order(newest);await look();assert.deepEqual(await kinds(),['verification_failed']);
 await deliver();assert.deepEqual(sent.map(mail=>(mail as {issue:string}).issue),['verification_failed']);
});

const liveOptions=monitorConfigFromEnv({CLOUD_SILENT_BOX_ALERTS:'1',CLOUD_MONITOR_QUIET_SECONDS:'600',CLOUD_MONITOR_REMINDER_SECONDS:'1'});
async function liveBox(seconds:number){
 await db.pool.query("UPDATE venues SET environment='production',display_name='Blue'");
 await db.pool.query("UPDATE installation_services SET state='unconfigured'");
 await contact(seconds);
 monitor=new MonitorWorker(db.pool,db.outbox,liveOptions);
 await monitor.schedule(true);
 await db.pool.query("UPDATE cloud_listening SET listening_since=now()-interval '4 days'");
}
async function scan(){
 await due();
 assert.equal(await monitor.runOnce(),true);
}
async function sendBoxMail(enabled=true,weeklyBackupAlerts=false){
 const worker=new EmailWorker(db.pool,db.outbox,createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)}),{silentBoxAlerts:enabled,weeklyBackupAlerts});
 for(let n=0;n<10&&await worker.runOnce();n++);
}
test('live box settings reads for a day keep it connected without renewal',async()=>{
 await liveBox(30);
 await db.pool.query(`INSERT INTO installation_operations(installation_id,operation_id,digest,result,created_at)
  SELECT id,gen_random_uuid(),'settings','{}',last_contact_at-n*interval '1 minute' FROM installations CROSS JOIN generate_series(0,1440) n`);
 await scan();
 assert.equal((await alerts()).length,0);
 await db.pool.query('DELETE FROM installation_operations');
 await scan();
 assert.equal((await alerts()).length,0);
 await contact(3600);await scan();
 assert.equal((await alerts()).length,0);
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '16 minutes'");
 await contact(7201);await scan();
 assert.equal((await alerts()).length,1);
});
for(const [gap,wait] of [[8,10],[34,36],[240,74],[336,74]] as const)test('live box waits through a closure of '+gap+' hours',async()=>{
 await liveBox(wait*3600-30);
 await db.pool.query(`INSERT INTO installation_operations(installation_id,operation_id,digest,result,created_at)
  SELECT id,gen_random_uuid(),'settings','{}',last_contact_at-n*interval '1 hour' FROM installations
  CROSS JOIN (SELECT unnest(ARRAY[0,1,500]) UNION ALL SELECT generate_series($1::int,337)) AS calls(n)`,[gap+1]);
 await scan();assert.equal((await alerts()).length,0);
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '16 minutes'");
 await db.pool.query("UPDATE installations SET last_contact_at=last_contact_at-interval '60 seconds'");
 await scan();assert.equal((await alerts()).length,1);
});
for(const locale of ['en','es'])test('live box sends one '+locale+' email despite concurrent scans, restart and recovery',async()=>{
 const email=randomUUID()+'@example.test';
 await db.pool.query("UPDATE cloud_credentials SET email=$1",[email]);
 if(locale==='es')await db.pool.query('DELETE FROM account_alert_preferences');
 else await db.pool.query('UPDATE account_alert_preferences SET locale=$1',[locale]);
 await liveBox(7201);
 const other=new MonitorWorker(db.secondPool,db.outbox,liveOptions);
 await Promise.all([monitor.runOnce(),other.runOnce()]);
 assert.equal((await alerts()).length,1);
 const queued=db.outbox.open((await alerts())[0]);
 assert("lastContactAt" in queued&&queued.lastContactAt);
 assert.equal(queued.venueName,"Blue");
 assert.equal(queued.locale,locale);
 await sendBoxMail();
 assert.equal((await alerts())[0].status,'sent');
 const mail=await captured(process.env.MAILPIT_TEST_URL!,locale==='en'?'Lost contact with the box at Blue':'Sin contacto con el servidor de Blue',email);
 assert.match(mail.Text,locale==='en'?/^Waitron Cloud last heard from the box at Blue on .* at .* \(Central European Time\)\./:/^Waitron Cloud tuvo contacto por última vez con el servidor de Blue el .* a las .* \(hora de Europa central\)\./);
 assert(!mail.Text.includes(locale==='en'?'If only the internet is down, the restaurant can still sell.':'Si solo falla internet, el restaurante puede seguir vendiendo.'));
 assert(mail.Text.includes('/account/venues#lang='+locale));
 assert(!mail.Text.includes(venue.venueId));
 monitor=other;await scan();await contact(0);await scan();
 assert.equal((await alerts()).length,1);
});
test('live box needs consent at opening even when the owner opts in later',async()=>{
 await liveBox(7201);
 await db.pool.query('UPDATE account_alert_preferences SET enabled=false');
 await scan();
 await db.pool.query('UPDATE account_alert_preferences SET enabled=true');
 await scan();assert.equal((await alerts()).length,0);
});
test('live box switch defaults off and cancels outstanding mail',async()=>{
 const off=monitor;
 await db.pool.query("UPDATE venues SET environment='production'");
 await contact(7201);assert.equal(await off.schedule(),0);
 await liveBox(7201);await scan();
 await due();await off.runOnce();
 assert.equal((await alerts())[0].status,'cancelled');
 await scan();assert.equal((await alerts()).length,1);
});
test('live box new contact between scans ends the first silence and permits another',async()=>{
 await liveBox(18000);await scan();
 await db.pool.query("UPDATE venue_incidents SET opened_at=now()-interval '3 hours'");
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '16 minutes'");
 await contact(7201);await scan();
 assert.deepEqual((await alerts()).map(a=>a.status),['cancelled','pending']);
});
for(const change of ['contact','delivery disabled','opt out','transfer','address','revoked','replacement'])test('live box cancels queued warning after '+change,async()=>{
 await liveBox(7201);await scan();
 if(change==='contact')await contact(0);
 if(change==='opt out')await db.pool.query('UPDATE account_alert_preferences SET enabled=false');
 if(change==='transfer')await db.pool.query('UPDATE organisation_memberships SET is_owner=false');
 if(change==='address')await db.pool.query("UPDATE cloud_credentials SET email='new@example.test'");
 if(change==='revoked')await db.pool.query('UPDATE installations SET revoked_at=now()');
 if(change==='replacement')await replaceBox();
 await sendBoxMail(change!=='delivery disabled');
 assert.equal((await alerts())[0].status,'cancelled');
});

async function replaceBox(){
 const next=randomUUID();
 await transaction(db.pool,async client=>{
   await client.query('INSERT INTO installations(id,venue_id,public_key,revoked_at,superseded_by) VALUES($1,$2,$3,clock_timestamp(),$4)',[next,venue.venueId,`replacement-${next}`,venue.installationId]);
   await client.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$1 WHERE id=$2',[next,venue.installationId]);
   await client.query('UPDATE installations SET revoked_at=NULL,superseded_by=NULL WHERE id=$1',[next]);
 });
}
test('live box still closes the preparation snapshot warning on going live',async()=>{
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='retained_snapshots'");
 await monitor.schedule();await scan();
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=now()-interval '49 hours'");
 await scan();assert.deepEqual(await kinds(),['snapshot_stale']);
 await liveBox(30);await scan();assert.deepEqual(await kinds(),[]);
});
test('live box revoked before the scan opens no incident',async()=>{
 await liveBox(7201);
 await db.pool.query('UPDATE installations SET revoked_at=now()');
 await scan();
 assert.deepEqual(await kinds(),[]);
});
test('live boxes wait through a Cloud outage and its recovery',async()=>{
 for(let n=1;n<50;n++){
  const r=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
  await r.start(binding);await r.approveCloud(binding,owner.accountId);await r.approveLocal(binding,randomUUID());await r.complete(binding);
 }
 await db.pool.query("UPDATE venues SET environment='production'; UPDATE installations SET last_contact_at=now()-interval '3 hours'");
 monitor=new MonitorWorker(db.pool,db.outbox,liveOptions);
 assert.equal(await monitor.schedule(true),50);
 await db.pool.query("UPDATE cloud_listening SET listening_since=now()-interval '4 hours',checked_at=now()-interval '3 hours'");
 async function checkAll(){
  await due();
  for(let n=0;n<50;n++)assert.equal(await monitor.runOnce(),true);
  assert.equal((await alerts()).length,0);
 }
 await checkAll();
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '16 minutes'");
 await monitor.schedule(true);
 await checkAll();
 await db.pool.query("UPDATE cloud_listening SET listening_since=now()-interval '3 hours'; UPDATE installations SET last_contact_at=now()");
 await contact(7800);
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '14 minutes'");
 await monitor.schedule(true);
 for(let n=0;n<50;n++)assert.equal(await monitor.runOnce(),true);
 assert.equal((await alerts()).length,1);
});
test('a sole silent box gets a fresh wait after a missed Cloud check',async()=>{
 await liveBox(14400);
 await db.pool.query("UPDATE cloud_listening SET checked_at=now()-interval '11 minutes'");
 await monitor.schedule(true);
 await scan();assert.equal((await alerts()).length,0);
 await db.pool.query("UPDATE cloud_listening SET listening_since=now()-interval '2 hours'; UPDATE venue_monitors SET checked_at=now()-interval '16 minutes'");
 await monitor.schedule(true);
 await scan();assert.equal((await alerts()).length,1);
});
test('live box waits for the next quarter hour before reconsidering a closure',async()=>{
 await liveBox(7800);
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '1 minute'");
 await scan();assert.equal((await alerts()).length,0);
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '11 minutes'");
 await scan();assert.equal((await alerts()).length,1);
});
test('one failed public check does not restart a sole box wait',async()=>{
 await liveBox(7800);
 await monitor.schedule(false);
 await monitor.schedule(true);
 await scan();assert.equal((await alerts()).length,1);
});
test('a restaurant gets its full overnight wait after Cloud returns',async()=>{
 await liveBox(12*3600);
 await db.pool.query(`INSERT INTO installation_operations(installation_id,operation_id,digest,result,created_at)
  SELECT id,gen_random_uuid(),'settings','{}',last_contact_at-n*interval '1 hour' FROM installations CROSS JOIN unnest(ARRAY[0,8]) n`);
 await db.pool.query("UPDATE cloud_listening SET listening_since=now()-interval '9 hours'");
 await scan();assert.equal((await alerts()).length,0);
 await db.pool.query("UPDATE cloud_listening SET listening_since=now()-interval '10 hours'; UPDATE venue_monitors SET checked_at=now()-interval '16 minutes'");
 await scan();assert.equal((await alerts()).length,1);
});
test('monitor command records only successful public checks',async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 for(const code of [503,200]){
  const probe="globalThis.fetch=async url=>{console.log(url);return Response.json({status:'ready'},{status:"+code+"})}";
  const {stdout}=await promisify(execFile)(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(probe),'src/monitor-cli.ts','--once'],{
   cwd:new URL('../',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:url.href,CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test',
    CLOUD_SILENT_BOX_ALERTS:'1',CLOUD_PORTAL_ORIGIN:'https://cloud.example.test'}});
  assert.equal(stdout.split('\n')[0],'https://cloud.example.test/api/health/ready');
  assert.equal((await db.pool.query('SELECT * FROM cloud_listening')).rowCount,code===200?1:0);
 }
});

async function liveWeekly(hours:number){
 await liveBox(0);
 monitor=new MonitorWorker(db.pool,db.outbox,monitorConfigFromEnv({CLOUD_SILENT_BOX_ALERTS:'1',CLOUD_WEEKLY_BACKUP_ALERTS:'1'}));
 await db.pool.query(`UPDATE installation_services SET state='ready',configuration='{"schedule":"weekly"}'
  WHERE service='retained_snapshots' AND installation_id=$1`,[venue.installationId]);
 const id=await snapshot('pending',hours*3600);
 await checkSnapshot(id,false,true);
 return id;
}
async function renewal(hours:number){
 await db.pool.query(`INSERT INTO security_audit_events(occurred_at,organisation_id,venue_id,event_type,actor_kind,actor_id,subject_kind,subject_id,source_id)
  VALUES(clock_timestamp()-$4*interval '1 hour',$1,$2,'installation.credentials_renewed','installation',$3,'installation',$3,gen_random_uuid())`,
 [owner.organisationId,venue.venueId,venue.installationId,hours]);
}
test('live weekly warning waits through holidays and a day after late renewal, then survives silence until a pass',async()=>{
 const email=randomUUID()+'@example.test';
 await db.pool.query('UPDATE cloud_credentials SET email=$1',[email]);
 const id=await liveWeekly(191);
 await db.pool.query("UPDATE venue_monitors SET snapshot_since=now()-interval '12 days'");
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 await renewal(50);await scan();
 assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE backup_points SET captured_at=now()-interval '230 hours' WHERE id=$1",[id]);
 await renewal(23);await scan();
 assert.deepEqual(await kinds(),[]);
 await renewal(25);await contact(901);await scan();
 assert.deepEqual(await kinds(),[]);
 await contact(0);await scan();await scan();
 assert.deepEqual(await kinds(),['snapshot_stale']);
 assert.equal((await alerts()).length,1);
 await contact(901);await scan();await sendBoxMail(true,true);
 assert.equal((await alerts())[0].status,'sent');
 const warning=await captured(process.env.MAILPIT_TEST_URL!,'Waitron Cloud: a venue needs attention',email);
 assert.match(warning.Text,/Blue/);
 assert.match(warning.Text,/last eight days/);
 const fresh=await snapshot('pending');
 await scan();
 assert.deepEqual(await kinds(),['snapshot_stale']);
 assert.equal((await alerts()).length,1);
 assert.equal((await db.pool.query('SELECT reminder_seconds FROM venue_alert_episodes')).rows[0].reminder_seconds,0);
 await checkSnapshot(fresh,false,true);
 await scan();await scan();await sendBoxMail(true,true);
 assert.deepEqual(await kinds(),[]);
 assert.deepEqual((await alerts()).map(r=>r.status),['sent','sent']);
 const recovery=await captured(process.env.MAILPIT_TEST_URL!,'Waitron Cloud: venue check recovered',email);
 assert.match(recovery.Text,/Blue/);
});

for(const change of ['daily','fresh copy'])test('live weekly delivery cancelled after '+change,async()=>{
 await liveWeekly(230);await renewal(25);await scan();
 assert.equal((await alerts()).length,1);
 if(change==='daily')await db.pool.query("UPDATE installation_services SET configuration='{}' WHERE service='retained_snapshots'");
 else await checkSnapshot(await snapshot('pending'),false,true);
 await sendBoxMail(true,true);
 assert.equal((await alerts())[0].status,'cancelled');
});

test('live weekly replacement inherits the old copy age but gets its own warning',async()=>{
 const id=await liveWeekly(230);await renewal(25);await scan();
 assert.deepEqual(await kinds(),['snapshot_stale']);
 const next=await transaction(db.pool,c=>insertVenueInstallation(c,venue.venueId,randomUUID(),venue.installationId));
 assert.deepEqual(await kinds(),[]);
 assert.equal((await alerts())[0].status,'cancelled');
 venue.installationId=next.id;
 await db.pool.query(`UPDATE installation_services SET state='ready',configuration='{"schedule":"weekly"}'
  WHERE service='retained_snapshots' AND installation_id=$1`,[next.id]);
 await contact(0);await scan();
 assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE backup_points SET captured_at=now()-interval '191 hours' WHERE id=$1",[id]);
 await renewal(25);await scan();
 assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE backup_points SET captured_at=now()-interval '230 hours' WHERE id=$1",[id]);
 await scan();await sendBoxMail(true,true);
 assert.deepEqual((await alerts()).map(r=>r.status),['cancelled','sent']);
});

for(const reason of ['switch off','revoked','ordered pass'])test('live weekly incident stays closed for '+reason,async()=>{
 await liveWeekly(230);await renewal(25);
 if(reason==='switch off')monitor=new MonitorWorker(db.pool,db.outbox);
 if(reason==='revoked')await db.pool.query('UPDATE installations SET revoked_at=now()');
 if(reason==='ordered pass'){
  const recent=await snapshot('pending');
  await checkSnapshot(recent,false,true);
  await order(recent);
 }
 await scan();
 assert.deepEqual(await kinds(),[]);
});

test('live weekly recheck keeps an earlier pass through uncertainty but not an invalid result',async()=>{
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await liveWeekly(268);await renewal(50);
 const recent=await snapshot('pending',100*3600);
 await checkSnapshot(recent,false,true);
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 await admitPointFixture(db.pool,recent,'unavailable','deadline',true);
 await scan();
 assert.deepEqual(await kinds(),[]);
 assert.equal((await alerts()).length,0);
 await checkSnapshot(recent,true,true);
 await admitPointFixture(db.pool,recent,'unavailable','deadline',true);
 await scan();
 assert.deepEqual(await kinds(),['snapshot_stale']);
 assert.equal((await alerts()).length,1);
});

const oneHost=monitorConfigFromEnv({CLOUD_SKIP_TEST_ALERTS:'1',CLOUD_SILENT_BOX_ALERTS:'1'});
test('Only silent restaurants get alerts even when weekly copies are overdue',async()=>{
 await liveWeekly(230);await renewal(25);
 monitor=new MonitorWorker(db.pool,db.outbox,oneHost);
 await scan();
 assert.deepEqual(await kinds(),[]);
 await db.pool.query("UPDATE venue_monitors SET checked_at=now()-interval '16 minutes'");
 await contact(7201);await scan();await scan();
 assert.deepEqual(await kinds(),['disconnected']);
 assert.equal((await alerts()).length,1);
});
for(const silentBoxAlerts of [true,false])test('skip Preparation with silent warnings '+silentBoxAlerts,async()=>{
 await db.pool.query("UPDATE venues SET venue_kind='preparation'");
 const worker=new MonitorWorker(db.pool,db.outbox,{...oneHost,silentBoxAlerts});
 await contact(901);
 assert.equal(await worker.schedule(),0);
 await monitor.schedule();
 assert.equal(await worker.runOnce(),false);
 await scan();
 assert.equal((await alerts()).length,1);
 const sender=new EmailWorker(db.pool,db.outbox,createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)}),{...oneHost,silentBoxAlerts});
 while(await sender.runOnce()){}
 assert.equal((await alerts())[0].status,'cancelled');
});
test('Cancel queued alerts before the next scan when weekly warnings are off',async()=>{
 await liveWeekly(230);await renewal(25);await scan();
 assert.equal((await alerts()).length,1);
 await sendBoxMail();
 assert.equal((await alerts())[0].status,'cancelled');
});

for(const live of [true,false])test('one-host sender '+(live?'sends a silent box warning':'cancels a Preparation warning'),async()=>{
 await deliver();
 if(live)await liveBox(7201);
 else{
  await db.pool.query("UPDATE venues SET venue_kind='preparation'");
  await contact(901);await monitor.schedule();
 }
 await scan();
 assert.deepEqual((await alerts()).map(row=>row.status),['pending']);
 await promisify(execFile)(process.execPath,['src/email-worker-cli.ts','--once'],{
  cwd:new URL('../',import.meta.url),timeout:10000,env:{
   PATH:process.env.PATH,DATABASE_URL:process.env.TEST_DATABASE_URL,PGOPTIONS:'-c search_path='+db.schema,
   CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_EMAIL_ACTIVE_KEY_ID:'test',MAILPIT_SMTP_PORT:process.env.MAILPIT_TEST_SMTP_PORT,
   CLOUD_SKIP_TEST_ALERTS:'1',CLOUD_SILENT_BOX_ALERTS:'1',
  }});
 assert.deepEqual((await alerts()).map(row=>row.status),[live?'sent':'cancelled']);
});
