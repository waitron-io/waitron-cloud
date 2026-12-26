import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {main} from '../src/staff-reports-cli.ts';

const cli=new URL('../src/staff-reports-cli.ts',import.meta.url);
const readFailure='Staff reports require --country-origin and --environment test or production.\n';
async function command(args:string[],env:NodeJS.ProcessEnv){
 return new Promise<{status:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
  const child=spawn(process.execPath,[cli.pathname,...args],{env,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
  child.stdout.on('data',c=>{stdout+=c;});child.stderr.on('data',c=>{stderr+=c;});child.on('error',reject);child.on('close',status=>resolve({status,stdout,stderr}));
 });
}
test('the command refuses missing or invalid arguments before sign-in',async()=>{
 for(const args of [[],['--environment','staging','--country-origin','https://cloud.example.test'],
  ['--environment','test'],['--environment','test','--country-origin','http://cloud.example.test'],
  ['--environment','test','--country-origin','https://cloud.example.test','extra']]){
  const result=await command(args,{...process.env,DATABASE_URL:'postgres://synthetic.invalid/unused'});
  assert.equal(result.status,1);assert.equal(result.stdout,'');assert.equal(result.stderr,readFailure);
 }
});

test('the staff report command refuses production before contacting Cloud',async()=>{
 const result=await command(['--environment','production','--country-origin','https://cloud.example.test'],
  {...process.env,DATABASE_URL:'postgres://synthetic.invalid/unused'});
 assert.equal(result.status,1);
 assert.equal(result.stdout,'');
 assert.equal(result.stderr,'Staff reports are unavailable in production.\n');
});

test('the staff report command requires a terminal for sign-in',async()=>{
 const result=await command(['--environment','test','--country-origin','https://cloud.example.test'],
  {...process.env,DATABASE_URL:'postgres://synthetic.invalid/unused'});
 assert.equal(result.status,1);
 assert.equal(result.stdout,'');
 assert.equal(result.stderr,'Staff report sign-in requires a terminal.\n');
});

test('the command accepts the documented local Cloud origin',async()=>{
 const result=await command(['--environment','test','--country-origin','http://localhost:3000'],process.env);
 assert.equal(result.status,1);
 assert.equal(result.stdout,'');
 assert.equal(result.stderr,'Staff report sign-in requires a terminal.\n');
});

test('the command handles an authenticator challenge and bounds report reads and sign-out',async()=>{
 const id='00000000-0000-4000-8000-000000000001',at='2026-12-01T10:00:00.000Z';
 const challengeToken='c'.repeat(43),session='s'.repeat(43),csrf='a'.repeat(43);
 const report={installationId:id,venueId:id,reportId:id,version:'1.2.3',reportedAt:at,receivedAt:at,
  codes:[],details:{},description:'試'.repeat(2000)};
 const payload={environment:'test',reports:[report],groups:[],automaticCodes:[{code:'printer.offline',restaurants:2,lastSeen:at}]};
 let mode='regular',logoutAnswered=false;
 const requests:{url:string|undefined;body:unknown;cookie:string|undefined;csrf:unknown}[]=[];
 const server=createServer(async(req,res)=>{
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  requests.push({url:req.url,body:JSON.parse(Buffer.concat(chunks).toString()),cookie:req.headers.cookie,csrf:req.headers['x-csrf-token']});
  const json=(value:unknown,status=200)=>{res.statusCode=status;res.setHeader('content-type','application/json');res.end(JSON.stringify(value));};
  switch(req.url){
  case '/api/account/login':return json({factorRequired:true,challengeToken,expiresAt:at},202);
  case '/api/account/login/factor':
   res.setHeader('set-cookie',[`cloud_session=${session}; Path=/; HttpOnly`,`cloud_csrf=${csrf}; Path=/`]);
   return json({accountId:id});
  case '/api/account/operator/venues/reports/find':
   if(mode==='many')return json({...payload,automaticCodes:Array(101).fill(payload.automaticCodes[0])});
   if(mode==='redirect'){res.writeHead(307,{location:'/elsewhere'});res.end();return;}
   if(mode==='oversized')return json({...payload,reports:[{...report,details:{text:'x'.repeat(2*1024*1024)}}]});
   return json(payload);
  case '/api/account/logout':
   if(mode==='slow logout'){
    const timer=setTimeout(()=>{logoutAnswered=true;res.writeHead(204);res.end();},5500);
    res.once('close',()=>clearTimeout(timer));
    return;
   }
   res.writeHead(204);res.end();return;
  default:return json(payload);
  }
 });
 server.listen(0,'127.0.0.1');
 try{
  await once(server,'listening');
  const address=server.address();assert(address&&typeof address!=='string');
  for(mode of ['regular','many','oversized','redirect','slow logout']){
   requests.length=0;let stdout='',stderr='';const answers=['operator@example.test','Synthetic password','123456'];
   const status=await main({args:['--environment','test','--country-origin',`http://127.0.0.1:${address.port}`],
    stdout:text=>{stdout+=text;},stderr:text=>{stderr+=text;},
    terminal:()=>({close(){},async ask(_prompt,hidden){assert.equal(!!hidden,answers.length<3);return answers.shift()!;}})});
   assert.deepEqual(requests.map(request=>request.url),['/api/account/login','/api/account/login/factor',
    '/api/account/operator/venues/reports/find','/api/account/logout']);
   assert.deepEqual(requests[1]!.body,{challengeToken,proof:{kind:'totp',code:'123456'}});
   assert.deepEqual(requests[2],{url:'/api/account/operator/venues/reports/find',body:{environment:'test'},cookie:`cloud_session=${session}`,csrf});
   if(mode==='regular'||mode==='slow logout'){
    assert.equal(status,0,stderr);assert.deepEqual(JSON.parse(stdout),payload);
    assert.equal(logoutAnswered,false,'the command waited for the slow sign-out response');
   }
   else{assert.equal(status,1);assert.equal(stdout,'');assert.equal(stderr,'Staff report read failed.\n');}
  }
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
