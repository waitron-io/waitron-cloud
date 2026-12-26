import {databaseClock} from './fixtures/database-clock.ts';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {SMTPServer} from 'smtp-server';
import {AllowanceConfigStore,BillingStore,RelayMessages,RelayWorker,RelayControl,RelayKeys} from '../src/index.ts';
import type {AllowanceVersion} from '../src/billing-allowance-rules.ts';
import {RelayGrantStore} from '../src/relay-grants.ts';
import {transaction} from '../src/transaction.ts';
import {fixture} from './fixtures/relay-worker.ts';
import {dailyReportTotals, invoice} from './fixtures/paid-relay.ts';
import {captured} from './fixtures/captured-mail.ts';
import {config as sesConfig,keys as recipientKeys} from './fixtures/mail-attempt.ts';
import {smtpConfig,tlsSmtp} from './fixtures/ses-smtp.ts';
import {createAccountApp} from '../../account-http/src/app.ts';

const mode='test-venue-levels',options={mode:'test',calendar:'UTC'} as const;
const api={RelayGrantStore,RelayMessages,RelayWorker} as any;
function paidAlert<T extends {token:string}>(body:T) {
 const {token,...details}=body;
 return {...details,version:2,class:'box_alert',facts:{code:'start.selling_unconfirmed'}};
}
const version:AllowanceVersion={revision:1,effectiveFrom:'2020-01-01',limits:{
 registered:{transactional_email:'2',sms:'0',address_lookup:'2',content_translation:'0',rota_solver:'0'},
 connected:{transactional_email:'4',sms:'0',address_lookup:'4',content_translation:'6',rota_solver:'4'},
 hosted:{transactional_email:'6',sms:'0',address_lookup:'6',content_translation:'8',rota_solver:'6'},
},unpaidTrial:{content_translation:'2',rota_solver:'1'}};
// Missing admission must allow the third message or leave no retained monthly debit.
async function setup(t:any,{allowances=options as unknown,configured=true,policyUnits=100,planMode=mode}={}){
 if(allowances===null)allowances=undefined;
 const f=await fixture();t.after(()=>f.close());const store=new BillingStore(f.pool);
 const grants={...f.config.grants,policy:{...f.config.grants.policy,units:policyUnits}};
 const relay={...f.relay,grants,testInbox:true as const},config={...f.config,grants};
 const messages:RelayMessages=new api.RelayMessages(f.pool,f.issuer,'http://localhost',relay,undefined,planMode,allowances);
 if(configured)await new AllowanceConfigStore(f.pool).publish(version);
 async function venue(accountId?:string){
  const v=await f.venue();
  if(accountId){
   await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE organisation_id=$1',[v.organisation]);
   await f.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[accountId,v.organisation]);
   await f.pool.query('UPDATE relay_grants SET account_id=$1 WHERE installation_id=$2',[accountId,v.installation]);
  }
  const row=(await f.pool.query('SELECT v.* FROM venues v JOIN installations i ON i.venue_id=v.id WHERE i.id=$1',[v.installation])).rows[0];
  await store.execute({organisationId:row.organisation_id,legalBusinessId:row.legal_business_id},{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},{type:'ensure_business'});
  const body=()=>({version:1,messageId:randomUUID(),grantId:v.grant.id,grantRevision:1,class:'password_reset',recipient:`${randomUUID()}@example.test`,displayName:'Ana',locale:'es-ES',timeZone:'Europe/Madrid',expiresAt:new Date(Date.now()+1800000).toISOString(),token:randomBytes(32).toString('base64url')});
  const scope={organisationId:row.organisation_id,legalBusinessId:row.legal_business_id};
  const trial=()=>store.transition(scope,{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},
   {type:'start_trial',venueId:row.id,level:'connected',on:new Date().toISOString().slice(0,10)});
  return {...v,account:accountId??v.account,venueId:row.id,body,trial,
   submit:(value:unknown=body())=>messages.execute('email-submit',v.proof('email-submit',value)),
   status:(messageId:string,action:'email-status'|'email-cancel'='email-status')=>messages.execute(action,v.proof(action,{version:1,messageId}))};
 }
 const rows=async()=>(await f.pool.query('SELECT *,month::text FROM billing_allowance_reservations ORDER BY id')).rows;
 const total=async()=>BigInt((await f.pool.query("SELECT coalesce(sum(units),0)::text AS used FROM billing_allowance_reservations WHERE state IN ('held','spent')")).rows[0].used);
 return {...f,relay,config,messages,venue,rows,total,worker:(port=f.config.smtpPort)=>new api.RelayWorker(f.pool,{...config,smtpPort:port},planMode,allowances)};
}
async function smtp(t:any,result:'accepted'|'refused'='accepted'){
 const captured:string[]=[],server=new SMTPServer({disabledCommands:['AUTH','STARTTLS'],logger:false,onData(stream,_session,done){let raw='';stream.on('data',b=>raw+=b);stream.on('end',()=>{captured.push(raw);if(result==='refused'){const error=Object.assign(new Error('synthetic refusal'),{responseCode:550});done(error);}else done();});}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>server.close(resolve)));
 const address=server.server.address();assert.ok(address&&typeof address!=='string');return {captured,port:address.port};
}

