import assert from 'node:assert/strict';
import {request} from 'node:http';
import {createServer as createHttpsServer} from 'node:https';
import {createRequire} from 'node:module';
import {createHash,randomUUID,X509Certificate} from 'node:crypto';
import {execFile,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {promisify} from 'node:util';
import {staffExchangeFixture} from '../packages/remote-access/test/staff-exchange-fixture.ts';
import {startGuestMenuAuthority} from '../packages/remote-access/src/guest-menu.ts';
import {RemoteConfigurationReconciler} from '../packages/remote-access/src/reconciler.ts';
import {startAcme,docker} from './remote-fixtures.mjs';
const require=createRequire(new URL('../packages/account-http/package.json',import.meta.url)),{serve}=require('@hono/node-server');
const acmeRequire=createRequire(new URL('../packages/remote-access/package.json',import.meta.url)),{crypto:acmeCrypto}=acmeRequire('acme-client');
const forge=acmeRequire('node-forge');
assert(process.env.WAITRON_CHECKOUT,'Set WAITRON_CHECKOUT');
const waitron=resolve(process.env.WAITRON_CHECKOUT),file=resolve(process.argv[2]??'/tmp/cloud-staff-certificate-receipt.json');
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
const waitronHead=git(waitron,'rev-parse','HEAD'),root=await mkdtemp(join(tmpdir(),'cloud-staff-exchange-'));
const f=await staffExchangeFixture();let acme,server,receipt,ownedNetwork;const checks=[];
const command=(state,action,hostname,path)=>execFileSync('pnpm',['--filter','@waitron/server','exec','tsx','src/bin-cloud-certificate.ts',action,state,hostname,path],{cwd:waitron,encoding:'utf8',timeout:30000});
const run=promisify(execFile);
try{
 acme=await startAcme();
 const port=new URL(acme.dnsUrl).port;
 const dns=docker('ps','--filter','name=cloud-acme-','--format','{{.Names}}').split('\n').filter(name=>name.endsWith('-dns')&&docker('port',name,'8055/tcp').split(':').at(-1)===port);
 assert.equal(dns.length,1);ownedNetwork=dns[0].replace(/-dns$/,'');
 const pilot=await f.productionVenue(),pilotCell=await f.productionCell(),pilotApp=f.pilotApp(pilot.venueId,pilotCell);
 server=serve({fetch:pilotApp.fetch,hostname:'127.0.0.1',port:0});if(!server.listening)await new Promise(r=>server.once('listening',r));
 const httpOrigin=`http://127.0.0.1:${server.address().port}`;
 async function exchange(a,action,body,id=randomUUID()){
  const payload=JSON.stringify(a.proof(action,body,id,a.lease));
  return new Promise((resolve,reject)=>{
   const req=request(httpOrigin+'/api/installations/'+action,{method:'POST',headers:{'content-type':'application/json',host:new URL(f.origin).host,'content-length':Buffer.byteLength(payload)}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('error',reject);res.on('end',()=>{try{resolve({status:res.statusCode,body:JSON.parse(text)});}catch(error){reject(error);}});
   });req.setTimeout(5000,()=>req.destroy(Error('exchange timeout')));req.on('error',reject);req.end(payload);
  });
 }
 const accountKeyFile=join(root,'acme.key');await writeFile(accountKeyFile,await acmeCrypto.createPrivateKey(),{mode:0o600});
 let issues=0;
 const issueCertificate=async target=>{issues++;const csrFile=join(root,randomUUID()+'.csr'),output=join(root,randomUUID()+'.crt');await writeFile(csrFile,target.csr);return acme.issue({hostname:target.hostname,csrFile,output,accountKeyFile,dnsName:target.dnsName});};
 const worker=new RemoteConfigurationReconciler(f.db.pool,{issueCertificate});
 const venues=[];
 for(let n=0;n<2;n++){
  const a=await f.venue(),state=join(root,'venue-'+n),csrFile=join(root,`venue-${n}.csr`),certificateFile=join(root,`venue-${n}.crt`);
  command(state,'csr',a.body.hostname,csrFile);a.body.csr=await readFile(csrFile,'utf8');const id=randomUUID();
  const accepted=await exchange(a,'staff-certificate-submit',a.body,id);assert.equal(accepted.status,200,JSON.stringify(accepted));
  assert.deepEqual(await exchange(a,'staff-certificate-submit',a.body,id),accepted);
  venues.push({a,state,csrFile,certificateFile,id});
 }
 await worker.schedule();await f.db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff'");
 assert.deepEqual((await Promise.all([worker.runOnce(),worker.runOnce(),worker.runOnce()])).sort(),[false,true,true]);assert.equal(issues,2);
 for(const v of venues){
  const ready=await exchange(v.a,'staff-certificate-status',{version:1,requestId:v.id});assert.equal(ready.status,200);assert.equal(ready.body.state,'ready');
  const chain=ready.body.certificate;assert.equal(ready.body.csrDigest,createHash('sha256').update(v.a.body.csr).digest('hex'));
  await writeFile(v.certificateFile,chain);command(v.state,'install',v.a.body.hostname,v.certificateFile);
  assert.equal(await readFile(join(v.state,'cloud/staff.crt'),'utf8'),chain);v.initial=chain;
  const key=await readFile(join(v.state,'cloud/staff.key'),'utf8');assert.equal(JSON.stringify((await f.db.pool.query('SELECT * FROM staff_certificate_exchange')).rows).includes(key),false);
 }
 checks.push('two independently owned installations submitted CSRs over HTTP and installed local Pebble chains with unchanged Waitron CLI');
 const [a,b]=venues;
 assert.equal((await exchange(b.a,'staff-certificate-status',{version:1,requestId:a.id})).status,409);
 await writeFile(a.certificateFile,b.initial);assert.throws(()=>command(a.state,'install',a.a.body.hostname,a.certificateFile));assert.equal(await readFile(join(a.state,'cloud/staff.crt'),'utf8'),a.initial);
 const wrongKeyCsr=join(root,'wrong-key.csr'),wrongKeyOutput=join(root,'wrong-key.crt');command(b.state,'csr',a.a.body.hostname,wrongKeyCsr);issues++;
 const wrongKeyChain=await acme.issue({hostname:a.a.body.hostname,csrFile:wrongKeyCsr,output:wrongKeyOutput,accountKeyFile});
 assert.equal(new X509Certificate(wrongKeyChain).checkHost(a.a.body.hostname),a.a.body.hostname);
 assert.throws(()=>command(a.state,'install',a.a.body.hostname,wrongKeyOutput));assert.equal(await readFile(join(a.state,'cloud/staff.crt'),'utf8'),a.initial);
 checks.push('cross-tenant status, wrong-host chain and separately same-host wrong-key chain installation refused while prior chain stayed installed');
 const next=randomUUID(),replacement={...a.a.body,previousRequestId:a.id};assert.equal((await exchange(a.a,'staff-certificate-submit',replacement,next)).status,200);
 await worker.schedule();await f.db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff'");
 await new RemoteConfigurationReconciler(f.db.pool,{issueCertificate:async()=>{throw Error('local DNS failure');}}).runOnce();
 const pending=await exchange(a.a,'staff-certificate-status',{version:1,requestId:next});assert.equal(pending.body.state,'pending');assert.equal('certificate'in pending.body,false);assert.equal(await readFile(join(a.state,'cloud/staff.crt'),'utf8'),a.initial);
 await f.db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp() WHERE target_id=$1 AND kind='certificate_staff'",[a.a.installationId]);await worker.runOnce();
 const renewed=await exchange(a.a,'staff-certificate-status',{version:1,requestId:next});assert.equal(renewed.body.state,'ready');assert.notEqual(renewed.body.certificate,a.initial);await writeFile(a.certificateFile,renewed.body.certificate);command(a.state,'install',a.a.body.hostname,a.certificateFile);
 assert.equal((await exchange(a.a,'staff-certificate-submit',a.a.body,a.id)).status,409);assert.equal((await exchange(b.a,'staff-certificate-status',{version:1,requestId:b.id})).body.certificate,b.initial);
 checks.push('renewal failure retained installed chain, retry installed new chain, delayed original submission refused, second venue unchanged');
 const third=randomUUID();assert.equal((await exchange(a.a,'staff-certificate-submit',{...a.a.body,previousRequestId:next},third)).status,200);
 let entered,release;const started=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
 const staleWorker=new RemoteConfigurationReconciler(f.db.pool,{issueCertificate:async target=>{const chain=await issueCertificate(target);entered();await gate;return chain;}});await staleWorker.schedule();
 await f.db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>'certificate_staff'");
 const running=staleWorker.runOnce();try{await Promise.race([started,new Promise((_,reject)=>setTimeout(()=>reject(Error('local issuance timeout')),65000).unref())]);await f.db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[a.a.installationId]);}finally{release();await running;}
 assert.equal((await exchange(a.a,'staff-certificate-status',{version:1,requestId:third})).status,409);
 assert.equal((await f.db.pool.query('SELECT certificate FROM staff_certificate_exchange WHERE installation_id=$1',[a.a.installationId])).rows[0].certificate,renewed.body.certificate);
 await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[a.a.installationId]);assert.equal((await exchange(a.a,'staff-certificate-status',{version:1,requestId:third})).status,403);
 checks.push('configuration change during real ACME issuance fenced publication; revoked installation refused reads');
 const {placement,body:pilotBody}=await f.placePilot(pilot,pilotApp);
 const outsider=await f.productionVenue(),{body:outsiderBody}=await f.placePilot(outsider,f.pilotApp(outsider.venueId,pilotCell));
 const pilotState=join(root,'pilot'),pilotCsr=join(root,'pilot.csr'),pilotCert=join(root,'pilot.crt'),pilotId=randomUUID();
 command(pilotState,'csr',pilotBody.hostname,pilotCsr);pilotBody.csr=await readFile(pilotCsr,'utf8');
 assert.equal((await exchange(pilot,'staff-certificate-submit',{...pilotBody,hostname:outsiderBody.hostname})).status,409);
 assert.equal((await exchange(outsider,'staff-certificate-submit',outsiderBody)).status,403);
 const accepted=await exchange(pilot,'staff-certificate-submit',pilotBody,pilotId);assert.equal(accepted.status,200,JSON.stringify(accepted));
 const configFile=join(root,'pilot-reconciler.json'),dnsModule=join(root,'pilot-dns.mjs'),databaseUrl=new URL(process.env.TEST_DATABASE_URL);
 databaseUrl.searchParams.set('options','-c search_path='+f.db.schema);
 await writeFile(dnsModule,`
  import {pointPebbleName} from ${JSON.stringify(new URL('./remote-fixtures.mjs',import.meta.url).href)};
  const url=${JSON.stringify(acme.dnsUrl)};
  async function send(path,body){
   const reply=await fetch(url+path,{method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(3000)});
   await reply.text();if(!reply.ok)throw Error('Pebble DNS: '+reply.status);
  }
  export default {point:(host,target)=>pointPebbleName(url,host,target),
   present:(name,value)=>send('/set-txt',{host:name+'.',value}),remove:name=>send('/clear-txt',{host:name+'.'})};
 `);
 await writeFile(configFile,JSON.stringify({routes:[],keyDirectory:root,acme:{directoryUrl:acme.directoryUrl,email:'proof@example.test',accountKeyFile,dnsModule}}));
 const readPilot=()=>exchange(pilot,'staff-certificate-status',{version:1,requestId:pilotId});
 async function issuePilot(){
  const output=execFileSync(process.execPath,['packages/remote-access/src/reconciler-cli.ts',configFile,'--once'],{encoding:'utf8',timeout:60000,
   env:{...process.env,DATABASE_URL:databaseUrl.toString(),NODE_EXTRA_CA_CERTS:join(acme.root,'acme-root.pem')}});
  const reply=await readPilot();assert.equal(reply.status,200,JSON.stringify(reply));
  assert.equal(reply.body.state,'ready',output);assert.equal(reply.body.requestId,pilotId);
  await writeFile(pilotCert,reply.body.certificate);command(pilotState,'install',pilotBody.hostname,pilotCert);
  return readFile(join(pilotState,'cloud/staff.crt'),'utf8');
 }
 await worker.schedule();
 // Keep unrelated route and certificate jobs outside the two worker invocations.
 await f.db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE (kind,target_id)<>('certificate_staff',$1)",[pilot.installationId]);
 const firstPilotChain=await issuePilot(),keyFile=join(pilotState,'cloud/staff.key'),key=await readFile(keyFile);
 const upstreamFingerprints=[];
 const upstream=createHttpsServer({key,cert:firstPilotChain},(incoming,response)=>{
  upstreamFingerprints.push(incoming.socket.getCertificate().fingerprint256);
  response.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});response.end('<h1>Sample pilot menu</h1>');
 });
 const authority=await startGuestMenuAuthority(f.db.pool.options,'127.0.0.1',0,pilot.venueId);
 try{
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  const rootFile=join(root,'pilot-pebble-ca.pem');await writeFile(rootFile,acme.certificateRoot);
  const gateModule=new URL('../packages/remote-access/src/public-gate.ts',import.meta.url).href;
  const route={...placement,publicHostnames:[placement.publicHostname],address:'127.0.0.1',port:upstream.address().port};
  async function menu(){
   const {stdout}=await run(process.execPath,['--input-type=module','-e',`
    import {createServer,get} from 'node:http';
    import {once} from 'node:events';
    import {createPublicGate,gatewayPublicGateOptions} from ${JSON.stringify(gateModule)};
    import {guestMenuAuthority} from ${JSON.stringify(new URL('../packages/remote-access/src/config.ts',import.meta.url).href)};
    Object.assign(guestMenuAuthority,{host:'127.0.0.1',port:${authority.port}});
    const route=${JSON.stringify(route)};
    const options=gatewayPublicGateOptions({NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'1'},false);
    const gate=createPublicGate({...options,key:Buffer.alloc(32),routes:()=>[route],menu:{...options.menu,port:route.port}});
    const server=createServer(gate.handle);server.listen(0,'127.0.0.1');await once(server,'listening');
    try{
     const response=await new Promise((resolve,reject)=>get({host:'127.0.0.1',port:server.address().port,path:'/menu',headers:{
      'host':route.publicHostname,'x-waitron-sni':route.publicHostname,'x-waitron-client-ip':'192.0.2.1'}},resolve).on('error',reject));
     let body='';for await(const chunk of response)body+=chunk;
     console.log(JSON.stringify({status:response.statusCode,body}));
    }finally{server.closeAllConnections();server.close();}
   `],{env:{...process.env,NODE_EXTRA_CA_CERTS:rootFile},timeout:15000});
   assert.deepEqual(JSON.parse(stdout),{status:200,body:'<h1>Sample pilot menu</h1>'});
  }
  await menu();
  const expiring=forge.pki.createCertificate(),now=Date.now();
  expiring.publicKey=forge.pki.certificationRequestFromPem(pilotBody.csr).publicKey;
  expiring.serialNumber='01';
  expiring.validity.notBefore=new Date(now-86400000);
  expiring.validity.notAfter=new Date(now+300000);
  expiring.setSubject([{name:'commonName',value:pilotBody.hostname}]);
  expiring.setIssuer(expiring.subject.attributes);
  expiring.setExtensions([{name:'subjectAltName',altNames:[{type:2,value:pilotBody.hostname}]}]);
  expiring.sign(forge.pki.privateKeyFromPem(key.toString()),forge.md.sha256.create());
  await f.db.pool.query('UPDATE staff_certificate_exchange SET certificate=$2 WHERE installation_id=$1',
   [pilot.installationId,forge.pki.certificateToPem(expiring)]);
  assert.equal((await readPilot()).body.state,'pending');
  await f.db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp() WHERE kind='certificate_staff' AND target_id=$1",[pilot.installationId]);
  const renewedPilotChain=await issuePilot();upstream.setSecureContext({key,cert:renewedPilotChain});await menu();
  const first=new X509Certificate(firstPilotChain).fingerprint256,second=new X509Certificate(renewedPilotChain).fingerprint256;
  assert.notEqual(first,second);assert.deepEqual(upstreamFingerprints,[first,second]);
 }finally{
  if(upstream.listening){upstream.closeAllConnections();await new Promise(r=>upstream.close(r));}
  await authority.close();
 }
 checks.push('signed production placement accepted only the assigned pilot name; the reconciler renewed the same request and the production guest gate fetched the sample menu over both TLS chains');
 assert.equal(git(waitron,'rev-parse','HEAD'),waitronHead,'Waitron checkout changed during proof');
 receipt={version:1,cloudHead:git(process.cwd(),'rev-parse','HEAD'),cloudDirty:git(process.cwd(),'status','--porcelain')!=='',waitronHead,waitronDirty:git(waitron,'status','--porcelain')!=='',liveResources:false,transport:'signed exchange over loopback HTTP; production guest gate to sample menu over loopback HTTPS',installations:venues.map(v=>({id:v.a.installationId,venueId:v.a.venueId,hostname:v.a.body.hostname,fingerprint:new X509Certificate(v.initial).fingerprint256})),issues,pilot:{installationId:pilot.installationId,hostname:pilotBody.hostname,requestId:pilotId,fingerprints:upstreamFingerprints},checks};
}finally{
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
 await acme?.close();await f.close();await rm(root,{recursive:true,force:true});
 if(ownedNetwork){assert.equal(docker('ps','-a','--filter',`network=${ownedNetwork}`,'--format','{{.ID}}'),'');assert.equal(docker('network','ls','--filter',`name=^${ownedNetwork}$`,'--format','{{.Name}}'),'');}
 await assert.rejects(access(root));
}
assert(receipt);receipt.cleanup={containers:0,networks:0,temporaryStateRemoved:true,databaseSchemaRemoved:true};await writeFile(file,JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt,null,2));
