import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,stat,chmod,unlink} from 'node:fs/promises';
import {request} from 'node:http';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createSession} from '../../packages/identity/src/index.ts';
import {BillingStore,createLeaseIssuer,EmailOutbox,InstallationStore,RelayMessages,transaction} from '../../packages/registration/src/index.ts';
import {RelayGrantStore} from '../../packages/registration/src/relay-grants.ts';
import {tlsSmtp,smtpConfig} from '../../packages/registration/test/fixtures/ses-smtp.ts';
import {config as sesConfig,keys as recipientKeys} from '../../packages/registration/test/fixtures/mail-attempt.ts';
import {seedRelayProviderHistory} from '../../packages/registration/test/fixtures/paid-history.ts';
import {connectedVenue,database} from '../../packages/translation/test/fixtures.ts';
import {fakeVenueMailProviders} from '../../packages/remote-access/test/fixtures/venue-mail-signing.ts';
import {runVenueMailSigning} from '../../packages/remote-access/src/venue-mail-signing.ts';
import {bootstrapTestCloudIdentity} from './bootstrap.mjs';
import {bootstrapStorageIssuer} from './storage-issuer.mjs';
import {loadRuntime} from '../local-stack/runtime.mjs';

const origin='https://cloud.example.test',mode='test-venue-levels';
async function api(){
 const value=await import('./relay-runtime.mjs').catch(error=>{if(error.code==='ERR_MODULE_NOT_FOUND')return {};throw error;});
 assert.equal(typeof value.openTestRelayRuntime,'function','test startup must compose relay admission and delivery');return value;
}
async function setup(t){
 const db=await database(),directory=await mkdtemp(join(tmpdir(),'test-cloud-relay-'));
 t.after(async()=>{await db.close();await rm(directory,{recursive:true,force:true});});
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'),issuer=createLeaseIssuer(issuerKey);
 return {db,context:{pool:db.pool,directory,issuer,issuerKey,origin,mode,smtpPort:Number(process.env.MAILPIT_TEST_SMTP_PORT)}};
}
async function prepareAccount(t,context){
 await bootstrapTestCloudIdentity(context.directory,origin);await bootstrapStorageIssuer(context.directory);
 const reload=createServer((_req,res)=>{res.writeHead(204);res.end();});
 await new Promise(resolve=>reload.listen(join(context.directory,'storage-authority/reload.sock'),resolve));
 t.after(()=>new Promise(resolve=>reload.close(resolve)));
 return loadRuntime(context.directory);
}
async function startAccount(db,context,environment={}){
 const connection=new URL(process.env.TEST_DATABASE_URL);connection.searchParams.set('options','-c search_path='+db.schema);
 const child=spawn(process.execPath,[new URL('./account-worker.mjs',import.meta.url).pathname],{env:{PATH:process.env.PATH,
  DATABASE_URL:connection.href,LOCAL_STACK_CONFIG_DIR:context.directory,CLOUD_PORTAL_ORIGIN:origin,CLOUD_HTTP_RATE_KEY:db.rateKey,
  CLOUD_EMAIL_ACTIVE_KEY_ID:'test',CLOUD_EMAIL_KEYS:JSON.stringify(db.keys),CLOUD_INSTALLATION_ISSUER_KEY:context.issuerKey,
  CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_SERVICE_PLANS:'0',CLOUD_HTTP_PORT:'0',...environment},stdio:['ignore','pipe','pipe']});
 let stdout='',stderr='';child.stderr.on('data',chunk=>stderr+=chunk);
 const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
 const close=async()=>{
  if(child.exitCode!==null||child.signalCode!==null)return exited;
  child.kill('SIGTERM');
  const deadline=setTimeout(()=>child.kill('SIGKILL'),12000).unref();
  try{return await exited;}finally{clearTimeout(deadline);}
 };
 try{
  const {port,guestAuthorityPort}=await Promise.race([new Promise(resolve=>child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.includes('\n'))resolve(JSON.parse(stdout.split('\n')[0]));})),
   exited.then(code=>{throw Error(`account exited ${code}: ${stderr}`);}),new Promise((_,reject)=>setTimeout(()=>reject(Error('account startup deadline')),15000).unref())]);
  return {server:{address:()=>({port})},guestAuthorityPort,close,get stderr(){return stderr;}};
 }catch(error){await close();throw error;}
}
function accountRequest(running,path,body,headers={}){
 return new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port:running.server.address().port,path,method:body?'POST':'GET',headers:{host:'cloud.example.test','content-type':'application/json',...headers}},res=>{
   let text='';res.on('data',chunk=>text+=chunk);res.once('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));res.once('error',reject);
  });req.once('error',reject);req.end(body&&JSON.stringify(body));
 });
}

test('the test account worker serves menu authority on a private listener when enabled',async t=>{
 const {db,context}=await setup(t);
 await prepareAccount(t,context);
 for(const enabled of ['0','1']){
  const running=await startAccount(db,context,{TEST_CLOUD_LIVE_GUEST_MENU:enabled});
  try{
   if(enabled==='0'){assert.equal(running.guestAuthorityPort,undefined);continue;}
   assert.ok(running.guestAuthorityPort);
   assert.notEqual(running.guestAuthorityPort,running.server.address().port);
   const response=await fetch('http://127.0.0.1:'+running.guestAuthorityPort+'/guest-menu/'+randomUUID());
   assert.equal(response.status,404);
  }finally{await running.close();}
 }
});

test('only the test Cloud action demo opens the venue console API',async t=>{
 const {db,context}=await setup(t),box=await connectedVenue(db,context.issuer,origin);
 const session=await transaction(db.pool,c=>createSession(c,box.accountId));
 await prepareAccount(t,context);
 for(const [enabled,amazon,expected] of [['0',undefined,404],['1',undefined,200],['1','1',404]]){
  const running=await startAccount(db,context,{CLOUD_ACTION_DEMO:enabled,TEST_CLOUD_AMAZON:amazon,CLOUD_OPERATOR_ACCOUNT_ID:box.accountId,
   CLOUD_ACTION_DEMO_DIR:join(context.directory,'operator-demo')});
  try{
   const reply=await accountRequest(running,'/api/account/operator/venues/read',{venueId:box.venueId},
    {origin,cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken});
   assert.equal(reply.status,expected,JSON.stringify(reply.body));
   if(expected===200)assert.deepEqual(reply.body,{venues:[{id:box.venueId,name:null,stopped:false,ownerAccountId:box.accountId}]});
  }finally{await running.close();}
 }
});

