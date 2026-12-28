import assert from 'node:assert/strict';
import {spawn,type ChildProcess} from 'node:child_process';
import {createHash,generateKeyPairSync,randomBytes,randomUUID,X509Certificate} from 'node:crypto';
import {chmod,chown,cp,mkdir,mkdtemp,readFile,readdir,realpath,rm,rmdir,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {connect} from 'node:tls';
import {gatewayAlpnPort} from '../src/config.ts';
import {signManifest,type AcceptedGatewayManifest,type ReportingGatewayManifest} from '../src/manifest.ts';
import {serveTrafficLifetimes} from '../src/traffic-lifetime-transport.ts';
import {verifyTrafficReport} from '../src/traffic-report.ts';
import {challengeCertificate} from './fixtures/challenge-certificate.ts';
import {verifyTrafficLifecycle} from '../src/traffic-lifecycle.ts';

async function waitFor<T>(read:()=>Promise<T>,milliseconds=8000):Promise<T>{
 const until=Date.now()+milliseconds;for(;;){try{return await read();}catch(e){if(Date.now()>until)throw e;await delay(10);}}
}
async function fixture(t:{after:(fn:()=>Promise<void>)=>void;diagnostic:(s:string)=>void},ttl=60000, checks=false){
 const root=await realpath(await mkdtemp('/tmp/gtc-')),state=join(root,'traffic'),reports=join(root,'reports'),stats=join(root,'stats'),country=join(root,'country'),base=join(root,'gateway'),bin=join(root,'bin');
 for(const p of [state,reports,stats,country,base,bin])await mkdir(p,{mode:0o700});await chown(reports,process.geteuid!(),process.getegid!());await chmod(reports,0o2750);
 const issuer=generateKeyPairSync('ed25519'),reporter=generateKeyPairSync('ed25519'),cellId=randomUUID(),input=join(root,'manifest.json');
 const route={installationId:randomUUID(),venueId:randomUUID(),revision:1,staffHostname:'staff.sol.example.test',publicHostnames:['sol.example.test'],address:'10.77.0.2',port:443,peerPublicKey:randomBytes(32).toString('base64')};
 const now=Date.now(),manifest:ReportingGatewayManifest={version:2,audience:'waitron-cloud-gateway',cellId,sequence:1,issuedAt:now,expiresAt:now+ttl,reporter:{gatewayId:randomUUID(),generation:1},routes:[route]};
 const publish=async(value:AcceptedGatewayManifest=manifest)=>{await writeFile(input,JSON.stringify(signManifest(value,issuer.privateKey)));};await publish();
 await writeFile(join(root,'issuer.pem'),issuer.publicKey.export({type:'spki',format:'pem'}));await writeFile(join(root,'reporter.pem'),reporter.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 await writeFile(join(root,'wg.key'),randomBytes(32).toString('base64'));await writeFile(join(root,'bot.key'),randomBytes(32));
 await cp(new URL('../src',import.meta.url),join(root,'src'),{recursive:true});
 await cp(new URL('./fixtures/gateway-system.ts',import.meta.url),join(root,'system.ts'));
 const quote=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'";
 for(const name of ['ip','iptables','wg','haproxy'])await writeFile(join(bin,name),`#!/bin/sh\nexec ${quote(process.execPath)} ${quote(join(root,'system.ts'))} ${name} "$@"\n`,{mode:0o700});
 const env={PATH:bin+':'+process.env.PATH,GATEWAY_FIXTURE_ROOT:root,GATEWAY_STATE_DIR:base,GATEWAY_MANIFEST:input,GATEWAY_PUBLIC_CERTIFICATES:join(root,'public-certificates'),GATEWAY_CELL_ID:cellId,GATEWAY_TRUST_KEY:join(root,'issuer.pem'),GATEWAY_WIREGUARD_KEY:join(root,'wg.key'),GATEWAY_BOT_KEY:join(root,'bot.key'),
  GATEWAY_TRAFFIC_MODE:'test',GATEWAY_TRAFFIC_COUNTRY:'ES',GATEWAY_TRAFFIC_ENVIRONMENT:'test',GATEWAY_TRAFFIC_SOCKET_DIRECTORY:stats,GATEWAY_TRAFFIC_OPERATIONAL_SOURCES:'["127.0.0.2"]',GATEWAY_TRAFFIC_STATE_DIRECTORY:state,GATEWAY_TRAFFIC_REPORTER_KEY:join(root,'reporter.pem'),GATEWAY_TRAFFIC_REPORT_DIRECTORY:reports,GATEWAY_TRAFFIC_LIFETIME_SOCKET:join(country,'life.sock'),GATEWAY_TRAFFIC_READER_GID:String(process.getegid!()),GATEWAY_TRAFFIC_MAX_BYTES:'32768'};
 const checkDirectory=join(root,'checks'),statusDirectory=join(root,'status');await mkdir(checkDirectory,{mode:0o700});
 const status=async()=>JSON.parse(await readFile(join(base,'status.json'),'utf8'));
 const children=async():Promise<Array<{pid:number;processId:string;prepared:boolean;args:string[];at:number}>>=>{try{return (await readFile(join(root,'children'),'utf8')).trim().split('\n').map(s=>JSON.parse(s));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;}};
 let gateway:ChildProcess|undefined,output='',release:()=>void=()=>{},server:Awaited<ReturnType<typeof serveTrafficLifetimes>>|undefined;const lifetimes:unknown[]=[];
 t.after(async()=>{
  release();if(gateway?.exitCode===null&&gateway.signalCode===null){if(!gateway.killed)gateway.kill('SIGTERM');try{await waitFor(async()=>assert.ok(gateway!.exitCode!==null||gateway!.signalCode!==null),10000);}catch{gateway.kill('SIGKILL');await waitFor(async()=>assert.ok(gateway!.signalCode));}}
  try{await server?.close();}finally{for(const c of await children()){t.diagnostic(`owned child PID ${c.pid}`);try{process.kill(c.pid,'SIGKILL');}catch(e){assert.equal((e as NodeJS.ErrnoException).code,'ESRCH');}await waitFor(async()=>assert.throws(()=>process.kill(c.pid,0),/ESRCH/));}await rm(root,{recursive:true,force:true});}
 });
 const launch=(overrides:Record<string,string>={},metered=true)=>{gateway=spawn(process.execPath,[join(root,'src','gateway-cli.ts')],{env:{...(metered?env:Object.fromEntries(Object.entries(env).filter(([name])=>!name.startsWith('GATEWAY_TRAFFIC_')))),...(checks?{GATEWAY_CHALLENGES:checkDirectory,GATEWAY_STATUS_DIR:statusDirectory}:{}),...overrides},stdio:['ignore','pipe','pipe']});t.diagnostic(`owned gateway PID ${gateway.pid}`);gateway.stdout!.on('data',b=>{output+=b;});gateway.stderr!.on('data',b=>{output+=b;});return gateway;};
 const holdCountry=async()=>{
  const gate=new Promise<void>(r=>{release=r;});
  server=await serveTrafficLifetimes({socket:env.GATEWAY_TRAFFIC_LIFETIME_SOCKET,mappings:[{country:'ES',environment:'test',cellId,directory:reports,writerUid:process.geteuid!(),readerGid:process.getegid!()}],store:{async recordLifecycle(_m,e){lifetimes.push(e);await gate;}}});
  return {accepted:()=>waitFor(async()=>assert.ok(lifetimes.length,'country command must receive a signed start')),release:()=>release()};
 };
 const prepared=()=>waitFor(async()=>{const cs=await children();assert.ok(cs.length>0,output);assert.equal(cs[0]!.prepared,true,'command must use durable owned traffic preparation');await readFile(join(root,cs[0]!.processId+'.ready'));return cs[0]!;});
 return {root,state,reports,checkDirectory,statusDirectory,status,manifest,reporter,publish,children,launch,holdCountry,prepared,lifetimes,output:()=>output};
}

test('a route arriving before its custom certificate keeps the printed certificate and installs the new one later',async t=>{
 const f=await fixture(t),route=f.manifest.routes[0]!,custom='menu.example.test';
 route.publicHostnames.unshift(custom);
 await f.publish();
 const manifest=await readFile(join(f.root,'manifest.json'),'utf8'),bundle=join(f.root,'bundle.json');
 const directory=join(f.root,'public-certificates'),printed=join(directory,route.venueId+'.pem');
 const key=route.venueId+'.'+createHash('sha256').update(custom).digest('hex');
 await mkdir(directory);
 await writeFile(printed,'printed');
 await writeFile(bundle,JSON.stringify({manifest,certificates:{}}));
 f.launch({GATEWAY_ARTIFACT_BUNDLE:bundle},false);
 await waitFor(async()=>assert.equal((await f.status()).ready,true,f.output()));
 assert.equal(await readFile(printed,'utf8'),'printed');
 await writeFile(bundle,JSON.stringify({manifest,certificates:{[key]:'custom'}}));
 await waitFor(async()=>assert.equal(await readFile(join(directory,key+'.pem'),'utf8'),'custom'));
 assert.equal(await readFile(printed,'utf8'),'printed');
});

for(const enabled of [false,true])test('production menu gateway '+(enabled?'forwards assigned staff connections when enabled':'keeps the pilot guest-only by default'),async t=>{
 const f=await fixture(t);
 f.launch({NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'1',...(enabled?{GATEWAY_PRODUCTION_STAFF:'1'}:{})},false);
 await waitFor(async()=>assert.equal((await f.status()).ready,true,f.output()));
 const config=await readFile(join(f.root,'gateway','haproxy.cfg'),'utf8');
 assert.match(config,/use_backend public_tls if [^\n]+str sol\.example\.test/);
 if(enabled){
  assert.match(config,/use_backend venue_\w+ if [^\n]+str staff\.sol\.example\.test/);
  assert.match(config,/server venue 10\.77\.0\.2:443 maxconn 80/);
 }else assert.doesNotMatch(config,/staff\.sol\.example\.test|server venue 10\.77\.0\.2/);
});

test('the gateway reports an unexpected proxy death once and stays quiet on replacement and shutdown',async t=>{
 const f=await fixture(t),gateway=f.launch({},false);
 await waitFor(async()=>assert.equal((await f.status()).ready,true,f.output()));
 const first=(await f.children())[0]!;
 const certificates=join(f.root,'public-certificates');await mkdir(certificates);
 await writeFile(join(certificates,'venue.pem'),'replacement public certificate');
 const second=await waitFor(async()=>{const cs=await f.children();assert.equal(cs.length,2,f.output());return cs[1]!;});
 assert.deepEqual(second.args.slice(-2),['-sf',String(first.pid)]);
 process.kill(first.pid,'SIGTERM');
 await waitFor(async()=>assert.throws(()=>process.kill(first.pid,0),/ESRCH/));
 await writeFile(join(certificates,'venue.pem'),'next public certificate');
 const third=await waitFor(async()=>{const cs=await f.children();assert.equal(cs.length,3,f.output());return cs[2]!;});
 assert.deepEqual(third.args.slice(-2),['-sf',String(second.pid)]);
 process.kill(second.pid,'SIGKILL');
 await waitFor(async()=>assert.throws(()=>process.kill(second.pid,0),/ESRCH/));
 process.kill(third.pid,'SIGKILL');
 await waitFor(async()=>assert.equal((await f.children()).length,4,f.output()));
 gateway.kill('SIGTERM');await waitFor(async()=>assert.equal(gateway.exitCode,0,f.output()));
 assert.deepEqual(f.output().split('\n').filter(line=>line.includes('gateway.proxy_exit')),Array(2).fill('gateway.proxy_exit code=null signal=SIGKILL'));
});

test('a mistyped staff switch stops the gateway before starting a proxy',async t=>{
 const f=await fixture(t);
 const gateway=f.launch({NODE_ENV:'production',GATEWAY_PRODUCTION_STAFF:'true'},false);
 await waitFor(async()=>assert.equal(gateway.exitCode,1));
 assert.match(f.output(),/invalid_staff_switch/);
 assert.deepEqual(await f.children(),[]);
});

test('production gateway restores a saved route without staff passthrough',async t=>{
 const f=await fixture(t);
 const gateway=f.launch({NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'1'},false);
 await waitFor(async()=>assert.equal((await f.status()).ready,true,f.output()));
 gateway.kill('SIGTERM');await waitFor(async()=>assert.equal(gateway.exitCode,0,f.output()));
 const saved=JSON.parse(await readFile(join(f.root,'gateway','accepted.json'),'utf8'));
 assert.ok(saved.signature);
 await rm(join(f.root,'manifest.json'));
 await rm(join(f.root,'gateway','status.json'));
 f.launch({NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'0'},false);
 await waitFor(async()=>assert.equal((await f.status()).ready,true,f.output()));
 const config=await readFile(join(f.root,'gateway','haproxy.cfg'),'utf8');
 assert.match(config,/use_backend public_tls if [^\n]+sol\.example\.test/);
 assert.doesNotMatch(config,/staff\.sol\.example\.test|server venue 10\.77\.0\.2/);
});

test('production gateway refuses test metering even with the menu off',async t=>{
 const f=await fixture(t),gateway=f.launch({NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'0'});
 const [code]=await Promise.race([
  new Promise<unknown[]>(resolve=>gateway.once('exit',(...result)=>resolve(result))),
  delay(2000).then(()=>{throw Error('production metering did not stop gateway startup');}),
 ]);
 assert.equal(code,1);
 assert.match(f.output(),/guest_menu_metering_incompatible/);
 assert.deepEqual(await f.children(),[]);
});

// Omitting command consumption leaves no signed lifetime, sample or durable preparation.
test('source-only gateway command prepares its child and periodically exports exact signed bytes',async t=>{
 const f=await fixture(t),held=await f.holdCountry();f.launch();const c=await f.prepared();await held.accepted();held.release();
 const report=await waitFor(async()=>{const names=await readdir(f.reports);assert.ok(names.length);return verifyTrafficReport(JSON.parse(await readFile(join(f.reports,names[0]!), 'utf8')),f.reporter.publicKey);});
 assert.equal(report.processId,c.processId);assert.deepEqual(report.entries.map(e=>[e.ingress,e.egress]),[['10','25'],['10','25']]);assert.equal(report.complete,true);
 assert.equal(verifyTrafficLifecycle(f.lifetimes[0],f.reporter.publicKey).processId,c.processId);
});

// Waiting on the six-second country reply would miss this real signed deadline.
test('gateway command expires its captured child while country delivery is blocked',async t=>{
 const f=await fixture(t,4000),held=await f.holdCountry();f.launch();const c=await f.prepared();await held.accepted();
 await waitFor(async()=>assert.throws(()=>process.kill(c.pid,0),/ESRCH/),Math.max(1,f.manifest.expiresAt+1600-Date.now()));
 assert.ok(Date.now()<=f.manifest.expiresAt+1600,'country delivery cannot postpone signed expiry');held.release();
});

test('gateway command withdraws routes before draining blocked traffic delivery',async t=>{
 const f=await fixture(t),held=await f.holdCountry();f.launch();const c=await f.prepared();await held.accepted();
 await f.publish({...f.manifest,sequence:2,routes:[]});await waitFor(async()=>{
  assert.throws(()=>process.kill(c.pid,0),/ESRCH/);
  const network=(await readFile(join(f.root,'network'),'utf8')).trim().split('\n').map(s=>JSON.parse(s));assert.ok(!network.at(-1).wireguard.includes('[Peer]'));
 },2200);held.release();
});

test('gateway command reloads the same routes with a new signed process and predecessor',async t=>{
 const f=await fixture(t),held=await f.holdCountry();f.launch();const first=await f.prepared();await held.accepted();held.release();await f.publish({...f.manifest,sequence:2});
 const second=await waitFor(async()=>{const cs=await f.children();assert.equal(cs.length,2,f.output());return cs[1]!;});
 const saved=JSON.parse(await readFile(join(f.state,second.processId,'journal','prepared.json'),'utf8'));
 assert.equal(verifyTrafficLifecycle(saved.start,f.reporter.publicKey).predecessorId,first.processId);
 assert.equal(second.args.includes('-sf'),false,'the predecessor statistics socket must survive successor launch');assert.equal(second.args.includes(String(first.pid)),false);
 const end=await waitFor(async()=>{const envelopes=f.lifetimes.map(e=>verifyTrafficLifecycle(e,f.reporter.publicKey));const e=envelopes.find(e=>e.processId===first.processId&&e.kind==='end');assert.ok(e,f.output());return e;});
 await waitFor(async()=>assert.throws(()=>process.kill(first.pid,0),/ESRCH/));assert.doesNotThrow(()=>process.kill(second.pid,0));
 const reports=await waitFor(async()=>{
  const names=(await readdir(f.reports)).filter(n=>n.startsWith(first.processId+'.'));const values=await Promise.all(names.map(async n=>verifyTrafficReport(JSON.parse(await readFile(join(f.reports,n),'utf8')),f.reporter.publicKey)));
  assert.equal(values.length,end.finalSequence);return values;
 });
 assert.ok(reports.every(r=>r.complete));assert.equal(reports.at(-1)!.until,end.endedAt);
 assert.equal(reports.flatMap(r=>r.entries).reduce((sum,e)=>sum+BigInt(e.ingress)+BigInt(e.egress),0n),140n);
});

// Awaiting graceful drain in authority.apply would delay an authenticated route removal by five seconds.
test('gateway command processes route withdrawal while predecessor quiescence is still draining',async t=>{
 const f=await fixture(t),held=await f.holdCountry();await writeFile(join(f.root,'hold-drain'),'active');f.launch();const first=await f.prepared();await held.accepted();held.release();await f.publish({...f.manifest,sequence:2});
 const second=await waitFor(async()=>{const cs=await f.children();assert.equal(cs.length,2,f.output());assert.ok((await readFile(join(f.root,'paused'),'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '';})).includes(first.processId),'predecessor must enter controlled quiescence after successor launch');return cs[1]!;});
 await f.publish({...f.manifest,sequence:3,routes:[]});await waitFor(async()=>{
  for(const c of [first,second])assert.throws(()=>process.kill(c.pid,0),/ESRCH/);
  const network=(await readFile(join(f.root,'network'),'utf8')).trim().split('\n').map(s=>JSON.parse(s));assert.ok(!network.at(-1).wireguard.includes('[Peer]'));
 },2200);
 const endPath=join(f.state,first.processId,'journal','end.json');await assert.rejects(readFile(endPath),/ENOENT/);
});

test('gateway command independently expires a draining predecessor while retaining its live successor',async t=>{
 const f=await fixture(t,5000),held=await f.holdCountry();await writeFile(join(f.root,'hold-drain'),'active');f.launch();const first=await f.prepared();await held.accepted();held.release();await f.publish({...f.manifest,sequence:2,expiresAt:f.manifest.expiresAt+60000});
 const second=await waitFor(async()=>{const cs=await f.children();assert.equal(cs.length,2,f.output());assert.ok((await readFile(join(f.root,'paused'),'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '';})).includes(first.processId),'predecessor must enter controlled quiescence after successor launch');return cs[1]!;});
 await waitFor(async()=>assert.throws(()=>process.kill(first.pid,0),/ESRCH/),Math.max(1,f.manifest.expiresAt+1600-Date.now()));
 assert.ok(Date.now()<=f.manifest.expiresAt+1600);assert.doesNotThrow(()=>process.kill(second.pid,0));await assert.rejects(readFile(join(f.state,first.processId,'journal','end.json')),/ENOENT/);
});

test('gateway command withdraws a changed route before its replacement waits on delivery',async t=>{
 const f=await fixture(t),held=await f.holdCountry();f.launch();const first=await f.prepared();await held.accepted();
 await f.publish({...f.manifest,sequence:2,routes:[{...f.manifest.routes[0]!,revision:2}]});
 await waitFor(async()=>assert.throws(()=>process.kill(first.pid,0),/ESRCH/),2200);held.release();
 await waitFor(async()=>assert.equal((await f.children()).length,2,f.output()));
});

test('gateway signal withdraws the child immediately and then drains pending delivery',async t=>{
 const f=await fixture(t),held=await f.holdCountry(),gateway=f.launch(),c=await f.prepared();await held.accepted();gateway.kill('SIGTERM');
 await waitFor(async()=>assert.throws(()=>process.kill(c.pid,0),/ESRCH/),1000);assert.equal(gateway.exitCode,null);assert.equal(gateway.signalCode,null);
 held.release();await waitFor(async()=>assert.equal(gateway.exitCode,0),8000);
});

test('gateway signal cancels a reload queued behind country delivery',async t=>{
 const f=await fixture(t),held=await f.holdCountry(),gateway=f.launch(),c=await f.prepared();await held.accepted();
 await f.publish({...f.manifest,sequence:2});await waitFor(async()=>{
  const config=await readFile(join(f.root,'gateway','haproxy.cfg'),'utf8');assert.ok(config.includes('stats socket '));assert.ok(!config.includes(c.processId));
 });
 await delay(200);gateway.kill('SIGTERM');await waitFor(async()=>assert.throws(()=>process.kill(c.pid,0),/ESRCH/),1000);
 held.release();await waitFor(async()=>assert.equal(gateway.exitCode,0),8000);assert.equal((await f.children()).length,1,'withdrawn queued reload cannot spawn after signal');
});

test('gateway expires the predecessor while authority processing waits on a queued reload',async t=>{
 const f=await fixture(t,4000),held=await f.holdCountry();f.launch();const c=await f.prepared();await held.accepted();
 await f.publish({...f.manifest,sequence:2,expiresAt:f.manifest.expiresAt+60000});
 await waitFor(async()=>{const config=await readFile(join(f.root,'gateway','haproxy.cfg'),'utf8');assert.ok(!config.includes(c.processId));});
 await waitFor(async()=>assert.throws(()=>process.kill(c.pid,0),/ESRCH/),Math.max(1,f.manifest.expiresAt+1600-Date.now()));
 assert.ok(Date.now()<=f.manifest.expiresAt+1600);held.release();
 await waitFor(async()=>assert.equal((await f.children()).length,2,f.output()));
});


test('default certificate refresh starts one successor under the same signed manifest',async t=>{
 const f=await fixture(t),certificates=join(f.root,'public-certificates');await mkdir(certificates);await writeFile(join(certificates,'venue.pem'),'first public certificate');
 const held=await f.holdCountry(),gateway=f.launch(),first=await f.prepared();await held.accepted();held.release();
 await writeFile(join(certificates,'venue.pem'),'replacement public certificate');
 const second=await waitFor(async()=>{const children=await f.children();assert.equal(children.length,2,f.output());await readFile(join(f.root,children[1]!.processId+'.ready'));return children[1]!;});
 const start=async(id:string)=>verifyTrafficLifecycle(JSON.parse(await readFile(join(f.state,id,'journal','prepared.json'),'utf8')).start,f.reporter.publicKey);
 const a=await start(first.processId),b=await start(second.processId);assert.equal(b.manifestDigest,a.manifestDigest);assert.equal(b.predecessorId,first.processId);
 gateway.kill('SIGTERM');await waitFor(async()=>assert.equal(gateway.exitCode,0),10000);assert.equal((await f.children()).length,2);
});

test('publishing a check updates status without starting HAProxy or a traffic lifetime', async t => {
 const f=await fixture(t,60_000,true),held=await f.holdCountry(),gateway=f.launch();
 await f.prepared();await held.accepted();held.release();
 const route=f.manifest.routes[0]!.staffHostname;
 const check=await challengeCertificate(route);
 for(const entry of [check,await challengeCertificate('unrouted.example.test')]) {
  await writeFile(join(f.checkDirectory,entry.hostname+'.json'),JSON.stringify(entry));
 }
 await waitFor(async()=>assert.deepEqual((await f.status()).challenges?.answerable,[route]),3000);
 await waitFor(async()=>assert.deepEqual(JSON.parse(await readFile(join(f.statusDirectory,'status.json'),'utf8')),
  {ready:true,challenges:{answerable:[route]}}),3000);
 assert.deepEqual(await readdir(f.statusDirectory),['status.json']);
 assert.equal((await stat(join(f.statusDirectory,'status.json'))).mode&0o777,0o640);
 const presented=await new Promise<string>((resolve,reject)=>{
  const socket=connect({host:'127.0.0.1',port:gatewayAlpnPort,servername:route,ALPNProtocols:['acme-tls/1'],rejectUnauthorized:false});
  socket.setTimeout(2000,()=>socket.destroy(new Error('gateway certificate check timed out')));
  socket.once('error',reject);
  socket.once('secureConnect',()=>{resolve(socket.getPeerCertificate().fingerprint256);socket.end();});
 });
 assert.equal(presented,new X509Certificate(check.certificate).fingerprint256);
 assert.equal((await f.children()).length,1);
 assert.deepEqual(f.lifetimes.map(e=>verifyTrafficLifecycle(e,f.reporter.publicKey).kind),['start']);
 await f.publish({...f.manifest,sequence:2,routes:[]});
 await waitFor(async()=>{
  const status=await f.status();assert.equal(status.ready,false);
  assert.deepEqual(status.challenges.answerable,[]);
 });
 gateway.kill('SIGTERM');await waitFor(async()=>assert.equal(gateway.exitCode,0));
});

test('the gateway answers no checks with no explicit private directory', async t => {
 const f=await fixture(t),held=await f.holdCountry();
 const route=f.manifest.routes[0]!.staffHostname;
 await writeFile(join(f.checkDirectory,route+'.json'),JSON.stringify(await challengeCertificate(route)));
 f.launch();await f.prepared();await held.accepted();held.release();
 await waitFor(async()=>{
  const status=await f.status();assert.equal(status.ready,true);
  assert.deepEqual(status.challenges?.answerable,[]);
 },3000);
});

test('a failed certificate-status write leaves the gateway serving its routes',async t=>{
 const f=await fixture(t,60_000,true),held=await f.holdCountry(),blocked=join(f.statusDirectory,'status.json.tmp');
 const gateway=f.launch();await f.prepared();await held.accepted();held.release();
 await waitFor(async()=>assert.equal(JSON.parse(await readFile(join(f.statusDirectory,'status.json'),'utf8')).ready,true));
 await mkdir(blocked);
 await waitFor(async()=>assert.match(f.output(),/EISDIR|gateway\.status_unavailable/));
 assert.match(f.output(),/gateway\.status_unavailable/);
 assert.equal(gateway.exitCode,null);
 const status=join(f.statusDirectory,'status.json');
 await rm(status);
 await f.publish({...f.manifest,sequence:2});
 await waitFor(async()=>assert.deepEqual(await f.status().then(value=>[value.sequence,value.ready]),[2,true]));
 await assert.rejects(readFile(status),{code:'ENOENT'});
 await rmdir(blocked);
 await waitFor(async()=>assert.equal(JSON.parse(await readFile(status,'utf8')).ready,true));
});

test('a certificate-status path cannot alias the gateway state directory',async t=>{
 const f=await fixture(t,60_000,true),gateway=f.launch({GATEWAY_STATUS_DIR:join(f.root,'gateway')+'/.'});
 await waitFor(async()=>assert.equal(gateway.exitCode,1),3000);
 assert.match(f.output(),/Invalid gateway status directory/);
});


test('changing just the signed hosted till replaces its proxy destination and withdrawal removes it',async t=>{
 const f=await fixture(t),{reporter:_reporter,routes,...envelope}=f.manifest;
 const base={...envelope,routes:routes.map(({revision:_revision,...route})=>route)};
 const venueId='00000000-0000-4000-8000-000000000115';
 const hostedStaff={venueId,hostname:`staff-v-${venueId}.example.test`,address:'10.80.115.2',port:8443 as const};
 await f.publish({...base,version:1});
 f.launch({CLOUD_VENUE_SERVICE_LEVELS:'test',GATEWAY_TEST_CLOUD_HOSTED_TILL:'1'},false);
 const applied=async(sequence:number)=>waitFor(async()=>{
  const view=await f.status();assert.equal(view.ready,true,f.output());assert.equal(view.sequence,sequence,'gateway did not apply the signed list');
  return readFile(join(f.root,'gateway','haproxy.cfg'),'utf8');
 });
 const initial=await applied(1);assert.doesNotMatch(initial,/backend hosted_staff/);
 await f.publish({...base,version:3,sequence:2,hostedStaff});
 assert.match(await applied(2),/server till 10\.80\.115\.2:8443/);
 await f.publish({...base,version:3,sequence:3,hostedStaff:{...hostedStaff,address:'10.80.115.3'}});
 const changed=await applied(3);assert.match(changed,/server till 10\.80\.115\.3:8443/);assert.doesNotMatch(changed,/10\.80\.115\.2:8443/);
 await f.publish({...base,version:1,sequence:4});
 assert.doesNotMatch(await applied(4),/backend hosted_staff|10\.80\.115\./);
});
