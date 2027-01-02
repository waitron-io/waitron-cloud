import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import * as controller from './ci-canary.mjs';
const head='1'.repeat(40),execution='2'.repeat(40),workflow='reviewed workflow using vars.DISPOSABLE_TESTS_HOSTED_ATTEMPTS';
const policy={repository:'fixture/waitron',repositoryId:123,workflowId:456,workflowPath:'.github/workflows/ci.yml',workflowDigest:createHash('sha256').update(workflow).digest('hex')};
const routingStores=new WeakMap();
const memoryBudget={slotHosts:[...Array(8).fill('host-a'),...Array(8).fill('host-b')],hostMiB:{'host-a':128000,'host-b':128000}};
function routingVariables(api){
 if(!routingStores.has(api))routingStores.set(api,{value:'{}'});
 const stored=routingStores.get(api);
 return new Proxy(api,{get(target,key){
  if(key==='get')return (path,...args)=>path.endsWith('/DISPOSABLE_TESTS_CAPACITY')?Promise.resolve({value:stored.capacity??''}):path.endsWith('/DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?Promise.resolve({value:stored.value}):target.get(path,...args);
  if(key==='patch')return (path,body,...args)=>{
   if(path.endsWith('/DISPOSABLE_TESTS_CAPACITY')){stored.capacity=body.value;return Promise.resolve(null);}
   if(!path.endsWith('/DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return target.patch(path,body,...args);
   assert.equal(body.name,'DISPOSABLE_TESTS_HOSTED_ATTEMPTS');
   assert.ok(Object.values(JSON.parse(body.value)).every(attempt=>Number.isSafeInteger(attempt) && attempt>0));
   stored.value=body.value;return Promise.resolve(null);
  };
  return Reflect.get(target,key);
 }});
}
function fixture(){
 const run={id:789,created_at:new Date(Date.now()-120000).toISOString(),run_attempt:1,head_sha:head,repository:{id:123},head_repository:{id:123},workflow_id:456,path:policy.workflowPath,event:'pull_request',status:'in_progress',pull_requests:[{number:12}],referenced_workflows:[{path:'fixture/waitron/.github/workflows/image-smoke.yml@'+execution,ref:'refs/pull/12/merge',sha:execution}]};
 const jobs=[['test-server (24)','test-server-24'],['test-heavy (3)','test-heavy-3'],['test-till (7)','test-till-7'],['test-ui','test-ui-1'],['test-dashboard (4)','test-dashboard-4']].map(([name,key],i)=>({id:901+i,name,run_id:789,run_attempt:1,head_sha:head,status:'queued',runner_id:null,labels:['self-hosted','dt-123-789-1-'+key]}));
 const api={get:async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:'{}'};
  if(path.endsWith('fork-pr-contributor-approval'))return {approval_policy:'all_external_contributors'};
  if(path.includes('/runs?'))return {total_count:path.includes('status=queued')?0:1,workflow_runs:path.includes('status=queued')?[]:[run]};
  if(path.endsWith('/actions/runs/789') || path.endsWith(`/actions/runs/789/attempts/${run.run_attempt}`))return run;
  if(path.includes('/jobs?'))return {total_count:jobs.length,jobs};
  if(path.includes('/contents/'))return {encoding:'base64',content:Buffer.from(workflow).toString('base64')};
  if(path.endsWith('/commits/'+head))return {sha:head,commit:{tree:{sha:'4'.repeat(40)}}};
  if(path.includes('/pulls?state=open')){const pull=await api.get('/repos/fixture/waitron/pulls/12');return pull.state==='open'?[pull]:[];}
 if(path.endsWith('/commits/'+head+'/pulls'))return [{number:12}];
 if(path.endsWith('/pulls/12'))return {number:12,state:'open',head:{sha:head,repo:{id:123}},base:{repo:{id:123}}};
  if(path==='/repos/fixture/waitron')return {id:123,full_name:policy.repository};
  throw new Error('Unexpected '+path);
 }};
 return {run,jobs,api,local:()=>({slots:6,busy:6,owned:new Set()})};
}
for(const consumer of ['findAutomatic','overflowInventory'])for(const persistent of [false,true])test(`${consumer} ${persistent?'bounds repeated mismatches':'rereads a mismatched run inventory'}`,async()=>{
 const f=fixture(),get=f.api.get,signal=new AbortController().signal;let reads=0;
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?') && path.includes('status=queued')){
   assert.equal(options.signal,signal);reads++;
   if(persistent || reads===1)return {total_count:1,workflow_runs:[]};
   return {total_count:1,workflow_runs:[f.run]};
  }
  return get(path,options);
 };
 const result=controller[consumer]({api:f.api,policy,limit:6,signal});
 if(persistent)await assert.rejects(result,{message:consumer==='findAutomatic'?'Incomplete automatic run inventory':'Incomplete hosted run inventory'});
 else if(consumer==='findAutomatic')assert.deepEqual((await result).map(ci=>ci.jobId),[901,902,903,904,905]);
 else assert.deepEqual([...(await result)].map(([id,{jobs}])=>[id,jobs.map(job=>job.id)]),[[789,[901,902,903,904,905]]]);
 assert.equal(reads,persistent?3:2);
});
for(const consumer of ['findAutomatic','overflowInventory'])for(const fault of ['http','shape','oversized','negative',...(consumer==='overflowInventory'?['duplicate']:[])])test(`${consumer} does not reread ${fault} run inventories`,async()=>{
 const f=fixture(),get=f.api.get;let reads=0;
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?') && path.includes('status=queued')){
   reads++;
   if(fault==='http')throw Object.assign(new Error('Unavailable'),{status:503});
   if(fault==='shape')return {total_count:1,workflow_runs:null};
   if(fault==='duplicate')return {total_count:2,workflow_runs:[f.run,f.run]};
   return {total_count:fault==='oversized'?101:-1,workflow_runs:[]};
  }
  return get(path,options);
 };
 await assert.rejects(controller[consumer]({api:f.api,policy,limit:6}),fault==='shape' && consumer==='overflowInventory'?{message:'Incomplete hosted run inventory'}:undefined);
 assert.equal(reads,1);
});
for(const healthy of [true,false])test(`capacity publication counts usable occupancy and distinct queues with healthy=${healthy}`,async()=>{
 const f=fixture(),get=f.api.get;let published='';
 f.jobs.push(...Array.from({length:6},(_,i)=>({...f.jobs[0],id:1000+i,labels:['ubuntu-latest'],status:i<2?'in_progress':i===5?'pending':'queued'})));
 const snapshot=await controller.overflowInventory({api:f.api,policy});
 f.api.get=async path=>path.endsWith('/DISPOSABLE_TESTS_CAPACITY')?{value:published}:get(path);
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('/DISPOSABLE_TESTS_CAPACITY'));published=body.value;};
 const state={slots:[{state:'running',ciInvocation:{jobId:901}},{state:'running',lease:{lane:'I'}},{state:'free'},
  {state:'quarantined',lease:{ci:{jobId:902}}},{state:'free',ciInvocation:{jobId:903}},{state:'free',orphanRunners:[{}]}]};
 assert.equal(typeof controller.publishCapacity,'function');
 await controller.publishCapacity({api:f.api,policy,state,snapshot,healthy,now:123000,serverOccupancyObservedAt:124000});
 assert.deepEqual(JSON.parse(published),{observedAt:123000,slots:healthy?4:0,serverSlots:healthy?4:0,mutationFree:healthy?2:0,mutationAtLimit:false,serverRunning:healthy?3:0,serverWaiting:2,hostedRunning:2,hostedWaiting:4,
  serverOccupied:healthy?3:0,serverPromised:0,serverOccupancyObservedAt:124000});
});

test('capacity publication accounts for memory behind idle and occupied identifiers',async()=>{
 for(const [occupied,guestMiB,wantSlots,wantRunning] of [[0,16384,12,0],[6,16384,12,12],[7,6144,16,14]]){
  const state={memory:{slotHosts:[...Array(8).fill('host-a'),...Array(8).fill('host-b')],
   hostMiB:{'host-a':128000,'host-b':128000}},slots:Array.from({length:16},(_,id)=>({id,
    state:id%8<occupied?'running':'free',lease:id%8<occupied?{guestMemoryMiB:guestMiB}:null}))};
  let published,value='';
  const api={get:async()=>({value}),patch:async(_path,body)=>{value=body.value;published=JSON.parse(value);}};
  await controller.publishCapacity({api,policy,state,snapshot:new Map(),healthy:true,now:123000,serverOccupancyObservedAt:124000});
  assert.equal(published.slots,wantSlots);assert.equal(published.serverRunning,wantRunning);
 }
});
test('publishes the last fitting slot as busy only while its admission is promised',async()=>{
 const state={memory:memoryBudget,slots:Array.from({length:16},(_,id)=>{
  const occupied=id<7 || id>=8 && id<14;
  return {id,state:occupied?'running':'free',lease:occupied?{guestMemoryMiB:13312}:null};
 })};
 const f=fixture(),job=f.jobs[0],snapshot=new Map([[f.run.id,{jobs:[job]}]]);
 let value='';
 const api={get:async()=>({value}),patch:async(_path,body)=>{value=body.value;}};
 const promise={slot:14,jobId:job.id,guestMemoryMiB:14336};
 const publish=async(pending,healthy=true,ledger=state)=>{
  await controller.publishCapacity({api,policy,state:ledger,snapshot,healthy,now:123000,serverOccupancyObservedAt:124000,pending});
  const {slots,serverRunning,serverWaiting}=JSON.parse(value);
  return {slots,serverRunning,serverWaiting};
 };
 assert.deepEqual(await publish([promise]),{slots:14,serverRunning:14,serverWaiting:0});
 const {serverOccupied,serverPromised,serverOccupancyObservedAt,serverRunning}=JSON.parse(value);
 assert.deepEqual({serverOccupied,serverPromised,serverOccupancyObservedAt},
  {serverOccupied:13,serverPromised:1,serverOccupancyObservedAt:124000});
 assert.equal(serverOccupied+serverPromised,serverRunning);
 assert.deepEqual(await publish([]),{slots:14,serverRunning:13,serverWaiting:1});
 for(const unavailable of [false,[]])
  assert.deepEqual(await publish([promise],unavailable),{slots:0,serverRunning:0,serverWaiting:1});
 const healthy=state.slots.map(slot=>slot.id).filter(id=>id!==14);
 assert.deepEqual(await publish([promise],healthy),{slots:14,serverRunning:13,serverWaiting:1});
 const busySlots=state.slots.filter(slot=>slot.state==='running').map(slot=>slot.id);
 assert.deepEqual(await publish([{...promise,slot:undefined}],busySlots,{slots:state.slots}),
  {slots:13,serverRunning:13,serverWaiting:1});
});
test('a held publication offers no slots and reports the usable pool and its promise',async()=>{
 const state={memory:memoryBudget,slots:Array.from({length:16},(_,id)=>{
  const occupied=id<7 || id>=8 && id<14;
  return {id,state:occupied?'running':'free',lease:occupied?{guestMemoryMiB:13312}:null};
 })};
 const f=fixture(),[promised,queued]=f.jobs,snapshot=new Map([[f.run.id,{jobs:[promised,queued]}]]);
 let value='';
 const api={get:async()=>({value}),patch:async(_path,body)=>{value=body.value;}};
 const publish=async held=>{
  await controller.publishCapacity({api,policy,state,snapshot,healthy:true,held,now:123000,serverOccupancyObservedAt:124000,
   pending:[{slot:14,jobId:promised.id,guestMemoryMiB:14336}]});
  return JSON.parse(value);
 };
 const open=await publish(false),held=await publish(true);
 assert.deepEqual(held,{observedAt:123000,slots:0,serverSlots:14,mutationFree:0,mutationAtLimit:false,serverRunning:14,serverWaiting:1,hostedRunning:0,hostedWaiting:0,
  serverOccupied:13,serverPromised:1,serverOccupancyObservedAt:124000});
 assert.deepEqual({...held,slots:open.slots,mutationFree:7},open);
});
for(const action of ['overflow','recover'])for(const [name,status,runner,blocked,conclusion,recovery] of [
 ['bundle-smoke','in_progress',7,true,undefined,'cancel'],['bundle-smoke','queued',7,true,undefined,'cancel'],
 ['bundle-smoke','in_progress',0,true,undefined,'force-cancel'],['server-queue-watchdog','in_progress',7,false,undefined,'cancel'],
 ['server-queue-watchdog-copy','in_progress',7,true,undefined,'cancel'],['changes','completed',7,false,'success','force-cancel'],
 ['changes','completed',7,true,'failure','force-cancel'],['bundle-smoke','completed',7,true,'success','force-cancel']
])test(`${action==='overflow'?'overflow protects useful work':'recovery retains its owned intent'}: ${name} ${status} runner ${runner}`,async()=>{
 const f=fixture(),ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0],get=f.api.get,posts=[];
 f.jobs.push({...f.jobs[0],id:999,name,status,conclusion,runner_id:runner,labels:['ubuntu-latest']});
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.post=async path=>{posts.push(path);};
 const api=routingVariables(f.api);
 if(action==='overflow')await controller.overflowOrdinary({local:f.local,api,policy,ci});
 else{
  await api.patch('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_HOSTED_ATTEMPTS',{name:'DISPOSABLE_TESTS_HOSTED_ATTEMPTS',value:'{"789":2}'});
  await controller.recoverHostedAttempts({api,policy});
 }
 assert.deepEqual(posts,action==='recover'?['/repos/fixture/waitron/actions/runs/789/'+recovery]:blocked?[]:['/repos/fixture/waitron/actions/runs/789/cancel']);
 assert.deepEqual(await controller.hostedAttempts({api,policy}),action==='recover'||!blocked?{789:2}:{});
});
for(const conclusion of ['success','failure'])for(const name of ['bundle-smoke','ci','ci-copy'])for(const action of ['completed recovery','failed-guest fallback','owned cancellation'])test(`${action} checks completed ${name} with ${conclusion}`,async()=>{
 const f=fixture(),ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0],get=f.api.get,posts=[];
 if(action!=='failed-guest fallback'){Object.assign(f.run,{status:'completed',conclusion:'cancelled'});for(const job of f.jobs)Object.assign(job,{status:'completed',conclusion:'cancelled',runner_id:0});}
 f.jobs.push({...f.jobs[0],id:999,name,status:'completed',conclusion,runner_id:7,labels:['ubuntu-latest']});
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.post=async path=>{posts.push(path);if(path.endsWith('/cancel')){f.run.status='completed';f.run.conclusion='cancelled';}};
 const api=routingVariables(f.api),allowed=action==='completed recovery'||name==='ci'&&action!=='failed-guest fallback';
 if(action==='completed recovery'){
  await api.patch('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_HOSTED_ATTEMPTS',{name:'DISPOSABLE_TESTS_HOSTED_ATTEMPTS',value:'{"789":2}'});
  await controller.recoverHostedAttempts({api,policy});
 }else assert.equal((await controller.fallbackOrdinary({api,policy,ci,automatic:true,leases:{inspect:()=>({ciInvocation:{ordinaryStage:action==='owned cancellation'?'cancel-requested':'admitted',runId:789,attempt:1,jobId:901}}),setInvocation:()=>{}}})).retry,allowed);
 assert.deepEqual(posts,allowed?['/repos/fixture/waitron/actions/runs/789/rerun']:[]);assert.deepEqual(await controller.hostedAttempts({api,policy}),allowed?{789:2}:{});
});
for(const action of ['overflow','fallback','recovery'])test(`automatic ${action} never moves a later attempt a second time`,async()=>{
 const f=fixture(),get=f.api.get,posts=[];f.run.run_attempt=2;
 for(const job of f.jobs){job.run_attempt=2;job.labels=job.labels.map(label=>label.replace('-789-1-','-789-2-'));}
 const ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);f.api.post=async path=>posts.push(path);
 const api=routingVariables(f.api);
 if(action==='overflow')await controller.overflowOrdinary({local:f.local,api,policy,ci});
 else if(action==='fallback')await controller.fallbackOrdinary({api,policy,ci,automatic:true});
 else {await api.patch('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_HOSTED_ATTEMPTS',{name:'DISPOSABLE_TESTS_HOSTED_ATTEMPTS',value:'{"789":3}'});await controller.recoverHostedAttempts({api,policy});}
 assert.deepEqual(posts,[]);assert.deepEqual(await controller.hostedAttempts({api,policy}),{});
});

for(const action of ['overflow','fallback'])test(`${action} preserves a hosted assignment arriving after the marker was written`,async()=>{
 const f=fixture(),ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0],get=f.api.get;
 const api=routingVariables(f.api);
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 const observed=new Proxy(api,{get(target,key){if(key==='patch')return async(path,body)=>{const result=await target.patch(path,body);if(JSON.parse(body.value)['789'])f.jobs.push({...f.jobs[0],id:999,name:'bundle-smoke',status:'queued',runner_id:7,labels:['ubuntu-latest']});return result;};return Reflect.get(target,key);}});
 f.api.post=async()=>assert.fail('The new hosted assignment must survive');
 if(action==='overflow')await controller.overflowOrdinary({local:f.local,api:observed,policy,ci});
 else await controller.fallbackOrdinary({api:observed,policy,ci,automatic:true,leases:{inspect:()=>({ciInvocation:{ordinaryStage:'admitted',runId:789,attempt:1,jobId:901}}),setInvocation:()=>{}}});
 assert.deepEqual(await controller.hostedAttempts({api,policy}),{});
});
for(const cleanupFailure of [false,true])test(`a handled final read failure ${cleanupFailure?'reports both read and retirement failures':'retires provisional intent before a hosted sibling starts'}`,async t=>{
 const f=fixture(),get=f.api.get,api=routingVariables(f.api),ci=(await controller.findAutomatic({api,policy,limit:1}))[0],posts=[];
 let marked=false,failed=false;const errors=[];t.mock.method(console,'error',line=>errors.push(JSON.parse(line)));
 f.api.get=async path=>{
  if(path.endsWith('/pulls/12')&&marked&&!failed){failed=true;throw Object.assign(new Error('Final PR read HTTP 502'),{status:502});}
  return path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 };
 const observed=new Proxy(api,{get(target,key){if(key==='patch')return async(path,body)=>{if(cleanupFailure&&marked)throw Object.assign(new Error('Retirement HTTP 502'),{status:502});await target.patch(path,body);marked=Boolean(JSON.parse(body.value)['789']);};return Reflect.get(target,key);}});
 f.api.post=async path=>posts.push(path);
 const moving=controller.overflowOrdinary({local:f.local,api:observed,policy,ci});
 if(cleanupFailure){
  await assert.rejects(moving,/Retirement HTTP 502/);assert.deepEqual(await controller.hostedAttempts({api,policy}),{789:2});
  assert.ok(errors.some(row=>row.runId===789&&row.error==='Final PR read HTTP 502'));return;
 }
 await assert.rejects(moving,/Final PR read HTTP 502/);
 assert.equal(failed,true);assert.deepEqual(await controller.hostedAttempts({api,policy}),{});
 f.jobs.push({...f.jobs[0],id:999,name:'bundle-smoke',status:'in_progress',runner_id:7,labels:['ubuntu-latest']});
 await controller.recoverHostedAttempts({api:observed,policy});
 assert.deepEqual(posts,[]);
 assert.deepEqual((await controller.findAutomatic({api,policy,limit:1,hosted:await controller.hostedAttempts({api,policy})})).map(ci=>ci.jobId),[901]);
});
test('automatic pickup admits each routed shard on the current same-repository PR without a chosen head',async()=>{
 const {api}=fixture();assert.equal(typeof controller.findAutomatic,'function');
 const jobs=await controller.findAutomatic({api:routingVariables(api),policy,limit:6});
 assert.deepEqual(jobs.map(j=>[j.jobId,j.jobKey]),[[901,'test-server-24'],[902,'test-heavy-3'],[903,'test-till-7'],[904,'test-ui-1'],[905,'test-dashboard-4']]);
 assert.ok(jobs.every(j=>j.sourceSha===head && j.runId===789 && j.attempt===1));
});
for(const [reason,links,changes] of [
 ['pr-link-missing',undefined,{}],['pr-link-missing',[],{}],
 ['pr-link-ambiguous',[{number:12},{number:13}],{}],
 ['pr-not-open',[{number:12}],{state:'closed',head:{sha:'5'.repeat(40),repo:{id:999}},base:{repo:{id:999}}}],
 ['pr-head-mismatch',[{number:12}],{head:{sha:'5'.repeat(40),repo:{id:999}},base:{repo:{id:999}}}],
 ['pr-head-repo-mismatch',[{number:12}],{head:{sha:head,repo:{id:999}},base:{repo:{id:999}}}],
 ['pr-base-repo-mismatch',[{number:12}],{base:{repo:{id:999}}}]
])test(`automatic PR skip diagnostics: ${reason}, links=${links?.length}`,async t=>{
 const f=fixture(),get=f.api.get,records=[];t.mock.method(console,'error',line=>records.push(JSON.parse(line)));
 const pull={...await get('/repos/fixture/waitron/pulls/12'),...changes,title:'private title',user:{login:'private user'}};
 f.run.pull_requests=links;
 const good={...f.run,id:790,pull_requests:[{number:13}]};
 const job={...f.jobs[0],id:911,run_id:790,labels:['self-hosted','dt-123-790-1-test-server-24']};
 f.jobs[2].runner_id=42;f.jobs[3].labels=['ubuntu-latest'];f.jobs[4].name='unsupported';
 f.jobs.push({...f.jobs[0],id:906});
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?'))return {total_count:path.includes('status=queued')?0:2,workflow_runs:path.includes('status=queued')?[]:[f.run,good]};
  if(path.endsWith('/pulls/12'))return pull;
  if(path.endsWith('/pulls/13'))return {...await get('/repos/fixture/waitron/pulls/12'),number:13};
  if(path.endsWith('/actions/runs/790'))return good;
  if(path.includes('/runs/790/attempts/1/jobs?'))return {total_count:1,jobs:[job]};
  return get(path,options);
 };
 const selected=await controller.findAutomatic({api:f.api,policy,limit:6,exclude:new Set([906]),onRefused:()=>assert.fail('A PR skip must not start fallback')});
 assert.deepEqual(selected.map(ci=>[ci.runId,ci.jobId]),[[790,911]]);
 assert.deepEqual(records,[901,902].map(jobId=>({event:'automatic-ci-skipped',repository:'fixture/waitron',runId:789,attempt:1,jobId,reason})));
});
for(const fault of ['http','identity','abort'])test(`automatic PR skip diagnostics: inventory ${fault}`,async t=>{
 const f=fixture(),get=f.api.get,records=[],abort=new AbortController();t.mock.method(console,'error',line=>records.push(JSON.parse(line)));
 const good={...f.run,id:790},job={...f.jobs[0],id:911,run_id:790,labels:['self-hosted','dt-123-790-1-test-server-24']};
 f.run.pull_requests=[];
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?'))return {total_count:path.includes('status=queued')?0:2,workflow_runs:path.includes('status=queued')?[]:[f.run,good]};
  if(path.includes('/runs/789/attempts/1/jobs?')){
   if(fault==='identity')return {total_count:1,jobs:[{...f.jobs[0],run_id:999}]};
   if(fault==='abort')abort.abort(new Error('Diagnostic cancelled'));
   throw Object.assign(new Error('private API body'),{status:403});
  }
  if(path.endsWith('/actions/runs/790'))return good;
  if(path.includes('/runs/790/attempts/1/jobs?'))return {total_count:1,jobs:[job]};
  return get(path,options);
 };
 const selected=controller.findAutomatic({api:f.api,policy,limit:6,signal:abort.signal,budgetSignal:AbortSignal.timeout(1000),onRefused:()=>assert.fail('A diagnostic failure must not start fallback')});
 if(fault==='abort'){await assert.rejects(selected,/Diagnostic cancelled/);assert.deepEqual(records,[]);}
 else{
  assert.deepEqual((await selected).map(ci=>[ci.runId,ci.jobId]),[[790,911]]);
  assert.deepEqual(records,[{event:'automatic-ci-skipped',repository:'fixture/waitron',runId:789,attempt:1,reason:'pr-link-missing',jobs:'unavailable'}]);
 }
});
test('automatic PR skip diagnostics preserve selected jobs when the pass budget expires',async t=>{
 const f=fixture(),get=f.api.get,records=[];t.mock.method(console,'error',line=>records.push(JSON.parse(line)));
 const good={...f.run,id:790},job={...f.jobs[0],id:911,run_id:790,labels:['self-hosted','dt-123-790-1-test-server-24']};
 f.run.pull_requests=[];let selectedBeforeDiagnostic=false;
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?'))return {total_count:path.includes('status=queued')?0:2,workflow_runs:path.includes('status=queued')?[]:[f.run,good]};
  if(path.includes('/runs/789/attempts/1/jobs?')){
   assert.ok(selectedBeforeDiagnostic,'Valid selection must precede the extra diagnostic read');
   await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,1000);options.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(options.signal.reason);},{once:true});});
  }
  if(path.endsWith('/actions/runs/790'))return good;
  if(path.includes('/runs/790/attempts/1/jobs?'))return {total_count:1,jobs:[job]};
  if(path.endsWith('/commits/'+head))selectedBeforeDiagnostic=true;
  return get(path,options);
 };
 const selected=await controller.findAutomatic({api:f.api,policy,limit:1,budgetSignal:AbortSignal.timeout(100)});
 assert.deepEqual(selected.map(ci=>[ci.runId,ci.jobId]),[[790,911]]);
 assert.deepEqual(records,[{event:'automatic-ci-diagnostic-budget',message:'skip reasons not read: pass budget'}]);
});
test('an incomplete run inventory does not hold free capacity behind a still-running sibling',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs');
 const {automaticTick}=await import('./control.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-inventory-'),root=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(root,async()=>{new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:2,bootstrap:true});},{bootstrap:true});
 const f=fixture(),get=f.api.get,first=f.jobs[0],second=f.jobs[1],third=f.jobs[2],originalNow=Date.now;let scans=0,release,inventoryFailures=0,elapsed=0;
 Date.now=()=>originalNow()+elapsed;t.after(()=>{Date.now=originalNow;});
 const held=new Promise(resolve=>release=resolve),ids=[],waits=[];
 const timeout=setTimeout(release,500);t.after(()=>clearTimeout(timeout));
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.includes('/actions/runs?') && path.includes('status=queued')){
   // The third job is listed only once the cached job list is over a minute old.
   scans++;if(ids.includes(902) && inventoryFailures++<3){elapsed=61000;return {total_count:1,workflow_runs:[]};}
  }
  if(path.includes('/jobs?'))return {total_count:inventoryFailures<3?2:3,jobs:inventoryFailures<3?[first,second]:[first,second,third]};
  return get(path);
 };
 let failure;
 try{await automaticTick({configuration:'/fixture/config.json',config:{version:2,mode:'manual-slots',state:root,hostGeneration:'test',slots:2,ci:policy},
  api:routingVariables(f.api),transport:{healthy:async()=>true},wait:async ms=>{waits.push(ms);},runWorker:async ci=>{ids.push(ci.jobId);if(ci.jobId===901)await held;else if(ci.jobId===903)release();return {code:0};}});}
 catch(error){failure=error;}
 assert.equal(failure,undefined);assert.deepEqual(ids,[901,902,903]);assert.ok(waits.includes(30000));
});
test('a short queued run list still admits jobs found in recent runs without publishing capacity',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,admitted=[];
 const listed={...f.run,id:788,workflow_id:999,status:'queued'};
 f.run.status='queued';
 f.jobs.splice(1);
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.includes('/actions/runs?')){
   if(path.includes('status=queued'))return {total_count:2,workflow_runs:[listed]};
   if(path.includes('status=in_progress'))return {total_count:0,workflow_runs:[]};
   return {total_count:2,workflow_runs:[f.run,listed]};
  }
  if(path.includes('/runs/788/attempts/1/jobs?'))return {total_count:0,jobs:[]};
  return get(path);
 };
 const api=routingVariables(f.api);
 await automaticTick({configuration:'/fixture/config',config,api,transport:{healthy:async()=>true},
  runWorker:async ci=>{admitted.push([ci.runId,ci.jobId]);return {code:0};}});
 assert.deepEqual(admitted,[[789,901]]);
 assert.equal((await api.get('/DISPOSABLE_TESTS_CAPACITY')).value,'');
});
for(const change of ['fork','retry','assigned','hosted','unsupported','stale'])test(`automatic pickup leaves ${change} jobs alone`,async()=>{
 const f=fixture();
 if(change==='fork')f.run.head_repository.id=999;
 if(change==='retry')f.run.run_attempt=2;
 if(change==='stale')f.run.head_sha='5'.repeat(40);
 if(change==='assigned')f.jobs.forEach(j=>j.runner_id=42);
 if(change==='hosted')f.jobs.forEach(j=>j.labels=['ubuntu-latest']);
 if(change==='unsupported')f.jobs.forEach(j=>{j.name='test-setup (1)';j.labels=['self-hosted','dt-123-789-1-test-setup-1'];});
 assert.deepEqual(await controller.findAutomatic({api:routingVariables(f.api),policy,limit:6}),[]);
});
test('automatic pickup accepts same-repository workflow edits without an execution pin',async()=>{
 const f=fixture(),get=f.api.get,changed='changed same-repository workflow';
 f.api.get=async path=>path.includes('/contents/')?{encoding:'base64',content:Buffer.from(changed).toString('base64')}:get(path);
 f.run.referenced_workflows=[];
 const jobs=await controller.findAutomatic({api:routingVariables(f.api),policy,limit:6});
 assert.deepEqual(jobs.map(ci=>ci.jobId),[901,902,903,904,905]);
 assert.ok(jobs.every(ci=>ci.workflowDigest===createHash('sha256').update(changed).digest('hex')));
});
test('automatic pickup never starts beyond the free-slot count',async()=>{
 const f=fixture();assert.deepEqual((await controller.findAutomatic({api:routingVariables(f.api),policy,limit:2})).map(j=>j.jobId),[901,902]);
 assert.deepEqual(await controller.findAutomatic({api:{get:async()=>assert.fail('Full pool must not poll GitHub')},policy,limit:0}),[]);
});