test('the test Cloud account worker serves signed address availability only with settings and key',async t=>{
 const {db,context}=await setup(t),box=await connectedVenue(db,context.issuer,origin);
 await prepareAccount(t,context);
 const cap={freeSuggestions:500,freeValidations:100,limitMicros:1000000};
 const CLOUD_ADDRESS_LOOKUP_SETTINGS=JSON.stringify({environment:'test',suggestionMicros:3113,validationMicros:18700,
  paidVenueMonth:{suggestions:500,validations:100},freeAccountMonth:{suggestions:100,validations:20},
  cloudDay:cap,cloudMonth:cap,freeDay:cap,freeMonth:cap});
 const GOOGLE_MAPS_SERVER_KEY='synthetic-google-key';
 for(const [settings,expected] of [[{CLOUD_ADDRESS_LOOKUP_SETTINGS},503],[{GOOGLE_MAPS_SERVER_KEY},503],
  [{CLOUD_ADDRESS_LOOKUP_SETTINGS,GOOGLE_MAPS_SERVER_KEY},200]]){
  const running=await startAccount(db,context,settings);
  try{
   const proof=box.proof('address-lookup',{version:1,kind:'available'},randomUUID(),box.lease);
   const reply=await accountRequest(running,'/api/installations/address-lookup',proof);
   assert.equal(reply.status,expected,JSON.stringify(reply.body));
   assert.deepEqual(reply.body,expected===200?{available:true}:{error:'temporarily_unavailable'});
  }finally{await running.close();}
 }
 assert.equal((await db.pool.query('SELECT count(*)::int AS calls FROM address_lookup_calls')).rows[0].calls,0);
});

