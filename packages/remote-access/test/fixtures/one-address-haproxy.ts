import assert from 'node:assert/strict';
import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer,type Server} from 'node:http';
import {connect,constants,type ClientHttp2Session,type ClientHttp2Stream} from 'node:http2';
import {connect as connectTcp,type LookupFunction} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {test,type TestContext} from 'node:test';
import {connect as connectTls,createServer as createTlsServer} from 'node:tls';
import {guestConnections,renderHaproxy} from '../../src/config.ts';

const hostname='sol.example.test',photo=Buffer.alloc(200*1024,1);
const route={installationId:randomUUID(),venueId:randomUUID(),staffHostname:'staff.sol.example.test',publicHostnames:[hostname],address:'10.77.0.2',port:443,peerPublicKey:Buffer.alloc(32,1).toString('base64')};
const second={...route,installationId:randomUUID(),venueId:randomUUID(),staffHostname:'staff.moon.example.test',publicHostnames:['moon.example.test'],address:'10.77.0.3'};
const withdrawn='v-'+route.venueId+'.example.test',unknown='v-'+randomUUID()+'.example.test';
interface Sent {method?:'GET'|'POST';finish?:boolean}
interface Answer {status:number;type?:string;retryAfter?:string;cache?:string;body:string}

/** A caller as the trusted front reports it, in a PROXY v2 header. The address is 32 hexadecimal digits. */
function throughFront(address:string){
 const socket=connectTcp(8443,'127.0.0.1');socket.on('error',()=>{});
 socket.write(Buffer.concat([Buffer.from('0d0a0d0a000d0a515549540a21210024','hex'),Buffer.from(address,'hex'),Buffer.alloc(16,1),Buffer.from('c35001bb','hex')]));
 return socket;
}

