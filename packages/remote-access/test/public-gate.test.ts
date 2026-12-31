import assert from 'node:assert/strict';
import {test,mock,type TestContext} from 'node:test';
import {createServer,request} from 'node:http';
import {IncomingMessage,type RequestListener,type ServerResponse} from 'node:http';
import {connect,Socket} from 'node:net';
import {EventEmitter,once} from 'node:events';
import {createServer as httpsServer} from 'node:https';
import https from 'node:https';
import {syncBuiltinESMExports} from 'node:module';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {setTimeout as delay} from 'node:timers/promises';
import {createPublicGate,gatewayGuestMenu,gatewayPublicGateOptions,type PublicGateOptions,type PublicGateRoute} from '../src/public-gate.ts';
const host='sol.example.test';
const venueId='30000000-0000-4000-8000-000000000012';
type SignedRoute=PublicGateRoute&{venueId:string;installationId:string};
for(const outcome of ['403','429','network','worker','challenge','success'])test(`served challenge script recovers from ${outcome}`,async()=>{
 const f=await fixture();try{
  const script=await(await f.send('/_cloud/challenge.js')).text();
  const paragraph={textContent:'Please wait a moment. / Espera un momento.',
  get innerHTML(){return this.markup;},
  set innerHTML(value:string){this.markup=value;this.textContent=value.replace(/<[^>]*>/g,'');},
  markup:'Please wait a moment. / Espera un momento.',
 };
  const redirects:string[]=[],requests:{path:string;init?:RequestInit}[]=[],errors:unknown[]=[];
  let browserWorker:{onmessage?:({data}:{data:unknown})=>Promise<void>;onerror?:()=>void;terminate:()=>void};
  let terminated=false;
  const proof={challenge:'browser-proof',nonce:42};
  await runInNewContext(script,{
   AbortController,setTimeout,clearTimeout,
   document:{querySelector:()=>paragraph},location:{replace:(path:string)=>redirects.push(path)},
   Worker:class {
    constructor(path:string){assert.equal(path,'/_cloud/worker.js');browserWorker=this;}
    postMessage(){}
    terminate(){terminated=true;}
   },
   fetch:async(path:string,init?:RequestInit)=>{
    requests.push({path,init});
    if(path==='/_cloud/challenge'){
     if(outcome==='challenge')throw new Error('offline');
     return Response.json({challenge:'browser-proof',difficulty:8});
    }
    assert.equal(path,'/_cloud/solve');
    if(outcome==='network')throw new Error('offline');
    return new Response(null,{status:outcome==='403'?403:outcome==='429'?429:204});
   },
  });
  if(outcome==='worker')browserWorker!.onerror?.();
  else if(outcome!=='challenge')await browserWorker!.onmessage!({data:proof}).catch(error=>errors.push(error));
  if(outcome==='success'){
   assert.deepEqual(redirects,['/public/availability']);
   assert.equal(paragraph.textContent,'Please wait a moment. / Espera un momento.');
  }else{
   if(outcome==='worker'){
    assert.equal(paragraph.textContent,'This browser check could not finish. Try another browser, update it and check that JavaScript is allowed. / No se pudo completar la comprobación. Prueba con otro navegador, actualízalo y comprueba que JavaScript esté permitido.');
    assert.match(paragraph.innerHTML,/<span lang="es">No se pudo completar la comprobación\./);
   }else{
    assert.equal(paragraph.textContent,'Please reload to try again. / Vuelve a cargar para intentarlo de nuevo.');
    assert.match(paragraph.innerHTML,/<span lang="es">Vuelve a cargar para intentarlo de nuevo\.<\/span>/,'the reload message must preserve Spanish pronunciation');
   }
   assert.deepEqual(redirects,[]);
  }
  assert.deepEqual(errors,[],'browser event handlers must contain request failures');
  assert.equal(requests.length,outcome==='worker'||outcome==='challenge'?1:2);
  if(requests.length===2){
   assert.equal(terminated,true);
   assert.equal(requests[1]!.init!.method,'POST');
   assert.equal(new Headers(requests[1]!.init!.headers).get('content-type'),'application/json');
   assert.deepEqual(JSON.parse(requests[1]!.init!.body as string),proof);
  }
 }finally{await f.close();}
});
async function fixture(beginForward?:(route:Readonly<{publicHostnames:string[];staffHostname:string;address:string;port:number}>,startedAt:number)=>((category:string|null,observedAt:number)=>void)|undefined,
 liveMenu?:{warn?:PublicGateOptions<SignedRoute>["warn"];collectionLimit?:number;retryName?:(host:string)=>boolean;authorize?:NonNullable<PublicGateOptions<SignedRoute>['menu']>['authorize'];match?:NonNullable<PublicGateOptions['menu']>['match'];respond:RequestListener;systemClock?:boolean;additionalRoutes?:SignedRoute[];installationId?:string;gatewayEnv?:NodeJS.ProcessEnv;gateKey?:Buffer}){
 let routed=true,installationId=liveMenu?.installationId??'first-box';
 let now=Date.now(),available=true,disconnect=false,failureStatus=503,mode='normal';
 let start:()=>void=()=>{};const started=new Promise<void>(resolve=>{start=resolve;});
 const root=await mkdtemp(join(tmpdir(),'cloud-gate-pki-'));
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=staff.sol.example.test','-addext','subjectAltName=DNS:staff.sol.example.test,DNS:staff.luna.example.test','-keyout',join(root,'key.pem'),'-out',join(root,'cert.pem')],{stdio:'ignore'});
 const key=await readFile(join(root,'key.pem')),certificate=await readFile(join(root,'cert.pem'));await rm(root,{recursive:true});
 let upstream=0;let headers:Record<string,unknown>={};
 const venue=httpsServer({key,cert:certificate},(req,res)=>{upstream++;headers=req.headers;start();if(liveMenu&&req.url!=='/public/availability'){liveMenu.respond(req,res);return;}if(mode==='timeout'||mode==='cancel')return;if(mode==='limit'){res.end('x'.repeat(65537));return;}if(mode==='partial'){res.writeHead(200,{'Content-Length':'50'});res.write('partial');setImmediate(()=>res.destroy());return;}if(!available){if(disconnect){req.socket.destroy();return;}res.statusCode=failureStatus;res.end('internal failure at staff.sol.example.test: database offline');return;}res.setHeader('Set-Cookie','staff=private');res.end('available');});await new Promise<void>(r=>venue.listen(0,'127.0.0.1',r));const address=venue.address();assert.ok(address&&typeof address!=='string');
 const gatewayOptions=liveMenu?.gatewayEnv&&gatewayPublicGateOptions(liveMenu.gatewayEnv,false);
 const gate=createPublicGate({warn:liveMenu?.warn,collectionLimit:liveMenu?.collectionLimit,retryName:liveMenu?.retryName,production:!!liveMenu?.retryName,key:liveMenu?.gateKey??randomBytes(32),now:liveMenu?.systemClock?undefined:()=>now,difficulty:8,ca:certificate,beginForward,menu:gatewayOptions?(gatewayOptions.menu&&{...gatewayOptions.menu,port:address.port}):liveMenu&&{port:address.port,match:liveMenu.match??(path=>path==='/'||path==='/synthetic-menu'||path==='/synthetic-menu/es'?'page':path==='/synthetic-menu/abc.jpg'?'asset':undefined),authorize:liveMenu.authorize??(async()=>true)},routes:()=>routed?[{venueId,installationId,publicHostnames:[host],staffHostname:'staff.sol.example.test',address:'127.0.0.1',get port(){if(mode==='internal')throw 'secret construction failure';return liveMenu&&!gatewayOptions?1:address.port;}},...liveMenu?.additionalRoutes??[]]:[],...gatewayOptions&&{production:gatewayOptions.production}});
 const server=createServer(gate.handle);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const bound=server.address();assert.ok(bound&&typeof bound!=='string');
 const send=(path='/public/availability',extra:Record<string,string>={},method='GET',body?:string)=>new Promise<Response>((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port:bound.port,path,method,headers:{host,'x-waitron-client-ip':'192.0.2.2','x-waitron-sni':host,...extra}},res=>{const chunks:Buffer[]=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);res.on('end',()=>{const headers=new Headers();for(const [key,value]of Object.entries(res.headers)){if(Array.isArray(value))for(const v of value)headers.append(key,v);else if(value)headers.set(key,value);}resolve(new Response(res.statusCode===204?null:Buffer.concat(chunks),{status:res.statusCode!,headers}));});});req.on('error',reject);req.end(body);
 });
 return {send,gate,started,bound,withdraw:()=>{routed=false;},replaceBox:()=>{routed=true;installationId='second-box';},setMode:(value:string)=>{mode=value;},advance:(ms:number)=>{now+=ms;},unavailable:(dropConnection=false,status=503)=>{available=false;disconnect=dropConnection;failureStatus=status;},recover:()=>{available=true;},count:()=>upstream,headers:()=>headers,async close(){server.closeAllConnections();venue.closeAllConnections();await Promise.all([new Promise<void>(r=>server.close(()=>r())),new Promise<void>(r=>venue.close(()=>r()))]);}};
}
function solve(challenge:string,bits:number){for(let n=0;;n++){const hash=createHash('sha256').update(`${challenge}:${n}`).digest();if(hash.readUInt32BE(0)<2**(32-bits))return n;}}

async function accessCookie(f:Awaited<ReturnType<typeof fixture>>){
 const challenge=await(await f.send('/_cloud/challenge')).json() as {challenge:string;difficulty:number};
 const reply=await f.send('/_cloud/solve',{'content-type':'application/json'},'POST',JSON.stringify({challenge:challenge.challenge,nonce:solve(challenge.challenge,challenge.difficulty)}));
 assert.equal(reply.status,204);return reply.headers.get('set-cookie')!.split(';')[0]!;
}

for(const status of [201,302,403,404,503])test(`completed_http_is_not_transport: ${status}`,async()=>{
 const calls:unknown[][]=[];let begins=0;
 const f=await fixture((route,startedAt)=>{begins++;assert.equal(route.publicHostnames[0]!,host);assert.ok(Number.isSafeInteger(startedAt));return (...args)=>{calls.push(args);};});
 try{
  const cookie=await accessCookie(f);f.unavailable(false,status);
  const response=await f.send('/public/availability',{cookie,accept:'application/json'});
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'venue_unavailable'});
  assert.equal(begins,1);assert.equal(calls.length,1);assert.equal(calls[0]!.length,2);
  assert.equal(calls[0]![0],'upstream_non_200');assert.ok(Number.isSafeInteger(calls[0]![1]));
  assert.equal(f.gate.stats().forwarded,1);assert.equal(f.gate.stats().unavailable,1);assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});

for(const [mode,category] of [['timeout','upstream_timeout'],['limit','upstream_response_limit'],['disconnect','upstream_transport'],['partial','upstream_transport'],['internal','forward_internal']] as const)test(`timeout_limit_transport_internal_are_distinct: ${mode}`,async()=>{
 const calls:unknown[][]=[];const f=await fixture(()=> (...args)=>{calls.push(args);});
 try{
  const cookie=await accessCookie(f);f.setMode(mode);if(mode==='disconnect')f.unavailable(true);
  const response=await f.send('/public/availability',{cookie,accept:'text/html','accept-language':'es'});
  const body=await response.text();assert.equal(response.status,503);assert.match(body,/<h1>Local no disponible<\/h1>/);
  assert.doesNotMatch(body,/secret|staff\.sol|internal failure|127\.0|partial/);
  assert.equal(calls.length,1);assert.deepEqual(calls[0]!.slice(0,1),[category]);assert.equal(calls[0]!.length,2);
  assert.equal(f.gate.stats().unavailable,1);assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});

test('cancel_and_local_refusals_emit_nothing',async()=>{
 let begins=0;const calls:unknown[][]=[];const f=await fixture(()=>{begins++;return (...args)=>{calls.push(args);};});
 try{
  for(const [path,status,headers] of [['/public/availability',421,{'x-waitron-sni':'unknown.example.test'}],['/private',404,{}],['/public/availability',403,{}]] as const)assert.equal((await f.send(path,headers)).status,status);
  assert.equal(begins,0);assert.deepEqual(calls,[]);
  const cookie=await accessCookie(f);f.setMode('cancel');
  const req=request({host:'127.0.0.1',port:f.bound.port,path:'/public/availability',headers:{host,'x-waitron-sni':host,'x-waitron-client-ip':'192.0.2.2',cookie}});
  req.on('error',()=>{});req.end();await f.started;req.destroy();
  for(let i=0;i<100&&f.gate.stats().active;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(begins,1);assert.deepEqual(calls,[]);assert.equal(f.gate.stats().active,0);
  assert.equal(f.gate.stats().unavailable,1,'cancellation keeps the existing unavailable counter');
 }finally{await f.close();}
});

for(const phase of ['begin','complete'])test(`observer_throw_does_not_change_public_reply: ${phase}`,async()=>{
 let invocations=0;const f=await fixture(()=>{if(phase==='begin'){invocations++;throw 'private observer failure';}return ()=>{invocations++;throw new Error('private observer failure');};});
 try{
  const cookie=await accessCookie(f);
  assert.equal((await f.send('/public/availability',{cookie})).status,200);
  f.unavailable();const response=await f.send('/public/availability',{cookie,accept:'application/json'});
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'venue_unavailable'});
  assert.equal(f.gate.stats().forwarded,2);assert.equal(f.gate.stats().unavailable,1);assert.equal(f.gate.stats().active,0);assert.equal(invocations,2);
 }finally{await f.close();}
});

for(const phase of ['begin','complete'])test(`observer_rejection_does_not_escape: ${phase}`,async()=>{
 let invocations=0;const f=await fixture(()=>{
  if(phase==='begin'){invocations++;return Promise.reject(new Error('private asynchronous begin')) as unknown as undefined;}
  return async()=>{invocations++;throw new Error('private asynchronous completion');};
 });
 try{
  const cookie=await accessCookie(f);
  assert.equal((await f.send('/public/availability',{cookie})).status,200);
  f.unavailable();const response=await f.send('/public/availability',{cookie,accept:'application/json'});
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'venue_unavailable'});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(invocations,2);
  assert.equal(f.gate.stats().forwarded,2);assert.equal(f.gate.stats().unavailable,1);assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});

test('private_payload_never_escapes and successful completion reports null exactly once',async()=>{
 const calls:unknown[][]=[];const f=await fixture(()=> (...args)=>{calls.push(args);});
 try{
  const cookie=await accessCookie(f);f.unavailable();
  const refused=await f.send('/public/availability',{cookie,authorization:'Bearer PRIVATE-CANARY',accept:'text/html'});
  assert.equal(refused.status,503);assert.doesNotMatch(await refused.text(),/staff\.sol|database offline|PRIVATE-CANARY/);
  f.recover();const recovered=await f.send('/public/availability',{cookie,authorization:'Bearer PRIVATE-CANARY'});
  assert.equal(recovered.status,200);assert.equal(await recovered.text(),'available');assert.equal(recovered.headers.get('set-cookie'),null);
  assert.equal(f.headers().authorization,undefined);assert.equal(f.headers().cookie,undefined);
  assert.equal(calls.length,2);assert.deepEqual(calls.map(args=>args[0]),['upstream_non_200',null]);
  assert.ok(calls.every(args=>args.length===2&&Number.isSafeInteger(args[1])));
  assert.doesNotMatch(JSON.stringify(calls),/staff\.sol|127\.0|database offline|PRIVATE-CANARY|headers|body|path/);
  assert.equal(f.gate.stats().unavailable,1);assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});

test('a synchronous visitor reply failure cannot complete one attempt twice',async()=>{
 const calls:unknown[][]=[];const f=await fixture(()=> (...args)=>{calls.push(args);});
 try{
  const cookie=await accessCookie(f);const response=new EventEmitter();let writes=0;
  const ended=new Promise<void>(resolve=>Object.assign(response,{
   writableEnded:false,headersSent:false,
   writeHead(){if(++writes===1)throw new Error('visitor response failure');},end(){resolve();},
  }));
  const req=new IncomingMessage(new Socket());
  Object.assign(req,{headers:{host,'x-waitron-sni':host,'x-waitron-client-ip':'192.0.2.2',cookie},url:'/public/availability',method:'GET'});
  f.gate.handle(req,response as ServerResponse);
  await ended;assert.equal(writes,2);assert.equal(calls.length,1);assert.equal(calls[0]![0],null);
  assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});

test('missing upstream status is an internal failure, never an application refusal',async()=>{
 const calls:unknown[][]=[];const f=await fixture(()=> (...args)=>{calls.push(args);});
 let stub:ReturnType<typeof mock.method>|undefined;
 try{
  const cookie=await accessCookie(f);
  // The HTTPS boundary supplies a malformed response to exercise the defensive missing-status branch.
  stub=mock.method(https,'request',((...args:unknown[])=>{
   const onResponse=args.at(-1) as (response:unknown)=>void,upstream=new EventEmitter();
   Object.assign(upstream,{end(){queueMicrotask(()=>{const response=Object.assign(new EventEmitter(),{complete:true});onResponse(response);response.emit('end');upstream.emit('close');});}});
   return upstream;
  }) as unknown as typeof https.request);syncBuiltinESMExports();
  const response=await f.send('/public/availability',{cookie,accept:'application/json'});
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'venue_unavailable'});
  assert.equal(calls.length,1);assert.equal(calls[0]![0],'forward_internal');assert.equal(f.gate.stats().active,0);
 }finally{stub?.mock.restore();syncBuiltinESMExports();await f.close();}
});
test('public challenge gates actual HTTPS forwarding and strips staff credentials and cookies',async()=>{
 const f=await fixture();try{
  assert.equal((await f.send('/management-api/session')).status,404);assert.equal((await f.send('/public/availability',{},'POST')).status,405);
  assert.equal((await f.send('/public/availability',{'x-waitron-sni':'other.example.test'})).status,421);
  const blocked=await f.send();assert.equal(blocked.status,403);assert.equal(f.count(),0);
  const challenge=await (await f.send('/_cloud/challenge')).json() as {challenge:string;difficulty:number};
  const answer=await f.send('/_cloud/solve',{'content-type':'application/json'},'POST',JSON.stringify({challenge:challenge.challenge,nonce:solve(challenge.challenge,challenge.difficulty)}));assert.equal(answer.status,204);
  const cookie=answer.headers.get('set-cookie')!.split(';')[0]!;assert.match(answer.headers.get('set-cookie')!,/Secure/);assert.match(answer.headers.get('set-cookie')!,/HttpOnly/);
  const good=await f.send('/public/availability',{cookie:cookie+'; management_session=stolen',authorization:'Bearer staff-secret','x-forwarded-host':'staff.sol.example.test'});
  assert.equal(good.status,200);assert.equal(await good.text(),'available');assert.equal(good.headers.get('set-cookie'),null);assert.equal(f.count(),1);
  assert.equal(f.headers().cookie,undefined);assert.equal(f.headers().authorization,undefined);assert.equal(f.headers()['x-forwarded-host'],undefined);
  assert.equal((await f.send('/public/availability',{cookie:cookie+'x'})).status,403);
  assert.equal((await f.send('/public/availability',{cookie,'x-waitron-client-ip':'192.0.2.3'})).status,403);assert.equal(f.count(),1);
 }finally{await f.close();}
});

test('malformed Host ports are refused before issuing challenges',async()=>{
 const f=await fixture();try{for(const value of [host+':junk',host+':443:80',host+':0',host+':65536'])assert.equal((await f.send('/_cloud/challenge',{host:value})).status,421,value);assert.equal(f.count(),0);}finally{await f.close();}
});
test('expired proof and access, request quotas and unavailable venues stay bounded',async()=>{
 const f=await fixture();try{
  const challenge=await (await f.send('/_cloud/challenge')).json() as {challenge:string;difficulty:number};const body=JSON.stringify({challenge:challenge.challenge,nonce:solve(challenge.challenge,challenge.difficulty)});
  const answer=await f.send('/_cloud/solve',{},'POST',body);assert.equal(answer.status,204);const cookie=answer.headers.get('set-cookie')!.split(';')[0]!;
  f.unavailable();assert.equal((await f.send('/public/availability',{cookie})).status,503);assert.equal(f.gate.stats().active,0);
  f.advance(120001);assert.equal((await f.send('/_cloud/solve',{},'POST',body)).status,403);
  f.advance(180000);assert.equal((await f.send('/public/availability',{cookie})).status,403);assert.equal(f.count(),1);
  assert.equal((await f.send('/_cloud/solve',{},'POST','{')).status,400);
  assert.equal((await f.send('/_cloud/solve',{},'POST',JSON.stringify({challenge:'forged',nonce:0}))).status,403);
  f.advance(60001);for(let i=0;i<120;i++)assert.equal((await f.send('/_cloud/challenge')).status,200);assert.equal((await f.send('/_cloud/challenge')).status,429);assert.equal(f.count(),1);assert.equal(f.gate.stats().buckets,1);
 }finally{await f.close();}
});