test('the test Cloud account worker lets an allowlisted owner start Connected before automatic setup',async t=>{
 const {db,context}=await setup(t);
 const box=await connectedVenue(db,context.issuer,origin),session=await transaction(db.pool,c=>createSession(c,box.accountId));
 const config=await prepareAccount(t,context);
 const {RemoteAccessStore}=await import('../../packages/remote-access/src/placement.ts');
 await new RemoteAccessStore(db.pool,mode).createCell({id:config.gateway.cellId,country:'ES',provider:'aws',environment:'test',suffix:'gateway.example.test',subnet:19,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.example.test:51820'});
 const running=await startAccount(db,context,{CLOUD_BILLING_ACCOUNT_TEST_IDS:box.accountId,TEST_CLOUD_TUNNEL_CELL_ID:config.gateway.cellId});
 try{
  const trial=await accountRequest(running,'/api/account/billing/start-trial',{venueId:box.venueId},{origin,cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken});
  assert.equal(trial.status,200,JSON.stringify(trial.body));
  assert.equal(trial.body.venues.find(venue=>venue.venueId===box.venueId).level,'connected');
  const response=await accountRequest(running,'/api/installations/tunnel-provision',
   box.proof('tunnel-provision',{peerPublicKey:randomBytes(32).toString('base64')},randomUUID(),box.lease));
  assert.equal(response.status,200,JSON.stringify(response.body));
  assert.equal(response.body.services.find(service=>service.service==='remote_access').configuration.cellId,config.gateway.cellId);
 }finally{await running.close();}
});

test('the test Cloud account worker presents enabled payment methods',async t=>{
 const {db,context}=await setup(t);
 const box=await connectedVenue(db,context.issuer,origin),session=await transaction(db.pool,c=>createSession(c,box.accountId));
 await prepareAccount(t,context);
 const settings={CLOUD_BILLING_ACCOUNT_TEST_IDS:box.accountId,CLOUD_BILLING_METHODS_MODE:'test',
  CLOUD_BILLING_STRIPE_TEST_ACCOUNT:'acct_synthetic',CLOUD_BILLING_STRIPE_TEST_KEY:'rk_test_synthetic',
  CLOUD_BILLING_SUMUP_SANDBOX_MERCHANT:'MSYNTHETIC',CLOUD_BILLING_SUMUP_SANDBOX_KEY:'synthetic-sandbox-key'};
 for(const [mode,expected] of [['test',{selected:null,setup:null}],['off',undefined]]){
  const running=await startAccount(db,context,{...settings,CLOUD_BILLING_METHODS_MODE:mode});
  try{
   const view=await accountRequest(running,'/api/account/billing/read',{},{origin,cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken});
   assert.equal(view.status,200,JSON.stringify(view.body));
   assert.deepEqual(view.body.venues.find(venue=>venue.venueId===box.venueId).paymentMethods,expected,mode);
  }finally{await running.close();}
 }
});

test('the test Cloud account worker refuses a live Stripe key before listening',async t=>{
 const {db,context}=await setup(t);
 await prepareAccount(t,context);
 await assert.rejects(async()=>{
  const running=await startAccount(db,context,{CLOUD_BILLING_ACCOUNT_TEST_IDS:randomUUID(),CLOUD_BILLING_METHODS_MODE:'test',
   CLOUD_BILLING_STRIPE_TEST_ACCOUNT:'acct_synthetic',CLOUD_BILLING_STRIPE_TEST_KEY:'sk_live_synthetic',
   CLOUD_BILLING_SUMUP_SANDBOX_MERCHANT:'MSYNTHETIC',CLOUD_BILLING_SUMUP_SANDBOX_KEY:'synthetic-sandbox-key'});
  await running.close();
 },/account exited 1: Account server refused test payment configuration/);
});

test('relay startup retains distinct private keys and refuses an insecure saved file',async t=>{
 const {openTestRelayRuntime}=await api(),{context}=await setup(t);
 await openTestRelayRuntime(context);
 const path=join(context.directory,'relay-keys.json'),before=await readFile(path,'utf8');
 assert.equal((await stat(path)).mode&0o777,0o600);
 const rings=JSON.parse(before),material=['payload','replay','suppression','bounds'].map(name=>rings[name].keys[rings[name].activeKeyId]);
 for(const value of material)assert.match(value,/^[a-f0-9]{64}$/);
 assert.equal(new Set(material).size,4);
 await openTestRelayRuntime(context);assert.equal(await readFile(path,'utf8'),before);
 await chmod(path,0o644);await assert.rejects(openTestRelayRuntime(context),/test_cloud.relay_keys/);
 assert.equal(await readFile(path,'utf8'),before,'bad permissions must not silently replace keys');
});

test('ordinary startup modes expose no relay capability or create private state',async t=>{
 const {openTestRelayRuntime}=await api(),{context}=await setup(t);
 for(const value of ['existing','test-free-paid','production-venue-levels'])assert.equal(await openTestRelayRuntime({...context,mode:value}),undefined);
 await assert.rejects(readFile(join(context.directory,'relay-keys.json')),error=>error.code==='ENOENT');
});

test('composed signed account submission survives worker restart and reaches Mailpit once',async t=>{
 const {openTestRelayRuntime}=await api(),{db,context}=await setup(t),runtime=await openTestRelayRuntime(context);
 const box=await connectedVenue(db,context.issuer,origin),session=await transaction(db.pool,c=>createSession(c,box.accountId));
 const statement=box.proof('configuration',{servicesVersion:2,managementOrigin:'https://waitron.local:3000'},randomUUID(),box.lease);
 await new InstallationStore(db.pool,context.issuer,origin).execute('configuration',statement);
 const grant=await new RelayGrantStore(db.pool,runtime.admission.grants,mode).approve(session.token,session.csrfToken,
  {installationId:box.installationId,expectedRevision:0,consent:true,consentVersion:'local-v1',managementOrigin:'https://waitron.local:3000',expiresAt:new Date(Date.now()+1800000).toISOString()},statement);
 const body={version:1,messageId:randomUUID(),grantId:grant.id,grantRevision:grant.revision,class:'invitation',recipient:`${randomUUID()}@example.test`,displayName:'Cafe Sol',locale:'en',timeZone:'Europe/Madrid',expiresAt:new Date(Date.now()+1800000).toISOString(),token:randomBytes(32).toString('base64url')};
 await prepareAccount(t,context);
 const running=await startAccount(db,context);
 try{
  const response=await accountRequest(running,'/v1/installations/email/submit',box.proof('email-submit',body,body.messageId,box.lease));
  assert.equal(response.status,202,JSON.stringify(response.body));
  assert.equal((await db.pool.query('SELECT state FROM relay_messages WHERE message_id=$1',[body.messageId])).rows[0].state,'queued');
  const restarted=await openTestRelayRuntime(context);
  assert.equal(await restarted.worker.runOnce(),true);assert.equal(await restarted.worker.runOnce(),false);
  assert.equal((await db.pool.query('SELECT state FROM relay_messages WHERE message_id=$1',[body.messageId])).rows[0].state,'accepted');
  const inbox=await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages?limit=1000`);assert.equal(inbox.status,200);
  assert.equal((await inbox.json()).messages.filter(mail=>mail.To.some(to=>to.Address===body.recipient)).length,1);
  await t.test('the email entrypoint routes a scoped relay message through the configured transport',async()=>{
   const smtp=await tlsSmtp();try{
    const trial={...body,messageId:randomUUID()};
    const response=await accountRequest(running,'/v1/installations/email/submit',box.proof('email-submit',trial,trial.messageId,box.lease));
    assert.equal(response.status,202,JSON.stringify(response.body));
    const sesSmtp={smtp:{...smtpConfig,port:smtp.port},trust:{ca:smtp.cert.toString()},
     scope:{venueId:grant.venueId,installationId:box.installationId,recipient:trial.recipient,from:'staff@venue.example.test'}};
    assert.equal(await runEmailEntrypoint(t,db,context,sesSmtp),'completed');
    assert.deepEqual(smtp.captured.map(mail=>mail.to),[[trial.recipient]]);
   }finally{await smtp.close();}
  });
  await unlink(join(context.directory,'relay-keys.json'));
  await assert.rejects(openTestRelayRuntime(context),/test_cloud.relay_keys/);
  await assert.rejects(readFile(join(context.directory,'relay-keys.json')),error=>error.code==='ENOENT');
  await running.close();
  const degraded=await startAccount(db,context);
  try{
   const health=await accountRequest(degraded,'/api/health/ready');
   assert.equal(health.status,200,'missing relay keys must not stop account access');
   const refused=await accountRequest(degraded,'/v1/installations/email/submit',box.proof('email-submit',body,body.messageId,box.lease));
   assert.equal(refused.status,404,'missing keys must leave relay capability unavailable');
  }finally{await degraded.close();}
 }finally{await running.close();}
});

// Breaking only the relay table must not prevent the independent account queue from draining.
test('one-shot drains account capture before reporting a relay failure and watching keeps account mail running',async t=>{
 const {openTestRelayRuntime}=await api(),workerApi=await import('./email-worker.mjs');
 assert.equal(typeof workerApi.runTestEmailQueues,'function','account and relay queues need independent draining');
 const {EmailWorker}=await import('../../packages/registration/src/email-outbox.ts');
 const {createTestCaptureMailer}=await import('./capture-mailer.mjs');
 const {db,context}=await setup(t),runtime=await openTestRelayRuntime(context);
 const account=new EmailWorker(db.pool,db.outbox,createTestCaptureMailer({origin,port:context.smtpPort},origin));
 const recipient=`${randomUUID()}@example.test`;
 const enqueue=()=>transaction(db.pool,c=>db.outbox.enqueue(c,'password_changed',{email:recipient,locale:'en'}));
 await db.pool.query('ALTER TABLE relay_messages RENAME TO unavailable_relay_messages');
 const first=await enqueue();
 await assert.rejects(workerApi.runTestEmailQueues({account,relay:runtime.worker,signal:new AbortController().signal,once:true}));
 assert.equal((await db.pool.query('SELECT status FROM email_outbox WHERE id=$1',[first])).rows[0].status,'sent');
 const second=await enqueue(),stop=new AbortController(),diagnostics=[];
 t.mock.method(console,'error',(...parts)=>diagnostics.push(parts));
 const running=workerApi.runTestEmailQueues({account,relay:runtime.worker,signal:stop.signal});
 let failure;void running.catch(error=>{failure=error;});
 try{
  for(let n=0;n<200;n++){
   if(failure)throw failure;
   if((await db.pool.query('SELECT status FROM email_outbox WHERE id=$1',[second])).rows[0].status==='sent')break;
   await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.equal((await db.pool.query('SELECT status FROM email_outbox WHERE id=$1',[second])).rows[0].status,'sent');
 }finally{stop.abort();await running;}
 assert.deepEqual(diagnostics,[['Test relay worker failed; check private configuration and schema']]);
 const inbox=await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages?limit=1000`);
 assert.equal((await inbox.json()).messages.filter(mail=>mail.To.some(to=>to.Address===recipient)).length,2);
});

async function runEmailEntrypoint(t,db,context,sesSmtp){
 const child=startEmailEntrypoint(t,db,context,sesSmtp);
 const result=await child.exited;
 assert.equal(result.code,0,result.stderr);return result.stdout.trim();
}

function startEmailEntrypoint(t,db,context,sesSmtp,{continuous=false,holdSchemaResult=false,stopAfterRelayKeys=false,environment={}}={}){
 const connection=new URL(process.env.TEST_DATABASE_URL);connection.searchParams.set('options','-c search_path='+db.schema);
 connection.searchParams.set('application_name','test-relay-email-entrant');
 const url=relative=>JSON.stringify(new URL(relative,import.meta.url).href);
 const script=`import{mock}from'node:test';const local=await import(${url('../local-stack/runtime.mjs')});
  mock.module(${url('../local-stack/runtime.mjs')},{namedExports:{...local,runtimeEnvironment:(...args)=>({...local.runtimeEnvironment(...args),DATABASE_URL:process.env.TEST_RELAY_DATABASE}),checkConsumerDatabase:(url,_root,signal)=>local.checkConsumerDatabase(url,process.cwd(),signal)}});
  const capture=await import(${url('./capture-mailer.mjs')});mock.module(${url('./capture-mailer.mjs')},{namedExports:{...capture,createTestCaptureMailer:(options,origin)=>capture.createTestCaptureMailer({...options,port:Number(process.env.TEST_RELAY_SMTP_PORT)},origin)}});
  const relay=await import(${url('./relay-runtime.mjs')});mock.module(${url('./relay-runtime.mjs')},{namedExports:{...relay,async openTestRelayRuntime(options){
   const runtime=await relay.openTestRelayRuntime({...options,smtpPort:Number(process.env.TEST_RELAY_SMTP_PORT)});
   if(${stopAfterRelayKeys}){
    console.log('relay keys loaded');
    const run=runtime.worker.runOnce.bind(runtime.worker);
    runtime.worker.runOnce=shutdown=>{if(!shutdown.stop.aborted)console.log('relay poll started');return run(shutdown);};
    process.kill(process.pid,'SIGTERM');
   }
   return runtime;
  }}});
  ${holdSchemaResult?`const {Pool}= (await import('node:module')).createRequire(new URL(${url('../../packages/registration/package.json')}))('pg');
  const {once}=await import('node:events'),query=Pool.prototype.query;
  Pool.prototype.query=async function(...args){
   const result=await query.apply(this,args);
   if(args[0]==='SELECT name,digest FROM schema_migrations ORDER BY name'){
    const stopped=once(process,'SIGTERM');console.log('schema connection idle');
    await stopped;await new Promise(setImmediate);
   }
   return result;
  };`:''}
  ${sesSmtp?`const ses=await import(${url('./ses-runtime.mjs')});const {config,keys}=await import(${url('../../packages/registration/test/fixtures/mail-attempt.ts')});
  mock.module(${url('./ses-runtime.mjs')},{namedExports:{...ses,loadTestVenueSesRuntime:()=>({ses:{config:config(),recipientKeys:keys},sesSmtp:${JSON.stringify(sesSmtp)}})}});`:''}
  ${continuous?`process.once('SIGTERM',()=>console.log('stopping'));process.argv[1]=(await import('node:url')).fileURLToPath(${url('./email-worker.mjs')});
  await import(${url('./email-worker.mjs')});`:`const{runTestEmailWorker}=await import(${url('./email-worker.mjs')});try{await runTestEmailWorker({directory:process.env.LOCAL_STACK_CONFIG_DIR,root:process.cwd(),once:true});console.log('completed');}catch{console.log('refused');}`}`;
 const child=spawn(process.execPath,['--experimental-test-module-mocks','--input-type=module'],{cwd:new URL('../../',import.meta.url),env:{PATH:process.env.PATH,LOCAL_STACK_CONFIG_DIR:context.directory,TEST_CLOUD_ORIGIN:origin,CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_SERVICE_PLANS:'0',TEST_RELAY_DATABASE:connection.href,TEST_RELAY_SMTP_PORT:String(context.smtpPort),...environment},stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';child.stdout.on('data',bytes=>stdout+=bytes);child.stderr.on('data',bytes=>stderr+=bytes);
 const watchdog=setTimeout(()=>child.kill('SIGKILL'),23000).unref();
 const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>{clearTimeout(watchdog);resolve({code,signal,stdout,stderr});});});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await exited;});child.stdin.end(script);
 return {exited,stop:()=>child.kill('SIGTERM'),get stopping(){return stdout.includes('stopping');},
  get schemaConnectionIdle(){return stdout.includes('schema connection idle');},get stderr(){return stderr;}};
}