test('automatic pickup leaves a predecessor marked for its hosted retry unclaimed',async()=>{
 const f=fixture();
 assert.deepEqual(await controller.findAutomatic({api:f.api,policy,limit:6,hosted:{789:2}}),[]);
});

test('a controller tick leaves a marked predecessor unclaimed while cancellation waits',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,served=[],posts=[];
 routingStores.set(f.api,{value:'{"789":2}'});const api=routingVariables(f.api);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 f.api.post=async path=>{posts.push(path);throw Object.assign(new Error('Cancellation temporarily unavailable'),{status:503});};
 await automaticTick({configuration:'/fixture/config',config,api,transport:{healthy:async()=>true},runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/force-cancel']);
 assert.deepEqual(served,[]);assert.equal((await api.get('/DISPOSABLE_TESTS_HOSTED_ATTEMPTS')).value,'{"789":2}');
});

test('automatic pickup serves older waiting PR runs before newer runs fill the pool',async()=>{
 const f=fixture(),get=f.api.get;
 f.run.created_at='2026-11-07T23:00:00Z';
 const newer={...f.run,id:790,created_at:'2026-11-07T23:10:00Z'};
 const jobs=f.jobs.map(job=>({...job,id:job.id+10,run_id:790,labels:job.labels.map(label=>label.replace('-789-','-790-'))}));
 f.api.get=async path=>path.includes('/runs?')?{total_count:path.includes('status=queued')?0:2,workflow_runs:path.includes('status=queued')?[]:[newer,f.run]}:
  path.endsWith('/actions/runs/790')?newer:path.includes('/runs/790/attempts/1/jobs?')?{total_count:jobs.length,jobs}:get(path);
 assert.deepEqual((await controller.findAutomatic({api:routingVariables(f.api),policy,limit:1})).map(ci=>[ci.runId,ci.jobId]),[[789,901]]);
});

test('automatic recovery retains cancellation intent when the job stops before its workflow settles',async()=>{
 const {api}=fixture();let stage='admitted',cancelled=false,reruns=0;
 const ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901,jobKey:'test-server-24',workflowPath:policy.workflowPath,workflowDigest:policy.workflowDigest,event:'pull_request',sourceTree:'4'.repeat(40)};
 const get=api.get;let jobReads=0;api.get=async path=>path.endsWith('/actions/jobs/901')?(++jobReads>1 && (cancelled=true),{id:901,run_id:789,run_attempt:1,head_sha:head,name:'test-server (24)',status:cancelled?'completed':'queued',conclusion:cancelled?'cancelled':null}):path.endsWith('/actions/runs/789')?{...(await get(path)),status:'in_progress'}:get(path);
 api.patch=async()=>assert.fail('A single failure must leave automatic routing on');
 api.post=async path=>{if(path.endsWith('/cancel'))cancelled=true;else{reruns++;assert.ok(path.endsWith('/rerun'));}};
 const leases={inspect:()=>({ciInvocation:{ordinaryStage:stage,runId:789,attempt:1,jobId:901}}),setInvocation:v=>{stage=v.ordinaryStage;}};
 // The job has stopped but the workflow's summary has not yet settled.
 const result=await controller.fallbackOrdinary({api:routingVariables(api),policy,ci,leases,automatic:true,wait:async()=>{}});
 assert.equal(cancelled,true);assert.equal(stage,'cancel-requested');assert.equal(reruns,0);assert.equal(result.pending,true);
});

test('one automatic recovery retries the completed old attempt without switching all PRs hosted',async()=>{
 const f=fixture();let reruns=0;
 const api={get:async path=>path.endsWith('/actions/jobs/901')?{id:901,name:'test-server (24)',run_id:789,run_attempt:1,head_sha:head,status:'completed',conclusion:'cancelled'}:path.endsWith('/actions/runs/789')?{...f.run,status:'completed'}:f.api.get(path),post:async path=>{assert.ok(path.endsWith('/rerun'));reruns++;},patch:async()=>assert.fail('No global mode flip')};
 const leases={inspect:()=>({ciInvocation:{ordinaryStage:'cancel-requested',runId:789,attempt:1,jobId:901}})};
 const result=await controller.fallbackOrdinary({api:routingVariables(api),policy,ci:{repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901},leases,automatic:true});
 assert.equal(result.retry,true);assert.equal(reruns,1);
});

for(const refused of [false,true])test(`automatic pickup publishes the last promise while its worker is starting, refused=${refused}`,async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.jobs.splice(2);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const held=Promise.withResolvers(),signal=AbortSignal.timeout(10000);let published='';
 signal.addEventListener('abort',held.resolve,{once:true});
 routingStores.set(f.api,{
  value:'{}',get capacity(){return published;},set capacity(value){published=value;held.resolve();}
 });
 await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),
  transport:{healthy:async()=>true},signal,
  wait:async()=>{await held.promise;f.jobs[1].status='completed';},
  runWorker:async ci=>{
   if(ci.jobId===901){f.jobs[0].status='completed';return {code:0};}
   if(refused)return {code:75};
   await held.promise;
   return {code:0};
  }});
 const {serverRunning,serverWaiting,serverOccupied,serverPromised}=JSON.parse(published);
 assert.deepEqual({serverRunning,serverWaiting},{serverRunning:refused?0:1,serverWaiting:refused?1:0});
 assert.deepEqual({serverOccupied,serverPromised},{serverOccupied:0,serverPromised:refused?0:1});
});

test('automatic pickup fills free slots while an independent manual test keeps its slot',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs');
 const {automaticTick}=await import('./control.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-pool-'),root=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(root,async()=>{new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});},{bootstrap:true});
 for(let i=0;i<6;i++)await withKernelLock(root+'/slot-'+i,async()=>({code:0}),{bootstrap:true});
 const manual=new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,slot:0});
 const lease=manual.reserveLocal({lane:'I',turn:'manual-test',snapshot:'a'.repeat(64),argv:['true']}).lease;
 const f=fixture(),get=f.api.get;f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 let active=0,peak=0,release;const ready=new Promise(r=>release=r),ids=[];
 const result=await automaticTick({configuration:'/fixture/config.json',config:{state:root,hostGeneration:'test',slots:6,version:2,mode:'manual-slots',ci:policy},api:routingVariables(f.api),transport:{healthy:async()=>true},
 runWorker:async(ci)=>{ids.push(ci.jobId);active++;peak=Math.max(peak,active);if(active===5)release();await ready;active--;return {code:0};}});
 assert.deepEqual(ids,[901,902,903,904,905]);assert.equal(peak,5);assert.equal(result.served,5);
 const published=await routingVariables(f.api).get('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_CAPACITY');
 assert.ok(published.value,'The controller must publish its capacity');
 const {observedAt,serverOccupancyObservedAt,serverOccupied,serverPromised,...counts}=JSON.parse(published.value);
 assert.deepEqual(counts,{slots:6,serverSlots:6,mutationFree:3,mutationAtLimit:false,serverRunning:1,serverWaiting:5,hostedRunning:0,hostedWaiting:0});
 assert.equal(serverOccupied,1);assert.equal(serverPromised,0);
 assert.ok(Number.isSafeInteger(serverOccupancyObservedAt) && serverOccupancyObservedAt>=observedAt && serverOccupancyObservedAt<=Date.now());
 assert.equal(manual.inspect().slots[0].lease.resourceId,lease.resourceId);
 const pending=new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,slot:1});
 pending.setInvocation({nonce:'a'.repeat(32),sourceSha:head,workflowSha:head,route:'server',createdAt:Date.now(),runId:789,attempt:1,jobId:901,ordinaryStage:'cancel-requested'});
 const next=[];await automaticTick({configuration:'/fixture/config.json',config:{state:root,hostGeneration:'test',slots:6,version:2,mode:'manual-slots',ci:policy},api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async ci=>{next.push(ci.jobId);return {code:0};}});
 assert.deepEqual(next,[902,903,904,905],'A pending job must not be admitted again on a different slot');
 const {ciRequest}=await import('./ci-identity.mjs'),finished=new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,slot:2});
 const complete=(await controller.findAutomatic({api:routingVariables(f.api),policy,limit:6})).find(ci=>ci.jobId===905);
 const reserved=finished.reserveLocal(ciRequest('I',complete)).lease;finished.release(reserved,{resourceId:reserved.resourceId,absent:true});
 const after=[];await automaticTick({configuration:'/fixture/config.json',config:{state:root,hostGeneration:'test',slots:6,version:2,mode:'manual-slots',ci:policy},api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async ci=>{after.push(ci.jobId);return {code:0};}});
 assert.deepEqual(after,[902,903,904],'Completed turn history must prevent replay even if the API still says queued');
});

test('the installed recovery entry also polls automatic CI after reconciling its pool',async t=>{
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs');
 const {main}=await import('./manual.mjs'),{GithubApp}=await import('./github-app.mjs'),{CITransport}=await import('./transport.mjs');
 const healthy=CITransport.prototype.healthy;CITransport.prototype.healthy=async()=>true;t.after(()=>{CITransport.prototype.healthy=healthy;});
 const directory=mkdtempSync(tmpdir()+'/auto-entry-'),state=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(state,async()=>{new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});},{bootstrap:true});
 for(let i=0;i<6;i++)await withKernelLock(state+'/slot-'+i,async()=>({code:0}),{bootstrap:true});
 const config=directory+'/configuration.json';writeFileSync(config,JSON.stringify({version:2,mode:'manual-slots',slots:6,state,hostGeneration:'test',host:'fixture.invalid',recipe:'/opt/waitron-disposable-fixture',repository:directory,
 ci:{...policy,appEnv:directory+'/app.env',appKey:directory+'/app.pem'}}));
 let reads=0;const get=GithubApp.prototype.get;t.after(()=>{GithubApp.prototype.get=get;});
 let polling;
 GithubApp.prototype.get=async function(path){polling=this;if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:'{}'};if(path.includes('/runs?'))return {total_count:0,workflow_runs:[]};assert.ok(path.endsWith('DISPOSABLE_TESTS_HEAD'));reads++;return {value:''};};
 const result=await main([config,'--once']);assert.equal(result,0);assert.equal(reads,1);
 const payload=JSON.stringify('x'.repeat(70000));
 t.mock.method(globalThis,'fetch',async(url,{headers})=>headers['if-none-match']?
  new Response(null,{status:304}):new Response(payload,{headers:{etag:'"job"'}}));
 for(let i=0;i<92;i++)await polling.request('/jobs/'+i,{authorization:'fixture'});
 await polling.request('/jobs/0',{authorization:'fixture'});
 assert.equal(polling.notModified,1);
});

for(const obsolete of ['advanced','closed','unavailable'])test(`automatic recovery isolates an ${obsolete} PR without touching its new work`,async t=>{
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs');
 const {main}=await import('./manual.mjs'),{GithubApp}=await import('./github-app.mjs'),{CITransport}=await import('./transport.mjs');
 const healthy=CITransport.prototype.healthy;CITransport.prototype.healthy=async()=>true;t.after(()=>{CITransport.prototype.healthy=healthy;});
 const directory=mkdtempSync(tmpdir()+'/auto-stale-'),state=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(state,async()=>{new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});},{bootstrap:true});
 for(let i=0;i<6;i++)await withKernelLock(state+'/slot-'+i,async()=>({code:0}),{bootstrap:true});
 const leases=new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,slot:1});
 leases.setInvocation({nonce:'a'.repeat(32),sourceSha:head,workflowSha:head,route:'server',createdAt:Date.now(),runId:789,attempt:1,jobId:901,ordinaryStage:'cancel-requested'});
 const config=directory+'/configuration.json';writeFileSync(config,JSON.stringify({version:2,mode:'manual-slots',slots:6,state,hostGeneration:'test',host:'fixture.invalid',recipe:'/opt/waitron-disposable-fixture',repository:directory,ci:{...policy,appEnv:directory+'/app.env',appKey:directory+'/app.pem'}}));
 const originalGet=GithubApp.prototype.get,originalPost=GithubApp.prototype.post;t.after(()=>{GithubApp.prototype.get=originalGet;GithubApp.prototype.post=originalPost;});let selectionReads=0;
 const f=fixture();GithubApp.prototype.get=async path=>{if(path.includes('/runs?'))return {total_count:0,workflow_runs:[]};if(obsolete==='unavailable' && path.includes('/actions/jobs/'))throw new Error('Fixture API unavailable');return path.endsWith('DISPOSABLE_TESTS_HEAD')?(selectionReads++,{value:''}):path.includes('/actions/jobs/')?{id:901,name:'test-server (24)',run_id:789,run_attempt:1,head_sha:head,status:'completed',conclusion:'cancelled'}:path.endsWith('/pulls/12')?{number:12,state:obsolete==='closed'?'closed':'open',head:{sha:'5'.repeat(40),repo:{id:123}},base:{repo:{id:123}}}:{...f.run,status:'completed'};};
 GithubApp.prototype.post=async()=>assert.fail('Must never cancel or rerun obsolete work');
 assert.equal(await main([config,'--once']),0);assert.equal(await main([config,'--once']),0);
 assert.equal(selectionReads,2);assert.equal(leases.inspect().ciInvocation,undefined);
});

test('a PR with mismatched source evidence cannot stop another approved PR from using capacity',async()=>{
 const f=fixture(),get=f.api.get,otherHead='5'.repeat(40);
 const good={...f.run,id:790,head_sha:otherHead,pull_requests:[{number:13}],referenced_workflows:[{path:'fixture/waitron/.github/workflows/image-smoke.yml@'+execution,ref:'refs/pull/13/merge',sha:execution}]};
 const job={...f.jobs[0],id:911,run_id:790,head_sha:otherHead,labels:['self-hosted','dt-123-790-1-test-server-24']};
 f.api.get=async path=>{
  if(path.includes('/runs?'))return {total_count:path.includes('status=queued')?0:2,workflow_runs:path.includes('status=queued')?[]:[f.run,good]};
  if(path.endsWith('/actions/runs/790'))return good;
  if(path.includes('/runs/790/attempts/1/jobs?'))return {total_count:1,jobs:[job]};
  if(path.endsWith('/pulls/13'))return {number:13,state:'open',head:{sha:otherHead,repo:{id:123}},base:{repo:{id:123}}};
  if(path.endsWith('/commits/'+otherHead))return {sha:otherHead,commit:{tree:{sha:'4'.repeat(40)}}};
  if(path.endsWith('/commits/'+head))return {sha:'9'.repeat(40),commit:{tree:{sha:'4'.repeat(40)}}};
  return get(path);
 };
 const selected=await controller.findAutomatic({api:routingVariables(f.api),policy,limit:6});assert.deepEqual(selected.map(j=>j.jobId),[911]);
});


test('one pickup reads shared run evidence once before workers independently recheck admission',async()=>{
 const f=fixture(),get=f.api.get,reads=new Map();f.api.get=async path=>{reads.set(path,(reads.get(path)??0)+1);return get(path);};
 assert.equal((await controller.findAutomatic({api:routingVariables(f.api),policy,limit:6})).length,5);
 assert.equal(reads.get('/repos/fixture/waitron/actions/runs/789/attempts/1/jobs?per_page=30&page=1'),1);
 assert.equal(reads.get('/repos/fixture/waitron/actions/permissions/fork-pr-contributor-approval'),1);
});

test('two workers cannot record the same GitHub job on different slots',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs');
 const root=mkdtempSync(tmpdir()+'/auto-duplicate-');t.after(()=>rmSync(root,{recursive:true,force:true}));
 new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});
 const first=new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,slot:0}),second=new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,slot:1});
 const intent={nonce:'a'.repeat(32),sourceSha:head,workflowSha:head,route:'server',createdAt:Date.now(),runId:789,attempt:1,jobId:901,ordinaryStage:'admitted'};
 first.setInvocation(intent);
 assert.throws(()=>second.setInvocation({...intent,nonce:'b'.repeat(32)}),/job.*recorded/i);
 assert.equal(second.inspect().ciInvocation,undefined);assert.equal(first.inspect().ciInvocation.jobId,901);
 second.setInvocation({...intent,nonce:'b'.repeat(32),jobId:902});assert.equal(second.inspect().ciInvocation.jobId,902);
});

test('stopping automatic pickup lets its owned worker finish cleanup beyond the transport grace',async t=>{
 const {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {setTimeout:delay}=await import('node:timers/promises');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs'),{automaticTick}=await import('./control.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-stop-'),state=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(state,async()=>{new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});},{bootstrap:true});
 const node=process.execPath,worker=directory+'/worker',ready=directory+'/ready',cleaned=directory+'/cleaned';
 writeFileSync(worker,'#!'+node+'\n'+`const fs=require('fs');process.on('SIGTERM',()=>setTimeout(()=>{fs.writeFileSync(${JSON.stringify(cleaned)},'cleaned');process.exit(0)},2500));fs.writeFileSync(${JSON.stringify(ready)},'ready');setInterval(()=>{},1000);\n`,{mode:0o700});
 t.after(()=>{process.execPath=node;});process.execPath=worker;
 const f=fixture(),get=f.api.get;f.jobs.splice(1);f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const cancel=new AbortController();
 const running=automaticTick({configuration:'/fixture/config.json',config:{version:2,mode:'manual-slots',slots:6,state,hostGeneration:'test',ci:policy},api:routingVariables(f.api),transport:{healthy:async()=>true},signal:cancel.signal}).then(value=>({value}),error=>({error}));
 try{const end=Date.now()+5000;while(!existsSync(ready)){assert.ok(Date.now()<end,'Worker never started');await delay(20);}cancel.abort();const result=await running;
  assert.equal(readFileSync(cleaned,'utf8'),'cleaned');assert.match(result.error?.message??'',/abort/i);
 }finally{cancel.abort();await running;process.execPath=node;}
});


test('an automatic server failure requests exactly one cancellation and same-head hosted retry',async()=>{
 const f=fixture(),get=f.api.get;let cancelled=0,reruns=0,stage='admitted';
 const ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901,jobKey:'test-server-24',workflowPath:policy.workflowPath,workflowDigest:policy.workflowDigest,event:'pull_request',sourceTree:'4'.repeat(40)};
 f.api.get=async path=>path.endsWith('/actions/runs/789')?{...f.run,status:cancelled?'completed':'in_progress'}:path.endsWith('/actions/jobs/901')?{...f.jobs[0],status:cancelled?'completed':'queued',conclusion:cancelled?'cancelled':null}:get(path);
 f.api.post=async path=>{if(path.endsWith('/cancel')){assert.equal(stage,'cancel-requested');cancelled++;}else{assert.equal(path,'/repos/fixture/waitron/actions/runs/789/rerun');assert.equal(cancelled,1);reruns++;}};
 f.api.patch=async()=>assert.fail('Automatic routing must stay on');
 const leases={inspect:()=>({ciInvocation:{ordinaryStage:stage,runId:789,attempt:1,jobId:901}}),setInvocation:v=>{stage=v.ordinaryStage;}};
 const result=await controller.fallbackOrdinary({api:routingVariables(f.api),policy,ci,leases,automatic:true,wait:async()=>{}});
 assert.equal(cancelled,1);assert.equal(reruns,1);assert.equal(result.retry,true);assert.equal(result.sourceSha,head);
});

test('the real CLI completes its automatic recovery import instead of exiting with unsettled await',async t=>{
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{spawnSync}=await import('node:child_process');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-cli-'),state=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(state,async()=>{new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});},{bootstrap:true});
 for(let i=0;i<6;i++)await withKernelLock(state+'/slot-'+i,async()=>({code:0}),{bootstrap:true});
 const config=directory+'/configuration.json';writeFileSync(config,JSON.stringify({version:2,mode:'manual-slots',slots:6,state,hostGeneration:'test',host:'fixture.invalid',recipe:'/opt/waitron-disposable-fixture',repository:directory,ci:{...policy,appEnv:directory+'/app.env',appKey:directory+'/app.pem'}}));
 const manual=new URL('./manual.mjs',import.meta.url),app=new URL('./github-app.mjs',import.meta.url),transport=new URL('./transport.mjs',import.meta.url);
 const program=`import assert from 'node:assert/strict';import {GithubApp} from ${JSON.stringify(app.href)};import {CITransport} from ${JSON.stringify(transport.href)};CITransport.prototype.healthy=async()=>true;GithubApp.prototype.get=async path=>{if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:'{}'};if(path.includes('/runs?'))return {total_count:0,workflow_runs:[]};assert.ok(path.endsWith('DISPOSABLE_TESTS_HEAD'));return {value:''}};process.argv=[process.execPath,${JSON.stringify(manual.pathname)},${JSON.stringify(config)},'--once'];await import(${JSON.stringify(manual.href)});console.log('CLI_FINISHED');`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',program],{encoding:'utf8',timeout:15000});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/CLI_FINISHED/);assert.doesNotMatch(result.stderr,/unsettled top-level await/);
});