/** The rendered proxy in front of a stand-in gate, which answers once it has the whole request. */
async function start(t:TestContext,front=false,staff=false,metered=false,scaled=false){
 const root=await mkdtemp(join(tmpdir(),'one-address-')),sessions:ClientHttp2Session[]=[],streams:ClientHttp2Stream[]=[];
 let proxy:ChildProcess|undefined;
 const gate:Server=createServer((req,res)=>{req.resume();req.once('end',()=>setTimeout(()=>res.end(req.url==='/photo'?photo:'ok'),20));});
 gate.maxConnections=guestConnections;
 t.after(async()=>{
  for(const session of sessions)session.destroy();
  if(proxy&&proxy.exitCode===null){const gone=new Promise(resolve=>proxy!.once('exit',resolve));proxy.kill('SIGKILL');await gone;}
  gate.closeAllConnections();await new Promise(resolve=>gate.close(resolve));
  await rm(root,{recursive:true,force:true});
 });
 await new Promise<void>(resolve=>gate.listen(8080,'127.0.0.1',resolve));
 const certs=join(root,'certs');await mkdir(certs);
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+hostname,'-addext','subjectAltName=DNS:'+[hostname,withdrawn,unknown,route.staffHostname,second.staffHostname].join(',DNS:'),'-keyout',join(root,'key.pem'),'-out',join(root,'cert.pem')],{stdio:'ignore'});
 const ca=await readFile(join(root,'cert.pem'));
 await writeFile(join(certs,'sol.pem'),Buffer.concat([ca,await readFile(join(root,'key.pem'))]));
 await writeFile(join(root,'haproxy.cfg'),renderHaproxy(staff?[route,second]:[route],{port:8443,publicTlsPort:8444,gatePort:8080,certificateDirectory:certs,guestOnly:!staff,limitSocket:front&&!staff?join(root,'limits.sock'):undefined,...(metered?{traffic:{socket:join(root,'proxy.sock'),operationalSources:['127.0.0.3']}}:{}),retryNames:[withdrawn],...(front?{proxySource:'127.0.0.1'}:{})}).replaceAll('gt 200',scaled?'gt 2':'gt 200').replaceAll('gt 400',scaled?'gt 3':'gt 400').replaceAll(route.address+':443','127.0.0.1:9443').replaceAll(second.address+':443','127.0.0.1:9443'));
 if(staff){
  const venue=createTlsServer({key:await readFile(join(root,'key.pem')),cert:ca},socket=>{
   socket.on('error',()=>{});
   socket.once('data',async()=>{
    for(let i=0;i<14&&!socket.destroyed;i++){socket.write(Buffer.alloc(65536,i));await delay(5000);}
    socket.end();
   });
  });
  await new Promise<void>(resolve=>venue.listen(9443,'127.0.0.1',resolve));
  t.after(()=>{venue.close();});
 }
 proxy=spawn('haproxy',['-db','-f',join(root,'haproxy.cfg')],{stdio:'ignore'});
 const open=(address:string,initialWindowSize=65535)=>{
  // Node passes localAddress on to the socket, though the HTTP/2 options do not declare it.
  const options={ca,localAddress:address,settings:{initialWindowSize},lookup:((_host,wanted,done)=>
   wanted.all?done(null,[{address:'127.0.0.1',family:4}]):done(null,'127.0.0.1',4)) as LookupFunction};
  const session=connect('https://'+hostname+':8443',front&&address.length===32?
   {settings:options.settings,createConnection:()=>connectTls({socket:throughFront(address),ca,servername:hostname,ALPNProtocols:['h2']})}:options);
  session.on('error',()=>{});sessions.push(session);return session;
 };
 const answer=(session:ClientHttp2Session,path:string,{method='GET',finish=true}:Sent={})=>new Promise<Answer>(resolve=>{
  const stream=session.request({':path':path,':method':method,':authority':hostname},{endStream:finish&&method==='GET'});
  const got:Answer={status:0,body:''};streams.push(stream);stream.setEncoding('latin1');
  stream.on('response',headers=>{got.status=headers[':status']??0;got.type=headers['content-type'];got.retryAfter=headers['retry-after'];got.cache=headers['cache-control'];});
  stream.on('error',()=>{});stream.on('close',()=>resolve(got));stream.on('data',text=>{got.body+=text;});
  if(method==='POST')if(finish)stream.end('{}');else stream.write('{');
 });
 const ask=async(...request:Parameters<typeof answer>)=>(await answer(...request)).status;
 const held=()=>new Promise<number>((resolve,reject)=>gate.getConnections((error,count)=>error?reject(error):resolve(count)));
 for(const until=Date.now()+10000;;){
  const session=open('127.0.0.9');
  if(await Promise.race([ask(session,'/ready'),delay(1000,0),new Promise<number>(resolve=>session.once('close',()=>resolve(0)))])===200){session.destroy();break;}
  assert.ok(Date.now()<until,'the proxy must start');await delay(100);
 }
 /** Resolves once the attack holds at least 200 places and has stopped taking more. */
 async function settled(){
  for(let count=0,since=Date.now(),until=since+15000;;await delay(50)){
   const next=await held();if(next!==count){count=next;since=Date.now();}
   if(count>=200&&Date.now()-since>=500)return;
   assert.ok(Date.now()<until,`the attack must hold places, not ${count}`);
  }
 }
 return {open,answer,ask,settled,streams,ca,root};
}

