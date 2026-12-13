import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {main} from '../src/set-staff-bug-status-cli.ts';

const cli=new URL('../src/set-staff-bug-status-cli.ts',import.meta.url);
const venueId='00000000-0000-4000-8000-000000000001',installationId='00000000-0000-4000-8000-000000000002';
const reportId='00000000-0000-4000-8000-000000000003';
const args=(origin:string,environment='test',version='1.2.4')=>
 ['--country-origin',origin,'--environment',environment,venueId,installationId,reportId,'fixed',version];

test('the status command refuses production and an invalid version before sign-in',()=>{
 for(const [environment,version,message] of [
  ['production','1.2.4','Staff bug status is unavailable in production.'],
  ['test','01.2.4','Fixed status requires a valid release version.'],
  ['test','2147483648.0.0','Fixed status requires a valid release version.'],
 ] as const){
  const result=spawnSync(process.execPath,[cli.pathname,...args('https://cloud.example.test',environment,version)],{encoding:'utf8'});
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr,message+'\n');
 }
});

test('the status command uses signed-in proof, prints only a confirmed update, and signs out after refusal',async()=>{
 const token='c'.repeat(43),session='s'.repeat(43),csrf='a'.repeat(43);
 const requests:{url:string|undefined;method:string|undefined;body:unknown;cookie:string|undefined;csrf:unknown}[]=[];
 let method='email',replyStatus=200,replyBody:object={status:'fixed',fixedVersion:'1.2.4'};
 const server=createServer(async(req,res)=>{
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const bytes=Buffer.concat(chunks).toString();
  requests.push({url:req.url,method:req.method,body:bytes?JSON.parse(bytes):null,cookie:req.headers.cookie,csrf:req.headers['x-csrf-token']});
  const json=(value:unknown,status=200)=>{res.statusCode=status;res.setHeader('content-type','application/json');res.end(JSON.stringify(value));};
  switch(req.url){
  case '/api/account/login':
   res.setHeader('set-cookie',[`cloud_session=${session}; Path=/; HttpOnly`,`cloud_csrf=${csrf}; Path=/`]);
   return json({accountId:venueId});
  case '/api/account/action-proof':return json({methods:[method],freshUntil:null});
  case '/api/account/action-proof/email':return json({challengeToken:token});
  case '/api/account/action-proof/email/verify':
  case '/api/account/action-proof/factor':
  case '/api/account/logout':res.writeHead(204);res.end();return;
  case '/api/account/operator/venues/reports/status':return json(replyBody,replyStatus);
  default:res.writeHead(404);res.end();
  }
 });
 server.listen(0,'127.0.0.1');
 try{
  await once(server,'listening');
  const address=server.address();assert(address&&typeof address!=='string');
  for(const [proof,code,body,message] of [
   ['email',200,{status:'fixed',fixedVersion:'1.2.4'},''],
   ['app',404,{error:'not_found'},'Sent report not found.'],
   ['app',403,{error:'proof_required'},'Staff sign-in check expired.'],
   ['app',401,{error:'unauthenticated'},'Staff sign-in expired.'],
  ] as const){
   method=proof;replyStatus=code;replyBody=body;requests.length=0;
   let stdout='',stderr='';const answers=['operator@example.test','Synthetic password','123456'];
   const status=await main({args:args(`http://127.0.0.1:${address.port}`),
    stdout:(chunk:string)=>{stdout+=chunk;},stderr:(chunk:string)=>{stderr+=chunk;},
    terminal:()=>({close(){},async ask(_prompt:string,hidden?:boolean){
     assert.equal(!!hidden,answers.length<3);
     return answers.shift()!;
    }})});
   const proofPaths=proof==='email'?['/action-proof/email','/action-proof/email/verify']:['/action-proof/factor'];
   assert.deepEqual(requests.map(request=>request.url),['/login','/action-proof',...proofPaths,
    '/operator/venues/reports/status','/logout'].map(path=>'/api/account'+path));
   assert.equal(requests[1]!.method,'GET');
   assert.deepEqual(requests.at(-3)!.body,proof==='email'?{challengeToken:token,code:'123456'}:{kind:'totp',code:'123456'});
   assert.deepEqual(requests.at(-2),{url:'/api/account/operator/venues/reports/status',method:'POST',
    body:{venueId,installationId,reportId,status:'fixed',fixedVersion:'1.2.4'},cookie:`cloud_session=${session}`,csrf});
   assert.equal(requests.at(-1)!.cookie,`cloud_session=${session}`);
   assert.equal(status,message?1:0);
   assert.equal(stderr,message?message+'\n':'');
   assert.equal(stdout,message?'':'{"status":"fixed","fixedVersion":"1.2.4"}\n');
  }
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