test('an unhealthy or unreachable host selects hosted before polling or starting PR jobs',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{automaticTick}=await import('./control.mjs');
 for(const failure of ['unhealthy','unreachable']){
  const root=mkdtempSync(tmpdir()+'/auto-health-');t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {writeFileSync}=await import('node:fs');writeFileSync(root+'/mac-controller.lock','',{mode:0o600});
  const leases=new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});let mode='server',checks=0,writes=0;
  const api={get:async path=>{if(path.includes('/runs?'))return {total_count:0,workflow_runs:[]};assert.ok(path.endsWith('DISPOSABLE_TESTS_MODE') || path.endsWith('DISPOSABLE_TESTS_HEAD'),'Unexpected host health API read');return {value:path.endsWith('DISPOSABLE_TESTS_HEAD')?'':mode};},patch:async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_MODE'));assert.equal(body.value,'hosted');mode=body.value;writes++;},post:async()=>assert.fail('Must not cancel or rerun a workflow')};
  const result=await automaticTick({configuration:'/fixture/config.json',config:{version:2,mode:'manual-slots',slots:6,state:root,hostGeneration:'test',ci:policy},api:routingVariables(api),transport:{healthy:async()=>{checks++;if(failure==='unreachable')throw new Error('Host unreachable');return false;}},runWorker:async()=>assert.fail('Must not start a guest')});
  assert.equal(result.served,0);assert.equal(mode,'hosted');assert.equal(checks,1);assert.equal(writes,1);assert.ok(leases.inspect().slots.every(s=>s.state==='free' && !s.ciInvocation));
  const published=JSON.parse((await routingVariables(api).get('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_CAPACITY')).value||'{}');
  assert.equal(published.slots,0);assert.equal(published.serverRunning,0);
  for(let slot=0;slot<6;slot++)new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'full-'+slot,snapshot:'a'.repeat(64),argv:['true']});
  mode='server';await automaticTick({configuration:'/fixture/config.json',config:{version:2,mode:'manual-slots',slots:6,state:root,hostGeneration:'test',ci:policy},api:routingVariables(api),transport:{healthy:async()=>assert.fail('A full healthy pool is busy, not unavailable')}});
  assert.equal(mode,'server');assert.equal(writes,1);
 }
});

for(const race of ['none','assigned','assigned-later','changed-label','advanced'])test(`refused source stays queued through ${race} without running mismatched code`,async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs'),{automaticTick}=await import('./control.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-refused-'),state=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(state,async()=>{new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});},{bootstrap:true});
 for(let i=0;i<6;i++)await withKernelLock(state+'/slot-'+i,async()=>({code:0}),{bootstrap:true});
 const f=fixture();f.jobs.splice(1);let cancelled=false,reruns=0,jobReads=0,pullReads=0;const get=f.api.get;
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.endsWith('/commits/'+head))return {sha:'9'.repeat(40),commit:{tree:{sha:'4'.repeat(40)}}};
  if(path.endsWith('/actions/jobs/901')){jobReads++;return {...f.jobs[0],status:cancelled?'completed':'queued',conclusion:cancelled?'cancelled':null,...(race==='assigned' || race==='assigned-later' && jobReads>1?{runner_id:42}:{}),...(race==='changed-label'?{labels:['self-hosted','dt-123-789-1-test-heavy-3']}: {})};}
  if(path.endsWith('/pulls/12') && race==='advanced' && pullReads++)return {number:12,state:'open',head:{sha:'5'.repeat(40),repo:{id:123}},base:{repo:{id:123}}};
  if(path.endsWith('/actions/runs/789'))return {...f.run,status:cancelled?'completed':'in_progress'};
  return get(path);
 };
 f.api.post=async path=>{if(path.endsWith('/cancel'))cancelled=true;else if(path.endsWith('/rerun'))reruns++;else assert.fail(path);};
 f.api.patch=async()=>assert.fail('A refused source must not disable routing for other approved PRs');
 await automaticTick({configuration:'/fixture/config.json',config:{version:2,mode:'manual-slots',slots:6,state,hostGeneration:'test',ci:policy},api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async()=>assert.fail('Mismatched source must never execute on the server')});
 assert.equal(reruns,0,'Refused source remains queued for a person to diagnose');assert.equal(cancelled,false);
 const ledger=new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6}).inspect();
 assert.ok(ledger.slots.every(s=>s.state==='free' && !s.ciInvocation));
});

test('recovery of a refused intent preserves a job assigned after its previous API failure',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs'),{reconcileManual}=await import('./manual.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-refused-recovery-'),state=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(state,async()=>{new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,bootstrap:true});},{bootstrap:true});
 for(let i=0;i<6;i++)await withKernelLock(state+'/slot-'+i,async()=>({code:0}),{bootstrap:true});
 const leases=new LocalLeases(state+'/ledger',{hostGeneration:'test',slots:6,slot:1});
 leases.setInvocation({nonce:'a'.repeat(32),sourceSha:head,workflowSha:head,route:'server',createdAt:Date.now(),runId:789,attempt:1,jobId:901,ordinaryStage:'refused'});
 const f=fixture(),get=f.api.get;f.api.get=async path=>path.endsWith('/actions/jobs/901')?{...f.jobs[0],status:'in_progress',runner_id:42}:get(path);
 f.api.post=async()=>assert.fail('An assigned job must survive recovery without cancellation or rerun');
 const result=await reconcileManual({state,hostGeneration:'test',slots:6,slot:1,transport:{destroy:async()=>assert.fail('A refused job has no guest to remove')},ci:policy,api:routingVariables(f.api)});
 assert.equal(result.code,0);assert.equal(leases.inspect().ciInvocation,undefined);assert.equal(leases.inspect().slots[0].state,'free');
});

async function refusalPool(t,memory){
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-refusal-'),state=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const slots=memory?16:6;
 await withKernelLock(state,async()=>{new LocalLeases(state+'/ledger',{hostGeneration:'test',slots,bootstrap:true,memory});},{bootstrap:true});
 for(let i=0;i<slots;i++)await withKernelLock(state+'/slot-'+i,async()=>({code:0}),{bootstrap:true});
 return {version:2,mode:'manual-slots',slots,state,hostGeneration:'test',ci:policy,
  ...(memory?{slotHosts:memory.slotHosts,hostMemoryMiB:memory.hostMiB}:{})};
}

test('memory-full hosts move untouched work even with unused identifiers',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t,memoryBudget),f=fixture(),get=f.api.get,actions=[],served=[];
 for(const slot of [0,1,2,3,4,5,8,9,10,11,12,13])new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:16,slot})
  .reserveLocal({lane:'I',turn:'large-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.post=async path=>actions.push(path.split('/').at(-1));
 await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),
  transport:{healthySlots:async()=>Array.from({length:16},(_,i)=>i),healthy:async()=>true},
  runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.deepEqual(served,[]);assert.deepEqual(actions,['cancel']);
});

test('pending worker starts share the host memory budget before leases appear',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t,memoryBudget),f=fixture(),get=f.api.get;
 for(const slot of [0,1,2,3,4,8,9,10,11,12])new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:16,slot})
  .reserveLocal({lane:'I',turn:'large-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 const original=f.jobs[0],keys=['changes-1','test-identity-1','bundle-smoke-1','mutation-shared-aggregate-1','test-workforce-1','root-guards-1'];
 f.jobs.splice(0,f.jobs.length,...keys.map((key,i)=>({...original,id:901+i,name:key.slice(0,-2),labels:['self-hosted','dt-123-789-1-'+key]})));
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 let active=0,peak=0;
 const result=await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),
  transport:{healthySlots:async()=>Array.from({length:16},(_,i)=>i),healthy:async()=>true},runWorker:async()=>{
   active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;return {code:0};
  }});
 assert.equal(result.served,6);assert.equal(peak,4);
});

for(const unavailable of [false,true])test(`workers preserve older planned memory with newer small worker first, host refusal=${unavailable}`,{timeout:15000},async t=>{
 const {automaticTick,automaticJob}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const {ciRequest}=await import('./ci-identity.mjs'),{CITransport}=await import('./transport.mjs');
 const config=await refusalPool(t,memoryBudget),f=fixture(),get=f.api.get;
 Object.assign(config,{host:'host-a',recipe:'/opt/waitron-disposable-fixture'});
 const base=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 for(const slot of [0,1,2,3,4,8,9,10,11,12])new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:16,slot})
  .reserveLocal({lane:'I',turn:'large-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:16,slot:13}).reserveLocal(ciRequest('I',{...base,jobId:2500,jobKey:'test-identity-1'}));
 const original=f.jobs[0];f.jobs.splice(0,f.jobs.length,...[['typecheck','typecheck-1'],['mutation-shared-aggregate','mutation-shared-aggregate-1']].map(([name,key],i)=>
  ({...original,id:901+i,name,labels:['self-hosted','dt-123-789-1-'+key]})));
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.includes('/runners?')?{total_count:0,runners:[]}:get(path);
 const smallReserved=Promise.withResolvers(),largeChecked=Promise.withResolvers(),results=[];
 t.mock.method(CITransport.prototype,'healthySlots',async()=>Array.from({length:16},(_,i)=>i));
 t.mock.method(CITransport.prototype,'healthy',async function({guestMemoryMiB}){return !(unavailable&&this.slot>=8&&guestMemoryMiB===4096);});
 t.mock.method(CITransport.prototype,'transfer',async lease=>{
  if(lease.ci.jobId===902){smallReserved.resolve();await largeChecked.promise;}
  throw new Error('fixture ends after reservation');
 });
 t.mock.method(CITransport.prototype,'destroy',async()=>{});
 t.mock.method(CITransport.prototype,'inspect',async({resourceId})=>({resourceId,absent:true}));
 await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),
  transport:{healthySlots:async()=>Array.from({length:16},(_,i)=>i)},wait:async()=>{},runWorker:async(ci,admission)=>{
   if(ci.jobId===901)await smallReserved.promise;
   try{const result=await automaticJob({config,api:f.api,runId:789,jobId:ci.jobId,admission});results.push({jobId:ci.jobId,slot:result.lease?.slot,code:result.code});return result;}
   finally{if(ci.jobId===901)largeChecked.resolve();else smallReserved.resolve();}
  }});
 assert.deepEqual(results.find(r=>r.jobId===901),{jobId:901,slot:5,code:125});
 if(unavailable)assert.deepEqual(results.find(r=>r.jobId===902),{jobId:902,slot:undefined,code:75});
 else assert.deepEqual(results.find(r=>r.jobId===902),{jobId:902,slot:14,code:125});
});

test('an older large job keeps its place ahead of a later small job that fits',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t,memoryBudget),f=fixture(),get=f.api.get;
 const base=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0],original=f.jobs[0],held=[];
 for(const [i,slot] of [0,1,2,3,4,5,8,9,10,11,12,13].entries()){
  const identity={...base,jobId:2000+i,jobKey:'test-server-'+(i+1)};
  new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:16,slot}).reserveLocal(ciRequest('I',identity));
  held.push({...original,id:identity.jobId,name:`test-server (${i+1})`,status:'in_progress',runner_id:3000+i,
   labels:['self-hosted','dt-123-789-1-'+identity.jobKey]});
 }
 const queued=(id,name,key,age)=>({...original,id,name,created_at:new Date(Date.now()-age).toISOString(),
  labels:['self-hosted','dt-123-789-1-'+key]});
 f.jobs.splice(0,f.jobs.length,queued(902,'test-identity','test-identity-1',60000),queued(901,'typecheck','typecheck-1',120000),...held);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const served=[],actions=[];f.api.post=async path=>actions.push(path);
 await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),
  transport:{healthySlots:async()=>Array.from({length:16},(_,i)=>i),healthy:async()=>true},
  runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.deepEqual(served,[]);assert.deepEqual(actions,[]);assert.ok(f.jobs.slice(0,2).every(job=>job.status==='queued'));
});

for(const mode of ['fits','second','busy'])test(`execution checks actual host room before a memory reservation: ${mode}`,async t=>{
 const {automaticJob}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),{CITransport}=await import('./transport.mjs');
 const config=await refusalPool(t,memoryBudget),f=fixture(),get=f.api.get,probes=[];let transfers=0;
 Object.assign(config,{host:'host-a',recipe:'/opt/waitron-disposable-fixture'});
 f.jobs.splice(1);Object.assign(f.jobs[0],{name:'changes',labels:['self-hosted','dt-123-789-1-changes-1']});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.includes('/runners?')?{total_count:0,runners:[]}:get(path);
 t.mock.method(CITransport.prototype,'healthySlots',async()=>Array.from({length:16},(_,i)=>i));
 t.mock.method(CITransport.prototype,'healthy',async function({guestMemoryMiB}){
  if(guestMemoryMiB===undefined)return true;
  probes.push(guestMemoryMiB);return mode==='fits'||mode==='second'&&this.slot>=8;
 });
 t.mock.method(CITransport.prototype,'transfer',async()=>{transfers++;throw new Error('fixture transfer failed');});
 t.mock.method(CITransport.prototype,'destroy',async()=>{});
 t.mock.method(CITransport.prototype,'inspect',async({resourceId})=>({resourceId,absent:true}));
 const result=await automaticJob({config,api:f.api,runId:789,jobId:901});
 assert.deepEqual(probes,mode==='fits'?[6144]:[6144,6144],JSON.stringify({code:result.code,reason:result.reason,error:result.error}));
 if(mode==='busy'){
  assert.equal(result.code,75);assert.equal(transfers,0);
  const state=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:16}).inspect();
  assert.deepEqual(state.turns,{});assert.ok(state.slots.every(slot=>slot.state==='free'&&!slot.ciInvocation));
 }else{
  assert.equal(result.code,125);assert.match(result.error,/fixture transfer failed/);
  assert.equal(result.lease.slot,mode==='fits'?0:8);assert.equal(result.lease.guestMemoryMiB,6144);assert.equal(transfers,1);
 }
});

test('pickup leaves queued work alone when only the unhealthy server has free slots',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 config.slotHosts=['new.invalid','new.invalid','new.invalid','bench.invalid','bench.invalid','bench.invalid'];
 for(const slot of [3,4,5])new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot})
  .reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const served=[];
 const result=await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),
  transport:{healthy:async()=>true,healthySlots:async()=>[3,4,5]},runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.equal(result.served,0);assert.deepEqual(served,[]);
 assert.ok(f.jobs.every(job=>job.status==='queued'));
 const capacity=JSON.parse((await routingVariables(f.api).get('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_CAPACITY')).value);
 assert.equal(capacity.slots,3);assert.equal(capacity.serverRunning,3);
});

for(const available of [[],[3]])test(`automatic job rechecks healthy slots and reaches the selected server: ${available}`,async t=>{
 const {automaticJob}=await import('./control.mjs'),{CITransport}=await import('./transport.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 config.host='new.invalid';config.recipe='/opt/waitron-disposable-fixture';
 config.slotHosts=['new.invalid','new.invalid','new.invalid','bench.invalid','bench.invalid','bench.invalid'];
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.includes('/runners?')?{total_count:0,runners:[]}:get(path);
 const replacement={healthySlots:async()=>available,healthy:async function(){return this.slot===3;},
  transfer:async()=>{throw new Error('fixture transfer failed');},destroy:async()=>{},inspect:async({resourceId})=>({resourceId,absent:true})};
 for(const [name,method] of Object.entries(replacement)){
  const descriptor=Object.getOwnPropertyDescriptor(CITransport.prototype,name);
  t.after(()=>descriptor?Object.defineProperty(CITransport.prototype,name,descriptor):delete CITransport.prototype[name]);
  CITransport.prototype[name]=method;
 }
 const result=await automaticJob({config,api:f.api,runId:789,jobId:901});
 if(available.length){assert.equal(result.code,125);assert.match(result.error,/fixture transfer failed/);assert.equal(result.lease.slot,3);assert.equal(result.cleanup,'absent');}
 else assert.equal(result.code,75);
 assert.ok(f.jobs.every(job=>job.status==='queued'));
});

test('a full working pool keeps its occupied capacity when another guest cannot fit',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 config.slotHosts=['new.invalid','new.invalid','new.invalid','bench.invalid','bench.invalid','bench.invalid'];
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot})
  .reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 let mode='server';const api=routingVariables(f.api);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('DISPOSABLE_TESTS_MODE')?{value:mode}:get(path);
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_MODE'));mode=body.value;};
 const result=await automaticTick({configuration:'/fixture/config',config,api,transport:{healthySlots:async()=>[]},runWorker:async()=>assert.fail('The pool is full')});
 assert.deepEqual(result,{code:0,served:0});assert.equal(mode,'server');
 const capacity=JSON.parse((await api.get('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_CAPACITY')).value);
 assert.equal(capacity.slots,6);assert.equal(capacity.serverRunning,6);
});

for(const reason of ['busy-runner','quota','registration-5xx'])test(`pickup retries only its recorded ${reason} failure once, while other turns stay retired`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases,withAvailableSlot}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.jobs.splice(2);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const identities=await controller.findAutomatic({api:f.api,policy,limit:2});
 const failed=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot:0,now:()=>Date.now()-60000});
 for(const identity of identities){
  const lease=failed.reserveLocal(ciRequest('I',identity)).lease;
  failed.release(lease,{resourceId:lease.resourceId,absent:true});
  if(identity.jobId!==901)failed.forgetRunner(failed.inspect().orphanRunners.find(r=>r.ci.jobId===identity.jobId));
  if(identity.jobId===901){
   const result={code:125,cleanup:'absent',lease,error:reason==='quota'?'GitHub GET refused (403)':reason==='registration-5xx'?'GitHub POST refused (500)':'CI runner assignment is busy elsewhere'};
   if(reason==='busy-runner')failed.recordBusyRunnerFailure(result);else failed.recordCIRetryFailure(result,reason==='quota'?Date.now()-1:'registration-5xx');
  }
 }
 const admitted=[];
 const options={configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:ci=>withAvailableSlot(config,async({leases})=>{
  const reserved=leases.reserveLocal(ciRequest('I',ci));assert.equal(reserved.code,0);
  admitted.push(ci.jobId);leases.release(reserved.lease,{resourceId:reserved.lease.resourceId,absent:true});
  leases.forgetRunner(leases.inspect().orphanRunners[0]);return {code:0};
 })};
 assert.equal((await automaticTick(options)).served,0,'pickup must wait for the previous runner cleanup');
 failed.forgetRunner(failed.inspect().orphanRunners.find(r=>r.ci.jobId===901));
 await automaticTick(options);await automaticTick(options);
 assert.deepEqual(admitted,[901]);
 const state=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6}).inspect();
 assert.equal(Object.keys(state.turns).length,2);assert.equal(state.turns['I:ci-789-1-901'][reason==='quota'?'admissionQuotaRetried':reason==='registration-5xx'?'registration5xxRetried':'busyRunnerRetried'],true);
 assert.equal(state.turns['I:ci-789-1-902'].busyRunnerRetried,undefined);
});

test('pickup does not reselect a retry while its first worker awaits admission',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases,withAvailableSlot}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;f.jobs.splice(2);
 const identity=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 const failed=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot:0,now:()=>Date.now()-60000});
 const lease=failed.reserveLocal(ciRequest('I',identity)).lease;
 failed.release(lease,{resourceId:lease.resourceId,absent:true});failed.forgetRunner(failed.inspect().orphanRunners[0]);
 failed.recordBusyRunnerFailure({code:125,cleanup:'absent',lease,error:'CI runner assignment is busy elsewhere'});
 let release,passes=0,retryWorkers=0;
 const awaitingAdmission=new Promise(resolve=>{release=resolve;});
 f.api.get=async path=>{
  if(path.includes('/actions/runs?status=queued') && ++passes===2)release();
  return path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 };
 const result=await automaticTick({configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async ci=>{
  if(ci.jobId!==901)return {code:0};
  retryWorkers++;await awaitingAdmission;
  return withAvailableSlot(config,async({leases})=>{
   const reserved=leases.reserveLocal(ciRequest('I',ci));if(reserved.code!==0)return reserved;
   leases.release(reserved.lease,{resourceId:reserved.lease.resourceId,absent:true});
   leases.forgetRunner(leases.inspect().orphanRunners[0]);return {code:0};
  });
 }});
 assert.equal(retryWorkers,1);assert.equal(result.served,2);
});

test('an unused admission retry waits one polling interval while a sibling runs',{timeout:10000},async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases,withAvailableSlot}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;f.jobs.splice(3);
 const identity=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 const failed=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot:0,now:()=>Date.now()-60000});
 const lease=failed.reserveLocal(ciRequest('I',identity)).lease;
 failed.release(lease,{resourceId:lease.resourceId,absent:true});failed.forgetRunner(failed.inspect().orphanRunners[0]);
 assert.equal(failed.recordCIRetryFailure({code:125,cleanup:'absent',lease,error:'GitHub GET refused (503)'},'registration-5xx'),true);
 let finishSibling,finishWake,resume,paused=false,launches=0;
 const sibling=new Promise(resolve=>{finishSibling=resolve;}),wake=new Promise(resolve=>{finishWake=resolve;});
 const cooldown=new Promise(resolve=>{resume=resolve;}),events=[];
 const signal=AbortSignal.timeout(8000);
 signal.addEventListener('abort',()=>{finishSibling({code:0});finishWake({code:0});resume();},{once:true});
 f.api.get=async path=>{
  if(paused && path.includes('/actions/runs?status=queued')){
   paused=false;
   resume();finishSibling({code:0});
  }
  return path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 };
 const options={configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},signal,
  // A completed sibling wakes the next scan while the retry is still paused.
  wait:async ms=>{events.push(ms);paused=true;finishWake({code:0});await cooldown;events.push('resumed');},runWorker:async ci=>{
   if(ci.jobId===902)return sibling;
   if(ci.jobId===903)return wake;
   if(++launches===1){events.push('refused');throw new Error('GitHub GET refused (503)');}
   finishSibling({code:0});finishWake({code:0});
   return withAvailableSlot(config,async({leases})=>{
    const reserved=leases.reserveLocal(ciRequest('I',ci));assert.equal(reserved.code,0);
    leases.release(reserved.lease,{resourceId:reserved.lease.resourceId,absent:true});
    leases.forgetRunner(leases.inspect().orphanRunners[0]);events.push('reserved');return {code:0};
   });
  }};
 assert.equal((await automaticTick(options)).served,3);
 assert.deepEqual(events,['refused',30000,'resumed']);
 f.jobs.splice(1);
 assert.equal((await automaticTick(options)).served,1);
 assert.deepEqual(events,['refused',30000,'resumed','reserved']);
 assert.equal(failed.inspect().turns['I:ci-789-1-901'].registration5xxRetried,true);
});

test('automatic pickup refills a completed slot before a slow sibling finishes',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases,withAvailableSlot}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.jobs.splice(3);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 for(let slot=0;slot<4;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 let finishSlow,thirdStarted,healthChecks=0;
 const slow=new Promise(resolve=>{finishSlow=resolve;}),third=new Promise(resolve=>{thirdStarted=resolve;});
 const started=[];
 const running=automaticTick({configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>{healthChecks++;return true;}},runWorker:ci=>withAvailableSlot(config,async({leases})=>{
  const lease=leases.reserveLocal(ciRequest('I',ci)).lease;started.push(ci.jobId);
  if(ci.jobId===901)await slow;
  if(ci.jobId===903)thirdStarted(true);
  leases.release(lease,{resourceId:lease.resourceId,absent:true});return {code:0};
 })});
 let deadline;
 const refilled=await Promise.race([third,new Promise(resolve=>{deadline=setTimeout(()=>resolve(false),5000);})]);
 clearTimeout(deadline);
 finishSlow();const result=await running;
 assert.equal(refilled,true,'A free slot must serve the next queued job while its sibling is still running');
 assert.deepEqual(started.sort((a,b)=>a-b),[901,902,903]);assert.equal(result.served,3);
 assert.equal(healthChecks,1,'Refilling must not repeatedly probe the loaded host');
 const state=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6}).inspect();
 assert.deepEqual(state.slots.slice(0,4).map(s=>s.lease.turn),['manual-0','manual-1','manual-2','manual-3']);
});

for(const status of [502,429])test(`a transient GitHub ${status} leaves queued work for the next pickup without restarting CI`,async t=>{
 const {automaticTick}=await import('./control.mjs');const config=await refusalPool(t),f=fixture(),get=f.api.get;let mutations=0;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.includes('/contents/')?Promise.reject(Object.assign(new Error('Temporary GitHub error'),{status})):path.endsWith('/actions/jobs/901')?{...f.jobs[0],status:mutations?'completed':'queued',conclusion:mutations?'cancelled':null}:path.endsWith('/actions/runs/789')?{...f.run,status:mutations?'completed':'in_progress'}:get(path);
 f.api.post=async()=>{mutations++;};
 await automaticTick({configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async()=>assert.fail('Unavailable evidence cannot admit a server worker')});
 assert.equal(mutations,0,'A temporary API error must not restart the PR');
});

test('owned cancellation bypasses an always-run summary queue before requesting the hosted retry',async()=>{
 const f=fixture(),get=f.api.get;let forced=false,reruns=0;
 const ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901};
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?{...f.jobs[0],status:'completed',conclusion:'cancelled'}:path.endsWith('/actions/runs/789')?{...f.run,status:forced?'completed':'queued'}:get(path);
 f.api.post=async path=>{if(path.endsWith('/force-cancel'))forced=true;else if(path.endsWith('/rerun')){assert.equal(forced,true);reruns++;}else assert.fail('Normal cancellation is already recorded');};
 const leases={inspect:()=>({ciInvocation:{ordinaryStage:'cancel-requested',runId:789,attempt:1,jobId:901}})};
 const result=await controller.fallbackOrdinary({api:routingVariables(f.api),policy,ci,leases,automatic:true,wait:async()=>{}});
 assert.equal(forced,true,'An always-run summary must not hold a cancelled source in the runner queue');assert.equal(reruns,1);assert.equal(result.retry,true);
});