for(const dropConnection of [false,true])test(`unavailable venues return private, localised HTML or JSON (${dropConnection?'connection lost':'HTTP error'})`,async()=>{
 const f=await fixture();try{
  const challenge=await (await f.send('/_cloud/challenge')).json() as {challenge:string;difficulty:number};
  const answer=await f.send('/_cloud/solve',{},'POST',JSON.stringify({challenge:challenge.challenge,nonce:solve(challenge.challenge,challenge.difficulty)}));
  assert.equal(answer.status,204);const cookie=answer.headers.get('set-cookie')!.split(';')[0]!;
  f.unavailable(dropConnection);
  const cases=[
   {accept:'text/html',language:'es-ES, en;q=0.5',want:'es'},
   {accept:'*/*',language:'es;q=0.2,en;q=0.9',want:'en'},
   {accept:'text/html',language:'fr',want:'en'},
   {accept:'text/html',language:'es;q=0,en',want:'en'},
   {accept:'text/html',language:'es;q=0',want:'en'},
   {accept:'application/json;q=0',language:'en',want:'en'},
   {accept:'text/html',language:'es\"><script>alert(1)</script>',want:'en'},
   {accept:'application/json',language:'es',want:'json'},
   {accept:'application/json;q=0,text/html',language:'es',want:'es'},
   {accept:'text/html;q=0.5,application/json;q=1',language:'en',want:'json'},
   {accept:'application/json;q=0.1,text/html;q=1',language:'en',want:'en'},
  ];
  for(const {accept,language,want}of cases){
   const response=await f.send('/public/availability',{cookie,accept,'accept-language':language});
   assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('retry-after'),'30');
   assert.match(response.headers.get('vary')!,/Accept-Language/i);assert.match(response.headers.get('vary')!,/Accept(?:,|$)/i);
   const body=await response.text();assert.doesNotMatch(body,/staff\.|sol\.example|127\.0\.0|database|internal failure|upstream/i);
   if(want==='json'){
    assert.match(response.headers.get('content-type')!,/^application\/json/);assert.deepEqual(JSON.parse(body),{error:'venue_unavailable'});
   }else{
    assert.match(response.headers.get('content-type')!,/^text\/html/);assert.equal(response.headers.get('content-language'),want);
    assert.match(body,new RegExp(`<html lang="${want}">`));assert.match(body,/<main>/);assert.match(body,/<a href="\/public\/availability">/);
    assert.match(body,want==='es'?/<h1>Local no disponible<\/h1>/:/<h1>Venue unavailable<\/h1>/);
    assert.match(response.headers.get('content-security-policy')!,/style-src 'sha256-/);
   }
  }
  assert.equal(f.gate.stats().unavailable,cases.length);assert.equal(f.gate.stats().forwarded,cases.length);assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});

test('rotating 4096 addresses in one IPv6 /64 leaves another network able to request a challenge',async()=>{
 const f=await fixture();try{
  const statuses=new Map<number,number>();
  for(let i=0;i<4096;i++){
   const response=await f.send('/_cloud/challenge',{'x-waitron-client-ip':`2001:db8:1234:5678::${i.toString(16)}`});
   statuses.set(response.status,(statuses.get(response.status)??0)+1);
  }
  assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':'2001:db8:1234:5679::1'})).status,200,'another network must not be locked out');
  assert.deepEqual([...statuses],[[200,120],[429,3976]]);
  assert.equal(f.gate.stats().buckets,2);assert.equal(f.count(),0);
 }finally{await f.close();}
});

for(const {name,first,second}of [
 {name:'IPv6 /64 across compressed and expanded forms',first:'2001:db8:abcd:ffff::1',second:'2001:0DB8:ABCD:FFFF:ffff:ffff:ffff:ffff'},
 {name:'IPv6 /64 with zeroes compressed inside its network prefix',first:'2001:0:0:1::1',second:'2001::1:ffff:ffff:ffff:ffff'},
 {name:'IPv6 /64 with an embedded IPv4 tail',first:'2001:db8:1:2::192.0.2.1',second:'2001:db8:1:2::c000:202'},
 {name:'IPv4-compatible IPv6 stays in its native IPv6 /64',first:'::192.0.2.1',second:'::192.0.2.2'},
 {name:'scoped IPv6 addresses',first:'fe80::1%eth0',second:'FE80:0:0:0:ffff::2%eth0'},
 {name:'IPv4 and its dotted mapped IPv6 form',first:'192.0.2.1',second:'::ffff:192.0.2.1'},
 {name:'IPv4 and its expanded hexadecimal mapped IPv6 form',first:'192.0.2.1',second:'0000:0000:0000:0000:0000:FFFF:C000:0201'},
])test(`public request allowance is shared by ${name}`,async()=>{
 const f=await fixture();try{
  for(let i=0;i<120;i++)assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':i%2?second:first})).status,200);
  assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':second})).status,429);
  assert.equal(f.gate.stats().buckets,1);assert.equal(f.count(),0);
  f.advance(60000);
  assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':first})).status,200);
  assert.equal(f.gate.stats().buckets,1);
 }finally{await f.close();}
});

for(const {name,first,second}of [
 {name:'neighbouring IPv6 /64 networks',first:'2001:db8:1:fffe::1',second:'2001:db8:1:ffff::1'},
 {name:'individual IPv4 addresses',first:'192.0.2.1',second:'192.0.2.2'},
 {name:'different mapped IPv4 addresses',first:'::ffff:192.0.2.1',second:'::ffff:c000:202'},
 {name:'IPv4-compatible IPv6 and IPv4',first:'::192.0.2.1',second:'192.0.2.1'},
])test(`public request allowances stay separate for ${name}`,async()=>{
 const f=await fixture();try{
  for(let i=0;i<120;i++)assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':first})).status,200);
  assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':first})).status,429);
  assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':second})).status,200);
  assert.equal(f.gate.stats().buckets,2);assert.equal(f.count(),0);
 }finally{await f.close();}
});

test('sharing an IPv6 request allowance does not share challenge proofs or access cookies',async()=>{
 const f=await fixture();try{
  const source={'x-waitron-client-ip':'2001:db8:1:2::1'},neighbour={'x-waitron-client-ip':'2001:db8:1:2::2'};
  const challenge=await (await f.send('/_cloud/challenge',source)).json() as {challenge:string;difficulty:number};
  const body=JSON.stringify({challenge:challenge.challenge,nonce:solve(challenge.challenge,challenge.difficulty)});
  assert.equal((await f.send('/_cloud/solve',neighbour,'POST',body)).status,403);
  const answer=await f.send('/_cloud/solve',source,'POST',body);assert.equal(answer.status,204);
  const cookie=answer.headers.get('set-cookie')!.split(';')[0]!;
  assert.equal((await f.send('/public/availability',{...neighbour,cookie})).status,403);assert.equal(f.count(),0);
  assert.equal((await f.send('/public/availability',{...source,cookie})).status,200);assert.equal(f.count(),1);
 }finally{await f.close();}
});

test('4096 distinct source networks still bound the table and expired buckets free capacity',async()=>{
 const f=await fixture();try{
  for(let i=0;i<4096;i++)assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':`2001:db8:${i.toString(16)}::1`})).status,200);
  assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':'2001:db9::1'})).status,429);
  assert.equal(f.gate.stats().buckets,4096);assert.equal(f.count(),0);
  f.advance(60000);
  assert.equal((await f.send('/_cloud/challenge',{'x-waitron-client-ip':'2001:db9::1'})).status,200);
  assert.equal(f.gate.stats().buckets,1);
 }finally{await f.close();}
});

for(const language of ['en-GB','es-ES, en;q=0.5'])test(`the bot-check page marks its Spanish text as Spanish (${language})`,async()=>{
 const f=await fixture();try{
  const response=await f.send('/public/availability',{'accept-language':language});
  assert.equal(response.status,403);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('content-security-policy'),"default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const body=await response.text();
  assert.match(body,/<html lang="en">/);
  assert.match(body,/<title>Checking your browser \/ Comprobando tu navegador<\/title>/,'both languages must be available in the browser tab');
  assert.match(body,/<h1>Checking your browser \/ <span lang="es">Comprobando tu navegador<\/span><\/h1>/);
  assert.match(body,/<p>Please wait a moment\. \/ <span lang="es">Espera un momento\.<\/span><\/p>/);
  assert.match(body,/<script src="\/_cloud\/challenge\.js" defer><\/script>/);
  assert.equal(f.count(),0);
 }finally{await f.close();}
});


for(const disconnect of [false,true])test(`unavailable response respects application wildcard preferences (${disconnect?'connection lost':'HTTP error'})`,async t=>{
 const f=await fixture();try{
  const challenge=await (await f.send('/_cloud/challenge')).json() as {challenge:string;difficulty:number};
  const answer=await f.send('/_cloud/solve',{'content-type':'application/json'},'POST',JSON.stringify({challenge:challenge.challenge,nonce:solve(challenge.challenge,challenge.difficulty)}));
  assert.equal(answer.status,204);const cookie=answer.headers.get('set-cookie')!.split(';')[0]!;
  f.unavailable(disconnect);
  for(const [label,accept,json] of [
   ['application wildcard only','application/*',true],
   ['application wildcard preferred','text/html;q=0.5,application/*;q=1',true],
   ['case and whitespace',' Application/* ; q=0.8, text/html;q=0.2',true],
   ['HTML preferred','application/*;q=0.5,text/html;q=1',false],
   ['equal preference application first','application/*,text/html',true],
   ['equal preference HTML first','text/html,application/*',true],
   ['explicit JSON exclusion','application/*;q=1,application/json;q=0,text/html;q=0.5',false],
   ['explicit JSON overrides wildcard','application/*;q=0,application/json;q=0.8,text/html;q=0.5',true],
   ['explicit JSON lower preference','application/*;q=1,application/json;q=0.2,text/html;q=0.5',false],
   ['wildcard exclusion','application/*;q=0,text/html;q=0.5',false],
   ['invalid wildcard quality','application/*;q=invalid,text/html;q=0.5',false],
   ['browser default','*/*',false],
   ['HTML type wildcard','application/*;q=0.5,text/*;q=1',false],
  ] as const)await t.test(label,async()=>{
   const response=await f.send('/public/availability',{cookie,accept,'accept-language':'es'}),body=await response.text();
   assert.equal(response.status,503);assert.equal(response.headers.get('retry-after'),'30');
   assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('vary'),'Accept, Accept-Language');
   assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('x-content-type-options'),'nosniff');
   assert.doesNotMatch(body,/staff\.sol|database|internal failure|127\.0\.0\.1/);
   if(json){assert.match(response.headers.get('content-type')!,/^application\/json/);assert.deepEqual(JSON.parse(body),{error:'venue_unavailable'});}
   else{assert.match(response.headers.get('content-type')!,/^text\/html/);assert.equal(response.headers.get('content-language'),'es');assert.match(body,/<h1>Local no disponible<\/h1>/);}
  });
  assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});


for(const locale of ['en','es'])for(const failure of [403,404,503,'disconnect'] as const)test(`${locale}: public retry can stay unavailable then recover after ${failure}`,async()=>{
 const f=await fixture();try{
  const challenge=await(await f.send('/_cloud/challenge')).json() as {challenge:string;difficulty:number};
  const answer=await f.send('/_cloud/solve',{'content-type':'application/json'},'POST',JSON.stringify({challenge:challenge.challenge,nonce:solve(challenge.challenge,challenge.difficulty)}));
  assert.equal(answer.status,204);const cookie=answer.headers.get('set-cookie')!.split(';')[0]!;
  const headers={cookie,accept:'text/html','accept-language':locale};
  f.unavailable(failure==='disconnect',typeof failure==='number'?failure:503);
  let path='/public/availability';
  for(let attempt=1;attempt<=2;attempt++){
   const response=await f.send(path,headers),body=await response.text();
   assert.equal(response.status,503);assert.equal(response.headers.get('retry-after'),'30');
   assert.equal(response.headers.get('content-language'),locale);assert.equal(response.headers.get('cache-control'),'no-store');
   assert.equal(response.headers.get('set-cookie'),null);
   assert.match(body,locale==='es'?/<title>Local no disponible<\/title>/:/<title>Venue unavailable<\/title>/);
   assert.match(body,locale==='es'?/<h1>Local no disponible<\/h1>/:/<h1>Venue unavailable<\/h1>/);
   assert.match(body,locale==='es'?/<p>La página de este local no está disponible\. Puedes volver a intentarlo\.<\/p>/:/<p>This venue’s page is unavailable\. You can try again\.<\/p>/);
   assert.doesNotMatch(body,/temporar|temporal|in a moment|en unos momentos|staff\.|database|internal failure|upstream|127\.0\.0/i);
   const retry=body.match(/<a href="([^"]+)">([^<]+)<\/a>/);
   assert.ok(retry);assert.equal(retry[1],'/public/availability');
   assert.equal(retry[2],locale==='es'?'Reintentar':'Try again');path=retry[1];
   assert.equal(f.count(),attempt);assert.equal(f.gate.stats().active,0);
  }
  f.recover();const recovered=await f.send(path,headers);
  assert.equal(recovered.status,200);assert.equal(await recovered.text(),'available');
  assert.equal(recovered.headers.get('set-cookie'),null);assert.equal(f.count(),3);
  assert.equal(f.gate.stats().unavailable,2);assert.equal(f.gate.stats().forwarded,3);assert.equal(f.gate.stats().active,0);
 }finally{await f.close();}
});

const menuPath='/synthetic-menu',menuAccept={accept:'text/html'};
const menuEnabled={CLOUD_VENUE_SERVICE_LEVELS:'test',GATEWAY_LIVE_GUEST_MENU:'1'};
const pageCache={'cache-control':'public, max-age=60'};

test('menu redirects, pages and photo bytes are shared across browsers until their Cloud lifetime ends',async t=>{
 const photo='/synthetic-menu/abc.jpg',photoBytes=Buffer.from([0,128,255]);
 let offline=false,delay=0;
 const f=await fixture(undefined,{respond:(req,res)=>{
  f.advance(delay);
  if(offline){res.writeHead(503).end();return;}
  if(req.url===menuPath){res.writeHead(302,{...pageCache,location:menuPath+'/es','content-length':'0'}).end();return;}
  if(req.url===photo){res.writeHead(200,{'cache-control':'public, max-age=31536000, immutable',age:'20',date:'Sat, 01 Jan 2000 00:00:00 GMT'}).end(photoBytes);return;}
  res.writeHead(200,{...pageCache,'content-type':'text/html'}).end('<script type="application/json">{"menu":[]}</script>');
 }});
 t.after(()=>f.close());
 const en={'accept-language':'en'},es={...menuAccept,'accept-language':'es','cache-control':'max-age=0',pragma:'no-cache'};
 delay=2000;
 const redirect=await f.send(menuPath,en);
 assert.equal(redirect.status,302);
 const destination=redirect.headers.get('location')!;
 assert.equal(destination,menuPath+'/es');
 const page=await (await f.send(destination,en)).text();
 assert.match(page,/"menu":\[\]/);
 assert.deepEqual(Buffer.from(await (await f.send(photo,en)).arrayBuffer()),photoBytes);
 delay=0;f.advance(3000);
 const repeat=await f.send(menuPath,es);
 assert.equal(repeat.status,302);
 assert.equal(repeat.headers.get('location'),destination);
 assert.equal(await repeat.text(),'');
 assert.equal(await (await f.send(destination,es)).text(),page);
 const savedPhoto=await f.send(photo,es);
 assert.deepEqual(Buffer.from(await savedPhoto.arrayBuffer()),photoBytes);
 assert.equal(savedPhoto.headers.get('age'),'25');
 assert.equal(savedPhoto.headers.get('cache-control'),'public, max-age=31536000, immutable');
 assert.equal(f.count(),3);
 assert.equal(f.gate.stats().menu?.hits,3);
 assert.equal((await f.send(destination,es,'HEAD')).status,200);
 assert.equal(await (await f.send(destination,es)).text(),page);
 assert.equal(f.count(),4);
 offline=true;f.advance(35000);
 const expired=await f.send(photo,es);
 assert.equal(expired.status,503);
 assert.equal(expired.headers.get('retry-after'),'1');
});

test('warm menu replies require a current signed route and sharing permission',async t=>{
 let allowed=true,replaceDuringRead=false;
 const f=await fixture(undefined,{authorize:async()=>{
  if(replaceDuringRead)f.replaceBox();
  return allowed;
 },respond:(_req,res)=>res.writeHead(200,pageCache).end(String(f.count()))});
 t.after(()=>f.close());
 assert.equal(await (await f.send(menuPath)).text(),'1');
 allowed=false;
 const refused=await f.send(menuPath,{accept:'text/html'});
 assert.equal(refused.status,404);assert.match(await refused.text(),/<main><h1>This page is unavailable\.<\/h1><\/main>/);
 const spanish=await f.send(menuPath,{accept:'text/html','accept-language':'ca'});
 assert.equal(spanish.status,404);assert.equal(spanish.headers.get('content-language'),'es');assert.equal(spanish.headers.get('vary'),'Accept-Language');
 assert.match(await spanish.text(),/<main><h1>Esta página no está disponible\.<\/h1><\/main>/);
 allowed=true;replaceDuringRead=true;
 assert.equal((await f.send(menuPath)).status,404);
 replaceDuringRead=false;
 assert.equal(await (await f.send(menuPath)).text(),'2');
 f.withdraw();
 assert.equal((await f.send(menuPath)).status,421);
 assert.equal(f.count(),2);
});

test('menu cache expires after elapsed time even if the gateway wall clock moves backwards',async t=>{
 let wallTime=Date.now(),elapsed=0;
 t.mock.method(Date,'now',()=>wallTime);
 t.mock.method(performance,'now',()=>elapsed);
 const f=await fixture(undefined,{systemClock:true,respond:(_req,res)=>{
  res.writeHead(200,pageCache).end(String(f.count()));
 }});
 t.after(()=>f.close());
 assert.equal(await (await f.send(menuPath)).text(),'1');
 wallTime-=3600000;elapsed=60000;
 assert.equal(await (await f.send(menuPath)).text(),'2');
});

test('a cached menu reply that expires during a sharing check is fetched again',async t=>{
 let expireDuringRead=false;
 const f=await fixture(undefined,{authorize:async()=>{
  if(expireDuringRead){expireDuringRead=false;f.advance(60000);}
  return true;
 },respond:(_req,res)=>{res.writeHead(200,pageCache).end(String(f.count()));}});
 t.after(()=>f.close());
 assert.equal(await (await f.send(menuPath)).text(),'1');
 expireDuringRead=true;
 assert.equal(await (await f.send(menuPath)).text(),'2');
});

test('the menu cache skips variants, cookies, nonpublic, stale, query and partial replies',async t=>{
 const cases=[{vary:'Accept-Language'},{'set-cookie':'box=1'},{'cache-control':'no-store'},{age:'60'},{}];
 const f=await fixture(undefined,{match:gatewayGuestMenu(menuEnabled,false)!.match,respond:(req,res)=>{
  const headers=cases[Number(req.url?.slice(1))];
  if(req.url==='/redirect'){
   res.writeHead(302,{...pageCache,location:menuPath,'content-length':'20'});
   res.flushHeaders();return;
  }
  if(req.url==='/redirect-with-body'){
   res.writeHead(302,{...pageCache,location:menuPath,'content-length':'3'}).end('box');return;
  }
  if(req.url==='/partial'&&f.count()===11){
   res.writeHead(200,{...pageCache,'content-length':'20'});res.write('part');
   setTimeout(()=>res.destroy(),100).unref();return;
  }
  res.writeHead(200,{...pageCache,...headers}).end(String(f.count()));
 }});
 t.after(()=>f.close());
 for(const [index,path] of ['/0','/1','/2','/3','/4?source=a'].entries()){
  assert.equal(await (await f.send(path)).text(),String(index*2+1));
  assert.equal(await (await f.send(path)).text(),String(index*2+2));
 }
 await assert.rejects(f.send('/partial'),/aborted/);
 assert.equal(await (await f.send('/partial')).text(),'12');
 for(const path of ['/redirect','/redirect-with-body'])for(let i=0;i<2;i++)
  assert.equal((await f.send(path)).headers.get('location'),menuPath);
 assert.equal(f.count(),16);
});

test('a fresh menu reply uses no box slot while four live replies stream',async t=>{
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{respond:(req,res)=>{
  if(req.url===menuPath){res.writeHead(200,pageCache).end('saved');return;}
  held.push(res);res.write('part');
 }});
 assert.equal(await (await f.send(menuPath)).text(),'saved');
 const first=Array.from({length:4},()=>f.send(menuPath+'/es'));
 const settled=Promise.allSettled(first);
 t.after(async()=>{for(const res of held)res.end();await f.close();await settled;});
 for(let i=0;i<100&&held.length<4;i++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(held.length,4);
 const reply=await f.send(menuPath);
 assert.equal(reply.status,200);
 assert.equal(await reply.text(),'saved');
 assert.equal(f.count(),5);
});

test('one venue with eight cached menu requests in flight leaves room for another venue',async t=>{
 const otherHost='luna.example.test';
 const waiting: (()=>void)[]=[];
 let signalFull!:()=>void;
 const full=new Promise<void>(resolve=>{signalFull=resolve;});
 let hold=false;
 const f=await fixture(undefined,{
  additionalRoutes:[{venueId:'30000000-0000-4000-8000-000000000013',installationId:'other-box',
   publicHostnames:[otherHost],staffHostname:'staff.sol.example.test',address:'127.0.0.1',port:1}],
  authorize:async route=>{
   if(hold&&route.publicHostnames[0]===host&&waiting.length<8)await new Promise<void>(resolve=>{
    waiting.push(resolve);
    if(waiting.length===8)signalFull();
   });
   return true;
  },
  respond:(_req,res)=>{res.writeHead(200,pageCache).end(String(f.count()));},
 });
 t.after(()=>f.close());
 assert.equal(await (await f.send(menuPath)).text(),'1');
 hold=true;
 const inFlight=Promise.all(Array.from({length:8},()=>f.send(menuPath)));
 void inFlight.catch(()=>{});
 try{
  await full;
  const other=await f.send(menuPath,{host:otherHost,'x-waitron-sni':otherHost});
  assert.equal(await other.text(),'2');
  assert.equal((await f.send(menuPath)).status,429);
 }finally{for(const release of waiting)release();await inFlight;}
});

for(const large of [false,true])test(`menu cache evicts oldest replies at the ${large?'body budget':'entry limit'}`,async t=>{
 const limit=large?16:256,body=Buffer.alloc(large?2*1024*1024:1);
 const f=await fixture(undefined,{match:()=> 'page',respond:(_req,res)=>res.writeHead(200,pageCache).end(body)});
 t.after(()=>f.close());
 for(let i=0;i<=limit;i++)assert.equal((await f.send('/'+i,{'x-waitron-client-ip':`192.0.2.${1+Math.floor(i/100)}`})).status,200);
 assert.equal((await f.send('/'+limit)).status,200);
 assert.equal((await f.send('/1')).status,200);
 assert.equal(f.count(),limit+1);
 assert.equal((await f.send('/0')).status,200);
 assert.equal(f.count(),limit+2);
});

