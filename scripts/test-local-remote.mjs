import {getCACertificates,setDefaultCACertificates} from 'node:tls';
import {prepareConnectionProof} from '../packages/registration/test/fixtures/action-proof.ts';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,chmod,rm,rename,realpath,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createHash,generateKeyPairSync,randomUUID,randomBytes,X509Certificate} from 'node:crypto';
import {createServer,request,Agent} from 'node:https';
import {connect as tlsConnect} from 'node:tls';
import {setTimeout as delay} from 'node:timers/promises';
import {startPortalFixture,contextSignIn} from '../apps/portal/test/fixtures.ts';
import {RelayWorker,SignupStore,PairingStore,InstallationStore,MonitorWorker,createLeaseIssuer} from '../packages/registration/src/index.ts';
import {runWorkerLoop} from '../packages/registration/src/worker-loop.ts';
import {createAccountApp} from '../packages/account-http/src/app.ts';
import {database,signupVerification} from '../packages/account-http/test/fixtures.ts';
import {login} from '../packages/identity/src/index.ts';
import {transaction} from '../packages/registration/src/transaction.ts';
import {RemoteAccessStore,readRemotePlacement} from '../packages/remote-access/src/placement.ts';
import {RemoteConfigurationReconciler} from '../packages/remote-access/src/reconciler.ts';
import {FileReconcilerArtifacts} from '../packages/remote-access/src/reconciler-files.ts';
import {RemoteProbeStore} from '../packages/remote-access/src/probe-targets.ts';
import {RemoteProbeObservationStore} from '../packages/remote-access/src/probe-observations.ts';
import {probeTarget} from '../packages/remote-access/src/probe.ts';
import {signManifest,verifyManifest} from '../packages/remote-access/src/manifest.ts';
import {BackupRecovery} from '../packages/backups/src/recovery.ts';
import {BackupKeyVault} from '../packages/backups/src/keys.ts';
import {BackupObjects,receipt as backupReceipt} from '../packages/backups/src/storage.ts';
import {BackupCatalogue,venuePoints,pointKeys} from '../packages/backups/src/catalogue.ts';
import {startBackupStorage} from './backup-storage-fixture.mjs';
import {startAcme,docker,waitFor} from './remote-fixtures.mjs';
import {measureControlledGate,measureGatewayTraffic,sample,accessCookie} from './public-gateway-limits.mjs';
import {verifyPublicGatewayLimitsReceipt} from './verify-public-gateway-limits-receipt.mjs';
const waitron=resolve(process.env.WAITRON_CHECKOUT??'');
const goLiveOnly=process.argv.includes('--go-live');
assert.ok(process.env.WAITRON_CHECKOUT,'Set WAITRON_CHECKOUT');
const require=createRequire(join(waitron,'apps/server/package.json'));
const acmeRequire=createRequire(new URL('../packages/remote-access/package.json',import.meta.url));
const {crypto:acmeCrypto}=acmeRequire('acme-client');
const root=await mkdtemp(join(tmpdir(),'cloud-remote-')),name='cloud-remote-'+randomUUID(),gatewayImage=process.env.REMOTE_GATEWAY_IMAGE??'waitron-cloud-local-remote:dev';
const owned=new Set(),children=[],roots=[],checks=[],backupObjectClients=[],backupClients=new Map();
let limitsReceipt;
let f,acme,s3,catalogue,network=false,gatewayPort,gatewayIp,targetGatewayPort,targetGatewayIp;
const backupVault=new BackupKeyVault(randomBytes(32));
const backupObjects=location=>{if(!backupClients.has(location.bucket)){const client=new BackupObjects(location,s3.admin,s3.ca);backupClients.set(location.bucket,client);backupObjectClients.push(client);}return backupClients.get(location.bucket);};
const cellId=randomUUID(),targetCellId=randomUUID(),issuer=generateKeyPairSync('ed25519');
const wgKey=()=>{const key=generateKeyPairSync('x25519');return {privateKey:key.privateKey.export({format:'der',type:'pkcs8'}).subarray(-32).toString('base64'),publicKey:key.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64')};};
const gatewayKey=wgKey(),targetGatewayKey=wgKey();
checks.push=(...values)=>{for(const value of values)console.log('PASS:',value);return Array.prototype.push.apply(checks,values);};
const input=join(root,'input'),state=join(root,'state'),targetInput=join(root,'target-input'),targetState=join(root,'target-state');
const checksSource=join(root,'checks-source'),checksTarget=join(root,'checks-target');
const statusSource=join(root,'status-source'),statusTarget=join(root,'status-target');
async function gatewayFile(directory,file){
 if(process.platform==='linux')return docker('exec',name+(directory===state?'-gateway':'-gateway-target'),'node','-e',"process.stdout.write(require('node:fs').readFileSync('/state/'+process.argv[1],'utf8'))",file);
 return readFile(join(directory,file),'utf8');
}
function checkCertificateMounts(container){
 const mounts=JSON.parse(docker('inspect','--format','{{json .Mounts}}',container));
 assert.equal(mounts.find(mount=>mount.Destination==='/checks')?.RW,false);
 assert.equal(mounts.find(mount=>mount.Destination==='/status')?.RW,true);
 const environment=JSON.parse(docker('inspect','--format','{{json .Config.Env}}',container));
 assert.ok(environment.includes('GATEWAY_CHALLENGES=/checks'));
 assert.ok(environment.includes('GATEWAY_STATUS_DIR=/status'));
}
async function launch(venueRoot){
 await rm(join(venueRoot,'ready.json'),{force:true});
 const child=spawn(process.execPath,['--import',require.resolve('tsx'),join(waitron,'apps/server/scripts/cloud-integration-fixture.ts')],{cwd:join(waitron,'apps/server'),env:{...process.env,CLOUD_TEST_ROOT:venueRoot,CLOUD_TEST_ORIGIN:f.origin,CLOUD_TEST_EXTERNAL:'1',CLOUD_TEST_BACKUP_STATE:'1'},stdio:['ignore','pipe','pipe','ipc']});
 let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',v=>output=(output+v).slice(-16000));
 const running={child,done:new Promise(resolve=>child.once('exit',resolve))};children.push(running);
 return waitFor(async()=>{if(child.exitCode!==null)throw Error(output);try{return {...running,...JSON.parse(await readFile(join(venueRoot,'ready.json'),'utf8'))};}catch(error){if(error.code==='ENOENT')return false;throw error;}},30000);
}
async function stop(running){if(running.child.exitCode!==null)return;running.child.kill('SIGTERM');const timeout=setTimeout(()=>running.child.kill('SIGKILL'),5000);try{assert.equal(await running.done,0);}finally{clearTimeout(timeout);}}
async function captureClient(dir,command,input){
 const child=spawn(process.execPath,['--import',require.resolve('tsx'),join(waitron,'apps/server/scripts/cloud-capture-client-fixture.ts')],{cwd:join(waitron,'apps/server'),env:{...process.env,CLOUD_TEST_ROOT:dir},stdio:['pipe','pipe','pipe']});
 let output='',error='';child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>error=(error+value).slice(-16000));child.stdin.end(JSON.stringify({command,...input}));let timedOut=false;const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');child.stdout.destroy();child.stderr.destroy();},45000);
 try{const code=await new Promise(resolve=>child.once('close',resolve));if(timedOut)throw Error('Waitron capture client timed out');assert.equal(code,0,'Waitron capture client failed: '+error);return JSON.parse(output.trim().split('\n').at(-1));}finally{clearTimeout(timer);}
}
async function backupWorker({root:dir,scratch},input){
 scratch=await realpath(scratch);
 const child=spawn(process.execPath,['--permission','--allow-fs-read=*','--allow-fs-write='+scratch,'--allow-worker','--allow-child-process','--allow-addons','--import',require.resolve('tsx'),join(waitron,'apps/server/scripts/cloud-backup-fixture.ts')],{cwd:join(waitron,'apps/server'),env:{...process.env,TMPDIR:scratch,TMP:scratch,TEMP:scratch,TSX_DISABLE_CACHE:'1',CLOUD_TEST_ROOT:dir},stdio:['pipe','pipe','pipe']});
 let output='',error='';child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>error=(error+value).slice(-16000));child.stdin.end(JSON.stringify({command:'capture',...input}));let timedOut=false;const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');child.stdout.destroy();child.stderr.destroy();},30000);
 try{const code=await new Promise(resolve=>child.once('close',resolve));if(timedOut)throw Error('Waitron backup worker timed out');assert.equal(code,0,'Waitron backup worker failed: '+error);return JSON.parse(output.trim().split('\n').at(-1));}finally{clearTimeout(timer);}
}
function ipc(server,value){return new Promise((resolve,reject)=>{const reply=value=>{clearTimeout(timer);if(value.error)reject(Error(value.error));else resolve(value);};const timer=setTimeout(()=>{server.child.off('message',reply);reject(Error('IPC timeout'));},10000);server.child.once('message',reply);server.child.send(value);});}
async function secret(path,value){await writeFile(path,value,{mode:0o600});}
async function publish(manifest){await secret(join(input,'manifest.new'),JSON.stringify(signManifest(manifest,issuer.privateKey)));await rename(join(input,'manifest.new'),join(input,'manifest.json'));}
async function publishTarget(manifest){await secret(join(targetInput,'manifest.new'),JSON.stringify(signManifest(manifest,issuer.privateKey)));await rename(join(targetInput,'manifest.new'),join(targetInput,'manifest.json'));}
function startGateway(){
 const args=['run','-d','--name',name+'-gateway','--network',name,'--cap-add','NET_ADMIN','--sysctl','net.ipv4.ip_forward=1','-p',`127.0.0.1:${gatewayPort??''}:443`,'-v',input+':/input:ro','-v',state+':/state','-v',checksSource+':/checks:ro','-v',statusSource+':/status','-e','GATEWAY_CHALLENGES=/checks','-e','GATEWAY_STATUS_DIR=/status','-e','GATEWAY_CELL_ID='+cellId,'-e','GATEWAY_SUBNET=17','-e','GATEWAY_UPSTREAM_CA=/input/venue-ca.pem'];
 if(gatewayIp)args.push('--ip',gatewayIp);
 docker(...args,gatewayImage);owned.add(name+'-gateway');checkCertificateMounts(name+'-gateway');
 gatewayPort=Number(docker('port',name+'-gateway','443/tcp').split(':').at(-1));gatewayIp=docker('inspect','--format','{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}',name+'-gateway');
}
function startTargetGateway(){
 const args=['run','-d','--name',name+'-gateway-target','--network',name,'--cap-add','NET_ADMIN','--sysctl','net.ipv4.ip_forward=1','-p',`127.0.0.1:${targetGatewayPort??''}:443`,'-v',targetInput+':/input:ro','-v',targetState+':/state','-v',checksTarget+':/checks:ro','-v',statusTarget+':/status','-e','GATEWAY_CHALLENGES=/checks','-e','GATEWAY_STATUS_DIR=/status','-e','GATEWAY_CELL_ID='+targetCellId,'-e','GATEWAY_SUBNET=18','-e','GATEWAY_UPSTREAM_CA=/input/venue-ca.pem'];
 if(targetGatewayIp)args.push('--ip',targetGatewayIp);
 docker(...args,gatewayImage);owned.add(name+'-gateway-target');checkCertificateMounts(name+'-gateway-target');
 targetGatewayPort=Number(docker('port',name+'-gateway-target','443/tcp').split(':').at(-1));targetGatewayIp=docker('inspect','--format','{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}',name+'-gateway-target');
}
function startPeer(venue,index){
 const peer=name+`-peer-${index}`;docker('run','-d','--name',peer,'--network',name,'--cap-add','NET_ADMIN',...(process.platform==='linux'?['--add-host','host.docker.internal:host-gateway']:[]),'-v',venue.peerInput+':/input:ro',gatewayImage,'node','/app/src/peer-cli.ts');owned.add(peer);venue.peer=peer;
}
function remoteAt(port,host,path='/public/availability',options={}){
 return new Promise((resolve,reject)=>{
  const body=options.body===undefined?undefined:JSON.stringify(options.body);
  const req=request({host:'127.0.0.1',port,servername:host,ca:acme.certificateRoot,agent:options.agent??false,path,method:options.method??(body?'POST':'GET'),headers:{Host:host,...(body?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}:{}),...options.headers}},res=>{let text='';res.on('data',v=>text+=v);res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text,certificate:res.socket?.getPeerCertificate?.().fingerprint256}));});
  req.setTimeout(options.timeout??4000,()=>req.destroy(Error('request timeout')));req.on('error',reject);req.end(body);
 });
}
const remote=(host,path,options)=>remoteAt(gatewayPort,host,path,options);
const remoteTarget=(host,path,options)=>remoteAt(targetGatewayPort,host,path,options);
async function solve(host,transport=remote){
 const reply=await transport(host,'/_cloud/challenge');assert.equal(reply.status,200,reply.text);const challenge=JSON.parse(reply.text);
 const worker=await transport(host,'/_cloud/worker.js');assert.equal(worker.status,200);
 const page=await f.browser.newPage();await page.route(f.origin+'/worker-proof',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Worker proof</title>'}));await page.goto(f.origin+'/worker-proof');
 const proof=await page.evaluate(({source,challenge})=>new Promise((resolve,reject)=>{const url=URL.createObjectURL(new Blob([source],{type:'application/javascript'})),worker=new Worker(url);const timer=setTimeout(()=>{worker.terminate();URL.revokeObjectURL(url);reject(Error('worker timeout'));},30000);worker.onerror=error=>{clearTimeout(timer);worker.terminate();URL.revokeObjectURL(url);reject(Error(error.message));};worker.onmessage=({data})=>{clearTimeout(timer);worker.terminate();URL.revokeObjectURL(url);resolve(data);};worker.postMessage(challenge);}),{source:worker.text,challenge});await page.close();
 const answer=await transport(host,'/_cloud/solve',{body:proof});assert.equal(answer.status,204);return answer.headers['set-cookie'][0].split(';')[0];
}
async function captureVenue(venue){
 await stop(venue.server);
 try{
  const id=randomUUID(),grant=await captureClient(venue.root,'reserve',{id}),captured=await backupWorker(venue,{recoveryKey:grant.recoveryKey}),bytes=await readFile(join(venue.root,'captured.backup.enc'));
  await captureClient(venue.root,'upload',{grant,ca:s3.ca});
  const point=await captureClient(venue.root,'publish',{id,metadata:{...backupReceipt(bytes),capturedAt:captured.manifest.createdAt,retention:'daily',sourceNodeId:captured.sourceNodeId,modules:captured.manifest.modules}});
  assert.equal(point.installationId,venue.placement.installationId);assert.equal(point.venueId,venue.placement.venueId);
  return {venueId:point.venueId,installationId:point.installationId,pointId:point.id,capturedAt:point.capturedAt};
 }finally{
  venue.server=await launch(venue.root);
  await waitFor(async()=>{try{return (await remote(venue.placement.staffHostname)).status===200;}catch{return false;}},30000);
 }
}
async function captureBoth(venues){const points=[];for(const venue of venues)points.push(await captureVenue(venue));return points;}

import {createPublicGate,gatewayPublicGateOptions} from '../packages/remote-access/src/public-gate.ts';
import {guestMenuAuthority,startGuestMenuAuthority} from '../packages/remote-access/src/guest-menu.ts';
async function rehearseGoLive(){
 const db=await database(),stopWorker=new AbortController(),upstreams=[];
 let workerRun,activation,authority,observing;
 try{
  acme=await startAcme();
  const accountKeyFile=join(root,'account.key');await secret(accountKeyFile,await acmeCrypto.createPrivateKey());
  async function issue(hostname,csr,dnsName){
   const csrFile=join(root,randomUUID()+'.csr'),output=join(root,randomUUID()+'.crt');await secret(csrFile,csr);
   return acme.issue({hostname,csrFile,accountKeyFile,output,dnsName});
  }
  const cells={cellId},store=new RemoteAccessStore(db.pool,'existing',undefined,true);
  const hostname='gateway.example.test';
  await store.createCell({id:cellId,country:'ES',provider:'aws',environment:'production',suffix:'production.example.test',subnet:17,
   publicKey:gatewayKey.publicKey,endpoint:hostname+':51820'});
  await secret(join(input,'issuer.pem'),issuer.publicKey.export({type:'spki',format:'pem'}));
  await secret(join(input,'wireguard.key'),gatewayKey.privateKey);
  await secret(join(input,'bot.key'),randomBytes(32));await secret(join(input,'venue-ca.pem'),acme.certificateRoot);
  const signup=new SignupStore(db.pool,db.outbox),email='go-live-proof@example.test',password='Disposable go-live fixture password';
  await signup.request(email);const mail=await signupVerification(db,email);
  const owner=await signup.complete(mail.token,{password,organisationName:'Go-live proof',legalBusinessName:'Go-live proof SL',countryCode:'ES'});
  const session=await transaction(db.pool,client=>login(client,{email,password}));await prepareConnectionProof(db.pool,owner.accountId,session.token);
  const {tsImport}=require('tsx/esm/api');
  const {createCloudConnection}=await tsImport(join(waitron,'apps/server/src/cloud-client.ts'),import.meta.url);
  const {getRequestListener}=createRequire(new URL('../packages/account-http/package.json',import.meta.url))('@hono/node-server');
  let drop=false,lost,listener;
  const localKey=join(root,'local.key'),localCert=join(root,'local.crt');
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','1',
   '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',localKey,'-out',localCert]);
  const certPem=await readFile(localCert,'utf8');
  setDefaultCACertificates([...getCACertificates(),certPem]);
  const account=createServer({key:await readFile(localKey),cert:certPem},(req,res)=>listener(req,res));
  upstreams.push(account);
  await new Promise((resolve,reject)=>{account.once('error',reject);account.listen(0,'127.0.0.1',resolve);});
  const origin='https://127.0.0.1:'+account.address().port;
  const leaseIssuer=createLeaseIssuer(issuer.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const keys=id=>({activeKeyId:id,keys:{[id]:randomBytes(32).toString('hex')}});
  const relay={mode:'local-proof',payloadKeys:keys('payload'),replayKeys:keys('replay'),
   bounds:{version:'local-v1',epoch:'2026-01-01T00:00:00.000Z',windowSeconds:3600,recipientLimit:100,grantLimit:100,
    queuedPayloadBytes:1000000,maxCounterRows:1000,recipientKeys:keys('bounds')}};
  const mailWorker=new RelayWorker(db.pool,{mode:relay.mode,payloadKeys:relay.payloadKeys,
   suppressionKeys:keys('suppression'),smtpPort:Number(process.env.MAILPIT_TEST_SMTP_PORT)});
  const accountApp=captures=>createAccountApp({relay,captures,pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
   leaseIssuer,preparationGoLive:true,tunnelProvision:{mode:'customer',cells}});
  let app=accountApp(),offline=false;
  listener=getRequestListener(async(request,env)=>{
   if(offline||await access(join(root,'switching')).then(()=>true,()=>false))return new Response(null,{status:503});
   const response=await app.fetch(request,env);
   if(!response.ok)console.error(new URL(request.url).pathname,response.status,(await response.clone().json()).error);
   if(response.ok&&request.url.endsWith('/v1/installations/email/submit'))await mailWorker.runOnce();
   if(drop&&response.ok&&request.url.endsWith('/api/pairing/complete')){
    lost=(await response.clone().json()).registration.installationId;
    drop=false;env.incoming.socket.destroy();
   }
   return response;
  });
  const sourceKey=wgKey(),tunnelDir=join(root,'tunnel');
  let nodeId=randomUUID(),confirmedBy=randomUUID();
  await mkdir(tunnelDir);await secret(join(tunnelDir,'public-key'),sourceKey.publicKey);
  let held=null;
  const common={origin,managementOrigin:'https://waitron.local',tunnelDir,readVenueName:async()=>'Go-live proof',readVenueId:async()=>held,recordVenueId:async id=>{held=id;}};
  async function pairPractice(settings,peer){
   const client=createCloudConnection({...settings,environment:'test'});
   const pairing=await client.start();
   await new PairingStore(db.pool).approve(pairing.requestId,pairing.code,owner.organisationId,owner.legalBusinessId,session.token,session.csrfToken);
   await client.check();
   const {registration}=await client.complete({requestId:pairing.requestId,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId},async()=>{});
   await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[registration.venueId]);
   return {client,registration,placement:await store.provision(registration.installationId,cellId,peer.publicKey)};
  }
  const {client:practice,registration:source,placement:placed}=await pairPractice({...common,stateDir:root},sourceKey);
  const neighbourDir=join(root,'neighbour'),neighbourKey=wgKey();
  await mkdir(neighbourDir);await secret(join(neighbourDir,'public-key'),neighbourKey.publicKey);
  let neighbourId=null;
  const {placement:neighbour}=await pairPractice({...common,stateDir:neighbourDir,tunnelDir:neighbourDir,
   readVenueName:async()=>'Neighbour',readVenueId:async()=>neighbourId,recordVenueId:async id=>{neighbourId=id;}},neighbourKey);
  assert.notEqual(neighbour.venueId,source.venueId);
  assert.notEqual(neighbour.publicHostname,placed.publicHostname);
  const printAddress=placed.publicHostname;
  const artifacts=new FileReconcilerArtifacts({keyDirectory:join(root,'public-keys'),routes:[{cellId,output:join(input,'manifest.json'),publicCertificates:join(input,'public-certs')}]});
  const worker=new RemoteConfigurationReconciler(db.pool,{artifacts,signingKeyForCell:async()=>issuer.privateKey,
   pointName:(host,target)=>acme.point(host,target),issueCertificate:target=>issue(target.hostname,target.csr,target.dnsName)});
  workerRun=runWorkerLoop({signal:stopWorker.signal,concurrency:1,scheduleIntervalMs:250,pollIntervalMs:100,
   schedule:()=>worker.schedule(),runOnce:signal=>worker.runOnce(signal),onError:error=>console.error('Go-live worker:',error)});
  docker('network','create','--subnet',`10.179.${randomBytes(1)[0]}.0/24`,name);network=true;
  await waitFor(async()=>{await access(join(input,'manifest.json'));return true;});
  startGateway();
  const upstreamHost=process.platform==='linux'?docker('network','inspect','--format','{{(index .IPAM.Config 0).Gateway}}','bridge'):'127.0.0.1';

  let serving='preparation';
  async function serve(placement,peer,index,readBox){
   const [key,csr]=await acmeCrypto.createCsr({altNames:[placement.staffHostname]}),cert=await issue(placement.staffHostname,csr);
   const server=createServer({key,cert},(_req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({box:readBox()}));});
   upstreams.push(server);
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,upstreamHost,resolve);});
   const peerInput=join(root,'go-live-peer-'+index);await mkdir(peerInput);
   await secret(join(peerInput,'peer.json'),JSON.stringify({address:placement.address,privateKey:peer.privateKey,
    gatewayPublicKey:gatewayKey.publicKey,gatewayEndpoint:gatewayIp+':51820',upstreamHost:'host.docker.internal',upstreamPort:server.address().port}));
   startPeer({peerInput},index);
  }
  await serve(placed,sourceKey,0,()=>serving);
  await serve(neighbour,neighbourKey,1,()=>'neighbour');
  async function throughDns(host,path,options){
   assert.deepEqual(await acme.resolveCname(host),[hostname]);
   return remote(host,path,options);
  }
  const guestCookie=await waitFor(()=>accessCookie(throughDns,printAddress));
  const neighbourCookie=await waitFor(()=>accessCookie(throughDns,neighbour.publicHostname));
  const poll=async(host=printAddress,cookie=guestCookie)=>{
   const reply=await throughDns(host,'/public/availability',{headers:{cookie},timeout:1500});
   assert.equal(reply.status,200,reply.text);return JSON.parse(reply.text).box;
  };
  const checkNeighbour=async()=>assert.equal(await poll(neighbour.publicHostname,neighbourCookie),'neighbour');
  await waitFor(async()=>await poll()==='preparation');
  await checkNeighbour();
  s3=await startBackupStorage();
  const captures={vault:backupVault,objects:backupObjects,grant:(location,scope)=>s3.authority.grant(location,scope,s3.ca),customerSnapshotsOnly:true};
  catalogue=new BackupCatalogue(db.pool,backupVault,backupObjects,'existing',undefined,true);
  const location=await s3.bucket('go-live-box');
  await catalogue.provision(source.installationId,location);
  const backupPlace=async()=> (await db.pool.query('SELECT installation_id,active_key_version,bucket FROM backup_locations WHERE venue_id=$1',[source.venueId])).rows;
  await practice.refresh();
  async function checkMail(client,installationId,phase){
   const grant=await client.emailRelay(AbortSignal.timeout(10000));
   assert.equal(grant?.enabled,true,phase+' email unavailable');
   assert.equal(grant.id,installationId);
   const id=randomUUID();
   const sent=await client.sendEmail(grant,id,{class:'password_reset',recipient:email,displayName:'Test Owner',
    locale:'en-GB',timeZone:'Europe/Madrid',expiresAt:new Date(Date.now()+1800000).toISOString(),code:'482915'},AbortSignal.timeout(15000));
   assert.equal(sent.status,'sent');
   const inbox=await fetch(process.env.MAILPIT_TEST_URL+'/api/v1/messages',{signal:AbortSignal.timeout(5000)});
   assert.equal(inbox.status,200);
   const matching=(await inbox.json()).messages.filter(message=>message.MessageID===id+'@relay.example.test');
   assert.equal(matching.length,1);
   assert.equal(matching[0].To[0].Address,email);
   checks.push(phase+' email delivered to Mailpit');
  }
  await checkMail(practice,source.installationId,'Practice');
  const start=()=>practice.startGoLive({registration:source,nodeId,confirmedBy,business:{country:'ES',taxId:'B12345674',legalName:'Go-live proof SL'}},AbortSignal.timeout(10000));
  const current=async()=> (await db.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND revoked_at IS NULL',[source.venueId])).rows;
  offline=true;
  await assert.rejects(start,{code:'cloud.unavailable'});
  offline=false;
  await assert.rejects(start,{code:'cloud.binding_conflict',reason:'backup_settings_missing'});
  assert.deepEqual(await current(),[{id:source.installationId}]);
  assert.deepEqual(await backupPlace(),[{installation_id:source.installationId,active_key_version:1,bucket:location.bucket}]);
  assert.equal(await poll(),'preparation');
  checks.push('Cloud outage and missing backup settings kept the practice installation and backup location');
  app=accountApp(captures);
  const certificate=async host=>{
   const [key,csr]=await acmeCrypto.createCsr({altNames:[host]});
   return {key,cert:await issue(host,csr)};
  };
  const upstream=await certificate(placed.staffHostname);
  await secret(join(root,'menu.key'),upstream.key);
  await secret(join(root,'menu.crt'),upstream.cert);
  authority=await startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,cells);
  Object.assign(guestMenuAuthority,{host:'127.0.0.1',port:authority.port});
  const options=gatewayPublicGateOptions({NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'1',GATEWAY_CELL_ID:cellId},false);
  let routes=[];
  const gate=createPublicGate({...options,key:randomBytes(32),ca:acme.certificateRoot,routes:()=>routes});
  const front=createServer(await certificate(printAddress),(req,res)=>{
   req.headers['x-waitron-client-ip']=req.socket.remoteAddress;
   req.headers['x-waitron-sni']=req.socket.servername;
   gate.handle(req,res);
  });
  upstreams.push(front);
  await new Promise((resolve,reject)=>{front.once('error',reject);front.listen(0,'127.0.0.1',resolve);});
  const guest=(path,settings)=>remoteAt(front.address().port,printAddress,path,settings);
  const lunch='/es/carta/lunch';
  const dish=reply=>reply.status===200&&reply.text.includes('Terrace soup');
  async function checkTable(code){
   const page=await guest('/_order/t/'+code);
   assert.equal(page.status,200,'printed table page');
   const visit=await guest('/_order/api/visits',{body:{tableCode:code},headers:{Origin:'https://'+printAddress}});
   assert.equal(visit.status,200,'table visit');
   assert.equal(JSON.parse(visit.text).table.table.name,'Paired terrace');
  }
  const stateDir=join(root,'live');
  const serverRoot=join(waitron,'apps/server');
  const scratch=await mkdtemp(join(serverRoot,'src/paired-'));
  const testFile=join(scratch,'switch.test.ts');
  try{
   await secret(testFile,`
import {cp,readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {expect,it,vi} from 'vitest';
import {sales,openVenueDatabase,withTransaction,diningTables,floorZones,persons} from '@waitron/db';
import {loadKeyRing} from '@waitron/credentials';
import {preparationGoLive} from '../cloud-boot-connection.js';
import {createTurns} from '../backup-turns.js';
import {createMenu,createProduct,addProductToMenu,publishMenu,previewMenu,saveCustomerMenuOnlineSettings} from '@waitron/menu';
import {openVisit,tableCodes} from '../guest-visit.js';
import {guestBuild} from '../testing/guest-build.js';
import {createCustomerMenuApp} from '../customer-menu-public.js';
import {createPublicMenuView} from '../customer-menu-public-view.js';
import {replaceMenuWeek,saveMenuPeriod} from '@waitron/venue-service';
const noon=new Date('2026-12-23T12:00:00Z');
async function printLinks(db){
 const ring=loadKeyRing(await box.boxEnv());
 return withTransaction(db,async tx=>{
  const [person]=await tx.select().from(persons),[zone]=await tx.select().from(floorZones);
  const [table]=await tx.insert(diningTables).values({label:'Paired terrace',zoneId:zone.id}).returning();
  const menu=await createMenu(tx,{name:'Lunch',names:{es:'Lunch'}});
  const dish=await createProduct(tx,{name:'Terrace soup',categoryId:null,unitId:null,unitPrice:'5.00'});
  await addProductToMenu(tx,{menuId:menu.id,productId:dish.id});
  await publishMenu(tx,menu.id,(await previewMenu(tx,menu.id)).hash,person.id);
  await saveCustomerMenuOnlineSettings(tx,menu.id,{enabled:true,address:'lunch',photos:'none',styleId:null});
  const period=await saveMenuPeriod(tx,zone.departmentId,{name:'Paired lunch',menuId:menu.id,staffMenuIds:[]});
  await replaceMenuWeek(tx,zone.departmentId,Array.from({length:7},(_,weekday)=>({
   weekday,slots:[{periodId:period.id,startsAt:'11:00',endsAt:'15:00'}]
  })),noon,1);
  return {tableId:table.id,zoneId:zone.id,code:(await tableCodes(tx,ring,false)).get(table.id)!};
 });
}
import {createServer as httpsServer} from 'node:https';
import {getRequestListener} from '@hono/node-server';
import {onTestFinished} from 'vitest';
let serveMenu;
async function checkLinks(db,{tableId,code,zoneId}){
 const ring=loadKeyRing(await box.boxEnv());
 expect(await withTransaction(db,tx=>openVisit(tx,ring,code,Date.now()))).toMatchObject({tableId});
 const view=createPublicMenuView(db,'es',{zoneId,now:()=>noon,tables:{ring,annotators:[]},visitor:{code,label:'Paired terrace'}});
 try{
  const app=createCustomerMenuApp(await guestBuild(),view,async()=>true,()=>{},undefined,async()=>'https://'+process.env.PAIR_HOST);
  const page=await app.request('https://'+process.env.PAIR_HOST+'/es/carta/lunch');
  expect(page.status).toBe(200);
  expect(await page.text()).toContain('Terrace soup');
  serveMenu=getRequestListener(app.fetch);
  return ()=>{serveMenu=undefined;view.close();};
 }catch(error){view.close();throw error;}
}
import {encodeMasterKeyCode} from '@waitron/shared';
import {validateArtifact,writeValidated,readArtifactNode,openStagedCopy} from '../restore.js';
import {dirname} from 'node:path';
import {createFirstSetupCoordinator} from '@waitron/provisioning';
import {readRecoveryCopyPreview} from '../recovery-backup-preview.js';
import {createSelectedRecoveryPreparation} from '../recovery-preparation.js';
import {createHourTestClock,recoverySelectPastWaits} from '../testing/hour-test-clock.js';
const codes=vi.hoisted(()=>new Map());
vi.mock('@waitron/credentials',async original=>{
 const api=await original();
 return {...api,makeMasterKey:()=>{
  const bytes=api.makeMasterKey();
  codes.set(api.masterKeyId(api.sealingPublicKey(bytes)).toString('hex'),Buffer.from(bytes));
  return bytes;
 }};
});
const saleIds=db=>db.select({id:sales.id}).from(sales);
async function restoreCopy(copy){
 const {environment,masterKey,modules,artifact,recoveryKey}=copy;
 const stateDir=await mkdtemp(join(box.root,'restore-')),venueDir=join(stateDir,'venue');
 const deps={stateDir,environment,modules:ALL_MODULES,migrationsRoot:null,stagingDir:join(stateDir,BACKUP_STAGING_DIR)};
 const checked=await validateArtifact({...deps,masterKey,recoveryKey,artifact});
 try{
  expect(checked.manifest.modules).toEqual(modules);
  await mkdir(venueDir);
  const {sourceId}=checked,node=await readArtifactNode(checked);
  const preview=await readRecoveryCopyPreview(checked,sourceId,{...deps,venueDir});
  const staged=await openStagedCopy(dirname(checked.databasePath));
  // Restore the next day, past the minutes reserved by the Go live fixture.
  const testClock=createHourTestClock(Date.now()+86400000);
  const service=createSelectedRecoveryPreparation({...deps,venueDir,node,testClock,
   coordinator:createFirstSetupCoordinator(),secret:masterKey,selected:{...preview,activationSourceId:sourceId},
   binding:{module:preview.fiscalSelection.module,action:'restore',eventId:crypto.randomUUID(),sourceId,targetNodeId:node.nodeId},
   database:()=>staged.venue,nodeDatabase:()=>staged.node,timeServiceSynchronised:async()=>false,
   readIsolation:async()=>({oldMachineAbsent:false,oldMachineOffline:true,noParallelRecovery:true})});
  const selection=await recoverySelectPastWaits(testClock,service,{onBox:false}).finally(()=>staged.close());
  await writeValidated({...checked,secretEntries:checked.secretEntries.filter(e=>e.name!=='secrets/backup.env')},
   {...deps,venueDir,modules:service.modules,withModuleOperations:service.runner(selection.input),log:()=>{}});
  const restored=await openVenueDatabase(venueDir);
  try{expect(await saleIds(restored.venue)).toEqual(copy.ids);}finally{await restored.close();}
 }catch(error){console.error(environment,error.code??error.name,error.params?.module??"",error.params?.code??"",error.params?.reason??"");throw error;}
 finally{await checked.discard();}
}
import * as box from '../testing/go-live-box.js';
import {sell} from '../testing/go-live.js';
import {startServer} from '../boot.js';
import {synchronisedBoxHost} from '../testing/synchronised-box-host.js';
import {createCloudConnection} from '../cloud-client.js';
import {Socket} from 'node:net';
import {runOnce} from '../backup-sweep.js';
import {backupKeyFrameInput} from '../backup-key-record.js';
import {loadBackupKey} from '../backup-config.js';
import {createCloudArchiveTarget} from '../cloud-archive-target.js';
import {uploadCloudCaptureFile} from '../cloud-backup-upload.js';
import {ALL_MODULES} from '../modules.js';
import {BACKUP_STAGING_DIR} from '../start-space.js';
async function snapshot(connection,nodeId,environment){
 const {stateDir}=box,store=await box.openBox();
 try{
  const key=loadBackupKey(await box.boxEnv())!;
  const target=createCloudArchiveTarget({stateDir,sourceNodeId:nodeId,connection,isPrimary:()=>true,
   upload:(grant,file,metadata,signal)=>uploadCloudCaptureFile(grant,file,metadata,{ca:process.env.PAIR_CA,signal})});
  let result;
  await runOnce({nodeId,backends:[],cloud:{target,readClock:async()=>({timeZone:'UTC',dayCutover:'04:00',cutoverChanges:[]})},
   db:store.venue,node:store.node,modules:ALL_MODULES,environment,resolvers:{},stateDir,
   backupKey:backupKeyFrameInput(key),stagingDir:join(stateDir,BACKUP_STAGING_DIR),
   retain:1,retainDays:1,destinationTimeoutMs:30000,signal:AbortSignal.timeout(30000),
   log:()=>{},onDestinationResult:value=>{result=value;},archive:file=>store.venue.archiveTo(file)});
  expect(result).toMatchObject({stored:true,uploadErrorCode:null});
  const ids=await saleIds(store.venue);
  expect(ids).toHaveLength(1);
  return {environment,ids,masterKey:encodeMasterKeyCode(codes.get(key.masterKeyId))};
 }finally{await store.close();}
}
vi.mock('@waitron/composition',async original=>
 (await import('../testing/go-live-agency.js')).withAgency(await original()));
const connect=Socket.prototype.connect;
Socket.prototype.connect=function(...args){
 const [to,name]=args.flat();
 const host=String((typeof to==='object'?to.host:name)??'localhost');
 if(!['127.0.0.1','localhost','::1'].includes(host))throw Error('Non-local connection: '+host);
 return Reflect.apply(connect,this,args);
};
vi.mock('@waitron/fiscal-verifactu/src/hour-release.js',()=>({
 readHourRelease:()=>({instantMs:Date.parse('2026-10-15T00:00:00Z')})
}));
it('opens an empty Live restaurant and sells before Cloud completion',async()=>{
 const root=process.env.PAIR_ROOT!,origin=process.env.PAIR_ORIGIN!,tunnelDir=join(root,'tunnel');
 await cp(join(box.root,'practice'),box.stateDir,{recursive:true});
 const practice=await box.openBox();
 let printed;
 try{
  printed=await printLinks(practice.venue);

  await sell(practice.venue,'preproduction');
  expect(await practice.venue.select().from(sales)).toHaveLength(1);
 }finally{await practice.close();}
 await cp(join(root,'cloud'),join(box.stateDir,'cloud'),{recursive:true});
 const client=createCloudConnection({origin,tunnelDir,stateDir:box.stateDir,environment:'test',
  managementOrigin:'https://waitron.local',readVenueName:async()=>'Olivo',
  readVenueId:async()=>process.env.PAIR_VENUE!,recordVenueId:async()=>{}});
 const first=await snapshot(client,box.nodeId,'preproduction');
 const menu=httpsServer({key:await readFile(join(root,'menu.key')),cert:await readFile(join(root,'menu.crt'))},(req,res)=>{
  if(serveMenu)return serveMenu(req,res);
  res.writeHead(503).end();
 });
 onTestFinished(()=>{menu.closeAllConnections();menu.close();});
 await new Promise((resolve,reject)=>{menu.once('error',reject);menu.listen(0,'127.0.0.1',resolve);});
 const serving=await box.openBox();
 try{
  const close=await checkLinks(serving.venue,printed);
  try{
   await writeFile(join(root,'printed'),JSON.stringify({port:menu.address().port,code:printed.code}));
   expect(await vi.waitFor(()=>readFile(join(root,'checked'),'utf8'),{timeout:15000})).toBe('ok');
  }finally{close();}
  await writeFile(join(root,'shutdown'),String(Date.now()));
 }finally{await serving.close();}
 const {live}=await box.goLive([box.slot],undefined,undefined,client);
 const connection=join(box.stateDir,'cloud/connection.json');
 await writeFile(join(root,'switching'),'');
 Object.assign(box.env,{WAITRON_CLOUD_ORIGIN:origin,WAITRON_TUNNEL_CONTROL_DIR:tunnelDir});
 await box.entry({startServer:async(merged,base,stop)=>{
  const server=await startServer(merged,base,{boxHost:synchronisedBoxHost(),...stop});
  try{expect(await box.ask()).toBe(200);}finally{await server.close();}
  return server;
 }});
 const opened=await box.openBox();
 try{
  expect(await opened.venue.select().from(sales)).toHaveLength(0);
 }finally{await opened.close();}
 expect((await box.sale()).fiscalRecords).toBe(1);
 const pending=JSON.parse(await readFile(connection,'utf8'));
 expect(pending.goLive.nodeId).toBe(live!.nodeId);
 await cp(connection,join(root,'live/cloud/connection.json'));
 await writeFile(join(root,'pending'),'');
 await vi.waitFor(async()=>{await readFile(join(root,'completed'));},{timeout:100000,interval:100});
 await cp(join(root,'live/cloud'),join(box.stateDir,'cloud'),{recursive:true});
 const active=createCloudConnection({origin,tunnelDir,stateDir:box.stateDir,environment:'production',nodeId:live!.nodeId,
  managementOrigin:'https://waitron.local',readVenueName:async()=>'Olivo',
  readVenueId:async()=>process.env.PAIR_VENUE!,recordVenueId:async()=>{}});
 const connected=await box.openBox();
 try{
  const ring=loadKeyRing(await box.boxEnv());
  const preparation=preparationGoLive({db:connected.venue,ring,nodeId:live!.nodeId},createTurns(),async()=>{});
  const saved=JSON.parse(await readFile(connection,'utf8'));
  await preparation.finish(saved.view.registration.venueId,pending.goLive.confirmedBy);
  const close=await checkLinks(connected.venue,printed);
  try{
   await writeFile(join(root,'serving'),'');
   expect(await vi.waitFor(()=>readFile(join(root,'visited'),'utf8'),{timeout:20000})).toBe('ok');
  }finally{close();}
 }finally{await connected.close();}
 const second=await snapshot(active,live!.nodeId,'production');
 expect(second.ids).not.toEqual(first.ids);
 await writeFile(join(root,'uploaded'),'');
 for(const copy of [first,second]){
  const file=join(root,copy.environment);
  await vi.waitFor(()=>readFile(file+'.ready'),{timeout:30000});
  const metadata=JSON.parse(await readFile(file+'.json','utf8'));
  await restoreCopy({...copy,...metadata,artifact:await readFile(file)});
 }
},180000);
`);
   const child=spawn('pnpm',['exec','vitest','run','--maxWorkers=2',testFile],{cwd:serverRoot,stdio:'inherit',
    env:{...process.env,NODE_EXTRA_CA_CERTS:localCert,PAIR_HOST:printAddress,PAIR_CA:s3.ca,PAIR_ROOT:root,PAIR_ORIGIN:origin,PAIR_VENUE:source.venueId}});
   await once(child,'spawn');
   const done=new Promise(resolve=>child.once('close',resolve));
   const listed=()=>transaction(db.pool,client=>venuePoints(client,source.venueId));
   try{
    const printed=await waitFor(async()=>child.exitCode!==null||JSON.parse(await readFile(join(root,'printed'),'utf8')),90000);
    assert.equal(child.exitCode,null,'Waitron stopped before printing');
    options.menu.port=printed.port;
    async function readLunch(){
     const manifest=verifyManifest(JSON.parse(await readFile(join(input,'manifest.json'),'utf8')),issuer.publicKey,cellId);
     routes=manifest.routes.filter(route=>route.venueId===source.venueId).map(route=>({...route,address:'127.0.0.1'}));
     return guest(lunch);
    }
    const practiceLunch=await readLunch();
    assert.ok(dish(practiceLunch),'practice lunch HTTP '+practiceLunch.status);
    await checkTable(printed.code);
    const pollIntervalMs=250,menuStatuses={};
    let lastDish=Date.now(),firstDish,misses=0,cachedPractice=0,probeError;
    await secret(join(root,'checked'),'ok');
    observing=(async()=>{
     while(!stopWorker.signal.aborted){
      await delay(pollIntervalMs);
      const reply=await readLunch();
      menuStatuses[reply.status]=(menuStatuses[reply.status]??0)+1;
      if(!dish(reply)){misses++;continue;}
      if(routes[0]?.installationId===source.installationId){
       lastDish=Date.now();
       if(reply.headers.age!==undefined)cachedPractice++;
      }else if(lost&&routes[0]?.installationId===lost){
       assert.equal(reply.headers.age,undefined,'first Live dish came from cache');
       firstDish=Date.now();return;
      }
     }
    })().catch(error=>{probeError=error;});
    await waitFor(async()=>child.exitCode!==null||child.signalCode!==null||access(join(root,'pending')).then(()=>true),120000);
    assert.equal(child.exitCode,null,'Waitron stopped before restart');
    const before=await listed();
    assert.deepEqual(before.map(point=>point.installationId),[source.installationId]);
    const recovery=new BackupRecovery(db.pool,backupVault,origin,undefined,'existing',true);
    const targetPublicKey=generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).toString('base64url');
    const recoverPractice=()=>recovery.start(session.token,session.csrfToken,{
     id:randomUUID(),source:'snapshot',pointId:before[0].id,mode:'failure',targetPublicKey,
     oldServerUnavailable:true,acceptDataLoss:true,
    });
    await assert.rejects(recoverPractice(),{message:'backup.unverified'});
    const live=JSON.parse(await readFile(join(stateDir,'cloud/connection.json'),'utf8'));
    assert.equal(live.view.state,'awaiting_local');
    ({nodeId,confirmedBy}=live.goLive);
    checks.push('Practice sold once, Live opened empty and sold once before Cloud completion');
    await rm(join(root,'switching'));
    held=null;
    const restart=()=>createCloudConnection({...common,stateDir,environment:'production',nodeId,preparation:{nodeId,
     read:async()=>({...source,nodeId,origin,remoteAccess:true}),
     finish:async(id,person)=>{assert.equal(person,confirmedBy);held=id;}}});
    const refresh=()=>restart().refresh(AbortSignal.timeout(10000),undefined,undefined,()=>true);
    const started=performance.now();
    let lastPreparationMs=0,firstProductionMs,failedPolls=0,lastFailure,activationFailure;
    activation=(async()=>{
     offline=true;
     await assert.rejects(refresh,{code:'cloud.unavailable'});
     offline=false;
     assert.deepEqual(await current(),[{id:source.installationId}]);
     drop=true;
     await assert.rejects(refresh,error=>error.code==='cloud.unavailable');
     assert.ok(lost);assert.equal(held,null);
     const {registration}=await refresh();
     assert.deepEqual(await current(),[{id:lost}]);
     assert.deepEqual(await backupPlace(),[{installation_id:lost,active_key_version:2,bucket:location.bucket}]);
     assert.equal(held,source.venueId);
     assert.equal(registration.installationId,lost);
     assert.notEqual(registration.installationId,source.installationId);
     checks.push('Waitron recovered the same Live installation after losing the completion reply');
     assert.equal(registration.venueId,source.venueId);
     const target=await transaction(db.pool,client=>readRemotePlacement(client,registration.installationId));
     assert.deepEqual(target,{...placed,installationId:registration.installationId});
     await waitFor(async()=>{
      const manifest=verifyManifest(JSON.parse(await readFile(join(input,'manifest.json'),'utf8')),issuer.publicKey,cellId);
      const applied=JSON.parse(await gatewayFile(state,'status.json'));
      return manifest.routes.some(route=>route.installationId===registration.installationId)&&applied.sequence===manifest.sequence&&applied.routes===2;
     });
     serving='production';
    })().catch(error=>{activationFailure=error;});
    while(performance.now()-started<90000&&firstProductionMs===undefined){
     if(activationFailure)throw activationFailure;
     await checkNeighbour();
     try{
      const box=await poll(),elapsed=Math.round(performance.now()-started);
      if(box==='preparation')lastPreparationMs=elapsed;
      else if(box==='production')firstProductionMs=elapsed;
      else throw Error(`Unexpected box ${box}`);
     }catch(error){failedPolls++;lastFailure=error;}
     if(firstProductionMs===undefined)await delay(pollIntervalMs);
    }
    assert.ok(firstProductionMs!==undefined,`New box did not answer at the printed address: ${lastFailure}`);
    assert.equal(await poll(),'production');
    await checkNeighbour();
    assert.deepEqual(await transaction(db.pool,client=>readRemotePlacement(client,neighbour.installationId)),neighbour);
    checks.push('Neighbour kept its placement and answered each guest probe with its own response');
    await checkMail(restart(),lost,'Live');
    await secret(join(root,'completed'),'');
    await waitFor(async()=>child.exitCode!==null||access(join(root,'serving')).then(()=>true),15000);
    if(probeError)throw probeError;
    await waitFor(()=>firstDish||probeError,10000);
    if(probeError)throw probeError;
    const shutdown=Number(await readFile(join(root,'shutdown'),'utf8'));
    console.log('Menu probes',{shutdown,lastDish,firstDish,cachedPractice,misses,menuStatuses});
    assert.ok(firstDish>=shutdown&&firstDish>=lastDish);
    await checkTable(printed.code);
    await secret(join(root,'visited'),'ok');
    checks.push('Same HTTPS lunch dish and printed table visit through the local public gate before and after shutdown');
    await waitFor(async()=>child.exitCode!==null||child.signalCode!==null||access(join(root,'uploaded')).then(()=>true),60000);
    assert.equal(child.exitCode,null,'Waitron uploads');
    assert.deepEqual((await listed()).map(point=>point.installationId),[lost]);
    checks.push('The venue catalogue listed only practice before completion and only Live afterwards');
    const snapshots=await db.pool.query("SELECT installation_id,key_version,practice FROM backup_points WHERE venue_id=$1 AND kind='snapshot' ORDER BY key_version",[source.venueId]);
    assert.deepEqual(snapshots.rows,[
     {installation_id:source.installationId,key_version:1,practice:true},
     {installation_id:lost,key_version:2,practice:false},
    ]);
    await assert.rejects(recoverPractice(),{message:'backup.unavailable'});
    checks.push('Recovery refused the saved practice snapshot ID as unavailable after Go live');
    checks.push('Cloud kept distinct practice and Live snapshots under successive keys');
    for(const [environment,copy] of [['preproduction',before[0]],['production',(await listed())[0]]]){
     const file=join(root,environment);
     const bytes=await backupObjects(location).read(copy.objectKey);
     assert.deepEqual(backupReceipt(bytes),{size:copy.size,digest:copy.digest});
     const {recoveryKey}=await transaction(db.pool,c=>pointKeys(c,backupVault,source.venueId,copy.keyVersion));
     await secret(file,bytes);
     await secret(file+'.json',JSON.stringify({recoveryKey,modules:copy.modules}));
     await secret(file+'.ready','');
    }
    assert.equal(await done,0,'Waitron restores');
    checks.push('Practice and Live served the same dish in the menu app and accepted the printed code for the same table');
    checks.push('Both downloads matched the catalogue and restored only their own sale into fresh venue folders');
    const receipt={upstream:'synthetic availability, loopback Waitron menu',shutdownToDishMs:firstDish-shutdown,dishGapMs:firstDish-lastDish,cachedPractice,misses,menuStatuses,checks,pollIntervalMs,lastPreparationMs,firstProductionMs,failedPolls,localSwitchWindowMs:firstProductionMs-lastPreparationMs};
    if(process.env.REMOTE_RECEIPT)await secret(process.env.REMOTE_RECEIPT,JSON.stringify(receipt,null,2));
    console.log(JSON.stringify(receipt,null,2));
   }finally{
    if(child.exitCode===null&&child.signalCode===null)for(const step of ['checked','completed','visited'])await secret(join(root,step),'');
    await done;
   }
  }finally{await rm(scratch,{recursive:true});}
 }finally{
  await activation;stopWorker.abort();await observing;await authority?.close();
  try{await workerRun;}finally{
   for(const server of upstreams){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
   await db.close();
  }
 }
}