test('pickup counts a worker waiting for admission against free capacity',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases,withAvailableSlot}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 for(let slot=0;slot<4;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 let releaseFirst,active=0,peak=0;const first=new Promise(resolve=>{releaseFirst=resolve;}),results=[];
 const timer=setTimeout(releaseFirst,1000);t.after(()=>clearTimeout(timer));
 await automaticTick({configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async ci=>{
  active++;peak=Math.max(peak,active);if(ci.jobId===901)await first;if(ci.jobId===903)releaseFirst();
  try{const result=await withAvailableSlot(config,async({leases})=>{
   const lease=leases.reserveLocal(ciRequest('I',ci)).lease;
   await new Promise(resolve=>setTimeout(resolve,40));
   leases.release(lease,{resourceId:lease.resourceId,absent:true});return {code:0};
  });results.push(result.code);return result;}finally{active--;}
 }});
 assert.ok(peak<=2,'Two free slots cannot admit three live or not-yet-reserved workers');
 assert.ok(results.every(code=>code===0),'Refill must not strand a capacity-busy loser');
});

test('pickup recovers an interrupted slot while a slower worker still owns its slot',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases,withAvailableSlot}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.jobs.splice(4);f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 for(let slot=0;slot<3;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 const interrupted=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot:3}),nonce='c'.repeat(32);
 interrupted.setInvocation({nonce,sourceSha:head,workflowSha:head,route:'server',createdAt:Date.now(),runId:789,attempt:1,jobId:999,ordinaryStage:'admitted'});
 let finish,fourthStarted,fastDone=false;const held=new Promise(resolve=>{finish=resolve;}),fourth=new Promise(resolve=>{fourthStarted=resolve;});
 const running=automaticTick({configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},recover:async()=>{
  if(fastDone && interrupted.inspect().ciInvocation)interrupted.clearInvocation(nonce);
 },runWorker:ci=>withAvailableSlot(config,async({leases})=>{
  const lease=leases.reserveLocal(ciRequest('I',ci)).lease;
  if(ci.jobId!==902){if(ci.jobId===904)fourthStarted(true);await held;}else fastDone=true;
  leases.release(lease,{resourceId:lease.resourceId,absent:true});return {code:0};
 })});
 let timer;const recovered=await Promise.race([fourth,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),5000);})]);
 clearTimeout(timer);finish();await running;
 assert.equal(recovered,true,'Recovery must return its slot to queued work before the pool drains');
 assert.equal(interrupted.inspect().ciInvocation,undefined);
});


function historicalFixture({headVersion=8,executionVersion=11,changedHead=false,foreign=false,oldest=false}={}){
 const f=fixture(),get=f.api.get,sha=n=>n.toString(16).padStart(40,'0'),bytes=n=>'reviewed workflow '+n;
 const records=Array.from({length:10},(_,i)=>({sha:sha(11-i),digest:createHash('sha256').update(bytes(11-i)).digest('hex')}));
 if(oldest)records[9]={sha:sha(1),digest:createHash('sha256').update(bytes(1)).digest('hex')};
 const trusted={...policy,workflowDigest:records[0].digest,workflowHistory:records};
 f.api.get=async path=>{
  if(path.endsWith('/git/ref/heads/main'))return {object:{sha:'e'.repeat(40)}};
  if(path.includes('/commits?'))return Array.from({length:10},(_,i)=>({sha:sha(11-i)}));
  if(path.includes('/compare/')){const commit=path.match(/compare\/([a-f0-9]{40})/)[1];return {status:foreign?'diverged':'ahead',merge_base_commit:{sha:foreign?'f'.repeat(40):commit}};}
  if(path.includes('/contents/')){
   const revision=path.split('?ref=')[1];const number=revision===head?headVersion:revision===execution?executionVersion:Number.parseInt(revision,16);
   return {encoding:'base64',content:Buffer.from(changedHead && revision===head?'PR-edited workflow':bytes(number)).toString('base64')};
  }
  return get(path);
 };
 return {...f,policy:trusted};
}

for(const [name,options,bytes] of [
 ['older head',{headVersion:8},'reviewed workflow 8'],
 ['edited head',{changedHead:true},'PR-edited workflow'],
 ['branch outside main',{foreign:true},'reviewed workflow 8'],
 ['older than the history window',{headVersion:1,oldest:true},'reviewed workflow 1']
])test(`automatic pickup binds the actual workflow digest for a same-repository ${name}`,async()=>{
 const f=historicalFixture(options),get=f.api.get,refused=[];
 f.api.get=async path=>{
  assert.ok(!path.includes('/compare/') && !path.includes('/commits?') && !path.endsWith('/git/ref/heads/main'),'Automatic trust must not depend on a main-history pin');
  return get(path);
 };
 const jobs=await controller.findAutomatic({api:routingVariables(f.api),policy:f.policy,limit:1,onRefused:value=>refused.push(value)});
 assert.deepEqual(jobs.map(ci=>ci.jobId),[901]);
 assert.equal(jobs[0].workflowDigest,createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual(refused,[]);
});

test('workflow history configuration cannot exceed ten immutable main versions or contain malformed pins',()=>{
 const f=historicalFixture();const config={version:2,mode:'manual-slots',slots:6,state:'/fixture/state',hostGeneration:'fixture',host:'fixture.invalid',recipe:'/fixture/recipe',repository:'/fixture/repo.git',ci:{...f.policy,appEnv:'/fixture/app.env',appKey:'/fixture/key'}};
 assert.doesNotThrow(()=>controller.validateCIConfig(config));
 for(const workflowHistory of [[...config.ci.workflowHistory,{sha:'f'.repeat(40),digest:'f'.repeat(64)}],[],[{sha:'bad',digest:'a'.repeat(64)}],[{sha:'a'.repeat(40),digest:'bad'}],[config.ci.workflowHistory[0],config.ci.workflowHistory[0]]])
  assert.throws(()=>controller.validateCIConfig({...config,ci:{...config.ci,workflowHistory}}),/history|workflow|pin|version/i);
});

test('a temporary workflow HTTP refusal leaves PRs for a later pickup without cancellation',async t=>{
 const {createServer}=await import('node:http'),{GithubApp}=await import('./github-app.mjs');
 const server=createServer((req,res)=>{res.statusCode=502;res.end('Temporary fixture failure');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const app=new GithubApp({apiBase:`http://127.0.0.1:${server.address().port}`});app.token=async()=>'synthetic';
 const f=fixture(),get=f.api.get,refused=[];
 f.api.get=path=>path.includes('/contents/')?app.get(path):get(path);
 assert.deepEqual(await controller.findAutomatic({api:routingVariables(f.api),policy,limit:1,onRefused:value=>refused.push(value)}),[]);
 assert.deepEqual(refused,[],'A temporary API refusal must not cancel the run');
});

for(const changed of ['repository','workflow-id','workflow-path','event','PR-head','PR-fork','contributor-approval'])test(`automatic workflow trust retains the ${changed} refusal`,async()=>{
 const f=fixture(),get=f.api.get;
 if(changed==='repository')f.run.repository.id=999;
 if(changed==='workflow-id')f.run.workflow_id=999;
 if(changed==='workflow-path')f.run.path='.github/workflows/foreign.yml';
 if(changed==='event')f.run.event='pull_request_target';
 f.api.get=async path=>{
  if(changed==='contributor-approval' && path.endsWith('fork-pr-contributor-approval'))return {approval_policy:'first_time_contributors'};
  const value=await get(path);
  if(path.endsWith('/pulls/12')){
   if(changed==='PR-head')value.head.sha='9'.repeat(40);
   if(changed==='PR-fork')value.head.repo.id=999;
  }
  return value;
 };
 assert.deepEqual(await controller.findAutomatic({api:routingVariables(f.api),policy,limit:1}),[]);
});

for(const [name,key] of [
 ['lint','lint-1'],['root-guards','root-guards-1'],['bundle-smoke','bundle-smoke-1'],['typecheck','typecheck-1'],
 ['test-setup','test-setup-1'],['test-staffing','test-staffing-1'],['test-bookings','test-bookings-1'],['test-media','test-media-1'],
 ['test-customer-menu','test-customer-menu-1'],['mutation-shared (7)','mutation-shared-7'],
 ['test-payments-stripe','test-payments-stripe-1'],['test-payments-sumup','test-payments-sumup-1'],['test-identity','test-identity-1'],['test-workforce','test-workforce-1'],
 ['test-light-a','test-light-a-1'],['test-light-b','test-light-b-1'],['test-fiscal-verifactu (4)','test-fiscal-verifactu-4'],['test-provisioning (6)','test-provisioning-6'],['mutation-shared (4)','mutation-shared-4'],
 ['test-venue-service (1)','test-venue-service-1'],['test-venue-service (2)','test-venue-service-2'],['test-venue-service (3)','test-venue-service-3'],['test-venue-service (4)','test-venue-service-4'],['test-adjustments','test-adjustments-1']
])test(`automatic pickup serves the routed ${name} label without changing its API name`,async()=>{
 const f=fixture(),get=f.api.get,job={id:901,name,run_id:789,run_attempt:1,head_sha:head,status:'queued',runner_id:null,labels:['self-hosted','dt-123-789-1-'+key]};
 f.api.get=async path=>path.includes('/jobs?')?{total_count:1,jobs:[job]}:get(path);
 const jobs=await controller.findAutomatic({api:routingVariables(f.api),policy,limit:1});assert.equal(jobs.length,1);assert.equal(jobs[0].jobKey,key);assert.equal(jobs[0].jobId,901);
});

// An invalid matrix neighbour must not abort pickup of a valid job in the same run.
test('automatic pickup skips an extra provisioning shard and serves its valid media neighbour',async()=>{
 const f=fixture(),get=f.api.get,refused=[];
 const jobs=[{id:901,name:'test-provisioning (7)',run_id:789,run_attempt:1,head_sha:head,status:'queued',runner_id:null,labels:['self-hosted','dt-123-789-1-test-provisioning-7']},
  {id:902,name:'test-media',run_id:789,run_attempt:1,head_sha:head,status:'queued',runner_id:null,labels:['self-hosted','dt-123-789-1-test-media-1']}];
 f.api.get=async path=>path.includes('/jobs?')?{total_count:2,jobs}:get(path);
 const found=await controller.findAutomatic({api:routingVariables(f.api),policy,limit:1,onRefused:value=>refused.push(value)});
 assert.deepEqual(found.map(ci=>[ci.jobId,ci.jobKey]),[[902,'test-media-1']]);assert.deepEqual(refused,[]);
});

for(const admitted of [false,true])test(`pickup ${admitted?'does not replay an admitted 75 result':'reconsiders a capacity-only rejection while another job stays active'}`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;f.jobs.splice(2);f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const counts=new Map(),stop=new AbortController();let finish;const held=new Promise(r=>finish=r);stop.signal.addEventListener('abort',finish,{once:true});const timer=setTimeout(()=>stop.abort(),2000);let failure;const waits=[];
 try{await automaticTick({configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},signal:stop.signal,wait:async ms=>{waits.push(ms);await new Promise(r=>setTimeout(r,1));},runWorker:async ci=>{
  const count=(counts.get(ci.jobId)??0)+1;counts.set(ci.jobId,count);
  if(ci.jobId===901 && count===1){
   if(admitted){const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:config.hostGeneration,slots:6,slot:0}),lease=leases.reserveLocal(ciRequest('I',ci)).lease;leases.release(lease,{resourceId:lease.resourceId,absent:true});setTimeout(finish,40);}
   return {code:75,reason:'capacity-busy'};
  }
  if(ci.jobId===902)await held;else finish();f.jobs.find(j=>j.id===ci.jobId).status='completed';return {code:0};
 }});}catch(error){failure=error;}finally{clearTimeout(timer);stop.abort();finish();}
 assert.deepEqual([...counts],[[901,admitted?1:2],[902,1]]);assert.equal(failure,undefined);assert.deepEqual(waits,admitted?[]:[30000]);
});

test('shutdown during an unadmitted worker wait records cancellation rather than a server failure',async t=>{
 const {automaticTick}=await import('./control.mjs');const config=await refusalPool(t),f=fixture(),get=f.api.get;f.jobs.splice(1);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const stop=new AbortController(),events=[];t.mock.method(console,'log',value=>events.push(JSON.parse(value)));
 await assert.rejects(automaticTick({configuration:'/fixture/config.json',config,api:routingVariables(f.api),transport:{healthy:async()=>true},signal:stop.signal,
  runWorker:async()=>({code:75,reason:'capacity-busy'}),wait:async(ms,value,{signal})=>{assert.equal(ms,30000);stop.abort();signal.throwIfAborted();}}),{name:'AbortError'});
 assert.deepEqual(events.map(e=>({code:e.code,reason:e.reason})),[{code:143,reason:'cancelled'}]);
});

for(const fault of ['inventory','run-http','marker-http','head-http','network','timeout','json','body-fixed','body-chunked','rate-retry-after','rate-reset','rate-429','rate-pr'])test(`a ${fault} failure does not hold free capacity behind a still-running sibling`,async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os');
 const {LocalLeases}=await import('./leases.mjs'),{withKernelLock}=await import('./kernel-lock.mjs');
 const {automaticTick}=await import('./control.mjs');
 const directory=mkdtempSync(tmpdir()+'/auto-inventory-'),root=directory+'/state';t.after(()=>rmSync(directory,{recursive:true,force:true}));
 await withKernelLock(root,async()=>{new LocalLeases(root+'/ledger',{hostGeneration:'test',slots:2,bootstrap:true});},{bootstrap:true});
 let interrupted;
 if(fault.startsWith('body-') || fault.startsWith('rate-')){
  const {createServer}=await import('node:http'),{GithubApp}=await import('./github-app.mjs');
  const server=createServer((req,res)=>{
   if(fault.startsWith('rate-')){
    res.statusCode=fault==='rate-429'?429:403;
    if(fault==='rate-reset'){res.setHeader('x-ratelimit-remaining','0');res.setHeader('x-ratelimit-reset',String(Math.floor(Date.now()/1000)+90));}
    else res.setHeader('retry-after','75');
    res.end('{"message":"Rate limited"}');return;
   }
   if(fault==='body-fixed')res.setHeader('content-length','1000');
   res.writeHead(200,{'content-type':'application/json'});res.write('{"workflow_runs":[');
   setTimeout(()=>res.destroy(),30);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  interrupted=new GithubApp({apiBase:`http://127.0.0.1:${server.address().port}`});interrupted.token=async()=>'synthetic';
 }
 const f=fixture(),get=f.api.get,first=f.jobs[0],second=f.jobs[1],third=f.jobs[2],originalNow=Date.now;let scans=0,release,heldActive=true,thirdWhileHeld=false,injected=false,elapsed=0;
 Date.now=()=>originalNow()+elapsed;t.after(()=>{Date.now=originalNow;});
 const held=new Promise(resolve=>release=()=>{heldActive=false;resolve();}),ids=[];
 const timeout=setTimeout(release,2000);t.after(()=>clearTimeout(timeout));let inventoryFailures=0;const waits=[];
 f.api.get=async path=>{
  if(fault==='inventory' && ids.includes(902) && inventoryFailures<3 && path.includes('/actions/runs?') && path.includes('status=queued')){
   // The third job is listed only once the cached job list is over a minute old.
   injected=true;elapsed=61000;inventoryFailures++;return {total_count:1,workflow_runs:[]};
  }
  if(fault!=='inventory' && !injected && ids.includes(902) && ((fault==='marker-http' && path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')) || (fault==='head-http' && path.endsWith('DISPOSABLE_TESTS_HEAD')) || (!fault.startsWith('marker') && !fault.startsWith('head') && (fault==='rate-pr'?path.endsWith('/pulls/12'):path.includes('/runs?'))))){
   injected=true;elapsed=61000;
   if(interrupted)return interrupted.get(path);
   if(fault.endsWith('http'))throw Object.assign(new Error('Unavailable'),{status:503});
   if(fault==='network')throw new TypeError('fetch failed');
   if(fault==='timeout')throw new DOMException('Timed out','TimeoutError');
   throw new SyntaxError('Truncated JSON');
  }
  if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.includes('/runs?') && path.includes('status=queued'))scans++;
  if(path.includes('/jobs?'))return {total_count:!injected?2:3,jobs:!injected?[first,second]:[first,second,third]};
  return get(path);
 };
 let failure;
 try{await automaticTick({configuration:'/fixture/config.json',config:{version:2,mode:'manual-slots',state:root,hostGeneration:'test',slots:2,ci:policy},
  api:f.api,transport:{healthy:async()=>true},wait:async ms=>{waits.push(ms);if(fault.startsWith('rate-'))assert.ok(ms>=(fault==='rate-reset'?88000:74000) && ms<=(fault==='rate-reset'?90000:75000),'Respect the server retry time');else assert.equal(ms,30000);},runWorker:async ci=>{ids.push(ci.jobId);if(ci.jobId===901)await held;else if(ci.jobId===903){thirdWhileHeld=heldActive;release();}return {code:0};}});}
 catch(error){failure=error;}
 assert.equal(failure,undefined);assert.deepEqual(ids,[901,902,903]);assert.equal(thirdWhileHeld,true,'The third job starts before the first finishes');
 if(fault==='inventory')assert.ok(waits.includes(30000));
});

test('automatic cancellation yields its persisted intent while GitHub is still cancelling',async()=>{
 const f=fixture(),get=f.api.get;let pending={ordinaryStage:'admitted',runId:789,attempt:1,jobId:901},posts=0;
 const ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901};
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.post=async path=>{assert.ok(path.endsWith('/cancel'));posts++;};
 const result=await controller.fallbackOrdinary({api:routingVariables(f.api),policy,ci,leases:{inspect:()=>({ciInvocation:pending}),setInvocation:value=>pending=value},automatic:true,
  wait:async()=>assert.fail('A remote cancellation must not hold the shared admission lock')});
 assert.deepEqual(result,{retry:false,pending:true});assert.equal(posts,1);assert.equal(pending.ordinaryStage,'cancel-requested');
});
for(const state of ['completed','running','assigned-queued','other-attempt','other-run'])test(`owned queued cancellation handles a ${state} sibling`,async()=>{
 const f=fixture(),get=f.api.get;let forced=false;
 const ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901};
 const sibling={...f.jobs[1],conclusion:'cancelled',status:state==='running'?'in_progress':state==='assigned-queued'?'queued':'completed',runner_id:['running','assigned-queued'].includes(state)?77:0,
  ...(state==='other-attempt'?{run_attempt:2}:state==='other-run'?{run_id:790}:{})};
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:path.endsWith('/actions/runs/789')?{...f.run,status:forced?'completed':'queued'}:
  path.includes('/jobs?')?{total_count:2,jobs:[f.jobs[0],sibling]}:get(path);
 f.api.post=async path=>{if(path.endsWith('/force-cancel')){assert.equal(state,'completed');forced=true;}else assert.ok(path.endsWith('/rerun'));};
 const leases={inspect:()=>({ciInvocation:{ordinaryStage:'cancel-requested',runId:789,attempt:1,jobId:901}}),setInvocation:()=>{}};
 const result=await controller.fallbackOrdinary({api:routingVariables(f.api),policy,ci,leases,automatic:true,wait:async()=>assert.fail('Recovery must yield')});
 assert.equal(forced,state==='completed');assert.equal(result.retry,state==='completed');if(state!=='completed')assert.equal(['running','assigned-queued'].includes(state)?result.started:result.pending,true);
});

test('automatic force cancellation yields while the queued run is still settling',async()=>{
 const f=fixture(),get=f.api.get,posts=[];
 const ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901};
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:path.endsWith('/actions/runs/789')?{...f.run,status:'queued'}:
  path.includes('/jobs?')?{total_count:1,jobs:[f.jobs[0]]}:get(path);
 f.api.post=async path=>posts.push(path);
 const leases={inspect:()=>({ciInvocation:{ordinaryStage:'cancel-requested',runId:789,attempt:1,jobId:901}})};
 const result=await controller.fallbackOrdinary({api:routingVariables(f.api),policy,ci,leases,automatic:true,wait:async()=>assert.fail('Force cancellation must release admission before waiting')});
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/force-cancel']);assert.deepEqual(result,{retry:false,pending:true});
});

for(const status of [401,403])for(const phase of ['runs','PR'])test(`pickup reports permanent HTTP ${status} failures during ${phase} reads`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{createServer}=await import('node:http'),{GithubApp}=await import('./github-app.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 const server=createServer((req,res)=>{res.statusCode=status;if(status===401)res.setHeader('retry-after','75');res.end('{"message":"Not authorised"}');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const app=new GithubApp({apiBase:`http://127.0.0.1:${server.address().port}`});app.token=async()=>'synthetic';
 f.api.get=async path=>{if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};if(phase==='runs'?path.includes('/runs?'):path.endsWith('/pulls/12'))return app.get(path);return get(path);};
 await assert.rejects(automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),transport:{healthy:async()=>true}}),error=>error.status===status);
});

test('a rate-limited pickup with no workers waits until the supplied retry time',async t=>{
 const {automaticTick}=await import('./control.mjs');const config=await refusalPool(t),f=fixture(),get=f.api.get,waits=[];
 f.api.get=async path=>{if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};if(path.includes('/runs?'))throw Object.assign(new Error('Rate limited'),{status:403,retryAt:Date.now()+75000});return get(path);};
 const result=await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),transport:{healthy:async()=>true},wait:async ms=>waits.push(ms)});
 assert.deepEqual(result,{code:0,served:0,reason:'inventory-unavailable'});assert.equal(waits.length,1);assert.ok(waits[0]>=74000 && waits[0]<=75000);
});

for(const abort of [false,true])test(`a transient inventory failure without workers ${abort?'preserves shutdown':'returns for the next service tick'}`,async t=>{
 const {automaticTick}=await import('./control.mjs');const config=await refusalPool(t),f=fixture(),get=f.api.get,stop=new AbortController();
 f.api.get=async path=>{if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};if(path.includes('/runs?')){if(abort)stop.abort();throw Object.assign(new Error('Unavailable'),{status:503});}return get(path);};
 const result=automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),transport:{healthy:async()=>true},signal:stop.signal});
 if(abort)await assert.rejects(result,{name:'AbortError'});else assert.deepEqual(await result,{code:0,served:0,reason:'inventory-unavailable'});
});
for(const change of ['missing','short','foreign','new-attempt','assigned-target'])test(`queued cancellation refuses ${change} inventory authority`,async()=>{
 const f=fixture(),get=f.api.get;let posts=0;
 const ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901};
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?{...f.jobs[0],runner_id:change==='assigned-target'?77:0}:path.endsWith('/actions/runs/789')?{...f.run,status:'queued',run_attempt:change==='new-attempt'?3:1}:
 path.includes('/jobs?')?{total_count:change==='short'?2:1,jobs:change==='short' && !path.endsWith('page=1')?[]:[{...f.jobs[0],...(change==='missing'?{id:902}:change==='foreign'?{head_sha:'2'.repeat(40)}:{})}]}:get(path);
 f.api.post=async()=>{posts++;};
 const leases={inspect:()=>({ciInvocation:{ordinaryStage:'cancel-requested',runId:789,attempt:1,jobId:901}})};
 const work=controller.fallbackOrdinary({api:routingVariables(f.api),policy,ci,leases,automatic:true});
 if(change==='foreign')assert.equal((await work).pending,true);else await assert.rejects(work,change==='short'?/Incomplete cancellation job inventory/:change==='assigned-target'?/unassigned queued job/:/inventory|missing|attempt/i);
 assert.equal(posts,0);
});

test('pickup does not hide malformed local state as a temporary API read',async t=>{
 const {automaticTick}=await import('./control.mjs'),{writeFileSync}=await import('node:fs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 writeFileSync(config.state+'/ledger/state.json','{');
 await assert.rejects(automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true}}),SyntaxError);
});

for(const state of ['cancel-not-sent','cancel-ack-lost','rerun-ack-lost','active-hosted','newer-attempt','stale-head','closed','foreign-repository','foreign-workflow','foreign-path','foreign-event','force-queued','completed-runner','terminal-failure','terminal-timed_out','terminal-startup_failure','running-sibling','incomplete-jobs'])test(`hosted overflow recovery handles ${state}`,async()=>{
 const f=fixture(),get=f.api.get,actions=[];let value='{"789":2}';
 if(['cancel-ack-lost','rerun-ack-lost'].includes(state)){f.run.status='completed';f.run.conclusion='cancelled';}
 if(state==='active-hosted')f.run.run_attempt=2;
 if(state==='newer-attempt')f.run.run_attempt=3;
 if(state==='foreign-repository')f.run.repository.id=987;
 if(state==='foreign-workflow')f.run.workflow_id=987;
 if(state==='foreign-path')f.run.path='other.yml';
 if(state==='foreign-event')f.run.event='workflow_run';
 if(['force-queued','running-sibling','incomplete-jobs'].includes(state)){f.run.status='queued';f.jobs[0].status='completed';f.jobs[0].conclusion='cancelled';}
 if(state==='running-sibling'){f.jobs[1].status='in_progress';f.jobs[1].runner_id=42;}
 if(state==='completed-runner'){f.jobs[0].status='completed';f.jobs[0].conclusion='cancelled';f.jobs[0].runner_id=42;}
 if(state.startsWith('terminal-')){f.run.status='completed';f.run.conclusion=state.slice('terminal-'.length);}
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value};
  if(path.endsWith('/pulls/12') && ['stale-head','closed'].includes(state))return {number:12,state:state==='closed'?'closed':'open',head:{sha:state==='stale-head'?'a'.repeat(40):head,repo:{id:123}},base:{repo:{id:123}}};
  if(path.includes('/jobs?') && state==='incomplete-jobs')return {total_count:7,jobs:f.jobs};
  return get(path);
 };
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'));value=body.value;};
 f.api.post=async path=>{actions.push(path.split('/').at(-1));if(path.endsWith('/rerun')){f.run.run_attempt=2;f.run.status='queued';if(state==='rerun-ack-lost')throw new Error('Reply lost');}};
 const recover=()=>controller.recoverHostedAttempts({api:f.api,policy});
 if(state.startsWith('foreign-') || state==='incomplete-jobs'){await assert.rejects(recover());assert.deepEqual(actions,[]);return;}
 if(state==='rerun-ack-lost'){await assert.rejects(recover(),/Reply lost/);await recover();}
 else await recover();
 const expected=['cancel-not-sent','force-queued','completed-runner'].includes(state)?['force-cancel']:state==='running-sibling'?['cancel']:['cancel-ack-lost','rerun-ack-lost'].includes(state)?['rerun']:[];
 assert.deepEqual(actions,expected);
 assert.equal(value,['newer-attempt','stale-head','closed'].includes(state)||state.startsWith('terminal-')?'{}':'{"789":2}');
});

