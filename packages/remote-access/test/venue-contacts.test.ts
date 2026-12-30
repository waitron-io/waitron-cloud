import assert from 'node:assert/strict';
import {spawn,type ChildProcess} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {test,type TestContext} from 'node:test';
import {GatewayAuthority} from '../src/authority.ts';
import {signManifest,type GatewayManifest} from '../src/manifest.ts';
import {VenueContacts} from '../src/venue-contacts.ts';

const issuer=generateKeyPairSync('ed25519'),cellId=randomUUID(),sol=randomUUID(),luna=randomUUID();
const route=(venueId:string,name:string,address:string)=>({installationId:randomUUID(),venueId,staffHostname:`staff.${name}.example.test`,publicHostnames:[`${name}.example.test`],address,port:443,peerPublicKey:randomBytes(32).toString('base64')});
const solRoute=route(sol,'sol','10.77.0.2'),lunaRoute=route(luna,'luna','10.77.0.3');
const list=(sequence:number,routes:GatewayManifest['routes'],now=Date.now())=>signManifest({version:1,audience:'waitron-cloud-gateway',cellId,sequence,issuedAt:now,expiresAt:now+60_000,routes},issuer.privateKey,now);
const contact=(name:string|null,phone:string|null)=>({name,phone,takesCollection:true,fromCollection:true});
const both={[sol]:contact('Casa Sol','922 123 456'),[luna]:contact('Casa Luna','922 777 888')};

test('saved names and numbers come back, without entries of the wrong shape',()=>{
 const good=JSON.stringify({...both,[cellId]:{...contact('Casa Mar',null),takesCollection:null}}),contacts=new VenueContacts();
 contacts.load(good);
 assert.equal(contacts.text,good);
 for(const bad of [5,null,[],{},contact('  Casa Sol','922 123 456'),contact('Casa Sol','ring us'),{...contact('Casa Sol',null),name:5},{...contact(null,null),takesCollection:1},{...contact(null,null),takesCollection:undefined},{...contact(null,null),fromCollection:undefined}]){
  const loaded=new VenueContacts();
  loaded.load(JSON.stringify({[sol]:bad,x:contact('Casa Sol',null),[luna]:both[luna]}));
  assert.deepEqual(JSON.parse(loaded.text),{[luna]:both[luna]},JSON.stringify(bad));
 }
});

test('only a list in force drops a venue, even when the list expires between the two looks at it',async()=>{
 let now=Date.now(),expiresAfter=Infinity;
 const start=now,authority=new GatewayAuthority(issuer.publicKey,cellId,{persist:async()=>{},apply:async()=>{},close:async()=>{}},()=>expiresAfter--<=0?start+60_000:now);
 await authority.accept(list(1,[solRoute,lunaRoute],now));
 const contacts=new VenueContacts();
 contacts.load(JSON.stringify(both));
 for(let looks=0;looks<5;looks++){
  expiresAfter=looks;
  contacts.keepListed(authority);
  assert.deepEqual(JSON.parse(contacts.text),both,`expired after ${looks} looks at the clock`);
 }
 expiresAfter=Infinity;
 await authority.accept(list(2,[lunaRoute],now));
 contacts.keepListed(authority);
 assert.deepEqual(Object.keys(JSON.parse(contacts.text)),[luna]);
 await authority.accept(list(3,[],now));
 contacts.keepListed(authority);
 assert.equal(contacts.text,'{}');
});