test('monthly relay keeps account debit through handoff across two venues',async t=>{
 const f=await setup(t),a=await f.venue(),b=await f.venue(a.account),s=await smtp(t),body=a.body();
 assert.equal((await a.submit(body)).created,true);assert.equal((await b.submit()).created,true);
 await assert.rejects(a.submit(),{code:'allowance_exhausted'});assert.equal(await f.total(),2n);
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'2');
 const saved=await f.rows();assert.deepEqual(saved.map(r=>[r.account_id,r.service,r.units,r.state]),[[a.account,'transactional_email','1','spent'],[a.account,'transactional_email','1','spent']]);
 assert.equal((await a.submit(body)).created,false);assert.equal(await f.worker(s.port).runOnce(),true);assert.equal(await f.worker(s.port).runOnce(),true);
 assert.deepEqual([s.captured.length,(await f.row(body.messageId)).state],[2,'accepted']);
 assert.equal((await a.status(body.messageId)).status.state,'accepted');assert.deepEqual(await f.rows(),saved);
});

test('concurrent relay last-unit admissions commit exactly one message and debit',async t=>{
 const f=await setup(t),v=await f.venue();await v.submit();
 const results=await Promise.allSettled([v.submit(),v.submit()]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.deepEqual(results.filter(r=>r.status==='rejected').map(r=>r.reason.code),['allowance_exhausted']);
 assert.equal(await f.total(),2n);assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'2');
});

for(const table of ['billing_allowance_reservations','relay_reservations','relay_messages'])test('relay monthly debit and queue roll back together on '+table+' refusal',async t=>{
 const f=await setup(t),v=await f.venue();
 await f.pool.query("CREATE FUNCTION refuse_relay_admission() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic-admission-refusal'; END $$");
 await f.pool.query(`CREATE TRIGGER refuse_relay_admission BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION refuse_relay_admission()`);
 await assert.rejects(v.submit(),/synthetic-admission-refusal/);
 for(const name of ['billing_allowance_reservations','relay_reservations','relay_messages'])assert.equal((await f.pool.query('SELECT count(*) FROM '+name)).rows[0].count,'0',name);
});

test('relay missing monthly configuration refuses without a queue row',async t=>{
 const f=await setup(t,{configured:false}),v=await f.venue();
 await assert.rejects(v.submit(),{code:'allowance_unavailable'});assert.deepEqual(await f.rows(),[]);assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'0');
});

test('relay legacy policy remains an independent admission ceiling',async t=>{
 const f=await setup(t,{policyUnits:1}),v=await f.venue();await v.submit();
 await assert.rejects(v.submit(),{code:'allowance_exhausted'});assert.equal(await f.total(),1n);
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'1');
});

test('starting the paid test worker keeps free messages already queued with allowances off',async t=>{
 const f=await setup(t,{allowances:null}),v=await f.venue(),body=v.body(),local=await smtp(t);
 await v.submit(body);
 assert.deepEqual(await f.rows(),[]);
 const worker=new RelayWorker(f.pool,{...f.config,smtpPort:local.port,freeAllowanceRequired:false},mode,options);
 assert.equal(await worker.runOnce(),true);
 assert.equal((await f.row(body.messageId)).state,'accepted');
 assert.equal(local.captured.length,1);
 assert.deepEqual(await f.rows(),[]);
});

test('the paid test worker still checks a free message’s existing allowance debit',async t=>{
 const f=await setup(t,{allowances:null}),v=await f.venue(),body=v.body(),local=await smtp(t);
 await v.submit(body);
 await f.pool.query(`INSERT INTO billing_allowance_reservations(id,account_id,organisation_id,legal_business_id,venue_id,
  installation_id,service,operation_id,binding,units,month,revision,state)
  SELECT $1,$2,organisation_id,legal_business_id,id,$3,'transactional_email',$4,'foreign-binding',1,'2020-01-01',1,'spent'
  FROM venues WHERE id=$5`,[randomUUID(),v.account,v.installation,body.messageId,v.venueId]);
 const worker=new RelayWorker(f.pool,{...f.config,smtpPort:local.port,freeAllowanceRequired:false},mode,options);
 await assert.rejects(worker.runOnce(),{code:'allowance_conflict'});
 assert.equal(local.captured.length,0);
});