for(const [state,wanted] of [
 ['completed',{'790':2}],
 ['queued',{'789':2,'790':2}],
 ['wrong attempt',{'789':2,'790':2}],
 ['wrong head',{'789':2,'790':2}]
])test(`a queued hosted run summary preserves only unresolved markers when its exact attempt is ${state}`,async()=>{
 const f=fixture(),get=f.api.get,postRefusals=[];
 let value='{"789":2,"790":2}';
 Object.assign(f.run,{run_attempt:2,status:'queued',conclusion:null});
 f.api.get=async(path,options)=>{
  if(path.endsWith('/DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value};
  if(path.endsWith('/actions/runs/789/attempts/2'))return {
   ...f.run,run_attempt:state==='wrong attempt'?1:2,head_sha:state==='wrong head'?execution:head,
   status:state==='queued'?'queued':'completed',conclusion:state==='queued'?null:'failure'
  };
  return get(path,options);
 };
 f.api.patch=async(path,body)=>{
  assert.ok(path.endsWith('/DISPOSABLE_TESTS_HOSTED_ATTEMPTS'));
  value=body.value;
 };
 f.api.post=async path=>{
  postRefusals.push(path);
  throw Object.assign(new Error('Cannot cancel a workflow re-run that has not yet queued'),{status:409});
 };
 await controller.recoverHostedAttempts({api:f.api,policy,excludeRuns:new Set([790]),onError:error=>{
  if(state!=='wrong attempt' && state!=='wrong head')throw error;
 }});
 assert.deepEqual(JSON.parse(value),wanted);
 assert.deepEqual(postRefusals,[]);
});

test('recovery retirement preserves another movement marker written after its first read',async()=>{
 const f=fixture(),get=f.api.get;f.run.run_attempt=2;f.run.status='completed';let reads=0,written;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:written?JSON.stringify(written):++reads===1?'{"789":2}':'{"789":2,"790":2}'}:get(path);
 f.api.patch=async(_path,body)=>{written=JSON.parse(body.value);};
 await controller.recoverHostedAttempts({api:f.api,policy});
 assert.deepEqual(written,{'790':2});
});

for(const change of ['successor','head','local'])test(`recovery refreshes ${change} after its job inventory before cancelling`,async()=>{
 const f=fixture(),get=f.api.get,excluded=new Set(),actions=[];let runs=0,pulls=0;
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:'{"789":2}'};
  if(path.endsWith('/runs/789'))return {...f.run,run_attempt:++runs>1&&change==='successor'?2:1};
  if(path.endsWith('/pulls/12')){const pull=await get(path);return ++pulls>1&&change==='head'?{...pull,head:{...pull.head,sha:'9'.repeat(40)}}:pull;}
  if(path.includes('/jobs?')&&change==='local')excluded.add(789);
  return get(path);
 };
 f.api.post=async path=>actions.push(path);f.api.patch=async()=>assert.fail('Keep unresolved movement intent');
 await controller.recoverHostedAttempts({api:f.api,policy,excludeRuns:excluded});
 assert.deepEqual(actions,[]);
});

for(const [state,running,wave,wantCancel] of [
 ['no room',20,5,false],['exact room',15,5,true],['one short',16,5,true],
 ['large wave',0,21,true],['queued hosted',0,5,true],['unknown jobs',0,5,false],
 ['unknown runs',0,5,false],['wrong attempt',0,5,false],['duplicate runs',0,5,false],
 ['locally owned',0,5,false],['reserved retry',15,5,true],['balanced queue',0,5,false],['mutation queue',0,5,false],['unrecognized status',0,5,false],...['waiting','pending','requested'].map(state=>[state,0,5,true])
])test(`overflow requires observed hosted room: ${state}`,async()=>{
 const f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 const target=f.jobs[0];f.jobs.splice(0,f.jobs.length,...Array.from({length:wave},(_,i)=>({...target,id:901+i})));
 const other={...f.run,id:790},hosted=Array.from({length:running},(_,i)=>({...target,id:1000+i,run_id:790,status:'in_progress',runner_id:42,labels:['ubuntu-latest']}));
 if(state==='unrecognized status')hosted.push({...target,id:2000,run_id:790,status:'unrecognized',labels:['ubuntu-latest']});
 if(state==='mutation queue'){
  other.path='.github/workflows/mutation.yml';
  hosted.push({...nightly().target,id:2017,run_id:790,labels:['self-hosted','dt-123-790-1-mutation-ui-75']});
 }
 if(state==='balanced queue' || state==='mutation queue')hosted.push(...Array.from({length:17},(_,i)=>({...target,id:2000+i,run_id:790,labels:['ubuntu-latest']})));
 if(state==='queued hosted')hosted.push({...target,id:2000,run_id:790,labels:['ubuntu-latest']});
 if(['waiting','pending','requested'].includes(state))hosted.push({...target,id:2000,run_id:790,status:state,labels:['ubuntu-latest']});
 if(state==='wrong attempt')hosted.push({...target,id:2000,run_id:790,run_attempt:2,labels:['ubuntu-latest']});
 let marker=state==='reserved retry'?'{"790":2}':'{}';const posts=[];
 f.api.get=async(path,options)=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:marker};
  if(path.endsWith('/actions/jobs/901'))return target;
  if(path.includes('/actions/runs?')){
   const runs=path.includes('status=queued')?[]:[f.run,other];
   if(state==='duplicate runs' && runs.length)runs.push(other);
   return {total_count:runs.length+(state==='unknown runs'?1:0),workflow_runs:runs};
  }
  if(path.includes('/runs/790/attempts/1/jobs?'))return {total_count:hosted.length+(state==='unknown jobs'?1:0),jobs:hosted};
  return get(path,options);
 };
 let markerWrites=0;f.api.patch=async(path,body)=>{markerWrites++;marker=body.value;};f.api.post=async path=>{posts.push(path);};
 if(state==='locally owned')f.local=()=>({slots:6,busy:6,owned:new Set([789])});
 let error;try{await controller.overflowOrdinary({local:f.local,api:f.api,policy,ci});}catch(e){error=e;}
 if(state.startsWith('unknown') || state==='wrong attempt' || state==='duplicate runs')assert.match(error?.message??'',/inventory/i);
 else assert.equal(error,undefined);
 if(state==='locally owned')assert.equal(markerWrites,0);
 assert.deepEqual(posts,wantCancel?['/repos/fixture/waitron/actions/runs/789/cancel']:[]);
 assert.deepEqual(JSON.parse(marker),wantCancel?{...(state==='reserved retry'?{790:2}:{}),789:2}:state==='reserved retry'?{790:2}:{});
});

for(const names of ['distinct','repeated'])test(`overflow reserves a marked retry while its hosted job list is still growing: ${names}`,async()=>{
 const f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0],target=f.jobs[0];
 const prior=Array.from({length:20},(_,i)=>({...target,id:2000+i,run_id:790,name:names==='repeated'?'changes':'job-'+i,status:'completed',conclusion:'cancelled'}));
 const retry={...f.run,id:790,run_attempt:2};const changes={...target,id:3000,run_id:790,run_attempt:2,name:'changes',status:'completed',conclusion:'success',labels:['ubuntu-latest']};
 let marker='{"790":2}';const posts=[];
 f.api.get=async(path,options)=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:marker};
  if(path.endsWith('/actions/jobs/901'))return target;
  if(path.includes('/actions/runs?'))return {total_count:1,workflow_runs:[retry]};
  if(path.includes('/runs/790/attempts/1/jobs?'))return {total_count:20,jobs:prior};
  if(path.includes('/runs/790/attempts/2/jobs?'))return {total_count:1,jobs:[changes]};
  return get(path,options);
 };
 f.api.patch=async(path,body)=>{marker=body.value;};f.api.post=async path=>{posts.push(path);};
 await controller.overflowOrdinary({local:f.local,api:f.api,policy,ci});
 assert.deepEqual(posts,[]);assert.equal(marker,'{"790":2}');
});

for(const state of ['missing marked run','missing skipped run','stale marker','skipped reservation','foreign run','foreign commit','retry visible'])test(`overflow checks reservation authority: ${state}`,async()=>{
 const f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0],target=f.jobs[0];
 const retry=state==='retry visible',other={...f.run,id:790,run_attempt:retry?2:1,...(state==='foreign run'?{repository:{id:999}}:{})};
 const jobs=Array.from({length:20},(_,i)=>({...target,id:2000+i,run_id:790,name:'job-'+i,status:'completed',conclusion:['skipped reservation','missing skipped run'].includes(state)?'skipped':'cancelled',...(state==='foreign commit'?{head_sha:'f'.repeat(40)}:{})}));
 let marker=state==='stale marker'?'{"790":1}':'{"790":2}';const posts=[];
 f.api.get=async(path,options)=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:marker};
  if(path.endsWith('/actions/jobs/901'))return target;
  if(path.includes('/actions/runs?'))return {total_count:state.startsWith('missing')?0:1,workflow_runs:state.startsWith('missing')?[]:[other]};
  if(path.endsWith('/runs/790'))return other;
  if(path.includes('/runs/790/attempts/'))return {total_count:20,jobs:path.includes('/attempts/2/')?jobs.map(job=>({...job,run_attempt:2,conclusion:'success',labels:['ubuntu-latest']})):jobs};
  return get(path,options);
 };
 f.api.patch=async(path,body)=>{marker=body.value;};f.api.post=async path=>posts.push(path);
 if(state.startsWith('foreign'))await assert.rejects(controller.overflowOrdinary({local:f.local,api:f.api,policy,ci}),/inventory/);
 else await controller.overflowOrdinary({local:f.local,api:f.api,policy,ci});
 assert.deepEqual(posts,['stale marker','skipped reservation','missing skipped run','retry visible'].includes(state)?['/repos/fixture/waitron/actions/runs/789/cancel']:[]);
});

test('full-pool overflow preserves a run already preparing a guest before runner assignment',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;
 for(let slot=1;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:config.hostGeneration,slots:config.slots,slot:0});
 const ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 leases.setInvocation({nonce:'a'.repeat(32),sourceSha:head,workflowSha:head,route:'server',createdAt:Date.now(),runId:ci.runId,attempt:1,jobId:ci.jobId,ordinaryStage:'admitted'});
 let writes=0,posts=0,marker='{}';
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:marker}:path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.includes('/actions/jobs/')?f.jobs.find(job=>path.endsWith('/'+job.id)):get(path);
 f.api.patch=async(path,body)=>{writes++;marker=body.value;};f.api.post=async()=>{posts++;};
 await automaticTick({configuration:'/fixture/config',config,api:f.api,runWorker:async()=>assert.fail('No slot is free'),transport:{healthy:async()=>true}});
 assert.equal(writes,0);assert.equal(posts,0);
});

test('hosted overflow recovery still requires external contributor approval before retrying',async()=>{
 const f=fixture(),get=f.api.get;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:'{"789":2}'}:path.endsWith('fork-pr-contributor-approval')?{approval_policy:'first_time_contributors'}:get(path);
 f.run.status='completed';f.run.conclusion='cancelled';
 let posts=0;f.api.post=async()=>{posts++;};
 await assert.rejects(controller.recoverHostedAttempts({api:f.api,policy}),/contributor approval/);assert.equal(posts,0);
});
for(const failure of ['write','readback','assigned','advanced'])test(`overflow does not cancel when ${failure} authority is missing`,async()=>{
 const f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];let posts=0;
 f.api.patch=async()=>{if(failure==='write')throw new Error('Write refused');};f.api.post=async()=>{posts++;};
 f.api.get=async path=>path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 if(failure==='assigned')f.jobs[0].runner_id=42;
 if(failure==='advanced')f.run.run_attempt=2;
 await assert.rejects(controller.overflowOrdinary({local:f.local,api:f.api,policy,ci}));assert.equal(posts,0);
});

for(const state of ['running','completed','assigned','young','late-assignment','waiting','cancelled'])test(`overflow preserves a ${state} server run`,async()=>{
 const f=fixture(),get=f.api.get;f.run.created_at=new Date(Date.now()-120000).toISOString();
 const ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];let writes=0,posts=0,marker='{}';
 const start=()=>{f.jobs[1].runner_id=42;f.jobs[1].status=state==='completed'?'completed':state==='assigned'?'queued':'in_progress';};
 if(['running','completed','assigned'].includes(state))start();
 if(state==='young')f.run.created_at=new Date().toISOString();
 if(state==='waiting')f.jobs[1].status='waiting';
 if(state==='cancelled'){f.jobs[1].status='completed';f.jobs[1].conclusion='cancelled';}
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:marker}:path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.patch=async(path,body)=>{writes++;marker=body.value;if(state==='late-assignment')start();};f.api.post=async()=>{posts++;};
 await controller.overflowOrdinary({local:f.local,api:f.api,policy,ci});
 assert.equal(posts,0);assert.equal(marker,'{}');if(state!=='late-assignment')assert.equal(writes,0);
});

for(const obsolete of ['deleted','merged'])test(`hosted overflow retires a ${obsolete} run without stopping other recovery`,async()=>{
 const f=fixture(),get=f.api.get,posts=[];let value='{"789":2,"790":2}';
 const other={...f.run,id:790,event:'push',pull_requests:[],status:'completed',conclusion:'cancelled'};
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value};
  if(path.endsWith('/runs/789')){if(obsolete==='deleted')throw Object.assign(new Error('Not found'),{status:404});return {...f.run,pull_requests:[]};}
  if(path.endsWith('/runs/790'))return other;
  if(path.includes('/runs/790/attempts/1/jobs?'))return {total_count:0,jobs:[]};
  return get(path);
 };
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'));value=body.value;};
 f.api.post=async path=>{posts.push(path);};
 await controller.recoverHostedAttempts({api:f.api,policy});
 assert.equal(value,'{"790":2}');assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/790/rerun']);
});

test('a malformed hosted-routing value fails loudly instead of reporting a temporary inventory pause',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:'{"789":'}:get(path);
 await assert.rejects(automaticTick({configuration:'/fixture/config',config,api:f.api}),/Invalid hosted attempt routing/);
});

for(const clock of ['attempt','job'])test(`overflow gives a newly queued ${clock} its own minute`,async()=>{
 const f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];let marker='{}';const posts=[];
 if(clock==='attempt')f.run.run_started_at=new Date().toISOString();
 else f.jobs[0].started_at=new Date().toISOString();
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:marker}:path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.patch=async(path,body)=>{marker=body.value;};f.api.post=async path=>{posts.push(path);};
 await controller.overflowOrdinary({local:f.local,api:f.api,policy,ci});assert.equal(marker,'{}');assert.deepEqual(posts,[]);
});

test('overflow leaves a workflow without hosted-attempt routing on the server',async()=>{
 const f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];let marker='{}';const posts=[];
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:marker}:path.includes('/contents/')?{encoding:'base64',content:Buffer.from('legacy workflow').toString('base64')}:path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.patch=async(path,body)=>{marker=body.value;};f.api.post=async path=>{posts.push(path);};
 await controller.overflowOrdinary({local:f.local,api:f.api,policy,ci});assert.equal(marker,'{}');assert.deepEqual(posts,[]);
});

test('a rate-limit callback stops recovery reads until its caller can release the lock and wait',async()=>{
 const f=fixture(),get=f.api.get,reads=[];
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value:'{"789":2,"790":2}'};
  if(path.endsWith('/runs/789') || path.endsWith('/runs/790')){reads.push(path);throw Object.assign(new Error('Rate limited'),{status:403,retryAt:Date.now()+75000});}
  return get(path);
 };
 const errors=[];
 await controller.recoverHostedAttempts({api:f.api,policy,onError:(error,id)=>{errors.push(id);return false;}});
 assert.deepEqual(reads,['/repos/fixture/waitron/actions/runs/789']);assert.deepEqual(errors,[789]);
});

for(const ownership of ['invocation','lease'])test(`overflow recovery preserves a live ${ownership} before assignment`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 const slot=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot:0});
 if(ownership==='lease')slot.reserveLocal(ciRequest('I',ci));
 else slot.setInvocation({nonce:'a'.repeat(32),sourceSha:head,workflowSha:head,route:'server',createdAt:Date.now(),runId:789,attempt:1,jobId:901,ordinaryStage:'admitted'});
 const posts=[];
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:'{"789":2,"790":2}'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('/runs/790')?{...f.run,id:790,event:'push',pull_requests:[],run_attempt:2}:path.includes('/runs/790/attempts/')?{total_count:0,jobs:[]}:get(path);
 f.api.post=async path=>{posts.push(path);};
 await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true}});assert.deepEqual(posts,[]);
});

test('overflow rechecks free capacity after scanning and before writing its marker',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 const slots=Array.from({length:6},(_,slot)=>new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}));
 const reserved=slots.map((slot,i)=>slot.reserveLocal({lane:'I',turn:'manual-'+i,snapshot:'a'.repeat(64),argv:['true']}).lease);
 let released=false;const writes=[];
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.includes('/runs?') && !released){released=true;assert.equal(slots[0].release(reserved[0],{absent:true,resourceId:reserved[0].resourceId}),true);}
  if(path.endsWith('/actions/jobs/901'))return f.jobs[0];
  return get(path);
 };
 f.api.patch=async(path)=>{writes.push(path);};f.api.post=async path=>{writes.push(path);};
 await automaticTick({configuration:'/fixture/config',config,api:f.api});assert.equal(released,true);assert.deepEqual(writes,[]);
});

test('an exact marked hosted attempt is excluded from server pickup even if a job still has server labels',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.run.run_attempt=2;f.jobs.forEach(job=>{job.run_attempt=2;job.labels=job.labels.map(label=>label.replace('-789-1-','-789-2-'));});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:'{"789":2}'}:path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const currentGet=f.api.get;f.api.get=async path=>path.includes('/attempts/1/jobs?')?{total_count:0,jobs:[]}:currentGet(path);
 let starts=0;await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async()=>{starts++;return {code:0};}});
 assert.equal(starts,0);
});

test('manual selected-head admission refuses changed workflow bytes that automatic pickup may accept',async()=>{
 const f=fixture(),get=f.api.get;
 f.api.get=async path=>path.includes('/contents/')?{encoding:'base64',content:Buffer.from(workflow+' changed').toString('base64')}:get(path);
 await assert.rejects(controller.findOrdinary({api:f.api,policy,approvedHead:head,runId:789,jobId:901}),/workflow definition changed/);
});

for(const mode of ['hosted','server'])test(`automatic pickup serves existing server labels while new runs use ${mode}`,async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,served=[];
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:mode}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 f.api.patch=async()=>assert.fail('Pickup must not change routing mode');
 const result=await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.deepEqual(served,[901,902,903,904,905]);assert.equal(result.served,5);
});

for(const mode of ['hosted','server'])test(`a retained manual selection leaves automatic pickup closed in ${mode} mode`,async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:mode}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:head}:get(path);
 const tick=()=>automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>assert.fail('A selected head must not start automatic host work')},runWorker:async()=>assert.fail('No automatic worker for a manual selection')});
 if(mode==='hosted')assert.deepEqual(await tick(),{code:0,served:0});
 else await assert.rejects(tick(),/unrestricted same-repository routing/);
});

test('a host outage does not rewrite an already hosted routing setting',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'hosted'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 f.api.patch=async()=>assert.fail('Hosted mode must not be rewritten');
 for(let i=0;i<2;i++)assert.deepEqual(await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>false},runWorker:async()=>assert.fail('No guest on a down host')}),{code:0,served:0,route:'hosted',reason:'host-unavailable'});
});

function nightly(count=1){
 const f=pagedJobFixture(undefined,count);
 Object.assign(f.run,{workflow_id:322140533,path:'.github/workflows/mutation.yml',event:'schedule',pull_requests:[],
  referenced_workflows:['mutation-sharded','mutation-shard'].map(name=>({path:'fixture/waitron/.github/workflows/'+name+'.yml@'+head,sha:head}))});
 Object.assign(f.target,{name:'mutation-ui / mutation (75) / shard',labels:['self-hosted','dt-123-789-1-mutation-ui-75']});
 return f;
}

test('a pending nightly run outside the recent list still supplies its queued unassigned shard',async()=>{
 const f=nightly(),get=f.api.get;
 f.run.status='pending';
 for(const [id,status,runner_id] of [[902,'queued',42],[903,'pending',null]]){
  const number=id-900;
  f.jobs.unshift({...f.target,id,status,runner_id,name:'mutation-db / mutation ('+number+') / shard',
   labels:['self-hosted','dt-123-789-1-mutation-db-'+number]});
 }
 f.api.get=async path=>{
  if(!path.includes('/runs?'))return get(path);
  const runs=path.includes('/workflows/322140533/runs?status=pending')?[f.run]:[];
  return {total_count:runs.length,workflow_runs:runs};
 };
 const {api,runs}=await controller.readAutomaticPass({api:f.api,policy});
 const picked=await controller.findAutomatic({api,policy,runs,limit:3});
 assert.deepEqual(picked.map(ci=>ci.jobId),[901]);
});

for(const runStatus of ['queued','pending'])test(`pickup finds queued changes on a ${runStatus} PR only in the newest runs`,async()=>{
 const f=fixture(),get=f.api.get;
 f.run.status=runStatus;
 f.jobs.splice(1);
 Object.assign(f.jobs[0],{name:'changes',labels:['self-hosted','dt-123-789-1-changes-1']});
 let lists=0;
 f.api.get=async path=>{
  if(path.includes('/runs?')){
   lists++;
   if(path.includes('status='))return {total_count:0,workflow_runs:[]};
  }
  return get(path);
 };
 const pick=async options=>(await controller.findAutomatic({policy,limit:1,...options})).map(ci=>ci.jobId);
 const pass=await controller.readAutomaticPass({api:f.api,policy});
 assert.equal(pass.runs.has(789),true);
 assert.deepEqual(await pick({api:pass.api,runs:pass.runs}),[901]);
 assert.equal(lists,4);
 assert.deepEqual(await pick({api:f.api}),[901]);
 const job=f.jobs[0];
 for(const change of [{labels:['ubuntu-latest']},{runner_id:42},{status:'pending'}]){
  f.jobs[0]={...job,...change};
  assert.deepEqual(await pick({api:f.api}),[]);
 }
 f.jobs.length=0;
 assert.deepEqual(await pick({api:f.api}),[]);
});

test('pending status does not admit a second mutation attempt',async()=>{
 const f=nightly();
 f.run.status='pending';
 f.run.run_attempt=f.target.run_attempt=2;
 f.target.labels[1]='dt-123-789-2-mutation-ui-75';
 assert.deepEqual(await controller.findAutomatic({api:f.api,policy,limit:1}),[]);
 const get=f.api.get;
 f.api.get=async path=>path.includes('status=queued') || path.includes('status=in_progress')?{total_count:0,workflow_runs:[]}:get(path);
 const {runs}=await controller.readAutomaticPass({api:f.api,policy});
 assert.equal(runs.has(f.run.id),false);
});

test('nightly promises and queued shards use only their share, leaving the ordinary queue clear',async()=>{
 const f=nightly(),state={memory:memoryBudget,slots:Array.from({length:16},(_,id)=>({id,state:'free'}))};
 const snapshot=new Map([[789,{run:f.run,jobs:[f.target]}]]);
 const pending=[{slot:0,jobId:902,guestMemoryMiB:16384,mutation:true}];
 const publish=async healthy=>controller.publishCapacity({api:routingVariables(f.api),policy,state,snapshot,healthy,pending});
 const full=await publish(true);
 assert.equal(full.serverSlots,12);assert.equal(full.mutationFree,4);assert.equal(full.serverWaiting,0);
 const reduced=await publish([0,1,2,3,4]);
 assert.equal(reduced.mutationFree,0);assert.equal(reduced.mutationAtLimit,false);
 const last=await publish([0,1,2]);
 assert.equal(last.mutationAtLimit,true);assert.equal(last.serverWaiting,0);
 f.target.labels=['ubuntu-latest'];
 assert.equal((await publish(true)).mutationFree,5);
 state.slots[0].ciInvocation={jobId:902,mutation:true};
 pending.length=0;
 for(const health of [false,[],[0]]){
  const outage=await publish(health);
  assert.equal(outage.mutationFree,0);assert.equal(outage.mutationAtLimit,false);
 }
});