const unfinished={method:'POST',finish:false} as const,network='20010db800000001',mapped='00000000000000000000ffffc00002';
// 110 connections with 5 requests each are more than all the gate's places, even at four a connection.
for(const [name,sent,path,windowSize,attacker,other] of [
 ['requests whose bodies never finish',unfinished,'/order',65535,()=>'127.0.0.2','127.0.0.3'],
 ['answers that are never read',{},'/photo',0,()=>'127.0.0.2','127.0.0.3'],
 ['a different address in one IPv6 /64 network for each connection',unfinished,'/order',65535,(i:number)=>network+i.toString(16).padStart(16,'0'),'20010db8000000020000000000000001'],
 ['an IPv4 address written as IPv6',unfinished,'/order',65535,()=>mapped+'02',mapped+'03'],
] as const)test(`one caller with ${name} leaves another address its menu, read and order, and is served again once it stops`,async t=>{
 const {open,answer,ask,settled,streams}=await start(t,other.length===32);
 const attackers=Array.from({length:110},(_,i)=>open(attacker(i),windowSize));
 for(const session of attackers)for(let n=0;n<5;n++)void ask(session,path,sent);
 await settled();
 const guest=open(other),same=open(attacker(200));
 assert.deepEqual(await Promise.all([ask(guest,'/menu'),ask(guest,'/read'),ask(guest,'/order',{method:'POST'})]),[200,200,200]);
 assert.deepEqual(await answer(same,'/_order/api/orders',{method:'POST'}),
  {status:429,type:'application/json',retryAfter:'1',cache:'no-store',body:'{"error":{"code":"limit.reached","params":{}}}'});
 const page=await answer(same,'/menu');
 assert.deepEqual([page.status,page.type,page.retryAfter,page.body],[429,'text/plain','1','Too Many Requests']);
 for(const stream of streams.slice(0,100))stream.close(constants.NGHTTP2_CANCEL);
 await delay(200);
 for(const session of attackers)session.destroy();
 // All 240 requests of 60 phones, so that a count left more than a little above zero is noticed.
 const phones=Array.from({length:60},(_,i)=>open(attacker(300+i)));
 for(const until=Date.now()+5000;;await delay(100)){
  const refused=(await Promise.all(phones.flatMap(phone=>Array.from({length:4},()=>ask(phone,'/menu'))))).filter(status=>status!==200);
  if(!refused.length)break;
  assert.ok(Date.now()<until,`the address must be served again, not ${refused}`);
 }
});

for(const [name,attacker,other] of [
 ['IPv4 address',()=>'127.0.0.2','127.0.0.3'],
 ['IPv6 network',(i:number)=>network+i.toString(16).padStart(16,'0'),'20010db8000000020000000000000001'],
] as const)test(`one ${name} has 200 connections and leaves another its own`,async t=>{
 const {open,ask}=await start(t,other.length===32);
 const connected=await Promise.all(Array.from({length:210},(_,i)=>new Promise<boolean>(resolve=>{
  const session=open(attacker(i));session.once('connect',()=>resolve(true));session.once('close',()=>resolve(false));
 })));
 assert.equal(connected.filter(Boolean).length,200);
 assert.equal(await ask(open(other),'/menu'),200);
});

test('sixty phones at one address opening a menu with 19 photos in the same instant are all served',async t=>{
 const {open,ask}=await start(t);
 const answers=await Promise.all(Array.from({length:60},async()=>{
  const phone=open('127.0.0.4'),page=await ask(phone,'/menu');
  return [page,...await Promise.all(Array.from({length:19},()=>ask(phone,'/photo')))];
 }));
 assert.deepEqual(answers.flat().filter(status=>status!==200),[]);
 assert.equal(answers.flat().length,1200);
});

for(const staff of [false,true])test('the withdrawn printed name reaches the gate with staff routing '+(staff?'on':'off'),async t=>{
 const {ca}=await start(t,false,staff);
 const accepted=(servername:string)=>new Promise<boolean>(resolve=>{
  const socket=connectTls({host:'127.0.0.1',port:8443,servername,ca});
  socket.once('secureConnect',()=>{resolve(true);socket.destroy();});
  socket.once('error',()=>resolve(false));
 });
 assert.equal(await accepted(withdrawn),true);
 assert.equal(await accepted(route.staffHostname),staff);
 assert.equal(await accepted(unknown),false);
});