test('paid relay requires consent and a Connected trial, bypasses the free account cap, and retains the venue debit',async t=>{
 const f=await setup(t,{policyUnits:1}),v=await f.venue(),paid=paidAlert(v.body());
 const consent=(on:boolean)=>f.pool.query('UPDATE venues SET waitron_mail_paid=$2 WHERE id=$1',[v.venueId,on]);
 await assert.rejects(v.submit(paid),{code:'grant_unavailable'});
 await consent(true);
 await assert.rejects(v.submit(paid),{code:'grant_unavailable'});
 await v.trial();
 assert.equal((await v.submit(paid)).created,true);
 assert.equal((await v.submit(paid)).created,false);
 const provider=await tlsSmtp();t.after(()=>provider.close());
 const worker=new RelayWorker(f.pool,{...f.config,ses:{config:sesConfig(),recipientKeys},
  sesSmtp:{smtp:{...smtpConfig,port:provider.port},trust:{ca:provider.cert},
   scope:{venueId:v.venueId,installationId:v.installation,recipient:paid.recipient,from:'orders@cafe.example.test'}}},mode,options);
 assert.equal(await worker.runOnce(),true);
 assert.equal(await worker.runOnce(),false);
 assert.equal(provider.connections,0);
 assert.equal((await f.pool.query('SELECT count(*) FROM mail_attempts')).rows[0].count,'0');
 const inbox=await captured(process.env.MAILPIT_TEST_URL!,'El servidor arrancó sin confirmación de la copia',paid.recipient);
 assert.match(inbox.Text,/no pudo confirmar que seguía siendo el principal/);
 assert.equal((await f.row(paid.messageId)).payload,null);
 const {facts,...hourDetails}=paid;
 const hours={...hourDetails,messageId:randomUUID(),class:'monthly_hours_reminder',
  facts:{periodStart:'2026-11-01',scheduledCloseAt:'2026-12-01T00:00:00Z',count:1,hoursUrl:'https://unverified.example.test/hours'}};
 await assert.rejects(v.submit(hours),{code:'invalid_message'});
 const backup={...hourDetails,messageId:randomUUID(),class:'box_alert',facts:{code:'backup.resumed',
  working:[{place:'cloud',day:'2026-12-25'}],failing:[],backupsUrl:'https://unverified.example.test/backup'}};
 await assert.rejects(v.submit(backup),{code:'invalid_message'});
 assert.equal(await f.total(),1n);
 await f.pool.query('DELETE FROM relay_messages WHERE message_id=$1',[paid.messageId]);
 await v.submit();
 await v.submit(paidAlert(v.body()));
 await v.submit(paidAlert(v.body()));
 await assert.rejects(v.submit(paidAlert(v.body())),{code:'allowance_exhausted'});
 assert.equal(await f.total(),4n);
});

test('a paid message cancelled by a pause and resent uses one monthly unit',async t=>{
 const f=await setup(t),v=await f.venue(),local=await smtp(t);
 await v.trial();
 await f.pool.query('UPDATE venues SET waitron_mail_paid=true WHERE id=$1',[v.venueId]);
 const original=paidAlert(v.body()),ordinary=paidAlert(v.body());
 await v.submit(original);
 const pauseId=randomUUID();
 await f.pool.query(`INSERT INTO paid_mail_pauses(venue_id,pause_id,paused_at,reason,operator_required)
  VALUES($1,$2,clock_timestamp(),'complaint',false)`,[v.venueId,pauseId]);
 const worker=f.worker(local.port);
 assert.equal(await worker.runOnce(),true);
 assert.equal(await worker.runOnce(),false);
 const cancelled=(await v.status(original.messageId)).status;
 assert.deepEqual([cancelled.state,cancelled.reason],['cancelled','paid_mail_paused']);
 assert.equal(local.captured.length,0);
 await f.pool.query('UPDATE paid_mail_pauses SET resumed_at=clock_timestamp() WHERE pause_id=$1',[pauseId]);
 const replay=await v.submit(original);
 assert.equal(replay.created,false);
 assert.deepEqual(replay.status,cancelled);

 await v.submit(ordinary);
 assert.equal((await v.status(ordinary.messageId,'email-cancel')).status.reason,'cancelled');
 await v.submit(paidAlert(v.body()));
 await v.submit(paidAlert(v.body()));
 const resend={...original,messageId:randomUUID()};
 assert.equal((await v.submit(resend)).created,true);
 await assert.rejects(v.submit(paidAlert(v.body())),{code:'allowance_exhausted'});

 for(let i=0;i<3;i++)assert.equal(await worker.runOnce(),true);
 assert.equal(await worker.runOnce(),false);
 assert.equal((await v.status(resend.messageId)).status.state,'accepted');
 assert.equal(local.captured.length,3);
});