test('nightly pickup and publication exclude places on an unreachable host even while its guests run',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t,memoryBudget),f=nightly(),get=f.api.get,starts=[];
 const [ci]=await controller.findAutomatic({api:f.api,policy,limit:1});
 for(const slot of [8,9,10])new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:16,slot})
  .reserveLocal(ciRequest('I',{...ci,runId:800+slot,jobId:2000+slot}));
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const api=routingVariables(f.api);
 await automaticTick({config,api,transport:{healthySlots:async()=>[0,1,2,3,4,5,6,7]},
  runWorker:async job=>{starts.push(job.jobId);return {code:0};}});
 const capacity=JSON.parse((await api.get('/DISPOSABLE_TESTS_CAPACITY')).value);
 assert.deepEqual({starts,atLimit:capacity.mutationAtLimit},{starts:[],atLimit:true});
 assert.equal(capacity.serverRunning,3);
});

test('nightly pickup promises at most half the fitting places before workers record their starts',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t,memoryBudget);
 const f=nightly(),get=f.api.get;
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 for(let i=1;i<=7;i++)f.jobs.push({...f.target,id:901+i,name:'mutation-db / mutation ('+i+') / shard',labels:['self-hosted','dt-123-789-1-mutation-db-'+i]});
 let active=0,peak=0;
 const result=await automaticTick({config,api:routingVariables(f.api),transport:{healthySlots:async()=>memoryBudget.slotHosts.map((_,i)=>i)},
  runWorker:async()=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;return {code:0};}});
 assert.equal(result.served,8);assert.equal(peak,6);
});

test('a later pull request takes the first place before a nightly shard on page eight',async()=>{
 const f=nightly(224),pr=fixture(),get=f.api.get;
 Object.assign(pr.run,{id:790,created_at:new Date().toISOString()});
 const job={...pr.jobs[0],id:902,run_id:790,labels:['self-hosted','dt-123-790-1-test-server-24']};
 f.api.get=async path=>path.endsWith('/runs/790')?pr.run:path.includes('/runs/790/attempts/')?{total_count:1,jobs:[job]}:get(path);
 const runs=new Map([[789,f.run],[790,pr.run]]);
 const jobs=await controller.findAutomatic({api:f.api,policy,runs,limit:2});
 assert.deepEqual(jobs.map(ci=>[ci.runId,ci.jobKey]),[[790,'test-server-24'],[789,'mutation-ui-75']]);
 assert.equal(f.pages.at(-1),8);
});

test('nightly pickup binds both local calls, event, attempt, workflow and the exact shard label',async()=>{
 for(const change of [
  f=>f.run.referenced_workflows.pop(),f=>f.run.referenced_workflows[0].sha=execution,
  f=>f.run.referenced_workflows[1].path='foreign/waitron/.github/workflows/mutation-shard.yml@'+head,
  f=>f.run.event='push',f=>f.run.workflow_id=457,f=>f.run.head_repository={id:124},
  f=>{f.run.run_attempt=f.target.run_attempt=2;f.target.labels[1]='dt-123-789-2-mutation-ui-75';},
  f=>f.target.labels[1]='dt-123-789-1-mutation-ui-74',f=>f.target.name+=' extra',
  f=>{f.target.name='mutation-db / mutation (100) / shard';f.target.labels[1]='dt-123-789-1-mutation-db-100';},
  f=>Object.assign(f.target,fixture().jobs[0]),f=>Object.assign(f.run,fixture().run)
 ]){
  const f=nightly();change(f);
  assert.deepEqual(await controller.findAutomatic({api:f.api,policy,limit:1}),[],String(change));
 }
 const f=nightly();
 Object.assign(f.target,{name:'mutation-ui-core / mutation (13) / shard',labels:['self-hosted','dt-123-789-1-mutation-ui-core-13']});
 assert.deepEqual((await controller.findAutomatic({api:f.api,policy,limit:1})).map(ci=>ci.jobKey),['mutation-ui-core-13']);
});

test('a full nightly share refuses the worker before guest preparation and names the reason',async t=>{
 const {LocalLeases}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=nightly(),get=f.api.get;
 const [ci]=await controller.findAutomatic({api:f.api,policy,limit:1});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const pool=slot=>new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot});
 for(let i=0;i<3;i++)pool(i).reserveLocal(ciRequest('I',{...ci,runId:800+i,jobId:2000+i}));
 const result=await controller.executeOrdinary({api:f.api,policy,ci,leases:pool(3),lane:'I',automatic:true});
 assert.deepEqual(result,{code:75,reason:'mutation-share-full'});
 assert.equal(pool(3).inspect().ciInvocation,undefined);
});

test('nightly workers refuse a changed event, attempt or commit in a shared admission',async()=>{
 const {automaticJob}=await import('./control.mjs'),{api}=nightly();
 const [ci]=await controller.findAutomatic({api,policy,limit:1});
 for(const change of [{event:'push'},{attempt:2},{sourceSha:execution}])
  await assert.rejects(automaticJob({api,config:{ci:policy},runId:789,jobId:901,
   admission:{ci:{...ci,...change},checkedAt:Date.now()}}),/Invalid CI workflow identity/);
});

for(const mode of [false,true,'pending','relabelled','pending PR'])test('the real automatic job entry serves a labelled job in hosted mode and cleans its slot, mode='+mode,async t=>{
 const mutation=mode==='pending PR'?false:mode;
 const {main}=await import('./control.mjs'),{GithubApp}=await import('./github-app.mjs'),{CITransport}=await import('./transport.mjs'),{LocalLeases}=await import('./leases.mjs'),{writeFileSync}=await import('node:fs');
 const config=await refusalPool(t),f=mutation?nightly():fixture(),get=f.api.get,events=[];let registered=false,completed=false;
 if(mutation)f.run.event='workflow_dispatch';
 if(mutation==='pending'||mode==='pending PR')f.run.status='pending';
 Object.assign(config,{host:'fixture.invalid',recipe:'/opt/waitron-disposable-fixture',repository:config.state,ci:{...policy,appEnv:config.state+'/app.env',appKey:config.state+'/app.pem'}});
 const file=config.state+'/config.json';writeFileSync(file,JSON.stringify(config));
 const override=(object,key,value)=>{const old=object[key];object[key]=value;t.after(()=>{object[key]=old;});};
 override(GithubApp.prototype,'get',async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'hosted'};
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.includes('/runners?'))return {total_count:registered?1:0,runners:registered?[{id:1001,name:'dt-123-789-1-901'}]:[]};
  if(path.endsWith('/actions/jobs/901'))return {...f.jobs[0],labels:mutation==='relabelled'?['ubuntu-latest']:f.jobs[0].labels,
   status:completed?'completed':'queued',conclusion:completed?'success':null,runner_id:completed?1001:0,runner_name:completed?'dt-123-789-1-901':null};
  return get(path);
 });
 override(GithubApp.prototype,'post',async(path,body)=>{assert.ok(path.endsWith('/runners/generate-jitconfig'));assert.deepEqual(body.labels,['self-hosted',mutation?'dt-123-789-1-mutation-ui-75':'dt-123-789-1-test-server-24']);registered=true;events.push('register');return {runner:{id:1001,name:'dt-123-789-1-901'},encoded_jit_config:'synthetic'};});
 override(GithubApp.prototype,'delete',async path=>{assert.ok(path.endsWith('/runners/1001'));registered=false;events.push('deregister');});
 for(const method of ['healthy','transfer','prepare','execute','destroy','inspect'])override(CITransport.prototype,method,async lease=>{
  if(method==='healthy')return true;
  events.push(method);
  if(method==='execute'){if(mutation)assert.equal(lease.deadline-lease.createdAt,65*60000);completed=true;return 0;}
  if(method==='inspect')return {resourceId:lease.resourceId,absent:true};
 });
 const result=await main([file,'job','789','901']);assert.equal(result.cleanup,'absent');
 if(mutation==='relabelled'){
  assert.equal(result.code,125);assert.match(result.error,/Mutation assignment changed/);
  assert.deepEqual(events,['transfer','prepare','destroy','inspect']);
 }else{
  assert.equal(result.code,0);
  assert.deepEqual(events,['transfer','prepare','register','execute','destroy','inspect','deregister']);
 }
 assert.ok(new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6}).inspect().slots.every(slot=>slot.state==='free'&&!slot.ciInvocation));
});

for(const [label,conclusion,runner,late,wantCancel] of [
 ['skipped without runner', 'skipped',null,false,true],['skipped with zero runner','skipped',0,false,true],
 ['skipped after assignment','skipped',42,false,false],['failed without runner','failure',null,false,false],
 ['cancelled without runner','cancelled',null,false,false],['assigned after marker','skipped',null,true,false]
])test(`overflow handles a completed ${label}`,async()=>{
 const f=fixture(),get=f.api.get,api=routingVariables(f.api),ci=(await controller.findAutomatic({api,policy,limit:1}))[0];
 const skipped={...f.jobs[0],id:999,name:'server-probe',labels:['self-hosted','dt-123-789-1-server-probe-1'],status:'completed',conclusion,runner_id:runner};
 f.jobs.push(skipped);let posts=0,marker='{}';
 f.api.get=async path=>path.endsWith('/DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:marker}:path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('/DISPOSABLE_TESTS_HOSTED_ATTEMPTS'));marker=body.value;if(late)skipped.runner_id=42;};
 f.api.post=async path=>{assert.equal(path,'/repos/fixture/waitron/actions/runs/789/cancel');assert.equal(marker,'{"789":2}');posts++;};
 await controller.overflowOrdinary({local:f.local,api:f.api,policy,ci});
 assert.equal(posts,wantCancel?1:0);assert.equal(marker,wantCancel?'{"789":2}':'{}');
});

function pagedJobFixture(fault,count=84){
 const f=fixture(),get=f.api.get,target=f.jobs[0],pages=[];
 f.jobs.splice(0,f.jobs.length,...Array.from({length:count-1},(_,index)=>({...target,id:1000+index,name:'completed job',status:'completed',runner_id:1,labels:['ubuntu-latest']})),target);
 f.api.get=async(path,options)=>{
  if(!path.includes('/jobs?'))return get(path,options);
  const params=new URL('https://fixture.invalid'+path).searchParams,size=Number(params.get('per_page')),page=Number(params.get('page')??1);
  if(size>30)throw new Error('HTTP 502 on 100-record job pages');
  pages.push(page);
  let jobs=f.jobs.slice((page-1)*size,page*size);
  if(page===2 && fault==='empty')jobs=[];
  if(page===2 && fault==='duplicate')jobs=[f.jobs[0],...jobs.slice(1)];
  return {total_count:f.jobs.length+(page===2 && fault==='changed-count'?1:0),jobs};
 };
 return {...f,target,pages};
}

test('a long-queued 256-job run reaches capacity and pickup with its last job intact',async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=pagedJobFixture(undefined,256);
 Object.assign(f.run,{status:'queued',created_at:new Date(Date.now()-7200000).toISOString()});
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
 const {api,runs}=await controller.readAutomaticPass({api:f.api,policy,leases});
 const snapshot=await controller.overflowInventory({api,policy,runs});
 assert.deepEqual(snapshot.get(f.run.id).jobs,f.jobs);
 const admitted=await controller.findAutomatic({api,policy,runs,limit:1});
 assert.deepEqual(admitted.map(ci=>[ci.runId,ci.jobId,ci.jobKey]),[[789,901,'test-server-24']]);
 assert.deepEqual(f.pages,[1,2,3,4,5,6,7,8,9]);
});

test('capacity refuses a 257-job run without using a partial count',async()=>{
 const f=pagedJobFixture(undefined,257);
 await assert.rejects(controller.overflowInventory({api:f.api,policy}),/Incomplete job inventory/);
});

for(const fault of ['changed-count','duplicate','empty'])test(`other jobs remain available when a queued job page fails (${fault})`,async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 const old={...f.run,id:790,status:'queued',created_at:new Date(Date.now()-5400000).toISOString()};
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
 const posts=[];f.api.post=async path=>posts.push(path);
 const events=[];t.mock.method(console,'error',line=>events.push(JSON.parse(line)));
 let inventory=pagedJobFixture(fault);
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?status=queued'))return {total_count:1,workflow_runs:[old]};
  if(path.includes('/runs/790/attempts/'))return inventory.api.get(path,options);
  return get(path,options);
 };
 const scan=()=>controller.readAutomaticPass({api:f.api,policy,leases});
 const pass=await scan();
 assert.deepEqual(events,[{event:'automatic-ci-job-inventory-incomplete',runId:790,attempt:old.run_attempt}]);
 assert.equal(pass.complete,false);
 assert.deepEqual([...pass.runs.keys()],[789]);
 const admitted=await controller.findAutomatic({api:pass.api,policy,runs:pass.runs,limit:1});
 assert.deepEqual(admitted.map(ci=>ci.jobId),[901]);
 assert.deepEqual(posts,[]);
 assert.deepEqual(leases.inspect().ignoredEmptyRuns??[],[]);
 inventory=pagedJobFixture();
 const stable=await scan();
 assert.equal(stable.complete,true);
 assert.deepEqual([...stable.runs.keys()].sort(),[789,790]);
 const limited=Object.assign(new Error('rate limited'),{status:429}),read=inventory.api.get;
 inventory.api.get=async(path,options)=>{
  if(path.endsWith('page=2'))throw limited;
  return read(path,options);
 };
 await assert.rejects(scan(),error=>error===limited);
});

test('a queued run above the job limit leaves other work available and marks the count incomplete',async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 const large={...f.run,id:790,event:'schedule',workflow_id:999,path:'.github/workflows/mutation.yml',
  status:'queued',pull_requests:[],created_at:new Date(Date.now()-7200000).toISOString()};
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?status=queued'))return {total_count:1,workflow_runs:[large]};
  if(path.includes('/runs/790/attempts/'))return {total_count:257,jobs:[{...f.jobs[0],run_id:790}]};
  return get(path,options);
 };
 const posts=[];f.api.post=async path=>posts.push(path);
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
 const pass=await controller.readAutomaticPass({api:f.api,policy,leases});
 assert.equal(pass.complete,false);
 assert.deepEqual([...pass.runs.keys()],[789]);
 const admitted=await controller.findAutomatic({api:pass.api,policy,runs:pass.runs,limit:1});
 assert.deepEqual(admitted.map(ci=>ci.jobId),[901]);
 assert.deepEqual(posts,[]);
 assert.deepEqual(leases.inspect().ignoredEmptyRuns??[],[]);
});

test('a running attempt over 256 jobs leaves pickup open for other runs without publishing a partial count',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,served=[];
 const large={...f.run,id:788,event:'workflow_dispatch',pull_requests:[]};
 f.jobs.length=1;
 f.api.get=async(path,options)=>{
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.includes('/runs?status=in_progress'))return {total_count:2,workflow_runs:[large,f.run]};
  if(path.includes('/runs/788/attempts/'))return {total_count:257,jobs:[{...f.jobs[0],run_id:788}]};
  return get(path,options);
 };
 const api=routingVariables(f.api);
 await automaticTick({configuration:'/fixture/config',config,api,transport:{healthy:async()=>true},
  runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.deepEqual(served,[901]);
 assert.equal((await api.get('/DISPOSABLE_TESTS_CAPACITY')).value,'');
});

test('automatic pickup admits a page-three job when 100-record job pages answer 502',async()=>{
 const f=pagedJobFixture();
 const admitted=await controller.findAutomatic({api:f.api,policy,limit:1});
 assert.deepEqual(admitted.map(ci=>[ci.runId,ci.jobId,ci.jobKey]),[[789,901,'test-server-24']]);
 assert.deepEqual(f.pages,[1,2,3]);
});
for(const fault of ['empty','duplicate','changed-count'])test(`a ${fault} later job page refuses ordinary admission`,async()=>{
 const f=pagedJobFixture(fault);
 await assert.rejects(controller.findOrdinary({api:f.api,policy,approvedHead:head,runId:789,jobId:901,automatic:true}),/job inventory/);
});

test('force cancellation reads the assigned sibling on page three before changing the run',async()=>{
 const f=pagedJobFixture(),get=f.api.get;
 f.run.status='queued';f.jobs[0]=f.target;
 f.jobs[f.jobs.length-1]={...f.target,id:2000,status:'in_progress',runner_id:77};
 f.api.get=async(path,options)=>path.endsWith('/actions/jobs/901')?f.target:get(path,options);
 f.api.post=async()=>assert.fail('An assigned sibling must prevent cancellation');
 const result=await controller.cancelCIJob({api:f.api,repository:policy.repository,ci:{repositoryId:123,workflowId:456,workflowSha:head,runId:789,attempt:1,jobId:901},force:true});
 assert.deepEqual(result,{pending:true});assert.deepEqual(f.pages,[1,2,3]);
});

for(const count of [1000,1001])test(`force cancellation preserves the ${count}-job inventory boundary`,async()=>{
 const f=pagedJobFixture(),get=f.api.get;let posts=0;
 f.run.status='queued';
 f.jobs.splice(0,f.jobs.length,f.target,...Array.from({length:count-1},(_,index)=>({...f.target,id:1000+index,status:'completed',runner_id:0})));
 f.api.get=async(path,options)=>path.endsWith('/actions/jobs/901')?f.target:get(path,options);
 f.api.post=async path=>{assert.ok(path.endsWith('/force-cancel'));posts++;f.run.status='completed';};
 const work=controller.cancelCIJob({api:f.api,repository:policy.repository,ci:{repositoryId:123,workflowId:456,workflowSha:head,runId:789,attempt:1,jobId:901},force:true});
 if(count===1000){await work;assert.equal(posts,1);assert.equal(f.pages.length,34);}
 else {await assert.rejects(work,/Incomplete cancellation job inventory/);assert.equal(posts,0);}
});

for(const [count,pages] of [[84,[1,2,3]],[256,[1,2,3,4,5,6,7,8,9]]]){
for(const assigned of [true,false])test(`overflow reads the last-page sibling among ${count} jobs before ${assigned?'preserving':'cancelling'} the run`,async()=>{
 const f=pagedJobFixture(undefined,count),get=f.api.get,posts=[];
 for(const job of f.jobs)if(job!==f.target){job.conclusion='skipped';job.runner_id=0;}
 f.jobs[count-2]={...f.target,id:2000,status:assigned?'in_progress':'queued',runner_id:assigned?77:0};
 f.api.get=async(path,options)=>path.endsWith('/actions/jobs/901')?f.target:get(path,options);
 f.api.post=async path=>{posts.push(path);f.run.status='completed';};
 const api=routingVariables(f.api),ci={repositoryId:123,workflowId:456,workflowSha:head,sourceSha:head,runId:789,attempt:1,jobId:901};
 await controller.overflowOrdinary({local:f.local,api,policy,ci});
 assert.deepEqual(posts,assigned?[]:['/repos/fixture/waitron/actions/runs/789/cancel']);
 assert.deepEqual(await controller.hostedAttempts({api,policy}),assigned?{}:{789:2});
});

for(const assigned of [true,false])test(`hosted-attempt recovery reads the last-page sibling among ${count} jobs before ${assigned?'resending cancellation for':'forcing cancellation for'} the run`,async()=>{
 const f=pagedJobFixture(undefined,count),posts=[];f.run.status='queued';
 for(const job of f.jobs)if(job!==f.target){job.conclusion='skipped';job.runner_id=0;}
 f.jobs[count-2]={...f.target,id:2000,status:assigned?'in_progress':'queued',runner_id:assigned?77:0};
 f.api.post=async path=>{posts.push(path);};
 const api=routingVariables(f.api);
 await api.patch('/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_HOSTED_ATTEMPTS',{name:'DISPOSABLE_TESTS_HOSTED_ATTEMPTS',value:'{"789":2}'});
 assert.deepEqual(await controller.recoverHostedAttempts({api,policy}),{789:2});
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/'+(assigned?'cancel':'force-cancel')]);
 assert.deepEqual(f.pages,pages);
});

for(const success of [true,false])test(`hosted-retry qualification checks the ${success?'successful':'failed'} summary on the last of ${pages.length} pages`,async()=>{
 const f=pagedJobFixture(undefined,count);Object.assign(f.run,{run_attempt:2,status:'completed',conclusion:'success'});
 for(const job of f.jobs)Object.assign(job,{run_attempt:2,status:'completed',conclusion:'success',runner_id:42,labels:['ubuntu-latest']});
 f.jobs[0].name='typecheck';f.jobs[count-1].name='summary';f.jobs[count-1].conclusion=success?'success':'failure';
 f.api.jobLog=async()=>`git log -1 --format=%H\n${head}`;
 const result=controller.qualifyOrdinaryHosted({api:f.api,policy,retry:{runId:789,sourceSha:head,previousAttempt:1}});
 if(success)assert.deepEqual(await result,{runId:789,attempt:2,sourceSha:head,sourceTree:'4'.repeat(40),route:'hosted',typecheck:1000,summary:901});
 else await assert.rejects(result,/Hosted retry summary did not qualify/);
 assert.deepEqual(f.pages,pages);
});
}

for(const abort of [false,true])test(`job pages ${abort?'stop after an abort':'all receive the caller signal'}`,async()=>{
 const f=pagedJobFixture(),get=f.api.get,stop=new AbortController(),signals=[];
 f.api.get=async(path,options)=>{
  if(path.includes('/jobs?')){signals.push(options?.signal);assert.equal(options?.signal,stop.signal);options.signal.throwIfAborted();}
  const answer=await get(path,options);
  if(abort && path.includes('/jobs?'))stop.abort();
  return answer;
 };
 const result=controller.findOrdinary({api:f.api,policy,approvedHead:head,runId:789,jobId:901,automatic:true,signal:stop.signal});
 if(abort){await assert.rejects(result,{name:'AbortError'});assert.deepEqual(f.pages,[1]);}
 else {assert.equal((await result).jobId,901);assert.equal(signals.length,3);assert.deepEqual(f.pages,[1,2,3]);}
});

test('a refused capacity snapshot leaves a full manual pool unchanged',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.includes('/actions/runs?')?{total_count:1,workflow_runs:[{...f.run,repository:{id:999}}]}:get(path);
 f.api.post=async()=>assert.fail('No cancellation from an unreadable snapshot');
 assert.deepEqual(await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api)}),{code:0,served:0});
});

test('capacity publication waits a minute while a completed slot refills',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 for(let slot=0;slot<4;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 f.jobs.splice(3);f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 let now=Date.now(),release,writes=0;const held=new Promise(resolve=>release=resolve);t.after(()=>release());t.mock.method(Date,'now',()=>now);
 const api=routingVariables(f.api),observed=new Proxy(api,{get(target,key){if(key==='patch')return async(path,...args)=>{if(path.endsWith('/DISPOSABLE_TESTS_CAPACITY'))writes++;return target.patch(path,...args);};return Reflect.get(target,key);}});
 await automaticTick({configuration:'/fixture/config',config,api:observed,transport:{healthy:async()=>true},runWorker:async ci=>{if(ci.jobId===901)await held;if(ci.jobId===903){now+=31000;release();}return {code:0};}});
 assert.equal(writes,1);
});

for(const [label,slow,initial] of [['immediate',false,''],['delayed',true,''],['malformed',false,'{bad']])test(`full-pool capacity passes keep their minute cadence across restarts after ${label} publication`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 f.jobs.length=0;let now=Date.now(),capacity=initial,writes=0,publishedAt;t.mock.method(Date,'now',()=>now);
 const firstPassAt=now;
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.endsWith('DISPOSABLE_TESTS_CAPACITY')){
   if(slow && !writes)now+=1000;
   return {value:capacity,updated_at:publishedAt};
  }
  return get(path);
 };
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_CAPACITY'));writes++;capacity=body.value;if(slow)now+=35000;publishedAt=new Date(now).toISOString();};
 const tick=()=>automaticTick({configuration:'/fixture/config',config,api:f.api});
 await tick();
 if(slow){
  const {observedAt,serverOccupancyObservedAt}=JSON.parse(capacity);
  assert.equal(observedAt,firstPassAt);
  assert.equal(serverOccupancyObservedAt,firstPassAt+1000);
 }
 now+=30000;await tick();assert.equal(writes,1);
 now+=30000;await tick();assert.equal(writes,2);
});

for(const marker of [0,1,2])test(`automatic overflow respects recorded intent with marker ${marker}`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get,actions=[];let value=marker?JSON.stringify({789:marker}):'{}',capacity='';
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value}:path.endsWith('DISPOSABLE_TESTS_CAPACITY')?{value:capacity}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6}),before=leases.inspect();
 f.api.post=async path=>actions.push(path);f.api.patch=async(path,body)=>{if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))value=body.value;else if(path.endsWith('DISPOSABLE_TESTS_CAPACITY'))capacity=body.value;};
 await automaticTick({configuration:'/fixture/config',config,api:f.api,runWorker:async()=>assert.fail('Pool is full')});
 assert.deepEqual(actions,marker===1?[]:[`/repos/fixture/waitron/actions/runs/789/${marker===2?'force-cancel':'cancel'}`]);
 assert.equal(value,JSON.stringify({789:marker===1?1:2}));assert.deepEqual(leases.inspect(),before);
});

test('a stale hosted marker is retired while later attempts remain eligible',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,served=[],writes=[];let value='{"789":2}';
 f.run.run_attempt=3;f.jobs.forEach(job=>{job.run_attempt=3;job.labels=job.labels.map(label=>label.replace('-789-1-','-789-3-'));});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 f.api.patch=async(path,body)=>{if(!path.endsWith('DISPOSABLE_TESTS_CAPACITY')){writes.push([path,body]);value=body.value;}};
 await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.deepEqual(served,[901,902,903,904,905]);assert.deepEqual(writes,[[`/repos/${policy.repository}/actions/variables/DISPOSABLE_TESTS_HOSTED_ATTEMPTS`,{name:'DISPOSABLE_TESTS_HOSTED_ATTEMPTS',value:'{}'}]]);
});

