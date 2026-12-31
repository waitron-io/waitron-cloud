import assert from 'node:assert/strict';
import {test} from 'node:test';
import {portalResponse,portalErrorResponse,turnstilePortalAssets} from '../src/portal.ts';
const assets=new Map([['/index.html',{body:Buffer.from('<!doctype html><title>Synthetic portal</title>'),contentType:'text/html'}],['/app.js',{body:Buffer.from('void 0'),contentType:'text/javascript'}]]);
const policy=(response:Response)=>response.headers.get('content-security-policy')!;
for(const enabled of [false,true])test(`portal method policy ${enabled?'enabled':'disabled'} applies to assets and every error`,()=>{
 const policies=[];
 for(const [path,method,status] of [['/account','GET',200],['/app.js','GET',200],['/account','HEAD',200],['/missing','GET',404],['/account?reference=forged','GET',400],['/account','POST',405]] as const){
  const response=portalResponse(new Request('http://localhost'+path,{method}),assets,enabled);assert.equal(response.status,status);policies.push(policy(response));
 }
 policies.push(policy(portalErrorResponse(new Request('http://localhost/account'),503,enabled)));
 for(const csp of policies){
  const directives=Object.fromEntries(csp.split(';').map(part=>part.trim().split(/\s+/)).map(([name,...values])=>[name,values]));
  assert.deepEqual(directives['form-action'],enabled?["'self'",'https://eu-test.oppwa.com']:["'self'"]);assert.deepEqual(directives['frame-ancestors'],["'none'"]);assert.deepEqual(directives['object-src'],["'none'"]);assert.equal(csp.includes('*'),false);assert.equal(csp.includes('unsafe-eval'),false);
  assert.deepEqual(directives['img-src'],enabled?["'self'",'https://static.sumup.com']:["'self'"]);
  assert.deepEqual(directives['script-src'],enabled?["'self'",'https://gateway.sumup.com']:["'self'"]);
  if(enabled){assert.ok(directives['frame-src']?.includes('https://gateway.sumup.com'));assert.ok(directives['connect-src']?.includes('https://api.sumup.com'));}
  else assert.equal(csp.includes('sumup.com'),false);
 }
 assert.equal(new Set(policies).size,1);
});

import {Pool} from 'pg';
import {EmailOutbox} from '@waitron-cloud/registration';
import {startAccountServer} from '../src/server.ts';
import {request} from 'node:http';
for(const [enabled,production] of [[false,false],[true,false],[false,true]] as const)test(`the HTTP server propagates payment policy ${enabled} (production ${production}) through document errors and host refusal`,async()=>{
 const pool=new Pool({connectionString:'postgres://synthetic@127.0.0.1:1/synthetic'});
 const running=await startAccountServer({pool,outbox:new EmailOutbox({activeKeyId:'test',keys:{test:'a'.repeat(64)}}),port:0,
  config:{portalOrigin:production?'https://localhost':'http://localhost',production,rateKey:'b'.repeat(64),trustedProxyIps:[]},portalAssets:assets,planMode:'test-venue-levels',billingAccount:{accountIds:['11111111-1111-4111-8111-111111111111']},
  ...enabled?{billingMethods:{stripeAccount:'stripe-test:acct_synthetic',sumupAccount:'sumup-sandbox:MSYNTHETIC',client:{async start(){throw new Error('not called');},async verify(){throw new Error('not called');}}}}:{}});
 try{
  const address=running.server.address();assert.ok(address&&typeof address==='object');
  for(const [path,method,host,status] of [['/account','GET','localhost',200],['/app.js','GET','localhost',200],['/missing','GET','localhost',404],['/account?forged=x','GET','localhost',400],['/account','POST','localhost',405],['/account','GET','evil.example',403]] as const){
   const result=await new Promise<{status:number;policy:string}>((resolve,reject)=>{const req=request({host:'127.0.0.1',port:address.port,path,method,headers:{host}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode!,policy:res.headers['content-security-policy'] as string}));});req.on('error',reject);req.end();});
   assert.equal(result.status,status);
   assert.equal(result.policy.split(';').map(d=>d.trim()).find(d=>d.startsWith('form-action ')),enabled?"form-action 'self' https://eu-test.oppwa.com":"form-action 'self'");
   assert.equal(result.policy.includes('https://gateway.sumup.com'),enabled);
  }
 }finally{await running.close();await pool.end();}
});