test('test venue owners can give and withdraw paid mail consent without DNS',async t=>{
 const f=await setup(t),v=await f.venue(),other=await f.venue();
 const app=createAccountApp({pool:f.pool,outbox:{} as never,leaseIssuer:f.issuer,planMode:mode,allowances:options,
  relay:f.relay,config:{portalOrigin:'http://localhost',production:false,rateKey:'aa'.repeat(32),trustedProxyIps:[]}});
 const accountRequest=(route:string,session:typeof v.session,fields={})=>app.request('http://localhost/api/account/'+route,{
  method:'POST',headers:{origin:'http://localhost','content-type':'application/json',cookie:'cloud_session='+session.token,
   'x-csrf-token':session.csrfToken},body:JSON.stringify({installationId:v.installation,...fields})},
  {incoming:{socket:{remoteAddress:'192.0.2.10'}}});
 const request=(session:typeof v.session,paid:string)=>accountRequest('venue-email/paid-consent',session,{paid});
 const envelope=v.proof('configuration',{servicesVersion:2});
 const discover=async(proof=envelope)=>{
  const response=await app.request('http://localhost/api/installations/configuration',{
   method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(proof)},
   {incoming:{socket:{remoteAddress:'192.0.2.10'}}});
  assert.equal(response.status,200);
  return (await response.json() as {emailRelay:{version:number;grant:{id:string;enabled:boolean;paid?:boolean}}}).emailRelay;
 };
 assert.equal((await request(v.session,'true')).status,403);
 await v.trial();
 const free=await discover();assert.equal(free.version,1);assert.equal(free.grant.enabled,true);assert.equal(free.grant.paid,undefined);
 assert.equal((await request(v.session,'true')).status,200);
 assert.equal((await request(other.session,'false')).status,403);
 assert.deepEqual(await discover(),{version:1,grant:{...free.grant,paid:true,collectionMail:true,dailyReportStuckOrders:true,invoiceBranding:true},consent:true,
  sender:{address:'relay@example.test',name:'Waitron',replyTo:null}});
 const separate=await discover(other.proof('configuration',{servicesVersion:2}));
 assert.equal(separate.grant.id,other.grant.id);
 assert.deepEqual(separate,{version:1,grant:separate.grant,consent:false,sender:null});
 assert.deepEqual(await (await request(v.session,'true')).json(),{replyTo:null,paid:true});
 assert.deepEqual(await (await request(v.session,'false')).json(),{replyTo:null,paid:false});
 assert.deepEqual(await discover(),{...free,consent:false,sender:null});
 assert.equal((await request(v.session,'true')).status,200);
 await f.pool.query("UPDATE billing_trials SET state='lapsed' WHERE venue_id=$1",[v.venueId]);
 assert.deepEqual(await discover(),{...free,consent:true,sender:null});
 const view=await accountRequest('remote-access/status',v.session);
 assert.equal(view.status,200);
 const status=await view.json() as {connectedRequired?:boolean;venueEmail?:unknown};
 assert.equal(status.connectedRequired,true);
 assert.deepEqual(status.venueEmail,{replyTo:null,paid:true});
 assert.equal((await request(v.session,'true')).status,403);
 assert.equal((await request(other.session,'false')).status,403);
 const withdrawn=await request(v.session,'false');
 assert.equal(withdrawn.status,200);
 assert.deepEqual(await withdrawn.json(),{replyTo:null,paid:false});
 const refreshed=await accountRequest('remote-access/status',v.session);
 assert.equal(refreshed.status,200);
 assert.equal(Object.hasOwn(await refreshed.json() as object,'venueEmail'),false);
});

for(const lost of ['consent','level','allowances'] as const)test('paid handoff cancels after losing '+lost+' while free alerts still send',async t=>{
 const f=await setup(t),v=await f.venue(),s=await smtp(t);
 await v.trial();await f.pool.query('UPDATE venues SET waitron_mail_paid=true WHERE id=$1',[v.venueId]);
 const paid=paidAlert(v.body()),cancelled=paidAlert(v.body()),{token,...details}=v.body();
 await v.submit(paid);await v.submit(cancelled);
 await v.submit({...details,version:2,class:'box_alert',facts:{code:'storage.space_low'}});
 if(lost==='consent')await f.pool.query('UPDATE venues SET waitron_mail_paid=false WHERE id=$1',[v.venueId]);
 if(lost==='level')await f.pool.query("UPDATE billing_trials SET state='lapsed' WHERE venue_id=$1",[v.venueId]);
 const withoutAllowance=new RelayMessages(f.pool,f.issuer,'http://localhost',f.relay,undefined,mode);
 if(lost==='allowances')await assert.rejects(withoutAllowance.execute('email-submit',v.proof('email-submit',paid)),{code:'grant_unavailable'});
 else await assert.rejects(v.submit(paid),{code:'grant_unavailable'});
 const status=lost==='allowances'?(messageId:string,action:'email-status'|'email-cancel'='email-status')=>
  withoutAllowance.execute(action,v.proof(action,{version:1,messageId})):v.status;
 assert.equal((await status(paid.messageId)).status.state,'queued');
 assert.equal((await status(cancelled.messageId,'email-cancel')).status.state,'cancelled');
 const worker=lost==='allowances'?new RelayWorker(f.pool,{...f.config,smtpPort:s.port},mode):f.worker(s.port);
 while(await worker.runOnce()){}
 assert.equal((await f.row(paid.messageId)).state,'cancelled');
 assert.equal((await f.row(paid.messageId)).payload,null);
 assert.equal(s.captured.length,1);
 assert.match(s.captured[0]!,/disco/i);
});

test('a venue without the paid plan is told when a backup is downloaded',async t=>{
 const f=await setup(t),v=await f.venue(),s=await smtp(t),{token,...details}=v.body();
 await assert.rejects(v.submit(paidAlert(v.body())),{code:'grant_unavailable'});
 await v.submit({...details,version:2,class:'box_alert',facts:{code:'backup.downloaded',editorName:'Bea',
  downloadedAt:'2026-11-09T11:30:00.000Z',downloadedAtOffset:60}});
 assert.equal(await f.worker(s.port).runOnce(),true);
 assert.equal((await f.row(details.messageId)).state,'accepted');
 assert.equal(s.captured.length,1);
});