test('automatic worker failure retires its intent without invoking fallback',async()=>{
 const f=fixture(),ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];let pending;
 const leases={inspect:()=>({slots:[{state:'free'}],ciInvocation:pending}),setInvocation:value=>{pending=value;},clearInvocation:()=>{pending=undefined;}};
 const get=f.api.get;f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const calls=[];
 const result=await controller.executeOrdinary({api:f.api,policy,ci,leases,lane:'I',automatic:true,transport:{healthy:async()=>false},fallback:async()=>{calls.push('fallback');return {retry:true};}});
 assert.equal(result.code,125);assert.equal(result.retry,false);assert.deepEqual(calls,[]);assert.equal(pending,undefined);
});


test('automatic capacity publication ignores deleted runs in retained hosted markers',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 let capacity='',markerWrites=0,marker=JSON.stringify({777:2});
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:marker}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('DISPOSABLE_TESTS_CAPACITY')?{value:capacity}:path.endsWith('/runs/777')?Promise.reject(Object.assign(new Error('Not Found'),{status:404})):get(path);
 f.api.patch=async(path,body)=>{if(path.endsWith('DISPOSABLE_TESTS_CAPACITY'))capacity=body.value;else {markerWrites++;marker=body.value;}};
 const result=await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async()=>({code:0})});
 assert.equal(result.served,5);assert.equal(JSON.parse(capacity).slots,6);assert.equal(markerWrites,1);assert.equal(marker,'{}');
});

for(const [label,output] of [['bounded','x'.repeat(6000)],['partial line','guest partial '+JSON.stringify({event:'github-request-counts',requests:2})+'\nreal error\n'],['short lines','x\n'.repeat(3000)]])test('the real automatic worker tags bounded stderr and forwards the original bytes: '+label,async t=>{
 const {writeFileSync}=await import('node:fs'),{automaticTick}=await import('./control.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get;f.jobs.splice(1);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);
 const node=process.execPath,worker=config.state+'/stderr-worker';
 const count=JSON.stringify({event:'github-request-counts',requests:1})+'\n';
 writeFileSync(worker,'#!'+node+'\n'+'process.stderr.write('+JSON.stringify(count)+');process.stderr.write('+JSON.stringify(output)+');process.exit(125);\n',{mode:0o700});
 const error=console.error,write=process.stderr.write,records=[],forwarded=[];
 t.after(()=>{process.execPath=node;console.error=error;process.stderr.write=write;});
 console.error=line=>{records.push(JSON.parse(line));};process.stderr.write=data=>{forwarded.push(Buffer.from(data));return true;};process.execPath=worker;
 let result;
 try{result=await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),transport:{healthy:async()=>true}});}
 finally{process.execPath=node;console.error=error;process.stderr.write=write;}
 const diagnostics=records.filter(row=>row.event==='automatic-ci-admission-stderr');
 assert.equal(result.served,1);assert.equal(diagnostics.map(row=>row.stderr).join(''),output.startsWith('guest')?'guest partial real error\n':output.slice(0,4096));
 assert.ok(diagnostics.length<=forwarded.length+1,'A chunk of short lines must not create one tagged record per line');
 for(const row of diagnostics){assert.equal(row.runId,789);assert.equal(row.attempt,1);assert.equal(row.jobId,901);assert.ok(Number.isFinite(Date.parse(row.at)));}
 assert.equal(Buffer.concat(forwarded).toString(),'{"event":"github-request-counts","requests":1}\n'+output);
});

for(const state of ['replaced','closed','closed-with-current-other','merged-empty-links','assigned','current-fail-fast','unknown-link','foreign','main','schedule','advanced-during-read','incomplete-jobs'])test(`dead-run reconciliation handles ${state}`,async()=>{
 const f=fixture(),get=f.api.get,posts=[];let refreshes=0;
 const obsolete=!['current-fail-fast','unknown-link','foreign','main','schedule'].includes(state);
 if(state==='merged-empty-links'||state==='unknown-link')f.run.pull_requests=[];
 if(state==='foreign')f.run.head_repository={id:999};
 if(state==='main')f.run.event='push';
 if(state==='schedule')f.run.event='schedule';
 if(['main','schedule'].includes(state))f.run.pull_requests=[];
 if(state==='assigned'){f.jobs[0].runner_id=42;f.jobs[0].status='in_progress';}
 if(state==='current-fail-fast'){f.jobs[0].status='completed';f.jobs[0].conclusion='cancelled';}
 f.api.get=async(path,options)=>{
  if(path.includes('/pulls?state=open')&&state==='closed-with-current-other')return [{number:13,state:'open',head:{sha:head,repo:{id:123}},base:{repo:{id:123}}}];
  if(path.includes('/pulls?state=open')&&['merged-empty-links','unknown-link'].includes(state))return [];
  if(path.endsWith('/pulls/12'))return {number:12,state:['closed','closed-with-current-other','merged-empty-links','main','schedule'].includes(state)?'closed':'open',head:{sha:obsolete?'a'.repeat(40):head,repo:{id:123}},base:{repo:{id:123}}};
  if(path.endsWith('/commits/'+head+'/pulls')&&state==='unknown-link')return [];
  if(path.endsWith('/runs/789')&&state==='advanced-during-read')return {...f.run,run_attempt:++refreshes===1?1:2};
  if(path.includes('/jobs?')&&state==='incomplete-jobs')return {total_count:6,jobs:f.jobs};
  return get(path,options);
 };
 f.api.post=async path=>posts.push(path);
 const errors=[];
 assert.equal(typeof controller.reconcileDeadRuns,'function');
 await controller.reconcileDeadRuns({api:f.api,policy,onError:error=>errors.push(error.message)});
 assert.deepEqual(posts,obsolete&&!['advanced-during-read','incomplete-jobs'].includes(state)?['/repos/fixture/waitron/actions/runs/789/'+(state==='assigned'?'cancel':'force-cancel')]:[]);
 if(state==='incomplete-jobs')assert.match(errors.join(),/inventory/);
});
for(const state of ['completed','missing','active','pending-move','closed-before-retry'])test(`dead-run reconciliation retires only finished hosted markers: ${state}`,async()=>{
 const f=fixture(),get=f.api.get;let value=JSON.stringify({789:['pending-move','closed-before-retry'].includes(state)?2:1});const posts=[];
 f.api.get=async(path,options)=>{
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value};
  if(path.includes('/runs?'))return {total_count:0,workflow_runs:[]};
  if(path.endsWith('/pulls/12')&&state==='closed-before-retry')return {number:12,state:'closed',head:{sha:head,repo:{id:123}},base:{repo:{id:123}}};
  if(path.endsWith('/runs/789')){
   if(state==='missing')throw Object.assign(new Error('Gone'),{status:404});
   return {...f.run,status:['completed','closed-before-retry','pending-move'].includes(state)?'completed':'in_progress',conclusion:state==='completed'?'success':state==='pending-move'?'cancelled':null};
  }
  return get(path,options);
 };
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'));value=body.value;};
 f.api.post=async path=>posts.push(path);
 assert.equal(typeof controller.reconcileDeadRuns,'function');
 await controller.reconcileDeadRuns({api:f.api,policy});
 assert.deepEqual(JSON.parse(value),['completed','missing','closed-before-retry'].includes(state)?{}:{789:state==='pending-move'?2:1});assert.deepEqual(posts,[]);
});
for(const short of [false,true])test(`a full pool still cancels an obsolete run with a ${short?'short':'complete'} run list`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get,posts=[];
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'full-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 f.api.get=async(path,options)=>{
  if(short && path.includes('/runs?status=in_progress'))return {total_count:2,workflow_runs:[f.run]};
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.endsWith('/pulls/12'))return {number:12,state:'closed',head:{sha:head,repo:{id:123}},base:{repo:{id:123}}};
  return get(path,options);
 };
 f.api.post=async path=>posts.push(path);
 await automaticTick({configuration:'/fixture/config',config,api:f.api,runWorker:async()=>assert.fail('Pool is full')});
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/force-cancel']);
});
for(const source of ['scheduled','fork','short list'])test(`old empty queued ${source} runs are cancelled once, then omitted across controller restarts`,async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,posts=[],logs=[];let jobReads=0;
 const ghost={...f.run,id:790,event:'schedule',workflow_id:999,path:'.github/workflows/server-health.yml',status:'queued',pull_requests:[],created_at:new Date(Date.now()-7200000).toISOString()};
 if(source==='fork')Object.assign(ghost,{event:'pull_request',head_repository:{id:999}});
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?')&&path.includes('status=queued'))return {total_count:source==='short list'?2:1,workflow_runs:[ghost]};
  if(path.includes('/runs/790/attempts/')){jobReads++;return {total_count:0,jobs:[]};}
  return get(path,options);
 };
 f.api.post=async path=>{posts.push(path);throw Object.assign(new Error('GitHub refused (409)'),{status:409});};
 const log=console.log;console.log=line=>logs.push(JSON.parse(line));
 try{for(let restart=0;restart<2;restart++){
  const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
  const pass=await controller.readAutomaticPass({api:f.api,policy,leases});
  assert.deepEqual([...pass.runs.keys()],[789]);
  assert.deepEqual([...(await controller.overflowInventory({api:pass.api,policy,runs:pass.runs})).keys()],[789]);
 }}finally{console.log=log;}
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/790/cancel','/repos/fixture/waitron/actions/runs/790/force-cancel']);
 assert.equal(logs.filter(row=>row.event==='automatic-ci-empty-run-ignored'&&row.runId===790).length,1);
 assert.equal(jobReads,1,'A remembered attempt must not be read again');
 ghost.run_attempt=2;
 await controller.readAutomaticPass({api:f.api,policy,leases:new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6})});
 assert.equal(posts.length,4,'A new attempt must not inherit the ignored attempt');
});
test('automatic pickup cleans empty scheduled runs even with a full pool',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get,posts=[];
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'full-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 Object.assign(f.run,{event:'schedule',path:'.github/workflows/server-health.yml',workflow_id:999,status:'queued',pull_requests:[],created_at:new Date(Date.now()-7200000).toISOString()});
 f.jobs.length=0;
 f.api.get=async(path,options)=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path,options);
 f.api.post=async path=>{posts.push(path);throw Object.assign(new Error('Cannot cancel'),{status:409});};
 await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),runWorker:async()=>assert.fail('Pool is full')});
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/cancel','/repos/fixture/waitron/actions/runs/789/force-cancel']);
});
for(const state of ['young','fresh-retry','running','has-jobs','foreign','invalid-time'])test(`empty-run cleanup preserves ${state} runs`,async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,posts=[];
 f.run.status=state==='running'?'in_progress':'queued';
 f.run.created_at=state==='invalid-time'?'invalid':new Date(Date.now()-(state==='young'?3599000:7200000)).toISOString();
 if(state==='foreign')f.run.repository={id:999};
 if(state==='fresh-retry')Object.assign(f.run,{run_attempt:2,run_started_at:new Date().toISOString()});
 f.api.get=async(path,options)=>path.includes('/jobs?')&&state!=='has-jobs'?{total_count:0,jobs:[]}:get(path,options);
 f.api.post=async path=>posts.push(path);
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
 assert.deepEqual([...(await controller.readAutomaticPass({api:f.api,policy,leases})).runs.keys()],[789]);
 assert.deepEqual(posts,[]);
});
test('old queued work shares its job inventory with later capacity reads',async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;let reads=0;
 Object.assign(f.run,{status:'queued',created_at:new Date(Date.now()-7200000).toISOString()});
 f.api.get=async(path,options)=>{if(path.includes('/jobs?'))reads++;return get(path,options);};
 const pass=await controller.readAutomaticPass({api:f.api,policy,leases:new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6})});
 await controller.overflowInventory({api:pass.api,policy,runs:pass.runs});
 assert.equal(reads,1);
});
test('known ignored attempts do not consume the repository run allowance',async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
 const ghosts=Array.from({length:11},(_,i)=>({...f.run,id:1000+i,status:'queued',created_at:new Date(Date.now()-7200000).toISOString()}));
 for(const run of ghosts)leases.ignoreEmptyRun(run.id+':1');
 const runs=[...ghosts,...Array.from({length:90},(_,i)=>({...f.run,id:2000+i,status:'queued'}))];
 const pages=[];
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?')){
   if(path.includes('status=in_progress') || path.includes('status=pending'))return {total_count:0,workflow_runs:[]};
   const page=Number(new URL('https://fixture.test'+path).searchParams.get('page')??1);if(path.includes('status='))pages.push(page);
   return {total_count:101,workflow_runs:runs.slice((page-1)*100,page*100)};
  }
  return get(path,options);
 };
 const pass=await controller.readAutomaticPass({api:f.api,policy,leases});
 assert.equal(pass.runs.size,90);assert.deepEqual(pages,[1,2]);
 runs.splice(0,runs.length,...Array.from({length:101},(_,i)=>({...f.run,id:3000+i,status:'queued'})));pages.length=0;
 await assert.rejects(controller.readAutomaticPass({api:f.api,policy,leases}),{code:'CI_REPOSITORY_RUN_LIMIT'});
 assert.deepEqual(pages,[1,2]);
});
test('overlapping automatic passes send one cancellation pair for an empty run',async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),posts=[],logs=[];
 Object.assign(f.run,{event:'schedule',status:'queued',created_at:new Date(Date.now()-7200000).toISOString()});f.jobs.length=0;
 f.api.post=async path=>posts.push(path);
 const log=console.log;console.log=line=>logs.push(JSON.parse(line));
 try{await Promise.all([1,2].map(()=>controller.readAutomaticPass({api:f.api,policy,
  leases:new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6})})));}
 finally{console.log=log;}
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/cancel','/repos/fixture/waitron/actions/runs/789/force-cancel']);
 assert.equal(logs.length,1);
});

for(const shared of [true,false])test(`complete-looking ten-row inventory recovers omitted queued work with shared=${shared}`,async()=>{
 const f=fixture(),get=f.api.get;
 f.run.status='queued';
 const queued=Array.from({length:10},(_,i)=>({...f.run,id:1000+i,workflow_id:999}));
 const running={...f.run,id:2000,status:'in_progress',workflow_id:999};
 const completed={...f.run,id:3000,status:'completed'};
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?')){
   if(path.includes('status=queued'))return {total_count:10,workflow_runs:queued};
   if(path.includes('status=in_progress'))return {total_count:1,workflow_runs:[running]};
   if(path.includes('status=pending'))return {total_count:0,workflow_runs:[]};
   assert.equal(path,'/repos/fixture/waitron/actions/runs?per_page=100');
   return {total_count:5000,workflow_runs:[completed,{...queued[0],status:'in_progress'},...queued.slice(1),running,f.run,
    ...Array.from({length:87},(_,i)=>({...completed,id:4000+i}))]};
  }
  return get(path,options);
 };
 const pass=shared?await controller.readAutomaticPass({api:f.api,policy}):undefined;
 const selected=await controller.findAutomatic({api:pass?.api??f.api,policy,limit:1,runs:pass?.runs});
 assert.deepEqual(selected.map(ci=>[ci.runId,ci.attempt,ci.jobId]),[[789,1,901]]);
 if(pass){
  assert.equal(pass.runs.size,12);
  assert.equal(pass.runs.get(1000).status,'queued','A recent overlap must not replace the filtered observation');
  assert.equal(pass.runs.has(3000),false);
  assert.equal(pass.runs.has(2000),true);
 }
});
for(const fault of ['http','shape','duplicate','short'])test(`failed recent-run ${fault} read retains filtered candidates`,async t=>{
 const f=fixture(),get=f.api.get,errors=[];
 t.mock.method(console,'error',line=>errors.push(JSON.parse(line)));
 f.api.get=async(path,options)=>{
  if(path==='/repos/fixture/waitron/actions/runs?per_page=100'){
   if(fault==='http')throw Object.assign(new Error('Recent list unavailable'),{status:503});
   return fault==='shape'?{total_count:1,workflow_runs:null}:fault==='short'?{total_count:5000,workflow_runs:[f.run]}:{total_count:2,workflow_runs:[f.run,f.run]};
  }
  return get(path,options);
 };
 const pass=await controller.readAutomaticPass({api:f.api,policy});
 assert.deepEqual((await controller.findAutomatic({api:pass.api,policy,limit:1,runs:pass.runs})).map(ci=>ci.jobId),[901]);
 assert.equal(errors.length,1);assert.equal(errors[0].event,'automatic-ci-recent-runs-pending');
});

for(const shared of [true,false])for(const status of [401,403,429])test(`recent-run refusal stops discovery: shared=${shared}, status=${status}`,async()=>{
 const f=fixture(),get=f.api.get;
 f.api.get=async(path,options)=>{
  if(path==='/repos/fixture/waitron/actions/runs?per_page=100')throw Object.assign(new Error('Refused'),{status,...(status===429?{retryAt:Date.now()+60000}:{})});
  return get(path,options);
 };
 await assert.rejects(shared?controller.readAutomaticPass({api:f.api,policy}):controller.findAutomatic({api:f.api,policy,limit:1}),{status});
});
test('a recovered stale empty run follows existing cleanup',async t=>{
 const {LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,posts=[];
 Object.assign(f.run,{status:'queued',event:'schedule',workflow_id:999,created_at:new Date(Date.now()-7200000).toISOString()});f.jobs.length=0;
 f.api.get=async(path,options)=>path.includes('/runs?')&&path.includes('status=')?{total_count:0,workflow_runs:[]}:get(path,options);
 f.api.post=async path=>posts.push(path);
 const pass=await controller.readAutomaticPass({api:f.api,policy,leases:new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6})});
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/cancel','/repos/fixture/waitron/actions/runs/789/force-cancel']);
 assert.equal(pass.runs.has(789),false);
});

test('one automatic pass shares run, PR and job observations across its readers',async()=>{
 const f=fixture(),get=f.api.get,reads=[];
 f.api.get=async(path,options)=>{reads.push(path);if(path.includes('/pulls?state=open'))return [{number:12,state:'open',head:{sha:head,repo:{id:123}},base:{repo:{id:123}}}];return get(path,options);};
 assert.equal(typeof controller.readAutomaticPass,'function');
 const pass=await controller.readAutomaticPass({api:f.api,policy});
 await controller.reconcileDeadRuns({api:f.api,policy,pass,hosted:{}});
 assert.equal((await controller.findAutomatic({api:pass.api,policy,limit:1,runs:pass.runs})).length,1);
 assert.equal((await controller.overflowInventory({api:pass.api,policy,runs:pass.runs,includeHosted:false})).size,1);
 assert.deepEqual(reads.filter(path=>path.includes('/runs?')).sort(),[
  '/repos/fixture/waitron/actions/runs?per_page=100',
  '/repos/fixture/waitron/actions/runs?status=in_progress&per_page=100',
  '/repos/fixture/waitron/actions/runs?status=queued&per_page=100',
  '/repos/fixture/waitron/actions/workflows/322140533/runs?status=pending&per_page=100',
 ]);
 assert.equal(reads.filter(path=>path.includes('/pulls?state=open')).length,1);
 assert.equal(reads.filter(path=>path.includes('/jobs?')).length,1);
 assert.equal(reads.filter(path=>path.endsWith('/runs/789')||path.endsWith('/pulls/12')).length,0);
});

test('passes within a minute reuse each open run job list and read it again after a minute',async t=>{
 const f=fixture(),get=f.api.get,originalNow=Date.now;let reads=0,elapsed=0;
 Date.now=()=>originalNow()+elapsed;t.after(()=>{Date.now=originalNow;});
 f.api.get=async(path,options)=>{if(path.includes('/runs/789/attempts/1/jobs?'))reads++;return get(path,options);};
 const jobLists=new Map(),pass=async()=>{
  const observed=await controller.readAutomaticPass({api:f.api,policy,jobLists});
  assert.equal((await controller.findAutomatic({api:observed.api,policy,runs:observed.runs,limit:6})).length,5);
  assert.equal((await controller.overflowInventory({api:observed.api,policy,runs:observed.runs,includeHosted:false})).size,1);
 };
 await pass();assert.equal(reads,1);
 elapsed=30000;await pass();assert.equal(reads,1,'a pass 30 seconds later reuses the job list');
 elapsed=61000;await pass();assert.equal(reads,2,'a job list older than a minute is read again');
 f.api.get=async(path,options)=>path.includes('/runs?')?{total_count:0,workflow_runs:[]}:get(path,options);
 await controller.readAutomaticPass({api:f.api,policy,jobLists});assert.equal(jobLists.size,0,'a run no longer open leaves the cache');
});
test('a repository named like a run path keeps its open run job list between passes',async()=>{
 const f=fixture(),get=f.api.get,named={...policy,repository:'runs/123'};let reads=0;
 f.api.get=async(path,options)=>{if(path.includes('/runs/789/attempts/1/jobs?'))reads++;return get(path,options);};
 const jobLists=new Map();
 for(let pass=0;pass<2;pass++){
  const observed=await controller.readAutomaticPass({api:f.api,policy:named,jobLists});
  assert.equal((await controller.overflowInventory({api:observed.api,policy:named,runs:observed.runs,includeHosted:false})).size,1);
 }
 assert.equal(reads,1);
});
test('a job list rebuilt late in a pass from pages that pass read earlier keeps the earlier read time',async t=>{
 const f=fixture(),get=f.api.get,originalNow=Date.now,started=originalNow();let reads=0,elapsed=0;
 Date.now=()=>started+elapsed;t.after(()=>{Date.now=originalNow;});
 f.api.get=async(path,options)=>{if(path.includes('/runs/789/attempts/1/jobs?'))reads++;return get(path,options);};
 const jobLists=new Map(),first=await controller.readAutomaticPass({api:f.api,policy,jobLists});
 assert.equal((await controller.findAutomatic({api:first.api,policy,runs:first.runs,limit:6})).length,5);
 assert.equal(reads,1);
 elapsed=61000;
 const snapshot=await controller.overflowInventory({api:first.api,policy,runs:first.runs,includeHosted:false});
 assert.equal(reads,1,'the pass reuses its own page reads');
 assert.ok(snapshot.get(789).observedAt<=started,'the snapshot carries the time its pages were read');
 elapsed=90000;
 const second=await controller.readAutomaticPass({api:f.api,policy,jobLists});
 await controller.overflowInventory({api:second.api,policy,runs:second.runs,includeHosted:false});
 assert.equal(reads,2,'a list whose pages are 90 seconds old is read again');
});
test('a pickup list built from a page the pass read earlier keeps that earlier read time',async t=>{
 const f=fixture(),originalNow=Date.now,started=originalNow();let elapsed=0;
 Date.now=()=>started+elapsed;t.after(()=>{Date.now=originalNow;});
 const jobLists=new Map(),first=await controller.readAutomaticPass({api:f.api,policy,jobLists}),path=`/repos/${policy.repository}/actions/runs/789/attempts/1/jobs`;
 await first.api.get(path+'?per_page=30&page=1');
 elapsed=30000;
 assert.equal((await controller.findAutomatic({api:first.api,policy,runs:first.runs,limit:6})).length,5);
 assert.ok(jobLists.get(path).observedAt<=started,'the list carries the pass read time, not the pickup time');
});
test('a dead-run cancellation reads assignment fresh while a younger cached job list shows none',async()=>{
 const f=fixture(),get=f.api.get,posts=[];let closed=false;
 f.api.get=async(path,options)=>path.endsWith('/pulls/12')&&closed?{number:12,state:'closed',head:{sha:head,repo:{id:123}},base:{repo:{id:123}}}:
  path.includes('/pulls?state=open')&&closed?[]:path.includes('/jobs?')?structuredClone(await get(path,options)):get(path,options);
 f.api.post=async path=>posts.push(path);
 const jobLists=new Map(),first=await controller.readAutomaticPass({api:f.api,policy,jobLists});
 await controller.overflowInventory({api:first.api,policy,runs:first.runs,includeHosted:false});
 closed=true;f.jobs[0].runner_id=42;f.jobs[0].status='in_progress';
 const pass=await controller.readAutomaticPass({api:f.api,policy,jobLists});
 assert.equal([...jobLists.values()][0]?.jobs[0].runner_id,null,'the younger cached list still shows no runner');
 await controller.reconcileDeadRuns({api:f.api,policy,pass,hosted:{}});
 assert.deepEqual(posts,['/repos/fixture/waitron/actions/runs/789/cancel']);
});
test('one controller tick lists a run jobs once across passes within a minute and publishes that list time',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases,withAvailableSlot}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get,originalNow=Date.now,started=Date.now();let reads=0,elapsed=0,passes=0;
 Date.now=()=>originalNow()+elapsed;t.after(()=>{Date.now=originalNow;});
 f.jobs.splice(3);
 for(let slot=0;slot<4;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 let finishSlow;const slow=new Promise(resolve=>{finishSlow=resolve;});
 f.api.get=async path=>{if(path.includes('/runs/789/attempts/1/jobs?'))reads++;
  // The second pass starts 40 seconds after the first.
  if(path.endsWith('DISPOSABLE_TESTS_HEAD') && ++passes===2)elapsed=40000;
  return path.endsWith('DISPOSABLE_TESTS_MODE')?{value:'server'}:path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);};
 const api=routingVariables(f.api),capacity='/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_CAPACITY';
 await api.patch(capacity,{value:JSON.stringify({observedAt:started-30000})});
 const result=await automaticTick({configuration:'/fixture/config.json',config,api,transport:{healthy:async()=>true},runWorker:ci=>withAvailableSlot(config,async({leases})=>{
  const lease=leases.reserveLocal(ciRequest('I',ci)).lease;
  if(ci.jobId===901)await slow;
  if(ci.jobId===903)finishSlow();
  leases.release(lease,{resourceId:lease.resourceId,absent:true});return {code:0};
 })});
 assert.equal(result.served,3,'two free slots serve the third job in a later pass of the same tick');
 assert.equal(reads,1);
 const published=JSON.parse((await api.get(capacity)).value).observedAt;
 assert.ok(published>=started && published<started+40000,'capacity published 40 seconds later carries the job list time');
});