try{
 for(const directory of [checksSource,checksTarget])await mkdir(directory,{mode:0o700});
 for(const directory of [statusSource,statusTarget]){
  await mkdir(directory,{mode:0o750});await chmod(directory,0o2750);
 }
 await mkdir(input);await mkdir(state);await mkdir(join(input,'public-certs'));await mkdir(targetInput);await mkdir(targetState);await mkdir(join(targetInput,'public-certs'));
 if(goLiveOnly){await rehearseGoLive();}else{
 s3=await startBackupStorage();f=await startPortalFixture({vault:backupVault,objects:backupObjects,grant:(location,scope)=>s3.authority.grant(location,scope,s3.ca),managedStreams:s3.managedStreams});catalogue=new BackupCatalogue(f.db.pool,backupVault,backupObjects);acme=await startAcme({tlsAlpn:true});
 const signup=new SignupStore(f.db.pool,f.db.outbox),email=`remote-${randomUUID()}@example.test`,password='Local remote integration password';
 await signup.request(email);const mail=f.db.outbox.open((await f.db.pool.query('SELECT * FROM email_outbox')).rows[0]);
 const owner=await signup.complete(mail.token,{rememberBrowser:true,password,organisationName:'Remote test',legalBusinessName:'Remote test SL',countryCode:'ES'});
 const session=await transaction(f.db.pool,client=>login(client,{email,password}));
 await prepareConnectionProof(f.db.pool,owner.accountId,session.token);
 const databaseUrl=new URL(process.env.TEST_DATABASE_URL);databaseUrl.searchParams.set('options','-c search_path='+f.db.schema);
 const operator=async(command,value)=>{const file=join(root,'operator-'+randomUUID()+'.json');await secret(file,JSON.stringify(value));return execFileSync(process.execPath,['packages/remote-access/src/operator-cli.ts',command,file],{encoding:'utf8',env:{...process.env,DATABASE_URL:databaseUrl.toString()}}).trim();};
 const placementStore=new RemoteAccessStore(f.db.pool),installations=new InstallationStore(f.db.pool,f.issuer,f.origin);
 await operator('cell',{id:cellId,country:'ES',provider:'aws',environment:'test',suffix:'remote.example.test',zone:'remote.example.test',subnet:17,publicKey:gatewayKey.publicKey,endpoint:'gateway.example.test:51820'});
 await operator('cell',{id:targetCellId,country:'ES',provider:'aws',environment:'test',suffix:'target.remote.example.test',zone:'remote.example.test',subnet:18,publicKey:targetGatewayKey.publicKey,endpoint:'target-gateway.example.test:51820'});
 const accountKeyFile=join(root,'account.key');await secret(accountKeyFile,await acmeCrypto.createPrivateKey());
 const signingKeyFile=join(root,'issuer.key');await secret(signingKeyFile,issuer.privateKey.export({format:'pem',type:'pkcs8'}));
 const keyDirectory=join(root,'public-keys');
 const certificateRoutes=[
  {cellId,output:join(root,'worker-source.json'),signingKeyFile,publicCertificates:join(input,'public-certs'),challenges:checksSource,statusDirectory:statusSource},
  {cellId:targetCellId,output:join(root,'worker-target.json'),signingKeyFile,publicCertificates:join(targetInput,'public-certs'),challenges:checksTarget,statusDirectory:statusTarget},
 ];
 const certificateFiles=new FileReconcilerArtifacts({keyDirectory,routes:certificateRoutes});
 const certificateWorker=new RemoteConfigurationReconciler(f.db.pool,{artifacts:certificateFiles,pointName:(name,target)=>acme.point(name,target),signingKeyForCell:async id=>{assert.ok([cellId,targetCellId].includes(id));return issuer.privateKey;},issueCertificate:async target=>{
  const csrFile=join(root,randomUUID()+'.csr'),output=join(root,randomUUID()+'.crt');await secret(csrFile,target.csr);return acme.issue({hostname:target.hostname,csrFile,accountKeyFile,output,dnsName:target.dnsName});
 }});
 const configFile=join(root,'reconciler.json'),dnsModule=join(root,'pebble-dns.mjs');
 let useCertificateCommand=false;
 async function runCertificates(){
  if(useCertificateCommand){
   for(let runs=0;runs<20;runs++){
    const result=JSON.parse(execFileSync(process.execPath,['--import',dnsModule,'packages/remote-access/src/reconciler-cli.ts',configFile,'--once'],{
     encoding:'utf8',timeout:60000,env:{...process.env,DATABASE_URL:databaseUrl.toString(),NODE_EXTRA_CA_CERTS:join(acme.root,'acme-root.pem')},
    }));
    assert.equal(result.retrying,0,'the certificate command left a job retrying');
    if(!result.due)return;
   }
   assert.fail('certificate command did not settle within the fixture job bound');
  }
  await certificateWorker.schedule();let runs=0;while(await certificateWorker.runOnce()){assert.ok(++runs<=20,'bounded certificate projection');}
 }
 async function staffCertificate(placement,csr){
  const revision=(await f.db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[placement.installationId])).rows[0].configuration_revision,requestId=randomUUID();
  await f.db.pool.query(`INSERT INTO staff_certificate_exchange(installation_id,request_id,request_digest,revision,hostname,csr) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT(installation_id) DO UPDATE SET request_id=EXCLUDED.request_id,request_digest=EXCLUDED.request_digest,revision=EXCLUDED.revision,hostname=EXCLUDED.hostname,csr=EXCLUDED.csr`,[placement.installationId,requestId,createHash('sha256').update(csr).digest('hex'),revision,placement.staffHostname,csr]);
  await runCertificates();const row=(await f.db.pool.query('SELECT certificate,certificate_request_id FROM staff_certificate_exchange WHERE installation_id=$1',[placement.installationId])).rows[0];assert.equal(row.certificate_request_id,requestId);assert.ok(row.certificate);return row.certificate;
 }
 const venues=[];
 for(let n=0;n<2;n++){
  const scratch=await mkdtemp(join(tmpdir(),'cloud-integration-backup-'));roots.push(scratch);
  const venueRoot=join(scratch,'state');await mkdir(venueRoot);let server=await launch(venueRoot);
  const context=await f.browser.newContext({ignoreHTTPSErrors:true});const post=async(path,data={})=>{const result=await context.request.post(server.origin+path,{headers:{origin:server.origin},data});assert.equal(result.status(),200,await result.text());return result.json();};
  await post('/management-api/session',{email:'owner@example.test',password:'Local integration password'});
  const fresh=await context.request.post(server.origin+'/management-api/session/me/fresh-sign-in',{headers:{origin:server.origin},data:{method:'password',password:'Local integration password'}});assert.equal(fresh.status(),204,await fresh.text());
  const pairing=await post('/management-api/cloud/start');
  await new PairingStore(f.db.pool).approve(pairing.requestId,pairing.code,owner.organisationId,owner.legalBusinessId,session.token,session.csrfToken);
  await post('/management-api/cloud/check');
  const paired=await post('/management-api/cloud/complete',{requestId:pairing.requestId,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId});
  const location=await s3.bucket('remote-venue-'+n);await catalogue.provision(paired.registration.installationId,location);
  const key=wgKey(),placement=JSON.parse(await operator('provision',{installationId:paired.registration.installationId,cellId,peerPublicKey:key.publicKey}));
  const csr=(await ipc(server,{csrHostname:placement.staffHostname})).csr;
  const certificate=await staffCertificate(placement,csr);
  await ipc(server,{certificate,hostname:placement.staffHostname});await stop(server);server=await launch(venueRoot);
  const publicMaterial=await readFile(join(input,'public-certs',placement.venueId+'.pem'),'utf8');assert.equal(new X509Certificate(publicMaterial).checkHost(placement.publicHostname),placement.publicHostname);
  venues.push({root:venueRoot,scratch,server,key,placement,certificate,location});await context.close();
 }
 checks.push('two real SQLite Waitron servers paired through authenticated manager APIs');
 await secret(join(input,'issuer.pem'),issuer.publicKey.export({type:'spki',format:'pem'}));await secret(join(input,'wireguard.key'),gatewayKey.privateKey);await secret(join(input,'bot.key'),randomBytes(32));await secret(join(input,'venue-ca.pem'),acme.certificateRoot);
 await secret(join(targetInput,'issuer.pem'),issuer.publicKey.export({type:'spki',format:'pem'}));await secret(join(targetInput,'wireguard.key'),targetGatewayKey.privateKey);await secret(join(targetInput,'bot.key'),randomBytes(32));await secret(join(targetInput,'venue-ca.pem'),acme.certificateRoot);
 await operator('export',{cellId,signingKeyFile,output:join(input,'manifest.json')});
 // Keep the same gateway IP across replacement so existing WireGuard peers can reconnect.
 docker('network','create','--subnet',`10.179.${randomBytes(1)[0]}.0/24`,name);network=true;startGateway();
 for(const [n,venue] of venues.entries()){
  const peerInput=join(root,`peer-${n}`);await mkdir(peerInput);await secret(join(peerInput,'peer.json'),JSON.stringify({address:venue.placement.address,privateKey:venue.key.privateKey,gatewayPublicKey:gatewayKey.publicKey,gatewayEndpoint:gatewayIp+':51820',upstreamHost:'host.docker.internal',upstreamPort:venue.server.port}));venue.peerInput=peerInput;
  await secret(join(peerInput,'ca.pem'),acme.certificateRoot);
  startPeer(venue,n);
 }
 await waitFor(async()=>{for(const venue of venues)if((await remote(venue.placement.staffHostname)).status!==200)return false;return true;});
 for(const venue of venues){const privateKey=await readFile(join(venue.root,'cloud/staff.key'),'utf8');const mounted=docker('exec',name+'-gateway','sh','-c','cat /input/public-certs/*.pem /state/* /input/* /checks/* /status/* 2>/dev/null || true');assert.equal(mounted.includes(privateKey),false);}
 checks.push('real WireGuard traffic and staff TLS passthrough; venue TLS keys absent from gateway');
 const cookies=[];
 for(const venue of venues){
  const host=venue.placement.staffHostname;
  const signed=await remote(host,'/management-api/session',{body:{email:'owner@example.test',password:'Local integration password'},headers:{origin:'https://'+host}});assert.equal(signed.status,200,signed.text);cookies.push(signed.headers['set-cookie'].map(v=>v.split(';')[0]).join('; '));
 }
 assert.equal((await remote(venues[1].placement.staffHostname,'/management-api/cloud/status',{headers:{cookie:cookies[0]}})).status,401);
 await assert.rejects(remote('unknown.remote.example.test'));
 checks.push('venue A manager cookie refused by B; unknown SNI refused');
 const publicHost=venues[0].placement.publicHostname;
 assert.equal((await remote(publicHost)).status,403);assert.equal((await remote(publicHost,'/management-api/session')).status,404);
 assert.equal((await remote(publicHost,'/public/availability',{headers:{host:venues[1].placement.publicHostname,'X-Waitron-Client-IP':'127.0.0.2','X-Waitron-SNI':venues[1].placement.publicHostname}})).status,421);
 await delay(1200);assert.equal(JSON.parse(await gatewayFile(state,'status.json')).forwarded,0);
 const cookie=await solve(publicHost);assert.equal((await remote(publicHost,'/public/availability',{headers:{cookie}})).status,200);
 assert.equal((await remote(venues[1].placement.publicHostname,'/public/availability',{headers:{cookie}})).status,403);
 checks.push('real browser Worker proof of work, rejected public calls have zero upstream requests, blocked manager paths, overwritten proxy headers, cross-host bot cookie refusal');
 if(process.env.PUBLIC_LIMITS_RECEIPT){
  const controlled=await measureControlledGate();
  const restart=async()=>{docker('rm','-f',name+'-gateway');owned.delete(name+'-gateway');startGateway();await waitFor(async()=>{for(const venue of venues)if((await remote(venue.placement.staffHostname)).status!==200)return false;return true;},180000);};
  await restart();
  const agents=venues.map(()=>new Agent({keepAlive:true,maxSockets:8})),hosts=venues.map(v=>v.placement.publicHostname);
  let gateway;
  try{
   const send=(host,path,options={})=>remote(host,path,{...options,agent:agents[hosts.indexOf(host)],timeout:8000});
   gateway=await measureGatewayTraffic({hosts,send,failA:async()=>{docker('rm','-f',venues[0].peer);owned.delete(venues[0].peer);},recoverA:async()=>{startPeer(venues[0],0);await waitFor(async()=>{try{return (await remote(venues[0].placement.staffHostname)).status===200;}catch{return false;}},180000);}});
  }finally{for(const agent of agents)agent.destroy();}
  await restart();
  gateway.connectionBurst=await sample('fresh-connections',Array.from({length:80},(_,i)=>()=>remote(hosts[i%2])));
  assert.ok(gateway.connectionBurst.statuses.transport>0);assert.ok(gateway.connectionBurst.statuses['403']>0);
  await restart();
  const renewed=await Promise.all(hosts.map(host=>accessCookie(remote,host)));
  gateway.afterRestart=await sample('after-restart',hosts.map((host,i)=>()=>remote(host,undefined,{headers:{cookie:renewed[i]}})));
  assert.deepEqual(gateway.afterRestart.statuses,{200:2});
  limitsReceipt={version:1,cloudHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),waitronHead:execFileSync('git',['-C',waitron,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),cloudDirty:execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()!=='',waitronDirty:execFileSync('git',['-C',waitron,'status','--porcelain'],{encoding:'utf8'}).trim()!=='',venues:venues.map(({placement:p})=>({venueId:p.venueId,installationId:p.installationId,publicHostname:p.publicHostname})),controlled,gateway};
  checks.push('bounded public gateway measurements complete; receipt awaits cleanup');
 }else{
 // A compromised peer can broaden its own routes; the gateway still refuses venue-to-venue forwarding.
 docker('exec',venues[0].peer,'wg','set','wg-cloud','peer',gatewayKey.publicKey,'allowed-ips','10.77.17.0/24');docker('exec',venues[0].peer,'ip','route','add',venues[1].placement.address+'/32','dev','wg-cloud');
 const isolation=docker('exec',venues[0].peer,'node','-e',`const s=require('net').connect(443,'${venues[1].placement.address}');s.on('connect',()=>process.exit(1));s.on('error',()=>process.exit(0));setTimeout(()=>{s.destroy();process.exit(0)},1500);`);assert.equal(isolation,'');
 const firewall=docker('exec',name+'-gateway','iptables','-L','FORWARD','-v','-n');assert.match(firewall,/policy DROP [1-9]\d* packets/);
 checks.push('malicious peer route expansion cannot reach another venue; gateway DROP counter increased');
 // Renew at the venue, then verify a fresh connection sees the new certificate without a restart.
 const renewing=venues[1],renewed=await staffCertificate(renewing.placement,(await ipc(renewing.server,{csrHostname:renewing.placement.staffHostname})).csr);assert.notEqual(new X509Certificate(renewed).serialNumber,new X509Certificate(renewing.certificate).serialNumber);
 await ipc(renewing.server,{certificate:renewed,hostname:renewing.placement.staffHostname});
 const fingerprint=()=>new Promise((resolve,reject)=>{const socket=tlsConnect({host:'127.0.0.1',port:gatewayPort,servername:renewing.placement.staffHostname,ca:acme.certificateRoot},()=>{const value=socket.getPeerCertificate().fingerprint256;socket.end();resolve(value);});socket.on('error',reject);socket.setTimeout(3000,()=>socket.destroy(Error('TLS timeout')));});
 await waitFor(async()=>{await delay(1000);return await fingerprint()===new X509Certificate(renewed).fingerprint256;},20000);checks.push('real ACME renewal hot-reloaded by running Waitron');
 const probeTargets=await new RemoteProbeStore(f.db.pool).targets();assert.equal(probeTargets.length,2);
 const fixtureConnections=new Map(probeTargets.flatMap(target=>[target.publicHostname,target.staffHostname].map(hostname=>[hostname,{address:'127.0.0.1',family:4,port:gatewayPort}]))),fixtureConnect=hostname=>{const connection=fixtureConnections.get(hostname);if(!connection)throw Error('fixture_host_unavailable');return connection;};
 const functionalProbes=await Promise.all(probeTargets.map(target=>probeTarget(target,{ca:acme.certificateRoot,connect:fixtureConnect})));
 for(const [index,result] of functionalProbes.entries()){assert.equal(result.version,1);assert.equal(result.installationId,probeTargets[index].installationId);assert.equal(result.venueId,probeTargets[index].venueId);assert.equal(result.revision,probeTargets[index].revision);for(const service of [result.public,result.staff]){assert.equal(service.status,'healthy');if(service.status==='healthy'){assert.match(service.certificate.notAfter,/Z$/);assert.match(service.certificate.fingerprint256,/^[0-9A-F:]+$/);}}}
 const unknown='unknown.remote.example.test',rejectedProbe=await probeTarget({...probeTargets[0],publicHostname:unknown},{ca:acme.certificateRoot,connect:hostname=>({address:'127.0.0.1',family:4,port:gatewayPort})});assert.equal(rejectedProbe.public.status,'failed');
 checks.push('Cloud functional probes solve the real public challenge and verify staff TLS for two isolated placements; unknown SNI is refused');
 const refreshRemote=async index=>{
  const host=venues[index].placement.staffHostname;
  const result=await remote(host,'/management-api/cloud/refresh',{body:{},headers:{cookie:cookies[index],origin:'https://'+host}});
  assert.equal(result.status,200,result.text);
 };
 for(const [index,venue] of venues.entries()){
  await refreshRemote(index);
  const report=await ipc(venue.server,{report:[{service:'remote_access',health:'healthy',failure:null}]});
  assert.equal(report.status.installation.services.find(s=>s.service==='remote_access').health,'healthy');
 }
 const menuStatus=async()=>{
  await refreshRemote(0);
  const result=await remote(venues[0].placement.staffHostname,'/management-api/cloud/customer-menu',{headers:{cookie:cookies[0]}});
  assert.equal(result.status,200,result.text);
  return JSON.parse(result.text);
 };
 const observationStore=new RemoteProbeObservationStore(f.db.pool),monitor=new MonitorWorker(f.db.pool,f.db.outbox),monitoringTargets=await new RemoteProbeStore(f.db.pool).targets();assert.equal(monitoringTargets.length,2);
 const probeAndRecord=async(options={})=>{await delay(2);const results=await Promise.all(monitoringTargets.map(target=>probeTarget(target,{ca:acme.certificateRoot,connect:fixtureConnect,...options})));for(const result of results)assert.equal(await observationStore.record(result),true);return results;};
 const resultFor=(values,venue)=>values.find(value=>value.installationId===venue.placement.installationId);
 const routeEvidence=values=>values.map(result=>({installationId:result.installationId,staffHostname:result.staffHostname,publicHostname:result.publicHostname,publicFingerprint:result.public.certificate.fingerprint256,staffFingerprint:result.staff.certificate.fingerprint256})).sort((a,b)=>a.installationId.localeCompare(b.installationId));
 const runMonitor=async(worker=monitor)=>{await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');let count=0;while(await worker.runOnce()){if(++count>venues.length)throw Error('monitor processed too many venues');}return count;};
 const openIncidents=async()=>{const result=await f.db.pool.query("SELECT venue_id,kind FROM venue_incidents WHERE status='open' ORDER BY venue_id,kind");return result.rows;};
 const accountContext=await f.browser.newContext({locale:'en',viewport:{width:1280,height:900},colorScheme:'light'});await accountContext.addCookies([{name:'cloud_browser',value:owner.browserToken,url:f.origin,httpOnly:true,sameSite:'Lax'}]);const accountLogin=await contextSignIn(f,accountContext,email,password);assert.equal(accountLogin.status(),200,await accountLogin.text());
 const csrf=(await accountContext.cookies()).find(cookie=>cookie.name.endsWith('cloud_csrf'))?.value;assert.ok(csrf);
 const preference=await accountContext.request.post(f.origin+'/api/account/alerts',{headers:{origin:f.origin,'x-csrf-token':csrf},data:{enabled:'on',locale:'en'}});assert.equal(preference.status(),200,await preference.text());
 const overview=async()=>{const response=await accountContext.request.get(f.origin+'/api/account/installations');assert.equal(response.status(),200,await response.text());return (await response.json()).installations;};
 const mailCount=async(subject)=>{const response=await fetch(process.env.MAILPIT_TEST_URL+'/api/v1/messages?limit=200');assert.equal(response.status,200);const list=await response.json();assert.equal(Number(list.total),list.messages.length,'Mailpit receipt query did not include the complete mailbox');return list.messages.filter(message=>message.Subject===subject&&message.To.some(recipient=>recipient.Address===email)).length;};
 const openingSubject='Waitron Cloud: a venue needs attention',recoverySubject='Waitron Cloud: venue check recovered',phases=[],phase=async(name,started)=>{const incidents=await openIncidents();phases.push({name,elapsedMs:Date.now()-started,openIncidents:incidents.length});return incidents;};let duplicateMail=0,deduplicationChecks=0;
 let started=Date.now(),results=await probeAndRecord();assert(results.every(result=>result.public.status==='healthy'&&result.staff.status==='healthy'));assert.equal(await monitor.schedule(),2);assert.equal(await runMonitor(),2);
 const readyMenu={status:'ready',origin:'https://'+publicHost};
 assert.deepEqual(await menuStatus(),readyMenu);
 let incidents=await phase('baseline',started);assert.equal(incidents.some(row=>row.kind.includes('route_failed')||row.kind.includes('probe_stale')),false);await f.drainMail();const baselineOpenings=await mailCount(openingSubject),baselineRecoveries=await mailCount(recoverySubject);

 started=Date.now();docker('rm','-f',venues[0].peer);owned.delete(venues[0].peer);results=await probeAndRecord();const venueAFailure=resultFor(results,venues[0]),venueBHealthy=resultFor(results,venues[1]);assert.equal(venueAFailure.public.status,'failed');assert.equal(venueAFailure.staff.status,'failed');assert.equal(venueBHealthy.public.status,'healthy');assert.equal(venueBHealthy.staff.status,'healthy');await runMonitor();
 incidents=await phase('route_outage',started);const venueARoutes=incidents.filter(row=>row.venue_id===venues[0].placement.venueId&&row.kind.endsWith('_route_failed')),venueBRoutes=incidents.filter(row=>row.venue_id===venues[1].placement.venueId&&row.kind.endsWith('_route_failed')),routeFailureLimitedToVenueA=venueARoutes.length===2&&venueBRoutes.length===0;assert.deepEqual(venueARoutes.map(row=>row.kind).sort(),['public_route_failed','staff_route_failed']);assert.equal(routeFailureLimitedToVenueA,true);
 let accountInstallations=await overview(),venueAView=accountInstallations.find(item=>item.installationId===venues[0].placement.installationId),venueBView=accountInstallations.find(item=>item.installationId===venues[1].placement.installationId);assert.ok(venueAView);assert.ok(venueBView);assert.equal(venueAView.monitoring.remoteChecks.public.status,'failed');assert.equal(venueAView.monitoring.remoteChecks.staff.status,'failed');assert.equal(venueBView.monitoring.remoteChecks.public.status,'healthy');assert.equal(venueBView.monitoring.remoteChecks.staff.status,'healthy');
 const portalPage=await accountContext.newPage();await portalPage.goto(f.origin+'/account/venues/'+ venues[0].placement.venueId+'/details');
 const failedPublicCheck=portalPage.getByText('The public website failed its latest external check. Check the venue internet connection. Open Remote access and check the selected hostname and status.',{exact:true});await failedPublicCheck.waitFor();
 await f.drainMail();const routeOpenings=await mailCount(openingSubject);assert.equal(routeOpenings-baselineOpenings,2);await runMonitor();await f.drainMail();const repeatedRouteOpenings=await mailCount(openingSubject);duplicateMail+=repeatedRouteOpenings-routeOpenings;deduplicationChecks++;assert.equal(duplicateMail,0);

 started=Date.now();startPeer(venues[0],0);await waitFor(async()=>{try{return (await remote(venues[0].placement.staffHostname)).status===200;}catch{return false;}});results=await probeAndRecord();assert(results.every(result=>result.public.status==='healthy'&&result.staff.status==='healthy'));await runMonitor();incidents=await phase('route_recovery',started);assert.equal(incidents.some(row=>row.kind.endsWith('_route_failed')),false);await f.drainMail();const routeRecoveries=await mailCount(recoverySubject);assert.equal(routeRecoveries-baselineRecoveries,2);await portalPage.reload();await failedPublicCheck.waitFor({state:'detached'});

 started=Date.now();await f.db.pool.query("UPDATE remote_probe_observations SET checked_at=clock_timestamp()-interval '301 seconds'");await runMonitor();incidents=await phase('stale_worker',started);assert.equal(incidents.filter(row=>row.kind.endsWith('_probe_stale')).length,4);assert.equal(incidents.some(row=>row.kind.endsWith('_route_failed')),false);
 assert.deepEqual(await menuStatus(),{status:'waiting'});
 await f.drainMail();results=await probeAndRecord();await runMonitor();incidents=await openIncidents();assert.equal(incidents.filter(row=>row.kind.endsWith('_probe_stale')).length,0);assert.equal(incidents.some(row=>row.kind.endsWith('_route_failed')),false);await f.drainMail();
 assert.deepEqual(await menuStatus(),readyMenu);
 checks.push('paired box menu readiness follows healthy, stale and recovered route checks');

 started=Date.now();const invalidTarget=monitoringTargets.find(target=>target.installationId===venues[1].placement.installationId);assert.ok(invalidTarget);const invalidTrust=await probeTarget(invalidTarget,{ca:venues[0].certificate,connect:fixtureConnect});assert.equal(invalidTrust.public.status,'failed');assert.equal(invalidTrust.staff.status,'failed');assert.equal(invalidTrust.public.failure,'tls');assert.equal(invalidTrust.staff.failure,'tls');assert.doesNotMatch(JSON.stringify(invalidTrust),/127\.0\.0\.1|ECONN|self.signed/i);await phase('invalid_trust',started);

 const beforeBackups=await captureBoth(venues),beforeGatewayEvidence=routeEvidence(results);started=Date.now();docker('rm','-f',name+'-gateway');owned.delete(name+'-gateway');results=await probeAndRecord();assert(results.every(result=>result.public.status==='failed'&&result.staff.status==='failed'));await runMonitor();incidents=await phase('gateway_outage',started);assert.equal(incidents.filter(row=>row.kind.endsWith('_route_failed')).length,4);await f.drainMail();
 const replacedAt=Date.now();startGateway();try{await waitFor(async()=>{for(const venue of venues)if((await remote(venue.placement.staffHostname)).status!==200)return false;return true;},180000);}catch(error){const status=await gatewayFile(state,'status.json').catch(readError=>String(readError)),wireguard=docker('exec',name+'-gateway','wg','show'),peers=venues.map((venue,index)=>`peer-${index} public=${venue.key.publicKey}\n${docker('exec',venue.peer,'wg','show')}`).join('\n');throw new Error(`replacement gateway unavailable; status=${status}; wireguard=${wireguard}; peers=${peers}`,{cause:error});}const replacementMs=Date.now()-replacedAt;results=await probeAndRecord();assert(results.every(result=>result.public.status==='healthy'&&result.staff.status==='healthy'));assert.deepEqual(routeEvidence(results),beforeGatewayEvidence);await runMonitor();incidents=await phase('gateway_recovery',replacedAt);assert.equal(incidents.some(row=>row.kind.endsWith('_route_failed')),false);await f.drainMail();checks.push('monitor detects and recovers one-route and whole-gateway failures while preserving other-venue isolation, stable certificates and fresh control contact');
 const afterBackups=await captureBoth(venues),routesRecovered=(await Promise.all(venues.map(venue=>remote(venue.placement.staffHostname)))).every(response=>response.status===200),ownManagerAccess=(await remote(venues[1].placement.staffHostname,'/management-api/cloud/status',{headers:{cookie:cookies[1]}})).status===200,crossedManagerRefused=(await remote(venues[1].placement.staffHostname,'/management-api/cloud/status',{headers:{cookie:cookies[0]}})).status===401,venueSeparationPreserved=ownManagerAccess&&crossedManagerRefused;
 assert.equal(routesRecovered,true);assert.equal(venueSeparationPreserved,true);
 const backupContinuity={version:1,before:beforeBackups,after:afterBackups,gatewayReplaced:true,routesRecovered,venueSeparationPreserved};
 checks.push('encrypted venue-scoped snapshots publish before and after real gateway replacement');

 const contacts=await f.db.pool.query("SELECT id,last_contact_at>clock_timestamp()-interval '15 minutes' AS fresh FROM installations WHERE id=ANY($1::uuid[]) ORDER BY id",[venues.map(venue=>venue.placement.installationId)]),controlContactStayedFresh=contacts.rows.every(row=>row.fresh);assert.equal(controlContactStayedFresh,true);
 const monitoring={version:1,phases,isolation:{routeFailureLimitedToVenueA,controlContactStayedFresh},mail:{openings:await mailCount(openingSubject),recoveries:await mailCount(recoverySubject),deduplicationChecks,duplicates:duplicateMail}};

 const moving=venues[0],unchanged=venues[1],movingId=moving.placement.installationId;
 const assignedNames=[moving.placement.staffHostname,moving.placement.publicHostname];
 const staff='staff.synthetic-cafe.example.test',publicName='menu.synthetic-cafe.example.test';
 const names=process.env.REMOTE_ASSIGNED_NAMES==='1'?[]:[
  {kind:'staff',hostname:staff,assigned:moving.placement.staffHostname},
  {kind:'public',hostname:publicName,assigned:moving.placement.publicHostname},
 ];
 if(names.length){
  const sourceAcmeIp=acme.connectGateway(name+'-gateway');
  // Docker can reassign the published port when a gateway joins the CA network.
  gatewayPort=Number(docker('port',name+'-gateway','443/tcp').split(':').at(-1));
  for(const {kind,hostname,assigned} of names){
   const records=JSON.parse(await operator('dns',{installationId:movingId,kind,hostname}));
   assert.deepEqual(records,[{type:'CNAME',name:hostname,value:assigned}]);
   // Pebble's fixture DNS follows one alias in an address query. Supply the cell IP for that answer.
   await acme.setA(assigned,sourceAcmeIp);
   await acme.point(hostname,assigned);
   const revision=(await f.db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[movingId])).rows[0].configuration_revision;
   moving.placement=await placementStore.setHostname(movingId,kind,hostname,revision,acme.resolveCname);
  }
  await secret(dnsModule,`
   import {Resolver} from 'node:dns/promises';
   import {pointPebbleName} from ${JSON.stringify(new URL('./remote-fixtures.mjs',import.meta.url).href)};
   const resolveCname=Resolver.prototype.resolveCname;
   Resolver.prototype.resolveCname=function(hostname){
    this.setServers([${JSON.stringify(acme.dnsServer)}]);
    return resolveCname.call(this,hostname);
   };
   // The assigned certificates are minted before this phase. Any new order must use the gateway.
   export default {
    point:(host,target)=>pointPebbleName(${JSON.stringify(acme.dnsUrl)},host,target),
    async present(){throw Error('custom proof requires the port-443 challenge');},
    async remove(){throw Error('custom proof requires the port-443 challenge');},
   };
  `);
  await secret(configFile,JSON.stringify({routes:certificateRoutes,keyDirectory,acme:{directoryUrl:acme.directoryUrl,email:'proof@example.test',accountKeyFile,dnsModule}}));
  useCertificateCommand=true;
 }
 const initialSource=await placementStore.manifest(cellId);await publish(initialSource);
 let customCsr,firstStaff,customPublic=false;
 if(names.length){
  customCsr=(await ipc(moving.server,{csrHostname:staff})).csr;
  firstStaff=await staffCertificate(moving.placement,customCsr);
  await ipc(moving.server,{certificate:firstStaff,hostname:staff});
  // A new management name changes the fixture's startup configuration.
  const port=moving.server.port;
  await stop(moving.server);moving.server=await launch(moving.root);
  assert.equal(moving.server.port,port);
  await waitFor(async()=>{await delay(1000);return (await remote(staff)).status===200;},20000);
  await waitFor(async()=>{await delay(1000);return (await remote(publicName,'/_cloud/challenge')).status===200;});
  const localPublic=await solve(publicName);
  customPublic=(await remote(publicName,'/public/availability',{headers:{cookie:localPublic}})).status===200;
  assert.equal(customPublic,true);
  checks.push('the certificate command issues both custom names through the source gateway on port 443');
 }
 for(const assigned of assignedNames)assert.deepEqual(await acme.resolveCname(assigned),['gateway.example.test']);
 const staffBefore=(await remote(moving.placement.staffHostname)).certificate,publicBefore=(await remote(moving.placement.publicHostname)).certificate;
 await publishTarget(await placementStore.manifest(targetCellId));startTargetGateway();await waitFor(async()=>JSON.parse(await gatewayFile(targetState,'status.json')).ready);
 const expectedRevision=Number((await f.db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[moving.placement.installationId])).rows[0].configuration_revision);
 const failedOperation=randomUUID(),failedStage=JSON.parse(await operator('move-stage',{operationId:failedOperation,installationId:moving.placement.installationId,targetCellId,targetPeerPublicKey:moving.key.publicKey,expectedRevision}));assert.equal(failedStage.state,'staged');
 const failedTarget=await placementStore.manifest(targetCellId);await publishTarget(failedTarget);await waitFor(async()=>JSON.parse(await gatewayFile(targetState,'status.json')).routes===1);
 await assert.rejects(remoteTarget(moving.placement.staffHostname));const sourceStayedHealthy=(await remote(moving.placement.staffHostname)).status===200;assert.equal(sourceStayedHealthy,true);
 const failedCancelled=JSON.parse(await operator('move-cancel',{operationId:failedOperation,expectedRevision}));assert.equal(failedCancelled.state,'cancelled');
 const cancelledTarget=await placementStore.manifest(targetCellId);await publishTarget(cancelledTarget);await waitFor(async()=>JSON.parse(await gatewayFile(targetState,'status.json')).routes===0);
 const destinationRemoved=await remoteTarget(moving.placement.staffHostname).then(()=>false,()=>true);assert.equal(destinationRemoved,true);

 const operationId=randomUUID(),staged=JSON.parse(await operator('move-stage',{operationId,installationId:moving.placement.installationId,targetCellId,targetPeerPublicKey:moving.key.publicKey,expectedRevision}));
 await runCertificates();
 const stagedTarget=await placementStore.manifest(targetCellId);await publishTarget(stagedTarget);await waitFor(async()=>JSON.parse(await gatewayFile(targetState,'status.json')).routes===1);
 docker('rm','-f',moving.peer);owned.delete(moving.peer);
 const targetPeerInput=join(root,'peer-target-0');await mkdir(targetPeerInput);await secret(join(targetPeerInput,'peer.json'),JSON.stringify({address:staged.target.address,privateKey:moving.key.privateKey,gatewayPublicKey:targetGatewayKey.publicKey,gatewayEndpoint:targetGatewayIp+':51820',upstreamHost:'host.docker.internal',upstreamPort:moving.server.port}));await secret(join(targetPeerInput,'ca.pem'),acme.certificateRoot);moving.peerInput=targetPeerInput;
 const movingAt=Date.now();startPeer(moving,0);await waitFor(async()=>{try{return (await remoteTarget(moving.placement.staffHostname)).status===200;}catch{return false;}},180000);
 const targetCookie=await solve(moving.placement.publicHostname,remoteTarget);assert.equal((await remoteTarget(moving.placement.publicHostname,'/public/availability',{headers:{cookie:targetCookie}})).status,200);const reconnectionMs=Date.now()-movingAt;
 assert.equal(JSON.parse(await operator('move-ready',{operationId,expectedRevision,sequence:stagedTarget.sequence})).state,'ready');
 const completed=JSON.parse(await operator('move-commit',{operationId,expectedRevision})),completedReplay=JSON.parse(await operator('move-commit',{operationId,expectedRevision}));assert.deepEqual(completedReplay,completed);
 const committedTarget=await placementStore.manifest(targetCellId),committedSource=await placementStore.manifest(cellId);await publishTarget(committedTarget);await publish(committedSource);
 await runCertificates();
 for(const assigned of assignedNames)assert.deepEqual(await acme.resolveCname(assigned),['target-gateway.example.test']);
 await waitFor(async()=>{try{await remote(moving.placement.staffHostname);return false;}catch{return (await remote(unchanged.placement.staffHostname)).status===200&&(await remoteTarget(moving.placement.staffHostname)).status===200;}},15000);
 const targetRejectsOther=await remoteTarget(unchanged.placement.staffHostname).then(()=>false,()=>true);assert.equal(targetRejectsOther,true);
 const hostnamesPreserved=completed.target.staffHostname===moving.placement.staffHostname&&completed.target.publicHostname===moving.placement.publicHostname;assert.equal(hostnamesPreserved,true);
 const certificatesPreserved=(await remoteTarget(moving.placement.staffHostname)).certificate===staffBefore&&(await remoteTarget(moving.placement.publicHostname)).certificate===publicBefore;assert.equal(certificatesPreserved,true);
 const otherVenueIsolated=(await remote(unchanged.placement.staffHostname)).status===200&&targetRejectsOther;assert.equal(otherVenueIsolated,true);
 const oldRouteRevoked=await remote(moving.placement.staffHostname).then(()=>false,()=>true);assert.equal(oldRouteRevoked,true);
 let customNames;
 if(names.length){
  const targetAcmeIp=acme.connectGateway(name+'-gateway-target');
  targetGatewayPort=Number(docker('port',name+'-gateway-target','443/tcp').split(':').at(-1));
  const ownerRecords=[];
  for(const {hostname,assigned} of names){
   ownerRecords.push(JSON.stringify(await acme.resolveCname(hostname))===JSON.stringify([assigned]));
   await acme.setA(assigned,targetAcmeIp);
  }
  // A venue can retain the second record from the old setup during its first port-443 renewal.
  await acme.point('_acme-challenge.'+staff,'_acme-challenge.'+names[0].assigned);
  const renewedStaff=await staffCertificate(completed.target,customCsr);
  const renewed=new X509Certificate(renewedStaff).serialNumber!==new X509Certificate(firstStaff).serialNumber;
  await ipc(moving.server,{certificate:renewedStaff,hostname:staff});
  const fingerprint=new X509Certificate(renewedStaff).fingerprint256;
  const staffServed=await waitFor(async()=>{await delay(1000);return (await remoteTarget(staff)).certificate===fingerprint;},20000);
  // The browser check binds its cookie to the address Docker presents to the gateway.
  const cookie=await solve(publicName,remoteTarget);
  const publicReply=await remoteTarget(publicName,'/public/availability',{headers:{cookie}});
  const publicServed=publicReply.status===200;
  customNames={staff:staffServed,public:customPublic&&publicServed,renewed,cnameUntouched:ownerRecords.every(Boolean)};
  assert.deepEqual(customNames,{staff:true,public:true,renewed:true,cnameUntouched:true},
   'Destination public response: '+publicReply.status);
  checks.push('the certificate command renews through the destination gateway on 443 with the older certificate record still present');
 }
 const movement={version:1,mode:customNames?'custom':'assigned',...(customNames?{customNames}:{}),failedApply:{cancelled:failedCancelled.state==='cancelled',sourceStayedHealthy,destinationRemoved},hostnamesPreserved,certificatesPreserved,otherVenueIsolated,oldRouteRevoked,completedReplayMatched:JSON.stringify(completedReplay)===JSON.stringify(completed),reconnectionMs,sequences:{initialSource:initialSource.sequence,failedTarget:failedTarget.sequence,cancelledTarget:cancelledTarget.sequence,stagedTarget:stagedTarget.sequence,committedSource:committedSource.sequence,committedTarget:committedTarget.sequence}};
 checks.push('one venue moves through a tested staged route while the other venue remains isolated; failed apply cancels without replacing the source');

 const held=tlsConnect({host:'127.0.0.1',port:targetGatewayPort,servername:moving.placement.staffHostname,ca:acme.certificateRoot});held.on('error',()=>{});await new Promise((resolve,reject)=>{held.once('secureConnect',resolve);held.once('error',reject);});held.write('GET /public/availability HTTP/1.1\r\nHost: '+moving.placement.staffHostname+'\r\n');
 await installations.revokeWithSession(session.token,session.csrfToken,moving.placement.installationId);const revokedAt=Date.now();await publishTarget(await placementStore.manifest(targetCellId));
 await waitFor(async()=>{try{await remoteTarget(moving.placement.staffHostname);return false;}catch{return (await remote(unchanged.placement.staffHostname)).status===200;}},15000);await waitFor(()=>held.destroyed,10000);const revocationMs=Date.now()-revokedAt;
 checks.push('Cloud revocation closes the selected venue and established connection while the other venue works');
 // A short signed lease exercises the same expiry path as the normal ten-minute window.
 const expiring=await placementStore.manifest(cellId);expiring.expiresAt=Date.now()+3000;await publish(expiring);await delay(4500);await assert.rejects(remote(venues[1].placement.staffHostname));
 docker('rm','-f',name+'-gateway');owned.delete(name+'-gateway');startGateway();await delay(1500);await assert.rejects(remote(venues[1].placement.staffHostname));checks.push('expired signed cache closes routing and stays expired after restart');
 const dnsName=name+'-lan-dns';docker('run','-d','--name',dnsName,'--network',name,'--cap-add','NET_ADMIN',gatewayImage,'dnsmasq','--no-daemon','--no-resolv','--address=/'+venues[1].placement.staffHostname+'/'+venues[1].placement.address);owned.add(dnsName);
 const dnsIp=docker('inspect','--format','{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}',dnsName);
 await delay(500);
 const lan=docker('exec',venues[1].peer,'node','-e',`const r=new(require('dns').Resolver);r.setServers(['${dnsIp}']);const req=require('https').get({hostname:'${venues[1].placement.staffHostname}',port:443,path:'/public/availability',ca:require('fs').readFileSync('/input/ca.pem'),lookup:(name,options,done)=>r.resolve4(name,(error,ips)=>done(error,options.all?ips?.map(address=>({address,family:4})):ips?.[0],4))},res=>{if(res.statusCode!==200)process.exit(1);res.resume();res.on('end',()=>console.log('LAN HTTPS trusted'));});req.on('error',error=>{console.error(error.message);process.exit(1)});req.setTimeout(3000,()=>req.destroy(Error('timeout')));`);
 assert.equal(lan,'LAN HTTPS trusted');checks.push('fresh DNS client uses venue LAN override with gateway authority expired');

 docker('rm','-f',name+'-gateway');owned.delete(name+'-gateway');await rm(join(state,'accepted.json'));await secret(join(state,'accepted.json'),'{broken');startGateway();await waitFor(()=>docker('inspect','--format','{{.State.Running}}',name+'-gateway')==='false');assert.notEqual(docker('inspect','--format','{{.State.ExitCode}}',name+'-gateway'),'0');checks.push('corrupt gateway cache refuses startup');
 const receipt={version:2,cloudHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),cloudDirty:execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()!=='',waitronDirty:execFileSync('git',['-C',waitron,'status','--porcelain'],{encoding:'utf8'}).trim()!=='',waitronHead:execFileSync('git',['-C',waitron,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),checks,replacementMs,revocationMs,functionalProbes,monitoring,movement,backupContinuity};
 if(process.env.REMOTE_RECEIPT)await secret(process.env.REMOTE_RECEIPT,JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt,null,2));
 }
 }
}catch(error){for(const container of owned){try{console.error(container,docker('logs','--tail','30',container));}catch{}}throw error;}
finally{for(const container of [...owned].reverse())docker('rm','-f',container);if(network)docker('network','rm',name);for(const child of children)await stop(child);for(const client of backupObjectClients)client.close();await s3?.stop();await acme?.close();await f?.close();for(const venueRoot of roots)await rm(venueRoot,{recursive:true,force:true});await rm(root,{recursive:true,force:true});}

if(limitsReceipt){
 const containers=docker('ps','-a','--format','{{.Names}}').split('\n').filter(n=>n===name||n.startsWith(name+'-')||n.startsWith(acme.name+'-'));
 const networks=docker('network','ls','--format','{{.Name}}').split('\n').filter(n=>n===name||n===acme.name);
 assert.equal(containers.length,0);assert.equal(networks.length,0);
 for(const path of [root,...roots,acme.root])await assert.rejects(access(path),{code:'ENOENT'});
 assert.ok(children.every(c=>c.child.exitCode!==null));
 limitsReceipt.cleanup={containers:containers.length,networks:networks.length,temporaryDirectories:0,childProcesses:children.filter(c=>c.child.exitCode===null).length};
 verifyPublicGatewayLimitsReceipt(limitsReceipt);
 await secret(process.env.PUBLIC_LIMITS_RECEIPT,JSON.stringify(limitsReceipt,null,2));console.log(JSON.stringify(limitsReceipt,null,2));
}