test('an owner can withdraw paid mail after removing the venue’s last paired box',async t=>{
 const f=await setup(t),v=await f.venue();
 await v.trial();
 const app=createAccountApp({pool:f.pool,outbox:{} as never,leaseIssuer:f.issuer,planMode:mode,allowances:options,
  relay:f.relay,config:{portalOrigin:'http://localhost',production:false,rateKey:'aa'.repeat(32),trustedProxyIps:[]}});
 const request=(route:string,body?:object)=>app.request('http://localhost/api/account/'+route,{
  method:body?'POST':'GET',headers:{origin:'http://localhost','content-type':'application/json',cookie:'cloud_session='+v.session.token,
   'x-csrf-token':v.session.csrfToken},body:body&&JSON.stringify({installationId:v.installation,...body})},
  {incoming:{socket:{remoteAddress:'192.0.2.10'}}});
 const consent=(paid:string)=>request('venue-email/paid-consent',{paid});
 assert.equal((await consent('true')).status,200);
 const removed=await request('installations/remove',{});
 assert.equal(removed.status,200);
 const change=await removed.json() as {portalRemovedAt?:string;paidMailConsent?:true};
 assert.ok(change.portalRemovedAt);
 assert.equal(change.paidMailConsent,true);
 const listed=async()=>{
  const response=await request('installations');
  assert.equal(response.status,200);
  return (await response.json() as {installations:{paidMailConsent?:true}[]}).installations[0]!.paidMailConsent;
 };
 assert.equal(await listed(),true);
 assert.equal((await consent('true')).status,403);
 const off=await consent('false');
 assert.equal(off.status,200);
 assert.deepEqual(await off.json(),{replyTo:null,paid:false});
 assert.equal(await listed(),undefined);
});

for(const ending of ['cancelled','expired','refused','uncertain'] as const)test('relay '+ending+' retains spent monthly allowance',async t=>{
 const f=await setup(t),v=await f.venue(),body=v.body();await v.submit(body);const saved=await f.rows();assert.equal(saved.length,1);assert.equal(saved[0].state,'spent');
 if(ending==='cancelled')await v.status(body.messageId,'email-cancel');
 else if(ending==='expired'){await f.pool.query("UPDATE relay_messages SET expires_at=clock_timestamp()-interval '1 second' WHERE message_id=$1",[body.messageId]);await v.status(body.messageId);}
 else if(ending==='uncertain'){await f.pool.query("UPDATE relay_messages SET state='sending',claim_id=$2,lease_until=clock_timestamp()-interval '1 second',attempts=1 WHERE message_id=$1",[body.messageId,randomUUID()]);assert.equal(await f.worker().runOnce(),true);}
 else {const s=await smtp(t,'refused');assert.equal(await f.worker(s.port).runOnce(),true);assert.equal(s.captured.length,1);}
 assert.equal((await f.row(body.messageId)).state,ending==='refused'?'failed':ending);assert.deepEqual(await f.rows(),saved);assert.equal(await f.total(),1n);
});

for(const mode of ['existing','test-free-paid','test-venue-levels'])test('absent relay allowances retain '+mode+' behavior without monthly rows',async t=>{
 // Explicit undefined bypasses the helper default.
 const f=await setup(t,{allowances:null,planMode:mode}),v=await f.venue();
 await v.submit();assert.deepEqual(await f.rows(),[]);
});

test('monthly relay refuses a grant that expires during its allowance bucket wait',async t=>{
 const f=await setup(t),v=await f.venue(),holder=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  let time=(await f.pool.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
  const clock=databaseClock(f.pool,()=>time);
  // The grant outlives the test on the real clock so an early timestamp cannot prove expiry.
  const grant=(await f.pool.query('UPDATE relay_grants SET expires_at=$2 WHERE id=$1 RETURNING expires_at',[v.grant.id,new Date(time+60_000)])).rows[0];
  const month=(await f.pool.query("SELECT date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date::text AS month")).rows[0].month;
  await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext($1))',['allowance-account:'+v.account+':transactional_email:'+month]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let done=false;
  const grants=new api.RelayGrantStore(clock,f.config.grants,mode,options);
  const publicKey=(await f.pool.query('SELECT public_key FROM installations WHERE id=$1',[v.installation])).rows[0].public_key;
  pending=transaction(clock,c=>grants.reserve(c,{installationId:v.installation,publicKey},{grantId:v.grant.id,grantRevision:1,messageId:randomUUID(),binding:'fixed-binding'}));
  // Authentication uses the stored current key, independently of the grant selector.
  void pending.then(()=>{done=true;},()=>{done=true;});
  let waiting=false;const until=performance.now()+5000;
  while(!done&&performance.now()<until){waiting=!!(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount;if(waiting)break;await setImmediate();}
  assert.equal(waiting,true,'admission must reach its monthly account lock');
  time=grant.expires_at.getTime();
  await holder.query('COMMIT');await assert.rejects(pending,{code:'grant_unavailable'});assert.deepEqual(await f.rows(),[]);
  assert.equal((await f.pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'0');
 }finally{await holder.query('ROLLBACK');await pending?.catch(()=>{});holder.release();}
});

test('a retained held monthly reservation cannot create replacement relay work',async t=>{
 const f=await setup(t),v=await f.venue(),body=v.body();
 const binding=(await import('../src/relay-payload.ts')).RelayKeys;
 const hash=new binding(f.relay.replayKeys).fingerprint(f.relay.replayKeys.activeKeyId,v.installation,body.messageId,JSON.stringify(body));
 await transaction(f.pool,async c=>{await (await import('../src/billing-allowances.ts')).reserveAllowance(c,{accountId:v.account,venueId:v.venueId,installationId:v.installation,operationId:body.messageId,service:'transactional_email',binding:hash,units:1n});});
 const saved=await f.rows();await assert.rejects(v.submit(body),{code:'allowance_conflict'});assert.deepEqual(await f.rows(),saved);
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'0');
});