test('public menu forwards only an allowed GET or HEAD over verified box TLS',async()=>{
 const requests:string[]=[];
 const f=await fixture(undefined,{respond:(req,res)=>{
  requests.push(req.method!);
  assert.equal(req.headers.host,'staff.sol.example.test');
  assert.equal(req.headers.cookie,undefined);
  assert.equal(req.headers.authorization,undefined);
  assert.equal(req.headers['accept-language'],'es');
  res.writeHead(200,{'content-type':'text/html','content-language':'es','cache-control':'public, max-age=120','age':'17','set-cookie':'private=value','x-frame-options':'DENY'});
  res.end('Menú');
 }});
 try{
  const headers={...menuAccept,'accept-language':'es',cookie:'session=private',authorization:'Bearer private'};
  const page=await f.send(menuPath,headers);
  assert.equal(page.status,200);
  assert.equal(await page.text(),'Menú');
  assert.equal(page.headers.get('content-language'),'es');
  assert.equal(page.headers.get('cache-control'),'public, max-age=60');
  assert.equal(page.headers.get('age'),'17');
  assert.equal(page.headers.get('set-cookie'),null);
  assert.equal(page.headers.get('x-frame-options'),null);
  assert.doesNotMatch(page.headers.get('content-security-policy')??'',/frame-ancestors/);
  assert.equal(await (await f.send(menuPath,headers,'HEAD')).text(),'');
  assert.equal((await f.send(menuPath,headers,'POST')).status,405);
  assert.equal((await f.send(menuPath,{...headers,'x-waitron-sni':'other.example.test'})).status,421);
  assert.equal((await f.send('/public/availability')).status,403);
  assert.deepEqual(requests,['GET','HEAD']);
  assert.equal(f.gate.stats().forwarded,0);
 }finally{await f.close();}
});

test('public menu passes raw page queries to the TLS box and follows only query-free relative redirects',async()=>{
 const targets:string[]=[];
 const {match}=gatewayGuestMenu(menuEnabled,false)!;
 const f=await fixture(undefined,{match,respond:(req,res)=>{
  const target=req.url!;
  targets.push(target);
  if(target.includes('?'))res.writeHead(302,{location:target.split('?')[0]!});
  res.end();
 }});
 try{
  for(const [target,method,destination] of [
   ['/?','GET','/'],['/synthetic-menu?source=%2F%3f&source=a+b','GET','/synthetic-menu'],
   ['/synthetic-menu/es-ES?unknown=%26%3D&unknown=','HEAD','/synthetic-menu/es-ES'],
  ] as const){
   const redirect=await f.send(target,menuAccept,method);
   assert.equal(redirect.status,302,target);
   assert.equal(redirect.headers.get('location'),destination);
   assert.equal((await f.send(destination,menuAccept,method)).status,200);
   assert.deepEqual(targets.splice(0),[target,destination]);
  }
 }finally{await f.close();}
});

const dishId='a0000000-0000-4000-8000-000000000012';
const dishPath=`${menuPath}/es-ES/dish/${dishId}`;

test('public menu serves dish links to visitors and link previews',async t=>{
 const {match}=gatewayGuestMenu(menuEnabled,false)!;
 const methods:string[]=[];
 const f=await fixture(undefined,{match,respond:(req,res)=>{
  methods.push(req.method!);
  res.writeHead(200,{'content-type':'text/html','content-language':'es'});
  res.end('<title>Plato</title>');
 }});
 t.after(()=>f.close());
 const page=await f.send(dishPath,menuAccept);
 assert.equal(page.status,200);
 assert.equal(await page.text(),'<title>Plato</title>');
 const head=await f.send(dishPath,menuAccept,'HEAD');
 assert.equal(head.status,200);
 assert.equal(head.headers.get('content-type'),'text/html');
 assert.equal(head.headers.get('content-language'),'es');
 assert.equal(await head.text(),'');
 assert.deepEqual(methods,['GET','HEAD']);
 for(const path of [dishPath.replace(dishId,'broken'),dishPath.replace(dishId,dishId.toUpperCase()),
  dishPath.replace('/dish/','/dish%2F'),dishPath+'/',dishPath+'/more',`/bad_venue/es-ES/dish/${dishId}`]){
  assert.equal((await f.send(path)).status,404,path);
 }
 assert.equal(f.count(),2);
});

test('public menu redirects tracked dish links only to a valid clean dish path',async t=>{
 const {match}=gatewayGuestMenu(menuEnabled,false)!;
 const tracked=`${dishPath}?source=a%2Fb`;
 let location=dishPath;
 const f=await fixture(undefined,{match,respond:(req,res)=>{
  assert.equal(req.url,tracked);
  res.writeHead(302,{location}).end();
 }});
 t.after(()=>f.close());
 const redirect=await f.send(tracked,menuAccept,'HEAD');
 assert.equal(redirect.status,302);
 assert.equal(redirect.headers.get('location'),dishPath);
 for(const invalid of [dishPath+'?again=1',dishPath.replace(dishId,'broken'),`/\\outside.example.test/es-ES/dish/${dishId}`]){
  location=invalid;
  const refusal=await f.send(tracked,menuAccept,'HEAD');
  assert.equal(refusal.status,503);
  assert.equal(refusal.headers.get('location'),null);
 }
});

test('public menu admits only the box’s public assets and photo recipes',async()=>{
 const {match}=gatewayGuestMenu(menuEnabled,false)!;
 const f=await fixture(undefined,{match,respond:(_req,res)=>res.end('published')});
 const assets='/_customer-menu/assets/',photos='/_customer-menu/photos/',image='a'.repeat(64)+'.webp';
 const square=`${photos}v1/${image}/square/0-50-100.webp`,dish=`${photos}v2/${image}/till/10-0-125.webp`;
 const preview=`${photos}v1/${image}/preview/5000-5000-100.webp`;
 try{
  for(const path of [assets+'chunk-A_1.js','/_customer-menu/favicon.ico','/_customer-menu/favicon.svg',
   '/_customer-menu/apple-touch-icon.png',square,`${photos}v1/${image}/display/0-50-100.webp`,dish,preview])
   assert.equal((await f.send(path)).status,200,path);
  assert.equal(f.count(),8);
  for(const path of ['/public/availability','/_cloud/challenge','/_cloud/challenge.js','/_cloud/worker.js','/_cloud/solve'])
   assert.equal((await f.send(path+'?x=1')).status,404,path);
  for(const path of ['//synthetic-menu','/synthetic-menu/../es','/synthetic-menu/.','/synthetic-menu/..',
   '/synthetic-menu%2fes','/synthetic-menu\\es','/synthetic-menu-','/Synthetic-menu','/'+ 'a'.repeat(64),assets+'.',assets+'..',assets+'nested/chunk.js',
   assets+'chunk.js?',square+'?quality=1',dish.replace('/v2/','/v1/'),square.replace('/v1/','/v2/'),
   preview+'?quality=1',preview.replace('/v1/','/v2/'),
   square.replace('0-50','00-50'),square.replace('a'.repeat(64),'A'.repeat(64)),square.replace('.webp/','.svg/')])
   assert.equal((await f.send(path)).status,404,path);
  assert.equal(f.count(),8);
 }finally{await f.close();}
});

test('public menu serves content-named WOFF2 fonts like other menu assets',async()=>{
 const {match}=gatewayGuestMenu(menuEnabled,false)!;
 const f=await fixture(undefined,{match,respond:(_req,res)=>{
  res.writeHead(200,{'Content-Type':'font/woff2','Cache-Control':'public, max-age=31536000, immutable'});
  res.end('font bytes');
 }});
 const fonts='/_customer-menu/fonts/',hash='a'.repeat(64),font=`${fonts}${hash}.woff2`;
 try{
  const response=await f.send(font);
  assert.equal(response.status,200);
  assert.equal(await response.text(),'font bytes');
  assert.equal(response.headers.get('content-type'),'font/woff2');
  assert.equal(response.headers.get('cache-control'),'public, max-age=31536000, immutable');
  for(const path of [`${fonts}readme.woff2`,`${fonts}${hash}.woff`,`${fonts}nested/${hash}.woff2`,font+'?',font+'x',
   `${fonts}${'A'.repeat(64)}.woff2`,`${fonts}${'g'.repeat(64)}.woff2`,`${fonts}${hash}_woff2`,
   `${fonts}${'a'.repeat(63)}.woff2`,`${fonts}${'a'.repeat(65)}.woff2`])
   assert.equal((await f.send(path)).status,404,path);
  const head=await f.send(font,{},'HEAD');
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-type'),'font/woff2');
  assert.equal((await f.send(font,{},'POST')).status,405);
  assert.equal(f.count(),2);
 }finally{await f.close();}
});

test('public menu forwards an empty relative redirect and serves its destination on the next request',async()=>{
 const f=await fixture(undefined,{respond:(req,res)=>{
  if(req.url==='/synthetic-menu/es'){res.end('Menú');return;}
  res.writeHead(302,{location:'/synthetic-menu/es','cache-control':'public, max-age=120',age:'17',vary:'Accept-Language','content-length':'3'});
  res.end('box');
 }});
 try{
  for(const path of ['/',menuPath]){
   const redirect=await f.send(path,menuAccept);
   assert.equal(redirect.status,302);
   assert.equal(redirect.headers.get('location'),'/synthetic-menu/es');
   assert.equal(redirect.headers.get('cache-control'),'public, max-age=60');
   assert.equal(redirect.headers.get('age'),'17');
   assert.equal(redirect.headers.get('vary'),'Accept-Language');
   assert.equal(redirect.headers.get('x-content-type-options'),'nosniff');
   assert.equal(redirect.headers.get('referrer-policy'),'no-referrer');
   assert.equal(await redirect.text(),'');
   const page=await f.send(redirect.headers.get('location')!,menuAccept);
   assert.equal(page.status,200);
   assert.equal(await page.text(),'Menú');
  }
 }finally{await f.close();}
});

for(const [path,location,destinationKind] of [
 [menuPath,'/synthetic-menu\\es','page'],
 [menuPath,'//elsewhere.example.test','page'],
 [menuPath,'https://elsewhere.example.test/menu','page'],
 [menuPath,'/public/availability','page'],
 [menuPath,'/other-menu',undefined],
 [menuPath,'/synthetic-menu/photo','asset'],
 ['/synthetic-menu/abc.jpg','/synthetic-menu/es','page'],
] as const)test(`public menu rejects a redirect from ${path} to ${location}`,async()=>{
 const f=await fixture(undefined,{
  match:target=>target==='/synthetic-menu/abc.jpg'?'asset':target===path?'page':target===location?destinationKind:undefined,
  respond:(_req,res)=>{res.writeHead(302,{location});res.end();},
 });
 try{
  const response=await f.send(path,menuAccept);
  assert.equal(response.status,503);
  assert.equal(response.headers.get('location'),null);
 }finally{await f.close();}
});

test('public menu withholds a redirect when sharing is blocked at box headers',async()=>{
 let reads=0;
 const f=await fixture(undefined,{
  authorize:async()=>++reads===1,
  respond:(_req,res)=>{res.writeHead(302,{location:'/synthetic-menu/es'});res.end();},
 });
 try{
  const response=await f.send(menuPath,menuAccept);
  assert.equal(response.status,404);
  assert.equal(response.headers.get('location'),null);
  assert.equal(f.count(),1);
 }finally{await f.close();}
});