async function waitFor<T>(read:()=>Promise<T>,milliseconds=10_000):Promise<T>{
 const until=Date.now()+milliseconds;
 for(;;)try{return await read();}catch(error){if(Date.now()>until)throw error;await delay(20);}
}
/** The real gateway program, with stand-ins for the network commands. No box or sharing check can be reached. */
async function program(t:TestContext,saved?:string|'folder',busyPort?:number){
 const root=await mkdtemp(join(tmpdir(),'cloud-contacts-')),state=join(root,busyPort?'guest.state':'state'),bin=join(root,'bin'),file=join(state,'contacts.json'),input=join(root,'manifest.json');
 for(const folder of [state,bin,...(saved==='folder'?[file]:[])])await mkdir(folder);
 if(saved!==undefined&&saved!=='folder')await writeFile(file,saved);
 const system=fileURLToPath(new URL('./fixtures/gateway-system.ts',import.meta.url));
 for(const name of ['ip','iptables','wg','haproxy'])await writeFile(join(bin,name),`#!/bin/sh\nexec '${process.execPath}' '${system}' ${name} "$@"\n`,{mode:0o700});
 await writeFile(join(root,'issuer.pem'),issuer.publicKey.export({type:'spki',format:'pem'}));
 await writeFile(join(root,'wg.key'),randomBytes(32).toString('base64'));await writeFile(join(root,'bot.key'),randomBytes(32));
 const publish=(sequence:number,routes:GatewayManifest['routes'])=>writeFile(input,JSON.stringify(list(sequence,routes)));
 await publish(1,[solRoute,lunaRoute]);
 const free=createServer().listen(0,'127.0.0.1');await once(free,'listening');
 const port=(free.address() as {port:number}).port;free.close();await once(free,'close');
 let output='';
 const gateway:ChildProcess=spawn(process.execPath,['--import',new URL('./fixtures/gateway-machine.ts',import.meta.url).href,fileURLToPath(new URL('../src/gateway-cli.ts',import.meta.url))],{stdio:['ignore','pipe','pipe'],
  env:{...(busyPort?{TEST_BUSY_PORT:String(busyPort),GATEWAY_PROXY_SOURCE:'127.0.0.1'}:{}),PATH:bin+':'+process.env.PATH,NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'1',TEST_GATE_PORT:String(port),GATEWAY_FIXTURE_ROOT:root,GATEWAY_STATE_DIR:state,GATEWAY_MANIFEST:input,GATEWAY_PUBLIC_CERTIFICATES:join(root,'certificates'),GATEWAY_CELL_ID:cellId,GATEWAY_TRUST_KEY:join(root,'issuer.pem'),GATEWAY_WIREGUARD_KEY:join(root,'wg.key'),GATEWAY_BOT_KEY:join(root,'bot.key')}});
 for(const stream of [gateway.stdout!,gateway.stderr!])stream.on('data',chunk=>{output+=chunk;});
 t.after(async()=>{
  const gone=async()=>assert.ok(gateway.exitCode!==null||gateway.signalCode!==null);
  if(gateway.exitCode===null&&gateway.signalCode===null){gateway.kill('SIGTERM');try{await waitFor(gone);}catch{gateway.kill('SIGKILL');await waitFor(gone);}}
  await rm(root,{recursive:true,force:true});
 });
 const status=async()=>JSON.parse(await readFile(join(state,'status.json'),'utf8')) as {ready:boolean;sequence:number};
 const applied=(sequence:number)=>waitFor(async()=>{const now=await status();assert.ok(now.ready&&now.sequence===sequence,output);});
 await applied(1);
 const page=(host='sol.example.test',path='/_order/collect',target=port,method='GET')=>new Promise<string>((resolve,reject)=>{
  request({host:'127.0.0.1',port:target,path,method,headers:{host,accept:'text/html','x-waitron-client-ip':'192.0.2.2','x-waitron-sni':host}},response=>{
   let body='';response.on('data',chunk=>{body+=chunk;}).on('end',()=>resolve(response.statusCode+body)).on('error',reject);
  }).on('error',reject).end();
 });
 return {file,publish,applied,page,proxy:()=>readFile(join(state,'haproxy.cfg'),'utf8'),output:()=>output};
}

test('the gateway program starts with the saved number and forgets a venue its next list leaves out',{timeout:30_000},async t=>{
 const gateway=await program(t,JSON.stringify(both));
 assert.match(await gateway.page(),/^503.*<h1>Casa Sol<\/h1>.*Call 922 123 456/);
 await gateway.publish(2,[lunaRoute]);
 await gateway.applied(2);
 await waitFor(async()=>assert.deepEqual(JSON.parse(await readFile(gateway.file,'utf8')),{[luna]:both[luna]}));
});

for(const [saved,damaged] of [[undefined,false],['{"broken',true],['null',true],['[]',false],['{"x":5}',false]] as const)test(`the gateway program starts without names and numbers when the saved file is ${saved??'missing'}`,{timeout:30_000},async t=>{
 const gateway=await program(t,saved);
 assert.match(await gateway.page(),/^503.*<h1>We can’t take online orders right now\.<\/h1><\/main>/);
 await waitFor(async()=>assert.equal(await readFile(gateway.file,'utf8'),'{}'));
 if(damaged)await waitFor(async()=>assert.match(gateway.output(),/gateway\.contacts_unavailable/));
 else assert.doesNotMatch(gateway.output(),/gateway\.contacts_unavailable/);
});

test('a gateway that cannot save names and numbers says so, tries again and keeps going',{timeout:30_000},async t=>{
 const gateway=await program(t,'folder');
 await waitFor(async()=>assert.ok(gateway.output().split('gateway.contacts_unavailable').length>3,gateway.output()));
 await gateway.publish(2,[]);
 await gateway.applied(2);
 await rm(gateway.file,{recursive:true});
 await waitFor(async()=>assert.equal(await readFile(gateway.file,'utf8'),'{}'));
});