async function waitForRelayStage(read,stage,child){
 const until=performance.now()+8000;
 do{
  const value=await Promise.race([read(),child.exited.then(({code,signal,stderr})=>assert.fail('email command exited before '+stage+': '+(signal??code)+' '+stderr))]);
  if(value)return value;
  await delay(25);
 }while(performance.now()<until);
 assert.fail('relay did not reach '+stage);
}

test('the email command stops cleanly during its startup database check', {timeout: 20000}, async t => {
 const {db,context}=await setup(t),config=await prepareAccount(t,context);
 const outbox=new EmailOutbox(config.email);
 const id=await transaction(db.pool,client=>outbox.enqueue(client,'password_changed',{email:'startup-stop@example.test',locale:'en'}));
 const lock=await db.secondPool.connect();
 try{
  await lock.query('BEGIN');
  await lock.query('LOCK TABLE schema_migrations IN ACCESS EXCLUSIVE MODE');
  const blocker=(await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const child=startEmailEntrypoint(t,db,context,undefined,{continuous:true});
  await waitForRelayStage(async()=> (await db.pool.query(`SELECT pid FROM pg_stat_activity
   WHERE application_name='test-relay-email-entrant' AND query='SELECT name,digest FROM schema_migrations ORDER BY name'
   AND $1=ANY(pg_blocking_pids(pid))`,[blocker])).rowCount,'the blocked schema check',child);
  const start=performance.now();
  assert.ok(child.stop());
  const result=await child.exited,elapsed=Math.round(performance.now()-start);
  t.diagnostic('Email command exited after '+elapsed+' ms');
  assert.equal(result.signal,null,result.stderr);
  assert.equal(result.code,0,result.stderr);
  assert.ok(elapsed<5000,'email command waited '+elapsed+' ms for the held check');
  assert.deepEqual((await db.pool.query('SELECT status,attempts FROM email_outbox WHERE id=$1',[id])).rows[0],
   {status:'pending',attempts:0});
 }finally{try{await lock.query('ROLLBACK');}finally{lock.release();}}
});

test('the email command stops cleanly after the schema query returns', {timeout: 20000}, async t => {
 const {db,context}=await setup(t);
 await prepareAccount(t,context);
 const child=startEmailEntrypoint(t,db,context,undefined,{continuous:true,holdSchemaResult:true});
 await waitForRelayStage(()=>child.schemaConnectionIdle,'the idle schema connection',child);
 assert.ok(child.stop());
 const result=await child.exited;
 assert.equal(result.signal,null,result.stderr);
 assert.equal(result.code,0,result.stderr);
});

test('a signal at the end of reading the relay keys prevents the first relay poll',{timeout:20000},async t=>{
 const {db,context}=await setup(t);
 await prepareAccount(t,context);
 await (await api()).openTestRelayRuntime(context);
 const keys=join(context.directory,'relay-keys.json'),before=await readFile(keys);
 const child=startEmailEntrypoint(t,db,context,undefined,{continuous:true,stopAfterRelayKeys:true});
 const result=await child.exited;
 assert.match(result.stdout,/relay keys loaded/);
 assert.doesNotMatch(result.stdout,/relay poll started/);
 assert.equal(result.signal,null,result.stderr);
 assert.equal(result.code,0,result.stderr);
 assert.deepEqual(await readFile(keys),before);
});

test('the email command stops while the signing candidate read is blocked',{timeout:20000},async t=>{
 const {db,context}=await setup(t);
 await prepareAccount(t,context);
 await (await api()).openTestRelayRuntime(context);
 const lock=await db.secondPool.connect();
 try{
  await lock.query('BEGIN');
  await lock.query('LOCK TABLE venue_mail_signing IN ACCESS EXCLUSIVE MODE');
  const blocker=(await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const child=startEmailEntrypoint(t,db,context,undefined,{continuous:true,environment:{
   CLOUD_TEST_VENUE_MAIL_SIGNING:'1',CLOUD_VENUE_MAIL_DNS_SUFFIX:'mail.example.test',CLOUD_VENUE_MAIL_DNS_ZONE_ID:'Z123',
   CLOUD_VENUE_MAIL_SES_REGION:'eu-north-1',CLOUD_VENUE_MAIL_TEST_DOMAINS:'sender.example.test',CLOUD_VENUE_MAIL_SES_ACCOUNT_ID:'000000000000',
  }});
  const blocked=await waitForRelayStage(async()=>(await db.pool.query(`SELECT EXTRACT(EPOCH FROM clock_timestamp()-query_start)*1000 AS age
   FROM pg_stat_activity WHERE application_name='test-relay-email-entrant' AND query LIKE 'SELECT venue_id FROM venue_mail_signing%'
   AND $1=ANY(pg_blocking_pids(pid))`,[blocker])).rows[0],'signing candidate read',child);
  const start=performance.now();
  assert.ok(child.stop());
  const result=await child.exited,elapsed=Math.round(performance.now()-start);
  t.diagnostic(`Signing query was ${Math.round(blocked.age)} ms old at SIGTERM and the worker exited ${elapsed} ms later`);
  assert.ok(elapsed+Number(blocked.age)<10000,'signing must not wait for the full database timeout');
  assert.equal(result.signal,null,result.stderr);
  assert.equal(result.code,0,result.stderr);
  assert.doesNotMatch(result.stderr,/Test venue signing pass failed/);
 }finally{try{await lock.query('ROLLBACK');}finally{lock.release();}}
 assert.equal((await db.pool.query('SELECT count(*) FROM venue_mail_signing')).rows[0].count,'0');
});

for(const acknowledgement of ['silent','accepted'])test(`the email command stops with the account claim intact when ${acknowledgement} SMTP settlement is blocked`,{timeout:25000},async t=>{
 const {db,context}=await setup(t),config=await prepareAccount(t,context);
 await (await api()).openTestRelayRuntime(context);
 let received=0,reply;
 const smtp=await tlsSmtp({secure:false,authOptional:true,disabledCommands:['AUTH','STARTTLS'],socketTimeout:30000,
  onData(stream,_session,done){stream.resume();stream.once('end',()=>{reply=done;received++;});}});
 t.after(()=>smtp.close());
 const outbox=new EmailOutbox(config.email);
 const id=await transaction(db.pool,client=>outbox.enqueue(client,'password_changed',{email:'settlement-stop@example.test',locale:'en'}));
 const child=startEmailEntrypoint(t,db,{...context,smtpPort:smtp.port},undefined,{continuous:true});
 await waitForRelayStage(()=>received,'account SMTP DATA',child);
 const lock=await db.secondPool.connect();
 const claim='SELECT status,attempts,payload,claim_id,lease_until FROM email_outbox WHERE id=$1';
 let held;
 try{
  await lock.query('BEGIN');
  held=(await lock.query(claim+' FOR UPDATE',[id])).rows[0];
  assert.equal(held.status,'processing');assert.equal(held.attempts,1);assert.ok(held.payload&&held.claim_id&&held.lease_until);
  const blocker=(await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const start=performance.now();
  assert.ok(child.stop());
  if(acknowledgement==='accepted'){
   await waitForRelayStage(()=>child.stopping,'SIGTERM before the acceptance reply',child);
   await delay(1000);
   reply(null,'accepted');
  }
  const write=acknowledgement==='accepted'?'UPDATE email_outbox SET status = $3%':'SELECT attempts, expires_at FROM email_outbox%';
  await waitForRelayStage(async()=>(await db.pool.query(`SELECT pid FROM pg_stat_activity
   WHERE application_name='test-relay-email-entrant' AND query LIKE $2
   AND $1=ANY(pg_blocking_pids(pid))`,[blocker,write])).rowCount,'account settlement',child);
  const result=await child.exited,elapsed=Math.round(performance.now()-start);
  t.diagnostic(`Account settlement (${acknowledgement} reply) was blocked and the worker exited ${elapsed} ms after SIGTERM`);
  assert.ok(elapsed<10000,'account settlement exceeded the 10-second allowance');
  assert.equal(result.signal,null,result.stderr);
  assert.equal(result.code,1,result.stderr);
  assert.match(result.stderr,/Test capture worker failed/);
 }finally{try{await lock.query('ROLLBACK');}finally{lock.release();}}
 assert.deepEqual((await db.pool.query(claim,[id])).rows[0],held);
 assert.equal(received,1);
});

test('the continuous email command removes old paid history and leaves locked work for the next pass',async t=>{
 const {db,context}=await setup(t),config=await prepareAccount(t,context);
 const box=await connectedVenue(db,createLeaseIssuer(config.installation.issuerKey),origin);
 const seed=await seedRelayProviderHistory(db.pool,{...box,businessId:box.legalBusinessId},'2020-01-01','2099-01-01');
 const {tag}=await seed(true,'2025-01-01T10:00:00.000Z');
 const locked=await seed(true,'2025-01-01T10:00:00.000Z',randomBytes(32).toString('base64url'));
 await locked.queue();
 const present=async()=>Boolean((await db.pool.query('SELECT 1 FROM mail_attempts WHERE attempt_tag=$1',[tag])).rowCount);
 assert.equal(await present(),true);
 const lock=await db.secondPool.connect();
 try{
  await lock.query('BEGIN');
  await lock.query('SELECT 1 FROM relay_messages WHERE installation_id=$1 AND message_id=$2 FOR UPDATE',[box.installationId,locked.message]);
  const child=startEmailEntrypoint(t,db,context,undefined,{continuous:true});
  const leftWork='paid mail history cleanup left work for the next pass';
  let result;
  try{
   await waitForRelayStage(()=>child.stderr.includes(leftWork),'paid history pass',child);
   assert.equal(await present(),false);
   const outbox=new EmailOutbox(config.email);
   const id=await transaction(db.pool,client=>outbox.enqueue(client,'password_changed',{email:'history-test@example.test',locale:'en'}));
   await waitForRelayStage(async()=>(await db.pool.query('SELECT status FROM email_outbox WHERE id=$1',[id])).rows[0].status==='sent',
    'account delivery after the cleanup pass',child);
  }finally{child.stop();result=await child.exited;}
  assert.equal(result.signal,null,result.stderr);assert.equal(result.code,0,result.stderr);
  assert.equal(result.stderr.split(leftWork).length-1,1,'cleanup must leave a blocked batch until its next scheduled pass');
 }finally{try{await lock.query('ROLLBACK');}finally{lock.release();}}
});

for(const stage of ['claim','cancelled claim','released claim','held admission','released admission','SMTP reply','blocked settlement']){
 test('the email command stops the venue relay during '+stage,{timeout:30000},async t=>{
  const {db,context}=await setup(t);
  const config=await prepareAccount(t,context),issuer=createLeaseIssuer(config.installation.issuerKey);
  const runtime=await (await api()).openTestRelayRuntime({...context,issuer});
  const box=await connectedVenue(db,issuer,origin),session=await transaction(db.pool,c=>createSession(c,box.accountId));
  const managementOrigin='https://waitron.local:3000',expiresAt=new Date(Date.now()+1800000).toISOString();
  const proof=box.proof('configuration',{servicesVersion:2,managementOrigin},randomUUID(),box.lease);
  await new InstallationStore(db.pool,issuer,origin).execute('configuration',proof);
  const grant=await new RelayGrantStore(db.pool,runtime.admission.grants,mode).approve(session.token,session.csrfToken,
   {installationId:box.installationId,expectedRevision:0,consent:true,consentVersion:'local-v1',managementOrigin,expiresAt},proof);
  const body={version:1,messageId:randomUUID(),grantId:grant.id,grantRevision:grant.revision,class:'invitation',
   recipient:'relay-stop@example.test',displayName:'Cafe Sol',locale:'en',timeZone:'Europe/Madrid',expiresAt,token:randomBytes(32).toString('base64url')};
  await new RelayMessages(db.pool,issuer,origin,runtime.admission,undefined,mode)
   .execute('email-submit',box.proof('email-submit',body,body.messageId,box.lease));
  let received=0;
  const smtp=await tlsSmtp({onData(stream){stream.resume();stream.once('end',()=>received++);}});
  const sesSmtp={smtp:{...smtpConfig,port:smtp.port},trust:{ca:smtp.cert.toString()},
   scope:{venueId:grant.venueId,installationId:box.installationId,recipient:body.recipient,from:'staff@venue.example.test'}};
  const lock=await db.pool.connect();
  const claim='SELECT state,attempts,payload,claim_id,lease_until FROM relay_messages WHERE installation_id=$1 AND message_id=$2';
  const claimKey=[box.installationId,body.messageId];
  let held;
  try{
   // The session lock keeps admission blocked after the table lock is released.
   if(stage==='released claim')await lock.query("SELECT pg_advisory_lock(hashtextextended('relay-message:'||$1||':'||$2,0))",[box.installationId,body.messageId]);
   await lock.query('BEGIN');
   if(stage.endsWith('claim'))await lock.query('LOCK TABLE relay_messages IN ACCESS EXCLUSIVE MODE');
   if(stage.endsWith('admission'))await lock.query("SELECT pg_advisory_xact_lock(hashtextextended('relay-message:'||$1||':'||$2,0))",[box.installationId,body.messageId]);
   const child=startEmailEntrypoint(t,db,context,sesSmtp,{continuous:true});
   let blocked;
   if(stage==='SMTP reply'||stage==='blocked settlement')await waitForRelayStage(()=>received,'SMTP DATA',child);
   else {
    const blocker=(await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    blocked=await waitForRelayStage(async()=>(await db.pool.query("SELECT pid FROM pg_stat_activity WHERE application_name='test-relay-email-entrant' AND $1=ANY(pg_blocking_pids(pid))",[blocker])).rows[0],stage,child);
   }
   if(stage==='blocked settlement'){
    held=(await lock.query(claim+' FOR UPDATE',claimKey)).rows[0];
    assert.equal(held.state,'sending');assert.equal(held.attempts,1);assert.ok(held.payload&&held.claim_id&&held.lease_until);
   }
   const start=performance.now();
   assert.ok(child.stop());
   if(stage==='blocked settlement'){
    const blocker=(await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await waitForRelayStage(async()=>(await db.pool.query(`SELECT pid FROM pg_stat_activity
     WHERE application_name='test-relay-email-entrant' AND query LIKE 'SELECT %FROM relay_messages%state=''sending'' FOR UPDATE'
     AND $1=ANY(pg_blocking_pids(pid))`,[blocker])).rowCount,'relay settlement',child);
   }
   if(stage==='cancelled claim'||stage.startsWith('released ')){
    await waitForRelayStage(()=>child.stopping,'SIGTERM',child);
    if(stage==='cancelled claim')assert.equal((await db.pool.query('SELECT pg_cancel_backend($1) AS cancelled',[blocked.pid])).rows[0].cancelled,true);
    else await lock.query('ROLLBACK');
   }
   const result=await child.exited,elapsed=Math.round(performance.now()-start);
   t.diagnostic('venue relay '+stage+' exited after '+elapsed+' ms');
   assert.equal(result.signal,null,result.stderr);
   assert.equal(result.code,0,result.stderr);
   assert.ok(elapsed<10000,'email command exceeded 10 s after SIGTERM: '+elapsed+' ms');
   if(stage==='released claim')assert.ok(elapsed<3000,'a claim finishing during stop must skip the blocked admission: '+elapsed+' ms');
   assert.equal(result.stderr.includes('Test relay worker failed'),stage==='cancelled claim'||stage==='blocked settlement',result.stderr);
  }finally{
   try{await lock.query('ROLLBACK');}finally{lock.release(stage==='released claim');await smtp.close();}
  }
  if(held){
   assert.deepEqual((await db.pool.query(claim,claimKey)).rows[0],held);
   assert.equal(received,1);
   return;
  }
  const handedOff=stage==='SMTP reply';
  const row=(await db.pool.query('SELECT state,reason,attempts,payload IS NOT NULL AS retained,claim_id IS NOT NULL AS has_claim FROM relay_messages WHERE message_id=$1',[body.messageId])).rows[0];
  assert.deepEqual(row,handedOff?{state:'uncertain',reason:'uncertain',attempts:1,retained:false,has_claim:false}
   :{state:'queued',reason:null,attempts:0,retained:true,has_claim:stage==='held admission'});
  assert.equal(received,handedOff?1:0);
  if(!handedOff)assert.equal(smtp.connections,0);
 });
}

test('actual email entrypoint drains account mail before reporting lost relay keys',async t=>{
 const {openTestRelayRuntime}=await api(),{db,context}=await setup(t);
 await bootstrapTestCloudIdentity(context.directory,origin);await openTestRelayRuntime(context);
 await db.pool.query("INSERT INTO relay_suppressions(key_id,digest) VALUES('lost',$1)",['f'.repeat(64)]);
 await unlink(join(context.directory,'relay-keys.json'));
 const outbox=new EmailOutbox((await loadRuntime(context.directory)).email);
 const recipient=`${randomUUID()}@example.test`,id=await transaction(db.pool,c=>outbox.enqueue(c,'password_changed',{email:recipient,locale:'en'}));
 assert.equal(await runEmailEntrypoint(t,db,context),'refused');
 assert.equal((await db.pool.query('SELECT status FROM email_outbox WHERE id=$1',[id])).rows[0].status,'sent');
 const inbox=await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages?limit=1000`);
 assert.equal((await inbox.json()).messages.filter(mail=>mail.To.some(to=>to.Address===recipient)).length,1);
});

test('box-signed staff mail uses verified venue From and falls back after confirmed loss',async t=>{
 const {openTestRelayRuntime}=await api(),{db,context}=await setup(t);
 const config=await prepareAccount(t,context),outbox=new EmailOutbox(config.email);
 const box=await connectedVenue(db,context.issuer,origin),session=await transaction(db.pool,c=>createSession(c,box.accountId));
 const scope={organisationId:box.organisationId,legalBusinessId:box.legalBusinessId},billing=new BillingStore(db.pool);
 await billing.execute(scope,{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},{type:'ensure_business'});
 await billing.transition(scope,{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},
  {type:'set_venue',venueId:box.venueId,expectedRevision:(await billing.venue(scope,box.venueId)).revision,
   value:{level:'connected',connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
 const domain='cafe.example.test',from='office@'+domain,reply='reply@'+domain;
 const owner=(await db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1',[box.accountId])).rows[0].email;
 await db.pool.query("INSERT INTO account_alert_preferences(account_id,locale) VALUES($1,'es')",[box.accountId]);
 await db.pool.query("UPDATE venues SET waitron_mail_from=$2,waitron_mail_reply_to=$3,waitron_mail_dns_token=$4,display_name='Cafe Sol' WHERE id=$1",
  [box.venueId,from,reply,randomUUID()]);
 const runtime=await openTestRelayRuntime(context),managementOrigin='https://waitron.local:3000';
 const statement=box.proof('configuration',{servicesVersion:2,managementOrigin},randomUUID(),box.lease);
 await new InstallationStore(db.pool,context.issuer,origin).execute('configuration',statement);
 const expiresAt=new Date(Date.now()+1800000).toISOString();
 const grant=await new RelayGrantStore(db.pool,runtime.admission.grants,mode).approve(session.token,session.csrfToken,
  {installationId:box.installationId,expectedRevision:0,consent:true,consentVersion:'local-v1',managementOrigin,expiresAt},statement);
 const messages=new RelayMessages(db.pool,context.issuer,origin,runtime.admission,undefined,mode);
 const inbox=async()=>(await (await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages?limit=1000`)).json()).messages;
 const account=await startAccount(db,context,{CLOUD_VENUE_MAIL_DNS_SUFFIX:'cloud.example.test'});
 t.after(()=>account.close());
 async function send(expectedFrom){
  const response=await accountRequest(account,'/api/account/remote-access/status',{installationId:box.installationId},
   {origin,cookie:`__Host-cloud_session=${session.token}`,'x-csrf-token':session.csrfToken});
  assert.equal(response.status,200);
  const {venueEmail}=response.body;
  const messageId=randomUUID(),recipient=`${randomUUID()}@example.test`;
  const body={version:1,messageId,grantId:grant.id,grantRevision:grant.revision,class:'invitation',recipient,displayName:'Cafe Sol',locale:'en',timeZone:'Europe/Madrid',expiresAt,token:randomBytes(32).toString('base64url')};
  await messages.execute('email-submit',box.proof('email-submit',body,messageId,box.lease));
  assert.equal(await runEmailEntrypoint(t,db,context),'completed');
  const [mail]= (await inbox()).filter(item=>item.To.some(to=>to.Address===recipient));
  assert.deepEqual(mail?.From,{Name:'Cafe Sol',Address:expectedFrom});
  assert.equal(venueEmail.sender?.address,mail.From.Address);
  const detail=await (await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/message/${mail.ID}`)).json();
  assert.deepEqual(detail.ReplyTo,[{Name:'',Address:reply}]);
 }
 const fake=fakeVenueMailProviders('cloud.example.test',[domain]);
 const check=()=>runVenueMailSigning(db.pool,box.venueId,{...fake.options,outbox});
 await send('relay@example.test');
 assert.equal(await check(),'verified');
 await send(from);
 fake.alias(false);
 assert.equal(await check(),'awaiting_dns');
 assert.equal(await check(),'awaiting_dns');
 const queuedNotices=async()=>(await db.pool.query("SELECT count(*)::int AS n FROM email_outbox WHERE kind='venue_signing_lost' AND status='pending'")).rows[0].n;
 assert.equal(await queuedNotices(),1);
 await send('relay@example.test');
 const notices=async()=>(await inbox()).filter(mail=>mail.To.some(to=>to.Address===owner)&&mail.Subject==='Tu dominio de correo dejó de verificarse');
 const delivered=await notices();assert.equal(delivered.length,1);
 const notice=await (await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/message/${delivered[0].ID}`)).json();
 assert.match(notice.Text,/cafe\.example\.test/);

 fake.alias(true);
 assert.equal(await check(),'verified');
 fake.alias(false);
 assert.equal(await check(),'awaiting_dns');
 await db.pool.query('UPDATE cloud_credentials SET email=$2 WHERE account_id=$1',[box.accountId,`${randomUUID()}@example.test`]);
 assert.equal(await runEmailEntrypoint(t,db,context),'completed');
 assert.equal(await queuedNotices(),0);
 assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM email_outbox WHERE kind='venue_signing_lost' AND status='cancelled'")).rows[0].n,1);
 assert.equal((await notices()).length,1);
});

async function sharedVenueRelay(t){
 const {openTestRelayRuntime}=await api(),{db,context}=await setup(t);
 const nodemailer=createRequire(new URL('../../packages/registration/package.json',import.meta.url))('nodemailer');
 const capture=nodemailer.createTransport({host:'127.0.0.1',port:context.smtpPort,ignoreTLS:true,
  connectionTimeout:5000,greetingTimeout:5000,socketTimeout:5000});
 t.after(()=>capture.close());
 let accepted=0;
 const smtp=await tlsSmtp({onData(stream,session,done){
  const {mailFrom,rcptTo}=session.envelope;
  capture.sendMail({envelope:{from:mailFrom.address,to:rcptTo.map(to=>to.address)},raw:stream})
   .then(()=>done(null,`Ok shared-${++accepted}`),done);
 }});
 t.after(()=>smtp.close());
 const config=sesConfig();
 const runtime=await openTestRelayRuntime({...context,venueSes:{ses:{config,recipientKeys},
  sesSmtp:{smtp:{...smtpConfig,port:smtp.port},trust:{ca:smtp.cert}}}});
 const senders=[{domain:'cafe.example.test',identity:'arn:aws:ses:eu-north-1:123456789012:identity/cafe.example.test'},
  {domain:'bar.example.test',identity:'arn:aws:ses:eu-north-1:123456789012:identity/bar.example.test'}];
 const fake=fakeVenueMailProviders('cloud.example.test',senders.map(sender=>sender.domain));
 const signing={...fake.options,outbox:db.outbox,config:{...fake.options.config,
  region:config.scope.region,providerAccountId:config.scope.providerAccountId}};
 const billing=new BillingStore(db.pool),grants=new RelayGrantStore(db.pool,runtime.admission.grants,mode);
 const messages=new RelayMessages(db.pool,context.issuer,origin,runtime.admission,undefined,mode);
 const installations=new InstallationStore(db.pool,context.issuer,origin);
 const managementOrigin='https://waitron.local:3000',expiresAt=new Date(Date.now()+1800000).toISOString();
 const event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}});
 const venues=[];
 for(const {domain,identity} of senders){
  const box=await connectedVenue(db,context.issuer,origin),session=await transaction(db.pool,c=>createSession(c,box.accountId));
  const scope={organisationId:box.organisationId,legalBusinessId:box.legalBusinessId};
  await billing.execute(scope,event(),{type:'ensure_business'});
  await billing.transition(scope,event(),{type:'set_venue',venueId:box.venueId,expectedRevision:(await billing.venue(scope,box.venueId)).revision,
   value:{level:'connected',connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
  const from=`office@${domain}`,reply=`reply@${domain}`;
  await db.pool.query('UPDATE venues SET waitron_mail_from=$2,waitron_mail_reply_to=$3,waitron_mail_dns_token=$4 WHERE id=$1',
   [box.venueId,from,reply,randomUUID()]);
  assert.equal(await runVenueMailSigning(db.pool,box.venueId,signing),'verified');
  const statement=box.proof('configuration',{servicesVersion:2,managementOrigin},randomUUID(),box.lease);
  await installations.execute('configuration',statement);
  const grant=await grants.approve(session.token,session.csrfToken,{installationId:box.installationId,expectedRevision:0,
   consent:true,consentVersion:'local-v1',managementOrigin,expiresAt},statement);
  venues.push({box,grant,from,reply,identity});
 }
 async function submit({box,grant}){
  const messageId=randomUUID(),recipient=`${randomUUID()}@example.test`;
  const body={version:1,messageId,grantId:grant.id,grantRevision:grant.revision,class:'invitation',recipient,
   displayName:'Cafe Sol',locale:'en',timeZone:'Europe/Madrid',expiresAt,token:randomBytes(32).toString('base64url')};
  await messages.execute('email-submit',box.proof('email-submit',body,messageId,box.lease));
  return {messageId,recipient};
 }
 async function delivered({messageId,recipient,from,reply,identity,name}){
  const inbox=await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages?limit=1000`);
  const matching=(await inbox.json()).messages.filter(mail=>mail.To.some(to=>to.Address===recipient));
  assert.deepEqual(matching.map(mail=>mail.From.Address),[from]);
  if(name)assert.equal(matching[0].From.Name,name);
  const detail=await (await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/message/${matching[0].ID}`)).json();
  assert.deepEqual(detail.ReplyTo,[{Name:'',Address:reply}]);
  assert.deepEqual((await db.pool.query('SELECT sender_identity_arn FROM mail_attempts WHERE queue_id=$1',[messageId])).rows,
   [{sender_identity_arn:identity}]);
 }
 return {db,config,runtime,venues,submit,delivered,fake,signing};
}