for(const [front,metered] of [[false,false],[true,false],[false,true]] as const)
test('staff connections are shared by '+(front?'IPv6 /64 behind the front':metered?'metered IPv4 address':'IPv4 address'),async t=>{
 const {ca}=await start(t,front,true,metered);
 const sockets:ReturnType<typeof connectTls>[]=[];
 t.after(()=>{for(const socket of sockets)socket.destroy();});
 const accepted=(source:number,index:number,servername=route.staffHostname)=>new Promise<boolean>(resolve=>{
  const socket=connectTls({ca,servername,...(front?
   {socket:throughFront('20010db80000000'+source+index.toString(16).padStart(16,'0'))}:
   {host:'127.0.0.1',port:8443,localAddress:'127.0.0.'+source})});
  sockets.push(socket);
  socket.once('secureConnect',()=>resolve(true));
  socket.once('error',()=>resolve(false));
 });
 for(let i=0;i<64;i++)assert.equal(await accepted(2,i),true);
 assert.equal(await accepted(2,64),false,'the 65th connection must not reach the venue');
 assert.equal(await accepted(2,65,second.staffHostname),true,'another venue has its own allowance');
 assert.equal(await accepted(3,0),true);
 if(metered){
  for(let i=1;i<16;i++)assert.equal(await accepted(3,i),true);
  assert.equal(await accepted(4,0),false,'both traffic groups share the venue limit');
 }
 if(!front&&!metered){
  for(let i=1;i<8;i++)assert.equal(await accepted(3,i),true);
  for(let i=0;i<8;i++)assert.equal(await accepted(4,i),true);
  const last=sockets.at(-1)!;
  const started=Date.now();
  assert.equal(await accepted(4,8),false,'a full venue cannot keep a caller waiting indefinitely');
  const elapsed=Date.now()-started;
  t.diagnostic('full venue wait in milliseconds: '+elapsed);
  assert.ok(elapsed>=2800&&elapsed<5000);
  const next=accepted(4,9);
  assert.equal(await Promise.race([next,delay(1500,'waiting')]),'waiting');
  last.destroy();
  assert.equal(await next,true,'a free place admits the waiting connection');
 }
 assert.ok(sockets.slice(0,64).every(socket=>!socket.destroyed));
});

test('the proxy closes incomplete openings and idle sessions while a longer transfer finishes',{timeout:90000},async t=>{
 const {ca}=await start(t,false,true);
 const closed=(socket:ReturnType<typeof connectTcp>)=>new Promise<number>(resolve=>{
  const started=Date.now();
  socket.on('error',()=>{});
  socket.once('close',()=>resolve(Date.now()-started));
  socket.resume();t.after(()=>{socket.destroy();});
 });
 const slow=connectTcp(8443,'127.0.0.1');
 const openings=[closed(slow),closed(connectTcp(8443,'127.0.0.1'))];
 const hello=Buffer.from([22,3,3,4,0,1,0,3,252]);
 let offset=0;
 const timer=setInterval(()=>slow.write(hello.subarray(offset,++offset)),900);
 slow.once('close',()=>clearInterval(timer));
 const open=()=>connectTls({ca,servername:route.staffHostname,host:'127.0.0.1',port:8443});
 const idle=closed(open()),active=open(),blocks:Buffer[]=[];
 active.on('data',data=>blocks.push(data));
 const transfer=closed(active);active.write('backup');
 for(const elapsed of await Promise.all(openings))assert.ok(elapsed>=4700&&elapsed<7000,String(elapsed));
 const elapsed=await idle;assert.ok(elapsed>=59000&&elapsed<66000,String(elapsed));
 assert.ok(await transfer>60000);
 assert.deepEqual(Buffer.concat(blocks),Buffer.concat(Array.from({length:14},(_,i)=>Buffer.alloc(65536,i))));
});

