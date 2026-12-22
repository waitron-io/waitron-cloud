import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import test from 'node:test';
import {bootstrap} from '../local-stack/bootstrap.mjs';
import {runtimeEnvironment} from '../local-stack/runtime.mjs';
test('dedicated runtime selects capture mail and forwards validated dormant plan mode without ambient secrets',async t=>{
 const api=await import('./runtime.mjs').catch(()=>({}));assert.equal(typeof api.testRuntimeEnvironment,'function','dedicated test runtime is missing');
 const dir=await mkdtemp(join(tmpdir(),'cloud-test-runtime-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 for(const role of ['account','email','monitor','usage','probe','backup','gateway','manifest','reconcile','translation']){
  const value=api.testRuntimeEnvironment(role,config,{CLOUD_TEST_SERVICE_PLANS:'1',NODE_AUTH_TOKEN:'never-forward',CLOUD_TRANSLATION:'1',CLOUD_SMTP_HOST:'evil.test'});
  assert.equal(value.CLOUD_TEST_SERVICE_PLANS,'1',role);assert.equal(value.NODE_AUTH_TOKEN,undefined);assert.equal(value.CLOUD_SMTP_HOST,undefined);assert.notEqual(value.CLOUD_TRANSLATION,'1');
  assert.throws(()=>api.testRuntimeEnvironment(role,config,{CLOUD_TEST_SERVICE_PLANS:'yes'}),/test_cloud.plan_mode/);
 }
 const account=api.testRuntimeEnvironment('account',config,{});assert.equal(account.CLOUD_TEST_SERVICE_PLANS,'0');assert.equal(account.CLOUD_TRANSLATION,'0');assert.equal(account.CLOUD_HTTP_TRUSTED_PROXY_IPS,'10.79.0.2');assert.equal(account.CLOUD_PORTAL_ORIGIN,'https://waitron.local:3000');
 assert.equal(account.CLOUD_LOCAL_REQUEST_METRICS,undefined);
 assert.equal(api.testRuntimeCommand('email'),'deploy/test-cloud/email-worker.mjs');assert.equal(api.testRuntimeEnvironment('email',config,{}).CLOUD_MAIL_TRANSPORT,'test-capture');
 assert.equal(runtimeEnvironment('account',config).CLOUD_PORTAL_ORIGIN,'http://localhost:3000');
});
test('venue signing settings reach only the opted-in test email worker',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-signing-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir),mode={CLOUD_VENUE_SERVICE_LEVELS:'test'};
 const settings={CLOUD_VENUE_MAIL_DNS_SUFFIX:'cloud.example.test',CLOUD_VENUE_MAIL_DNS_ZONE_ID:'Z123',
  CLOUD_VENUE_MAIL_SES_REGION:'eu-north-1',CLOUD_VENUE_MAIL_TEST_DOMAINS:'cafe.example.test',
  CLOUD_VENUE_MAIL_SES_ACCOUNT_ID:'000000000000'};
 for(const key of Object.keys(settings))assert.equal(testRuntimeEnvironment('email',config,{...mode,...settings})[key],undefined);
 const enabled={...mode,...settings,CLOUD_TEST_VENUE_MAIL_SIGNING:'1'};
 const email=testRuntimeEnvironment('email',config,enabled),account=testRuntimeEnvironment('account',config,enabled);
 for(const [key,value] of Object.entries(settings))assert.equal(email[key],value,key);
 assert.equal(email.CLOUD_TEST_VENUE_MAIL_SIGNING,'1');
 assert.equal(account.CLOUD_VENUE_MAIL_DNS_SUFFIX,email.CLOUD_VENUE_MAIL_DNS_SUFFIX);
 assert.equal(account.CLOUD_VENUE_MAIL_DNS_ZONE_ID,undefined);
 assert.equal(account.CLOUD_TEST_VENUE_MAIL_SIGNING,undefined);
 for(const override of [{CLOUD_TEST_VENUE_MAIL_SIGNING:'yes'},{NODE_ENV:'production'},
  {CLOUD_VENUE_SERVICE_LEVELS:undefined},{CLOUD_VENUE_MAIL_TEST_DOMAINS:''},{CLOUD_VENUE_MAIL_SES_ACCOUNT_ID:undefined}]){
  assert.throws(()=>testRuntimeEnvironment('email',config,{...enabled,...override}),/test_cloud.venue_signing/);
 }
});

