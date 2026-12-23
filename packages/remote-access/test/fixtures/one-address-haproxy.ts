import assert from 'node:assert/strict';
import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer,type Server} from 'node:http';
import {connect,type ClientHttp2Session} from 'node:http2';
import type {LookupFunction} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {test,type TestContext} from 'node:test';
import {guestConnections,renderHaproxy} from '../../src/config.ts';

const hostname='sol.example.test',photo=Buffer.alloc(200*1024,1);
const route={installationId:randomUUID(),venueId:randomUUID(),staffHostname:'staff.sol.example.test',publicHostname:hostname,address:'10.77.0.2',port:443,peerPublicKey:Buffer.alloc(32,1).toString('base64')};
interface Sent {method?:'GET'|'POST';finish?:boolean}

/** The rendered proxy in front of a stand-in gate, which answers once it has the whole request. */
async function start(t:TestContext){
 const root=await mkdtemp(join(tmpdir(),'one-address-')),sessions:ClientHttp2Session[]=[];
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
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+hostname,'-addext','subjectAltName=DNS:'+hostname,'-keyout',join(root,'key.pem'),'-out',join(root,'cert.pem')],{stdio:'ignore'});
 const ca=await readFile(join(root,'cert.pem'));
 await writeFile(join(certs,'sol.pem'),Buffer.concat([ca,await readFile(join(root,'key.pem'))]));
 await writeFile(join(root,'haproxy.cfg'),renderHaproxy([route],{port:8443,publicTlsPort:8444,gatePort:8080,certificateDirectory:certs,guestOnly:true}));
 proxy=spawn('haproxy',['-db','-f',join(root,'haproxy.cfg')],{stdio:'ignore'});
 const open=(address:string,initialWindowSize=65535)=>{
  // Node passes localAddress on to the socket, though the HTTP/2 options do not declare it.
  const options={ca,localAddress:address,settings:{initialWindowSize},lookup:((_host,wanted,done)=>
   wanted.all?done(null,[{address:'127.0.0.1',family:4}]):done(null,'127.0.0.1',4)) as LookupFunction};
  const session=connect('https://'+hostname+':8443',options);
  session.on('error',()=>{});sessions.push(session);return session;
 };
 const ask=(session:ClientHttp2Session,path:string,{method='GET',finish=true}:Sent={})=>new Promise<number>(resolve=>{
  const stream=session.request({':path':path,':method':method,':authority':hostname},{endStream:finish&&method==='GET'});
  let status=0;stream.on('response',headers=>{status=headers[':status']??0;});stream.on('error',()=>{});stream.on('close',()=>resolve(status));stream.resume();
  if(method==='POST')if(finish)stream.end('{}');else stream.write('{');
 });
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
 return {open,ask,settled};
}

// 110 connections with 5 requests each are more than all the gate's places, even at four a connection.
for(const [name,sent,path,windowSize] of [
 ['requests whose bodies never finish',{method:'POST',finish:false},'/order',65535],
 ['answers that are never read',{},'/photo',0],
] as const)test(`one address with ${name} leaves another address its menu, read and order`,async t=>{
 const {open,ask,settled}=await start(t);
 for(let i=0;i<110;i++){const session=open('127.0.0.2',windowSize);for(let n=0;n<5;n++)void ask(session,path,sent);}
 await settled();
 const guest=open('127.0.0.3');
 assert.deepEqual(await Promise.all([ask(guest,'/menu'),ask(guest,'/read'),ask(guest,'/order',{method:'POST'})]),[200,200,200]);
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