test('a full gateway answers guests separately and leaves the portal and existing guests connected',async t=>{
 const {root,ca}=await start(t,true);
 const many=Array.from({length:64},(_,i)=>({...route,publicHostnames:['v'+i+'.example.test'],staffHostname:'s'+i+'.example.test',address:'10.77.0.'+(i+2)}));
 const full=renderHaproxy(many,{port:8443,publicTlsPort:8444,gatePort:8080,certificateDirectory:join(root,'certs'),guestOnly:true,proxySource:'127.0.0.1'});
 await writeFile(join(root,'full.cfg'),full);execFileSync('haproxy',['-c','-f',join(root,'full.cfg')]);
 const {busyServer}=await import('../../src/public-unavailable.ts');
 const notices:string[]=[];
 const listener=busyServer(()=>[route],r=>notices.push(r.venueId));
 await new Promise<void>(resolve=>listener.listen(8081,'127.0.0.1',resolve));
 t.after(()=>{listener.close();});
 const config=(await readFile('/app/front.cfg','utf8')).replace('ge 400','ge 2').replace('bind :443','bind :7443')
  .replaceAll('127.0.0.1:8443','127.0.0.1:7444').replace('/run/one-host/proxy.pem',join(root,'certs/sol.pem'))
  .replace('account:3000','127.0.0.1:8080').replace('gateway:443','127.0.0.1:8443').replace('gateway:8446','127.0.0.1:8446')
  .replaceAll(' resolvers docker init-addr none','');
 await writeFile(join(root,'front.cfg'),config);
 const front=spawn('haproxy',['-db','-f',join(root,'front.cfg')],{env:{...process.env,CLOUD_HTTPS_HOST:withdrawn},stdio:'inherit'});
 t.after(()=>{front.kill();});
 const open=(servername=hostname,localAddress='127.0.0.2')=>new Promise<ReturnType<typeof connectTls>>((resolve,reject)=>{
  const options={ca,servername,host:'127.0.0.1',localAddress,port:7443};
  const s=connectTls(options,()=>resolve(s));
  s.on('error',reject);t.after(()=>{s.destroy();});
 });
 async function read(s:Awaited<ReturnType<typeof open>>,language='en',path='/',host=hostname,method='GET'){
  s.write(method+' '+path+' HTTP/1.1\r\nHost: '+host+'\r\nAccept-Language: '+language+'\r\nConnection: close\r\n\r\n');
  let reply='';for await(const chunk of s)reply+=chunk;
  return reply;
 }
 for(let i=0;;i++){
  try{assert.match(await read(await open(withdrawn),'en','/',withdrawn),/200 OK/);break;}
  catch(e){if(i===30)throw e;await delay(50);}
 }
 const {readTrafficSocket}=await import('../../src/traffic-socket.ts');
 const active=()=>readTrafficSocket(join(root,'limits.sock'),true);
 const a=await open();
 assert.match(await active(),/key=active .*conn_cur=1\b/);
 const b=await open();
 const check=await read(await open(),'en','/',hostname,'HEAD');
 assert.deepEqual([check.split(' ')[1],notices.length],['429',0]);
 const english=await read(await open());
 assert.match(await active(),/key=active .*conn_cur=2\b/);
 assert.match(english,/503 Service Unavailable/);assert.match(english,/Too many people/);
 assert.match(english,/x-content-type-options: nosniff/i);assert.match(english,/referrer-policy: no-referrer/i);
 assert.match(english,/cache-control: no-store/i);
 assert.match(await read(await open(),'es'),/Hay demasiadas personas/);
 const order=await read(await open(),'en','/_order/api/orders');
 assert.match(order,/429 Too Many Requests/);assert.match(order,/limit.reached/);assert.match(order,/retry-after: 10/i);
 assert.doesNotMatch(await read(await open(),'en','/',unknown),/Too many people/);
 for(const name of [unknown,route.staffHostname]){
  const reply=await open(name).then(s=>read(s,'en','/',name)).catch(()=>'');
  assert.equal(reply,'');
 }
 assert.deepEqual(notices,[route.venueId,route.venueId,route.venueId]);
 const silent=Array.from({length:4},()=>connectTcp({host:'127.0.0.1',localAddress:'127.0.0.8',port:7443,allowHalfOpen:true}));
 for(const socket of silent){
  t.after(()=>{socket.destroy();});
  const tls=connectTls({ca,servername:hostname,socket});tls.on('error',()=>{});
  await new Promise<void>((resolve,reject)=>tls.once('secureConnect',resolve).once('error',reject));
  tls.pause();
 }
 await assert.rejects(open(hostname,'127.0.0.8'));
 await delay(4600);
 assert.match(await read(await open(hostname,'127.0.0.8')),/503 Service Unavailable/);
 const memory=async()=>Number(await readFile('/sys/fs/cgroup/memory.current','utf8'));
 const before=await memory(),held=[];
 for(let i=2;i<=5;i++){
  for(let j=0;j<4;j++)held.push(await open(hostname,'127.0.0.'+i));
  if(i===2)await assert.rejects(open());
 }
 t.diagnostic('Container bytes before and with 16 busy connections: '+before+' '+await memory());
 await assert.rejects(open(hostname,'127.0.0.6'));
 assert.match(await read(await open(withdrawn),'en','/',withdrawn),/200 OK/);
 for(const s of held)s.destroy();
 assert.match(await read(a),/200 OK/);assert.match(await read(b),/200 OK/);
 assert.match(await read(await open()),/200 OK/);
});