test('one test Cloud relay delivers both verified venue senders to Mailpit',async t=>{
 const {db,runtime,venues,submit,delivered}=await sharedVenueRelay(t);
 const queued=[];
 for(const venue of venues)queued.push({...venue,...await submit(venue)});
 while(await runtime.worker.runOnce()){}
 for(const mail of queued)await delivered(mail);
 const [first,second]=venues;
 const invalidIdentities=[[first,second.identity],[first,first.identity.replace('123456789012','999999999999')],
  [second,second.identity.replace('eu-north-1','eu-west-3')]];
 for(const [venue,invalidIdentity] of invalidIdentities){
  await db.pool.query('UPDATE venue_mail_signing SET ses_identity_arn=$2 WHERE venue_id=$1',[venue.box.venueId,invalidIdentity]);
  const invalid=await submit(venue);
  assert.equal(await runtime.worker.runOnce(),true);
  assert.equal(await runtime.worker.runOnce(),false);
  await delivered({...venue,...invalid,from:smtpConfig.from,identity:'arn:aws:ses:eu-north-1:123456789012:identity/mail.example.test'});
 }
});

test('one relay delivers both venues through a signing-key rotation and restores the verified From',async t=>{
 const {db,config,runtime,venues:[rotating,other],submit,delivered,fake,signing}=await sharedVenueRelay(t);
 const venueId=rotating.box.venueId,domain=rotating.from.split('@')[1];
 const run=rotate=>runVenueMailSigning(db.pool,venueId,{...signing,rotate});
 await db.pool.query("UPDATE venues SET display_name='Cafe Sol' WHERE id=$1",[venueId]);
 const submitBoth=async()=>[await submit(rotating),await submit(other)];
 async function deliverBoth([first,second],sender=rotating){
  while(await runtime.worker.runOnce()){}
  await delivered({...sender,...first});
  await delivered({...other,...second});
 }
 await deliverBoth(await submitBoth());
 const queuedBeforeRotation=await submitBoth();
 const create=signing.ses.create;
 signing.ses.create=async(...args)=>{
  const result=await create(...args);
  fake.identities.set(domain,{...fake.identities.get(domain),verified:false,pending:true});
  return result;
 };
 assert.equal(await run(true),'pending');
 await deliverBoth(queuedBeforeRotation,{...rotating,from:smtpConfig.from,identity:config.identityArn,name:'Cafe Sol'});
 const {pending,...identity}=fake.identities.get(domain);
 fake.identities.set(domain,{...identity,verified:true});
 assert.equal(await run(false),'verified');
 await deliverBoth(await submitBoth());
});