test('the gateway shows the same menu card after withdrawal and after a silent replacement',{timeout:30000},async t=>{
 const gateway=await program(t),printed=route(sol,'v-'+sol,'10.77.0.2');
 await gateway.publish(2,[printed]);await gateway.applied(2);
 await gateway.publish(3,[]);await gateway.applied(3);
 const selectors=async()=>(await gateway.proxy()).split('use_backend public_tls if { req.ssl_sni -m str '+printed.publicHostnames[0]!+' }').length-1;
 assert.equal(await selectors(),1);
 assert.match(await gateway.page(printed.publicHostnames[0]!,'/menu'),/^503.*We can’t open this menu right now/);
 assert.match(await gateway.page(solRoute.publicHostnames[0]!,'/menu'),/^421/);
 await gateway.publish(4,[{...printed,installationId:randomUUID()}]);await gateway.applied(4);
 assert.equal(await selectors(),1);
 assert.match(await gateway.page(printed.publicHostnames[0]!,'/menu'),/^503.*We can’t open this menu right now/);
});

test('the gateway program serves the busy port and reports the guest route on its tick',async t=>{
 const free=createServer().listen(0,'127.0.0.1');await once(free,'listening');
 const port=(free.address() as {port:number}).port;free.close();await once(free,'close');
 const gateway=await program(t,undefined,port);
 assert.match(await gateway.page(solRoute.publicHostnames[0]!,'/',port),/^503.*Too many people/);
 const prefix='/busy/'+[sol,solRoute.installationId,cellId,solRoute.publicHostnames[0]!].join('/')+'/';
 await waitFor(async()=>assert.ok(gateway.output().split('\n').some(line=>line.includes(prefix)&&line.endsWith('Z'))));
 await waitFor(async()=>assert.match(gateway.output(),/\/busy\/.*\/burst-7$/m));
 for(let i=0;i<1200;i++)assert.match(await gateway.page(solRoute.publicHostnames[0]!,'/_order/collect',undefined,'POST'),/^405/);
 assert.match(await gateway.page(solRoute.publicHostnames[0]!),/^429/);
 await waitFor(async()=>assert.match(gateway.output(),/\/busy\/.*\/ordering$/m));
});

test('collection survives restart separately and a missing or invalid number clears it',()=>{
 const contacts=new VenueContacts();
 contacts.load(JSON.stringify(both));
 contacts.setTakesCollection(sol,true,'922 123 456');
 const restored=new VenueContacts();
 restored.load(contacts.text);
 assert.equal(restored.get(sol)?.collectionPhone,'922 123 456');
 assert.equal(restored.get(sol)?.collectionName,'Casa Sol');
 restored.setTakesCollection(sol,true,'922 888 999');
 assert.equal(restored.get(sol)?.collectionPhone,'922 888 999');
 assert.equal(restored.get(sol)?.collectionName,undefined);
 assert.equal(restored.get(sol)?.phone,null);
 assert.deepEqual(restored.get(luna),both[luna]);
 for(const value of ['invalid',undefined]){
  restored.setTakesCollection(sol,true,'922 888 999');
  restored.setTakesCollection(sol,true,value);
  assert.equal(restored.get(sol)?.collectionPhone,null);
 }
 restored.setTakesCollection(sol,true,'922 888 999');
 restored.setTakesCollection(sol,false,null);
 assert.equal(restored.get(sol)?.collectionPhone,null);
 restored.setTakesCollection(sol,true);
 restored.learn(sol,true,Buffer.from(JSON.stringify({venue:{name:'Legacy',phone:'922 333 444'}})));
 assert.deepEqual(restored.get(sol),contact('Legacy','922 333 444'));
});

test('booking contact survives restart without storing private fields or trusting a malformed number',()=>{
 const contacts=new VenueContacts();
 contacts.load(JSON.stringify({[sol]:{...contact('Order','922 000 111'),bookingName:'Book',bookingPhone:'922 000 222',key:'private'},
  [luna]:{...contact(null,null),bookingName:'x'.repeat(201),bookingPhone:'javascript:123456'}}));
 assert.deepEqual(contacts.get(sol),{...contact('Order','922 000 111'),bookingName:'Book',bookingPhone:'922 000 222'});
 assert.deepEqual(contacts.get(luna),{...contact(null,null),bookingPhone:null,bookingName:null});
 assert.doesNotMatch(contacts.text,/private/);
});
