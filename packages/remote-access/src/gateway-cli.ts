import {certificateSuffix,removeUnusedCertificates} from './public-certificate-files.ts';
import {createHash,createPublicKey,randomUUID} from 'node:crypto';
import {readFile,readdir,realpath,unlink,rename,mkdir,open} from 'node:fs/promises';
import {isAbsolute,join,relative,sep} from 'node:path';
import {createServer} from 'node:http';
import {spawn,execFileSync,type ChildProcess} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {GatewayForwardReports} from './gateway-forward-reports.ts';
import {GatewayAuthority} from './authority.ts';
import {connectionWarnings} from './traffic-socket.ts';
import {busyReports,busyServer} from './public-unavailable.ts';
import {guestMenuAuthority,gatewayAlpnPort,guestConnections,renderHaproxy,renderWireGuard} from './config.ts';
import {gatewayTrafficOptions,trafficManifestOptions,gatewayTrafficFingerprint} from './gateway-traffic-options.ts';
import {gatewayTrafficRuntimeConfiguration,gatewayTrafficRuntimeOptions} from './gateway-traffic-runtime-options.ts';
import {GatewayTrafficRuntime} from './gateway-traffic-runtime.ts';
import {AlpnResponder} from './alpn-responder.ts';
import {createPublicGate,gatewayPublicGateOptions} from './public-gate.ts';
import {VenueContacts} from './venue-contacts.ts';
import {isUuid,isPeerKey,verifyManifest,type GatewayRoute,type HostedStaffRoute} from './manifest.ts';
const root=process.env.GATEWAY_STATE_DIR??'/state',input=process.env.GATEWAY_MANIFEST??'/input/manifest.json',cell=process.env.GATEWAY_CELL_ID??'';
const statusDirectory=process.env.GATEWAY_STATUS_DIR,checkFolder=process.env.GATEWAY_CHALLENGES;
function containsPath(directory:string,path:string):boolean{
 const distance=relative(directory,path);
 return !isAbsolute(distance)&&distance!=='..'&&!distance.startsWith('..'+sep);
}
if(statusDirectory!==undefined&&(!isAbsolute(statusDirectory)||
 [root,...(checkFolder?[checkFolder]:[])].some(directory=>containsPath(directory,statusDirectory)||containsPath(statusDirectory,directory))))
 throw new Error('Invalid gateway status directory');
const trafficOptions=gatewayTrafficOptions(process.env);
const gateOptions=gatewayPublicGateOptions(process.env,trafficOptions!==undefined);
const staff=process.env.GATEWAY_PRODUCTION_STAFF??'0';
if(staff!=='0'&&staff!=='1')throw new Error('invalid_staff_switch');
const guestOnly=gateOptions.production&&staff!=='1';
const allowHostedStaff=process.env.GATEWAY_TEST_CLOUD_HOSTED_TILL==='1';
if(allowHostedStaff&&(trafficOptions||process.env.NODE_ENV==='production'||process.env.CLOUD_VENUE_SERVICE_LEVELS!=='test'||(process.env.CLOUD_TEST_SERVICE_PLANS??'0')!=='0'))
 throw new Error('invalid_hosted_staff_gateway');