// Restoring an older database beside a newly generated file must retain unknown-key refusal.
test('regenerated keys cannot silently accept restored suppression history',async t=>{
 const {openTestRelayRuntime}=await api(),{db,context}=await setup(t),original=await openTestRelayRuntime(context);
 await original.worker.suppress('blocked@example.test');
 const blocked=(await db.pool.query('SELECT key_id,digest FROM relay_suppressions')).rows[0];
 await db.pool.query('DELETE FROM relay_suppressions');await unlink(join(context.directory,'relay-keys.json'));
 const regenerated=await openTestRelayRuntime(context);
 await db.pool.query('INSERT INTO relay_suppressions(key_id,digest) VALUES($1,$2)',[blocked.key_id,blocked.digest]);
 await assert.rejects(regenerated.worker.suppress('another@example.test'),/relay_unavailable/);
 assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM relay_suppressions')).rows[0].n,1);
});

test('test relay setup accepts only a canonical UTC pilot end date',async()=>{
 const {testRelayGrantConfig}=await import('./relay-runtime.mjs');
 const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 const input={origin,issuer},setupExpiresAt='2030-01-01T00:00:00.000Z';
 assert.equal(testRelayGrantConfig(input).setupExpiresAt,undefined);
 assert.equal(testRelayGrantConfig({...input,setupExpiresAt}).setupExpiresAt,setupExpiresAt);
 assert.throws(()=>testRelayGrantConfig({...input,setupExpiresAt:'2030-01-01'}),/test_cloud.relay_setup_expiry/);
});

test('the account worker identifies a malformed setup relay date by its setting name',async t=>{
 const {db,context}=await setup(t);
 await prepareAccount(t,context);
 const running=await startAccount(db,context,{CLOUD_TEST_RELAY_SETUP_EXPIRES_AT:'2030-01-01'});
 assert.equal(await running.close(),0);
 assert.match(running.stderr,/CLOUD_TEST_RELAY_SETUP_EXPIRES_AT/);
 await assert.rejects(stat(join(context.directory,'relay-keys.json')),{code:'ENOENT'});
});