test('the HTTP server refuses method settings without the synthetic-account chooser before listening',async()=>{
 const pool=new Pool({connectionString:'postgres://synthetic@127.0.0.1:1/synthetic'});let running:Awaited<ReturnType<typeof startAccountServer>>|undefined;
 try{
  await assert.rejects(async()=>{running=await startAccountServer({pool,outbox:new EmailOutbox({activeKeyId:'test',keys:{test:'a'.repeat(64)}}),port:0,
   config:{portalOrigin:'http://localhost',production:false,rateKey:'b'.repeat(64),trustedProxyIps:[]},portalAssets:assets,planMode:'test-venue-levels',
   billingMethods:{stripeAccount:'stripe-test:acct_synthetic',sumupAccount:'sumup-sandbox:MSYNTHETIC',client:{async start(){throw new Error('not called');},async verify(){throw new Error('not called');}}}});},/billing_methods.test_mode_required/);
 }finally{await running?.close();await pool.end();}
});

test('the existing payment policy and Turnstile can share the request document', () => {
 const requestAssets = new Map([['/index.html', {body: Buffer.from('<!doctype html><head></head>'), contentType: 'text/html'}]]);
 const browserCheck = turnstilePortalAssets(requestAssets, 'test-site');
 const email = policy(portalResponse(new Request('http://localhost/signup'), requestAssets, true, false, browserCheck));
 const billing = policy(portalResponse(new Request('http://localhost/account/billing'), requestAssets, true, false, browserCheck));
 const origin = 'https://challenges.cloudflare.com';
 const directives = email.split(';').map(part => part.trim().split(/\s+/));
 assert.ok(directives.find(([name]) => name === 'script-src')?.includes(origin));
 const frames = directives.find(([name]) => name === 'frame-src');
 assert.ok(frames?.includes(origin));
 assert.ok(frames?.includes('https://gateway.sumup.com'));
 assert.ok(billing.includes('https://gateway.sumup.com'));
 assert.ok(!billing.includes(origin));
});

test('the portal serves the DNS PDF module as same-origin JavaScript',async()=>{
 const path='/venue-dns-pdf.js',module='export const makeDnsPdf = () => {};';
 const response=portalResponse(new Request('http://localhost'+path),new Map([...assets,[path,{body:Buffer.from(module),contentType:'text/javascript'}]]));
 assert.equal(response.status,200);
 assert.equal(response.headers.get('content-type'),'text/javascript');
 assert.match(policy(response),/script-src 'self'/);
 assert.equal(await response.text(),module);
});

test('a live merchant cannot start a server with the test payment policy',async()=>{
 const pool=new Pool({connectionString:'postgres://synthetic@127.0.0.1:1/synthetic'});
 let running:Awaited<ReturnType<typeof startAccountServer>>|undefined;
 try{
  await assert.rejects(async()=>{running=await startAccountServer({pool,outbox:new EmailOutbox({activeKeyId:'test',keys:{test:'a'.repeat(64)}}),port:0,
   config:{portalOrigin:'https://localhost',production:true,rateKey:'b'.repeat(64),trustedProxyIps:[]},portalAssets:assets,planMode:'test-venue-levels',
   billingAccount:{accountIds:['11111111-1111-4111-8111-111111111111']},
   billingMethods:{stripeAccount:'stripe-test:acct_synthetic',sumupAccount:'sumup-live:MSYNTHETIC',client:{async start(){throw new Error('not called');},async verify(){throw new Error('not called');}}}});},/billing_methods.invalid_config/);
 }finally{await running?.close();await pool.end();}
});

test('only the test bank return allows a same-origin parent',async()=>{
 const get=(path:string,enabled=true)=>portalResponse(new Request('https://portal.test'+path),assets,enabled);
 const path='/account/billing/bank-return';
 assert.equal(get(path,false).status,404);
 assert.equal(get(path+'?reference=ignored',false).status,400);
 assert.equal(get('/account/billing?reference=ignored').status,400);
 const returned=get(path+'?reference=ignored');
 assert.equal(returned.status,200);
 assert.match(policy(returned),/frame-ancestors 'self'(;|$)/);
 assert.doesNotMatch(await returned.text(),/Synthetic portal/);
 for(const other of ['/account/billing','/account/billing/paid-plan',path+'.js','/missing'])
  assert.match(policy(get(other)),/frame-ancestors 'none'/);
});
