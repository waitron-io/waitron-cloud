import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {LocalLeases} from './leases.mjs';

const ci={repositoryId:123,workflowId:456,workflowPath:'.github/workflows/disposable-ci-canary.yml',
  workflowSha:'1'.repeat(40),workflowDigest:'2'.repeat(64),event:'workflow_dispatch',
  sourceSha:'3'.repeat(40),sourceTree:'4'.repeat(40),runId:789,attempt:1,jobId:901,jobKey:'typecheck'};
const canonical=(identity=ci)=>({lane:'I',turn:'ci-789-1-901',snapshot:createHash('sha256').update(JSON.stringify(identity)).digest('hex'),
  argv:['/opt/actions-runner/bin/Runner.Listener','run'],ci:{...identity}});
function setup(t){const root=mkdtempSync(join(tmpdir(),'ci-leases-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 return new LocalLeases(join(root,'ledger'),{hostGeneration:'bridge-1',slots:1,bootstrap:true});}

function memoryPool(t){
 const root=mkdtempSync(join(tmpdir(),'ci-memory-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const options={hostGeneration:'bridge-1',slots:16};
 const leases=new LocalLeases(join(root,'ledger'),{...options,bootstrap:true,memory:{
  slotHosts:[...Array(8).fill('host-a'),...Array(8).fill('host-b')],hostMiB:{'host-a':128000,'host-b':128000}}});
 return {root,leases,slot:id=>new LocalLeases(leases.directory,{...options,slot:id})};
}

test('memory reservations preserve six large jobs, isolate hosts and retain uncertain cleanup',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs');const p=memoryPool(t),held=[];
 for(let i=0;i<6;i++)held.push(p.slot(i).reserveLocal(ciRequest('I',{...ci,jobId:901+i})).lease);
 const request=ciRequest('I',{...ci,jobId:920});
 assert.equal(p.slot(6).reserveLocal(request).code,75,'a seventh large guest exceeds host-a memory');
 assert.equal(p.slot(8).reserveLocal(request).code,0,'host-b retains its own memory budget');
 assert.equal(p.slot(0).release(held[0],{resourceId:held[0].resourceId,absent:false}),false);
 assert.equal(p.slot(6).reserveLocal(ciRequest('I',{...ci,jobId:921})).code,75);
 assert.equal(p.slot(0).release(held[0],{resourceId:held[0].resourceId,absent:true}),true);
 assert.equal(p.slot(6).reserveLocal(ciRequest('I',{...ci,jobId:921})).code,0);
});

test('eight measured PR planners share one host and retain their chosen guest size',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs');const p=memoryPool(t);
 for(let i=0;i<8;i++){
  const result=p.slot(i).reserveLocal(ciRequest('I',{...ci,workflowPath:'.github/workflows/ci.yml',event:'pull_request',jobKey:'changes-1',jobId:1000+i}));
  assert.equal(result.code,0);assert.equal(result.lease.guestMemoryMiB,6144);
 }
 assert.equal(p.leases.inspect().slots.filter(slot=>slot.state==='reserved').length,8);
});

test('pending job starts consume memory once and a refused start leaves no retained intent',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs');const p=memoryPool(t);
 for(let i=0;i<5;i++)p.slot(i).reserveLocal(ciRequest('I',{...ci,jobId:1100+i}));
 const intent=id=>({nonce:String(id).repeat(32),sourceSha:ci.workflowSha,workflowSha:ci.workflowSha,route:'server',
  createdAt:Date.now(),runId:789,attempt:1,jobId:1200+id,ordinaryStage:'admitted',guestMemoryMiB:6144});
 assert.notEqual(p.slot(5).setInvocation(intent(5)),false);
 assert.notEqual(p.slot(6).setInvocation(intent(6)),false);
 assert.equal(p.slot(7).setInvocation(intent(7)),false);
 assert.equal(p.slot(7).inspect().ciInvocation,undefined);
 const started=p.slot(5).reserveLocal(ciRequest('I',{...ci,workflowPath:'.github/workflows/ci.yml',event:'pull_request',
  sourceSha:ci.workflowSha,jobKey:'changes-1',jobId:1205}));
 assert.equal(started.code,0,'moving a pending reservation into its lease must not double charge it');
 assert.equal(p.slot(7).setInvocation(intent(7)),false);
 assert.equal(p.slot(6).clearInvocation(intent(6).nonce),true);
 assert.notEqual(p.slot(7).setInvocation(intent(7)),false);
});

for(const unavailable of [false,true])test(`slot choice tries the other host after ${unavailable?'a host refusal':'a memory-full host'}`,async t=>{
 const {ciRequest}=await import('./ci-identity.mjs'),{withAvailableSlot}=await import('./leases.mjs');
 const {withKernelLock}=await import('./kernel-lock.mjs');const p=memoryPool(t);
 for(let slot=0;slot<16;slot++)await withKernelLock(join(p.root,'slot-'+slot),async()=>({code:0}),{bootstrap:true});
 if(!unavailable)for(let i=0;i<6;i++)p.slot(i).reserveLocal(ciRequest('I',{...ci,jobId:1300+i}));
 const attempted=[],identity={...ci,jobId:1400};
 const result=await withAvailableSlot({state:p.root,hostGeneration:'bridge-1',slots:16,
  slotHosts:p.leases.inspect().memory.slotHosts},context=>{
  attempted.push(context.slot);
  if(unavailable&&context.slot<8)return {code:75,reason:'host-unavailable'};
  return context.leases.reserveLocal(ciRequest('I',identity));
 },{ci:identity});
 assert.equal(result.code,0);assert.equal(result.lease.slot,8);
 assert.deepEqual(attempted,unavailable?[0,8]:[8]);
});

test('normal bootstrap records measured per-host budgets before accepting jobs',async t=>{
 const {main}=await import('./manual.mjs');const root=mkdtempSync(join(tmpdir(),'ci-memory-bootstrap-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const slotHosts=[...Array(8).fill('host-a'),...Array(8).fill('host-b')],hostMemoryMiB={'host-a':128000,'host-b':128000};
 const config={version:2,mode:'manual-slots',slots:16,host:'host-a',hostGeneration:'memory-test',state:root+'/state',
  recipe:'/opt/waitron-disposable-fixture',repository:root,slotHosts,hostMemoryMiB,
  ci:{repository:'fixture/waitron',repositoryId:123,workflowId:456,workflowPath:'.github/workflows/ci.yml',
   workflowDigest:'1'.repeat(64),appEnv:root+'/app.env',appKey:root+'/app.key'}};
 const file=root+'/config.json';writeFileSync(file,JSON.stringify(config));
 assert.equal(await main([file,'--bootstrap']),0);
 const state=new LocalLeases(root+'/state/ledger',{hostGeneration:'memory-test',slots:16}).inspect();
 assert.deepEqual(state.memory,{slotHosts,hostMiB:hostMemoryMiB});
});

test('CI admission persists exact job identity and rejects a changed job on replay',t=>{
 const leases=setup(t),first=leases.reserveLocal(canonical());
 assert.deepEqual(first.lease.ci,ci);
 assert.equal(leases.reserveLocal(canonical()).created,false);
 assert.throws(()=>leases.reserveLocal({...canonical(),ci:{...ci,jobId:902}}),/CI|identity|different/i);
});

test('CI identity cannot borrow a local snapshot, turn or executable',t=>{
 const leases=setup(t);
 for(const bad of [{snapshot:'a'.repeat(64)},{turn:'local-1'},{argv:['sh','-c','true']},
   {ci:{...ci,attempt:0}},{ci:{...ci,jobId:'901'}},{ci:{...ci,extra:true}},
   {ci:{...ci,workflowPath:'../ci.yml'}},{ci:{...ci,event:'pull_request_target'}}])
   assert.throws(()=>leases.reserveLocal({...canonical(),...bad}),/CI|identity/i);
 assert.equal(leases.inspect().slots[0].state,'free');
});

test('verified VM absence frees manual capacity while retaining orphan runner cleanup',t=>{
 const leases=setup(t),lease=leases.reserveLocal(canonical()).lease;
 leases.start(lease);
 assert.equal(leases.release(lease,{resourceId:lease.resourceId,absent:true}),true);
 assert.deepEqual(leases.inspect().orphanRunners,[{ci,runnerName:'dt-123-789-1-901',runnerId:null}]);
 assert.equal(leases.reserveLocal({lane:'H',turn:'manual-2',snapshot:'b'.repeat(64),argv:['true']}).code,0);
});

for(const reason of ['busy-runner','quota','registration-5xx'])test(`a cleaned ${reason} failure permits one durable retry after the tolerance`,t=>{
 const field=reason==='busy-runner'?'busyRunnerRefusedAt':reason==='quota'?'admissionQuotaRetryAt':'registration5xxFailedAt';
 const retried=reason==='busy-runner'?'busyRunnerRetried':reason==='quota'?'admissionQuotaRetried':'registration5xxRetried';
 const record=(leases,failure,now)=>reason==='busy-runner'?leases.recordBusyRunnerFailure(failure):
  leases.recordCIRetryFailure(failure,reason==='quota'?now+60000:'registration-5xx');
 const leases=setup(t);let now=Date.now();leases.now=()=>now;
 const request=canonical({...ci,workflowPath:'.github/workflows/ci.yml'});
 const lease=leases.reserveLocal(request).lease;
 leases.release(lease,{resourceId:lease.resourceId,absent:true});
 const failure={code:125,cleanup:'absent',lease,error:reason==='busy-runner'?'CI runner assignment is busy elsewhere':reason==='quota'?'GitHub GET refused (403)':'GitHub POST refused (500)'};
 assert.equal(record(leases,failure,now),true);
 assert.equal(leases.reserveLocal(request).code,75);
 now+=60000;
 assert.equal(leases.reserveLocal(request).code,75,'the old runner must be removed first');
 leases.forgetRunner(leases.inspect().orphanRunners[0]);
 leases.now=()=>now-1;
 assert.equal(leases.reserveLocal(request).code,75,'runner removal cannot shorten the full retry delay');
 leases.now=()=>now;
 const retry=leases.reserveLocal(request);
 assert.equal(retry.code,0);assert.equal(retry.created,true);assert.equal(retry.lease.generation,2);
 const turn=leases.inspect().turns['I:ci-789-1-901'];
 assert.equal(turn[retried],true);assert.equal(turn[field],reason==='quota'?now:now-60000);
 assert.equal(leases.release(lease,{resourceId:lease.resourceId,absent:true}),false);
 leases.release(retry.lease,{resourceId:retry.lease.resourceId,absent:true});
 leases.forgetRunner(leases.inspect().orphanRunners[0]);
 assert.equal(record(leases,{...failure,lease:retry.lease},now),false);now+=60000;
 assert.equal(leases.reserveLocal(request).code,75,'a second failure must not gain a third guest');
 assert.equal(leases.inspect().turns['I:ci-789-1-901'][retried],true);
});

for(const change of [
 value=>{value.error='CI runner assignment differs';},
 value=>{value.cleanup='quarantined';},
 value=>{value.lease={...value.lease,generation:999};}
])test('another failure or an unproved lease cannot authorise a finished turn retry',t=>{
 const leases=setup(t),request=canonical({...ci,workflowPath:'.github/workflows/ci.yml'}),lease=leases.reserveLocal(request).lease;
 leases.release(lease,{resourceId:lease.resourceId,absent:true});
 const failure={code:125,cleanup:'absent',lease,error:'CI runner assignment is busy elsewhere'};change(failure);
 assert.equal(leases.recordBusyRunnerFailure(failure),false);
 assert.equal(leases.reserveLocal(request).code,75);
});

test('malformed orphan metadata refuses ledger use without discarding its contents',t=>{
 const leases=setup(t),path=join(leases.directory,'state.json');
 const state=leases.inspect();state.orphanRunners=[{ci,runnerName:'foreign',runnerId:null}];
 const before=JSON.stringify(state);writeFileSync(path,before);
 assert.throws(()=>leases.inspect(),/orphan|runner/i);assert.equal(readFileSync(path,'utf8'),before);
});

test('returned runner ID is durable before execution and stale identity cannot overwrite it',t=>{
 const leases=setup(t),lease=leases.reserveLocal(canonical()).lease;
 assert.equal(typeof leases.bindRunner,'function','The concrete runner needs durable binding');
 assert.equal(leases.bindRunner(lease,1001),true);assert.equal(lease.runnerId,1001);
 assert.equal(leases.inspect().slots[0].lease.runnerId,1001);
 assert.equal(leases.bindRunner({...lease,generation:2},1002),false);
 leases.release(lease,{resourceId:lease.resourceId,absent:true});
 assert.equal(leases.inspect().orphanRunners[0].runnerId,1001);
});
test('dispatch identity is persisted before API calls and stale cleanup cannot erase a successor',t=>{
 const leases=setup(t),invocation={nonce:'a'.repeat(32),sourceSha:'3'.repeat(40),workflowSha:'1'.repeat(40),route:'server',createdAt:1000,runId:null,attempt:null};
 assert.equal(typeof leases.setInvocation,'function','Dispatch needs recoverable identity');
 leases.setInvocation(invocation);assert.deepEqual(leases.inspect().ciInvocation,invocation);
 leases.setInvocation({...invocation,runId:789,attempt:1});
 assert.equal(leases.clearInvocation('b'.repeat(32)),false);assert.equal(leases.inspect().ciInvocation.runId,789);
 assert.equal(leases.clearInvocation(invocation.nonce),true);
 assert.equal(leases.inspect().ciInvocation,undefined);
});
test('the same one-job lease accepts the requested Waitron measurement shards and refuses unknown shards',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs');
 for(const jobKey of ['test-dashboard-1','test-dashboard-4','test-dashboard-5','test-dashboard-6','test-server-1','test-server-24','test-heavy-1','test-heavy-3']){
  const leases=setup(t),identity={...ci,workflowPath:'.github/workflows/ci.yml',jobKey};
  const result=leases.reserveLocal(ciRequest('I',identity));assert.equal(result.code,0);assert.equal(result.lease.ci.jobKey,jobKey);
 }
 for(const jobKey of ['test-dashboard-7','test-server-25','test-heavy-4','publish','../test-dashboard-1'])
  assert.throws(()=>ciRequest('I',{...ci,workflowPath:'.github/workflows/ci.yml',jobKey}));
});

// A run has several simultaneous jobs; using only run/attempt collides their turns.
test('several jobs from one CI attempt keep separate leases and runner cleanup',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs');
 const root=mkdtempSync(join(tmpdir(),'ci-concurrent-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const leases=new LocalLeases(join(root,'ledger'),{hostGeneration:'bridge-1',slots:4,bootstrap:true});
 const firstSlot=new LocalLeases(leases.directory,{hostGeneration:'bridge-1',slots:4,slot:0}),secondSlot=new LocalLeases(leases.directory,{hostGeneration:'bridge-1',slots:4,slot:1});
 const first=firstSlot.reserveLocal(ciRequest('I',ci));
 const secondCI={...ci,jobId:902};
 const second=secondSlot.reserveLocal(ciRequest('I',secondCI));
 assert.equal(first.code,0);assert.equal(second.code,0);
 assert.equal(first.lease.turn,'ci-789-1-901');assert.equal(second.lease.turn,'ci-789-1-902');
 assert.equal(first.lease.slot,0);assert.equal(second.lease.slot,1);
 assert.equal(leases.start(first.lease),true);assert.equal(leases.start(second.lease),true);
 assert.equal(firstSlot.release(first.lease,{resourceId:first.lease.resourceId,absent:true}),true);
 assert.equal(leases.inspect().slots[1].state,'running');
 assert.equal(firstSlot.inspect().orphanRunners[0].runnerName,'dt-123-789-1-901');
});

// An old completed attempt must not gain a new turn just because its naming changed.
test('a retained legacy CI turn prevents a new-format replay of the same attempt',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs');const leases=setup(t),path=join(leases.directory,'state.json');const state=leases.inspect();
 state.slots[0].generation=1;state.turns['I:ci-789-1']={fingerprint:'c'.repeat(64),slot:0,generation:1};const before=JSON.stringify(state);writeFileSync(path,before);
 assert.equal(leases.reserveLocal(ciRequest('I',ci)).code,75);assert.equal(readFileSync(path,'utf8'),before);
});

test('multi-slot CI reservation refuses a caller without a selected slot',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs');const root=mkdtempSync(join(tmpdir(),'ci-scope-required-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const leases=new LocalLeases(join(root,'ledger'),{hostGeneration:'bridge-1',slots:4,bootstrap:true});
 assert.throws(()=>leases.reserveLocal(ciRequest('I',ci)),/scoped|slot/i);assert.ok(leases.inspect().slots.every(s=>s.state==='free'));
});

// A mismatched bounded key or API name would prevent the intended guest from receiving its job.
test('the approved till and unsharded UI keys retain exact routing labels and API names',async()=>{
 const {ciIdentity,routingLabel,jobName}=await import('./ci-identity.mjs');
 for(const [key,name] of [['test-till-1','test-till (1)'],['test-till-7','test-till (7)'],['test-till-8','test-till (8)'],['test-till-9','test-till (9)'],['test-ui-1','test-ui']]){
  const identity=ciIdentity({...ci,workflowPath:'.github/workflows/ci.yml',jobKey:key});
  assert.equal(jobName(identity),name);assert.equal(routingLabel(identity),'dt-123-789-1-'+key);
 }
});

// Permitting an extra shard or a trailing line break would no longer name a reviewed routing label.
test('till and UI admission refuse unselected families, extra shards and noncanonical keys',async()=>{
 const {ciIdentity}=await import('./ci-identity.mjs');
 for(const jobKey of ['test-till-0','test-till-10','test-till-01','test-ui-0','test-ui-2','test-ui','test-setup-2','test-dashboard-1\n','test-server-1\r','test-till-1\n'])
  assert.throws(()=>ciIdentity({...ci,workflowPath:'.github/workflows/ci.yml',jobKey}),/Invalid CI workflow identity/);
});

// Unsharded jobs use a -1 label; each matrix keeps its approved shard range.
test('newly routed ordinary families keep their exact GitHub names and routing labels',async()=>{
 const {ciIdentity,routingLabel,jobName}=await import('./ci-identity.mjs');
 for(const [jobKey,name] of [
  ['lint-1','lint'],['root-guards-1','root-guards'],['bundle-smoke-1','bundle-smoke'],['typecheck-1','typecheck'],
  ['test-setup-1','test-setup'],['test-staffing-1','test-staffing'],['test-bookings-1','test-bookings'],['test-media-1','test-media'],
  ['test-customer-menu-1','test-customer-menu'],['mutation-shared-7','mutation-shared (7)'],
  ['test-payments-stripe-1','test-payments-stripe'],['test-payments-sumup-1','test-payments-sumup'],['test-identity-1','test-identity'],['test-workforce-1','test-workforce'],
  ['test-light-a-1','test-light-a'],['test-light-b-1','test-light-b'],
  ['test-fiscal-verifactu-1','test-fiscal-verifactu (1)'],['test-fiscal-verifactu-4','test-fiscal-verifactu (4)'],
  ['test-provisioning-1','test-provisioning (1)'],['test-provisioning-6','test-provisioning (6)'],['mutation-shared-1','mutation-shared (1)'],['mutation-shared-4','mutation-shared (4)'],
  ['test-venue-service-1','test-venue-service (1)'],['test-venue-service-2','test-venue-service (2)'],['test-venue-service-3','test-venue-service (3)'],['test-venue-service-4','test-venue-service (4)'],['test-adjustments-1','test-adjustments']]){
  const identity=ciIdentity({...ci,workflowPath:'.github/workflows/ci.yml',event:'pull_request',jobKey});
  assert.equal(jobName(identity),name);assert.equal(routingLabel(identity),'dt-123-789-1-'+jobKey);
 }
});

test('routed keys still refuse extra shards and malformed job labels',async()=>{
 const {ciIdentity}=await import('./ci-identity.mjs');
 for(const jobKey of ['server-probe-2','lint-2','root-guards-2','typecheck-2','test-setup-2','test-customer-menu-2','test-fiscal-verifactu-5','test-provisioning-7','mutation-shared-8','test-venue-service-5','test-adjustments-2',
  'test-server-stream-2','mutation-shared-aggregate-2','test-server-merge-2','test-till-merge-2','test-dashboard-merge-2','test-light-a-01','test-bookings-1\n'])
  assert.throws(()=>ciIdentity({...ci,workflowPath:'.github/workflows/ci.yml',jobKey}),/Invalid CI workflow identity/);
});

test('two runs racing for the last nightly place admit one and leave room for a PR',async t=>{
 const {ciRequest}=await import('./ci-identity.mjs'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const p=memoryPool(t);
 const nightly={...ci,workflowPath:'.github/workflows/mutation.yml',sourceSha:ci.workflowSha,workflowId:322140533,jobKey:'mutation-db-1'};
 for(let i=0;i<5;i++){
  const request=ciRequest('I',{...nightly,runId:700+i,jobId:1000+i});
  assert.equal(p.slot(i).reserveLocal(request).code,0);
 }
 const program=[
  "import {LocalLeases} from "+JSON.stringify(new URL('./leases.mjs',import.meta.url).href),
  "const slot=Number(process.argv[2])",
  "const pool=new LocalLeases(process.argv[1],{hostGeneration:'bridge-1',slots:16,slot})",
  "const result=pool.setInvocation(JSON.parse(process.argv[3]));console.log(result.reason??result.jobId)"
 ].join(';');
 const starts=await Promise.all([8,9].map(slot=>promisify(execFile)(process.execPath,['--input-type=module','-e',program,p.leases.directory,String(slot),
  JSON.stringify({nonce:String(slot).repeat(32),sourceSha:ci.workflowSha,workflowSha:ci.workflowSha,route:'server',createdAt:Date.now(),
   runId:800+slot,attempt:1,jobId:1100+slot,ordinaryStage:'admitted',guestMemoryMiB:16384,mutation:true})])));
 const outcomes=starts.map(r=>r.stdout.trim());
 const winner=8+outcomes.findIndex((value,i)=>value===String(1108+i));
 assert.deepEqual(outcomes.sort(),[String(1100+winner),'mutation-share-full']);
 assert.equal(p.slot(winner).reserveLocal(ciRequest('I',{...nightly,runId:800+winner,jobId:1100+winner})).code,0);
 assert.equal(p.slot(10).reserveLocal(ciRequest('I',{...ci,workflowPath:'.github/workflows/ci.yml',event:'pull_request',jobKey:'changes-1'})).code,0);
});