test('a large unrelated workflow queue does not stop ordinary pickup',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,ids=[];
 f.api.get=async(path,options)=>{
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.endsWith('DISPOSABLE_TESTS_MODE'))return {value:'server'};
  if(path.includes('/actions/runs?')&&path.includes('status=in_progress'))return {total_count:101,workflow_runs:[f.run,...Array.from({length:99},(_,i)=>({...f.run,id:1000+i,workflow_id:999}))]};
  return get(path,options);
 };
 f.api.post=async()=>assert.fail('No cancellation is justified by a partial inventory');
 const result=await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async ci=>{ids.push(ci.jobId);return {code:0};}});
 assert.equal(result.code,0);assert.deepEqual(ids,[901,902,903,904,905]);
});
test('shared capacity keeps the observation time from before worker waits',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 const now=Date.now,start=now();let clock=start,capacity='{}';Date.now=()=>clock;t.after(()=>{Date.now=now;});
 f.api.get=async(path,options)=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('DISPOSABLE_TESTS_CAPACITY')?{value:capacity}:get(path,options);
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_CAPACITY'));capacity=body.value;};
 await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async()=>{clock=start+30000;return {code:0};}});
 assert.equal(JSON.parse(capacity).observedAt,start);
});

for(const mode of ['move','pending first','assigned','free','owned','recover','short','released','local-late','head','permission','main'])test(`full-pool overflow wiring handles ${mode}`,async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),{ciRequest}=await import('./ci-identity.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get,actions=[],served=[],errors=[];
 t.mock.method(console,'error',line=>errors.push(JSON.parse(line)));
 const ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];if(mode==='main')f.run.event='push';
 if(mode!=='free')for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot})
  .reserveLocal(mode==='owned'&&slot===0?ciRequest('I',ci):{lane:'I',turn:'manual-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 let value=mode==='recover'?'{"789":2}':'{}',jobReads=0,requests=0;const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
 const pending={...f.run,id:788,status:'pending',created_at:new Date(Date.now()-240000).toISOString()};
 const waiting={...f.jobs[0],id:900,run_id:788,name:'changes',labels:['self-hosted','dt-123-788-1-changes-1']};
 f.api.get=async path=>{
  requests++;
  if(mode==='pending first'){
   if(path.includes('/runs?')&&!path.includes('status='))return {total_count:2,workflow_runs:[f.run,pending]};
   if(path.includes('/runs/788/')&&path.includes('/jobs?'))return {total_count:1,jobs:[waiting]};
   if(path.endsWith('/runs/788')||path.endsWith('/runs/788/attempts/1'))return pending;
   if(path.endsWith('/actions/jobs/900'))return waiting;
  }
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS'))return {value};
  if(path.endsWith('DISPOSABLE_TESTS_CAPACITY'))return {value:''};
  if(path.endsWith('/actions/jobs/901'))return f.jobs[0];
  if(path.endsWith('/pulls/12')&&mode==='head'&&value!=='{}')return {...await get(path),state:'closed'};
  if(path.includes('/jobs?')){
   jobReads++;if(mode==='assigned'&&value!=='{}')f.jobs[1].runner_id=42;
   return {total_count:f.jobs.length+(mode==='short'?1:0),jobs:mode==='short'&&path.endsWith('page=2')?[]:f.jobs};
  }
  return get(path);
 };
 f.api.patch=async(path,body)=>{requests++;if(path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')){
  value=body.value;
  if(value!=='{}'&&mode==='released'){const slot=leases.inspect().slots[0];leases.release(slot.lease,{resourceId:slot.lease.resourceId,absent:true});}
  if(value!=='{}'&&mode==='local-late'){const slot=leases.inspect().slots[0];leases.release(slot.lease,{resourceId:slot.lease.resourceId,absent:true});new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot:0}).reserveLocal(ciRequest('I',ci));}
 }};
 // Capacity publication has its own readback; keep that unrelated fixture state.
 const api=new Proxy(f.api,{get(target,key){
  if(key==='get')return path=>path.endsWith('DISPOSABLE_TESTS_CAPACITY')?(requests++,mode==='permission'?Promise.reject(Object.assign(new Error('Not authorised'),{status:403})):Promise.resolve({value:api.capacity??''})):target.get(path);
  if(key==='patch')return (path,body)=>path.endsWith('DISPOSABLE_TESTS_CAPACITY')?(requests++,api.capacity=body.value,Promise.resolve()):target.patch(path,body);
  return Reflect.get(target,key);
 }});
 f.api.post=async path=>{requests++;actions.push(path.split('/').at(-1));};
 const tick=automaticTick({configuration:'/fixture/config',config,api,transport:{healthy:async()=>true},runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 if(mode==='permission')await assert.rejects(tick,error=>error.status===403);else await tick;
 assert.deepEqual(actions,['move','pending first'].includes(mode)?['cancel']:mode==='recover'?['force-cancel']:[]);
 assert.equal(value,['move','pending first','recover'].includes(mode)?'{"789":2}':'{}');
 assert.deepEqual(served,mode==='free'?[901,902,903,904,905]:[]);
 if(mode==='permission'){assert.equal(jobReads,0);assert.ok(errors.some(row=>row.event==='automatic-ci-capacity-pending'));}else assert.ok(jobReads>0);
 if(['move','recover','owned'].includes(mode))t.diagnostic(`${mode}: ${requests} API requests in the controlled full-pool tick`);
});

test('a failed hosted recovery leaves unrelated local pickup available',async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,served=[],errors=[];
 t.mock.method(console,'error',line=>errors.push(JSON.parse(line)));
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('DISPOSABLE_TESTS_HOSTED_ATTEMPTS')?{value:'{"790":2}'}:
  path.endsWith('/runs/790')?Promise.reject(new Error('Recovery read unavailable')):get(path);
 await automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 assert.deepEqual(served,[901,902,903,904,905]);
 assert.ok(errors.some(row=>row.event==='automatic-ci-overflow-pending'&&row.runId===790));
});

for(const age of ['fresh','stale','aging','gone'])test(`workers use ${age} shared admission before taking a guest`,async t=>{
 const {automaticJob}=await import('./control.mjs'),{CITransport}=await import('./transport.mjs');
 const config=await refusalPool(t),f=fixture(),get=f.api.get,ci=(await controller.findAutomatic({api:f.api,policy,limit:1}))[0];
 config.host='new.invalid';config.recipe='/opt/waitron-disposable-fixture';config.slotHosts=Array(6).fill('new.invalid');let permissions=0,elapsed=0;const now=Date.now();t.mock.method(Date,'now',()=>now+elapsed);
 f.api.get=async path=>{if(path.endsWith('fork-pr-contributor-approval'))permissions++;return path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.includes('/runners?')?{total_count:0,runners:[]}:get(path);};
 for(const [name,method] of Object.entries({healthySlots:async()=>{if(age==='aging' || age==='gone')elapsed=2000;if(age==='gone')f.jobs.length=0;return [0];},healthy:async()=>true,transfer:async()=>{throw new Error('fixture transfer failed');},destroy:async()=>{},inspect:async({resourceId})=>({resourceId,absent:true})}))t.mock.method(CITransport.prototype,name,method);
 const result=await automaticJob({config,api:f.api,runId:789,jobId:901,admission:{ci,checkedAt:now-(age==='stale'?61000:age==='aging' || age==='gone'?59000:0)}});
 if(age==='gone'){assert.equal(result.code,75);assert.equal(result.reason,'job-no-longer-queued');}
 else{assert.equal(result.code,125);assert.match(result.error,/fixture transfer failed/);assert.equal(result.cleanup,'absent');}
 assert.equal(permissions,age==='fresh'?0:1,'fresh per-run permission evidence is shared; stale evidence is reread');
});

for(const mode of ['fresh','stale','expired-refresh'])test(`pickup sends bounded ${mode} admission to its workers`,async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 const now=Date.now();let elapsed=0,permissions=0;const admissions=[];t.mock.method(Date,'now',()=>now+elapsed);
 f.api.get=async path=>{if(path.endsWith('fork-pr-contributor-approval')){permissions++;if(mode==='expired-refresh' && permissions>1)elapsed+=61000;}return path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);};
 await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),transport:{healthy:async()=>{if(mode!=='fresh')elapsed=61000;return true;}},
  runWorker:async(ci,admission)=>{admissions.push({ci,admission});return {code:0};}});
 assert.equal(admissions.length,mode==='expired-refresh'?0:5);
 for(const {ci,admission} of admissions){assert.deepEqual(admission?.ci,ci);assert.ok(admission.checkedAt>=now+(mode==='fresh'?0:61000) && admission.checkedAt<=Date.now());}
 assert.ok(mode==='fresh'?permissions===1:permissions>=2);
});

for(const fork of [true,false])test(`shared pickup rejects ${fork?'fork code even with contributor approval':'unapproved same-repository code'}`,async t=>{
 const {automaticTick}=await import('./control.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get,admissions=[],refusals=[];let permissionReads=0;
 if(fork)f.run.head_repository.id=999;
 t.mock.method(console,'error',line=>refusals.push(JSON.parse(line)));
 f.api.get=async path=>{if(path.endsWith('fork-pr-contributor-approval')){permissionReads++;return {approval_policy:fork?'all_external_contributors':'first_time_contributors'};}return path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:get(path);};
 await automaticTick({configuration:'/fixture/config',config,api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async ci=>{admissions.push(ci);return {code:0};}});
 assert.deepEqual(admissions,[]);
 if(!fork){assert.equal(permissionReads,1);assert.ok(refusals.some(row=>row.event==='automatic-ci-refused' && /External contributor approval/.test(row.error)));}
});

for(const [state,count] of [['completed',47],['in_progress',5]])test(`overflow selection skips an older PR with ${count} ${state} jobs`,async()=>{
 const f=fixture(),get=f.api.get;
 f.jobs.push(...Array.from({length:count},(_,i)=>({...f.jobs[0],id:2000+i,name:'useful-'+i,status:state,conclusion:state==='completed'?'success':null,runner_id:42,labels:['ubuntu-latest']})));
 const run={...f.run,id:790,created_at:new Date(Date.now()-90000).toISOString(),pull_requests:[{number:13}],referenced_workflows:f.run.referenced_workflows.map(value=>({...value,ref:'refs/pull/13/merge'}))};
 const jobs=f.jobs.slice(0,5).map((job,i)=>({...job,id:1001+i,run_id:790,labels:job.labels.map(label=>label.replace('-789-','-790-'))}));
 const api={get:async(path,options)=>path.endsWith('/actions/runs/790')?run:path.includes('/runs/790/attempts/')?{total_count:jobs.length,jobs}:path.endsWith('/pulls/13')?{number:13,state:'open',head:{sha:head,repo:{id:123}},base:{repo:{id:123}}}:path.endsWith('/actions/jobs/1001')?jobs[0]:get(path,options)};
 const found=await controller.findAutomatic({api,policy,limit:1,onePerRun:true,untouched:true,runs:new Map([[789,f.run],[790,run]])});
 assert.deepEqual(found.map(ci=>ci.jobId),[1001]);
});

test('overflow selection skips an older workflow without hosted-marker support',async()=>{
 const f=fixture(),get=f.api.get,run={...f.run,id:790,head_sha:execution,pull_requests:[{number:13}],created_at:new Date(Date.now()-90000).toISOString()};
 const jobs=f.jobs.map((job,i)=>({...job,id:1001+i,run_id:790,head_sha:execution,labels:job.labels.map(label=>label.replace('-789-','-790-'))}));
 const api={get:async(path,options)=>path.endsWith('/actions/runs/790')?run:path.includes('/runs/790/attempts/')?{total_count:jobs.length,jobs}:
  path.endsWith('/pulls/13')?{number:13,state:'open',head:{sha:execution,repo:{id:123}},base:{repo:{id:123}}}:
  path.endsWith('/commits/'+execution)?{sha:execution,commit:{tree:{sha:'4'.repeat(40)}}}:
  path.includes('/contents/')&&path.endsWith(head)?{encoding:'base64',content:Buffer.from('old workflow').toString('base64')}:get(path,options)};
 const found=await controller.findAutomatic({api,policy,limit:1,onePerRun:true,untouched:true,runs:new Map([[789,f.run],[790,run]])});
 assert.deepEqual(found.map(ci=>ci.jobId),[1001]);
});


test('worker-only quota observations route new placements away while existing labels drain, then reset',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs');
 const {GithubApp,withQuotaObserver}=await import('./github-app.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 let now=120000,used='3999',capacity='',writes=0;const served=[];t.mock.method(Date,'now',()=>now);
 t.mock.method(globalThis,'fetch',async()=>new Response('{}',{headers:{'x-ratelimit-resource':'core','x-ratelimit-used':used,'x-ratelimit-reset':'240'}}));
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});
 leases.reserveLocal({lane:'I',turn:'active',snapshot:'a'.repeat(64),argv:['true']});const before=leases.inspect();
 f.jobs.splice(1);f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('DISPOSABLE_TESTS_CAPACITY')?{value:capacity}:get(path);
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_CAPACITY'));capacity=body.value;writes++;};
 const worker=new GithubApp({});worker.token=async()=>'synthetic';
 const observe=()=>withQuotaObserver(()=>worker.get('/fixture'),until=>leases.holdQuota(until));
 const tick=()=>automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true},runWorker:async ci=>{served.push(ci.jobId);return {code:0};}});
 await observe();await tick();assert.equal(JSON.parse(capacity).slots,6);
 now=181000;used='4000';await observe();await tick();assert.equal(JSON.parse(capacity).slots,0);
 const zero=capacity;now=239999;await tick();assert.equal(capacity,zero);assert.equal(writes,2);
 now=242001;await tick();assert.equal(JSON.parse(capacity).slots,6);assert.equal(writes,3);
 assert.deepEqual(served,[901,901,901,901]);const after=leases.inspect();delete after.quotaHoldUntil;assert.deepEqual(after,before);
});

test('a quota hold suppresses forward overflow without discarding a full pool',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'full-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6});leases.holdQuota(Date.now()+600000);const before=leases.inspect();
 let capacity='';const actions=[];
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('DISPOSABLE_TESTS_CAPACITY')?{value:capacity}:path.endsWith('/actions/jobs/901')?f.jobs[0]:get(path);
 f.api.patch=async(path,body)=>{actions.push(path);if(path.endsWith('DISPOSABLE_TESTS_CAPACITY'))capacity=body.value;};
 f.api.post=async path=>actions.push(path);
 await automaticTick({configuration:'/fixture/config',config,api:f.api,runWorker:async()=>assert.fail('Full pool')});
 assert.equal(JSON.parse(capacity).slots,0);assert.deepEqual(actions,['/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_CAPACITY']);assert.deepEqual(leases.inspect(),before);
});


for(const entry of ['manual','control'])test(`the ${entry} entry records loopback quota headers in its durable ledger`,async t=>{
 const {main}=await import('./'+entry+'.mjs'),{GithubApp}=await import('./github-app.mjs'),{writeFileSync}=await import('node:fs');
 const {createServer}=await import('node:http'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t);
 Object.assign(config,{host:'fixture.invalid',recipe:'/opt/waitron-disposable-fixture',repository:config.state,ci:{...policy,appEnv:config.state+'/app.env',appKey:config.state+'/app.pem'}});
 const file=config.state+'/config.json';writeFileSync(file,JSON.stringify(config));
 const reset=Math.floor(Date.now()/1000)+600,server=createServer((req,res)=>{
  res.setHeader('x-ratelimit-resource','core');res.setHeader('x-ratelimit-used','4000');res.setHeader('x-ratelimit-reset',String(reset));
  res.end(JSON.stringify({value:req.url.endsWith('DISPOSABLE_TESTS_HEAD')?head:req.url.endsWith('DISPOSABLE_TESTS_MODE')?'hosted':'{}'}));
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const fetch=globalThis.fetch;t.mock.method(globalThis,'fetch',(url,options)=>fetch(`http://127.0.0.1:${server.address().port}`+new URL(url).pathname,options));
 t.mock.method(GithubApp.prototype,'token',async()=>'synthetic');
 const result=await main([file,entry==='manual'?'--once':'status']);assert.equal(entry==='manual'?result:result.code,0);
 assert.equal(new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6}).inspect().quotaHoldUntil,reset*1000);
});


test('a quota hold first observed during inventory prevents forward movement',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 for(let slot=0;slot<6;slot++)new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6,slot}).reserveLocal({lane:'I',turn:'held-'+slot,snapshot:'a'.repeat(64),argv:['true']});
 const leases=new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6}),now=Date.now();
 let capacity='';const writes=[];
 f.api.get=async path=>{
  if(path.endsWith('DISPOSABLE_TESTS_HEAD'))return {value:''};
  if(path.endsWith('DISPOSABLE_TESTS_CAPACITY'))return {value:capacity};
  if(path.includes('/jobs?'))leases.holdQuota(now+600000);
  if(path.endsWith('/actions/jobs/901'))return f.jobs[0];return get(path);
 };
 f.api.patch=async(path,body)=>{writes.push(path);if(path.endsWith('DISPOSABLE_TESTS_CAPACITY'))capacity=body.value;};f.api.post=async path=>writes.push(path);
 await automaticTick({configuration:'/fixture/config',config,api:f.api});
 assert.equal(JSON.parse(capacity).slots,0);
 const {slots,serverSlots,serverRunning,serverOccupied,serverPromised}=JSON.parse(capacity);
 assert.deepEqual({slots,serverSlots,serverRunning,serverOccupied,serverPromised},{slots:0,serverSlots:6,serverRunning:6,serverOccupied:6,serverPromised:0});
 assert.deepEqual(writes,['/repos/fixture/waitron/actions/variables/DISPOSABLE_TESTS_CAPACITY']);
});

test('a held zero-capacity snapshot gets a fresh timestamp each publishing minute',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),config=await refusalPool(t),f=fixture(),get=f.api.get;
 let now=120000,writes=0,capacity=JSON.stringify({observedAt:0,slots:0});t.mock.method(Date,'now',()=>now);f.jobs.length=0;
 new LocalLeases(config.state+'/ledger',{hostGeneration:'test',slots:6}).holdQuota(900000);
 f.api.get=async path=>path.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:path.endsWith('DISPOSABLE_TESTS_CAPACITY')?{value:capacity}:get(path);
 f.api.patch=async(path,body)=>{assert.ok(path.endsWith('DISPOSABLE_TESTS_CAPACITY'));capacity=body.value;writes++;};
 const tick=()=>automaticTick({configuration:'/fixture/config',config,api:f.api,transport:{healthy:async()=>true}});
 await tick();assert.equal(writes,1);assert.equal(JSON.parse(capacity).observedAt,120000);assert.equal(JSON.parse(capacity).slots,0);
 now=150000;await tick();assert.equal(writes,1);
 now=181000;await tick();assert.equal(writes,2);assert.equal(JSON.parse(capacity).observedAt,181000);assert.equal(JSON.parse(capacity).slots,0);
});

test('a full ledger admits work after archiving only completed attempts',async t=>{
 const {automaticTick}=await import('./control.mjs'),{LocalLeases}=await import('./leases.mjs'),fs=await import('node:fs');
 const config=await refusalPool(t),leases=new LocalLeases(config.state+'/ledger',config),f=fixture(),get=f.api.get;
 const history={slot:0,generation:1,fingerprint:'a'.repeat(64)};
 leases.transaction(state=>{
  state.slots[0].generation=1;
  for(let i=1;i<=9998;i++)state.turns['I:ci-700-1-'+(10000+i)]=history;
  state.turns['I:ci-700-2-9999']=state.turns['I:manual']=history;
 });
 f.api.get=async url=>url.endsWith('DISPOSABLE_TESTS_HEAD')?{value:''}:url.endsWith('/actions/runs?per_page=100')?
  {total_count:1,workflow_runs:[{...f.run,id:700,status:'completed'}]}:get(url);
 let result;
 await automaticTick({config,api:routingVariables(f.api),transport:{healthy:async()=>true},runWorker:async()=>{
  result??=leases.reserveLocal({lane:'I',turn:'next',snapshot:head.padEnd(64,'1'),argv:['true']});return {code:0};
 }});
 assert.equal(result?.created,true);
 assert.deepEqual(Object.keys(leases.inspect().turns).sort(),['I:ci-700-2-9999','I:manual','I:next']);
 assert.deepEqual(JSON.parse(fs.readFileSync(config.state+'/'+fs.readdirSync(config.state).find(n=>n.endsWith('.json')))),Object.fromEntries(Array.from({length:9998},(_,i)=>['I:ci-700-1-'+(10001+i),history])));
});

test('old queued attempts reuse nonempty lists but need fresh evidence to cancel',async t=>{
 const f=fixture(),get=f.api.get,jobLists=new Map(),posts=[];let reads=0;
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 Object.assign(f.run,{status:'queued',created_at:new Date(Date.now()-7200000).toISOString()});
 f.api.get=async(path,options)=>{
  if(path.includes('/runs?'))return path.includes('status=queued')?{total_count:1,workflow_runs:[f.run]}:{total_count:0,workflow_runs:[]};
  if(path.includes('/jobs?'))reads++;
  return get(path,options);
 };
 f.api.post=async path=>posts.push(path);
 const leases={inspect:()=>({}),ignoreEmptyRun:()=>true};
 const pass=()=>controller.readAutomaticPass({api:f.api,policy,leases,jobLists});
 const first=await pass();
 await controller.findAutomatic({api:first.api,policy,runs:first.runs,limit:6});
 t.mock.timers.tick(30000);await pass();assert.equal(reads,1);
 const key=[...jobLists.keys()][0];assert.ok(key);
 t.mock.timers.tick(30000);f.jobs.length=0;await pass();
 assert.equal(reads,2);assert.equal(posts.length,2);
 jobLists.set(key,{jobs:[],total_count:0,observedAt:Date.now()});
 f.jobs.push({id:906});await pass();assert.equal(reads,3);assert.equal(posts.length,2);
});

for(const scenario of ['one place','fill','refusal','expiry','late reply','rate limit','overflow','cancel','late admission'])test('changes before older tests: '+scenario,async t=>{
 const cancelled=new AbortController(),logs=[],overflow=scenario==='overflow';
 t.mock.method(console,'error',line=>logs.push(JSON.parse(line)));
 const f=fixture(),get=f.api.get,runs=new Map([[789,f.run]]),pages=[],refused=[],budget=new AbortController();
 const planners=new Map();
 for(const id of [790,791,792]){
  runs.set(id,{...f.run,id});
  planners.set(id,{...f.jobs[0],id:id+200,run_id:id,name:'changes',labels:['self-hosted','dt-123-'+id+'-1-'+(id===790?'test-ui-1':'changes-1')]});
 }
 const api={get:async(path,options)=>{
  const id=Number(/\/runs\/(\d+)/.exec(path)?.[1]);
  if(path.includes('/jobs?')){
   pages.push(id);
   if(id===792 && scenario==='cancel'){cancelled.abort();budget.abort();throw cancelled.signal.reason;}
   if(id===790 && scenario==='expiry'){budget.abort();throw budget.signal.reason;}
   if(id===792 && scenario==='late reply')budget.abort();
   if(id===792 && scenario==='rate limit')throw Object.assign(new Error('limited'),{status:429});
   if(planners.has(id))return {total_count:1,jobs:[planners.get(id)]};
  }
  if(path.endsWith('/runs/792') && scenario==='late admission')budget.abort();
  if(path.endsWith('/runs/'+id))return id===791 && scenario==='refusal'?{...runs.get(id),head_sha:execution}:runs.get(id);
  return get(path,options);
 }};
 const selection=controller.findAutomatic({api,policy,runs,limit:overflow || scenario==='one place'?1:3,
  signal:cancelled.signal,untouched:overflow,onePerRun:overflow,
  budgetSignal:budget.signal,onRefused:job=>refused.push(job.jobId)});
 if(scenario==='cancel')return assert.rejects(selection,{name:'AbortError'});
 if(scenario==='rate limit')return assert.rejects(selection,{status:429});
 const jobs=await selection;
 if(overflow){assert.deepEqual(jobs.map(job=>job.jobId),[901]);assert.deepEqual(pages,[789]);return;}
 if(['expiry','late admission','late reply'].includes(scenario))assert.ok(logs.some(row=>
  row.event==='automatic-ci-diagnostic-budget' && row.message==='selection stopped: pass budget'));
 assert.deepEqual(jobs.map(job=>job.jobId),scenario==='fill'?[991,992,901]:scenario==='refusal'?[992,901,902]:scenario==='one place'?[991]:scenario==='expiry'?[901,902,903]:[991,901,902]);
 assert.deepEqual(refused,scenario==='refusal'?[991]:[]);
 assert.deepEqual(pages,scenario==='expiry'?[789,790]:scenario==='one place'?[789,790,791]:[789,790,791,792]);
});