for(const [change,status] of [['off',404],['blocked',404],['read failure',503],['blocked at headers',404],['withdrawn at headers',404]] as const)
 test(`public menu withholds box bytes when ${change}`,async()=>{
  let reads=0;
  const f=await fixture(undefined,change==='off'?undefined:{
   authorize:async()=>{
    reads++;
    if(change==='read failure')throw Error('private authority error');
    return change!=='blocked'&&(change!=='blocked at headers'||reads===1);
   },
   respond:(_req,res)=>{if(change==='withdrawn at headers')f.withdraw();res.end('private box bytes');},
  });
  try{
   const response=await f.send(menuPath,menuAccept);
   assert.equal(response.status,status);
   assert.equal(response.headers.get('cache-control'),'no-store');
   const body=await response.text();
   assert.match(body,/<h1>/);
   assert.doesNotMatch(body,/private/);
   if(change!=='off'){
    assert.doesNotMatch(body,/public\/availability/);
    const style=body.match(/<style>(.*?)<\/style>/)?.[1];assert.ok(style);
    const hash=createHash('sha256').update(style).digest('base64');
    assert.equal(response.headers.get('content-security-policy'),`default-src 'none'; style-src 'sha256-${hash}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
   }
   assert.equal(f.count(),change.endsWith('headers')?1:0);
  }finally{await f.close();}
 });

test('public menu keeps forward slots while bodies stream and waits briefly for a slot',async()=>{
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{respond:(_req,res)=>{
  if(held.length===4){res.end('next');return;}
  held.push(res);res.write('part');
 }});
 const first=Array.from({length:4},()=>f.send(menuPath));
 try{
  for(let i=0;i<100&&held.length<4;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(held.length,4);
  const next=f.send(menuPath);
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.equal(f.count(),4);
  held[0]!.end(' done');
  assert.equal(await (await first[0]!).text(),'part done');
  const response=await next;
  assert.equal(response.status,200);
  assert.equal(await response.text(),'next');
  for(const res of held.slice(1))res.end();
  await Promise.all(first);
 }finally{
  const settled=Promise.allSettled(first);
  await f.close();
  await settled;
 }
});

const waitingPhoto='/synthetic-menu/abc.jpg';
const waitingDish='/synthetic-menu/es/dish/30000000-0000-4000-8000-000000000022';

async function occupyMenuBox(t:TestContext,more:Partial<NonNullable<Parameters<typeof fixture>[1]>>={}){
 let asked=0;
 const arrivals:ServerResponse[]=[];
 const pending:Promise<Response>[]=[];
 const f=await fixture(undefined,{
  match:path=>{asked++;return path===waitingPhoto?'asset':'page';},
  respond:(_req,response)=>{arrivals.push(response);response.write('part');},
  ...more,
 });
 t.after(async()=>{
  const settled=Promise.allSettled(pending);
  await f.close();
  await settled;
 });
 const send=(path:string,headers?:Record<string,string>,method?:string,body?:string)=>{
  const response=f.send(path,headers,method,body);
  pending.push(response);
  void response.catch(()=>{});
  return response;
 };
 const waitFor=async(count:number)=>{
  for(let i=0;i<100&&arrivals.length<count;i++)await delay(5);
  assert.equal(arrivals.length,count);
 };
 for(let i=0;i<4;i++)send(menuPath);
 await waitFor(4);
 return {f,arrivals,asked:()=>asked,send,waitFor};
}

test('a cached photo loads while a dish is waiting for a box slot',async t=>{
 const held:ServerResponse[]=[];
 let receiveDish!:()=>void;
 const dishReceived=new Promise<void>(resolve=>{receiveDish=resolve;});
 const f=await fixture(undefined,{
  match:path=>{
   if(path===waitingDish)receiveDish();
   return path===waitingPhoto?'asset':'page';
  },
  respond:(req,res)=>{
   if(req.url===waitingPhoto){res.writeHead(200,pageCache).end('photo');return;}
   held.push(res);res.write('part');
  },
 });
 const pages:Promise<Response>[]=[];
 t.after(async()=>{
  const settled=Promise.allSettled(pages);
  await f.close();
  await settled;
 });
 assert.equal(await (await f.send(waitingPhoto)).text(),'photo');
 for(let i=0;i<4;i++)pages.push(f.send(menuPath));
 for(let i=0;i<100&&held.length<4;i++)await delay(5);
 assert.equal(held.length,4);
 const dish=f.send(waitingDish);
 pages.push(dish);
 await dishReceived;
 const first=await Promise.race([dish.then(()=> 'dish'),f.send(waitingPhoto).then(response=>response.text())]);
 assert.equal(first,'photo');
 assert.equal(f.count(),5);
});

test('a guest photo can wait past one second for a box slot',async t=>{
 const f=await occupyMenuBox(t);
 const photo=f.send(waitingPhoto);
 await delay(1250);
 f.arrivals[0]!.end();
 await f.waitFor(5);
 f.arrivals[4]!.end();
 assert.equal((await photo).status,200);
});

test('a photo still returns 429 when a box slot stays busy for five seconds',{timeout:8000},async t=>{
 const f=await occupyMenuBox(t);
 const heartbeat=setInterval(()=>{
  for(const response of f.arrivals)response.write('.');
 },200);
 const start=performance.now();
 try{
  assert.equal((await f.send(waitingPhoto)).status,429);
  const elapsed=performance.now()-start;
  assert.ok(elapsed>=4900,'the photo needs the full wait window');
  assert.ok(elapsed<5600,`the photo should stop waiting at five seconds, took ${elapsed} ms`);
  assert.equal(f.arrivals.length,4);
 }finally{clearInterval(heartbeat);}
});

const luna={host:'luna.example.test','x-waitron-sni':'luna.example.test'};
const lunaRoute={venueId:'30000000-0000-4000-8000-000000000013',installationId:'other-box',publicHostnames:[luna.host],staffHostname:'staff.luna.example.test',address:'127.0.0.1',port:1};
const guest=(n:number)=>({'x-waitron-client-ip':'198.51.100.'+n});

test('40 guests who open a table page at once all get it',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>{setTimeout(()=>res.end('table'),90);}});
 t.after(()=>f.close());
 const replies=await Promise.all(Array.from({length:40},(_,i)=>f.send(orderPages[1]!,{...menuAccept,...guest(i)})));
 assert.equal(replies.filter(({status})=>status===200).length,40);
 assert.equal(f.count(),40);
});

test('100 guests who open one menu page at once all get it',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>{setTimeout(()=>res.writeHead(200,pageCache).end('menu'),90);}});
 t.after(()=>f.close());
 const replies=await Promise.all(Array.from({length:100},(_,i)=>f.send(menuPath,{...menuAccept,...guest(i)})));
 assert.equal(replies.filter(({status})=>status===200).length,100);
});

for(const first of ['were served','were refused','left'])test(`240 photos wait at a venue and the next is refused at once, also after 240 that ${first}`,{timeout:20000},async t=>{
 const {f,arrivals,asked,send,waitFor}=await occupyMenuBox(t,{additionalRoutes:[lunaRoute]});
 let answering=false;
 const box=setInterval(()=>{for(const res of arrivals)if(answering)res.end();else res.write('.');},10);
 t.after(()=>clearInterval(box));
 const line=async()=>{
  const before=asked(),phones=Array.from({length:240},()=>openPhone(f.bound.port,waitingPhoto));
  for(const {headers} of phones)void headers.catch(()=>{});
  await until(()=>asked()===before+240);
  return phones;
 };
 const statuses=async(phones:Awaited<ReturnType<typeof line>>)=>[...new Set(await Promise.all(phones.map(async({headers})=>{const [reply]=await headers;reply.resume();return reply.statusCode;})))];
 const before=await line();
 if(first==='left'){for(const {phone} of before)phone.destroy();await delay(100);}
 else{
  answering=first==='were served';
  assert.deepEqual(await statuses(before),[answering?200:429]);
  if(answering){
   await until(()=>f.gate.stats().menu?.active===0);
   answering=false;
   const count=arrivals.length;
   for(let i=0;i<4;i++)send(menuPath);
   await waitFor(count+4);
  }
 }
 const waiting=await line(),started=performance.now(),count=arrivals.length;
 assert.equal((await send(waitingPhoto)).status,429);
 const others=[send('/_order/api/order'),send(waitingPhoto,luna)];
 await waitFor(count+2);
 assert.ok(performance.now()-started<1000);
 answering=true;
 for(const reply of others)assert.equal((await reply).status,200);
 assert.deepEqual(await statuses(waiting),[200]);
});

test('300 requests wait at a venue and the next is refused at once',async t=>{
 const {arrivals,asked,send}=await occupyMenuBox(t);
 const waiting=[...Array<string>(240).fill(menuPath),...Array<string>(60).fill(waitingPhoto)].map(path=>send(path));
 await until(()=>asked()===304);
 const started=performance.now();
 assert.equal((await send(waitingPhoto)).status,429);
 assert.ok(performance.now()-started<1000);
 const box=setInterval(()=>{for(const res of arrivals)res.end();},10);
 t.after(()=>clearInterval(box));
 assert.deepEqual([...new Set((await Promise.all(waiting)).map(({status})=>status))],[200]);
});

for(const [kind,path,lane,places] of [['menu pages',menuPath,'menu',0],['photos',waitingPhoto,'menu',0],['ordering reads','/_order/api/order','order',2],['sends','/_order/api/orders','send',2]] as const)test(`of 241 ${kind} waiting at a venue, one is refused at once and 240 wait on`,async t=>{
 const {f,send,waitFor}=await occupyMenuBox(t);
 const ask=(headers?:Record<string,string>)=>lane==='send'?send(path,{...own,...headers},'POST','{}'):send(path,headers);
 for(let i=0;i<places;i++)ask();
 await waitFor(4+places);
 const started=performance.now(),line=Array.from({length:241},(_,i)=>ask(guest(i)));
 assert.equal((await Promise.race(line)).status,429);
 // Whoever waits in vain is refused too, but only after three seconds or more.
 assert.ok(performance.now()-started<2000);
 await until(()=>f.gate.stats()[lane]?.buckets===242);
 await delay(50);
 assert.equal(f.gate.stats()[lane]?.rejected,1);
});

test('a guest of a replaced box does not find the old box’s waiting line full',async t=>{
 const {f,arrivals,asked,send}=await occupyMenuBox(t);
 for(let i=0;i<240;i++)send(menuPath);
 await until(()=>asked()===244);
 f.replaceBox();
 const started=performance.now(),fresh=send(menuPath);
 await until(()=>asked()===245);
 await delay(150);
 const box=setInterval(()=>{for(const res of arrivals)res.end();},10);
 t.after(()=>clearInterval(box));
 assert.equal((await fresh).status,200);
 assert.ok(performance.now()-started<2000);
});

test('waiting pages go to the box before photos that waited longer, and a page that left holds no photo back',async t=>{
 const {f,arrivals,send,waitFor}=await occupyMenuBox(t);
 // Spread out, so that one of them looks for a place every few milliseconds.
 for(let i=0;i<8;i++){send(waitingPhoto);await delay(3);}
 const {phone,headers}=openPhone(f.bound.port,menuPath);
 void headers.catch(()=>{});
 await delay(60);
 for(let i=0;i<4;i++)send(menuPath);
 phone.destroy();
 await delay(50);
 for(const res of arrivals.slice(0,4))res.end();
 await waitFor(8);
 assert.deepEqual(arrivals.slice(4).map(({req})=>req.url),Array(4).fill(menuPath));
 // The fourth page is still being answered, so it waits for nothing.
 for(const res of arrivals.slice(4,7))res.end();
 await waitFor(11);
 assert.deepEqual(arrivals.slice(8).map(({req})=>req.url),Array(3).fill(waitingPhoto));
});

test('guests whose stored copy ran out while they held a place go to the box before those still waiting for one',async t=>{
 let hold=false;
 const checks:(()=>void)[]=[],arrivals:ServerResponse[]=[],pending:Promise<Response>[]=[];
 const f=await fixture(undefined,{
  match:path=>path===waitingPhoto?'asset':'page',
  authorize:async()=>{if(hold)await new Promise<void>(resolve=>{checks.push(resolve);});return true;},
  respond:(_req,res)=>{if(f.count()<=2)res.writeHead(200,pageCache).end('copy');else arrivals.push(res);},
 });
 t.after(async()=>{const settled=Promise.allSettled(pending);await f.close();await settled;});
 const send=(path:string)=>{const reply=f.send(path);void reply.catch(()=>{});pending.push(reply);};
 for(const path of [menuPath,waitingPhoto])assert.equal((await f.send(path)).status,200);
 for(let i=0;i<4;i++)send('/busy');
 await until(()=>arrivals.length===4);
 hold=true;
 for(const path of [waitingPhoto,menuPath,menuPath])send(path);
 const {phone,headers}=openPhone(f.bound.port,menuPath);
 void headers.catch(()=>{});
 await until(()=>checks.length===4);
 for(let i=0;i<8;i++){send('/outside');await delay(3);}
 await delay(60);
 hold=false;f.advance(61_000);
 for(const release of checks)release();
 await delay(30);phone.destroy();await delay(20);
 for(const res of arrivals.slice(0,2))res.end();
 await until(()=>arrivals.length===6);
 arrivals[2]!.end();
 await until(()=>arrivals.length===7);
 arrivals[3]!.end();
 await until(()=>arrivals.length===8);
 assert.deepEqual(arrivals.slice(4).map(({req})=>req.url),[menuPath,menuPath,waitingPhoto,'/outside']);
});

test('a guest who waits for another guest’s copy leaves the free ordering place to others',async t=>{
 let hold=false,live:ServerResponse|undefined;
 const checks:(()=>void)[]=[];
 const f=await fixture(undefined,{
  authorize:async()=>{if(hold)await new Promise<void>(resolve=>{checks.push(resolve);});return true;},
  respond:(req,res)=>{if(req.url!==orderLive)res.end('private');else if(f.count()===1)res.writeHead(200,pageCache).end('old');else live=res;},
 });
 t.after(()=>f.close());
 assert.equal((await f.send(orderLive)).status,200);
 hold=true;
 const phones=[f.send(orderLive),f.send(orderLive)];
 void Promise.allSettled(phones);
 await until(()=>checks.length===2);
 hold=false;f.advance(5000);
 for(const release of checks)release();
 await until(()=>live!==undefined);
 await delay(60);
 const started=performance.now();
 assert.equal(await (await f.send('/_order/api/order')).text(),'private');
 assert.ok(performance.now()-started<1000);
 live!.writeHead(200,pageCache).end('new');
 for(const phone of phones)assert.equal(await (await phone).text(),'new');
});

test('a readiness check still gives up its wait after a second',async t=>{
 const {f}=await occupyMenuBox(t);
 const started=performance.now();
 assert.equal((await f.send(menuPath,{},'HEAD')).status,429);
 const waited=performance.now()-started;
 assert.ok(waited>=900&&waited<2000,String(waited));
});

test('the menu has its own allowance of 1,200 requests a minute for one address, separate from availability',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>{
  res.writeHead(200,{'cache-control':'public, max-age=60'}).end('menu');
 }});
 t.after(()=>f.close());
 for(let attempt=1;attempt<=1200;attempt++)assert.equal((await f.send(menuPath)).status,200,`request ${attempt}`);
 assert.equal((await f.send(menuPath)).status,429);
 for(let attempt=1;attempt<=120;attempt++)assert.equal((await f.send('/_cloud/challenge')).status,200);
 assert.equal((await f.send('/_cloud/challenge')).status,429);
 f.advance(60_001);
 assert.equal((await f.send(menuPath)).status,200);
});

test('a slower live guest permission reply can still admit the menu',{timeout:6000},async t=>{
 const reader=createServer((_req,res)=>{
  const timer=setTimeout(()=>res.writeHead(204).end(),1500);
  res.once('close',()=>clearTimeout(timer));
 }).listen(0,'127.0.0.1');
 t.after(()=>{reader.closeAllConnections();reader.close();});
 await once(reader,'listening');
 const bound=reader.address();assert.ok(bound&&typeof bound!=='string');
 const fetchAuthority=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(input:string,init:RequestInit)=>fetchAuthority(`http://127.0.0.1:${bound.port}${new URL(input).pathname}`,init));
 const {authorize}=gatewayGuestMenu(menuEnabled,false)!;
 const f=await fixture(undefined,{authorize,respond:(_req,res)=>res.end('menu')});
 t.after(()=>f.close());
 assert.equal((await f.send(menuPath)).status,200);
});

test('public menu replaces an oversized response declared at headers with a readable 503',async()=>{
 const f=await fixture(undefined,{respond:(_req,res)=>{
  res.writeHead(200,{'content-length':String(2*1024*1024+1)});res.end('private box bytes');
 }});
 try{
  const response=await f.send(menuPath,menuAccept);
  assert.equal(response.status,503);
  assert.doesNotMatch(await response.text(),/private box bytes|public\/availability/);
 }finally{await f.close();}
});

test('public menu checks signed venue authority and stops on denial, failure or cancellation',{timeout:5000},async t=>{
 const requests:string[]=[];
 const destinations:string[]=[];
 let answer=204;
 const reader=createServer((req,res)=>{
  requests.push(`${req.method} ${req.url}`);
  if(answer===0)return;
  res.writeHead(answer,answer===302?{location:'/elsewhere'}:{}).end();
 }).listen(0,'127.0.0.1');
 t.after(()=>{reader.closeAllConnections();reader.close();});
 await once(reader,'listening');
 const bound=reader.address();assert.ok(bound&&typeof bound!=='string');
 const origin='http://127.0.0.1:'+bound.port;
 const fetchAuthority=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(input:string,init:RequestInit)=>{
  destinations.push(input);
  return fetchAuthority(origin+new URL(input).pathname,init);
 });
 const {authorize}=gatewayGuestMenu(menuEnabled,false)!;
 const f=await fixture(undefined,{authorize,respond:(_req,res)=>res.end('menu')});
 t.after(()=>f.close());
 const signedRequest='GET /guest-menu/30000000-0000-4000-8000-000000000012';
 for(const [reply,status,reads] of [[204,200,2],[404,404,1],[200,503,1],[302,503,1],[500,503,1],[0,503,1]] as const){
  answer=reply;
  assert.equal((await f.send(menuPath,{'x-waitron-venue-id':'claimed-by-visitor'})).status,status);
  assert.deepEqual(requests.splice(0),Array(reads).fill(signedRequest));
  assert.equal(f.count(),1);
 }
 const visitor=new AbortController(),reading=once(reader,'request');
 const rejected=assert.rejects(authorize({venueId},visitor.signal),{name:'AbortError'});
 await reading;
 visitor.abort();
 await rejected;
 assert.deepEqual(requests,[signedRequest]);
 assert.deepEqual([...new Set(destinations)],['http://10.79.0.3:3445/guest-menu/30000000-0000-4000-8000-000000000012']);
});

test('gateway menu options use the box’s dedicated port only with explicit opt-in',()=>{
 const mode={CLOUD_VENUE_SERVICE_LEVELS:'test'};
 assert.equal(gatewayGuestMenu(mode,false),undefined);
 assert.equal(gatewayGuestMenu({...mode,GATEWAY_LIVE_GUEST_MENU:'0'},false),undefined);
 assert.equal(gatewayGuestMenu(menuEnabled,false)?.port,8443);
});

const productionMenuEnabled={NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:'1'};

test('a redirect keeps the same reserved names as a direct guest page read',async t=>{
 for(const [env,expected] of [[menuEnabled,302],[productionMenuEnabled,503]] as const){
  const f=await fixture(undefined,{match:gatewayGuestMenu(env,false)!.match,
   respond:(_req,res)=>res.writeHead(302,{location:'/help/en'}).end()});
  t.after(()=>f.close());
  assert.equal((await f.send('/')).status,expected);
 }
});

test('production passes language-first guest links unchanged and follows only clean local redirects',async t=>{
 const seen:string[]=[];
 let location='/en/menu/comida';
 const f=await fixture(undefined,{match:gatewayGuestMenu(productionMenuEnabled,false)!.match,respond:(req,res)=>{
  seen.push(req.method+' '+req.url);
  if(req.url==='/')return res.writeHead(302,{location}).end();
  res.writeHead(200,{'content-type':'text/html'}).end('page');
 }});
 t.after(()=>f.close());
 for(const path of ['/carta','/carta/comida','/carta/en','/pedir/deli','/en/order/deli?from=a%2Fb','/fil/menu/deli',
  '/ca/carta','/ca/demanar/deli','/ca-valencia/carta','/ca-valencia/demanar/deli','/gl/carta','/gl/pedir/deli',
  '/pt-BR','/pt-BR/cardapio','/pt-BR/cardapio/deli',`/pt-BR/cardapio/deli/dish/${dishId}`]){
  for(const method of ['GET','HEAD']){
   assert.equal((await f.send(path,menuAccept,method)).status,200,path);
   assert.equal(seen.pop(),method+' '+path);
  }
 }
 const redirect=await f.send('/');
 assert.equal(redirect.headers.get('location'),location);
 for(location of ['/en/menu/comida?x=1','/en/menu/comida#dish','//en/menu/comida','relative/en/menu','/en/setup/x'])
  assert.equal((await f.send('/')).status,503,location);
});

test('production keeps staff paths, malformed guest links and page submissions off the box',async t=>{
 const f=await fixture(undefined,{match:gatewayGuestMenu(productionMenuEnabled,false)!.match,respond:(_req,res)=>res.end()});
 t.after(()=>f.close());
 for(const path of ['/pos/menu/x','/en/pos','/en/pos/x','/en/setup/x','/pt-BR/health','/en/menu/x/extra',
  '/en/menu/x%2Fy','/en/menu/x/dish/bad','/en/menu/-x','/en/abc/x','/bars/lunch/more'])
  assert.equal((await f.send(path)).status,404,path);
 assert.equal((await f.send('/en/order/deli',menuAccept,'POST','{}')).status,405);
 assert.equal(f.count(),0);
});

test('production gate forwards only menu and ordering traffic',async t=>{
 const gateKey=randomBytes(32);
 const legacy=await fixture(undefined,{gateKey,respond:(_req,res)=>res.end()});
 t.after(()=>legacy.close());
 const cookie=await accessCookie(legacy);
 t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:204}));
 for(const enabled of ['0','1']){
  const f=await fixture(undefined,{gateKey,installationId:'40000000-0000-4000-8000-000000000013',
   gatewayEnv:{NODE_ENV:'production',GATEWAY_PRODUCTION_GUEST_MENU:enabled},
   respond:(req,res)=>req.url==='/'
    ?res.writeHead(302,{Location:'/api/session'}).end()
    :res.end('fake box: '+req.url)});
  try{
   for(const path of ['/public/availability','/_cloud/challenge','/_cloud/challenge.js','/_cloud/worker.js',
    '/pos','/api/session','/management-api/session','/setup-api','/setup-assets','/recovery-api','/locked-api',
    '/print-api','/webhooks','/health','/help','/legal','/media','/public','/handover','/carry-on','/restore-clock',
    '/setup','/app','/till','/assets','/api/es?guest=1']){
    assert.equal((await f.send(path,{cookie})).status,404,path+' with switch '+enabled);
   }
   const refused=await f.send('/pos',menuAccept),card=await refused.text();
   assert.equal(refused.status,404);assert.match(card,/<main><h1>This page is unavailable\.<\/h1><\/main>/);
   const style=card.match(/<style>(.*?)<\/style>/)?.[1];assert.ok(style);
   assert.equal(refused.headers.get('content-security-policy'),`default-src 'none'; style-src 'sha256-${createHash('sha256').update(style).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
   assert.equal((await f.send('/_cloud/solve',{cookie},'POST','{}')).status,404);
   assert.equal(f.count(),0,'no denied request should reach the box');
   if(enabled==='1'){
    for(const path of [menuPath,'/_customer-menu/favicon.svg'])
     assert.equal(await (await f.send(path)).text(),'fake box: '+path);
    const redirect=await f.send('/');
    assert.equal(redirect.status,503);assert.equal(redirect.headers.get('location'),null);
    assert.equal(f.count(),3);
   }else{
    assert.equal((await f.send(menuPath)).status,404);
    assert.equal(f.count(),0);
   }
  }finally{await f.close();}
 }
});

test('production gateway requires its private reader even for a cached menu',async t=>{
 assert.equal(gatewayGuestMenu({NODE_ENV:'production'},false),undefined);
 const menu=gatewayGuestMenu(productionMenuEnabled,false);
 assert.ok(menu,'the production switch should enable menu forwarding');
 const installationId='40000000-0000-4000-8000-000000000013';
 const destinations:string[]=[];
 let permission=204;
 const reader=createServer((_req,res)=>res.writeHead(permission).end()).listen(0,'127.0.0.1');
 t.after(()=>{reader.close();reader.closeAllConnections();});
 await once(reader,'listening');
 const bound=reader.address();assert.ok(bound&&typeof bound!=='string');
 const fetchAuthority=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(input:string,init:RequestInit)=>{
  destinations.push(input);
  return fetchAuthority('http://127.0.0.1:'+bound.port+new URL(input).pathname,init);
 });
 const f=await fixture(undefined,{...menu,installationId,
  respond:(_req,res)=>res.writeHead(200,pageCache).end('sample menu')});
 t.after(()=>f.close());
 assert.equal(await (await f.send(menuPath)).text(),'sample menu');
 assert.equal(await (await f.send(menuPath)).text(),'sample menu');
 permission=404;
 assert.equal((await f.send(menuPath)).status,404);
 permission=503;
 assert.equal((await f.send(menuPath)).status,503);
 assert.equal(f.count(),1);
 assert.deepEqual(destinations,Array(5).fill(
  'http://10.79.0.3:3445/guest-menu/30000000-0000-4000-8000-000000000012/40000000-0000-4000-8000-000000000013'));
});

test('the production gateway sends its cell and the signed route hostname to the menu reader',async t=>{
 const cellId='10000000-0000-4000-8000-000000000001';
 const menu=gatewayGuestMenu({...productionMenuEnabled,GATEWAY_CELL_ID:cellId},false)!;
 const route={venueId:'20000000-0000-4000-8000-000000000002',installationId:'30000000-0000-4000-8000-000000000003',publicHostnames:['menu.example.test']};
 t.mock.method(globalThis,'fetch',async(url:string)=>new Response(null,{status:new URL(url).pathname===
  `/guest-menu/${route.venueId}/${route.installationId}/${cellId}/menu.example.test`?204:404}));
 assert.equal(await menu.authorize(route,new AbortController().signal),true);
});

test('gateway validates the public menu switch before network startup',()=>{
 const metered={GATEWAY_CELL_ID:'00000000-0000-0000-0000-000000000001',GATEWAY_TRAFFIC_MODE:'test',GATEWAY_TRAFFIC_COUNTRY:'ES',
  GATEWAY_TRAFFIC_ENVIRONMENT:'test',GATEWAY_TRAFFIC_SOCKET_DIRECTORY:'/state/traffic',GATEWAY_TRAFFIC_OPERATIONAL_SOURCES:'["127.0.0.2"]'};
 for(const [environment,expected] of [
  [metered,/guest_menu_metering_incompatible/],
  [{NODE_ENV:'production'},/guest_menu_test_mode_required/],
  [{CLOUD_VENUE_SERVICE_LEVELS:'0'},/guest_menu_test_mode_required/],
  [{CLOUD_TEST_SERVICE_PLANS:'1'},/guest_menu_test_mode_required/],
  [{GATEWAY_LIVE_GUEST_MENU:'yes'},/invalid_guest_menu_switch/],
  [{},/GATEWAY_CELL_ID required/],
  [{GATEWAY_LIVE_GUEST_MENU:'0',NODE_ENV:'production'},/GATEWAY_CELL_ID required/],
 ] as const){
  const result=spawnSync(process.execPath,[new URL('../src/gateway-cli.ts',import.meta.url).pathname],{
   encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH,GATEWAY_LIVE_GUEST_MENU:'1',CLOUD_VENUE_SERVICE_LEVELS:'test',...environment},
  });
  assert.equal(result.status,1);
  assert.match(result.stderr,expected);
 }
});

test('gateway refuses invalid or conflicting production menu settings before network startup',()=>{
 for(const [overrides,metered,expected] of [
  [{GATEWAY_PRODUCTION_GUEST_MENU:'yes'},false,/invalid_guest_menu_switch/],
  [{NODE_ENV:'test'},false,/guest_menu_production_mode_required/],
  [{CLOUD_VENUE_SERVICE_LEVELS:'test'},false,/guest_menu_production_mode_required/],
  [{CLOUD_TEST_SERVICE_PLANS:'1'},false,/guest_menu_production_mode_required/],
  [{GATEWAY_LIVE_GUEST_MENU:'1'},false,/guest_menu_switch_conflict/],
  [{},true,/guest_menu_metering_incompatible/],
 ] as const){
  assert.throws(()=>gatewayGuestMenu({...productionMenuEnabled,...overrides},metered),expected);
 }
});

test('public menu returns readable 429 when the wait expires and keeps availability separate',async()=>{
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{respond:(_req,res)=>{held.push(res);res.write('part');}});
 try{
  const first=Array.from({length:4},()=>f.send(menuPath));
  for(let i=0;i<100&&held.length<4;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(held.length,4);
  const refused=await f.send(menuPath,menuAccept);
  assert.equal(refused.status,429);
  const body=await refused.text();
  assert.match(body,/<h1>/);
  assert.doesNotMatch(body,/public\/availability/);
  assert.equal(f.count(),4);
  assert.equal((await f.send('/public/availability')).status,403);
  for(const res of held)res.end();
  await Promise.all(first);
 }finally{await f.close();}
});

test('public menu stops an oversized stream after delivering its first bytes',async()=>{
 const f=await fixture(undefined,{respond:(_req,res)=>{
  res.writeHead(200,{'content-type':'text/html'});res.write('first');
  setTimeout(()=>res.end('x'.repeat(2*1024*1024)),150).unref();
 }});
 try{
  let body='';
  await assert.rejects(new Promise<void>((resolve,reject)=>{
   const req=request({host:'127.0.0.1',port:f.bound.port,path:menuPath,headers:{
    host,'x-waitron-client-ip':'192.0.2.2','x-waitron-sni':host,
   }},res=>{
    res.on('data',chunk=>{body+=chunk;});res.on('end',resolve);res.on('error',reject);
   });
   req.on('error',reject);req.end();
  }),/aborted/);
  assert.ok(body.startsWith('first'));
  assert.ok(Buffer.byteLength(body)<=2*1024*1024);
 }finally{await f.close();}
});

test('public menu releases its slot when a box tries to upgrade the response',async()=>{
 const f=await fixture(undefined,{respond:(_req,res)=>{
  res.writeHead(101,{Connection:'Upgrade',Upgrade:'synthetic'});res.end();
 }});
 try{
  const deadline=AbortSignal.timeout(750);
  const response=await Promise.race([f.send(menuPath,menuAccept),new Promise<never>((_resolve,reject)=>{
   deadline.addEventListener('abort',()=>reject(Error('gateway gave no reply after upgrade')),{once:true});
  })]);
  assert.equal(response.status,503);
  assert.equal(f.gate.stats().menu?.active,0);
 }finally{await f.close();}
});

for(const heldRead of [1,2])test(`public menu releases the slot if the visitor leaves during authority read ${heldRead}`,async()=>{
 let entered!:()=>void,reads=0;
 const reading=new Promise<void>(resolve=>{entered=resolve;});
 const f=await fixture(undefined,{authorize:async()=>{
  if(++reads!==heldRead)return true;
  entered();return new Promise(()=>{});
 },respond:(_req,res)=>res.end('menu')});
 try{
  const req=request({host:'127.0.0.1',port:f.bound.port,path:menuPath,headers:{
   host,'x-waitron-client-ip':'192.0.2.2','x-waitron-sni':host,
  }});
  req.on('error',()=>{});req.end();
  await reading;
  req.destroy();
  for(let i=0;i<50&&f.gate.stats().menu?.active;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(f.gate.stats().menu?.active,0);
  assert.equal(f.count(),heldRead-1);
 }finally{await f.close();}
});

test('public menu returns 503 at its deadline even when the authority reader stays pending',async t=>{
 const timeout=AbortSignal.timeout;
 t.mock.method(AbortSignal,'timeout',(ms:number)=>timeout(ms===10000?100:ms));
 const f=await fixture(undefined,{authorize:()=>new Promise(()=>{}),respond:(_req,res)=>res.end()});
 try{
  const response=await Promise.race([f.send(menuPath),new Promise<never>((_resolve,reject)=>{
   timeout(750).addEventListener('abort',()=>reject(Error('gateway missed the forward deadline')),{once:true});
  })]);
  assert.equal(response.status,503);
  assert.equal(f.gate.stats().menu?.active,0);
 }finally{await f.close();}
});

const orderId='50000000-0000-4000-8000-000000000012';
const orderLive='/_order/api/live/collect';
const orderPages=['/_order/collect','/_order/t/'+'A_-9'.repeat(6),'/_order/o/'+'k.ey'.repeat(5),'/_order/back/'+orderId];
const orderPrivate=['/_order/api/order','/_order/api/table','/_order/api/table/'+orderId,'/_order/api/orders/'+orderId];
const orderReads=[orderLive,'/_order/api/live/'+orderId,`/_order/api/menu/${orderId}/es-ES`,...orderPrivate,'/_order/api/payments/'+orderId];
const orderPolicy="default-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const json={'content-type':'application/json'};
async function assertOrderRefusal(response:Response,status:number,code:string){
 assert.equal(response.status,status);
 assert.equal(response.headers.get('content-type'),'application/json');
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{error:{code,params:{}}});
}

for(const gatewayEnv of [menuEnabled,productionMenuEnabled])test(`ordering pages and reads reach the box with only the headers they need (${Object.keys(gatewayEnv)[1]})`,async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:204}));
 const seen:[string,string,string|undefined][]=[];
 const f=await fixture(undefined,{gatewayEnv,installationId:'40000000-0000-4000-8000-000000000013',respond:(req,res)=>{
  assert.deepEqual(Object.keys(req.headers).filter(name=>name!=='authorization').sort(),['accept','accept-language','connection','host']);
  seen.push([req.method!,req.url!,req.headers.authorization]);
  res.end('from the box');
 }});
 t.after(()=>f.close());
 const headers={accept:'*/*','accept-language':'es',authorization:'Bearer pass',cookie:'session=private',origin:'https://'+host};
 for(const path of [...orderPages,...orderReads]){
  const response=await f.send(path,headers);
  assert.equal(response.status,200,path);
  assert.equal(await response.text(),'from the box');
  assert.deepEqual(seen.splice(0),[['GET',path,orderPrivate.includes(path)?'Bearer pass':undefined]]);
 }
 for(const path of orderPages){
  assert.equal((await f.send(path,headers,'HEAD')).status,200,path);
  assert.deepEqual(seen.splice(0),[['HEAD',path,undefined]]);
  assert.equal((await f.send(path,headers,'POST')).status,405,path);
 }
 for(const path of orderReads){
  await assertOrderRefusal(await f.send(path,headers,'POST'),405,'request.method');
  assert.equal((await f.send(path,headers,'HEAD')).status,405,path);
 }
 assert.deepEqual(seen,[]);
});

test('an address close to an ordering address never reaches the box',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:204}));
 for(const gatewayEnv of [menuEnabled,productionMenuEnabled]){
  const f=await fixture(undefined,{gatewayEnv,installationId:'40000000-0000-4000-8000-000000000013',respond:(_req,res)=>res.end()});
  t.after(()=>f.close());
  const upper='ABCDEF00-0000-4000-8000-000000000012';
  for(const path of ['/_order','/_order/','/_order/other','/_order/api/other','/_order/api/orders/','/_order/api/orders/withdraw','/_order/api/orders/'+upper,`/_order/api/orders/${orderId}/`,`/_order/api/orders/${orderId}/other`,`/_order/api/orders/${upper}/withdraw`,`/_order/api/orders/${orderId}/withdraw/`,`/_order/api/orders/${orderId}/withdraw/${orderId}`,'/_order/api/visit','/_order/api/check/'+orderId,'/_order/api/dishes','/_order/collect/','/_order//collect','//_order/collect',
   '/_order%2fcollect','/_order/api%2Forder','/_order/../_order/collect','/_order/./collect','/_order/collect%00','/_order/collect#x','/_Order/collect',
   '/_order/t/'+'a'.repeat(21),'/_order/t/'+'a'.repeat(44),'/_order/t/'+'a'.repeat(22)+'.','/_order/o/'+'a'.repeat(15),'/_order/o/'+'a'.repeat(513),
   '/_order/back/'+upper,'/_order/api/live/'+upper,'/_order/api/live/other','/_order/api/table/'+upper,'/_order/api/table/','/_order/api/payments/','/_order/api/dishes/'+upper,`/_order/api/payments/${upper}/stop`,`/_order/api/payments/${orderId}/stop/`,'/_order/sumup/'+orderId,
   `/_order/api/menu/${orderId}`,`/_order/api/menu/${orderId}/e`,`/_order/api/menu/${orderId}/${'e'.repeat(36)}`,`/_order/api/menu/${orderId}/es_ES`]){
   const response=await f.send(path,menuAccept);
   assert.equal(response.status,404,path);
   if(path.startsWith('/_order/'))assert.match(response.headers.get('content-security-policy')!,/frame-ancestors 'none'/);
  }
  assert.equal(f.count(),0);
 }
});

test('a query on an ordering address is dropped before the box and the shared copy',async t=>{
 const targets:string[]=[];
 const f=await fixture(undefined,{respond:(req,res)=>{targets.push(req.url!);res.writeHead(200,pageCache).end('copy '+targets.length);}});
 t.after(()=>f.close());
 assert.equal((await f.send(`/_order/back/${orderId}?x=1`)).status,200);
 assert.equal((await f.send('/_order/api/order?x=/_order/api/table')).status,200);
 for(const query of ['?a=1','?','?b=2?c=3',''])assert.equal(await (await f.send(orderLive+query)).text(),'copy 3');
 assert.deepEqual(targets,['/_order/back/'+orderId,'/_order/api/order',orderLive]);
});

test('only live, menu and collect replies are shared and every other reply is no-store',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>res.writeHead(200,{...pageCache,age:'0'}).end('bill '+f.count())});
 t.after(()=>f.close());
 for(const [path,seconds] of [[orderLive,5],['/_order/api/live/'+orderId,5],[`/_order/api/menu/${orderId}/es`,60],['/_order/collect',60]] as const){
  const first=await f.send(path),second=await f.send(path);
  assert.equal(first.headers.get('cache-control'),'public, max-age='+seconds);
  assert.equal(await second.text(),await first.text(),path);
  f.advance(seconds*1000);
  assert.equal(await (await f.send(path)).text(),'bill '+f.count());
 }
 const shared=f.count();
 assert.equal(shared,8);
 for(const path of [...orderPrivate,'/_order/api/payments/'+orderId,...orderPages.slice(1)]){
  const bills:string[]=[];
  for(const phone of ['A','B']){
   const response=await f.send(path,{authorization:'Bearer '+phone});
   assert.equal(response.headers.get('cache-control'),'no-store',path);
   assert.equal(response.headers.get('age'),null);
   bills.push(await response.text());
  }
  assert.notEqual(bills[0],bills[1],path);
 }
});

test('the box’s own JSON refusals reach the phone whole and are never stored',async t=>{
 let status=401;
 const f=await fixture(undefined,{respond:(_req,res)=>{
  res.writeHead(status,{...pageCache,'content-type':'application/json; charset=utf-8','retry-after':'7','set-cookie':'private=value'});
  res.end(JSON.stringify({error:{code:'box.said',params:{status,call:f.count()}}}));
 }});
 t.after(()=>f.close());
 for(status of [401,404,409,410,429])for(const path of [orderLive,'/_order/api/order'])for(let phone=0;phone<2;phone++){
  const response=await f.send(path);
  assert.equal(response.status,status);
  assert.equal(response.headers.get('content-type'),'application/json; charset=utf-8');
  assert.equal(response.headers.get('retry-after'),'7');
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('set-cookie'),null);
  assert.deepEqual(await response.json(),{error:{code:'box.said',params:{status,call:f.count()}}});
 }
});

test('a box refusal is withheld once sharing stops',async t=>{
 let checks=0;
 const f=await fixture(undefined,{authorize:async()=>++checks<2,respond:(_req,res)=>res.writeHead(409,json).end('{"error":{}}')});
 t.after(()=>f.close());
 await assertOrderRefusal(await f.send('/_order/api/order'),404,'ordering.not_offered');
 assert.equal(f.count(),1);
});

for(const ended of ['sharing','route'])test(`an ordering reply is withheld when its ${ended} ends while the body arrives`,async t=>{
 let allowed=true,checks=0;
 const f=await fixture(undefined,{authorize:async()=>{checks++;return allowed;},respond:async(_req,res)=>{
  res.writeHead(200,{...pageCache,...json}).write('{"copy":');
  if(f.count()===1){await delay(80);if(ended==='route')f.withdraw();else allowed=false;}
  res.end(f.count()+'}');
 }});
 t.after(()=>f.close());
 await assertOrderRefusal(await f.send(orderLive),404,'ordering.not_offered');
 assert.equal(checks,2);
 if(ended==='route')return;
 allowed=true;
 assert.equal(await (await f.send(orderLive)).text(),'{"copy":2}');
});

test('a page’s HEAD passes on the box’s JSON refusal, which has no body to read',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>res.writeHead(409,json).end('{"error":{}}')});
 t.after(()=>f.close());
 assert.equal((await f.send('/_order/collect',{},'HEAD')).status,409);
});

test('box replies that are not usable become Cloud’s own refusals',async t=>{
 let respond:RequestListener=()=>{};
 const f=await fixture(undefined,{respond:(req,res)=>respond(req,res)});
 t.after(()=>f.close());
 for(const [name,status,code,reply] of [
  ['text 404',404,'ordering.not_offered',(_req,res)=>res.writeHead(404).end('404 Not Found')],
  ['text 429',429,'limit.reached',(_req,res)=>res.writeHead(429).end('busy')],
  ['text 401',503,'venue.unavailable',(_req,res)=>res.writeHead(401).end('no')],
  ['500',503,'venue.unavailable',(_req,res)=>res.writeHead(500,json).end('{"error":"database"}')],
  ['redirect',503,'venue.unavailable',(_req,res)=>res.writeHead(302,{location:'/'}).end()],
  ['cut off',503,'venue.unavailable',(_req,res)=>{res.writeHead(200,{...json,'content-length':'50'}).write('{"par');setTimeout(()=>res.destroy(),30);}],
  ['cut off refusal',503,'venue.unavailable',(_req,res)=>{res.writeHead(409,json).write('{"par');setTimeout(()=>res.destroy(),30);}],
  ['broken JSON 409',503,'venue.unavailable',(_req,res)=>res.writeHead(409,json).end('{"error":')],
  ['broken JSON 404',404,'ordering.not_offered',(_req,res)=>res.writeHead(404,json).end('{"error":')],
  ['broken JSON 429',429,'limit.reached',(_req,res)=>res.writeHead(429,json).end('{"error":')],
  ['oversized',503,'venue.unavailable',(_req,res)=>res.writeHead(200,json).end(Buffer.alloc(2*1024*1024+1))],
  ['closed',503,'venue.unavailable',req=>{req.socket.destroy();}],
 ] as [string,number,string,RequestListener][]){
  respond=reply;
  const response=await f.send(orderLive);
  if(status!==404)assert.equal(response.headers.get('retry-after'),'1',name);
  await assertOrderRefusal(response,status,code);
  const page=await f.send('/_order/collect',menuAccept);
  assert.equal(page.status,status,name);
  assert.match(page.headers.get('content-type')!,/^text\/html/);
  assert.match(page.headers.get('content-security-policy')!,/frame-ancestors 'none'/);
  assert.match(await page.text(),status===404?/<main><h1>This page is unavailable\.<\/h1><\/main>/:status===429?/<h1>Too many people are using this right now\.<\/h1><a href="">Try again<\/a>/:/We can’t take online orders right now/);
 }
});

test('a full menu address table does not report a single guest address reaching its rate',async t=>{
 const warnings:string[]=[];
 const f=await fixture(undefined,{warn:(_,limit)=>warnings.push(limit),respond:(_req,res)=>res.end()});
 t.after(()=>f.close());
 for(let i=0;i<4096;i++)assert.equal((await f.send(menuPath,{'x-waitron-client-ip':'2001:db8:'+i.toString(16)+'::1'},'POST')).status,405);
 assert.equal((await f.send(menuPath)).status,429);
 const busy=await f.send(menuPath,{accept:'text/html','accept-language':'es'}),body=await busy.text();
 assert.equal(busy.status,429);assert.equal(busy.headers.get('retry-after'),null);assert.equal(busy.headers.get('content-language'),'es');
 assert.match(body,/<h1>Hay demasiadas personas conectadas ahora mismo\.<\/h1><a href="">Reintentar<\/a>/);
 const script=body.match(/<script>(.*?)<\/script>/)?.[1];assert.ok(script);
 assert.ok(busy.headers.get('content-security-policy')!.endsWith(`; script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`));
 assert.deepEqual(warnings,[]);
});

test('ordering has its own allowance of 1,200 requests a minute for one address',async t=>{
 const warnings:string[]=[];
 const f=await fixture(undefined,{warn:(_,limit)=>warnings.push(limit),respond:(_req,res)=>res.writeHead(200,pageCache).end('ok')});
 t.after(()=>f.close());
 for(let attempt=1;attempt<=1200;attempt++)assert.equal((await f.send('/_order/collect')).status,200,`request ${attempt}`);
 f.advance(20_000);
 assert.equal((await f.send(orderLive,{},'POST')).status,429);
 assert.deepEqual(warnings,[]);
 const refused=await f.send(orderLive);
 assert.equal(refused.headers.get('retry-after'),'40');
 await assertOrderRefusal(refused,429,'limit.reached');
 assert.equal((await f.send(orderLive,{'x-waitron-client-ip':'192.0.2.3'})).status,200);
 assert.equal((await f.send(menuPath)).status,200);
 f.advance(40_000);
 for(let attempt=2;attempt<=1200;attempt++)assert.equal((await f.send(menuPath)).status,200);
 assert.equal((await f.send(menuPath,{},'HEAD')).status,429);
 assert.equal((await f.send(menuPath,{'content-length':'1'},'GET','x')).status,429);
 assert.deepEqual(warnings,['ordering']);
 assert.equal((await f.send(menuPath)).status,429);
 assert.equal((await f.send(menuPath)).status,429);
 assert.equal((await f.send(orderLive)).status,200);
 assert.deepEqual(warnings,['ordering','menus','menus']);
});

test('an ordering read with a body or an upgrade is refused before the box',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>res.end()});
 t.after(()=>f.close());
 await assertOrderRefusal(await f.send(orderLive,{'content-length':'2'},'GET','{}'),413,'request.too_large');
 await assertOrderRefusal(await f.send(orderLive,{connection:'Upgrade',upgrade:'websocket'}),413,'request.too_large');
 assert.equal(f.count(),0);
});

for(const [name,busy,free] of [['menus','/synthetic-menu',orderLive],['ordering',orderLive,'/synthetic-menu']] as const)
test(`busy ${name} at every venue leave the other kind its places`,async t=>{
 const otherHost='luna.example.test',other={host:otherHost,'x-waitron-sni':otherHost};
 const waiting:(()=>void)[]=[];
 let hold=false;
 const f=await fixture(undefined,{
  additionalRoutes:[{venueId:'30000000-0000-4000-8000-000000000013',installationId:'other-box',publicHostnames:[otherHost],staffHostname:'staff.sol.example.test',address:'127.0.0.1',port:1}],
  authorize:async()=>{if(hold&&waiting.length<16)await new Promise<void>(resolve=>{waiting.push(resolve);});return true;},
  respond:(_req,res)=>res.writeHead(200,pageCache).end('ok'),
 });
 t.after(()=>f.close());
 for(const headers of [{},other])assert.equal((await f.send(busy,headers)).status,200);
 hold=true;
 const inFlight=Promise.all([{},other].flatMap(headers=>Array.from({length:8},()=>f.send(busy,headers))));
 void inFlight.catch(()=>{});
 try{
  for(let i=0;i<200&&waiting.length<16;i++)await delay(5);
  assert.equal(waiting.length,16);
  assert.equal((await f.send(busy)).status,429);
  assert.equal((await f.send(free)).status,200);
 }finally{for(const release of waiting)release();await inFlight;}
});

test('two ordering reads hold a venue’s ordering places at the box while menus still load',async t=>{
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{respond:(req,res)=>{if(req.url===menuPath)res.end('menu');else held.push(res);}});
 const pending=[f.send('/_order/api/order'),f.send('/_order/api/table')];
 t.after(async()=>{const settled=Promise.allSettled(pending);await f.close();await settled;});
 for(let i=0;i<200&&held.length<2;i++)await delay(5);
 assert.equal(held.length,2);
 const refused=await f.send('/_order/api/order');
 assert.equal(refused.headers.get('retry-after'),'1');
 await assertOrderRefusal(refused,429,'limit.reached');
 assert.equal(held.length,2);
 assert.equal(await (await f.send(menuPath)).text(),'menu');
});

test('ordering pages carry the box’s security policy, or the agreed one when it sends none',async t=>{
 const policy=orderPolicy+"; font-src 'self'";
 let headers:Record<string,string>={};
 const f=await fixture(undefined,{respond:(_req,res)=>res.writeHead(200,{'content-type':'text/html',...headers}).end('page')});
 t.after(()=>f.close());
 for(const path of orderPages){
  headers={};
  assert.equal((await f.send(path)).headers.get('content-security-policy'),orderPolicy);
  headers={'content-security-policy':policy};
  const page=await f.send(path);
  assert.equal(page.headers.get('content-security-policy'),policy);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
 }
 assert.equal((await f.send(menuPath)).headers.get('content-security-policy'),policy);
 headers={};
 assert.equal((await f.send(menuPath)).headers.get('content-security-policy'),null);
});

test('only the venue’s main address may lead to the collection page',async t=>{
 let location='/_order/collect';
 const f=await fixture(undefined,{...gatewayGuestMenu(menuEnabled,false),authorize:async()=>true,respond:(_req,res)=>res.writeHead(302,{location}).end()});
 t.after(()=>f.close());
 for(const root of ['/','/?utm=1']){
  const response=await f.send(root);
  assert.equal(response.status,302);
  assert.equal(response.headers.get('location'),'/_order/collect');
 }
 for(const path of [menuPath,'/_order/collect'])assert.equal((await f.send(path)).status,503,path);
 for(location of ['/_order/collect?x=1','/_order/collect/','/_order/back/'+orderId,'//_order/collect'])assert.equal((await f.send('/')).status,503,location);
});

test('the production gate keeps the device app address off the public menu',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:204}));
 let location='/app';
 const f=await fixture(undefined,{gatewayEnv:productionMenuEnabled,installationId:'40000000-0000-4000-8000-000000000013',respond:(_req,res)=>res.writeHead(302,{location}).end()});
 t.after(()=>f.close());
 for(const path of ['/app','/app/es','/app?x=1'])assert.equal((await f.send(path)).status,404,path);
 assert.equal(f.count(),0);
 assert.equal((await f.send('/')).status,503);
});

function openPhone(port:number,path:string){
 const phone=request({host:'127.0.0.1',port,path,headers:{host,'x-waitron-client-ip':'192.0.2.2','x-waitron-sni':host}});
 phone.on('error',()=>{});
 phone.end();
 return {phone,headers:once(phone,'response')};
}
/** A front door whose phones never take a body, without depending on how much the kernel buffers. */
async function unreadDownloads(t:TestContext,gate:Awaited<ReturnType<typeof fixture>>['gate']){
 let started=0;
 const server=createServer((req,res)=>{res.write=()=>{started++;return false;};gate.handle(req,res);});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();server.close();});
 const address=server.address();assert.ok(address&&typeof address!=='string');
 return {open:(path:string)=>{const {phone,headers}=openPhone(address.port,path);void headers.catch(()=>{});return phone;},started:()=>started};
}
async function until(done:()=>boolean){for(let i=0;i<200&&!done();i++)await delay(5);assert.ok(done());}

test('phones that do not read their replies give their ordering places back once',async t=>{
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{respond:(req,res)=>{if(req.url==='/_order/api/table')held.push(res);else res.end('next');}});
 const pending:Promise<Response>[]=[];
 const downloads=await unreadDownloads(t,f.gate);
 const phones=[downloads.open('/_order/api/order'),downloads.open('/_order/api/order')];
 t.after(async()=>{const settled=Promise.allSettled(pending);await f.close();await settled;});
 await until(()=>downloads.started()===2);
 assert.equal((await f.send('/_order/api/table/'+orderId)).status,200);
 assert.equal(f.gate.stats().order?.active,2);
 phones[0]!.destroy();
 await until(()=>f.gate.stats().order?.active===1);
 pending.push(f.send('/_order/api/table'),f.send('/_order/api/table'));
 await until(()=>held.length===2);
 await assertOrderRefusal(await f.send('/_order/api/table'),429,'limit.reached');
 assert.equal(held.length,2);
});

test('phones asking for the same live reply at once share one box request, each with its own sharing check',async t=>{
 let checks=0,live:ServerResponse|undefined;
 const f=await fixture(undefined,{authorize:async()=>{checks++;return true;},respond:(req,res)=>{if(req.url===orderLive)live=res;else res.end('private');}});
 t.after(()=>f.close());
 const phones=Array.from({length:6},()=>f.send(orderLive));
 void Promise.allSettled(phones);
 await until(()=>live!==undefined);
 await delay(60);
 assert.equal(await (await f.send('/_order/api/order')).text(),'private');
 checks=0;
 live!.writeHead(200,pageCache).end('shared');
 for(const phone of phones){
  const response=await phone;
  assert.equal(response.status,200);
  assert.equal(await response.text(),'shared');
 }
 assert.equal(f.count(),2);
 assert.equal(checks,6);
});

test('a phone that does not read a shared ordering reply keeps nobody else waiting',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>res.writeHead(200,pageCache).end('shared')});
 t.after(()=>f.close());
 const downloads=await unreadDownloads(t,f.gate);
 downloads.open(orderLive);
 await until(()=>downloads.started()===1);
 assert.equal((await f.send(orderLive)).status,200);
 assert.equal(f.gate.stats().order?.active,1);
 assert.equal(f.count(),1);
});

test('a phone that does not read an ordering reply that cannot be stored keeps nobody else waiting',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>res.end('not shared')});
 t.after(()=>f.close());
 const downloads=await unreadDownloads(t,f.gate);
 downloads.open(orderLive);
 await until(()=>downloads.started()===1);
 assert.equal((await f.send(orderLive)).status,200);
 assert.equal(f.gate.stats().order?.active,1);
 assert.equal(f.count(),2);
});

test('a waiting phone that leaves does not end the shared ordering read it waited for',async t=>{
 let first:ServerResponse|undefined;
 const f=await fixture(undefined,{respond:(_req,res)=>{if(first)res.writeHead(200,pageCache).end('second');else first=res;}});
 t.after(()=>f.close());
 const phones=[f.send(orderLive)];
 await until(()=>first!==undefined);
 const {phone,headers}=openPhone(f.bound.port,orderLive);
 void headers.catch(()=>{});
 await delay(60);
 phone.destroy();
 phones.push(f.send(orderLive));
 void Promise.allSettled(phones);
 await delay(60);
 first!.writeHead(200,pageCache).end('first');
 for(const waiting of phones)assert.equal(await (await waiting).text(),'first');
 assert.equal(f.count(),1);
});

test('a shared ordering read stuck at a replaced box does not hold up phones at the new one',async t=>{
 let stuck:ServerResponse|undefined;
 const f=await fixture(undefined,{respond:(_req,res)=>{if(stuck)res.writeHead(200,pageCache).end('new box');else stuck=res;}});
 t.after(()=>f.close());
 void f.send(orderLive).catch(()=>{});
 await until(()=>stuck!==undefined);
 f.replaceBox();
 const response=await f.send(orderLive);
 assert.equal(response.status,200);
 assert.equal(await response.text(),'new box');
 assert.equal(f.count(),2);
});

for(const outcome of ['closed','phone left','sharing refused','not stored'])test(`the next phone takes over a shared ordering read after: ${outcome}`,async t=>{
 let first:ServerResponse|undefined,checks=0;
 const f=await fixture(undefined,{authorize:async()=>++checks!==2||outcome!=='sharing refused',respond:(_req,res)=>{
  if(first)res.writeHead(200,pageCache).end('second');else first=res;
 }});
 t.after(()=>f.close());
 const {phone,headers}=openPhone(f.bound.port,orderLive);
 void headers.catch(()=>{});
 await until(()=>first!==undefined);
 const next=f.send(orderLive);
 void next.catch(()=>{});
 await delay(60);
 assert.equal(f.count(),1);
 if(outcome==='closed')first!.destroy();
 else if(outcome==='phone left')phone.destroy();
 else first!.writeHead(200,outcome==='not stored'?{}:pageCache).end('first');
 const response=await next;
 assert.equal(response.status,200);
 assert.equal(await response.text(),'second');
 assert.equal(f.count(),2);
 if(outcome==='closed'||outcome==='sharing refused')assert.equal((await headers)[0].statusCode,outcome==='closed'?503:404);
});

test('phones whose shared ordering copy expires during the sharing check ask the box once between them',async t=>{
 let hold=false;
 const waiting:(()=>void)[]=[];
 const f=await fixture(undefined,{authorize:async()=>{if(hold)await new Promise<void>(resolve=>{waiting.push(resolve);});return true;},
  respond:async(_req,res)=>{const copy=f.count();await delay(40);res.writeHead(200,pageCache).end('copy '+copy);}});
 t.after(()=>f.close());
 assert.equal(await (await f.send(orderLive)).text(),'copy 1');
 hold=true;
 const phones=[f.send(orderLive),f.send(orderLive)];
 void Promise.allSettled(phones);
 await until(()=>waiting.length===2);
 hold=false;f.advance(5000);
 for(const release of waiting)release();
 for(const phone of phones)assert.equal(await (await phone).text(),'copy 2');
 assert.equal(f.count(),2);
});

test('private ordering reads made at once each return their own reply',async t=>{
 const held:[string|undefined,ServerResponse][]=[];
 const f=await fixture(undefined,{respond:(req,res)=>{
  held.push([req.headers.authorization,res]);
  if(held.length===2)for(const [pass,response] of held.splice(0).reverse())response.writeHead(200,pageCache).end('bill for '+pass);
 }});
 t.after(()=>f.close());
 for(const path of orderPrivate){
  const replies=await Promise.all(['Bearer A','Bearer B'].map(async authorization=>(await f.send(path,{authorization})).text()));
  assert.deepEqual(replies,['bill for Bearer A','bill for Bearer B'],path);
 }
});

test('a HEAD on an ordering page leaves the next GET its whole body',async t=>{
 const f=await fixture(undefined,{respond:(_req,res)=>res.writeHead(200,{...pageCache,'content-length':'4'}).end('page')});
 t.after(()=>f.close());
 for(const path of orderPages){
  const head=await f.send(path,{},'HEAD');
  assert.equal(head.headers.get('content-length'),'4');
  assert.equal(await head.text(),'');
  assert.equal(await (await f.send(path)).text(),'page',path);
 }
 assert.equal(f.count(),8);
});

test('two venues reading the same ordering address at once each get their own box’s reply',async t=>{
 const otherHost='luna.example.test',staffHostname='staff.luna.example.test',held:[string,ServerResponse][]=[];
 const f=await fixture(undefined,{additionalRoutes:[{venueId:'30000000-0000-4000-8000-000000000013',installationId:'other-box',publicHostnames:[otherHost],staffHostname,address:'127.0.0.1',port:1}],
  respond:(req,res)=>{
   held.push([req.headers.host!,res]);
   if(held.length===2)for(const [box,response] of held.splice(0).reverse())response.writeHead(200,pageCache).end(box);
  }});
 t.after(()=>f.close());
 for(const path of [orderLive,orderLive,'/_order/api/order']){
  const replies=await Promise.all(([{},{host:otherHost,'x-waitron-sni':otherHost}] as Record<string,string>[]).map(async headers=>(await f.send(path,headers)).text()));
  assert.deepEqual(replies,['staff.sol.example.test',staffHostname],path);
 }
 assert.equal(f.count(),4);
});

for(const [failure,fail] of [
 ['closed',(_req,res)=>{res.destroy();}],
 ['cut off',(_req,res)=>{res.writeHead(200,json).write('{"par');setTimeout(()=>res.destroy(),30);}],
 ['stalled',(_req,res)=>{res.writeHead(200,json).write('{"par');}],
] as [string,RequestListener][])test(`an ordering place comes back after the box’s reply is ${failure}`,{timeout:15000},async t=>{
 const f=await fixture(undefined,{respond:(req,res)=>{if(f.count()<3)fail(req,res);else res.end('ok');}});
 t.after(()=>f.close());
 const started=performance.now();
 for(const response of await Promise.all([f.send('/_order/api/order'),f.send(orderLive)]))await assertOrderRefusal(response,503,'venue.unavailable');
 assert.ok(performance.now()-started<10_000);
 assert.equal(f.gate.stats().order?.active,0);
 assert.equal((await f.send(orderLive)).status,200);
});

const orderSends=['visits','check','orders','dishes/'+orderId,'call','cancel','split','payments',`payments/${orderId}/stop`,`orders/${orderId}/withdraw`].map(name=>'/_order/api/'+name);
const ordersPath='/_order/api/orders';
const own={...json,origin:'https://'+host};
type Gate=Awaited<ReturnType<typeof fixture>>;
const post=(f:Gate,headers:Record<string,string|string[]>={},body='{}',path=ordersPath)=>f.send(path,{...own,...headers} as Record<string,string>,'POST',body);
async function readBody(req:IncomingMessage){const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk);return Buffer.concat(chunks).toString();}
const answer=(res:ServerResponse,status=200)=>res.writeHead(status,json).end('{"taken":true}');
/** A phone the test can hang up. With a length above its two bytes, it never finishes sending. */
function openOrder(f:Gate,length=2){
 const phone=request({host:'127.0.0.1',port:f.bound.port,path:ordersPath,method:'POST',headers:{host,'x-waitron-client-ip':'192.0.2.2','x-waitron-sni':host,...own,'content-length':String(length)}});
 phone.on('error',()=>{});phone.write('{}');
 return phone;
}
/** A box that keeps the first two orders, so the next one waits for a place. */
async function busyBox(t:TestContext,next:(req:IncomingMessage,res:ServerResponse)=>unknown=(_req,res)=>answer(res),authorize?:()=>Promise<boolean>){
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{authorize,respond:async(req,res)=>{await readBody(req);if(held.length<2)held.push(res);else await next(req,res);}});
 const pending=[post(f),post(f)];
 t.after(async()=>{const settled=Promise.allSettled(pending);await f.close();await settled;});
 await until(()=>held.length===2);
 return {f,held,release:()=>{for(const res of held)answer(res);}};
}

for(const gatewayEnv of [menuEnabled,productionMenuEnabled])test(`a guest’s send reaches the box unchanged with only the headers it needs (${Object.keys(gatewayEnv)[1]})`,async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:204}));
 const seen:unknown[]=[];
 const f=await fixture(undefined,{gatewayEnv,installationId:'40000000-0000-4000-8000-000000000013',respond:async(req,res)=>{
  seen.push([req.method,req.url,req.headers,await readBody(req)]);
  res.writeHead(200,{...pageCache,...json,'set-cookie':'a=b'}).end('{"ok":1}');
 }});
 t.after(()=>f.close());
 const passed={origin:'https://'+host,'content-type':'Application/JSON ; charset=utf-8',authorization:'Bearer pass','accept-language':'es',accept:'*/*'};
 for(const path of orderSends){
  const response=await post(f,{...passed,cookie:'a=b','content-encoding':'gzip'},'{"é":1}',path+'?x=1');
  assert.equal(response.status,200,path);
  assert.equal(await response.text(),'{"ok":1}');
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('set-cookie'),null);
  assert.deepEqual(seen.splice(0),[['POST',path,{...passed,host:'staff.sol.example.test','content-length':'8',connection:'close'},'{"é":1}']]);
  for(const method of ['GET','PUT','DELETE','OPTIONS']){
   const refused=await f.send(path,own,method);
   assert.equal(refused.headers.get('access-control-allow-origin'),null);
   await assertOrderRefusal(refused,405,'request.method');
  }
  assert.equal((await f.send(path,own,'HEAD')).status,405);
 }
 assert.deepEqual(seen,[]);
});

test('the bill a waiter accepted an order into reaches the phone that asks about it or takes it back',async t=>{
 const sent={state:'sent',submissionId:orderId,billId:'50000000-0000-4000-8000-000000000013'};
 const f=await fixture(undefined,{respond:async(req,res)=>{await readBody(req);res.writeHead(200,json).end(JSON.stringify(sent));}});
 t.after(()=>f.close());
 const status=`${ordersPath}/${orderId}`,withdrawal=status+'/withdraw';
 assert.deepEqual(await(await f.send(status,{authorization:'Bearer pass'})).json(),sent);
 assert.deepEqual(await(await post(f,{authorization:'Bearer pass'},'{}',withdrawal)).json(),sent);
});

test('another website’s send, and one that is not JSON of a stated size, never reach the box',async t=>{
 const f=await fixture(undefined,{respond:async(req,res)=>{await readBody(req);answer(res);}});
 t.after(()=>f.close());
 await assertOrderRefusal(await f.send(ordersPath,json,'POST','{}'),403,'request.foreign');
 for(const origin of ['','null','http://'+host,`https://${host}:444`,`https://${host}:443`,`https://${host}/`,'https://evil.example.test',`https://${host}.evil.test`,'https://staff.sol.example.test',['https://'+host,'https://'+host]])
  await assertOrderRefusal(await post(f,{origin}),403,'request.foreign');
 await assertOrderRefusal(await f.send(ordersPath,{origin:own.origin},'POST','{}'),400,'request.invalid');
 for(const type of ['','text/plain','text/plain; application/json','application/x-www-form-urlencoded','application/jsonp','application/json, text/plain'])
  await assertOrderRefusal(await post(f,{'content-type':type}),400,'request.invalid');
 await assertOrderRefusal(await post(f,{},'x'.repeat(65_537)),413,'request.too_large');
 await assertOrderRefusal(await post(f,{'transfer-encoding':'chunked'}),413,'request.too_large');
 await assertOrderRefusal(await post(f,{connection:'Upgrade',upgrade:'websocket'}),413,'request.too_large');
 const unsized=connect(f.bound.port,'127.0.0.1');
 unsized.write(`POST ${ordersPath} HTTP/1.1\r\nHost: ${host}\r\nX-Waitron-Client-IP: 192.0.2.2\r\nX-Waitron-SNI: ${host}\r\nOrigin: ${own.origin}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n`);
 let reply='';for await(const chunk of unsized)reply+=chunk;
 assert.match(reply,/^HTTP\/1\.1 413 /);
 assert.equal(f.count(),0);
 assert.equal((await post(f,{},'x'.repeat(65_536))).status,200);
});

test('phones that stall while sending hold no place at the box',async t=>{
 const f=await fixture(undefined,{respond:async(req,res)=>{await readBody(req);answer(res);}});
 t.after(()=>f.close());
 const slow=Array.from({length:4},()=>openOrder(f,100));
 await delay(80);
 assert.equal((await post(f)).status,200);
 assert.equal(f.count(),1);
 for(const phone of slow)phone.destroy();
});

for(const change of ['sharing stopped','route gone','box replaced'])test(`the box’s answer to a send comes back after: ${change}`,async()=>{
 for(const status of [200,409]){
  let allowed=true;
  const f=await fixture(undefined,{authorize:async()=>allowed,respond:async(req,res)=>{
   await readBody(req);
   if(change==='sharing stopped')allowed=false;else if(change==='route gone')f.withdraw();else f.replaceBox();
   answer(res,status);
  }});
  try{
   const response=await post(f);
   assert.equal(response.status,status);
   assert.equal(await response.text(),'{"taken":true}');
  }finally{await f.close();}
 }
});

for(const [failure,fail] of [
 ['silent',()=>{}],
 ['gone before it replies',res=>{res.destroy();}],
 ['cut off in its reply',res=>{res.writeHead(200,{...json,'content-length':'50'}).write('{"par');setTimeout(()=>res.destroy(),20);}],
] as [string,(res:ServerResponse)=>void][])test(`a send is never repeated by Cloud, and the phone’s own repeat gets the first answer: ${failure}`,{timeout:15000},async t=>{
 const taken=new Map<string,number>();
 const f=await fixture(undefined,{respond:async(req,res)=>{
  const id=await readBody(req);
  if(taken.has(id)){res.writeHead(200,json).end(String(taken.get(id)));return;}
  taken.set(id,taken.size+1);fail(res);
 }});
 t.after(()=>f.close());
 const unknown=await post(f,{},'"id-1"');
 await delay(100);
 assert.equal(f.count(),1);
 assert.equal(unknown.headers.get('retry-after'),'1');
 await assertOrderRefusal(unknown,503,'venue.unavailable');
 assert.equal(await (await post(f,{},'"id-1"')).text(),'1');
 assert.equal(f.count(),2);
});

for(const [change,status,code] of [['box replaced',404,'ordering.not_offered'],['route gone',404,'ordering.not_offered'],['sharing stopped',404,'ordering.not_offered'],['permission unknown',503,'venue.unavailable']] as const)
for(const moment of ['waits for a place','is being permitted'])test(`a send does not reach the box after: ${change} while it ${moment}`,async t=>{
 let checks=0,verdict=async()=>true;
 const apply=()=>{if(change==='box replaced')f.replaceBox();else if(change==='route gone')f.withdraw();else verdict=async()=>{if(change==='permission unknown')throw Error('offline');return false;};};
 const {f,release}=await busyBox(t,undefined,async()=>{if(++checks===3&&moment==='is being permitted')apply();return verdict();});
 const third=post(f);
 await delay(80);
 if(moment==='waits for a place')apply();
 release();
 await assertOrderRefusal(await third,status,code);
 assert.equal(f.count(),2);
});

test('a phone that leaves while its send waits for a place sends nothing',async t=>{
 const {f,release}=await busyBox(t);
 const phone=openOrder(f);
 await delay(80);phone.destroy();await delay(50);
 release();
 await delay(150);
 assert.equal(f.count(),2);
});

test('a phone that leaves does not cut off a send the box has, which keeps its place until the box answers',async t=>{
 const held:ServerResponse[]=[];let cut=0;
 const f=await fixture(undefined,{respond:async(req,res)=>{res.once('close',()=>{if(!res.writableFinished)cut++;});await readBody(req);held.push(res);}});
 t.after(()=>f.close());
 const phones=[openOrder(f),openOrder(f)];
 await until(()=>held.length===2);
 for(const phone of phones)phone.destroy();
 await delay(150);
 assert.equal(cut,0);
 assert.equal(f.gate.stats().send?.active,2);
 for(const res of held)answer(res);
 await until(()=>f.gate.stats().send?.active===0);
 assert.equal(cut,0);
});

test('a send that waited for its place still gives the box its own ten seconds',{timeout:20000},async t=>{
 const {f,release}=await busyBox(t,async(_req,res)=>{res.writeHead(200,json).write(' ');await delay(3500);res.write(' ');await delay(3000);res.end('{}');});
 const third=post(f);
 await delay(4300);
 release();
 assert.equal((await third).status,200);
});

test('two sends fill a venue’s sending places: a third waits five seconds while reads and menus go on',{timeout:20000},async t=>{
 const {f,held}=await busyBox(t);
 // A byte now and then keeps the box from looking silent, which would end the two sends at five seconds as well.
 for(const res of held)res.writeHead(200,json);
 const drip=setInterval(()=>{for(const res of held)res.write(' ');},500);
 t.after(()=>clearInterval(drip));
 const started=performance.now(),third=post(f);
 assert.equal((await f.send('/_order/api/order')).status,200);
 assert.equal((await f.send(menuPath)).status,200);
 const refused=await third,waited=performance.now()-started;
 assert.equal(refused.headers.get('retry-after'),'1');
 await assertOrderRefusal(refused,429,'limit.reached');
 assert.ok(waited>=4900,String(waited));
 assert.equal(f.count(),4);
});

test('a send goes on while reads and menus fill their places',async t=>{
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{respond:async(req,res)=>{await readBody(req);if(req.method==='POST')answer(res);else held.push(res);}});
 const pending=['/_order/api/order','/_order/api/table',...Array<string>(4).fill(menuPath)].map(path=>f.send(path));
 t.after(async()=>{const settled=Promise.allSettled(pending);await f.close();await settled;});
 await until(()=>held.length===6);
 const started=performance.now();
 assert.equal((await post(f)).status,200);
 // The held reads end by themselves after five seconds, which would let a send that shares their places through.
 assert.ok(performance.now()-started<3000);
});

test('sends have their own allowance of 240 a minute for one address',async t=>{
 const f=await fixture(undefined,{collectionLimit:241,respond:async(req,res)=>{await readBody(req);answer(res);}});
 t.after(()=>f.close());
 for(let attempt=1;attempt<=300;attempt++)assert.equal((await f.send('/_order/collect')).status,200);
 for(let attempt=1;attempt<=240;attempt++)assert.equal((await post(f)).status,200,`send ${attempt}`);
 f.advance(20_000);
 const refused=await post(f);
 assert.equal(refused.headers.get('retry-after'),'40');
 await assertOrderRefusal(refused,429,'limit.reached');
 assert.equal((await post(f,{'x-waitron-client-ip':'192.0.2.3'})).status,200);
 assert.equal((await f.send(orderLive)).status,200);
 f.advance(40_000);
 assert.equal((await post(f)).status,200);
});

const orderWords={en:'We can’t take online orders right now.',es:'Ahora mismo no podemos aceptar pedidos en línea.'};
const areaLive='/_order/api/live/'+orderId;
const venueSays=(name:unknown,phone:unknown)=>JSON.stringify({venue:{name,phone},ordering:{state:'open'}});
type MenuFixture=NonNullable<Parameters<typeof fixture>[1]>;
/** A box that answers until `answers` says otherwise. A `root` is where `/` leads; without one it is a menu page. */
async function venueBox(t:TestContext,more:Partial<MenuFixture>={}){
 const box:{answers:'yes'|'closed'|'silent'|'broken'|'stalled'|'oversized';live:string;area:string;root?:string}={answers:'yes',live:venueSays('Casa Sol','922 123 456'),area:venueSays('Terraza','922 000 111'),root:'/_order/collect'};
 const f=await fixture(undefined,{...gatewayGuestMenu(menuEnabled,false),authorize:async()=>true,respond:async(req,res)=>{
  if(box.answers==='closed')res.destroy();
  else if(box.answers==='silent')return;
  else if(box.answers==='broken')res.writeHead(200).write('the first part',()=>res.destroy());
  else if(box.answers==='stalled')res.writeHead(200).write('the first part');
  else if(box.answers==='oversized'){res.writeHead(200);res.write(Buffer.alloc(1024*1024));res.write(Buffer.alloc(1024*1024));res.end('x');}
  else if(req.url===orderLive||req.url===areaLive)res.writeHead(200,json).end(req.url===orderLive?box.live:box.area);
  else if(req.url!.split('?')[0]==='/'&&box.root)res.writeHead(302,{location:box.root}).end();
  else if(req.method==='POST'){await readBody(req);answer(res);}
  else res.end('from the box');
 },...more});
 t.after(()=>f.close());
 const page=async(path='/_order/collect',headers:Record<string,string>={})=>{
  const response=await f.send(path,{...menuAccept,...headers});
  return {status:response.status,headers:response.headers,body:await response.text()};
 };
 /** What a guest is shown once the box has gone. */
 const without=async(path?:string,headers?:Record<string,string>)=>{
  box.answers='closed';
  const shown=await page(path,headers);
  box.answers='yes';
  assert.equal(shown.status,503);
  return shown.body;
 };
 return {f,box,page,without};
}

test('ordering pages show the venue’s name and phone number while its box cannot be reached',async t=>{
 const {f,box,page}=await venueBox(t);
 await f.send(orderLive);
 box.answers='closed';
 for(const [language,call] of [['en','Call'],['es','Llamar al']] as const)for(const path of orderPages){
  const {status,headers,body}=await page(path,{'accept-language':language});
  assert.equal(status,503,path);
  assert.match(headers.get('content-type')!,/^text\/html/);
  assert.equal(headers.get('retry-after'),'1');
  assert.equal(headers.get('cache-control'),'no-store');
  assert.equal(headers.get('content-language'),language);
  assert.match(headers.get('content-security-policy')!,/style-src 'sha256-[^']+'; frame-ancestors 'none'/);
  assert.ok(body.includes('<title>Casa Sol</title>'));
  const [light,dark]=body.split('prefers-color-scheme:dark');
  assert.match(light!,/a\{[^}]*background:#007392;color:#fff;.*a:hover\{background:#09607a\}/);
  assert.match(light!,/a:focus-visible\{outline:2px solid #007392;/);assert.match(dark!,/a:focus-visible\{outline-color:#71cfeb\}/);
  assert.match(dark!,/a\{background:#71cfeb;color:#001016\}a:hover\{background:#8ae2fd\}/);
  assert.ok(body.includes(`<h1>Casa Sol</h1><p>${orderWords[language]}</p><a href="tel:922123456">${call} 922 123 456</a></main>`),body);
 }
 assert.match((await page(menuPath)).body,/We can’t open this menu right now.*Try again/);
 await assertOrderRefusal(await f.send(orderLive),503,'venue.unavailable');
});

test('a browser asking for Catalan, Galician or Basque gets the phone page in Spanish',async t=>{
 const {box,page}=await venueBox(t);
 box.answers='closed';
 for(const [language,want] of [['ca','es'],['gl','es'],['eu-ES','es'],['ca, en;q=0.5','es'],['en, ca;q=0.5','en'],['ca;q=0','en'],['fr','en']] as const){
  const {headers,body}=await page('/_order/collect',{'accept-language':language});
  assert.equal(headers.get('content-language'),want,language);
  assert.ok(body.includes(`<h1>${orderWords[want]}</h1>`),language);
 }
});

test('with no name or number known, the sentence is the heading and there is no button',async t=>{
 const {without}=await venueBox(t);
 const body=await without();
 assert.ok(body.includes(`<title>${orderWords.en}</title>`));
 assert.ok(body.includes(`<h1>${orderWords.en}</h1></main>`),body);
});

test('the main address shows the phone page only while it leads to the collection page',async t=>{
 const {f,box,without}=await venueBox(t);
 await f.send(orderLive);
 for(const [root,shown] of [[undefined,false],['/_order/collect',true],[menuPath,false],['/_order/collect',true],[undefined,false]] as const){
  box.root=root;
  await f.send('/?utm=1');
  for(const path of ['/','/?utm=1'])assert.equal((await without(path)).includes('Call 922 123 456'),shown,`${path} after ${root}`);
 }
 assert.match(await without('/'),/We can’t open this menu right now.*Try again/);
});

test('a main page that breaks off partway does not stop the main address showing the phone page',async t=>{
 const {f,box,without}=await venueBox(t);
 await f.send(orderLive);await f.send('/');
 box.answers='broken';
 await assert.rejects(f.send('/'));
 assert.match(await without('/'),/Casa Sol.*Call 922 123 456/);
});

test('before its box has answered on it, the main address keeps the menu’s words',async t=>{
 const {f,without}=await venueBox(t);
 await f.send(orderLive);
 assert.match(await without('/'),/We can’t open this menu right now.*Try again/);
});

for(const [given,shown] of [
 ['<img src=x>&"Sol"','&#60;img src=x&#62;&#38;&#34;Sol&#34;'],['  Casa Sol  ','Casa Sol'],['a'.repeat(200),'a'.repeat(200)],['a'.repeat(201),undefined],['   ',undefined],['',undefined],
] as const)test(`a venue name is shown trimmed and escaped, or not at all: ${given.length} characters, ${JSON.stringify(given.slice(0,12))}`,async t=>{
 const {f,box,without}=await venueBox(t);
 box.live=venueSays(given,'922 123 456');
 await f.send(orderLive);
 const body=await without();
 assert.ok(body.includes(`<title>${shown??orderWords.en}</title>`),body);
 assert.ok(body.includes(`<h1>${shown??orderWords.en}</h1>`),body);
 assert.ok(body.includes('>Call 922 123 456</a>'));
});

test('only a phone number becomes a Call button, whose link holds only its digits and a leading plus',async t=>{
 const {f,box,without}=await venueBox(t);
 for(const [phone,link] of [['+34 (922) 12-34.56','+34922123456'],['123456','123456'],['1'.repeat(15),'1'.repeat(15)]] as const){
  box.live=venueSays('Casa Sol',phone);
  await f.send(orderLive);
  assert.ok((await without()).includes(`<a href="tel:${link}">Call ${phone}</a>`),phone);
 }
 for(const phone of [null,undefined,'','12345','1'.repeat(16),'922 123 456'+' '.repeat(20),'922+123456','922 123 456 ext 2','javascript:123456','"922123456',922123456]){
  box.live=venueSays('Casa Sol',phone);
  await f.send(orderLive);
  const body=await without();
  assert.ok(body.includes('<h1>Casa Sol</h1>'));
  assert.doesNotMatch(body,/<a /,String(phone));
 }
});

test('a live reply that names no venue reaches the phone unchanged and leaves the old name and number',async t=>{
 const {f,box,without}=await venueBox(t);
 await f.send(orderLive);
 for(box.live of ['null','[]','5','{"venue":null}','{"venue":{"phone":"922 999 999"}}',venueSays(5,'922 999 999'),'not JSON']){
  const response=await f.send(orderLive);
  assert.equal(response.status,200,box.live);
  assert.equal(await response.text(),box.live);
  assert.match(await without(),/<h1>Casa Sol<\/h1>.*Call 922 123 456/);
 }
});

test('a venue that stops sharing loses its name and number, and a box replaced meanwhile keeps them',async t=>{
 let allowed=true,arrived=()=>{};
 const {f,without}=await venueBox(t,{authorize:async()=>{arrived();return allowed;}});
 await f.send(orderLive);
 arrived=()=>{arrived=()=>{};f.replaceBox();};
 assert.equal((await f.send('/_order/collect')).status,404);
 assert.match(await without(),/Casa Sol.*Call 922 123 456/);
 allowed=false;
 assert.equal((await f.send('/_order/collect')).status,404);
 allowed=true;
 assert.doesNotMatch(await without(),/Casa Sol|<a /);
});

test('two venues each show their own name and number',async t=>{
 const other='luna.example.test',luna={host:other,'x-waitron-sni':other};
 const {f,box,without}=await venueBox(t,{additionalRoutes:[{venueId:'30000000-0000-4000-8000-000000000013',installationId:'other-box',publicHostnames:[other],staffHostname:'staff.luna.example.test',address:'127.0.0.1',port:1}]});
 await f.send(orderLive);
 box.live=venueSays('Casa Luna','922 777 888');
 await f.send(orderLive,luna);
 assert.match(await without(),/Casa Sol.*Call 922 123 456/);
 assert.match(await without('/_order/collect',luna),/Casa Luna.*Call 922 777 888/);
});

test('a seating area’s number does not replace the collection number while the venue takes collection orders',async t=>{
 const {f,box,without}=await venueBox(t);
 await f.send('/');
 await f.send(areaLive);
 assert.match(await without(),/Terraza.*Call 922 000 111/);
 await f.send(orderLive);
 await f.send(areaLive);
 assert.match(await without(),/Casa Sol.*Call 922 123 456/);
 box.root=undefined;
 await f.send('/');
 await f.send(areaLive);
 assert.match(await without(),/Terraza.*Call 922 000 111/);
});

test('a seating area’s number does not replace the collection number before the main address has answered',async t=>{
 const {f,without}=await venueBox(t);
 await f.send(orderLive);
 await f.send(areaLive);
 assert.match(await without(),/Casa Sol.*Call 922 123 456/);
});

/** Fills every place at the box for ordering reads and menus. They wait in the sharing check, so none ends by itself after 5 seconds. */
async function silentVenue(t:TestContext){
 let holding=false,held=0;
 const waiting:Promise<unknown>[]=[],releases:(()=>void)[]=[];
 const venue=await venueBox(t,{authorize:async()=>{
  if(holding){held++;await new Promise<void>(resolve=>releases.push(resolve));}
  return true;
 }});
 t.after(async()=>{for(const release of releases)release();await Promise.allSettled(waiting);});
 await venue.f.send(orderLive);await venue.f.send('/');
 const fill=async()=>{
  holding=true;
  for(const path of ['/_order/api/order','/_order/api/table',menuPath,menuPath,menuPath,menuPath])waiting.push(venue.f.send(path));
  await until(()=>held===6);
  holding=false;
 };
 return {...venue,fill};
}

test('once a box stays silent, pages that find no free place say so instead of too many requests, until it answers',{timeout:25000},async t=>{
 const {f,box,page,fill}=await silentVenue(t);
 box.answers='silent';
 const first=[page(orderPages[1]),page(orderPages[2])];
 await until(()=>f.count()===4);
 assert.equal((await page()).status,429);
 for(const {status,body} of await Promise.all(first)){assert.equal(status,503);assert.match(body,/Call 922 123 456/);}
 await fill();
 const [favicon,pass,menu,...pages]=await Promise.all([f.send('/_customer-menu/favicon.svg'),f.send('/_order/api/order'),page(menuPath),...[...orderPages,'/'].map(path=>page(path))]);
 for(const {status,body} of pages){assert.equal(status,503);assert.match(body,/Call 922 123 456/);}
 assert.equal(menu.status,503);assert.match(menu.body,/We can’t open this menu right now.*Try again/);
 await assertOrderRefusal(pass,429,'limit.reached');
 assert.equal(favicon.status,429);
 box.answers='yes';
 assert.equal((await post(f)).status,200);
 assert.equal((await page()).status,429);
});

test('a box that starts its reply and then stalls counts as silent',{timeout:25000},async t=>{
 const {f,box,page}=await silentVenue(t);
 box.answers='stalled';
 assert.equal((await page()).status,503);
 const stalled=[page(orderPages[1]),page(orderPages[2])];
 await until(()=>f.count()===5);
 const {status,body}=await page();
 assert.equal(status,503);assert.match(body,/Call 922 123 456/);
 for(const {status} of await Promise.all(stalled))assert.equal(status,503);
});

test('a box whose ordering page is too large does not count as silent',{timeout:25000},async t=>{
 const {box,page,fill}=await silentVenue(t);
 box.answers='oversized';
 assert.equal((await page()).status,503);
 await fill();
 assert.equal((await page()).status,429);
});

test('a replacement box does not count as silent because the old one was',{timeout:25000},async t=>{
 const {f,box,page,fill}=await silentVenue(t);
 box.answers='silent';
 assert.equal((await page()).status,503);
 f.replaceBox();
 await fill();
 assert.equal((await page()).status,429);
});

test('a guest who closes the page does not make the box count as silent',async t=>{
 const {f,box,page,fill}=await silentVenue(t);
 box.answers='silent';
 const {phone,headers}=openPhone(f.bound.port,'/_order/collect');
 void headers.catch(()=>{});
 await until(()=>f.count()===3);
 phone.destroy();
 await until(()=>f.gate.stats().order?.active===0);
 await fill();
 assert.equal((await page()).status,429);
});

test('collection attempts share ten minutes per address without blocking table orders',async t=>{
 const logs=t.mock.method(console,'error',()=>{});
 const f=await fixture(undefined,{respond:async(req,res)=>{await readBody(req);answer(res);}});
 t.after(()=>f.close());
 const ip={'x-waitron-client-ip':'2001:db8::1'};
 const body='{"collection":{}}';
 for(let i=0;i<60;i++)assert.equal((await post(f,ip,body)).status,200);
 const same={'x-waitron-client-ip':'2001:db8::2'};
 const refused=await post(f,{...same,authorization:'Bearer bogus'},body,ordersPath+'?again');
 await assertOrderRefusal(refused,429,'limit.reached');
 assert.equal(refused.headers.get('retry-after'),'600');
 f.advance(599999);
 const last=await post(f,{...ip,authorization:''},body);
 await assertOrderRefusal(last,429,'limit.reached');
 assert.equal(last.headers.get('retry-after'),'1');
 assert.equal(f.count(),60);
 assert.deepEqual(logs.mock.calls.map(call=>call.arguments),[['gateway.collection_limit_reached']]);
 assert.equal((await post(f,ip,'{"table":{}}')).status,200);
 for(const name of ['check','payments',`orders/${orderId}/withdraw`])assert.equal((await post(f,ip,body,'/_order/api/'+name)).status,200);
 assert.equal((await post(f,{},body)).status,200);
 f.advance(1);
 assert.equal((await post(f,ip,body)).status,200);
});

test('one address gets 60 collection price checks a minute, apart from its table checks and orders',async t=>{
 const warnings:string[]=[];
 const f=await fixture(undefined,{warn:(_,limit)=>warnings.push(limit),respond:async(req,res)=>{await readBody(req);answer(res);}});
 t.after(()=>f.close());
 const path='/_order/api/check',ip={'x-waitron-client-ip':'2001:db8::1'};
 const body='{"collection":{},"dishes":[]}';
 for(const other of ['{"table":{},"dishes":[]}','{"dishes":[]}','{'])
  for(let i=0;i<25;i++)assert.equal((await post(f,ip,other,path)).status,200);
 for(let i=1;i<=60;i++)assert.equal((await post(f,ip,body,path)).status,200,`check ${i}`);
 f.advance(20_000);
 const forwarded=f.count();
 const refused=await post(f,{'x-waitron-client-ip':'2001:db8::2',authorization:'Bearer bogus'},'{"table":{},"collection":null}',path+'?again');
 assert.equal(refused.headers.get('retry-after'),'40');
 await assertOrderRefusal(refused,429,'limit.reached');
 assert.deepEqual(warnings,[]);
 await assertOrderRefusal(await post(f,ip,body,path),429,'limit.reached');
 assert.deepEqual(warnings,['checks']);
 assert.equal(f.count(),forwarded);
 assert.equal((await post(f,ip,'{"dishes":[]}',path)).status,200);
 assert.equal((await post(f,ip,body)).status,200);
 assert.equal((await post(f,{},body,path)).status,200);
 f.advance(40_000);
 assert.equal((await post(f,ip,body,path)).status,200);
});

test('the gateway honours the collection setting and counts ambiguous orders',async t=>{
 const {collectionLimit}=gatewayPublicGateOptions({GATEWAY_COLLECTION_LIMIT:'2'},false);
 const warnings:string[]=[];
 const f=await fixture(undefined,{warn:(_,limit)=>warnings.push(limit),collectionLimit,respond:(_req,res)=>answer(res)});
 t.after(()=>f.close());
 assert.equal((await post(f,{},'{')).status,200);
 assert.equal((await post(f,{},'{"table":null,"collection":{}}')).status,200);
 await assertOrderRefusal(await post(f),429,'limit.reached');
 for(const body of ['{','{"collection":[]}','{"table":{},"collection":{}}'])await assertOrderRefusal(await post(f,{},body),429,'limit.reached');
 assert.deepEqual(warnings,[]);
 await assertOrderRefusal(await post(f,{},'{"collection":{}}'),429,'limit.reached');
 assert.deepEqual(warnings,['orders-2']);
 for(const value of ['0','1.5','bad'])assert.throws(()=>gatewayPublicGateOptions({GATEWAY_COLLECTION_LIMIT:value},false),/collection_limit/);
});

test('a full collection counter keeps existing limits and admits new addresses',async t=>{
 const f=await fixture(undefined,{collectionLimit:1,respond:(_req,res)=>answer(res)});
 t.after(()=>f.close());
 const send=(i:number)=>post(f,{'x-waitron-client-ip':'2001:db8:'+i.toString(16)+'::1'});
 for(let i=0;i<4096;i++)assert.equal((await send(i)).status,200);
 f.advance(60000);
 assert.equal((await send(4096)).status,200);
 await assertOrderRefusal(await send(0),429,'limit.reached');
});

test('a refusal before dispatch leaves the collection allowance intact',async t=>{
 let allowed=false;
 const f=await fixture(undefined,{collectionLimit:1,authorize:async()=>allowed,respond:(_req,res)=>answer(res)});
 t.after(()=>f.close());
 assert.equal((await post(f)).status,404);
 allowed=true;
 assert.equal((await post(f)).status,200);
});

test('only a valid collection retry for the same venue gets through a full allowance',async t=>{
 const other='luna.example.test';
 const f=await fixture(undefined,{collectionLimit:1,respond:(_req,res)=>answer(res),
  additionalRoutes:[{venueId:'30000000-0000-4000-8000-000000000013',installationId:'other-box',publicHostnames:[other],staffHostname:'staff.luna.example.test',address:'127.0.0.1',port:1}]});
 t.after(()=>f.close());
 const body=JSON.stringify({collection:{},submissionId:orderId});
 assert.equal((await post(f,{},body)).status,200);
 const elsewhere=()=>post(f,{host:other,'x-waitron-sni':other,origin:'https://'+other},body);
 await assertOrderRefusal(await elsewhere(),429,'limit.reached');
 await assertOrderRefusal(await elsewhere(),429,'limit.reached');
 assert.equal((await post(f,{},body)).status,200);
 f.advance(600000);
 const invalid='{"submissionId":"bad"}';
 assert.equal((await post(f,{},invalid)).status,200);
 await assertOrderRefusal(await post(f,{},invalid),429,'limit.reached');
 await assertOrderRefusal(await post(f,{},body),429,'limit.reached');
});

test('a higher setting remembers the first sixty valid IDs even after a missing ID',async t=>{
 const f=await fixture(undefined,{collectionLimit:62,respond:(_req,res)=>answer(res)});
 t.after(()=>f.close());
 const send=(i:number)=>post(f,{},JSON.stringify({submissionId:orderId.slice(0,-2)+String(i).padStart(2,'0')}));
 assert.equal((await post(f)).status,200);
 assert.equal((await send(1)).status,200);
 for(let i=1;i<=61;i++)assert.equal((await send(i)).status,200);
 assert.equal((await send(60)).status,200);
 await assertOrderRefusal(await send(61),429,'limit.reached');
});

test('guest pages and order replies keep the route installation ID private',async t=>{
 const installationId='40000000-0000-4000-8000-000000000013';
 const f=await fixture(undefined,{installationId,respond:(_req,res)=>{
  res.setHeader('X-Installation-Id',installationId);
  res.end('guest content');
 }});
 t.after(()=>f.close());
 for(const path of ['/',menuPath,...orderPages,...orderReads]){
  const response=await f.send(path,{authorization:'Bearer pass'});
  assert.equal(response.status,200,path);
  assert.equal(await response.text(),'guest content',path);
  assert.ok(!JSON.stringify([...response.headers]).includes(installationId),path);
 }
});
test('a withdrawn menu gives a localised retry and orders get JSON until the box returns',async t=>{
 let retained=true;
 const f=await fixture(undefined,{retryName:name=>retained&&name===host,respond:(_req,res)=>res.end('box '+f.count())});
 t.after(f.close);
 assert.equal(await (await f.send(menuPath)).text(),'box 1');
 f.withdraw();
 for(const path of ['/_order/collect','/_order/t/abcdefghijklmnopqrstuv']){
  const page=await f.send(path,menuAccept);
  assert.equal(page.status,503);
  const body=await page.text();
  assert.match(body,/<h1>We can’t take online orders right now.<\/h1><\/main>/);
 }
 const response=await f.send(menuPath,menuAccept);
 assert.equal(response.status,503);
 assert.equal(response.headers.get('retry-after'),'1');
 assert.equal(response.headers.get('cache-control'),'no-store');
 const html=await response.text();
 assert.match(html,/We can’t open this menu right now/);
 assert.match(html,/<a href="">Try again<\/a>/);
 const spanish=await f.send('/',{...menuAccept,'accept-language':'ca'});
 assert.equal(spanish.headers.get('content-language'),'es');
 assert.match(await spanish.text(),/Ahora mismo no podemos abrir esta carta/);
 assert.equal((await f.send('/',{},'HEAD')).status,503);
 for(const path of ['/book','/book/bad-']){
  const lostBooking=await f.send(path,menuAccept);
  assert.equal(lostBooking.status,503);
  assert.match(await lostBooking.text(),/No online bookings right now/);
 }
 const existing=await f.send(privatePage+'?tracking=1',menuAccept);
 assert.equal(existing.status,503);
 assert.ok((await existing.text()).includes("<h1>Your booking</h1><p>We can't open your booking right now.</p>"));
 await assertOrderRefusal(await f.send('/_book/api/days/sol'),503,'venue.unavailable');
 const order=await f.send(orderLive);
 assert.equal(order.status,503);
 assert.deepEqual(await order.json(),{error:{code:'venue.unavailable',params:{}}});
 assert.equal((await f.send('/',{'x-waitron-sni':'other.example.test'})).status,421);
 assert.equal((await f.send('/public/availability')).status,421);
 assert.equal((await f.send('/',{},'POST')).status,421);
 retained=false;assert.equal((await f.send(menuPath)).status,421);
 assert.equal(f.count(),1);
 f.replaceBox();assert.equal(await (await f.send(menuPath)).text(),'box 2');
});

const collectionOn={'X-Waitron-Collection':'1','X-Waitron-Collection-Phone':'+34 922 888 999'};
const collectionOff={'X-Waitron-Collection':'0'};
const collectionLink=/href="tel:\+34922888999"/;

test('a front page alone supplies Call and table and collection live replies cannot replace it',async t=>{
 const {f,without}=await venueBox(t,{respond(req,res){
  if(req.url==='/')res.writeHead(200,collectionOn).end('both lists');
  else if(req.url===areaLive||req.url===orderLive)res.writeHead(200,json).end(req.url===areaLive?venueSays('Table','922 000 111'):venueSays('Other','922 222 333'));
  else res.destroy();
 }});
 const response=await f.send('/');
 for(const name of Object.keys(collectionOn))assert.equal(response.headers.has(name),false);
 assert.match(await without('/en'),collectionLink);
 await f.send(areaLive);
 await f.send(orderLive);
 for(const path of ['/?open','/bar','/pedir','/fil/order/deli','/ca-valencia/demanar/deli',...orderPages]){
  const body=await without(path);
  if(path.includes('/t/'))assert.match(body,/href="tel:922000111"/);
  else {assert.match(body,collectionLink,path);assert.doesNotMatch(body,/Other|Table/);}
 }
 for(const path of ['/en/unknown','/menu/pedir','/en/menu/order','/carta'])assert.match(await without(path),/Try again/);
});

for(const [target,method,status] of [['/fil/order/deli','HEAD',404],['/ca-valencia/demanar/deli','GET',302],['/_order/collect','GET',200]] as const)
test('a direct visit learns collection until a fresh '+status+' switches it off on '+target,async t=>{
 let on=true,offline=false;
 const {f,without}=await venueBox(t,{respond(req,res){
  if(offline||req.url!==target)return res.destroy();
  if(on)res.writeHead(200,collectionOn).end();
  else res.writeHead(status,{...collectionOff,location:'/menu'}).end();
 }});
 assert.equal((await f.send(target,{},method)).status,200);
 assert.match(await without('/'),collectionLink);
 on=false;
 assert.equal((await f.send(target)).status,status);
 assert.match(await without('/'),/Try again/);
 offline=true;
 assert.doesNotMatch(await without('/_order/collect'),/tel:/);
});

test('a cached or late page cannot bring Call back after collection stops',async t=>{
 let start!:(reply:ServerResponse)=>void;
 const started=new Promise<ServerResponse>(resolve=>{start=resolve;});
 let reads=0;
 const {f,without}=await venueBox(t,{respond(req,res){
  if(req.url==='/en')start(res);
  else if(req.url==='/es'){
   reads++;
   res.writeHead(200,{...collectionOn,'cache-control':'public, max-age=60'}).end('both');
  }else if(req.url==='/pedir')res.writeHead(200,collectionOff).end();
  else res.destroy();
 }});
 await f.send('/es');
 assert.match(await without('/'),collectionLink);
 const late=f.send('/en'),reply=await started;
 await f.send('/pedir');
 reply.writeHead(200,collectionOn).end();
 await late;
 assert.equal(await (await f.send('/es')).text(),'both');
 assert.equal(reads,1);
 assert.match(await without('/'),/Try again/);
});

test('broken, malformed and refused pages leave Call alone',async t=>{
 const {f,without}=await venueBox(t,{respond(req,res){
  if(req.url==='/en')res.writeHead(200,collectionOn).end();
  else if(req.url==='/')res.writeHead(200,{'X-Waitron-Collection':'yes'}).end();
  else if(req.url==='/es')res.writeHead(200,collectionOff).write('part',()=>res.destroy());
  else if(req.url==='/gl'||req.url==='/ca')res.writeHead(req.url==='/gl'?429:503,collectionOff).end();
  else res.destroy();
 }});
 await f.send('/en');
 await f.send('/');
 await assert.rejects(f.send('/es'));
 await f.send('/gl');
 await f.send('/ca');
 assert.match(await without('/pedir'),collectionLink);
});

for(const code of [302,404])test('an interrupted '+code+' cannot clear the collection number',async t=>{
 const {f,without}=await venueBox(t,{respond(req,res){
  if(req.url==='/')res.writeHead(200,collectionOn).end();
  else if(req.url==='/pedir')res.writeHead(code,{...collectionOff,location:'/menu','content-length':'100'}).end('part');
  else res.destroy();
 }});
 await f.send('/');
 assert.equal((await f.send('/pedir')).status,code);
 assert.match(await without('/en'),collectionLink);
});

test('a guest waiting for sharing gets the latest collection choice from the box',async t=>{
 let release!:()=>void,waiting!:()=>void,first=true;
 const held=new Promise<void>(resolve=>{release=resolve;});
 const entered=new Promise<void>(resolve=>{waiting=resolve;});
 const {f,without}=await venueBox(t,{async authorize(){
  if(first){first=false;waiting();await held;}
  return true;
 },respond(req,res){
  if(req.url==='/')res.destroy();
  else res.writeHead(200,req.url==='/en'?collectionOff:collectionOn).end();
 }});
 const early=f.send('/en');
 await entered;
 await f.send('/pedir');
 assert.match(await without('/'),collectionLink);
 release();
 await early;
 assert.match(await without('/'),/Try again/);
});

test('finishing a page after sharing stops cannot restore the number',async t=>{
 let finish!:()=>void,allowed=true;
 const {f,without}=await venueBox(t,{authorize:async()=>allowed,respond(req,res){
  if(req.url!=='/en')return res.destroy();
  res.writeHead(200,collectionOn).write('first');
  finish=()=>res.end('last');
 }});
 const [page]=await openPhone(f.bound.port,'/en').headers;
 const ended=once(page,'end');
 page.resume();
 allowed=false;
 assert.equal((await f.send('/es')).status,404);
 finish();
 await ended;
 allowed=true;
 assert.match(await without('/'),/Try again/);
});

test('collection keeps its own name with the matching number and offers retry when the number goes',async t=>{
 const {f,without}=await venueBox(t,{respond(req,res){
  if(req.url==='/')res.writeHead(200,collectionOn).end();
  else if(req.url===orderLive)res.writeHead(200,json).end(venueSays('Casa Sol','+34 922 888 999'));
  else if(req.url==='/es')res.writeHead(200,{'X-Waitron-Collection':'1'}).end();
  else res.destroy();
 }});
 await f.send('/');
 await f.send(orderLive);
 assert.match(await without('/en'),/<h1>Casa Sol<\/h1>.*Call/);
 await f.send('/es');
 assert.match(await without('/pedir'),/Try again/);
});

test('printed and custom addresses share menu permission and order capacity but keep their own origins',async t=>{
 const printedHostname='v-luna.example.test',publicHostname='luna.example.test';
 const route={venueId:'30000000-0000-4000-8000-000000000013',installationId:'other-box',publicHostnames:[publicHostname,printedHostname],
  staffHostname:'staff.luna.example.test',address:'127.0.0.1',port:1};
 const headers=(name:string)=>({host:name,'x-waitron-sni':name,origin:'https://'+name});
 const printed=headers(printedHostname),custom=headers(publicHostname);
 let shared=false;
 const held:ServerResponse[]=[];
 const f=await fixture(undefined,{additionalRoutes:[route],authorize:async r=>shared&&r.publicHostnames[0]===publicHostname,
  respond:async(req,res)=>{await readBody(req);if(held.length<2)held.push(res);else answer(res);}});
 const pending:Promise<Response>[]=[];
 t.after(async()=>{const settled=Promise.allSettled(pending);await f.close();await settled;});
 assert.equal((await post(f,printed)).status,404);
 shared=true;
 for(const [to,from] of [[printed,custom],[custom,printed]] as const)
  assert.equal((await post(f,{...to,origin:from.origin})).status,403);
 assert.equal(f.count(),0);
 pending.push(post(f,printed),post(f,custom));
 await until(()=>held.length===2);
 assert.deepEqual(held.map(res=>res.req.headers.origin).sort(),[custom.origin,printed.origin]);
 for(const res of held)res.writeHead(200,json);
 const drip=setInterval(()=>{for(const res of held)res.write(' ');},500);
 try{await assertOrderRefusal(await post(f,printed),429,'limit.reached');}
 finally{clearInterval(drip);}
 assert.equal(f.count(),2);
 for(const res of held)res.end('{}');
 for(const response of await Promise.all(pending))assert.equal(response.status,200);
 assert.equal((await post(f,printed)).status,200);
 assert.equal(f.headers().origin,printed.origin);
});

for(const path of ['/_order/api/orders','/_book/api/bookings'])test(path+' the busy listener recognises a printed name and reports the same venue',async t=>{
 const {busyServer}=await import('../src/public-unavailable.ts');
 const printedHostname='v-'+venueId+'.example.test';
 const route={venueId,installationId:'first-box',publicHostnames:[host,printedHostname],
  staffHostname:'staff.sol.example.test',address:'127.0.0.1',port:1,peerPublicKey:''};
 const reported:string[]=[];
 const listener=busyServer(()=>[route],r=>reported.push(r.venueId));
 listener.listen(0,'127.0.0.1');
 t.after(()=>{listener.close();});
 await once(listener,'listening');
 const address=listener.address();assert.ok(address&&typeof address!=='string');
 const req=request({host:'127.0.0.1',port:address.port,path,
  headers:{host:printedHostname,'x-waitron-sni':printedHostname}});
 req.end();
 const [reply]=await once(req,'response');
 reply.resume();
 assert.equal(reply.statusCode,429);
 assert.deepEqual(reported,[venueId]);
});

test('a disputed name loses access even with a cached page and an older route',async t=>{
 const chosen='luna.example.test',printed='v-luna.example.test';
 const route={venueId:'30000000-0000-4000-8000-000000000013',installationId:'40000000-0000-4000-8000-000000000013',
  publicHostnames:['custom.example.test',chosen,printed],staffHostname:'staff.luna.example.test',address:'127.0.0.1',port:1};
 const gatewayEnv={...productionMenuEnabled,GATEWAY_CELL_ID:'10000000-0000-4000-8000-000000000001'};
 let blocked=false;
 t.mock.method(globalThis,'fetch',async(url:string)=>new Response(null,{status:blocked&&url.endsWith('/'+chosen)?404:204}));
 const f=await fixture(undefined,{gatewayEnv,additionalRoutes:[route],respond:(_req,res)=>res.writeHead(200,pageCache).end('sample menu')});
 t.after(()=>f.close());
 const read=(name:string)=>f.send(menuPath,{host:name,'x-waitron-sni':name});
 assert.equal((await read(chosen)).status,200);
 blocked=true;
 assert.equal((await read(chosen)).status,404);
 assert.equal((await read(printed)).status,200);
 assert.equal(f.count(),1);
});

test('a disputed name loses access without erasing the Call button on the printed address',async t=>{
 const chosen='luna.example.test',printed='v-luna.example.test';
 const route={venueId:'30000000-0000-4000-8000-000000000013',installationId:'40000000-0000-4000-8000-000000000013',
  publicHostnames:[chosen,printed],staffHostname:'staff.luna.example.test',address:'127.0.0.1',port:1};
 const gatewayEnv={...productionMenuEnabled,GATEWAY_CELL_ID:'10000000-0000-4000-8000-000000000001'};
 let venueBlocked=false,unavailable=false;
 t.mock.method(globalThis,'fetch',async(url:string)=>new Response(null,{status:venueBlocked||url.endsWith('/'+chosen)?404:unavailable?503:204}));
 const {f,without}=await venueBox(t,{gatewayEnv,additionalRoutes:[route]});
 const headers=(host:string)=>({host,'x-waitron-sni':host});
 assert.equal((await f.send(orderLive,headers(printed))).status,200);
 assert.equal((await f.send(menuPath,headers(chosen))).status,404);
 assert.match(await without('/_order/collect',headers(printed)),/tel:922123456/);
 unavailable=true;
 assert.equal((await f.send('/_order/collect',{...menuAccept,...headers(chosen)})).status,404);
 unavailable=false;
 assert.match(await without('/_order/collect',headers(printed)),/tel:922123456/);
 venueBlocked=true;
 assert.equal((await f.send(menuPath,headers(chosen))).status,404);
 venueBlocked=false;
 assert.doesNotMatch(await without('/_order/collect',headers(printed)),/tel:/);
});

const bookingPage='/_book/sol',privatePage='/_book/b/'+'a'.repeat(32);
const placePath='/_book/api/place/sol',bookingPath='/_book/api/booking';
const daysPath='/_book/api/days/sol?party=2&from=2027-01-01&to=2027-01-31';
const timesPath='/_book/api/times/sol?day=2027-01-05&party=3&zone='+orderId;
const bookBody=JSON.stringify({submissionId:orderId});
test('booking reads and readable links reach the box each time, with a key only for the private read, days and times',async t=>{
 const seen:unknown[]=[],held:[string|undefined,ServerResponse][]=[];
 let together=1;
 const {f}=await venueBox(t,{respond:(req,res)=>{
  seen.push([req.url,req.headers.authorization,req.headers.cookie]);
  held.push([req.headers.authorization,res]);
  if(held.length===together)for(const [key,response] of held.splice(0).reverse())response.writeHead(200,{'cache-control':'public, max-age=60'}).end('for '+key);
 }});
 const keyed=[daysPath,timesPath,bookingPath];
 for(const path of [bookingPage,'/book','/reservar','/ca-valencia/reservar/sol',privatePage,'/book/sol','/es/reservar/sol',placePath,...keyed]){
  for(let i=0;i<2;i++){
   const response=await f.send(path,{authorization:'Bearer secret',cookie:'staff=session'});
   assert.equal(response.status,200,path);
   assert.equal(response.headers.get('cache-control'),'no-store',path);
   assert.deepEqual(seen.splice(0),[[path,keyed.includes(path)?'Bearer secret':undefined,undefined]]);
  }
 }
 for(const path of keyed){
  for(const headers of [undefined,{authorization:'Basic secret'}]){
   assert.equal((await f.send(path,headers)).status,200,path);
   assert.deepEqual(seen.splice(0),[[path,undefined,undefined]]);
  }
  together=2;
  const keys=['Bearer first','Bearer second'];
  assert.deepEqual(await Promise.all(keys.map(async authorization=>(await f.send(path,{authorization})).text())),keys.map(key=>'for '+key),path);
  assert.deepEqual(seen.splice(0).sort(),keys.map(key=>[path,key,undefined]));
  together=1;
 }
});

test('booking writes preserve the submission, creation and refusal, with a key only for change and cancel',async t=>{
 let result=201;
 const seen:unknown[]=[];
 const {f}=await venueBox(t,{respond:async(req,res)=>{
  seen.push([req.url,req.method,req.headers.authorization,await readBody(req)]);
  res.writeHead(result,json).end(result===409?'{"error":{"code":"booking.full"}}':'{"ok":true}');
 }});
 for(const suffix of ['s','s','/change','/cancel']){
  const path=bookingPath+suffix;
  const response=await post(f,{authorization:'Bearer secret'},bookBody,path);
  assert.equal(response.status,result);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),result===409?{error:{code:'booking.full'}}:{ok:true});
  assert.deepEqual(seen.splice(0),[[path,'POST',suffix==='s'?undefined:'Bearer secret',bookBody]]);
  result=result===201?409:200;
 }
});

test('booking only admits the listed paths, methods, queries and same-origin JSON',async t=>{
 const {f}=await venueBox(t);
 for(const path of ['/es/reservar/bad-',daysPath.replace('&from','&missing'),timesPath.replace('/sol','/-sol'),
  daysPath.replace('&from=2027-01-01',''),timesPath.replace('party=3','party=%33'),'/_book/b/'+'a'.repeat(513),
  '/_book/b/'+'a'.repeat(15),placePath+'?key=x',daysPath+'&party=3',timesPath+'&extra=x',daysPath.split('?')[0]!,
  '/_book/api/booking/other','/_book/api/place/a/b','/_book/b/x',bookingPath+'/cancel/']){
  assert.equal((await f.send(path)).status,404,path);
 }
 await assertOrderRefusal(await f.send(bookingPath+'s'),405,'request.method');
 await assertOrderRefusal(await post(f,{},bookBody,placePath),405,'request.method');
 assert.equal((await f.send('/es/reservar/sol',{},'HEAD')).status,405);
 for(const path of [bookingPath+'s',bookingPath+'/change',bookingPath+'/cancel']){
  await assertOrderRefusal(await post(f,{origin:'https://other.example.test'},bookBody,path),403,'request.foreign');
  await assertOrderRefusal(await post(f,{'content-type':'text/plain'},bookBody,path),400,'request.invalid');
  await assertOrderRefusal(await post(f,{},'x'.repeat(65537),path),413,'request.too_large');
 }
 assert.equal(f.count(),0);
});

test('booking refuses a venue that no longer shares without contacting the box',async t=>{
 const {f}=await venueBox(t,{authorize:async()=>false});
 await assertOrderRefusal(await f.send(placePath),404,'booking.not_offered');
 await assertOrderRefusal(await post(f,{},bookBody,bookingPath+'s'),404,'booking.not_offered');
 assert.equal(f.count(),0);
});

test('booking counts new submissions separately from orders and lets a phone repeat one',async t=>{
 const {f}=await venueBox(t,{collectionLimit:1});
 const send=(n:number)=>post(f,{},JSON.stringify({submissionId:orderId.slice(0,-2)+String(n).padStart(2,'0')}),bookingPath+'s');
 for(let i=0;i<60;i++)assert.equal((await send(i)).status,200);
 await assertOrderRefusal(await send(60),429,'limit.reached');
 assert.equal((await send(0)).status,200);
 assert.equal((await post(f,{},JSON.stringify({submissionId:orderId.slice(0,-2)+'99'}))).status,200);
 f.advance(600000);
 assert.equal((await send(60)).status,200);
});

test('booking outages show only the booking contact and refuse API requests as JSON',async t=>{
 let offline=false;
 const {f}=await venueBox(t,{respond:(req,res)=>{
  if(offline){res.destroy();return;}
  if(req.url===bookingPage){res.writeHead(200,{'x-waitron-collection':'0'}).end();return;}
  if(req.url===placePath+'2'){res.writeHead(409,json).end(venueSays('Wrong','922 000 333'));return;}
  res.writeHead(200,json).end(req.url===placePath?venueSays('Book & Eat','922 000 111'):venueSays('Collection','922 123 456'));
 }});
 assert.equal((await f.send(placePath)).status,200);
 assert.equal((await f.send(orderLive)).status,200);
 assert.equal((await f.send(bookingPage)).status,200);
 assert.equal((await f.send(placePath+'2')).status,409);
 offline=true;
 for(const path of [bookingPage,privatePage,'/es/reservar/sol']){
  const response=await f.send(path,{'accept-language':'es'});
  assert.equal(response.status,503);
  const html=await response.text();
  assert.match(html,/Book &#38; Eat/);
  if(path===privatePage)assert.ok(html.includes('<h2>Tu reserva</h2><p>Ahora mismo no podemos abrir tu reserva.</p>'));
  else assert.ok(html.includes('<h2>Reservar mesa</h2><p>Ahora no se aceptan reservas en línea.</p>'));
  assert.match(html,/tel:922000111/);
  assert.doesNotMatch(html,/922123456/);
 }
 assert.match(await (await f.send('/_order/collect')).text(),/tel:922123456/);
 await assertOrderRefusal(await f.send(bookingPath),503,'venue.unavailable');
});

test('booking counts readable pages with booking reads and keeps writes, menus and ordering independent',{timeout:30000},async t=>{
 const warnings:string[]=[];
 const {f}=await venueBox(t,{warn:(_,limit)=>warnings.push(limit)});
 for(let i=0;i<1200;i++)assert.equal((await f.send('/es/reservar/sol')).status,200);
 await assertOrderRefusal(await f.send(timesPath),429,'limit.reached');
 assert.equal((await f.send(menuPath)).status,200);
 assert.equal((await f.send(orderLive)).status,200);
 const change=()=>post(f,{authorization:'Bearer secret'},bookBody,bookingPath+'/change');
 for(let i=0;i<240;i++)assert.equal((await change()).status,200);
 await assertOrderRefusal(await change(),429,'limit.reached');
 assert.equal((await post(f)).status,200);
 assert.deepEqual(warnings,[]);
 f.advance(60000);
 assert.equal((await change()).status,200);
 assert.equal((await f.send(timesPath)).status,200);
});

test('booking gives the box two places for reads and two more for sends',async t=>{
 const held:ServerResponse[]=[];
 const {f}=await venueBox(t,{respond:async(req,res)=>{
  await readBody(req);
  if(req.url===placePath||req.url===bookingPath+'/change')held.push(res);
  else answer(res);
 }});
 const read=()=>f.send(placePath);
 const change=()=>post(f,{authorization:'Bearer secret'},bookBody,bookingPath+'/change');
 const first=[read(),read(),change(),change()];
 await until(()=>held.length===4);
 const third=[read(),change()];
 assert.equal((await f.send(orderLive)).status,200);
 assert.equal((await post(f)).status,200);
 await assertOrderRefusal(await third[0]!,429,'limit.reached');
 assert.equal(held.length,4);
 for(const res of held)answer(res);
 await until(()=>held.length===5);
 answer(held[4]!);
 for(const response of await Promise.all([...first,third[1]!]))assert.equal(response.status,200);
});

test('booking keeps a paused page, respects a closed page and gives the offline page its own words',async t=>{
 let state=200;
 const {f}=await venueBox(t,{respond:(_,res)=>{
  if(state===503){res.destroy();return;}
  res.writeHead(state).end('paused');
 }});
 assert.equal(await (await f.send('/book')).text(),'paused');
 state=404;
 assert.equal((await f.send('/book')).status,404);
 state=503;
 const page=await f.send('/book');
 assert.equal(page.status,503);
 assert.match(await page.text(),/Book a table.*No online bookings right now\./);
});

test('a table field cannot exempt a booking submission from its allowance',async t=>{
 const {f}=await venueBox(t);
 for(let i=0;i<60;i++)assert.equal((await post(f,{},'{"table":1}',bookingPath+'s')).status,200);
 await assertOrderRefusal(await post(f,{},bookBody,bookingPath+'s'),429,'limit.reached');
});

test('a full booking counter still admits a new guest after the minute rolls over',{timeout:30000},async t=>{
 const {f}=await venueBox(t);
 const send=(i:number)=>post(f,{'x-waitron-client-ip':'2001:db8:'+i.toString(16)+'::1'},bookBody,bookingPath+'s');
 for(let i=0;i<4096;i++)assert.equal((await send(i)).status,200);
 f.advance(60000);
 assert.equal((await send(4096)).status,200);
});

test('a missing booking page gets the plain card in the browser’s language and keeps the page framing rule',async t=>{
 const {f}=await venueBox(t,{respond:(_,res)=>res.writeHead(404).end()});
 for(const path of ['/book','/book/bad-',privatePage]){
  const spanish=await f.send(path,{accept:'text/html','accept-language':'ca'});
  assert.equal(spanish.status,404);
  assert.match(await spanish.text(),/<main><h1>Esta página no está disponible\.<\/h1><\/main>/);
  const reply=await f.send(path,{accept:'text/html'});
  assert.equal(reply.status,404);
  assert.match(await reply.text(),/<main><h1>This page is unavailable\.<\/h1><\/main>/);
  assert.match(reply.headers.get('content-security-policy')!,/frame-ancestors 'none'/);
 }
});

test('a bad booking query gets a booking refusal only on a known host',async t=>{
 const {f}=await venueBox(t);
 const path=timesPath+'&party=3';
 await assertOrderRefusal(await f.send(path),404,'booking.not_offered');
 const other='other.example.test';
 assert.equal((await f.send(path,{host:other,'x-waitron-sni':other})).status,421);
});

test('booking pages drop email tracking before the box sees the link',async t=>{
 const {f}=await venueBox(t,{respond:(req,res)=>res.end(req.url)});
 for(const path of ['/book/sol','/es/reservar',bookingPage,privatePage]){
  assert.equal(await (await f.send(path+'?tracking=xyz?extra')).text(),path);
 }
});

test('gateway status counts booking reads and sends apart from ordering',async t=>{
 const {f}=await venueBox(t);
 await f.send(bookingPage);
 await post(f,{},bookBody,bookingPath+'s');
 const stats=f.gate.stats();
 assert.equal(stats.booking?.forwarded,1);
 assert.equal(stats.bookingSend?.forwarded,1);
 assert.equal(stats.order?.forwarded,0);
 assert.equal(stats.send?.forwarded,0);
});