test('Test Cloud passes an explicit sign-up limit only to the account process', async t => {
 const {testRuntimeEnvironment} = await import('./runtime.mjs');
 const dir = await mkdtemp(join(tmpdir(), 'cloud-signup-limits-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const config = await bootstrap(dir), limits = '{"accountsPerConnectionPerDay":8}';
 const settings = {CLOUD_SIGNUP_LIMITS: limits, CLOUD_TURNSTILE_SITE_KEY: 'test-site', CLOUD_TURNSTILE_SECRET_KEY: 'test-secret'};
 assert.equal(testRuntimeEnvironment('account', config, settings).CLOUD_SIGNUP_LIMITS, limits);
 assert.equal(testRuntimeEnvironment('email', config, settings).CLOUD_SIGNUP_LIMITS, undefined);
 for (const key of ['CLOUD_TURNSTILE_SITE_KEY', 'CLOUD_TURNSTILE_SECRET_KEY']) {
  assert.equal(testRuntimeEnvironment('account', config, settings)[key], settings[key]);
  assert.equal(testRuntimeEnvironment('email', config, settings)[key], undefined);
 }
});

test('only the test account process gets enabled address lookup settings and its provider key',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const address=await import('../../packages/account-http/src/address-lookup.ts');
 const dir=await mkdtemp(join(tmpdir(),'cloud-address-settings-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const month={freeSuggestions:10000,freeValidations:5000,limitMicros:10000000};
 const day={freeSuggestions:1000,freeValidations:500,limitMicros:1000000};
 const budget={environment:'test',suggestionMicros:3113,validationMicros:18700,
  paidVenueMonth:{suggestions:500,validations:100},freeAccountMonth:{suggestions:100,validations:20},
  cloudMonth:month,cloudDay:day,freeMonth:{freeSuggestions:3333,freeValidations:1666,limitMicros:3333333},
  freeDay:{freeSuggestions:333,freeValidations:166,limitMicros:333333}};
 const enabled={CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify(budget),GOOGLE_MAPS_SERVER_KEY:'synthetic-google-key'};
 const account=testRuntimeEnvironment('account',config,enabled);
 assert.equal(account.CLOUD_ADDRESS_LOOKUP_SETTINGS,enabled.CLOUD_ADDRESS_LOOKUP_SETTINGS);
 assert.equal(account.GOOGLE_MAPS_SERVER_KEY,enabled.GOOGLE_MAPS_SERVER_KEY);
 for(const role of ['email','migrate','translation','backup','gateway','storage','manifest','reconcile','monitor','usage','probe']){
  const child=testRuntimeEnvironment(role,config,enabled);
  assert.equal(child.GOOGLE_MAPS_SERVER_KEY,undefined,role);
  assert.equal(child.CLOUD_ADDRESS_LOOKUP_SETTINGS,undefined,role);
 }
 assert.equal(typeof address.addressLookupOptionsFromEnv,'function');
 assert.equal(typeof address.addressLookupOptionsFromEnv(account)?.provider.suggest,'function');
 for(const env of [{},{CLOUD_ADDRESS_LOOKUP_SETTINGS:enabled.CLOUD_ADDRESS_LOOKUP_SETTINGS},
  {...enabled,GOOGLE_MAPS_SERVER_KEY:' '},{...enabled,NODE_ENV:'production'},
  {...enabled,CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify({...budget,environment:'production'})},
  {...enabled,CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify({...budget,cloudMonth:{...month,limitMicros:-1}})},
  {...enabled,CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify({...budget,suggestionMicros:0})},
  {...enabled,CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify({...budget,cloudDay:{...day,limitMicros:month.limitMicros+1}})},
  {...enabled,CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify({...budget,freeMonth:{...budget.freeMonth,limitMicros:month.limitMicros+1}})},
  {...enabled,CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify({...budget,freeMonth:{...budget.freeMonth,limitMicros:budget.freeDay.limitMicros-1}})},
  {...enabled,CLOUD_ADDRESS_LOOKUP_SETTINGS:JSON.stringify({...budget,freeDay:{...budget.freeDay,freeSuggestions:day.freeSuggestions+1}})}])
  assert.equal(address.addressLookupOptionsFromEnv(env),undefined);
 assert.equal(testRuntimeEnvironment('account',config,{GOOGLE_MAPS_SERVER_KEY:'ambient-key'}).GOOGLE_MAPS_SERVER_KEY,undefined);
});

test('base runtime accepts only the explicit canonical origin while retaining loopback default',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'cloud-origin-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 assert.equal(runtimeEnvironment('account',config,{},'https://waitron.local:3000').CLOUD_PORTAL_ORIGIN,'https://waitron.local:3000');
 assert.equal(runtimeEnvironment('email',config,{},'https://waitron.local:3000').CLOUD_PORTAL_ORIGIN,'https://waitron.local:3000');
 assert.throws(()=>runtimeEnvironment('account',config,{},'http://waitron.local:3000'),/local_stack.origin_invalid/);
});

test('test Cloud drops local AI proof settings for every runtime role',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-test-ai-boundary-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const ambient={CLOUD_TRANSLATION_LOCAL_PROOF:'1',CLOUD_OPENAI_API_KEY:'synthetic-private',CLOUD_OPENAI_BASE_URL:'http://127.0.0.1:4010/v1',CLOUD_TRANSLATION:'1'};
 for(const role of ['migrate','account','email','monitor','usage','probe','backup','gateway','manifest','reconcile','translation']){
  const environment=testRuntimeEnvironment(role,config,ambient);
  for(const key of ['CLOUD_TRANSLATION_LOCAL_PROOF','CLOUD_OPENAI_API_KEY','CLOUD_OPENAI_BASE_URL'])assert.equal(environment[key],undefined,role+':'+key);
  if(role==='account')assert.equal(environment.CLOUD_TRANSLATION,'0');
 }
});

// Returning the base account/storage commands silently leaves the real adapters unused.
test('dedicated storage and account roles select private service adapters',async t=>{
 const api=await import('./runtime.mjs');
 assert.equal(api.testRuntimeCommand('account'),'deploy/test-cloud/account-worker.mjs');
 assert.equal(api.testRuntimeCommand('storage'),'deploy/test-cloud/storage-worker.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-services-runtime-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const storage=api.testRuntimeEnvironment('storage',config,{CLOUD_TEST_SERVICE_PLANS:'1'});
 assert.equal(storage.CLOUD_TEST_SERVICE_PLANS,'1');assert.match(storage.DATABASE_URL,/postgres:5432/);
 const account=api.testRuntimeEnvironment('account',config,{CLOUD_TEST_SERVICE_PLANS:'1'});
 assert.equal(account.NODE_EXTRA_CA_CERTS,'/run/local-stack/lan/ca.pem');
});

// The enabled project must not launch the base worker that continuously publishes zero routes.
test('test remote runtime selects real reconciliation only in enabled mode and supplies gateway trust',async t=>{
 const api=await import('./runtime.mjs'),dir=await mkdtemp(join(tmpdir(),'cloud-remote-command-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 assert.equal(api.testRuntimeCommand('manifest'),'deploy/test-cloud/remote-worker.mjs');
 const active=api.testRuntimeEnvironment('manifest',config,{CLOUD_TEST_SERVICE_PLANS:'1'});assert.match(active.DATABASE_URL,/postgres:5432/);
 assert.equal(api.testRuntimeEnvironment('manifest',config,{}).DATABASE_URL,undefined);
 assert.equal(api.testRuntimeEnvironment('account',config,{CLOUD_TEST_SERVICE_PLANS:'1'}).CLOUD_STAFF_CERTIFICATES,'1');
 assert.equal(api.testRuntimeEnvironment('account',config,{}).CLOUD_STAFF_CERTIFICATES,undefined);
 assert.equal(api.testRuntimeEnvironment('gateway',config,{}).GATEWAY_UPSTREAM_CA,'/run/local-stack/lan/ca.pem');
});

test('only the venue-level account worker receives the automatic gateway and trial accounts',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const {billingAccountOptionsFromEnv}=await import('../../packages/account-http/src/config.ts');
 const dir=await mkdtemp(join(tmpdir(),'cloud-automatic-gateway-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const accountId='f3a33048-3e2b-498a-b8b5-66e1d143cb5b';
 const input={CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_BILLING_ACCOUNT_TEST_IDS:accountId,TEST_CLOUD_TUNNEL_CELL_ID:'ignored'};
 const account=testRuntimeEnvironment('account',config,input);
 assert.equal(account.TEST_CLOUD_TUNNEL_CELL_ID,config.gateway.cellId);
 assert.deepEqual(billingAccountOptionsFromEnv(account,'test-venue-levels'),{accountIds:[accountId]});
 for(const role of ['manifest','email','gateway']){
  const environment=testRuntimeEnvironment(role,config,input);
  assert.equal(environment.TEST_CLOUD_TUNNEL_CELL_ID,undefined,role);
  assert.equal(environment.CLOUD_BILLING_ACCOUNT_TEST_IDS,undefined,role);
 }
 for(const mode of [{}, {CLOUD_TEST_SERVICE_PLANS:'1'}]){
  const environment=testRuntimeEnvironment('account',config,{...mode,CLOUD_BILLING_ACCOUNT_TEST_IDS:accountId});
  assert.equal(environment.TEST_CLOUD_TUNNEL_CELL_ID,undefined);
  assert.equal(environment.CLOUD_BILLING_ACCOUNT_TEST_IDS,undefined);
 }
});

test('setup pairing settings reach only the test venue account worker', async t => {
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-setup-pairing-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const settings={CLOUD_SETUP_PAIRING_PUBLIC_KEY:'synthetic-key',CLOUD_SETUP_PAIRING_REDIRECT_URI:'https://box.example.test/cloud/pairing/callback'};
 const enabled={...settings,CLOUD_VENUE_SERVICE_LEVELS:'test'};
 for(const [name,value] of Object.entries(settings)){
  assert.equal(testRuntimeEnvironment('account',config,enabled)[name],value);
  assert.equal(testRuntimeEnvironment('account',config,settings)[name],undefined);
  assert.equal(testRuntimeEnvironment('email',config,enabled)[name],undefined);
  assert.equal(testRuntimeEnvironment('account',config,{...enabled,[name]:''})[name],undefined);
 }
});

test('test payment settings reach only the account child',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-payment-runtime-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const credentials={CLOUD_BILLING_STRIPE_TEST_ACCOUNT:'acct_synthetic',CLOUD_BILLING_STRIPE_TEST_KEY:'rk_test_synthetic',
  CLOUD_BILLING_SUMUP_SANDBOX_MERCHANT:'MSYNTHETIC',CLOUD_BILLING_SUMUP_SANDBOX_KEY:'synthetic-sandbox-key'};
 const input={CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_ACTION_DEMO:'1',CLOUD_BILLING_METHODS_MODE:'test',...credentials};
 const account=testRuntimeEnvironment('account',config,input);
 assert.equal(account.CLOUD_BILLING_METHODS_MODE,'test');
 for(const [key,value] of Object.entries(credentials))assert.equal(account[key],value,key);
 for(const role of ['action-demo','migrate','storage','email','monitor','usage','probe','backup','gateway','manifest','reconcile','translation']){
  const child=testRuntimeEnvironment(role,config,input);
  for(const key of ['CLOUD_BILLING_METHODS_MODE',...Object.keys(credentials)])assert.equal(child[key],undefined,role+' '+key);
 }
 for(const environment of [
  {...input,CLOUD_BILLING_METHODS_MODE:'off'}, {...input,CLOUD_BILLING_METHODS_MODE:undefined},
  {...input,CLOUD_VENUE_SERVICE_LEVELS:undefined}, {...input,CLOUD_VENUE_SERVICE_LEVELS:undefined,CLOUD_TEST_SERVICE_PLANS:'1'},
 ]){
  const child=testRuntimeEnvironment('account',config,environment);
  assert.equal(child.CLOUD_BILLING_METHODS_MODE,environment.CLOUD_VENUE_SERVICE_LEVELS==='test'?environment.CLOUD_BILLING_METHODS_MODE:undefined);
  for(const key of Object.keys(credentials))assert.equal(child[key],undefined,key);
 }
});

// A paid capture uses the advertised LAN endpoint; the verifier worker must read the same location.
test('test backup worker uses canonical storage and normal LAN trust in enabled mode',async t=>{
 const api=await import('./runtime.mjs'),dir=await mkdtemp(join(tmpdir(),'cloud-backup-command-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const value=api.testRuntimeEnvironment('backup',config,{CLOUD_TEST_SERVICE_PLANS:'1'});
 assert.equal(value.CLOUD_BACKUP_ENDPOINT,'https://waitron.local:8333');assert.equal(value.CLOUD_BACKUP_CA_FILE,'/run/local-stack/lan/ca.pem');
 assert.equal(api.testRuntimeEnvironment('backup',config,{}).CLOUD_BACKUP_ENDPOINT,'https://storage:8333');
});

// Dropping the pinned image while building the child environment makes verification unavailable.
test('test backup selects the scoped controller and forwards only explicit pinned verifier inputs',async t=>{
 const api=await import('./runtime.mjs'),dir=await mkdtemp(join(tmpdir(),'cloud-verifier-env-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const value=api.testRuntimeEnvironment('backup',config,{CLOUD_TEST_SERVICE_PLANS:'1',CLOUD_VERIFIER_IMAGE:'sha256:'+'a'.repeat(64),CLOUD_VERIFIER_OWNER:'foreign',CLOUD_VERIFIER_MEMORY_MIB:'4096'});
 assert.equal(api.testRuntimeCommand('backup'),'deploy/test-cloud/backup-worker.mjs');
 assert.equal(value.CLOUD_VERIFIER_IMAGE,'sha256:'+'a'.repeat(64));assert.equal(value.CLOUD_VERIFIER_OWNER,undefined);assert.equal(value.CLOUD_VERIFIER_MEMORY_MIB,undefined);
});

// Only the enabled backup worker may write its separate controller state.
test('backup runtime supplies a private controller directory independently of read-only config',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs'),dir=await mkdtemp(join(tmpdir(),'cloud-controller-runtime-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const enabled=testRuntimeEnvironment('backup',config,{CLOUD_TEST_SERVICE_PLANS:'1'});
 assert.equal(enabled.CLOUD_VERIFIER_STATE_DIR,'/run/backup-verifier');
 for(const role of ['account','storage','email','migrate'])assert.equal(testRuntimeEnvironment(role,config,{CLOUD_TEST_SERVICE_PLANS:'1'}).CLOUD_VERIFIER_STATE_DIR,undefined);
 assert.equal(testRuntimeEnvironment('backup',config,{}).CLOUD_VERIFIER_STATE_DIR,undefined);
});

test('observer sign-in policy reaches only the explicit test account process', async t => {
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const {factorConfigFromEnv}=await import('../../packages/account-http/src/config.ts');
 const {emailLoginPolicy}=await import('../../packages/account-http/test/fixtures.ts');
 const dir=await mkdtemp(join(tmpdir(),'cloud-observer-signin-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir),supplied={CLOUD_TEST_SERVICE_PLANS:'1',CLOUD_FACTOR_POLICY:JSON.stringify(emailLoginPolicy)};
 assert.deepEqual(factorConfigFromEnv(testRuntimeEnvironment('account',config,supplied)).policy,emailLoginPolicy);
 assert.equal(testRuntimeEnvironment('account',config,{}).CLOUD_FACTOR_POLICY,undefined);
 for(const role of ['migrate','email','monitor','usage','probe','backup','gateway','manifest','reconcile','translation'])
  assert.equal(testRuntimeEnvironment(role,config,supplied).CLOUD_FACTOR_POLICY,undefined,role);
});

for(const [role,command,args,replace,hasDatabase,mode,refused,demoArgument]of [
 ['action-demo','packages/registration/src/cloud-action-cli.ts',['--fail'],false,true,'0',false],
 ['action-demo','packages/registration/src/cloud-action-cli.ts',['--drain'],false,true,'0',false,'--drain'],
 ['manifest','deploy/test-cloud/remote-worker.mjs',[],true,false,'0',false],
 ['manifest','deploy/test-cloud/remote-worker.mjs',[],true,true,'1',false],
 ['monitor','packages/registration/src/monitor-cli.ts',[],true,true,'0',false],
 ['usage','packages/registration/src/usage-reconcile-cli.ts',['--watch'],true,true,'0',false],
 ['probe','packages/remote-access/src/probe-cli.ts',[],true,true,'0',false],
 ['reconcile','packages/remote-access/src/reconciler-cli.ts',['/run/reconciler/config.json'],false,true,'0',false],
 ['usage','packages/registration/src/usage-reconcile-cli.ts',['--watch'],true,true,'0',true],
])test(`test Cloud ${role} ${demoArgument??""} mode ${mode} ${refused?'refuses an incompatible schema':'preserves its launch, exit and signal contract'}`,async t=>{
 const {spawn}=await import('node:child_process');
 const dir=await mkdtemp(join(tmpdir(),'cloud-worker-exec-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 for(const terminating of refused?[false]:[false,true]){
  const worker=`${terminating?"process.on('SIGTERM',()=>process.exit(23));":""}console.log(JSON.stringify({pid:process.pid,home:process.env.HOME,config:process.env.LOCAL_STACK_CONFIG_DIR,canary:process.env.NODE_AUTH_TOKEN}));${terminating?"setInterval(()=>{},1000)":"process.exit(37)"}`;
  const fixture=`import assert from 'node:assert/strict';import{mock}from'node:test';import cp from'node:child_process';import{syncBuiltinESMExports}from'node:module';
   const base=await import(${JSON.stringify(new URL('../local-stack/runtime.mjs',import.meta.url).href)});let checked=false,directory;
   mock.module(${JSON.stringify(new URL('../local-stack/runtime.mjs',import.meta.url).href)},{namedExports:{...base,checkConsumerDatabase:async(url,root)=>{assert.equal(url,${JSON.stringify(`postgres://${config.database.user}:${config.database.password}@postgres:5432/${config.database.name}`)});assert.equal(root,'/app');checked=true;if(${refused})throw Error('synthetic-schema-refusal');}}});
   const before=process.pid,execve=process.execve,spawn=cp.spawn;process.chdir=value=>{directory=value;};
   process.execve=(file,args,environment)=>{assert.equal(${replace},true);assert.equal(checked,${hasDatabase});assert.equal(directory,'/app');assert.equal(file,process.execPath);assert.deepEqual(args,[process.execPath,...${JSON.stringify([command,...args])}]);execve(file,[file,'-e',${JSON.stringify(worker)}],environment);};
   cp.spawn=(file,args,options)=>{assert.equal(${replace},false);assert.equal(checked,${hasDatabase});assert.equal(file,process.execPath);assert.deepEqual(args,${JSON.stringify([command,...args])});assert.equal(options.cwd,'/app');return spawn(file,['-e',${JSON.stringify(worker)}],{...options,cwd:${JSON.stringify(dir)}});};syncBuiltinESMExports();
   const {launchTestRuntime}=await import(${JSON.stringify(new URL('./runtime.mjs',import.meta.url).href)});console.log('launcher='+before);
   try{process.exitCode=await launchTestRuntime(${JSON.stringify(role)},${JSON.stringify(dir)},${JSON.stringify(demoArgument)});}catch(error){if(${refused}&&error.message==='synthetic-schema-refusal')process.exitCode=29;else throw error;}`;
  const child=spawn(process.execPath,['--experimental-test-module-mocks','--input-type=module','-e',fixture],{env:{PATH:process.env.PATH,NODE_AUTH_TOKEN:'synthetic-canary',CLOUD_TEST_SERVICE_PLANS:mode,...(role==='action-demo'?{CLOUD_ACTION_DEMO:'1'}:{})},stdio:['ignore','pipe','pipe'],detached:true});
  let cleaned=false;const cleanup=()=>{if(cleaned||!child.pid)return;cleaned=true;try{process.kill(-child.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}};
  child.once('exit',cleanup);t.after(cleanup);
  let stdout='',stderr='',sent=false;child.stderr.on('data',chunk=>{stderr+=chunk;});
  child.stdout.on('data',chunk=>{stdout+=chunk;if(terminating&&!sent&&stdout.includes('"pid":')){sent=true;child.kill('SIGTERM');}});
  const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
  assert.deepEqual(result,{code:refused?29:terminating?23:37,signal:null},stderr);
  const [launcher,line]=stdout.trim().split('\n');if(refused){assert.equal(line,undefined);continue;}
  const workerState=JSON.parse(line),launcherPid=Number(launcher.split('=')[1]);
  if(replace)assert.equal(workerState.pid,launcherPid);else assert.notEqual(workerState.pid,launcherPid);
  assert.equal(workerState.home,'/tmp');assert.equal(workerState.config,role==='manifest'&&mode==='0'?'/run/local-stack':dir);assert.equal(workerState.canary,undefined);
 }
});

for (const [role, signal, exitCode] of [
 ['monitor', 'SIGTERM', 0],
 ['monitor', 'SIGINT', 0],
 ['action-demo', 'SIGTERM', 143],
]) {
 test(`${signal} stops Test Cloud ${role} while its database check is held`, async t => {
  const {spawnSync} = await import('node:child_process');
  const directory = await mkdtemp(join(tmpdir(), 'cloud-monitor-startup-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  await bootstrap(directory);
  const baseUrl = new URL('../local-stack/runtime.mjs', import.meta.url).href;
  const launcherUrl = new URL('./runtime.mjs', import.meta.url).href;
  const fixture = `
   import {once} from 'node:events';
   import {writeSync} from 'node:fs';
   import {mock} from 'node:test';
   const base = await import(${JSON.stringify(baseUrl)});
   mock.module(${JSON.stringify(baseUrl)}, {exports: {...base, async checkConsumerDatabase() {
    writeSync(1, 'database check waiting\\n');
    const deadline = setTimeout(() => { throw new Error('stop signal not received'); }, 2000);
    try {
     const received = once(process, ${JSON.stringify(signal)});
     process.kill(process.pid, ${JSON.stringify(signal)});
     await received;
    } finally { clearTimeout(deadline); }
    console.log('database check finished');
   }}});
   process.chdir = () => {};
   process.execve = () => console.log('monitor started');
   const {launchTestRuntime} = await import(${JSON.stringify(launcherUrl)});
   process.exitCode = await launchTestRuntime(${JSON.stringify(role)}, ${JSON.stringify(directory)});
  `;
  const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', fixture], {
   env: {PATH: process.env.PATH, CLOUD_ACTION_DEMO: '1'}, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL',
  });
  assert.ifError(result.error);
  assert.equal(result.status, exitCode, result.stderr);
  assert.match(result.stdout, /database check waiting/);
  assert.doesNotMatch(result.stdout, /database check finished/);
  assert.doesNotMatch(result.stdout, /monitor started/);
 });
}

test('SIGTERM at the end of the database check prevents monitor startup', async t => {
 const {spawnSync} = await import('node:child_process');
 const directory = await mkdtemp(join(tmpdir(), 'cloud-monitor-handoff-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 await bootstrap(directory);
 const baseUrl = new URL('../local-stack/runtime.mjs', import.meta.url).href;
 const launcherUrl = new URL('./runtime.mjs', import.meta.url).href;
 const fixture = `
  import {writeSync} from 'node:fs';
  import {mock} from 'node:test';
  const base = await import(${JSON.stringify(baseUrl)});
  mock.module(${JSON.stringify(baseUrl)}, {exports: {...base, async checkConsumerDatabase() {
   writeSync(1, 'database check finished\\n');
   process.kill(process.pid, 'SIGTERM');
  }}});
  process.chdir = () => {};
  process.execve = () => writeSync(1, 'monitor started\\n');
  const {launchTestRuntime} = await import(${JSON.stringify(launcherUrl)});
  await launchTestRuntime('monitor', ${JSON.stringify(directory)});
 `;
 const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', fixture], {
  env: {PATH: process.env.PATH}, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL',
 });
 assert.ifError(result.error);
 assert.equal(result.stdout, 'database check finished\n', result.stderr);
 assert.equal(result.status, 0, result.stderr);
});

test('configured HTTPS account and captured-mail origins preserve private service trust',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-public-origin-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 for(const role of ['account','email']){
  const value=testRuntimeEnvironment(role,config,{TEST_CLOUD_ORIGIN:'https://cloud.example.test',CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_SERVICE_PLANS:'0'});
  assert.equal(value.CLOUD_PORTAL_ORIGIN,'https://cloud.example.test');
  assert.equal(value.TEST_CLOUD_ORIGIN,'https://cloud.example.test','nested launchers retain the explicit origin');
  assert.equal(value.CLOUD_TEST_SERVICE_PLANS,'0');assert.equal(value.CLOUD_VENUE_SERVICE_LEVELS,'test');
 }
 assert.equal(testRuntimeEnvironment('account',config,{TEST_CLOUD_ORIGIN:'https://cloud.example.test'}).NODE_EXTRA_CA_CERTS,'/run/local-stack/lan/ca.pem');
 assert.equal(runtimeEnvironment('email',config,{},'https://cloud.example.test').CLOUD_PORTAL_ORIGIN,'https://cloud.example.test');
 for(const origin of ['', 'http://cloud.example.test','https://cloud.example.test/','https://user:pass@cloud.example.test','https://cloud.example.test/path','https://cloud.example.test?next=evil','https://cloud.example.test#secret','https://cloud.example.test\n']){
  assert.throws(()=>testRuntimeEnvironment('account',config,{TEST_CLOUD_ORIGIN:origin}),/origin_invalid/,JSON.stringify(origin));
 }
});

test('demoModeOffByDefault: only an explicit LAN demo passes the operator to the account process',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-action-env-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const operator='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 assert.equal(testRuntimeEnvironment('account',config,{CLOUD_OPERATOR_ACCOUNT_ID:operator}).CLOUD_OPERATOR_ACCOUNT_ID,undefined);
 assert.throws(()=>testRuntimeEnvironment('action-demo',config,{}),/demo/);
 const enabled={CLOUD_ACTION_DEMO:'1',CLOUD_OPERATOR_ACCOUNT_ID:operator};
 assert.match(testRuntimeEnvironment('action-demo',config,enabled).DATABASE_URL,/postgres:5432/);
 assert.equal(testRuntimeEnvironment('action-demo',config,enabled).CLOUD_ACTION_DEMO,'1');
 assert.equal(testRuntimeEnvironment('account',config,enabled).CLOUD_OPERATOR_ACCOUNT_ID,operator);
 assert.equal(testRuntimeEnvironment('account',config,{...enabled,TEST_CLOUD_AMAZON:'1'}).TEST_CLOUD_AMAZON,'1');
 for(const role of ['email','monitor','storage'])assert.equal(testRuntimeEnvironment(role,config,enabled).CLOUD_OPERATOR_ACCOUNT_ID,undefined);
 assert.throws(()=>testRuntimeEnvironment('account',config,{...enabled,NODE_ENV:'production'}),/demo/);
});

test('the contact address and company details reach only the account process, with no demo',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-contact-env-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 const settings={CLOUD_CONTACT_EMAIL:'contact@example.test',
  CLOUD_COMPANY_NAME:'Synthetic SL',CLOUD_COMPANY_ADDRESS:'1 Synthetic Street',CLOUD_COMPANY_TAX_NUMBER:'B00000000',CLOUD_COMPANY_REGISTER_ENTRY:'Synthetic register'};
 for(const [name,value] of Object.entries(settings)){
  assert.equal(testRuntimeEnvironment('account',config,settings)[name],value);
  assert.equal(testRuntimeEnvironment('account',config,{})[name],undefined);
  for(const role of ['migrate','email','monitor','usage','probe','backup','gateway','manifest','reconcile','storage','translation'])
   assert.equal(testRuntimeEnvironment(role,config,settings)[name],undefined,role);
 }
});

test('public remote settings persist a separate private ACME account and pass only to the Amazon worker',async t=>{
 const {loadPublicRemoteSettings}=await import('./remote-runtime.mjs');assert.equal(typeof loadPublicRemoteSettings,'function','public remote settings missing');
 const {readFile,stat}=await import('node:fs/promises'),dir=await mkdtemp(join(tmpdir(),'cloud-public-settings-'));t.after(()=>rm(dir,{recursive:true,force:true}));const config=await bootstrap(dir);
 assert.equal(await loadPublicRemoteSettings(dir,{}),undefined);
 const env={TEST_CLOUD_PUBLIC_REMOTE:'1',TEST_CLOUD_ORIGIN:'https://test-cloud.example.test',TEST_CLOUD_ACME_DIRECTORY:'https://ca.example.test/dir',TEST_CLOUD_CHALLENGE_DIR:join(dir,'challenges')};
 const settings=await loadPublicRemoteSettings(dir,env),again=await loadPublicRemoteSettings(dir,env);
 assert.equal(settings.zone,'test-cloud.example.test');assert.equal(settings.endpoint,'test-cloud.example.test:51820');assert.equal(settings.directoryUrl,env.TEST_CLOUD_ACME_DIRECTORY);assert.equal(settings.challengeDirectory,env.TEST_CLOUD_CHALLENGE_DIR);assert.deepEqual(again.accountKey,settings.accountKey);
 assert.equal((await stat(join(dir,'acme/account-key.pem'))).mode&0o777,0o600);assert.notEqual(settings.accountKey,await readFile(join(dir,'gateway-signing-key.pem'),'utf8'));
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 for(const role of ['account','manifest','gateway','email']){const value=testRuntimeEnvironment(role,config,env);assert.equal(value.TEST_CLOUD_PUBLIC_REMOTE,role==='manifest'?'1':undefined);assert.equal(value.TEST_CLOUD_ACME_DIRECTORY,role==='manifest'?env.TEST_CLOUD_ACME_DIRECTORY:undefined);assert.equal(value.GATEWAY_PROXY_SOURCE,role==='gateway'?'10.79.0.2':undefined);}
 for(const changed of [{TEST_CLOUD_PUBLIC_REMOTE:'yes'},{TEST_CLOUD_ORIGIN:'http://cloud.example.test'},{TEST_CLOUD_ACME_DIRECTORY:'http://ca.example.test/dir'},{TEST_CLOUD_CHALLENGE_DIR:'relative'}])await assert.rejects(loadPublicRemoteSettings(dir,{...env,...changed}));
});

test('Amazon challenge paths reach only worker and gateway',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-challenge-env-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const worker={TEST_CLOUD_TLS_CHALLENGE_DIR:'/run/remote-tls-challenges',TEST_CLOUD_GATEWAY_STATUS_DIR:'/run/remote-gateway-status'};
 const gateway={GATEWAY_CHALLENGES:worker.TEST_CLOUD_TLS_CHALLENGE_DIR,GATEWAY_STATUS_DIR:worker.TEST_CLOUD_GATEWAY_STATUS_DIR};
 const supplied={...worker,...gateway};
 for(const flag of ['0','1'])for(const role of ['manifest','gateway','account','email','reconcile']){
  const value=testRuntimeEnvironment(role,config,{TEST_CLOUD_PUBLIC_REMOTE:flag,...supplied});
  const expected=flag==='1'?(role==='manifest'?worker:role==='gateway'?gateway:{}):{};
  assert.deepEqual(Object.fromEntries(Object.keys(supplied).filter(name=>name in value).map(name=>[name,value[name]])),expected,role);
 }
});

test('Amazon gateway can verify a publicly trusted staff certificate only with the trusted issuer',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const {bootstrapTestCloudIdentity}=await import('./bootstrap.mjs');
 const {mkdir,readFile,writeFile}=await import('node:fs/promises');
 const {execFileSync}=await import('node:child_process');
 const {createServer,get}=await import('node:https');
 const {getCACertificates,setDefaultCACertificates}=await import('node:tls');
 const dir=await mkdtemp(join(tmpdir(),'cloud-gateway-trust-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 await bootstrapTestCloudIdentity(join(dir,'public'),'https://waitron.local:3000');
 const openssl=(...args)=>execFileSync('openssl',args,{cwd:dir,stdio:'ignore'});
 await mkdir(join(dir,'lan'));
 openssl('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Fixture LAN root',
  '-addext','basicConstraints=critical,CA:TRUE','-out','lan/ca.pem','-keyout','lan/key.pem');
 // Reuse a separate bootstrapped box identity as the leaf and intermediate.
 // The intermediate chains to the default-trusted root, and LAN has its own root.
 openssl('x509','-x509toreq','-in','public/lan/ca.pem','-signkey','public/lan/ca-key.pem','-out','intermediate.csr');
 await writeFile(join(dir,'intermediate.ext'),'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
 openssl('x509','-req','-in','intermediate.csr','-CA','storage-ca.pem','-CAkey','storage-key.pem',
  '-set_serial','1','-out','intermediate.pem','-days','1','-extfile','intermediate.ext');
 const [publicCA,leaf,intermediate,key]=await Promise.all(
  ['storage-ca.pem','public/lan/cert.pem','intermediate.pem','public/lan/key.pem'].map(name=>readFile(join(dir,name))));
 const defaultCAs=getCACertificates();
 setDefaultCACertificates([...defaultCAs,publicCA.toString('utf8')]);
 t.after(()=>setDefaultCACertificates(defaultCAs));
 const venue=createServer({cert:Buffer.concat([leaf,intermediate]),key},(_request,response)=>response.end(JSON.stringify({available:true})));
 await new Promise(resolve=>venue.listen(0,'127.0.0.1',resolve));
 t.after(()=>{venue.closeAllConnections();return new Promise(resolve=>venue.close(resolve));});
 const trusted={TEST_CLOUD_AMAZON:'1',TEST_CLOUD_PUBLIC_REMOTE:'1',
  TEST_CLOUD_ACME_DIRECTORY:'https://acme-v02.api.letsencrypt.org/directory'};
 const availability=async(settings,servername='waitron.local')=>{
  const {GATEWAY_UPSTREAM_CA:caPath}=testRuntimeEnvironment('gateway',config,settings);
  const ca=caPath?await readFile(join(dir,caPath.replace('/run/local-stack/',''))):undefined;
  return new Promise((resolve,reject)=>{
   get({hostname:'127.0.0.1',port:venue.address().port,servername,path:'/public/availability',ca,agent:false},async response=>{
    try{let body='';for await(const chunk of response)body+=chunk;resolve(JSON.parse(body));}catch(error){reject(error);}
   }).on('error',reject);
  });
 };
 for(const overrides of [{TEST_CLOUD_AMAZON:undefined},{TEST_CLOUD_PUBLIC_REMOTE:'0'},
  {TEST_CLOUD_ACME_DIRECTORY:undefined},{TEST_CLOUD_ACME_DIRECTORY:'https://acme-staging-v02.api.letsencrypt.org/directory'}]){
  await assert.rejects(availability({...trusted,...overrides}),{code:'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'});
 }
 assert.deepEqual(await availability(trusted),{available:true});
 await assert.rejects(availability(trusted,'other.example.test'),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
});

test('public remote settings refuse half-configured or shared challenge directories',async t=>{
 const {loadPublicRemoteSettings}=await import('./remote-runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-challenge-settings-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const env={TEST_CLOUD_PUBLIC_REMOTE:'1',TEST_CLOUD_ORIGIN:'https://test-cloud.example.test',
  TEST_CLOUD_ACME_DIRECTORY:'https://ca.example.test/dir',TEST_CLOUD_CHALLENGE_DIR:join(dir,'http')};
 const tls=join(dir,'tls'),status=join(dir,'status');
 for(const paths of [
  {TEST_CLOUD_TLS_CHALLENGE_DIR:tls},
  {TEST_CLOUD_TLS_CHALLENGE_DIR:'relative',TEST_CLOUD_GATEWAY_STATUS_DIR:status},
  {TEST_CLOUD_TLS_CHALLENGE_DIR:tls,TEST_CLOUD_GATEWAY_STATUS_DIR:tls+'/.'},
  {TEST_CLOUD_TLS_CHALLENGE_DIR:env.TEST_CLOUD_CHALLENGE_DIR,TEST_CLOUD_GATEWAY_STATUS_DIR:status},
  {TEST_CLOUD_TLS_CHALLENGE_DIR:tls,TEST_CLOUD_GATEWAY_STATUS_DIR:join(tls,'status')},
  {TEST_CLOUD_TLS_CHALLENGE_DIR:join(status,'tls'),TEST_CLOUD_GATEWAY_STATUS_DIR:status},
  {TEST_CLOUD_TLS_CHALLENGE_DIR:join(env.TEST_CLOUD_CHALLENGE_DIR,'tls'),TEST_CLOUD_GATEWAY_STATUS_DIR:status}
 ])await assert.rejects(loadPublicRemoteSettings(dir,{...env,...paths}),/test_cloud.remote_settings/);
});

test('the Amazon worker refuses custom names without a TLS challenge',async()=>{
 const {crypto}=createRequire(new URL('../../packages/remote-access/package.json',import.meta.url))('acme-client');
 const {issueTestRemoteCertificate}=await import('./remote-runtime.mjs');
 const hostname='menu.cafe.example.test',[,csr]=await crypto.createCsr({commonName:hostname,altNames:[hostname]});
 const signal=new AbortController().signal;
 // The refusal must happen before the issuer needs an ACME directory or account key.
 for(const validation of [undefined,{type:'dns-01'}]){
  await assert.rejects(issueTestRemoteCertificate(undefined,{hostname,csr:csr.toString(),signal,validation},
   {zone:'test-cloud.example.test'}),{message:'test_cloud.remote_target'});
 }
});

test('Amazon capture advertises HTTPS while the verifier keeps its private storage endpoint',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-amazon-backup-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const flags={TEST_CLOUD_AMAZON:'1',CLOUD_TEST_AMAZON_BACKUPS:'1',CLOUD_VENUE_SERVICE_LEVELS:'test',TEST_CLOUD_ORIGIN:'https://cloud.example.test',CLOUD_VERIFIER_IMAGE:'sha256:'+'a'.repeat(64),
  CLOUD_VERIFIER_SCRATCH_VOLUME:'amazon-test-verifier-scratch'};
 const account=testRuntimeEnvironment('account',config,flags),worker=testRuntimeEnvironment('backup',config,{...flags,CLOUD_BACKUP_STAGE_ROOT:'/run/backup-stage'});
 assert.equal(account.CLOUD_TEST_AMAZON_BACKUPS,'1');
 assert.equal(account.CLOUD_VERIFIER_IMAGE,undefined);
 assert.equal(worker.CLOUD_TEST_AMAZON_BACKUPS,'1');
 assert.equal(worker.CLOUD_BACKUP_ENDPOINT,'https://waitron.local:8333');
 assert.equal(worker.CLOUD_VERIFIER_IMAGE,flags.CLOUD_VERIFIER_IMAGE);
 assert.equal(worker.CLOUD_VERIFIER_SCRATCH_VOLUME,'amazon-test-verifier-scratch');
 assert.equal(worker.CLOUD_BACKUP_STAGE_ROOT,'/run/backup-stage');
 assert.equal(account.CLOUD_VERIFIER_SCRATCH_VOLUME,undefined);
 assert.equal(testRuntimeEnvironment('backup',config,{...flags,CLOUD_TEST_AMAZON_BACKUPS:'0'}).CLOUD_VERIFIER_SCRATCH_VOLUME,undefined);
 assert.equal(testRuntimeEnvironment('email',config,flags).CLOUD_TEST_AMAZON_BACKUPS,undefined);
 for(const change of [{TEST_CLOUD_AMAZON:undefined},{NODE_ENV:'production'},{CLOUD_VENUE_SERVICE_LEVELS:undefined},{TEST_CLOUD_ORIGIN:undefined},{TEST_CLOUD_ORIGIN:'https://cloud.example.test:8333'}])
  assert.throws(()=>testRuntimeEnvironment('account',config,{...flags,...change}),/test_cloud.amazon_backups/);
});

test('capture setup refuses a public upload address outside the Amazon HTTPS shape',async()=>{
 const {openTestCaptureRuntime}=await import('./service-runtime.mjs');
 await assert.rejects(openTestCaptureRuntime({mode:'test-free-paid',uploadOrigin:'https://cloud.example.test'}),/test_cloud.amazon_backups/);
 await assert.rejects(openTestCaptureRuntime({mode:'test-venue-levels',uploadOrigin:'https://cloud.example.test:8333'}),/test_cloud.amazon_backups/);
});

test('guest menu authority opt-in stays inside the test account worker',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-menu-authority-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const enabled={CLOUD_VENUE_SERVICE_LEVELS:'test',TEST_CLOUD_LIVE_GUEST_MENU:'1'};
 assert.equal(testRuntimeEnvironment('account',config,enabled).TEST_CLOUD_LIVE_GUEST_MENU,'1');
 assert.equal(testRuntimeEnvironment('gateway',config,enabled).TEST_CLOUD_LIVE_GUEST_MENU,undefined);
 assert.equal(testRuntimeEnvironment('account',config,{CLOUD_VENUE_SERVICE_LEVELS:'test'}).TEST_CLOUD_LIVE_GUEST_MENU,undefined);
 assert.throws(()=>testRuntimeEnvironment('account',config,{...enabled,NODE_ENV:'production'}),/test_cloud.live_guest_menu/);
 assert.throws(()=>testRuntimeEnvironment('account',config,{TEST_CLOUD_LIVE_GUEST_MENU:'1'}),/test_cloud.live_guest_menu/);
});

test('guest menu forwarding opt-in reaches only the gateway child in test venue mode',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-menu-gateway-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const enabled={CLOUD_VENUE_SERVICE_LEVELS:'test',GATEWAY_LIVE_GUEST_MENU:'1'};
 assert.equal(testRuntimeEnvironment('gateway',config,enabled).GATEWAY_LIVE_GUEST_MENU,'1');
 for(const role of ['account','manifest'])
  assert.equal(testRuntimeEnvironment(role,config,enabled).GATEWAY_LIVE_GUEST_MENU,undefined);
 for(const flag of [undefined,'0'])
  assert.equal(testRuntimeEnvironment('gateway',config,{...enabled,GATEWAY_LIVE_GUEST_MENU:flag}).GATEWAY_LIVE_GUEST_MENU,undefined);
 for(const change of [{NODE_ENV:'production'},{CLOUD_VENUE_SERVICE_LEVELS:undefined},{GATEWAY_LIVE_GUEST_MENU:'yes'}])
  assert.throws(()=>testRuntimeEnvironment('gateway',config,{...enabled,...change}),/test_cloud.live_guest_menu/);
});

test('planned handover opt-in reaches only the test venue account worker',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-planned-handover-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const enabled={CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_PLANNED_HANDOVER:'1'};
 assert.equal(testRuntimeEnvironment('account',config,enabled).CLOUD_TEST_PLANNED_HANDOVER,'1');
 assert.equal(testRuntimeEnvironment('gateway',config,enabled).CLOUD_TEST_PLANNED_HANDOVER,undefined);
 assert.equal(testRuntimeEnvironment('account',config,{CLOUD_VENUE_SERVICE_LEVELS:'test'}).CLOUD_TEST_PLANNED_HANDOVER,undefined);
 for(const change of [{NODE_ENV:'production'},{CLOUD_VENUE_SERVICE_LEVELS:undefined},{CLOUD_TEST_PLANNED_HANDOVER:'yes'}])
  assert.throws(()=>testRuntimeEnvironment('account',config,{...enabled,...change}),/test_cloud.planned_handover/);
});

test('emergency handover needs its own Test Cloud account opt-in',async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const dir=await mkdtemp(join(tmpdir(),'cloud-emergency-handover-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const config=await bootstrap(dir);
 const planned={CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_PLANNED_HANDOVER:'1'};
 const enabled={CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_EMERGENCY_HANDOVER:'1'};
 assert.equal(testRuntimeEnvironment('account',config,planned).CLOUD_TEST_EMERGENCY_HANDOVER,undefined);
 assert.equal(testRuntimeEnvironment('account',config,enabled).CLOUD_TEST_EMERGENCY_HANDOVER,'1');
 assert.equal(testRuntimeEnvironment('gateway',config,enabled).CLOUD_TEST_EMERGENCY_HANDOVER,undefined);
 for(const change of [{NODE_ENV:'production'},{CLOUD_VENUE_SERVICE_LEVELS:undefined},{CLOUD_TEST_EMERGENCY_HANDOVER:'yes'}])
  assert.throws(()=>testRuntimeEnvironment('account',config,{...enabled,...change}),/test_cloud.emergency_handover/);
});

test('the hosted till settings reach only the Test Cloud manifest worker and gateway', async t=>{
 const {testRuntimeEnvironment}=await import('./runtime.mjs');
 const directory=await mkdtemp(join(tmpdir(),'cloud-test-hosted-till-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const config=await bootstrap(directory),mode={CLOUD_VENUE_SERVICE_LEVELS:'test',TEST_CLOUD_PUBLIC_REMOTE:'1'};
 const route='{"venueId":"00000000-0000-4000-8000-000000000115","hostname":"staff-v-00000000-0000-4000-8000-000000000115.cloud.example.test","address":"10.80.115.2","port":8443}';
 const settings={...mode,TEST_CLOUD_HOSTED_TILL_ROUTE:route,GATEWAY_TEST_CLOUD_HOSTED_TILL:'1'};
 const manifest=testRuntimeEnvironment('manifest',config,settings),gateway=testRuntimeEnvironment('gateway',config,settings);
 assert.equal(manifest.TEST_CLOUD_HOSTED_TILL_ROUTE,route);
 assert.equal(gateway.GATEWAY_TEST_CLOUD_HOSTED_TILL,'1');
 assert.equal(gateway.TEST_CLOUD_HOSTED_TILL_ROUTE,undefined);
 for(const role of ['manifest','gateway']){
  assert.throws(()=>testRuntimeEnvironment(role,config,{...settings,NODE_ENV:'production'}),/test_cloud.hosted_till/);
  assert.throws(()=>testRuntimeEnvironment(role,config,{...settings,TEST_CLOUD_PUBLIC_REMOTE:'0'}),/test_cloud.hosted_till/);
 }
});
