import {withRequestCounts,withQuotaObserver} from './github-app.mjs';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, chmodSync, rmSync, readFileSync, readdirSync, realpathSync, lstatSync, unlinkSync, statSync} from 'node:fs';
import {join, resolve, isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {LocalLeases,configuredSlots,configuredMemory,refuseLegacy,withAvailableSlot,DEFAULT_TURN_MINUTES,MAX_TURN_MINUTES} from './leases.mjs';
export {refuseLegacy,withAvailableSlot} from './leases.mjs';
import {withKernelLock} from './kernel-lock.mjs';
import {runLocal} from './local.mjs';
import {SSHTransport, runProcess, protectOutputStreams} from './transport.mjs';


function privateDirectory(path) {
  const info=lstatSync(path);
  assert.ok(info.isDirectory() && !info.isSymbolicLink() && info.uid===process.getuid() &&
    (info.mode&0o077)===0,'Temporary state must be a private owned directory');
}

export async function withTemporaryState(state,work) {
  const temporary=join(state,'tmp'),ledger=join(state,'ledger');
  try { privateDirectory(temporary); }
  catch(error) { if(error.code!=='ENOENT') throw error;mkdirSync(temporary,{mode:0o700}); }
  // Only this private owned container has its owner access restored. Orphan
  // children may retain files, but their housekeeping cannot stop guest recovery.
  chmodSync(temporary,0o700);
  let hasLedger=true;
  try { privateDirectory(ledger); }
  catch(error) { if(error.code!=='ENOENT') throw error;hasLedger=false; }
  const sweep=()=>{
    let incomplete=false;
    try {
      for(const name of readdirSync(temporary)) {
        try { rmSync(join(temporary,name),{recursive:true,force:true}); }
        catch { incomplete=true; }
      }
      if(hasLedger) {
        privateDirectory(ledger);
        for(const name of readdirSync(ledger)) if(/^state-[a-f0-9-]{36}\.tmp$/.test(name)) {
          try {
            const path=join(ledger,name),info=lstatSync(path);
            assert.ok(info.isFile() && !info.isSymbolicLink() && info.uid===process.getuid() &&
              (info.mode&0o077)===0,'Unowned ledger temporary');
            unlinkSync(path);
          } catch { incomplete=true; }
        }
      }
    } catch { incomplete=true; }
    if(incomplete) console.error('Temporary cleanup incomplete; private files retained');
  };
  sweep();
  const previous=process.env.TMPDIR;
  process.env.TMPDIR=temporary;
  try { return await work(); }
  finally {
    if(previous===undefined) delete process.env.TMPDIR; else process.env.TMPDIR=previous;
    sweep();
  }
}


export async function recoverState({leases,transport,signal=AbortSignal.timeout(120000)}) {
  const occupied=leases.inspect().slots.filter(slot=>slot.state!=='free');
  assert.ok(occupied.length<=1,'Automatic recovery supports one slot');
  const lease=occupied[0]?.lease;
  if (!lease) return {code:0,cleanup:'absent'};
  try {
    await transport.destroy(lease,{signal});
    const observed=await transport.inspect(lease,{signal});
    assert.ok(observed.resourceId===lease.resourceId && observed.absent===true,'Exact resource absence was not proved');
    assert.equal(leases.release(lease,observed),true,'Recorded lease release refused');
  } catch(error) { leases.release(lease,undefined); throw error; }
  return {code:0,cleanup:'absent',resourceId:lease.resourceId};
}

export async function reconcileManual({state,hostGeneration,slots=1,slot,transport,signal,deadline,ci,api}) {
  protectOutputStreams();
  if(slots>1 && slot===undefined){
    let busy=0,pending=0;
    for(let selected=0;selected<slots;selected++){
      let result;
      try{result=await reconcileManual({state,hostGeneration,slots,slot:selected,transport,signal,deadline,ci,api});}
      catch(error){signal?.throwIfAborted();pending++;console.error(JSON.stringify({event:'slot-recovery-pending',slot:selected,error:error.message}));continue;}
      if(result.code===75){if(result.reason==='controller-busy')busy++;else pending++;continue;}
      assert.equal(result.code,0,'Slot recovery failed');
    }
    return {code:0,cleanup:pending?'pending':busy?'live-owners-preserved':'absent',busy,pending};
  }
  const ownedState=slot===undefined?state:join(state,'slot-'+slot);
  return withKernelLock(ownedState,async()=>{
    refuseLegacy(state);
    return withTemporaryState(ownedState,async()=>{
      const leases=new LocalLeases(join(state,'ledger'),{hostGeneration,slots,slot});
      const recorded=leases.inspect().slots.find(slot=>slot.state!=='free')?.lease;
      const cleanup=AbortSignal.timeout(120000);
      const result=await recoverState({leases,transport,signal:signal?AbortSignal.any([signal,cleanup]):cleanup});
      const current=leases.inspect();
      if(current.ciInvocation || current.orphanRunners?.length || recorded?.ci){
        assert.ok(ci,'CI recovery requires the immutable App configuration');
        const {GithubApp}=await import('./github-app.mjs');
        const {cleanupRunners,recoverCanary,qualifyCanary,cancelCIJob,fallbackOrdinary}=await import('./ci-canary.mjs');
        api??=new GithubApp(ci);
        const reconcileCI=async()=>{
        await cleanupRunners({leases,api,repository:ci.repository,signal:cleanup});
        if(ci.workflowPath==='.github/workflows/ci.yml'){
          const pending=leases.inspect().ciInvocation;
          if(pending){
            assert.ok(pending.runId!==null,'Recorded ordinary CI run is missing');
            const identity={repositoryId:ci.repositoryId,workflowId:ci.workflowId,workflowSha:pending.workflowSha,
              runId:pending.runId,attempt:pending.attempt,jobId:pending.jobId};
            if(slots>1)console.error(JSON.stringify({event:'automatic-ci-recovery-released',runId:pending.runId,stage:pending.ordinaryStage??'unrecorded'}));
            else if(pending.ordinaryStage!==undefined){
              const outcome=await fallbackOrdinary({api,policy:ci,ci:identity,leases,automatic:slots>1,signal:cleanup});
              if(outcome.pending)return {code:75,reason:'ci-recovery-pending'};
            }
            else await cancelCIJob({api,repository:ci.repository,ci:identity,signal:cleanup});
            leases.clearInvocation(pending.nonce);
          }
          return result;
        }
        const invocation=await recoverCanary({api,leases,policy:ci,signal:cleanup});
        if(invocation){
          const run=await api.get(`/repos/${ci.repository}/actions/runs/${invocation.runId}`,{signal:cleanup});
          if(run.status==='completed'){
            await qualifyCanary({api,policy:ci,invocation,signal:cleanup});
            leases.clearInvocation(invocation.nonce);
          }
        }
        return result;
        };
        if(slots===1)return reconcileCI();
        const outcome=await withKernelLock(state,reconcileCI,{signal:cleanup});
        return outcome.code===75?{...outcome,reason:'ci-recovery-busy'}:outcome;
      }
      return result;
    });
  },{deadline,signal});
}

export async function main(args) {
  protectOutputStreams();
  const remote=args.length>=8 && args[1]==='remote' && args[6]==='--';
  const bundled=args[1]==='--bundle' && (args.length===3 || (args.length===5 && args[3]==='--minutes'));
  const bootstrap=args.length===2 && args[1]==='--bootstrap';
  const reconciling=args.length===2 && args[1]==='--once';
  assert.ok(bootstrap || reconciling || bundled || remote || (args.length>=5 && args[3]==='--'),
    'Usage: manual.mjs CONFIG LANE CLOUD_CHECKOUT -- COMMAND [ARGS] | CONFIG --once | CONFIG --bootstrap');
  let [configuration,lane,checkout,,...argv]=args;
  let remoteHost,remoteConfiguration;
  if(remote){[,,remoteHost,remoteConfiguration,lane,checkout,,...argv]=args;assert.match(remoteHost,/^[a-zA-Z0-9][a-zA-Z0-9.:-]*$/);assert.match(remoteConfiguration,/^\/opt\/waitron-disposable-controller-[a-zA-Z0-9_-]+\/config\.json$/);}
  if(bundled){lane=args[2];argv=[];}
  const requestedMinutes = bundled ? args[4] : bootstrap || reconciling ? undefined : process.env.DISPOSABLE_TEST_MINUTES;
  const minutes = requestedMinutes === undefined ? DEFAULT_TURN_MINUTES : Number(requestedMinutes);
  assert.ok(requestedMinutes === undefined || (/^[1-9][0-9]?$/.test(requestedMinutes) && minutes <= MAX_TURN_MINUTES),
    `Turn minutes must be a whole number from 1 to ${MAX_TURN_MINUTES}`);
  if (!bootstrap && !reconciling) {
    assert.match(lane,/^[A-K]$/,'Invalid campaign lane');
    if(!bundled)assert.ok(argv.length>0 && argv[0] && argv.every(v=>!v.includes('\0')),'A literal command argument list is required');
  }
  const config=JSON.parse(readFileSync(configuration,'utf8'));
  if(config.ci!==undefined){const {validateCIConfig}=await import('./ci-canary.mjs');validateCIConfig(config);}
  else assert.deepEqual(Object.keys(config).sort(),['host','hostGeneration',...(config.hostMemoryMiB===undefined?[]:['hostMemoryMiB']),'mode','recipe','repository',...(config.slotHosts===undefined?[]:['slotHosts']),...(config.mode==='manual-slots'?['slots']:[]),'state','version']);
  const slots=configuredSlots(config);
  return withQuotaObserver(async()=>{
  assert.ok(typeof config.state==='string' && isAbsolute(config.state),'State needs an absolute path');
  const cancellation=new AbortController();
  const cancel=()=>cancellation.abort();
  for (const signal of ['SIGTERM','SIGINT','SIGHUP']) process.on(signal,cancel);
  let deadline,budget,admission,incoming,upload;
  let admitted=false;
  const withController=async work=>remote?work():!bootstrap && slots>1
    ?withAvailableSlot({...config,slots},context=>withTemporaryState(context.temporaryState,()=>work(context.leases)),{signal:cancellation.signal,
      ...(config.slotHosts===undefined?{}:{healthySlots:await new SSHTransport(config).healthySlots({signal:cancellation.signal,timeoutMs:2500})})})
    :withKernelLock(config.state,()=>{refuseLegacy(config.state);return withTemporaryState(config.state,()=>work());},{bootstrap,deadline,signal:cancellation.signal});
  let lastRecovery=-Infinity;
  const recover=async()=>{
    if(Date.now()-lastRecovery<30000)return;
    lastRecovery=Date.now();
    return reconcileManual({state:config.state,hostGeneration:config.hostGeneration,slots,
      transport:new SSHTransport(config),signal:cancellation.signal,deadline:Date.now()+7500,ci:config.ci});
  };
  try {
    if(bundled){
      incoming=mkdtempSync(join(tmpdir(),'disposable-upload-'));
      const received=await runProcess('python3',['-I','-B',new URL('./bundle.py',import.meta.url).pathname,'--receive',incoming],{inheritStdin:true,capture:true,signal:AbortSignal.any([cancellation.signal,AbortSignal.timeout(3300000)])});
      if(received.code===143){cancel();cancellation.signal.throwIfAborted();}
      assert.equal(received.code,0,'Manual upload refused');
      upload=JSON.parse(received.stdout);argv=upload.argv;
      assert.ok(Array.isArray(argv)&&argv.length>0&&argv[0]&&argv.every(v=>typeof v==='string'&&!v.includes('\0')),'A literal command argument list is required');
      process.stdin.once('end',cancel);process.stdin.resume();
    }
    deadline=Date.now()+7500;budget=AbortSignal.timeout(7500);admission=AbortSignal.any([cancellation.signal,budget]);
    const result=reconciling
      ? await recover()
      : await withController(async selected=>{
      cancellation.signal.throwIfAborted();
      if(!remote)refuseLegacy(config.state);
      if (bootstrap) {
        new LocalLeases(join(config.state,'ledger'),{hostGeneration:config.hostGeneration,slots,bootstrap:true,memory:configuredMemory(config)});
        if(slots>1)for(let slot=0;slot<slots;slot++)await withKernelLock(join(config.state,'slot-'+slot),async()=>({code:0}),{bootstrap:true,signal:cancellation.signal});
        return {code:0};
      }
      if(!bundled){
      const commonRead=await runProcess('git',['-c','core.fsmonitor=false','-C',resolve(checkout),'rev-parse','--path-format=absolute','--git-common-dir'],{capture:true,signal:admission});
      assert.equal(commonRead.code,0,'Cloud checkout could not be inspected');
      assert.equal(realpathSync(commonRead.stdout.trim()),realpathSync(config.repository),'This manual helper accepts only the configured Cloud repository');
      }
      let leases,transport;
      if(!remote){
      leases=selected??new LocalLeases(join(config.state,'ledger'),{hostGeneration:config.hostGeneration,slots});
      const state=leases.inspect();
      if (state.slots.some(slot=>slot.state!=='free')) return {code:75,reason:'recorded-slot-busy-or-quarantined'};
      transport=new SSHTransport({...config,slot:leases.slot});
      let healthy;
      try { healthy=await transport.healthy({signal:admission}); } catch { healthy=false; }
      if (!healthy) return {code:cancellation.signal.aborted?143:75,reason:'host-unavailable'};
      }
      if(remote){
        const seen=await runProcess('python3',['-I','-B',new URL('../../deploy/disposable-tests/ci-status.py',import.meta.url).pathname,'--remote',remoteHost,remoteConfiguration],{capture:true,signal:admission});
        const capacity=seen.code===0?JSON.parse(seen.stdout).slots?.free:undefined;
        if(capacity===0)return {code:75,reason:'recorded-slot-busy-or-quarantined'};
      }
      admitted=true;
      console.log(remote?`Disposable tests: remote controller ${remoteHost}`:`Disposable tests: ${config.mode}, generation ${config.hostGeneration}`);
      const temporary = incoming??mkdtempSync(join(tmpdir(), 'disposable-manual-'));
      try {
        const source = join(temporary, 'source.tar');
        let snapshot,privatePackages;
        if(bundled){
          snapshot=upload.snapshot;privatePackages=readdirSync(temporary).filter(name=>name==='ui.tgz' || /^contract-[0-9]+\.[0-9]+\.[0-9]+\.tgz$/.test(name)).map(name=>join(temporary,name));
        }else{
        const copied = await runProcess('python3', ['-I', '-B', new URL('./snapshot.py', import.meta.url).pathname, 'create', resolve(checkout), source], {signal: cancellation.signal, capture: true});
        assert.equal(copied.code, 0, 'Source snapshot failed');
        snapshot = JSON.parse(copied.stdout).sha256;
        const selected=await runProcess('python3',['-I','-B',new URL('./private-packages.py',import.meta.url).pathname,'select',source],{signal:cancellation.signal,capture:true});
        assert.equal(selected.code,0,'Captured source needs reviewed private releases');
        const privateFiles=JSON.parse(selected.stdout);
        assert.ok(Array.isArray(privateFiles) && privateFiles.length>0,'Missing selected private filenames');
        for(const file of privateFiles)assert.match(file,/^(?:ui-core|contract)-[0-9]+\.[0-9]+\.[0-9]+\.tgz$/,'Invalid selected private filename');
        const downloaded = await runProcess('python3', ['-I', '-B', new URL('./private-packages.py', import.meta.url).pathname, 'fetch', join(temporary, 'private'), ...privateFiles], {signal: cancellation.signal, capture: true});
        assert.equal(downloaded.code, 0, 'Reviewed private package preparation failed');
        privatePackages=privateFiles.map(file=>join(temporary,'private',file));
        }
        if(remote){
          const bundle=join(temporary,'upload.tar');
          const packaged=await runProcess('python3',['-I','-B',new URL('./bundle.py',import.meta.url).pathname,source,bundle,...privatePackages],{input:JSON.stringify({snapshot,argv}),capture:true,signal:cancellation.signal});
          assert.equal(packaged.code,0,'Manual bundle preparation failed');
          const release=remoteConfiguration.slice(0,-'/config.json'.length);
          const durationOption = requestedMinutes === undefined ? '' : ` --minutes ${minutes}`;
          const command=`python3 -I -B ${release}/deploy/disposable-tests/mac-controller.py /opt/waitron-controller-node-v26.13.0/bin/node ${remoteConfiguration} --bundle ${lane}${durationOption}`;
          const result=await runProcess('bash',[new URL('../../deploy/disposable-tests/ssh.sh',import.meta.url).pathname,remoteHost,command],{input:statSync(bundle).size+'\n',inputPath:bundle,keepStdinOpen:true,signal:cancellation.signal,terminationGraceMs:500000});
          return {code:result.code};
        }
        transport.source = source;
        transport.privatePackages = privatePackages;
        console.log(`Source ${snapshot}; command starts in a fresh VM, maximum ${minutes} minutes.`);
        return await runLocal({leases, transport, signal: cancellation.signal, durationMs: minutes * 60_000,
          request: {lane, turn: 'manual-'+randomUUID(), snapshot, argv}});
      } finally { rmSync(temporary, {recursive: true, force: true}); }
    });
    if(!reconciling || result.code!==0 || result.resourceId || result.pending)
      console.log(JSON.stringify({code:result.code,reason:result.reason,cleanup:result.cleanup,
        resourceId:result.lease?.resourceId ?? result.resourceId,snapshot:result.lease?.snapshot,error:result.error,
        ...(result.pending?{pending:result.pending,busy:result.busy}:{})}));
    if(reconciling && result.code===0 && slots>1 && config.ci?.workflowPath==='.github/workflows/ci.yml'){
      const {automaticTick}=await import('./control.mjs'),{GithubApp}=await import('./github-app.mjs');
      await automaticTick({configuration,config,api:new GithubApp(config.ci,{polling:true}),signal:cancellation.signal,recover});
    }
    return result.code;
  } catch(error) {
    const refusal=cancellation.signal.aborted?{code:143,reason:'cancelled'}:
      budget?.aborted && !admitted && !reconciling && !bootstrap?{code:75,reason:'admission-budget'}:undefined;
    if(refusal){console.log(JSON.stringify(refusal));return refusal.code;}
    throw error;
  } finally {
    if(incoming)rmSync(incoming,{recursive:true,force:true});
    process.stdin.off('end',cancel);
    if(bundled)process.stdin.pause();
    for (const signal of ['SIGTERM','SIGINT','SIGHUP']) process.off(signal,cancel);
  }
  },until=>new LocalLeases(join(config.state,'ledger'),{hostGeneration:config.hostGeneration,slots}).holdQuota(until));
}

if (process.argv[1] && process.argv[1]!=='-' && import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href) {
  try { process.exitCode=await withRequestCounts(()=>main(process.argv.slice(2)),process.argv[3]==='--bootstrap'?'operator':!process.argv[3]||process.argv[3]==='--once'?'controller':'lane'); }
  catch(error) { console.error(error.message);process.exitCode=125; }
}
