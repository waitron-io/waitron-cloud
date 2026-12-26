import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {SMTPServer} from 'smtp-server';
import {AllowanceConfigStore,BillingStore,RelayMessages,RelayWorker,RelayControl,RelayKeys} from '../src/index.ts';
import type {AllowanceVersion} from '../src/billing-allowance-rules.ts';
import {recordMail} from '../src/billing-allowances.ts';
import {transaction} from '../src/transaction.ts';
import {fixture} from './fixtures/relay-worker.ts';
import {dailyReportTotals, invoice} from './fixtures/paid-relay.ts';
import {emailOn} from './fixtures/relay-connection.ts';
import {captured} from './fixtures/captured-mail.ts';
import {config as sesConfig,keys as recipientKeys} from './fixtures/mail-attempt.ts';
import {smtpConfig,tlsSmtp} from './fixtures/ses-smtp.ts';
import {createAccountApp} from '../../account-http/src/app.ts';

const mode='test-venue-levels',options={mode:'test',calendar:'UTC'} as const;
const api={RelayMessages,RelayWorker} as any;
function paidAlert<T extends {code:string}>(body:T) {
 const {code,...details}=body;
 return {...details,version:2,class:'box_alert',facts:{code:'start.selling_unconfirmed'}};
}
const version:AllowanceVersion={revision:1,effectiveFrom:'2020-01-01',limits:{
 registered:{transactional_email:'2',sms:'0',address_lookup:'2',content_translation:'0',rota_solver:'0'},
 connected:{transactional_email:'4',sms:'0',address_lookup:'4',content_translation:'6',rota_solver:'4'},
 hosted:{transactional_email:'6',sms:'0',address_lookup:'6',content_translation:'8',rota_solver:'6'},
},unpaidTrial:{content_translation:'2',rota_solver:'1'}};
// Every email leaves one monthly record, and no published limit refuses one.
async function setup(t:any,{allowances=options as unknown,configured=true,planMode=mode}={}){
 if(allowances===null)allowances=undefined;
 const f=await fixture();t.after(()=>f.close());const store=new BillingStore(f.pool);
 const relay={...f.relay,testInbox:true as const};
 const messages:RelayMessages=new api.RelayMessages(f.pool,f.issuer,'http://localhost',relay,undefined,planMode,allowances);
 if(configured)await new AllowanceConfigStore(f.pool).publish(version);
 async function venue(accountId?:string){
  const v=await f.venue();
  if(accountId){
   await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE organisation_id=$1',[v.organisation]);
   await f.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[accountId,v.organisation]);
  }
  const row=(await f.pool.query('SELECT v.* FROM venues v JOIN installations i ON i.venue_id=v.id WHERE i.id=$1',[v.installation])).rows[0];
  await store.execute({organisationId:row.organisation_id,legalBusinessId:row.legal_business_id},{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},{type:'ensure_business'});
  const body=()=>({version:1,messageId:randomUUID(),grantId:v.grant.id,grantRevision:1,class:'password_reset',recipient:`${randomUUID()}@example.test`,displayName:'Ana',locale:'es-ES',timeZone:'Europe/Madrid',expiresAt:new Date(Date.now()+1800000).toISOString(),code:'123456'});
  const scope={organisationId:row.organisation_id,legalBusinessId:row.legal_business_id};
  const trial=()=>store.transition(scope,{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},
   {type:'start_trial',venueId:row.id,level:'connected',on:new Date().toISOString().slice(0,10)});
  return {...v,account:accountId??v.account,venueId:row.id,body,trial,
   submit:(value:unknown=body())=>messages.execute('email-submit',v.proof('email-submit',value)),
   status:(messageId:string,action:'email-status'|'email-cancel'='email-status')=>messages.execute(action,v.proof(action,{version:1,messageId}))};
 }
 const rows=async()=>(await f.pool.query('SELECT *,month::text FROM billing_allowance_reservations ORDER BY id')).rows;
 const total=async()=>BigInt((await f.pool.query("SELECT coalesce(sum(units),0)::text AS used FROM billing_allowance_reservations WHERE state IN ('held','spent')")).rows[0].used);
 const alter=async(change:string)=>{
  await f.pool.query('ALTER TABLE billing_allowance_reservations DISABLE TRIGGER USER');
  await f.pool.query(change==='missing'?'DELETE FROM billing_allowance_reservations':'UPDATE billing_allowance_reservations SET '+change);
 };
 return {...f,relay,messages,alter,venue,rows,total,worker:(port=f.config.smtpPort)=>new api.RelayWorker(f.pool,{...f.config,smtpPort:port},planMode,allowances)};
}
async function smtp(t:any,result:'accepted'|'refused'='accepted'){
 const captured:string[]=[],server=new SMTPServer({disabledCommands:['AUTH','STARTTLS'],logger:false,onData(stream,_session,done){let raw='';stream.on('data',b=>raw+=b);stream.on('end',()=>{captured.push(raw);if(result==='refused'){const error=Object.assign(new Error('synthetic refusal'),{responseCode:550});done(error);}else done();});}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>server.close(resolve)));
 const address=server.server.address();assert.ok(address&&typeof address!=='string');return {captured,port:address.port};
}