test('relay replays an older monthly debit without selecting the current month',async t=>{
 const f=await setup(t),v=await f.venue(),body=v.body();
 await f.messages.authenticate('email-submit',v.proof('email-submit',body));
 await new RelayMessages(f.pool,f.issuer,'http://localhost',f.relay,undefined,mode).execute('email-submit',v.proof('email-submit',body));
 const saved=(await f.pool.query('SELECT v.organisation_id,v.legal_business_id,r.binding FROM venues v JOIN installations i ON i.venue_id=v.id JOIN relay_reservations r ON r.installation_id=i.id WHERE r.message_id=$1',[body.messageId])).rows[0];
 await f.pool.query(`INSERT INTO billing_allowance_reservations(id,account_id,organisation_id,legal_business_id,venue_id,installation_id,service,operation_id,binding,units,month,revision,state)
  VALUES($1,$2,$3,$4,$5,$6,'transactional_email',$7,$8,1,'2020-01-01',1,'spent')`,[randomUUID(),v.account,saved.organisation_id,saved.legal_business_id,v.venueId,v.installation,body.messageId,saved.binding]);
 const before=await f.rows();assert.equal((await v.submit(body)).created,false);await v.status(body.messageId,'email-cancel');assert.deepEqual(await f.rows(),before);
 assert.equal(before[0].month,'2020-01-01');assert.equal(await f.total(),1n);
});

for(const revoked of ['owner','account','credential','grant','origin','installation','lease','operator'] as const)test('relay monthly admission preserves '+revoked+' refusal with no debit',async t=>{
 const f=await setup(t),v=await f.venue();
 if(revoked==='owner')await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[v.account]);
 if(revoked==='account')await f.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[v.account]);
 if(revoked==='credential')await f.pool.query('UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1',[v.account]);
 if(revoked==='grant')await f.pool.query('UPDATE relay_grants SET enabled=false WHERE id=$1',[v.grant.id]);
 if(revoked==='origin')await f.pool.query("UPDATE relay_grants SET created_at=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second',origin_verified_until=clock_timestamp()-interval '1 second' WHERE id=$1",[v.grant.id]);
 if(revoked==='installation')await f.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[v.installation]);
 if(revoked==='lease')await f.pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[v.installation]);
 if(revoked==='operator')await new RelayControl(f.pool).stop();
 await assert.rejects(v.submit());assert.deepEqual(await f.rows(),[]);assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'0');
});

test('account HTTP passes relay allowances and returns the retained exhaustion refusal',async t=>{
 const f=await setup(t),v=await f.venue();
 const app=createAccountApp({pool:f.pool,outbox:{} as any,config:{portalOrigin:'http://localhost',production:false,rateKey:'ab'.repeat(32),trustedProxyIps:[]},relay:f.relay,leaseIssuer:f.issuer,planMode:mode,allowances:options} as any);
 const post=(body:unknown)=>app.request('http://localhost/v1/installations/email/submit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(v.proof('email-submit',body))},{incoming:{socket:{remoteAddress:'203.0.113.1'}}} as any);
 assert.equal((await post(v.body())).status,202);assert.equal((await post(v.body())).status,202);
 const response=await post(v.body());assert.deepEqual([response.status,await response.json()],[429,{error:'allowance_exhausted'}]);
 assert.equal(await f.total(),2n);assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'2');
});

for(const mismatch of ['missing','account','binding','held','released'] as const)test('relay replay and SMTP handoff refuse '+mismatch+' original allowance binding',async t=>{
 const f=await setup(t),v=await f.venue(),other=await f.venue(),body=v.body(),s=await smtp(t);
 await new RelayMessages(f.pool,f.issuer,'http://localhost',f.relay,undefined,mode).execute('email-submit',v.proof('email-submit',body));
 if(mismatch!=='missing'){
  const original=(await f.pool.query('SELECT v.organisation_id,v.legal_business_id,r.binding FROM venues v JOIN installations i ON i.venue_id=v.id JOIN relay_reservations r ON r.installation_id=i.id WHERE r.message_id=$1',[body.messageId])).rows[0];
  await f.pool.query(`INSERT INTO billing_allowance_reservations(id,account_id,organisation_id,legal_business_id,venue_id,installation_id,service,operation_id,binding,units,month,revision,state)
   VALUES($1,$2,$3,$4,$5,$6,'transactional_email',$7,$8,1,'2020-01-01',1,$9)`,[randomUUID(),mismatch==='account'?other.account:v.account,original.organisation_id,original.legal_business_id,v.venueId,v.installation,body.messageId,mismatch==='binding'?'foreign-binding':original.binding,mismatch==='held'||mismatch==='released'?mismatch:'spent']);
 }
 const saved=await f.rows(),code=mismatch==='missing'?'allowance_unavailable':'allowance_conflict';
 await assert.rejects(v.submit(body),{code});await assert.rejects(v.status(body.messageId),{code});await assert.rejects(v.status(body.messageId,'email-cancel'),{code});
 await assert.rejects(f.worker(s.port).runOnce(),{code});assert.equal(s.captured.length,0);assert.equal((await f.row(body.messageId)).state,'queued');assert.deepEqual(await f.rows(),saved);
});

