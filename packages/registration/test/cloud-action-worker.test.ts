import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {before,after,beforeEach,test} from 'node:test';
import {Pool} from 'pg';
import {createSession} from '@waitron-cloud/identity';
import {CloudActions,transaction} from '../src/index.ts';
import {migrate} from '../src/migrate.ts';
import {resetSchema} from './fixtures/reset-schema.ts';
import {openProofWindow} from './fixtures/action-proof.ts';
import {waitLock} from './fixtures/relay-stop-barrier.ts';
import {proposeCloudAction} from '../src/cloud-action-store.ts';
import {testOutbox} from './fixtures/delivery.ts';

if(!process.env.TEST_DATABASE_URL)throw Error('Run through scripts/test-postgres.mjs');
const schema=`action_worker_${randomUUID().replaceAll('-','')}`,operator=randomUUID();
const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema} -c statement_timeout=10000`,application_name:schema});
let actor:Awaited<ReturnType<typeof createSession>>,actions:CloudActions;
const proposal={occurrence:'demo-failure-1',cell:'demo-cell',target:'demo-worker',actionId:'cloud_restart',proposal:'Restart failed demo worker in place',evidence:'demo-worker stopped:1'};
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
beforeEach(async()=>{
 await resetSchema(pool);await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[operator]);
 await pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,'operator@example.test','synthetic',clock_timestamp())",[operator]);
 actor=await transaction(pool,c=>createSession(c,operator));await openProofWindow(pool,actor.token);actions=new CloudActions(pool,operator,testOutbox);
});
async function api(){const value=await import('../src/cloud-action-worker.ts').catch(()=>({CloudActionWorker:undefined,cloudActionDemoEnabled:undefined}));assert.equal(typeof value.CloudActionWorker,'function','automatic demo worker missing');return value as typeof import('../src/cloud-action-worker.ts');}
async function propose(overrides={}){return actions.propose(actor.token,actor.csrfToken,{...proposal,...overrides});}
function executor(){
 const effects=new Map<string,string>();let calls=0;
 return {effects,get calls(){return calls;},
  eligible:async(request:{target:string;evidence:string;id?:string})=>request.target==='demo-worker'&&request.evidence==='demo-worker stopped:1',
  restart:async(request:{effectId:string})=>{calls++;effects.set(request.effectId,'confirmed');},
  observe:async(effectId:string)=>effects.get(effectId)==='confirmed'?'confirmed' as const:'unknown' as const,
 };
}

test('demoModeOffByDefault: disabled and production modes cannot touch a target',async()=>{
 const {CloudActionWorker,cloudActionDemoEnabled}=await api();const effect=executor();await propose();
 assert.equal(cloudActionDemoEnabled({}),false);assert.equal(cloudActionDemoEnabled({CLOUD_ACTION_DEMO:'0'}),false);
 assert.throws(()=>cloudActionDemoEnabled({CLOUD_ACTION_DEMO:'yes'}),/demo/);
 assert.throws(()=>cloudActionDemoEnabled({CLOUD_ACTION_DEMO:'1',NODE_ENV:'production'}),/demo/);
 assert.equal(await new CloudActionWorker(pool,{executor:effect,operatorAccountId:operator}).runOnce(),false);
 assert.equal(effect.calls,0);assert.equal((await pool.query('SELECT dispatch_started_at FROM cloud_action_requests')).rows[0].dispatch_started_at,null);
});

test('automatic restart commits its identity before the effect and reports the observed result',async()=>{
 const {CloudActionWorker}=await api(),effect=executor(),request=await propose();
 const original=effect.restart;effect.restart=async value=>{
  assert.ok((await pool.query('SELECT dispatch_started_at FROM cloud_action_requests WHERE id=$1',[request.id])).rows[0].dispatch_started_at);
  assert.equal(value.effectId,request.effectId);await original(value);
 };
 const worker=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 assert.equal(await worker.runOnce(),true);assert.equal(await worker.runOnce(),false);assert.equal(effect.calls,1);
 assert.deepEqual((await pool.query('SELECT outcome FROM cloud_action_requests')).rows[0].outcome,{status:'confirmed'});
 const read=await actions.read(actor.token);assert.deepEqual(read.requests[0]?.outcome,{status:'confirmed'});
});

test('changedPolicyBlocksDispatch and real targets remain unavailable',async()=>{
 const {CloudActionWorker}=await api(),effect=executor();
 await propose({actionId:'machine_replace'});await propose({occurrence:'other',target:'real-machine'});
 // This is a request admitted under an older policy, not permission to change the catalogue.
 const {proposeCloudAction}=await import('../src/cloud-action-store.ts');
 await transaction(pool,c=>proposeCloudAction(c,{...proposal,occurrence:'older-policy'},'ask-first',operator,testOutbox));
 const worker=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 assert.equal(await worker.runOnce(),false);assert.equal(effect.calls,0);
 assert.equal((await pool.query('SELECT count(*) FROM cloud_action_requests WHERE dispatch_started_at IS NOT NULL')).rows[0].count,'0');
});

test('changed evidence and a superseded request cannot restart a workload',async()=>{
 const {CloudActionWorker}=await api(),effect=executor(),first=await propose();
 await propose({evidence:'workload recovered'});
 assert.equal((await actions.read(actor.token)).requests.find(r=>r.id===first.id)?.state,'superseded');
 assert.equal(await new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect}).runOnce(),false);assert.equal(effect.calls,0);
});

test('twoWorkersOneEffect: concurrent pollers never issue the same restart twice',async()=>{
 const {CloudActionWorker}=await api(),effect=executor();await propose();
 const options={demo:true,operatorAccountId:operator,executor:effect};
 await Promise.all([new CloudActionWorker(pool,options).runOnce(),new CloudActionWorker(pool,options).runOnce()]);
 assert.equal(effect.calls,1);assert.equal((await pool.query("SELECT count(*) FROM cloud_action_requests WHERE outcome->>'status'='confirmed'")).rows[0].count,'1');
});

test('oneDisruptionPerCell: an unresolved effect blocks another restart in its cell',async()=>{
 const {CloudActionWorker}=await api(),effect=executor();await propose();await propose({occurrence:'second'});
 effect.restart=async()=>{throw Error('lost synthetic reply');};
 const worker=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 await assert.rejects(worker.runOnce(),/lost synthetic reply/);assert.equal(await worker.runOnce(),false);
 assert.equal((await pool.query('SELECT count(*) FROM cloud_action_requests WHERE dispatch_started_at IS NOT NULL')).rows[0].count,'1');
 const row=(await pool.query('SELECT effect_id FROM cloud_action_requests WHERE dispatch_started_at IS NOT NULL')).rows[0];
 effect.effects.set(row.effect_id,'confirmed');assert.equal(await worker.runOnce(),true);
 assert.equal((await pool.query('SELECT outcome FROM cloud_action_requests WHERE effect_id=$1',[row.effect_id])).rows[0].outcome.status,'confirmed');
});

test('operator authority is checked again after the target inspection waits',async()=>{
 const {CloudActionWorker}=await api(),effect=executor();await propose();
 effect.eligible=async()=>{await pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[operator]);return true;};
 const worker=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 assert.equal(await worker.runOnce(),false);assert.equal(effect.calls,0);
 assert.equal((await pool.query('SELECT dispatch_started_at FROM cloud_action_requests')).rows[0].dispatch_started_at,null);
});

test('LAN demo restarts its owned child process and retains its independent outcome',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const directory=await mkdtemp(join(tmpdir(),'cloud-actions-demo-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const modulePath=new URL('../../../deploy/test-cloud/cloud-action-demo.mjs',import.meta.url).href;
 const demoModule=await import(modulePath).catch(()=>({openSyntheticWorkload:undefined}));
 assert.equal(typeof demoModule.openSyntheticWorkload,'function','LAN owned workload missing');
 const workload=await demoModule.openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});t.after(()=>workload.close());
 const before=await workload.health();assert.equal(before.healthy,true);
 const input=await workload.fail();assert.equal((await workload.health()).healthy,false);
 const request=await propose(input);
 const {CloudActionWorker}=await api();
 assert.equal(await new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:workload}).runOnce(),true);
 const after=await workload.health();assert.equal(after.healthy,true);assert.notEqual(after.pid,before.pid);
 assert.equal(await workload.observe(request.effectId),'confirmed');
 assert.equal(await workload.eligible({...request,target:'unowned-worker'}),false);
 await workload.close();const reopened=await demoModule.openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});
 try{assert.equal(await reopened.observe(request.effectId),'confirmed');}finally{await reopened.close();}
});

test('demo CLI refuses default mode and checks the complete schema before queuing a synthetic failure',async t=>{
 const {mkdtemp,rm,readFile}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawn}=await import('node:child_process');
 const directory=await mkdtemp(join(tmpdir(),'cloud-action-cli-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const cli=new URL('../src/cloud-action-cli.ts',import.meta.url).pathname;
 const invoke=(enabled:boolean,mode="--fail")=>new Promise<{code:number|null;stderr:string}>((resolve,reject)=>{
  const child=spawn(process.execPath,[cli,mode],{env:{PATH:process.env.PATH,DATABASE_URL:process.env.TEST_DATABASE_URL,PGOPTIONS:`-c search_path=${schema}`,CLOUD_ACTION_DEMO:enabled?'1':'0',CLOUD_ACTION_DEMO_DIR:directory},stdio:['ignore','pipe','pipe']});
  let stderr='';child.stderr.on('data',chunk=>{stderr+=chunk;});child.once('error',reject);child.once('close',code=>resolve({code,stderr}));
 });
 const disabled=await invoke(false);assert.equal(disabled.code,1);assert.match(disabled.stderr,/Synthetic action command refused/);
 await assert.rejects(readFile(join(directory,'fail')),/ENOENT/);
 const enabled=await invoke(true);assert.equal(enabled.code,0,enabled.stderr);assert.equal(await readFile(join(directory,'fail'),'utf8'),'fail');
 await rm(join(directory,'fail'));
 const drain=await invoke(true,'--drain');assert.equal(drain.code,0,drain.stderr);assert.equal(await readFile(join(directory,'drain'),'utf8'),'drain');
 await rm(join(directory,'drain'));await pool.query("INSERT INTO schema_migrations(name,digest) VALUES('future.sql','synthetic')");
 assert.equal((await invoke(true)).code,1);await assert.rejects(readFile(join(directory,'fail')),/ENOENT/);
});

test('account-side demo loop turns a requested failure into a saved automatic report',async t=>{
 const {mkdtemp,rm,writeFile}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{setTimeout:delay}=await import('node:timers/promises');
 const directory=await mkdtemp(join(tmpdir(),'cloud-action-loop-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const modulePath=new URL('../../../deploy/test-cloud/cloud-action-demo.mjs',import.meta.url).href;
 const {startCloudActionDemo}=await import(modulePath);
 const demo=await startCloudActionDemo({pool,outbox:testOutbox,operatorAccountId:operator,directory,environment:{CLOUD_ACTION_DEMO:'1'}});t.after(()=>demo.close());
 await writeFile(join(directory,'fail'),'fail');
 const deadline=Date.now()+8000;let rows:any[]=[];
 while(Date.now()<deadline){rows=(await pool.query('SELECT * FROM cloud_action_requests')).rows;if(rows[0]?.outcome)break;await delay(20);}
 assert.equal(rows.length,1);assert.equal(rows[0].action_id,'cloud_restart');assert.equal(rows[0].cell,'demo-cell');
 assert.deepEqual(rows[0].outcome,{status:'confirmed'});assert.ok(rows[0].dispatch_started_at);
 assert.equal((await pool.query("SELECT count(*) FROM email_outbox WHERE kind='operator_notice'")).rows[0].count,'1');
});

test('automatic requests cannot be approved or rejected before or after dispatch',async()=>{
 const {CloudActionWorker}=await api(),effect=executor(),request=await propose();
 const conflict=(error:unknown)=>error instanceof Error&&'code'in error&&error.code==='conflict';
 for(const decision of ['approved','rejected'] as const)await assert.rejects(actions.decide(actor.token,actor.csrfToken,{requestId:request.id,version:1,decision}),conflict);
 await new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect}).runOnce();
 await assert.rejects(actions.decide(actor.token,actor.csrfToken,{requestId:request.id,version:1,decision:'rejected'}),conflict);
 assert.equal(effect.calls,1);
});

test('an eligible demo failure is still repaired after fifty unmatched proposals',async()=>{
 const {CloudActionWorker}=await api(),effect=executor();
 for(let i=0;i<50;i++)await propose({occurrence:'unmatched-'+i,target:'unowned'});
 const request=await propose();await new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect}).runOnce();
 assert.equal(effect.calls,1);assert.deepEqual((await pool.query('SELECT outcome FROM cloud_action_requests WHERE id=$1',[request.id])).rows[0].outcome,{status:'confirmed'});
});

test('completed automatic reports use the bounded history instead of remaining pending work',async()=>{
 const {CloudActionWorker}=await api(),effect=executor(),worker=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 const original=await propose();await worker.runOnce();
 for(let i=0;i<50;i++){await propose({occurrence:'later-'+i});await worker.runOnce();}
 const pending=await propose({occurrence:'still-awaiting',actionId:'machine_drain'});
 const view=await actions.read(actor.token);assert.equal(view.requests.length,51);
 assert.equal(view.requests.some(r=>r.id===original.id),false);assert.equal(view.requests[0]?.id,pending.id);
 assert.equal(view.requests.filter(r=>r.outcome?.status==='confirmed').length,50);
});

test('a console proposal and a worker claim take account and request locks in the same order',async()=>{
 const {CloudActionWorker}=await api(),effect=executor();await propose();
 const blocker=await pool.connect();let pending:Promise<boolean>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR UPDATE',[operator]);
  const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  pending=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect}).runOnce();pending.catch(()=>{});
  await waitLock(admin,schema,'SELECT id FROM cloud_accounts',pid);
  const changed=await proposeCloudAction(blocker,{...proposal,evidence:'new observed failure'},'act-and-report',operator,testOutbox);
  await blocker.query('COMMIT');assert.equal(changed.version,2);
  assert.equal(await pending,false);assert.equal(effect.calls,0);
 }finally{await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});}
});

test('two different proposals in one cell cannot pass a worker waiting on its request lock',async()=>{
 const {CloudActionWorker}=await api(),a=await propose(),b=await propose({occurrence:'second'}),first=executor(),second=executor();
 first.eligible=async request=>request.id===a.id;second.eligible=async request=>request.id===b.id;
 const blocker=await pool.connect();let pending:Promise<boolean>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('SELECT id FROM cloud_action_requests WHERE id=$1 FOR UPDATE',[a.id]);
  const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  pending=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:first}).runOnce();pending.catch(()=>{});
  await waitLock(admin,schema,'SELECT * FROM cloud_action_requests WHERE id=',pid);
  assert.equal(await new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:second}).runOnce(),false);
  assert.equal(second.calls,0);await blocker.query('COMMIT');assert.equal(await pending,true);assert.equal(first.calls,1);
 }finally{await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});}
});

test('only the exact, current, unexpired ask-first approval can dispatch a synthetic drain',async()=>{
 const {CloudActionWorker}=await api(),effect=executor();
 const worker=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 const request=await propose({actionId:'machine_drain'});
 assert.equal(await worker.runOnce(),false);assert.equal(effect.calls,0);
 await actions.decide(actor.token,actor.csrfToken,{requestId:request.id,version:request.version,decision:'approved'});
 assert.equal(await worker.runOnce(),true);assert.equal(effect.calls,1);
 assert.deepEqual((await actions.read(actor.token)).requests[0]?.outcome,{status:'confirmed'});
});

test('crashAfterEffectNeverRepeats: an approved owned drain reconciles its saved result after restart',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const directory=await mkdtemp(join(tmpdir(),'cloud-action-recovery-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const {openSyntheticWorkload}=await import(new URL('../../../deploy/test-cloud/cloud-action-demo.mjs',import.meta.url).href);
 let workload=await openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});t.after(()=>workload.close());
 assert.equal(typeof workload.drain,'function','approved demo drain is missing');
 const input=await workload.drain(),request=await propose(input),{CloudActionWorker}=await api();
 const options={demo:true,operatorAccountId:operator,executor:workload};
 assert.equal(await new CloudActionWorker(pool,options).runOnce(),false);assert.equal((await workload.health()).healthy,true);
 await actions.decide(actor.token,actor.csrfToken,{requestId:request.id,version:request.version,decision:'approved'});
 const execute=workload.restart.bind(workload);workload.restart=async (value:import('../src/cloud-action-store.ts').CloudActionRequest)=>{await execute(value);throw Error('controller stopped after effect');};
 await assert.rejects(new CloudActionWorker(pool,options).runOnce(),/controller stopped after effect/);
 assert.equal((await workload.health()).healthy,false);assert.equal(await workload.observe(request.effectId),'confirmed');
 await assert.rejects(workload.drain(),/demo_target_changed/);assert.deepEqual(await workload.pending(),input);
 assert.equal((await pool.query('SELECT outcome FROM cloud_action_requests WHERE id=$1',[request.id])).rows[0].outcome,null);
 await workload.close();workload=await openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});
 const before=await workload.health();assert.equal(await new CloudActionWorker(pool,{...options,executor:workload}).runOnce(),true);
 assert.deepEqual(await workload.health(),before,'reconciliation must not drain the reopened child');
 assert.deepEqual((await actions.read(actor.token)).requests[0]?.outcome,{status:'confirmed'});
});

test('unknownIsNotRecovery: an interrupted approved dispatch stays unresolved and blocks its cell',async()=>{
 const {CloudActionWorker}=await api(),effect=executor(),request=await propose({actionId:'machine_drain'});
 await actions.decide(actor.token,actor.csrfToken,{requestId:request.id,version:1,decision:'approved'});
 let attempts=0;effect.restart=async()=>{attempts++;throw Error('no completion evidence');};
 await assert.rejects(new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect}).runOnce(),/no completion evidence/);
 await propose({occurrence:'later-failure'});
 const restarted=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 assert.equal(await restarted.runOnce(),false);assert.equal(attempts,1);
 const rows=(await pool.query('SELECT dispatch_started_at,outcome FROM cloud_action_requests ORDER BY created_at')).rows;
 assert.ok(rows[0].dispatch_started_at);assert.equal(rows[0].outcome,null);assert.equal(rows[1].dispatch_started_at,null);
});

test('expired or another operator approval and changed evidence cannot dispatch an owned action',async()=>{
 const {CloudActionWorker}=await api(),effect=executor(),worker=new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect});
 const expired=await propose({actionId:'machine_drain'});
 await pool.query(`WITH moment AS(SELECT clock_timestamp() AS now) UPDATE cloud_action_requests SET state='approved',decided_at=moment.now-interval '16 minutes',
  approval_expires_at=moment.now-interval '1 minute' FROM moment WHERE id=$1`,[expired.id]);
 await pool.query("INSERT INTO cloud_action_events(id,request_id,kind,actor_account_id) VALUES($1,$2,'approved',$3)",[randomUUID(),expired.id,operator]);
 assert.equal(await worker.runOnce(),false);assert.equal(effect.calls,0);
 const changed=await propose({occurrence:'changed-approval',actionId:'machine_drain'});
 await actions.decide(actor.token,actor.csrfToken,{requestId:changed.id,version:1,decision:'approved'});
 const other=randomUUID();await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[other]);
 assert.equal(await new CloudActionWorker(pool,{demo:true,operatorAccountId:other,executor:effect}).runOnce(),false);assert.equal(effect.calls,0);
 await propose({occurrence:'changed-approval',actionId:'machine_drain',evidence:'target has changed'});
 assert.equal(await worker.runOnce(),false);assert.equal(effect.calls,0);
 assert.equal((await pool.query('SELECT count(*) FROM cloud_action_requests WHERE dispatch_started_at IS NOT NULL')).rows[0].count,'0');
});

test('LAN drain trigger keeps the owned workload running until the operator approves',async t=>{
 const {mkdtemp,rm,writeFile}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{setTimeout:delay}=await import('node:timers/promises');
 const directory=await mkdtemp(join(tmpdir(),'cloud-action-approval-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const {startCloudActionDemo}=await import(new URL('../../../deploy/test-cloud/cloud-action-demo.mjs',import.meta.url).href);
 const demo=await startCloudActionDemo({pool,outbox:testOutbox,operatorAccountId:operator,directory,environment:{CLOUD_ACTION_DEMO:'1'}});t.after(()=>demo.close());
 await writeFile(join(directory,'drain'),'drain');
 const deadline=Date.now()+8000;let row:any;
 while(Date.now()<deadline){row=(await pool.query('SELECT * FROM cloud_action_requests')).rows[0];if(row)break;await delay(20);}
 assert.ok(row,'drain proposal was not collected');assert.equal(row.action_id,'machine_drain');assert.equal(row.state,'pending');assert.equal(row.dispatch_started_at,null);
 await actions.decide(actor.token,actor.csrfToken,{requestId:row.id,version:row.version,decision:'approved'});
 while(Date.now()<deadline){row=(await pool.query('SELECT * FROM cloud_action_requests WHERE id=$1',[row.id])).rows[0];if(row.outcome)break;await delay(20);}
 assert.deepEqual(row.outcome,{status:'confirmed'});
});

test('an approval superseded while target inspection waits cannot dispatch',async()=>{
 const {CloudActionWorker}=await api(),effect=executor(),request=await propose({actionId:'machine_drain'});
 await actions.decide(actor.token,actor.csrfToken,{requestId:request.id,version:1,decision:'approved'});
 effect.eligible=async()=>{await propose({actionId:'machine_drain',evidence:'new evidence'});return true;};
 assert.equal(await new CloudActionWorker(pool,{demo:true,operatorAccountId:operator,executor:effect}).runOnce(),false);
 assert.equal(effect.calls,0);
 assert.equal((await pool.query('SELECT state FROM cloud_action_requests WHERE id=$1',[request.id])).rows[0].state,'superseded');
});

test('a fresh owned child cannot inherit a pending drain when a process id is reused',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const cp=await import('node:child_process'),{syncBuiltinESMExports}=await import('node:module'),fork=cp.fork;
 // Separate container PID namespaces can give successive children the same numeric PID.
 t.mock.method(cp.default,'fork',(...args:Parameters<typeof fork>)=>{
  const child=fork(...args);Object.defineProperty(child,'pid',{value:7});return child;
 });syncBuiltinESMExports();
 t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});
 const directory=await mkdtemp(join(tmpdir(),'cloud-action-child-identity-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const {openSyntheticWorkload}=await import(new URL('../../../deploy/test-cloud/cloud-action-demo.mjs',import.meta.url).href);
 let workload=await openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});t.after(()=>workload.close());
 const input=await workload.drain(),before=await workload.health();assert.equal(before.pid,7);
 await workload.close();workload=await openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});
 assert.equal((await workload.health()).pid,7);
 assert.equal(await workload.eligible(input),false,'same numeric PID does not identify the same owned child');
 assert.equal((await workload.health()).healthy,true);
});

const releaseRevision = 'a'.repeat(40);
const baselineRevision = 'b'.repeat(40);
const nextReleaseRevision = 'e'.repeat(40);
const releaseImage = 'registry.example.test/account@sha256:' + 'c'.repeat(64);
const baselineImage = 'registry.example.test/account@sha256:' + 'd'.repeat(64);
type LocalCell = {
  sourceCommit: string;
  resourceVersion: string;
  effectId: string | null;
  appliedCommit: string;
  image: string;
  ready: boolean;
};

async function releaseFixture() {
  const {CloudActionWorker} = await api();
  const baseline: LocalCell = {sourceCommit: baselineRevision, appliedCommit: baselineRevision,
    effectId: null, resourceVersion: '7', image: baselineImage, ready: true};
  const cells = new Map([['first', {...baseline}], ['second', {...baseline}]]);
  const effects: string[] = [];
  const passing = {signIn: true, remoteAccess: true, backup: true};
  let checks: Partial<typeof passing> = passing;
  let newAppliedRevision: string | undefined;
  let loseReply = false;
  let refusePatch = false;
  let attempts = 0;
  let reads = 0;
  let clockReads = 0;
  let moment = new Date('2026-01-02T00:00:00Z');
  const executor = {
    imageFor: async (commit: string) => [releaseRevision, nextReleaseRevision].includes(commit) ? releaseImage : null,
    read: async (cell: string) => { reads++; return {...cells.get(cell)!}; },
    pin: async (cell: string, version: string, commit: string, effectId: string) => {
      assert.equal(cells.get(cell)?.resourceVersion, version);
      attempts++;
      if (refusePatch) return 'source_changed' as const;
      effects.push(effectId);
      cells.set(cell, {sourceCommit: commit, appliedCommit: commit, image: releaseImage,
        effectId, resourceVersion: '8', ready: true});
      if (loseReply) throw Error('lost patch reply');
    },
    probe: async (cell: string) => {
      if (newAppliedRevision) cells.get(cell)!.appliedCommit = newAppliedRevision;
      return checks;
    },
  };
  const options = {operatorAccountId: operator, release: {country: 'es', cells: ['first', 'second'], executor, outbox: testOutbox, healthClock: async () => { clockReads++; return moment; }}};
  const {probe: _probe, ...withoutProbe} = executor;
  return {cells, effects, get attempts() { return attempts; }, get reads() { return reads; }, get clockReads() { return clockReads; }, worker: new CloudActionWorker(pool, options),
    reopen: () => new CloudActionWorker(pool, options), setChecks: (sample: Partial<typeof passing>) => { checks = sample; },
    withoutHealth: () => new CloudActionWorker(pool, {...options, release: {...options.release, executor: withoutProbe}}),
    applyDuringSample: (revision: string) => { newAppliedRevision = revision; },
    loseReply: () => { loseReply = true; }, refusePatch: () => { refusePatch = true; },
    allowPatch: () => { refusePatch = false; }, at: (iso: string) => { moment = new Date(iso); }};
}

async function approveRelease(request: {id: string; version: number}) {
  await actions.decide(actor.token, actor.csrfToken, {requestId: request.id, version: request.version, decision: 'approved'});
}

test('local release applies the approved cell and reconciles a lost patch reply once', async () => {
  await pool.query("INSERT INTO account_alert_preferences(account_id,locale) VALUES($1,'es')", [operator]);
  const {worker, reopen, cells, effects, loseReply} = await releaseFixture();
  assert.equal(typeof worker.proposeRelease, 'function', 'local release proposal is available');
  const request = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(request);
  assert.equal(request.proposal, 'Aplicar la versión revisada de cuentas');
  assert.equal(request.target, releaseRevision);
  assert.equal(request.evidence, baselineRevision);
  assert.equal(await worker.runOnce(), false);
  assert.equal(cells.get('first')?.sourceCommit, baselineRevision);
  await approveRelease(request);
  loseReply();
  await assert.rejects(worker.runOnce(), /lost patch reply/);
  assert.equal(await worker.proposeRelease(releaseRevision, 'second'), undefined);
  assert.equal(await reopen().runOnce(), true);
  assert.equal(await worker.runOnce(), false);
  assert.deepEqual(effects, [request.effectId]);
  assert.equal(cells.get('first')?.image, releaseImage);
  assert.equal(cells.get('second')?.sourceCommit, baselineRevision);
  assert.deepEqual((await actions.read(actor.token)).requests.find(row => row.id === request.id)?.outcome, {status: 'confirmed'});
});

test('a refused release is shown to the operator as held with its reason', async () => {
  const fixture = await releaseFixture();
  const {worker, reopen, cells, refusePatch} = fixture;
  const request = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(request);
  await approveRelease(request);
  refusePatch();
  assert.equal(await worker.runOnce(), false);
  const saved = (await actions.read(actor.token)).requests.find(row => row.id === request.id);
  assert.deepEqual(saved?.outcome, {status: 'held', reason: 'source_changed'});
  assert.equal(await reopen().runOnce(), false);
  assert.equal(await worker.sampleRelease(), undefined);
  assert.equal(await worker.proposeRelease(releaseRevision, 'second'), undefined);
  assert.equal(fixture.attempts, 1);
  assert.equal(cells.get('first')?.sourceCommit, baselineRevision);
});

test('production mode refuses an otherwise eligible local release', async () => {
  const {worker, cells} = await releaseFixture();
  assert.equal(typeof worker.proposeRelease, 'function', 'local release proposal is available');
  const request = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(request);
  await approveRelease(request);
  const original = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(await worker.runOnce(), false);
    assert.equal(cells.get('first')?.sourceCommit, baselineRevision);
    assert.equal((await actions.read(actor.token)).requests[0]?.dispatchStartedAt, null);
  } finally {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  }
  assert.equal(await worker.runOnce(), true);
});

test('a rejected release does not reappear or queue another operator notice', async () => {
  const {worker, cells} = await releaseFixture();
  const request = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(request);
  await actions.decide(actor.token, actor.csrfToken, {requestId: request.id, version: request.version, decision: 'rejected'});
  const replay = await worker.proposeRelease(releaseRevision, 'first');
  assert.equal(replay?.id, request.id);
  assert.equal(replay?.state, 'rejected');
  assert.equal(await worker.runOnce(), false);
  assert.equal(cells.get('first')?.sourceCommit, baselineRevision);
  assert.equal((await pool.query("SELECT count(*) FROM email_outbox WHERE kind='operator_notice'")).rows[0].count, '1');
});

test('a rehearsal awaiting a service sampler can apply only the first cell', async () => {
  const {worker: priorWorker, withoutHealth, cells, at} = await releaseFixture();
  const worker = withoutHealth();
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.sampleRelease(), undefined);
  const {rows: [progress]} = await pool.query("SELECT hold FROM cloud_country_release WHERE country='es'");
  assert.equal(progress.hold, 'awaiting_health');
  assert.equal(await worker.proposeRelease(releaseRevision, 'second'), undefined);
  // An older rehearsal can have a complete interval from the readiness-only check.
  await pool.query("UPDATE cloud_country_release SET hold=NULL, healthy_since='2026-01-02 00:00:00+00', last_sample_at='2026-01-02 23:55:00+00' WHERE country='es'");
  at('2026-01-03T00:00:00Z');
  assert.equal(await worker.proposeRelease(releaseRevision, 'second'), undefined);
  const prior = await priorWorker.proposeRelease(releaseRevision, 'second');
  assert.ok(prior);
  await approveRelease(prior);
  assert.equal(await worker.runOnce(), false);
  assert.equal(cells.get('second')?.sourceCommit, baselineRevision);
});

test('a different baseline invalidates an approval and an unused expired approval can be retried', async () => {
  const fixture = await releaseFixture();
  const {worker, cells, effects} = fixture;
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  const changedBaseline = 'e'.repeat(40);
  Object.assign(cells.get('first')!, {sourceCommit: changedBaseline, appliedCommit: changedBaseline, resourceVersion: '9'});
  assert.equal(await worker.runOnce(), false);
  assert.deepEqual(effects, []);
  const revised = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(revised);
  assert.equal(revised.version, first.version + 1);
  assert.equal(revised.evidence, changedBaseline);
  await pool.query("WITH moment AS (SELECT clock_timestamp() AS now) UPDATE cloud_action_requests SET state='approved', decided_at=moment.now-interval '16 minutes', approval_expires_at=moment.now-interval '1 minute' FROM moment WHERE id=$1", [revised.id]);
  await pool.query("INSERT INTO cloud_action_events(id,request_id,kind,actor_account_id) VALUES($1,$2,'approved',$3)", [randomUUID(), revised.id, operator]);
  const readsBeforeExpiryCheck = fixture.reads;
  assert.equal(await worker.runOnce(), false);
  assert.equal(fixture.reads, readsBeforeExpiryCheck);
  const retry = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(retry);
  assert.notEqual(retry.occurrence, revised.occurrence);
  await approveRelease(retry);
  assert.equal(await worker.runOnce(), true);
  assert.deepEqual(effects, [retry.effectId]);
});

test('a failed sample after approval holds the next cell even after all three journeys recover', async () => {
  const fixture = await releaseFixture();
  const {worker, reopen, cells, effects, at, setChecks} = fixture;
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  await Promise.all([worker.runOnce(), reopen().runOnce()]);
  assert.deepEqual(effects, [first.effectId]);
  assert.equal(await worker.sampleRelease(), 'healthy');
  // Carry the administered clock past a day with a fresh sample.
  await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-02 23:55:00+00' WHERE country='es'");
  at('2026-01-03T00:00:00Z');
  const second = await worker.proposeRelease(releaseRevision, 'second');
  assert.ok(second);
  await approveRelease(second);
  setChecks({signIn: true, remoteAccess: false, backup: true});
  assert.equal(await worker.sampleRelease(), 'unhealthy');
  const readsBeforeHold = fixture.clockReads;
  assert.equal(await worker.runOnce(), false);
  assert.equal(fixture.clockReads, readsBeforeHold);
  assert.deepEqual(effects, [first.effectId]);
  assert.equal(cells.get('second')?.sourceCommit, baselineRevision);
  const {rows: [progress]} = await pool.query("SELECT hold, healthy_since FROM cloud_country_release WHERE country='es'");
  assert.equal(progress.hold, 'unhealthy');
  assert.equal(progress.healthy_since, null);
  setChecks({signIn: true, remoteAccess: true, backup: true});
  at('2026-01-03T00:05:00Z');
  assert.equal(await reopen().sampleRelease(), 'healthy');
  assert.equal(await worker.runOnce(), false);
  assert.deepEqual(effects, [first.effectId]);
  const {rows: [afterRecovery]} = await pool.query("SELECT hold, healthy_since FROM cloud_country_release WHERE country='es'");
  assert.equal(afterRecovery.hold, 'unhealthy');
  assert.equal(afterRecovery.healthy_since, null);
});

for (const missing of ['signIn', 'remoteAccess', 'backup'] as const) {
  test(`missing ${missing} evidence blocks a next-cell proposal`, async () => {
    const {worker, setChecks} = await releaseFixture();
    const first = await worker.proposeRelease(releaseRevision, 'first');
    assert.ok(first);
    await approveRelease(first);
    assert.equal(await worker.runOnce(), true);
    const checks: Partial<Record<'signIn' | 'remoteAccess' | 'backup', boolean>> =
      {signIn: true, remoteAccess: true, backup: true};
    delete checks[missing];
    setChecks(checks);
    assert.equal(await worker.sampleRelease(), 'unhealthy');
    assert.equal(await worker.proposeRelease(releaseRevision, 'second'), undefined);
  });
}

test('the next cell needs a fresh matching sample and a full 24 hours of healthy evidence', async () => {
  const {worker, cells, effects, at} = await releaseFixture();
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.sampleRelease(), 'healthy');
  assert.equal(await worker.proposeRelease(releaseRevision, 'second'), undefined);

  // Seed the last observation to isolate the 24-hour boundary from the ten-minute sampling window.
  at('2026-01-02T23:59:59Z');
  await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-02 23:55:00+00' WHERE country='es'");
  assert.equal(await worker.proposeRelease(releaseRevision, 'second'), undefined);
  at('2026-01-03T00:00:00Z');
  const second = await worker.proposeRelease(releaseRevision, 'second');
  assert.ok(second);
  await approveRelease(second);
  Object.assign(cells.get('first')!, {appliedCommit: baselineRevision});
  assert.equal(await worker.sampleRelease(), 'unhealthy');
  assert.equal(await worker.runOnce(), false);
  assert.deepEqual(effects, [first.effectId]);
  Object.assign(cells.get('first')!, {appliedCommit: releaseRevision});

  await pool.query("UPDATE cloud_country_release SET hold=NULL, healthy_since='2026-01-02 00:00:00+00', last_sample_at='2026-01-02 23:49:59+00' WHERE country='es'");
  assert.equal(await worker.runOnce(), false);
  assert.equal(await worker.sampleRelease(), 'healthy');
  assert.equal(await worker.runOnce(), false, 'a sampling gap restarts the full window even with an approval');
  await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-03 23:55:00+00' WHERE country='es'");
  at('2026-01-04T00:00:00Z');
  assert.equal(await worker.runOnce(), true);
  assert.deepEqual(effects, [first.effectId, second.effectId]);
  assert.equal(cells.get('second')?.sourceCommit, releaseRevision);
});

test('a change to the applied revision during the sample invalidates passing results', async () => {
  const {worker, applyDuringSample} = await releaseFixture();
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  assert.equal(await worker.runOnce(), true);
  applyDuringSample(baselineRevision);
  assert.equal(await worker.sampleRelease(), 'unhealthy');
});

test('a late sample starts a new health window even when nobody asked for the next cell', async () => {
  const {worker, at} = await releaseFixture();
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.sampleRelease(), 'healthy');

  at('2026-01-02T00:11:00Z');
  assert.equal(await worker.sampleRelease(), 'healthy');
  const {rows: [progress]} = await pool.query("SELECT healthy_since FROM cloud_country_release WHERE country='es'");
  assert.deepEqual(progress.healthy_since, new Date('2026-01-02T00:11:00Z'));
});

test('a recovered final cell allows a new release to start', async () => {
  const {worker, at, setChecks} = await releaseFixture();
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.sampleRelease(), 'healthy');
  await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-02 23:55:00+00' WHERE country='es'");
  at('2026-01-03T00:00:00Z');
  const final = await worker.proposeRelease(releaseRevision, 'second');
  assert.ok(final);
  await approveRelease(final);
  assert.equal(await worker.runOnce(), true);

  setChecks({signIn: true, remoteAccess: true, backup: false});
  assert.equal(await worker.sampleRelease(), 'unhealthy');
  assert.equal(await worker.proposeRelease(nextReleaseRevision, 'first'), undefined);
  at('2026-01-03T00:05:00Z');
  setChecks({signIn: true, remoteAccess: true, backup: true});
  assert.equal(await worker.sampleRelease(), 'healthy');
  assert.ok(await worker.proposeRelease(nextReleaseRevision, 'first'));
});

test('the watcher offers the next cell once the saved healthy window reaches 24 hours', async () => {
  const {worker, reopen, at, effects, cells} = await releaseFixture();
  const first = await worker.proposeRelease(releaseRevision);
  assert.equal(first?.cell, 'first');
  await approveRelease(first!);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.sampleRelease(), 'healthy');
  await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-02 23:55:00+00' WHERE country='es'");
  at('2026-01-02T23:59:59Z');
  assert.equal(await reopen().proposeRelease(releaseRevision), undefined);
  at('2026-01-03T00:00:00Z');
  const second = await reopen().proposeRelease(releaseRevision);
  assert.equal(second?.cell, 'second');
  assert.equal((await worker.proposeRelease(releaseRevision))?.id, second!.id);
  assert.equal(await worker.runOnce(), false);
  assert.deepEqual(effects, [first!.effectId]);
  assert.equal(cells.get('second')?.sourceCommit, baselineRevision);
  await approveRelease(second!);
  assert.equal(await worker.runOnce(), true);
  assert.deepEqual(effects, [first!.effectId, second!.effectId]);
});

test('health resume keeps the original effect and requires a new healthy window', async () => {
  const {worker, reopen, cells, effects, at, setChecks} = await releaseFixture();
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.sampleRelease(), 'healthy');
  await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-02 23:55:00+00' WHERE country='es'");
  at('2026-01-03T00:00:00Z');
  setChecks({signIn: false, remoteAccess: true, backup: true});
  assert.equal(await worker.sampleRelease(), 'unhealthy');
  const resume = await worker.proposeRelease(releaseRevision);
  assert.equal(resume?.actionId, 'release_resume');
  assert.equal(resume?.evidence, first.effectId);
  assert.equal(await worker.runOnce(), false);
  await approveRelease(resume!);

  cells.get('first')!.effectId = randomUUID();
  assert.equal(await reopen().runOnce(), false);
  cells.get('first')!.effectId = first.effectId;
  assert.equal(await reopen().runOnce(), true);
  const {rows: [progress]} = await pool.query("SELECT request_id, hold, healthy_since, last_sample_at FROM cloud_country_release WHERE country='es'");
  assert.deepEqual(progress, {request_id: first.id, hold: 'awaiting_health', healthy_since: null, last_sample_at: null});
  assert.deepEqual(effects, [first.effectId]);
  setChecks({signIn: true, remoteAccess: true, backup: true});
  assert.equal(await worker.sampleRelease(), 'healthy');
  assert.equal(await worker.proposeRelease(releaseRevision), undefined);

  at('2026-01-03T00:05:00Z');
  setChecks({signIn: false, remoteAccess: true, backup: true});
  assert.equal(await worker.sampleRelease(), 'unhealthy');
  const laterHold = await worker.proposeRelease(releaseRevision);
  assert.equal(laterHold?.actionId, 'release_resume');
  assert.notEqual(laterHold?.id, resume!.id);
  await actions.decide(actor.token, actor.csrfToken, {requestId: laterHold!.id, version: laterHold!.version, decision: 'rejected'});
  assert.equal((await reopen().proposeRelease(releaseRevision))?.id, laterHold!.id);
  assert.equal(await worker.runOnce(), false);
});

for (const refusedCell of ['first', 'second']) {
  test(`a definite ${refusedCell}-cell refusal needs a fresh resume and a separate retry approval`, async () => {
    const fixture = await releaseFixture();
    const {worker, reopen, cells, effects, at, refusePatch, allowPatch} = fixture;
    const first = await worker.proposeRelease(releaseRevision, 'first');
    assert.ok(first);
    if (refusedCell === 'second') {
      await approveRelease(first);
      assert.equal(await worker.runOnce(), true);
      assert.equal(await worker.sampleRelease(), 'healthy');
      await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-02 23:55:00+00' WHERE country='es'");
      at('2026-01-03T00:00:00Z');
    }
    const refused = await worker.proposeRelease(releaseRevision, refusedCell);
    assert.ok(refused);
    await approveRelease(refused);
    refusePatch();
    assert.equal(await worker.runOnce(), false);
    const resume = await worker.proposeRelease(releaseRevision);
    assert.equal(resume?.actionId, 'release_resume');
    assert.equal(resume?.cell, refusedCell);
    await approveRelease(resume!);
    const beforeResume = fixture.attempts;
    if (refusedCell === 'first') {
      Object.assign(cells.get('first')!, {sourceCommit: nextReleaseRevision, appliedCommit: nextReleaseRevision});
      assert.equal(await reopen().runOnce(), false);
      const revised = await worker.proposeRelease(releaseRevision);
      assert.equal(revised?.version, resume!.version + 1);
      assert.equal(revised?.evidence, nextReleaseRevision);
      assert.equal(await worker.runOnce(), false);
      await approveRelease(revised!);
    }
    assert.equal(await reopen().runOnce(), true);
    assert.equal(fixture.attempts, beforeResume);
    if (refusedCell === 'second') {
      assert.equal(await worker.sampleRelease(), 'healthy');
      assert.equal(await worker.proposeRelease(releaseRevision), undefined);
      await pool.query("UPDATE cloud_country_release SET last_sample_at='2026-01-03 23:55:00+00' WHERE country='es'");
      at('2026-01-04T00:00:00Z');
    }
    const retry = await worker.proposeRelease(releaseRevision);
    assert.equal(retry?.cell, refusedCell);
    assert.equal(retry?.actionId, 'release_expand');
    assert.notEqual(retry?.id, refused.id);
    assert.equal((await reopen().proposeRelease(releaseRevision))?.id, retry!.id);
    assert.equal(await worker.runOnce(), false);
    assert.equal(fixture.attempts, beforeResume);
    allowPatch();
    await approveRelease(retry!);
    assert.equal(await worker.runOnce(), true);
    assert.equal(fixture.attempts, beforeResume + 1);
    assert.equal(effects.at(-1), retry!.effectId);
    const history = (await actions.read(actor.token)).requests;
    assert.deepEqual(history.find(row => row.id === refused.id)?.outcome, {status: 'held', reason: 'source_changed'});
  });
}

test('a rejected refusal resume stays closed when the refused cell moves to a different baseline', async () => {
  const {worker, reopen, cells, refusePatch} = await releaseFixture();
  const first = await worker.proposeRelease(releaseRevision, 'first');
  assert.ok(first);
  await approveRelease(first);
  refusePatch();
  assert.equal(await worker.runOnce(), false);

  const resume = await worker.proposeRelease(releaseRevision);
  assert.equal(resume?.actionId, 'release_resume');
  assert.ok(resume);
  await actions.decide(actor.token, actor.csrfToken, {requestId: resume.id, version: resume.version, decision: 'rejected'});
  Object.assign(cells.get('first')!, {sourceCommit: nextReleaseRevision, appliedCommit: nextReleaseRevision});
  const replay = await reopen().proposeRelease(releaseRevision);
  assert.equal(replay?.id, resume.id);
  assert.equal(replay?.state, 'rejected');
  const {requests} = await actions.read(actor.token);
  assert.deepEqual(requests.filter(row => row.actionId === 'release_resume').map(row => row.id), [resume.id]);
});