test('emails of two venues of one owner are each recorded once, past the published limit',async t=>{
 const f=await setup(t),a=await f.venue(),b=await f.venue(a.account),s=await smtp(t),body=a.body();
 assert.equal((await a.submit(body)).created,true);assert.equal((await b.submit()).created,true);
 assert.equal((await a.submit()).created,true);assert.equal(await f.total(),3n);
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'3');
 const saved=await f.rows(),record=[a.account,'transactional_email','1','spent',null];
 assert.deepEqual(saved.map(r=>[r.account_id,r.service,r.units,r.state,r.revision]),[record,record,record]);
 assert.equal((await a.submit(body)).created,false);
 for(let i=0;i<3;i++)assert.equal(await f.worker(s.port).runOnce(),true);
 assert.deepEqual([s.captured.length,(await f.row(body.messageId)).state],[3,'accepted']);
 assert.equal((await a.status(body.messageId)).status.state,'accepted');assert.deepEqual(await f.rows(),saved);
});

test('concurrent copies of one email make one record of each kind',async t=>{
 const f=await setup(t),v=await f.venue(),body=v.body();
 const results=await Promise.all(Array.from({length:8},()=>v.submit(body)));
 assert.equal(results.filter(result=>result.created).length,1);
 assert.equal(await f.total(),1n);
 for(const name of ['relay_reservations','relay_messages'])assert.equal((await f.pool.query('SELECT count(*) FROM '+name)).rows[0].count,'1',name);
});

for(const table of ['billing_allowance_reservations','relay_reservations','relay_messages'])test('relay monthly debit and queue roll back together on '+table+' refusal',async t=>{
 const f=await setup(t),v=await f.venue();
 await f.pool.query("CREATE FUNCTION refuse_relay_admission() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic-admission-refusal'; END $$");
 await f.pool.query(`CREATE TRIGGER refuse_relay_admission BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION refuse_relay_admission()`);
 await assert.rejects(v.submit(),/synthetic-admission-refusal/);
 for(const name of ['billing_allowance_reservations','relay_reservations','relay_messages'])assert.equal((await f.pool.query('SELECT count(*) FROM '+name)).rows[0].count,'0',name);
});

test('a paid notice needs no consent or price plan, and stays in the test inbox',async t=>{
 const f=await setup(t),v=await f.venue(),paid=paidAlert(v.body());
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
});

test('a paid message cancelled by a pause can be sent again as a new email',async t=>{
 const f=await setup(t),v=await f.venue(),local=await smtp(t);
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
 assert.equal(await f.total(),5n);

 for(let i=0;i<3;i++)assert.equal(await worker.runOnce(),true);
 assert.equal(await worker.runOnce(),false);
 assert.equal((await v.status(resend.messageId)).status.state,'accepted');
 assert.equal(local.captured.length,3);
});

