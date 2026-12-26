import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createSession} from '@waitron-cloud/identity';
import {AllowanceConfigStore,BillingStore,createLeaseIssuer,encodeMachine,RelayWorker,transaction,type MachineAction} from '@waitron-cloud/registration';
import {RelayGrantStore,type RelayConfig} from '../../../registration/src/relay-grants.ts';
import {makeLive} from '../../../registration/test/fixtures/live-relay.ts';
import {database} from '../fixtures.ts';
import {startAccountServer} from '../../src/server.ts';
export const paidPlan = {planMode:'test-venue-levels',allowances:{mode:'test',calendar:'UTC'}} as const;
const paidLimits = {transactional_email:'10',sms:'0',address_lookup:'0',content_translation:'0',rota_solver:'0'} as const;

type Summary = {ID:string;MessageID:string};
type Detail = {Subject:string;Text:string;HTML:string;Inline:{FileName:string}[];Attachments:{FileName:string}[]};

export async function relayFixture(){
 const db=await database(),origin='http://localhost';
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'),issuer=createLeaseIssuer(issuerKey);
 const grants:RelayConfig={mode:'local-proof',consentVersion:'local-v1',policy:{version:'local-v1',units:100,periodSeconds:3600,epoch:'2026-01-01T00:00:00.000Z',excess:'refuse',debit:'retain'},verifyOrigin:async r=>({...r,domainControl:true,httpsEndpoint:true,expiresAt:new Date(Date.now()+7200000).toISOString()})};
 const relay={mode:'local-proof',grants,payloadKeys:{activeKeyId:'p1',keys:{p1:randomBytes(32).toString('hex')}},replayKeys:{activeKeyId:'r1',keys:{r1:randomBytes(32).toString('hex')}},bounds:{version:'ample-local-v1',epoch:'2026-01-01T00:00:00.000Z',windowSeconds:3600,recipientLimit:1000,grantLimit:1000,queuedPayloadBytes:10000000,maxCounterRows:10000,recipientKeys:{activeKeyId:'b1',keys:{b1:randomBytes(32).toString('hex')}}}};
 let paid = false;
 let running:Awaited<ReturnType<typeof startAccountServer>>;
 async function start(config:unknown=relay,withPortal=false){
  running=await startAccountServer({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:false,rateKey:db.rateKey,trustedProxyIps:[]},port:0,leaseIssuer:issuer,...(paid?paidPlan:{}),...(withPortal?{portalAssets:new Map([['/index.html',{body:Buffer.from('<html>Portal</html>'),contentType:'text/html'}]])}:{}),...(config?{relay:config}: {})} as Parameters<typeof startAccountServer>[0]);
 }
 await start();
 async function venue(owner?:{accountId:string;organisationId:string},live=false){
  const accountId=owner?.accountId??randomUUID(),organisationId=owner?.organisationId??randomUUID(),venueId=randomUUID(),installationId=randomUUID(),business=randomUUID();
  if(!owner){await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);await db.pool.query('INSERT INTO cloud_credentials(account_id,email,email_verified_at) VALUES($1,$2,clock_timestamp())',[accountId,`${accountId}@example.test`]);await db.pool.query('INSERT INTO organisations(id) VALUES($1)',[organisationId]);await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[accountId,organisationId]);}
  await db.pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[business,organisationId]);
  await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venueId,organisationId,business]);
  const key=generateKeyPairSync('ed25519'),publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64url');
  await db.pool.query("INSERT INTO installations(id,venue_id,public_key,lease_expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[installationId,venueId,publicKey]);
  const session=await transaction(db.pool,c=>createSession(c,accountId));
  const approval={installationId,expectedRevision:0,consent:true as const,consentVersion:'local-v1',managementOrigin:'https://manage.example.test',expiresAt:new Date(Date.now()+3600000).toISOString()};
  const grant=await new RelayGrantStore(db.pool,grants).approve(session.token,session.csrfToken,approval);
  if(live)await makeLive(db.pool,venueId,grant.id);
  const leaseTime=Date.now();
  const leaseInput={origin,leaseId:randomUUID(),installationId,venueId,environment:live?'production' as const:'test' as const,publicKey,issuedAt:leaseTime,expiresAt:leaseTime+3600000},lease=issuer.issue(leaseInput);
  const body={version:1,messageId:randomUUID(),grantId:grant.id,grantRevision:grant.revision,class:'password_reset',recipient:'ana@example.test',displayName:'Ana',locale:'es-ES',timeZone:'Europe/Madrid',expiresAt:new Date(Date.now()+1800000).toISOString(),token:randomBytes(32).toString('base64url')};
  function proof(action:string,b:unknown=body,overrides:Record<string,unknown>={}){
   const payload=encodeMachine({origin,action:action as MachineAction,installationId,operationId:action==='email-submit'?(b as typeof body).messageId:randomUUID(),issuedAt:Date.now(),lease:JSON.stringify(lease),body:JSON.stringify(b),...overrides});
   return {payload:payload.toString('base64url'),signature:sign(null,payload,key.privateKey).toString('base64url')};
  }
  return {accountId,organisationId,installationId,venueId,publicKey,session,approval,grant,body,proof,lease,leaseInput};
 }
 async function enablePaid(v:Awaited<ReturnType<typeof venue>>){
  await new AllowanceConfigStore(db.pool).publish({revision:1,effectiveFrom:'2020-01-01',
   limits:{registered:paidLimits,connected:paidLimits,hosted:paidLimits},unpaidTrial:{content_translation:'0',rota_solver:'0'}});
  const {legal_business_id:legalBusinessId}=(await db.pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[v.venueId])).rows[0];
  const billing=new BillingStore(db.pool),scope={organisationId:v.organisationId,legalBusinessId};
  const event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'} as const});
  await billing.execute(scope,event(),{type:'ensure_business'});
  await billing.transition(scope,event(),{type:'start_trial',venueId:v.venueId,level:'connected',on:new Date().toISOString().slice(0,10)});
  await db.pool.query('UPDATE venues SET waitron_mail_paid=true WHERE id=$1',[v.venueId]);
  await running.close();
  paid=true;
  await start({...relay,testInbox:true});
 }
 /** Sends everything queued to the test inbox and returns a reader for one delivered message. */
 async function deliver(planMode:'existing'|'test-venue-levels'='existing'){
  const worker=new RelayWorker(db.pool,{mode:'local-proof',grants,payloadKeys:relay.payloadKeys,
   suppressionKeys:{activeKeyId:'s1',keys:{s1:randomBytes(32).toString('hex')}},smtpPort:Number(process.env.MAILPIT_TEST_SMTP_PORT)},
   planMode,planMode===paidPlan.planMode?paidPlan.allowances:undefined);
  while(await worker.runOnce()){}
  const get=async(route:string)=>(await fetch(process.env.MAILPIT_TEST_URL+'/api/v1/'+route,{signal:AbortSignal.timeout(15000)})).json();
  const {messages}=await get('messages?limit=1000') as {messages:Summary[]};
  // SMTP ends each line with CRLF, and ends a message without attachments with one more line break.
  return async({messageId}:{messageId:string})=>{
   const found=messages.filter(mail=>mail.MessageID===messageId+'@relay.example.test');
   assert.equal(found.length,1,messageId);
   const mail=await get('message/'+found[0]!.ID) as Detail;
   return {subject:mail.Subject,text:mail.Text.replaceAll('\r\n','\n'),html:mail.HTML,files:[...mail.Attachments,...mail.Inline].map(file=>file.FileName)};
  };
 }
 async function discardReply(envelope:unknown){
  const address=running.server.address();assert.ok(address&&typeof address!=='string');
  await new Promise<void>((resolve,reject)=>{
   const req=httpRequest({host:'127.0.0.1',port:address.port,path:'/v1/installations/email/submit',method:'POST',headers:{host:'localhost','content-type':'application/json'}},res=>{
    res.destroy();req.destroy();resolve();
   });req.once('error',reject);req.end(JSON.stringify(envelope));
  });
 }
 async function request(action:string,envelope:unknown,headers:Record<string,string>={},port?:number){
  const address=running.server.address();assert.ok(address&&typeof address!=='string');
  return new Promise<{status:number;body:any;text:string;headers:Record<string,unknown>}>((resolve,reject)=>{
   const req=httpRequest({host:'127.0.0.1',port:port??address.port,path:action.startsWith('/')?action:'/v1/installations/email/'+action,method:'POST',headers:{host:'localhost','content-type':'application/json',...headers}},res=>{
    let text='';res.on('data',b=>{text+=b;});res.once('error',reject);res.once('end',()=>{let body:unknown;try{body=JSON.parse(text);}catch{body=null;}resolve({status:res.statusCode!,body,text,headers:res.headers});});
   });req.once('error',reject);req.end(typeof envelope==='string'?envelope:JSON.stringify(envelope));
  });
 }
 const children=new Set<ReturnType<typeof spawn>>();
 async function second(config:unknown=relay,applicationName=db.schema){
  const child=spawn(process.execPath,['test/fixtures/relay-http-process.ts'],{env:process.env,stdio:['pipe','pipe','pipe']});children.add(child);
  const exited=new Promise<void>((resolve,reject)=>{child.once('error',reject);child.once('exit',()=>{children.delete(child);resolve();});});
  let error='',text='';child.stderr!.on('data',b=>error+=b);
  child.stdin!.end(JSON.stringify({schema:db.schema,applicationName,issuerKey,config,origin,keys:db.keys,rateKey:db.rateKey}));
  const port=await Promise.race([new Promise<number>(resolve=>child.stdout!.on('data',b=>{text+=b;if(text.includes('\n'))resolve(JSON.parse(text.split('\n')[0]!).port);})),exited.then(()=>{throw Error('HTTP child exited: '+error);})]);
  return {request:(action:string,envelope:unknown)=>request(action,envelope,{},port),close:async()=>{child.kill('SIGTERM');await exited;}};
 }
 return {db,origin,issuer,issuerKey,relay,grants,venue,enablePaid,deliver,request,discardReply,second,async restart(config:unknown=relay,withPortal=false){await running.close();await start(config,withPortal);},async close(){for(const child of children){const exit=new Promise<void>(r=>child.once('exit',()=>r()));child.kill('SIGTERM');await exit;}await running.close();await db.close();}};
}