test('relay monthly authority waits for its billing parent before taking venue locks',async t=>{
 const f=await setup(t),v=await f.venue(),holder=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  const business=(await f.pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[v.venueId])).rows[0].legal_business_id;
  await holder.query('BEGIN');await holder.query('SELECT legal_business_id FROM billing_businesses WHERE legal_business_id=$1 FOR UPDATE',[business]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let done=false;
  pending=v.submit();void pending.then(()=>{done=true;},()=>{done=true;});
  let waiting=false;const until=performance.now()+5000;
  while(!done&&performance.now()<until){waiting=!!(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount;if(waiting)break;await setImmediate();}
  assert.equal(waiting,true,'monthly admission must wait for the current payment-method parent');
  await assert.doesNotReject(holder.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE NOWAIT',[v.venueId]),'the business wait must leave the venue available to its current writer');
  await holder.query('COMMIT');await pending;assert.equal(await f.total(),1n);
 }finally{await holder.query('ROLLBACK');await pending?.catch(()=>{});holder.release();}
});

test('grant approval never spends a monthly relay unit even without published allowances',async t=>{
 const f=await setup(t,{configured:false}),v=await f.venue();
 const grants=new api.RelayGrantStore(f.pool,f.config.grants,mode,options);
 const grant=await grants.approve(v.session.token,v.session.csrfToken,{installationId:v.installation,expectedRevision:1,consent:true,consentVersion:'local-v1',managementOrigin:'https://manage.example.test',expiresAt:new Date(Date.now()+1800000).toISOString()});
 assert.equal(grant.revision,2);assert.deepEqual(await f.rows(),[]);assert.equal((await f.pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'0');
});

test('monthly relay uses the legacy policy period after its new bucket wait',async t=>{
 const f=await setup(t),v=await f.venue(),holder=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  const month=(await f.pool.query("SELECT date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date::text AS month")).rows[0].month;
  await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext($1))',['allowance-account:'+v.account+':transactional_email:'+month]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,publicKey=(await f.pool.query('SELECT public_key FROM installations WHERE id=$1',[v.installation])).rows[0].public_key;
  const grants=new api.RelayGrantStore(f.pool,{...f.config.grants,policy:{...f.config.grants.policy,periodSeconds:1}},mode,options);let done=false;
  pending=transaction(f.pool,c=>grants.reserve(c,{installationId:v.installation,publicKey},{grantId:v.grant.id,grantRevision:1,messageId:randomUUID(),binding:'fixed-binding'}));void pending.then(()=>{done=true;},()=>{done=true;});
  let waiting=false;const until=performance.now()+5000;
  while(!done&&performance.now()<until){waiting=!!(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount;if(waiting)break;await setImmediate();}
  assert.equal(waiting,true);await new Promise(resolve=>setTimeout(resolve,1100));
  const released=(await f.pool.query('SELECT clock_timestamp() AS now')).rows[0].now;
  await holder.query('COMMIT');await pending;
  const saved=(await f.pool.query('SELECT period_start,period_end,created_at FROM relay_reservations')).rows[0];
  assert.ok(saved.period_start<=saved.created_at&&saved.created_at<saved.period_end,'legacy debit must use the period containing actual admission');assert.ok(saved.period_end>released,'legacy period must be chosen after the monthly bucket wait');assert.equal(await f.total(),1n);
 }finally{await holder.query('ROLLBACK');await pending?.catch(()=>{});holder.release();}
});

for(const setupPause of [0,600])test('monthly relay replay rechecks grant expiry after its retained debit lock wait'+(setupPause?' after a setup pause':''),async t=>{
 const f=await setup(t),v=await f.venue(),body=v.body();await v.submit(body);const saved=await f.rows(),holder=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  let time=(await f.pool.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
  const clock=databaseClock(f.pool,()=>time);
  const grant=(await f.pool.query('UPDATE relay_grants SET expires_at=$2 WHERE id=$1 RETURNING expires_at',[v.grant.id,new Date(time+300)])).rows[0];
  if(setupPause)await new Promise(resolve=>setTimeout(resolve,setupPause));
  const publicKey=(await f.pool.query('SELECT public_key FROM installations WHERE id=$1',[v.installation])).rows[0].public_key;
  await holder.query('BEGIN');await holder.query('SELECT id FROM billing_allowance_reservations WHERE id=$1 FOR UPDATE',[saved[0].id]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,grants=new api.RelayGrantStore(clock,f.config.grants,mode,options);let done=false;
  pending=transaction(clock,c=>grants.reserve(c,{installationId:v.installation,publicKey},{grantId:v.grant.id,grantRevision:1,messageId:body.messageId,binding:saved[0].binding}));void pending.then(()=>{done=true;},()=>{done=true;});
  let waiting=false;const until=performance.now()+5000;
  while(!done&&performance.now()<until){waiting=!!(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount;if(waiting)break;await setImmediate();}
  assert.equal(waiting,true);time=grant.expires_at.getTime();
  await holder.query('COMMIT');await assert.rejects(pending,{code:'grant_unavailable'});assert.deepEqual(await f.rows(),saved);
 }finally{await holder.query('ROLLBACK');await pending?.catch(()=>{});holder.release();}
});

for(const monthly of [false,true])test('relay admission records its checked period despite a delayed counter read '+(monthly?'with monthly allowance':'without monthly allowance'),async t=>{
 const f=await setup(t),v=await f.venue(),publicKey=(await f.pool.query('SELECT public_key FROM installations WHERE id=$1',[v.installation])).rows[0].public_key;
 const grants=new RelayGrantStore(f.pool,{...f.config.grants,policy:{...f.config.grants.policy,periodSeconds:1}},mode,monthly?options:undefined);
 let checkedAt:Date|undefined;
 await transaction(f.pool,async client=>{
  const delayed=new Proxy(client,{get(target,key){
   if(key==='query')return async(sql:string,values?:unknown[])=>{
    const result=await target.query(sql,values);
    if(sql==='SELECT clock_timestamp() AS now')checkedAt=result.rows[0].now;
    if(sql.startsWith('SELECT count(*) FROM relay_reservations r WHERE account_id=$1 AND period_start=$2'))await target.query('SELECT pg_sleep(1.1)');
    return result;
   };
   const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
  }});
  await grants.reserve(delayed,{installationId:v.installation,publicKey},{grantId:v.grant.id,grantRevision:1,messageId:randomUUID(),binding:'delayed-counter'});
 });
 const saved=(await f.pool.query('SELECT period_start,period_end,created_at FROM relay_reservations')).rows[0];
 assert.ok(saved.period_start<=saved.created_at&&saved.created_at<saved.period_end,'recorded admission must belong to the checked legacy period');
 assert.deepEqual(saved.created_at,checkedAt,'reservation must retain the database time used for admission checks');
 assert.ok((await f.pool.query('SELECT clock_timestamp() AS now')).rows[0].now>=saved.period_end,'the counter delay must cross the checked period boundary');
 assert.equal(await f.total(),monthly?1n:0n);
});

test('paid reports and PDFs finish in Mailpit without connecting to SES', async t => {
 const f = await setup(t), venue = await f.venue();
 await venue.trial();
 await f.pool.query('UPDATE venues SET waitron_mail_paid=true WHERE id=$1', [venue.venueId]);
 const provider = await tlsSmtp();
 t.after(() => provider.close());
 const recipient = `${randomUUID()}@example.test`;
 const worker = new RelayWorker(f.pool, {...f.config, ses: {config: sesConfig(), recipientKeys},
  sesSmtp: {smtp: {...smtpConfig, port: provider.port}, trust: {ca: provider.cert},
   scope: {venueId: venue.venueId, installationId: venue.installation, recipient, from: 'orders@cafe.example.test'}}}, mode, options);

 for (const {body, detached} of [invoice({...venue.body(), recipient}), {body: dailyReportTotals({...venue.body(), recipient}), detached: undefined}]) {
  assert.equal((await f.messages.execute('email-submit', venue.proof('email-submit', body), detached)).created, true);
  assert.equal(await worker.runOnce(), true);
  assert.equal((await f.row(body.messageId)).state, 'accepted');
 }
 assert.equal(await worker.runOnce(), false);
 assert.equal(provider.connections, 0);
 assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM mail_attempts')).rows[0].n, 0);
});

test('opened detached content that differs from the signature reaches definite non-delivery', async t => {
 const f = await setup(t), venue = await f.venue(), local = await smtp(t);
 await venue.trial();
 await f.pool.query('UPDATE venues SET waitron_mail_paid=true WHERE id=$1', [venue.venueId]);
 const {body, detached} = invoice(venue.body());
 await f.messages.execute('email-submit', venue.proof('email-submit', body), detached);
 const row = (await f.pool.query('SELECT * FROM relay_messages WHERE message_id=$1', [body.messageId])).rows[0];
 const keys = new RelayKeys(f.relay.payloadKeys);
 const opened = keys.open(row);
 const altered = Buffer.from(detached.attachment, 'base64');
 altered[0] = 0x21;
 const ciphertext = keys.seal(row, {...opened, detached: {attachment: altered.toString('base64')}});
 await f.pool.query('UPDATE relay_messages SET payload=$2 WHERE message_id=$1', [body.messageId, ciphertext]);

 const worker = f.worker(local.port);
 assert.equal(await worker.runOnce(), true);
 assert.equal(await worker.runOnce(), false);
 const {state, reason, payload} = await f.row(body.messageId);
 assert.deepEqual({state, reason, payload}, {state: 'failed', reason: 'payload_unavailable', payload: null});
 assert.equal(local.captured.length, 0);
});