test('the first guest turned away reaches the account service without sending guest data',async t=>{
 const {busyReports}=await import('../../src/public-unavailable.ts');
 const reports:string[]=[];
 const account=createServer((req,res)=>{
  reports.push(req.method+' '+req.url);
  res.writeHead(reports.length===1||reports.length===4?503:204).end();
 });
 await new Promise<void>(resolve=>account.listen(3445,'127.0.0.1',resolve));
 t.after(()=>{account.close();});
 const cell=randomUUID(),busy=busyReports(cell,{host:'127.0.0.1',port:3445});
 const now='2026-12-27T23:59:58.000Z';
 busy.record(route,now);busy.record(second,now);
 await busy.flush();await busy.flush();
 busy.record(second,now);await busy.flush();
 const first='POST /busy/'+[route.venueId,route.installationId,cell,hostname,now].join('/');
 assert.deepEqual(reports,[first,first]);
 busy.record(second,'2026-12-28T00:00:00.000Z');await busy.flush();
 assert.equal(reports.length,3);assert.ok(reports[2]!.includes(second.venueId));
 busy.record(route,now,'checks');await busy.flush();
 busy.record(second,now,'menus');await busy.flush();await busy.flush();
 assert.deepEqual(reports.slice(3).sort(),[first+'/checks',first+'/checks','POST /busy/'+[second.venueId,second.installationId,cell,second.publicHostnames[0]!,now,'menus'].join('/')].sort());
});

test('each refusal counts once, with open connections taking precedence over starts',async t=>{
 const {root,open,ask}=await start(t,true,false,false,true);
 const visitor=(i:number)=>open(network+i.toString(16).padStart(16,'0'));
 const first=visitor(1);
 assert.equal(await ask(first,'/menu'),200);
 assert.equal(await ask(visitor(2),'/menu'),200);
 const rejected=(i:number)=>new Promise<boolean>(resolve=>{
  const session=visitor(i);session.once('connect',()=>resolve(false));session.once('close',()=>resolve(true));
 });
 assert.equal(await rejected(3),true);
 assert.equal(await rejected(4),true);
 first.destroy();
 const {readTrafficSocket}=await import('../../src/traffic-socket.ts');
 const table=()=>readTrafficSocket(join(root,'limits.sock'),true);
 await assertEventually();
 async function assertEventually(){
  for(let i=0;i<50;i++){
   if(/key=active .*conn_cur=1\b/.test(await table()))return;
   await delay(20);
  }
  assert.fail(await table());
 }
 assert.equal(await rejected(5),true);
 const counts=await table();
 assert.match(counts,/key=open .*conn_cnt=2\b/);
 assert.match(counts,/key=burst .*conn_cnt=1\b/);
});