const publicCertificates=process.env.GATEWAY_PUBLIC_CERTIFICATES??'/input/public-certs';
const artifactBundle=process.env.GATEWAY_ARTIFACT_BUNDLE;
const certificateRefresh=process.env.GATEWAY_CERTIFICATE_REFRESH??'1';if(!['0','1'].includes(certificateRefresh))throw new Error('Invalid gateway certificate refresh');
if(!isUuid(cell))throw new Error('GATEWAY_CELL_ID required');
gatewayTrafficRuntimeConfiguration(process.env,trafficOptions,cell);
const trust=createPublicKey(await readFile(process.env.GATEWAY_TRUST_KEY??'/input/issuer.pem'));
const wireGuardKeyFile=process.env.GATEWAY_WIREGUARD_KEY??'/input/wireguard.key',botKeyFile=process.env.GATEWAY_BOT_KEY??'/input/bot.key';
const runtimeOptions=await gatewayTrafficRuntimeOptions(process.env,trafficOptions,trust,cell,[wireGuardKeyFile,botKeyFile]);
const trafficRuntime=runtimeOptions?new GatewayTrafficRuntime(runtimeOptions,trust):undefined;
await trafficRuntime?.recover();
const wgKey=(await readFile(wireGuardKeyFile,'utf8')).trim();if(!isPeerKey(wgKey))throw new Error('Invalid WireGuard key');
const subnet=Number(process.env.GATEWAY_SUBNET??0);if(!Number.isInteger(subnet)||subnet<0||subnet>255)throw new Error('Invalid subnet');
const run=(command:string,args:string[])=>execFileSync(command,args,{stdio:['ignore','pipe','pipe'],timeout:5000});
await mkdir(root,{recursive:true,mode:0o700});
async function atomic(name:string,value:string,directory=root,mode=0o600){
 const path=join(directory,name),temporary=path+'.tmp',file=await open(temporary,'w',mode);
 try{if(mode!==0o600)await file.chmod(mode);await file.writeFile(value);await file.sync();}finally{await file.close();}
 await rename(temporary,path);const dir=await open(directory,'r');try{await dir.sync();}finally{await dir.close();}
}
// This process runs in an isolated Linux network namespace. It never edits host interfaces.
try{run('ip',['link','show','wg-cloud']);}catch{run('ip',['link','add','wg-cloud','type','wireguard']);}
run('ip',['address','replace',`10.77.${subnet}.1/24`,'dev','wg-cloud']);run('ip',['link','set','wg-cloud','up']);
run('iptables',['-P','FORWARD','DROP']);
await atomic('wireguard.conf',`[Interface]\nPrivateKey = ${wgKey}\nListenPort = 51820\n`);run('wg',['syncconf','wg-cloud',join(root,'wireguard.conf')]);
const children=new Set<ChildProcess>();let current:ChildProcess|undefined,currentTraffic:string|undefined,lastRoutes='',lastTrafficRoutes='';
let sampleConnections:(()=>Promise<void>)|undefined;
const draining=new WeakSet<ChildProcess>();
const alive=()=>trafficRuntime?!!currentTraffic&&trafficRuntime.pid(currentTraffic)!==undefined:current?.exitCode===null&&current?.signalCode===null;
const trafficError=()=>console.error('gateway.traffic_unavailable');
async function stop(){
 const drained=trafficRuntime?.withdraw().catch(trafficError);
 for(const child of children)child.kill('SIGTERM');current=undefined;currentTraffic=undefined;lastRoutes='';lastTrafficRoutes='';
 await atomic('wireguard.conf',`[Interface]\nPrivateKey = ${wgKey}\nListenPort = 51820\n`);run('wg',['syncconf','wg-cloud',join(root,'wireguard.conf')]);await drained;
}
let stopping=false;for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{stopping=true;void trafficRuntime?.withdraw().catch(trafficError);});
async function apply(routes:GatewayRoute[],hostedStaff?:HostedStaffRoute){
 if(stopping)throw new Error('gateway_start_failed');
 let names:string[]=[];if(certificateRefresh==='1')try{names=await readdir(publicCertificates);}catch(error){if(!(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'))throw error;}
 const certificates=await Promise.all(names.filter(name=>name.endsWith('.pem')).sort().map(async name=>[name,createHash('sha256').update(await readFile(join(publicCertificates,name))).digest('hex')]));
 const envelope=trafficOptions?JSON.parse(await readFile(join(root,'accepted.json'),'utf8')):undefined;
 const retryNames=gateOptions.production&&gateOptions.menu?authority.retryNames.filter(name=>!routes.some(route=>route.publicHostnames.includes(name)||route.staffHostname===name)):[];
 const fingerprint=gatewayTrafficFingerprint(routes,certificates,envelope,hostedStaff)+JSON.stringify(retryNames);if(fingerprint===lastRoutes&&alive())return;
 if(trafficRuntime&&routes.length===0){await stop();return;}
 const processId=trafficOptions?randomUUID():undefined;
 const traffic=trafficOptions?trafficManifestOptions(trafficOptions,envelope,trust,cell,routes,processId!):undefined;
 if(trafficRuntime&&lastTrafficRoutes!==''&&lastTrafficRoutes!==JSON.stringify(routes))await stop();
 if(trafficOptions)await mkdir(trafficOptions.socketDirectory,{recursive:true,mode:0o700});
 await atomic('wireguard.conf',`[Interface]\nPrivateKey = ${wgKey}\nListenPort = 51820\n\n${renderWireGuard(routes)}`);
 run('wg',['syncconf','wg-cloud',join(root,'wireguard.conf')]);
 const limitSocket=busy&&routes.length?join(await realpath('/tmp'),randomUUID()+'.sock'):undefined;
 await atomic('haproxy.cfg',renderHaproxy(routes,{limitSocket,port:443,publicTlsPort:8444,gatePort:8080,certificateDirectory:publicCertificates,traffic,hostedStaff,retryNames,guestOnly,...(process.env.GATEWAY_PROXY_SOURCE?{proxySource:process.env.GATEWAY_PROXY_SOURCE}:{})}));
 run('haproxy',['-c','-f',join(root,'haproxy.cfg')]);
 const previousPid=trafficRuntime&&currentTraffic?trafficRuntime.pid(currentTraffic):current?.pid;
 // The traffic supervisor must retain the predecessor's stats socket through its final sample.
 const args=['-db','-f',join(root,'haproxy.cfg'),...(!trafficRuntime&&alive()&&previousPid?['-sf',String(previousPid)]:[])];
 if(trafficRuntime&&traffic){
  await trafficRuntime.start({manifest:envelope,processId:processId!,startedAt:new Date().toISOString(),predecessorId:currentTraffic??null,socket:traffic.socket,command:'haproxy',args});
  await delay(200);if(trafficRuntime.pid(processId!)===undefined)throw new Error('gateway_start_failed');
  const predecessor=currentTraffic;currentTraffic=processId;lastRoutes=fingerprint;lastTrafficRoutes=JSON.stringify(routes);
  // Drain and country delivery must not hold up the next authenticated withdrawal.
  if(predecessor)void trafficRuntime.finish(predecessor).catch(trafficError);
  return;
 }
 const child=spawn('haproxy',args,{stdio:['ignore','ignore','pipe']});
 if(current&&args.includes('-sf'))draining.add(current);
 children.add(child);
 // Proxy diagnostics may contain customer data. Keep only the exit status.
 child.stderr?.resume();
 child.once('exit',(code,signal)=>{
  children.delete(child);
  if(limitSocket)void unlink(limitSocket).catch(error=>{if(error.code!=='ENOENT')console.error('gateway.guest_socket_cleanup_failed');});
  if(!child.killed&&(!draining.has(child)||signal==='SIGKILL'))console.error(`gateway.proxy_exit code=${code} signal=${signal}`);
 });
 await new Promise<void>((resolve,reject)=>{child.once('error',reject);const timer=setTimeout(resolve,200);child.once('exit',()=>{clearTimeout(timer);reject(new Error('gateway_start_failed'));});});
 current=child;lastRoutes=fingerprint;
 sampleConnections=limitSocket?connectionWarnings(limitSocket,()=>current===child&&alive()&&authority.hasAuthority,
  limit=>reports.record(routes[0]!,undefined,limit)):undefined;
}
const authority=new GatewayAuthority(trust,cell,{persist:async envelope=>{await atomic('accepted.json',JSON.stringify(envelope));await atomic('initialized','1\n');},apply,close:stop,allowHostedStaff});
const challenges=checkFolder?new AlpnResponder({folder:checkFolder,
 routeNames:()=>new Set(!stopping&&alive()?authority.routes.flatMap(route=>[route.staffHostname,...route.publicHostnames]):[]),
}):undefined;
const forwardReports=new GatewayForwardReports(authority,{directory:process.env.GATEWAY_FORWARD_REPORT_DIR,keyFile:process.env.GATEWAY_FORWARD_REPORT_KEY,issuerKey:trust,otherKeyFiles:[wireGuardKeyFile,botKeyFile]});
const contacts=new VenueContacts();let savedContacts:string|undefined;
try{savedContacts=await readFile(join(root,'contacts.json'),'utf8');contacts.load(savedContacts);}
catch(error){if(!(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'))console.error('gateway.contacts_unavailable');}
const reports=busyReports(cell,guestMenuAuthority);
const busy=guestOnly&&process.env.GATEWAY_PROXY_SOURCE?busyServer(()=>authority.routes,reports.record):undefined;
const gate=createPublicGate<GatewayRoute>({contacts,
 ...(busy&&{warn:(route:GatewayRoute,limit:string)=>reports.record(route,undefined,limit)}),
 beginForward:(route,startedAt)=>forwardReports.beginForward(route,startedAt),
 key:await readFile(botKeyFile),ca:process.env.GATEWAY_UPSTREAM_CA?await readFile(process.env.GATEWAY_UPSTREAM_CA):undefined,routes:()=>authority.routes,
 retryName:name=>authority.retryNames.includes(name),...gateOptions});
const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000,connectionsCheckingInterval:1000},gate.handle);server.maxConnections=guestConnections;
await new Promise<void>(resolve=>server.listen(8080,'127.0.0.1',resolve));
if(busy)await new Promise<void>(resolve=>busy.listen(8081,'127.0.0.1',resolve));
// Delivery can wait seconds per child. Authority expiry and withdrawal must keep their own clock.
let trafficPending:Promise<void>|undefined;
const trafficTimer=trafficRuntime?setInterval(()=>{
 void trafficRuntime.expire().catch(trafficError);
 if(!trafficPending)trafficPending=trafficRuntime.tick().catch(trafficError).finally(()=>{trafficPending=undefined;});
},1000):undefined;
trafficTimer?.unref();
try{
await challenges?.listen(gatewayAlpnPort);
let initialized=false;try{const marker=await readFile(join(root,'initialized'),'utf8');if(marker!=='1\n')throw new Error('gateway.cache_unavailable');initialized=true;}catch(error){if(!(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'))throw error;}
try{await authority.restore(JSON.parse(await readFile(join(root,'accepted.json'),'utf8')));}catch(error){if(initialized||!(error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT'))throw new Error('gateway.cache_unavailable');}
let lastInput='',lastBundle='';
if(artifactBundle)try{lastInput=await readFile(join(root,'accepted.json'),'utf8');}catch(error){
 if(!(error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT'))throw error;
}
async function refreshInput(){
 if(!artifactBundle){const text=await readFile(input,'utf8');if(text!==lastInput){await authority.accept(JSON.parse(text));lastInput=text;}return;}
 // An open of the projected bundle binds every part of the publication to one Secret generation.
 const bundle=await readFile(artifactBundle,'utf8');if(bundle===lastBundle)return;
 const {manifest,certificates}=JSON.parse(bundle) as {manifest?:string;certificates:Record<string,string>};
 if(!manifest)return;
 const signed=JSON.parse(manifest),candidate=verifyManifest(signed,trust,cell,Date.now(),Math.max(0,authority.sequence-1));
 if(candidate.sequence===authority.sequence&&manifest!==lastInput){
  // Only a previous failed apply of this exact signed envelope can reuse the sequence.
  const accepted=await readFile(join(root,'accepted.json'),'utf8');
  if(manifest!==accepted)throw new Error('invalid_manifest');
 }
 for(const {venueId,publicHostnames} of candidate.routes){
  const additional=publicHostnames.slice(0,-1);
  for(const name of [undefined,...additional]){
   const key=venueId+certificateSuffix(name);
   if(Object.hasOwn(certificates,key))await atomic(key+'.pem',certificates[key]!,publicCertificates);
  }
  await removeUnusedCertificates(publicCertificates,venueId,additional);
 }
 if(manifest!==lastInput){await authority.accept(signed);lastInput=manifest;}
 lastBundle=bundle;
}
while(!stopping){
 await authority.tick();
 try{await refreshInput();}
 catch(error){if(error instanceof Error&&error.message!=='invalid_manifest')console.error('gateway.refresh_unavailable');}
 if(authority.hasAuthority&&(!alive()||certificateRefresh==='1')){
  try{await apply(authority.routes,authority.hostedStaff);}catch{await stop();console.error('gateway.restart_unavailable');}
 }
 await challenges?.refresh().catch(()=>console.error('gateway.challenges_unavailable'));
 if(alive()&&authority.hasAuthority)void sampleConnections?.();
 void reports.flush();
 await forwardReports.flush(Date.now());
 contacts.keepListed(authority);
 const contactsText=contacts.text;
 if(contactsText!==savedContacts)try{await atomic('contacts.json',contactsText);savedContacts=contactsText;}catch{console.error('gateway.contacts_unavailable');}
 const ready=authority.hasAuthority&&alive(),challengeStatus={ready,challenges:{answerable:challenges?.answerable()??[]}};
 await atomic('status.json',JSON.stringify({sequence:authority.sequence,routes:ready?authority.routes.length:0,...challengeStatus,...gate.stats()}));
 if(statusDirectory){
  try{
   await mkdir(statusDirectory,{recursive:true,mode:0o700});
   await atomic('status.json',JSON.stringify(challengeStatus),statusDirectory,0o640);
  }catch{console.error('gateway.status_unavailable');}
 }
 await delay(1000);
}}finally{
 busy?.close();busy?.closeAllConnections();
 clearInterval(trafficTimer);
 try{await stop();}finally{try{await trafficRuntime?.stop();}finally{server.closeAllConnections();await Promise.all([challenges?.close(),new Promise<void>(resolve=>server.close(()=>resolve()))]);}}
}