test('giving and withdrawing the old paid mail consent changes nothing the box hears',async t=>{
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
  return (await response.json() as {emailRelay:unknown}).emailRelay;
 };
 assert.equal((await request(v.session,'true')).status,403);
 await v.trial();
 const on=emailOn(v.installation);assert.deepEqual(await discover(),on);
 assert.equal((await request(v.session,'true')).status,200);
 assert.equal((await request(other.session,'false')).status,403);
 assert.deepEqual(await discover(),on);
 assert.deepEqual(await discover(other.proof('configuration',{servicesVersion:2})),emailOn(other.installation));
 assert.deepEqual(await (await request(v.session,'true')).json(),{replyTo:null,paid:true});
 assert.deepEqual(await (await request(v.session,'false')).json(),{replyTo:null,paid:false});
 assert.deepEqual(await discover(),on);
 assert.equal((await request(v.session,'true')).status,200);
 await f.pool.query("UPDATE billing_trials SET state='lapsed' WHERE venue_id=$1",[v.venueId]);
 assert.deepEqual(await discover(),on);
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

for(const lost of ['consent','level','allowances'] as const)test('a paid notice still leaves after losing '+lost,async t=>{
 const f=await setup(t),v=await f.venue(),s=await smtp(t);
 await v.trial();await f.pool.query('UPDATE venues SET waitron_mail_paid=true WHERE id=$1',[v.venueId]);
 const paid=paidAlert(v.body()),cancelled=paidAlert(v.body()),{code,...details}=v.body();
 await v.submit(paid);await v.submit(cancelled);
 await v.submit({...details,version:2,class:'box_alert',facts:{code:'storage.space_low'}});
 if(lost==='consent')await f.pool.query('UPDATE venues SET waitron_mail_paid=false WHERE id=$1',[v.venueId]);
 if(lost==='level')await f.pool.query("UPDATE billing_trials SET state='lapsed' WHERE venue_id=$1",[v.venueId]);
 const withoutAllowance=new RelayMessages(f.pool,f.issuer,'http://localhost',f.relay,undefined,mode);
 const again=lost==='allowances'?await withoutAllowance.execute('email-submit',v.proof('email-submit',paid)):await v.submit(paid);
 assert.equal(again.created,false);
 const status=lost==='allowances'?(messageId:string,action:'email-status'|'email-cancel'='email-status')=>
  withoutAllowance.execute(action,v.proof(action,{version:1,messageId})):v.status;
 assert.equal((await status(paid.messageId)).status.state,'queued');
 assert.equal((await status(cancelled.messageId,'email-cancel')).status.state,'cancelled');
 const worker=lost==='allowances'?new RelayWorker(f.pool,{...f.config,smtpPort:s.port},mode):f.worker(s.port);
 while(await worker.runOnce()){}
 assert.equal((await f.row(paid.messageId)).state,'accepted');
 assert.equal((await f.row(paid.messageId)).payload,null);
 assert.equal(s.captured.length,2);
 assert.match(s.captured[1]!,/disco/i);
});

test('a venue without the paid plan is told when a backup is downloaded',async t=>{
 const f=await setup(t),v=await f.venue(),s=await smtp(t),{code,...details}=v.body();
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

for(const planMode of ['existing','test-free-paid','test-venue-levels'])test('with no allowance published or set up, '+planMode+' still records each email',async t=>{
 // Explicit null bypasses the helper default.
 const f=await setup(t,{allowances:null,configured:false,planMode}),v=await f.venue();
 assert.equal((await v.submit()).created,true);
 assert.deepEqual((await f.rows()).map(r=>[r.venue_id,r.units,r.state,r.revision]),[[v.venueId,'1','spent',null]]);
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'1');
});

test('a monthly record that outlived its email cannot create a replacement',async t=>{
 const f=await setup(t),v=await f.venue(),body=v.body();
 const binding=new RelayKeys(f.relay.replayKeys).fingerprint(f.relay.replayKeys.activeKeyId,v.installation,body.messageId,JSON.stringify(body));
 const {legal_business_id:legalBusinessId}=(await f.pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[v.venueId])).rows[0];
 await transaction(f.pool,c=>recordMail(c,{accountId:v.account,organisationId:v.organisation,legalBusinessId,venueId:v.venueId,installationId:v.installation,operationId:body.messageId,binding}));
 const saved=await f.rows();await assert.rejects(v.submit(body),{code:'allowance_conflict'});assert.deepEqual(await f.rows(),saved);
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'0');
});

test('relay replays an older monthly debit without selecting the current month',async t=>{
 const f=await setup(t),v=await f.venue(),body=v.body();
 await v.submit(body);await f.alter("month='2020-01-01'");
 const before=await f.rows();assert.equal((await v.submit(body)).created,false);await v.status(body.messageId,'email-cancel');assert.deepEqual(await f.rows(),before);
 assert.equal(before[0].month,'2020-01-01');assert.equal(await f.total(),1n);
});

for(const revoked of ['owner','account','credential','installation','lease','operator'] as const)test('relay monthly admission preserves '+revoked+' refusal with no debit',async t=>{
 const f=await setup(t),v=await f.venue();
 if(revoked==='owner')await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[v.account]);
 if(revoked==='account')await f.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[v.account]);
 if(revoked==='credential')await f.pool.query('UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1',[v.account]);
 if(revoked==='installation')await f.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[v.installation]);
 if(revoked==='lease')await f.pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[v.installation]);
 if(revoked==='operator')await new RelayControl(f.pool).stop();
 await assert.rejects(v.submit());assert.deepEqual(await f.rows(),[]);assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'0');
});

test('account HTTP takes emails past the published allowance and records each',async t=>{
 const f=await setup(t),v=await f.venue();
 const app=createAccountApp({pool:f.pool,outbox:{} as any,config:{portalOrigin:'http://localhost',production:false,rateKey:'ab'.repeat(32),trustedProxyIps:[]},relay:f.relay,leaseIssuer:f.issuer,planMode:mode,allowances:options} as any);
 const post=(body:unknown)=>app.request('http://localhost/v1/installations/email/submit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(v.proof('email-submit',body))},{incoming:{socket:{remoteAddress:'203.0.113.1'}}} as any);
 for(let i=0;i<3;i++)assert.equal((await post(v.body())).status,202);
 assert.equal(await f.total(),3n);assert.equal((await f.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count,'3');
});

for(const [mismatch,change] of [['missing','missing'],['foreign',"binding='foreign-binding'"],['held',"state='held'"],['released',"state='released'"]] as const)test('relay replay and SMTP handoff refuse a '+mismatch+' monthly record',async t=>{
 const f=await setup(t),v=await f.venue(),s=await smtp(t);
 // Only a paid email needs its record; a free one from before Cloud kept them still leaves.
 const body=mismatch==='missing'?paidAlert(v.body()):v.body();
 await v.submit(body);await f.alter(change);
 const saved=await f.rows(),code=mismatch==='missing'?'allowance_unavailable':'allowance_conflict';
 await assert.rejects(v.submit(body),{code});await assert.rejects(v.status(body.messageId),{code});await assert.rejects(v.status(body.messageId,'email-cancel'),{code});
 await assert.rejects(f.worker(s.port).runOnce(),{code});assert.equal(s.captured.length,0);assert.equal((await f.row(body.messageId)).state,'queued');assert.deepEqual(await f.rows(),saved);
});

test('an email waits for no price plan change',async t=>{
 const f=await setup(t),v=await f.venue(),s=await smtp(t),body=v.body(),holder=await f.pool.connect();
 await v.trial();
 try{
  await holder.query('BEGIN');
  for(const table of ['billing_businesses','billing_trials','billing_service_authority'])
   assert.equal((await holder.query(`SELECT 1 FROM ${table} WHERE organisation_id=$1 FOR UPDATE`,[v.organisation])).rowCount,1,table);
  // A wait here would end in the fixture's statement timeout.
  assert.equal((await v.submit(body)).created,true);
  assert.equal(await f.worker(s.port).runOnce(),true);
  assert.equal((await f.row(body.messageId)).state,'accepted');
 }finally{await holder.query('ROLLBACK');holder.release();}
 assert.deepEqual([await f.total(),s.captured.length],[1n,1]);
});

test('paid reports and PDFs finish in Mailpit without connecting to SES', async t => {
 const f = await setup(t), venue = await f.venue();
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
