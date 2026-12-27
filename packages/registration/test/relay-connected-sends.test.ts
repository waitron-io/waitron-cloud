import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout} from 'node:timers/promises';
import {migrate} from '../src/migrate.ts';
import {readPaidMailPause} from '../src/paid-mail-pause.ts';
import {readPaidRelayFailures,reserveRelay} from '../src/relay-connection.ts';
import {RelayControl} from '../src/relay-control.ts';
import {RelayMessages} from '../src/relay-messages.ts';
import {legacySuppressionLock} from '../src/recipient-suppression.ts';
import {RelayWorker} from '../src/relay-worker.ts';
import {transaction} from '../src/transaction.ts';
import {captured} from './fixtures/captured-mail.ts';
import {config as sesConfig,keys} from './fixtures/mail-attempt.ts';
import {migrationRelease} from './fixtures/migration-release.ts';
import {invoice} from './fixtures/paid-relay.ts';
import type {seedRelayProviderHistory} from './fixtures/paid-history.ts';
import {handOver,losses,whileOwnerLocked,type Box,type Fixture} from './fixtures/relay-connection.ts';
import {fixture} from './fixtures/relay-worker.ts';
import {smtpConfig,tlsSmtp} from './fixtures/ses-smtp.ts';

const subject='Restablece tu contraseña de Waitron';
const refused={name:'RelayError',code:'grant_unavailable'};
const tomorrow=()=>new Date(Date.now()+7200000).toISOString();

async function setup(t:test.TestContext,release?:Parameters<typeof fixture>[0]){
 const f=await fixture(release);t.after(()=>f.close());
 return f;
}
/** Asks with the current code, whichever release made the restaurant. */
function asks(f:Fixture,messages=new RelayMessages(f.pool,f.issuer,'http://localhost',f.relay)){
 const mail=(box:Box,change:Record<string,unknown>={}):any=>({version:1,messageId:randomUUID(),grantId:box.installation,grantRevision:1,
  class:'password_reset',code:'123456',recipient:`${randomUUID()}@example.test`,displayName:'Ana',locale:'es-ES',timeZone:'Europe/Madrid',expiresAt:tomorrow(),...change});
 const submit=(box:Box,body:any,detached?:{attachment:string})=>messages.execute('email-submit',box.proof('email-submit',body),detached);
 const status=(box:Box,{messageId}:{messageId:string})=>messages.execute('email-status',box.proof('email-status',{version:1,messageId}));
 const count=async(messageId:string)=>(await f.pool.query(`SELECT (SELECT count(*)::int FROM relay_reservations WHERE message_id=$1)
  +(SELECT count(*)::int FROM billing_allowance_reservations WHERE operation_id=$1)+(SELECT count(*)::int FROM relay_messages WHERE message_id=$1) AS n`,[messageId])).rows[0].n;
 return {mail,submit,status,count,work:()=>new RelayWorker(f.pool,f.config).runOnce()};
}
const inbox=(body:{recipient:string},title=subject)=>captured(process.env.MAILPIT_TEST_URL!,title,body.recipient);

for(const live of [false,true])test(`a connected ${live?'live':'practice'} box sends with nothing agreed, once it has stated its address`,async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(undefined,live);
 await f.pool.query('UPDATE installations SET management_origin=NULL WHERE id=$1',[box.installation]);
 const early=a.mail(box);
 await assert.rejects(a.submit(box,early),refused);
 assert.equal(await a.count(early.messageId),0);
 assert.equal(await a.work(),false);
 await f.pool.query("UPDATE installations SET management_origin='https://caja.local' WHERE id=$1",[box.installation]);
 const body=a.mail(box,{class:'email_change',codeExpiresAt:new Date(Date.now()+600000).toISOString()});
 assert.equal((await a.submit(box,body)).created,true);
 assert.equal(await a.work(),true);
 assert.equal((await a.status(box,body)).status.state,'accepted');
 assert.match((await inbox(body,'Confirma tu nuevo correo de Waitron')).Text,/https:\/\/caja\.local\//);
});

for(const name of ['going live','removal','replacement','becoming a Demo','a disabled owner account','an ended pass'])
 test(`after ${name} a waiting email is cancelled and a new one refused`,async t=>{
  const f=await setup(t),a=asks(f),box=await f.venue(),waiting=a.mail(box);
  if(name==='going live')await f.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[box.grant.venueId]);
  await a.submit(box,waiting);
  await losses[name]!(f,box);
  const late=a.mail(box);
  await assert.rejects(a.submit(box,late),refused);
  assert.equal(await a.count(late.messageId),0);
  await assert.rejects(a.submit(box,waiting),refused);
  await assert.rejects(a.status(box,waiting),refused);
  assert.equal(await a.work(),true);
  const row=await f.row(waiting.messageId);
  assert.deepEqual([row.state,row.payload,row.attempts],['cancelled',null,0]);
  assert.equal(await a.work(),false);
 });

test('an email under another box’s number, an unknown one or revision 2 never reaches the worker',async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(),other=await f.venue(undefined,true);
 for(const change of [{grantId:other.installation},{grantId:randomUUID()},{grantRevision:2}]){
  const body=a.mail(box,change);
  await assert.rejects(a.submit(box,body),refused);
  assert.equal(await a.work(),false);
  assert.equal(await a.count(body.messageId),0);
 }
});

test('an email waiting across a change of owner is sent, and its repeat and status answer',async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(),next=(await f.venue()).account,body=a.mail(box);
 await a.submit(box,body);
 await transaction(f.pool,client=>handOver(client,box,next));
 assert.equal((await a.submit(box,body)).created,false);
 assert.equal((await a.status(box,body)).status.state,'queued');
 assert.equal(await a.work(),true);
 assert.equal((await a.status(box,body)).status.state,'accepted');
 await inbox(body);
});

test('a change of owner committed while the handoff waits on the account still sends',async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(),next=(await f.venue()).account,body=a.mail(box);
 await a.submit(box,body);
 assert.equal(await whileOwnerLocked(f,box,a.work,holder=>handOver(holder,box,next)),true);
 assert.equal((await f.row(body.messageId)).state,'accepted');
 await inbox(body);
});

test('an address changed while an email waits leaves that email its own link',async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(),change=()=>a.mail(box,{class:'email_change',codeExpiresAt:new Date(Date.now()+600000).toISOString()});
 const before=change(),after=change();
 await a.submit(box,before);
 await f.pool.query("UPDATE installations SET management_origin='https://nueva.local' WHERE id=$1",[box.installation]);
 await a.submit(box,after);
 assert.equal(await a.work(),true);assert.equal(await a.work(),true);
 assert.match((await inbox(before,'Confirma tu nuevo correo de Waitron')).Text,/https:\/\/manage\.example\.test\//);
 assert.match((await inbox(after,'Confirma tu nuevo correo de Waitron')).Text,/https:\/\/nueva\.local\//);
});

test('a pass that ends while the handoff waits for a lock cancels the email',async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(),body=a.mail(box);
 await a.submit(box,body);
 const holder=await f.pool.connect();
 try{
  await holder.query('BEGIN');await holder.query(legacySuppressionLock);
  await f.pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()+interval '500 milliseconds' WHERE id=$1",[box.installation]);
  const run=a.work();run.catch(()=>{});
  for(const end=Date.now()+5000;;await setTimeout(10)){
   if((await f.pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%relay-suppression%'",[f.schema])).rowCount)break;
   assert.ok(Date.now()<end,'the handoff waits after its connection was read');
  }
  await setTimeout(600);await holder.query('COMMIT');
  assert.equal(await run,true);
 }finally{await holder.query('ROLLBACK');holder.release();}
 assert.deepEqual([(await f.row(body.messageId)).state,(await f.row(body.messageId)).attempts],['cancelled',0]);
});

test('a replaced box gets no new hourly allowance, and another restaurant keeps its own',async t=>{
 const f=await setup(t),bounds={...f.relay.bounds,grantLimit:1};
 const a=asks(f,new RelayMessages(f.pool,f.issuer,'http://localhost',{...f.relay,bounds})),box=await f.venue(),other=await f.venue();
 await a.submit(box,a.mail(box));
 const replacement=await f.venue(box),body=a.mail(replacement);
 await assert.rejects(a.submit(replacement,body),{code:'rate_limited'});
 assert.equal(await a.count(body.messageId),0);
 assert.equal((await a.submit(other,a.mail(other))).created,true);
});

test('a link waiting in release 134 answers under its old number but is refused, with no monthly record',async t=>{
 const release=await migrationRelease(134);t.after(()=>release.close());
 const f=await setup(t,release),box=await f.venue(),waiting=await box.submit();
 await box.cancel((await box.submit()).messageId);
 // The upgrade drops the agreement and its hourly period, and nothing else.
 const emails=async()=>(await f.pool.query(`SELECT to_jsonb(m) AS email,to_jsonb(r)-ARRAY['policy_version','period_start','period_end'] AS admitted
  FROM relay_messages m JOIN relay_reservations r USING(installation_id,message_id) ORDER BY m.created_at`)).rows;
 const before=await emails(),row=await f.row(waiting.messageId);
 assert.deepEqual(before.map(row=>row.email.state),['queued','cancelled']);
 await migrate(f.pool);
 assert.deepEqual(await emails(),before);
 assert.deepEqual(await f.row(waiting.messageId),row);
 assert.deepEqual((await f.pool.query('SELECT management_origin FROM installations')).rows,[{management_origin:'https://manage.example.test'}]);
 assert.deepEqual((await f.pool.query(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema()
   AND table_name IN ('relay_grants','relay_policies','relay_account_policies')
  UNION ALL SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='relay_reservations'
   AND column_name IN ('policy_version','period_start','period_end')`)).rows,[]);
 const a=asks(f);
 assert.notEqual(waiting.grantId,box.installation);
 assert.equal((await f.pool.query('SELECT 1 FROM billing_allowance_reservations')).rowCount,0);
 assert.equal((await a.submit(box,waiting)).created,false);
 assert.equal((await a.status(box,waiting)).status.state,'queued');
 const reserve=(intent:'free-submit'|'status'|'handoff')=>transaction(f.pool,client=>reserveRelay(client,{installationId:box.installation,grantId:waiting.grantId,
  grantRevision:1,messageId:waiting.messageId,binding:row.binding},intent));
 for(const intent of ['free-submit','status','handoff'] as const)assert.equal((await reserve(intent)).replay,true,intent);
 assert.deepEqual((await f.pool.query(`SELECT (SELECT count(*)::int FROM relay_reservations WHERE message_id=$1) AS admitted,
  (SELECT count(*)::int FROM billing_allowance_reservations WHERE operation_id=$1) AS monthly`,[waiting.messageId])).rows[0],{admitted:1,monthly:0});
 await assert.rejects(a.submit(box,a.mail(box,{grantId:waiting.grantId})),refused);
 assert.equal((await a.submit(box,a.mail(box))).created,true);
 assert.equal(await a.work(),true);
 const response=await fetch(process.env.MAILPIT_TEST_URL+'/api/v1/search?query='+encodeURIComponent('to:'+waiting.recipient));
 assert.equal(response.status,200);
 assert.equal((await response.json() as {messages_count:number}).messages_count,0);
 const stopped=await f.row(waiting.messageId);
 assert.equal(stopped.state,'failed');
 assert.equal(stopped.reason,'refused');
});

test('a restaurant at its hourly limit in release 134 is still refused after the upgrade, its boxes counted together',async t=>{
 const release=await migrationRelease(134);t.after(()=>release.close());
 const f=await setup(t,release),old=await f.venue();await old.submit();
 const box=await f.venue(old),other=await f.venue();await box.submit();await other.submit();
 const limit=f.relay.bounds.grantLimit,venue=box.grant.venueId;
 for(const [grant,count] of [[old.grant.id,limit-1],[box.grant.id,1]] as const)
  assert.equal((await f.pool.query("UPDATE relay_bounds_counters SET count=$2 WHERE kind='grant' AND subject=$1",[grant,count])).rowCount,1);
 await migrate(f.pool);
 const counted=async()=>(await f.pool.query("SELECT subject,count::int FROM relay_bounds_counters WHERE kind='grant' ORDER BY count DESC")).rows;
 assert.deepEqual(await counted(),[{subject:venue,count:limit},{subject:other.grant.venueId,count:1}]);
 const a=asks(f);
 await assert.rejects(a.submit(box,a.mail(box)),{code:'rate_limited'});
 assert.equal((await a.submit(other,a.mail(other))).created,true);
 assert.deepEqual(await counted(),[{subject:venue,count:limit},{subject:other.grant.venueId,count:2}]);
});

test('the upgrade keeps a restaurant stopped by its owner today, and no other',async t=>{
 const release=await migrationRelease(134);t.after(()=>release.close());
 const f=await setup(t,release),stopped=await f.venue(),moved=await f.venue(),expired=await f.venue(),replaced=await f.venue(),next=(await f.venue()).account;
 const {RelayGrantStore}=await release.registrationModule<{RelayGrantStore:new(pool:unknown)=>{revoke(token:string,csrfToken:string,grantId:string):Promise<void>}}>('relay-grants.ts');
 const revoke=(box:Box)=>new RelayGrantStore(f.pool).revoke(box.session.token,box.session.csrfToken,box.grant.id);
 const waiting=await stopped.submit();
 await revoke(stopped);await revoke(replaced);
 const replacement=await f.venue(replaced);
 // Release 134 revoked the former owner's approval when the restaurant changed hands.
 await transaction(f.pool,async client=>{
  await client.query('UPDATE relay_grants SET revoked_at=clock_timestamp(),enabled=false WHERE organisation_id=$1 AND account_id=$2 AND revoked_at IS NULL',[moved.organisation,moved.account]);
  await handOver(client,moved,next);
 });
 await f.pool.query("UPDATE relay_grants SET created_at=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[expired.grant.id]);
 const stoppedAt=(await f.pool.query('SELECT revoked_at FROM relay_grants WHERE id=$1',[stopped.grant.id])).rows[0].revoked_at.toISOString();
 await migrate(f.pool);
 const a=asks(f);
 assert.deepEqual(await new RelayControl(f.pool).list(),{stopped:false,venues:[{venueId:stopped.grant.venueId,stoppedAt}]});
 await assert.rejects(a.submit(stopped,a.mail(stopped)),refused);
 assert.equal(await a.work(),true);
 assert.deepEqual([(await f.row(waiting.messageId)).state,(await f.row(waiting.messageId)).attempts],['cancelled',0]);
 for(const box of [moved,expired,replacement]){
  const body=a.mail(box);
  assert.equal((await a.submit(box,body)).created,true);
  assert.equal(await a.work(),true);
  assert.equal((await f.row(body.messageId)).state,'accepted');
 }
});

test('a restaurant already live before the upgrade loses its practice pause and failed emails, and one still in practice keeps them',async t=>{
 const release=await migrationRelease(134);t.after(()=>release.close());
 const f=await setup(t,release),practice=await f.venue(),live=await f.venue();
 const old={
  ...await release.registrationModule<Pick<typeof import('../src/pairing.ts'),'switchPreparationVenue'>>('pairing.ts'),
  ...await release.registrationModule<Pick<typeof import('../src/ses-feedback-store.ts'),'applySesFeedback'>>('ses-feedback-store.ts'),
  ...await release.registrationModule<{readPaidRelayFailures:typeof readPaidRelayFailures}>('relay-grants.ts'),
  ...await release.registrationModule<{seedRelayProviderHistory:(pool:typeof f.pool,ids:Parameters<typeof seedRelayProviderHistory>[1],
   old:string,future:string)=>ReturnType<typeof seedRelayProviderHistory>}>('../test/fixtures/paid-history.ts'),
 };
 /** Two paid emails whose recipients complain, which pauses the restaurant's paid mail. */
 const complaints=async(box:Box)=>{
  const {rows:[{legal_business_id:businessId}]}=await f.pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[box.grant.venueId]);
  // The release's own history brings its own approval.
  await f.pool.query('DELETE FROM relay_grants WHERE id=$1',[box.grant.id]);
  const send=await old.seedRelayProviderHistory(f.pool,{accountId:box.account,organisationId:box.organisation,businessId,venueId:box.grant.venueId,
   installationId:box.installation},'2020-01-01T00:00:00.000Z','2099-01-01T00:00:00.000Z');
  const messages:string[]=[];
  for(let sent=0;sent<2;sent++){
   const {message,queue,feedback:{config,event}}=await send(true,new Date().toISOString(),randomBytes(32).toString('base64url'));
   await queue();messages.push(message);
   assert.equal(await old.applySesFeedback(f.pool,config,keys,{...event,kind:'complaint',snsId:randomUUID(),eventId:randomUUID(),
    eventTime:new Date().toISOString()},transaction,{paidMailComplaintMinimum:2}),'applied');
  }
  return messages.sort();
 };
 const heard=(box:Box,failures:typeof readPaidRelayFailures)=>transaction(f.pool,async client=>({
  paused:!!await readPaidMailPause(client,box.grant.venueId),
  failed:(await failures(client,box.grant.venueId)).entries.map(entry=>entry.messageId).sort()}));
 const kept={paused:true,failed:await complaints(practice)},lost={paused:true,failed:await complaints(live)};
 await f.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=ANY($1)",[[practice.grant.venueId,live.grant.venueId]]);
 await transaction(f.pool,client=>old.switchPreparationVenue(client,{accountId:live.account,venueId:live.grant.venueId,
  sourceInstallationId:live.installation,publicKey:randomUUID()},async()=>{}));
 assert.deepEqual(await heard(practice,old.readPaidRelayFailures),kept);
 assert.deepEqual(await heard(live,old.readPaidRelayFailures),lost);
 await migrate(f.pool);
 assert.deepEqual(await heard(practice,readPaidRelayFailures),kept);
 assert.deepEqual(await heard(live,readPaidRelayFailures),{paused:false,failed:[]});
});

for(const live of [false,true])test(`a secret in a link is refused for a ${live?'live':'practice'} restaurant`,async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(undefined,live);
 for(const kind of ['invitation','password_reset']){
  const {code:_code,...body}=a.mail(box,{class:kind,token:randomBytes(32).toString('base64url')});
  await assert.rejects(a.submit(box,body),{code:'invalid_message'});
  assert.equal(await a.count(body.messageId),0);
 }
});

test('a saved reply address is used without a price plan, and without a stronger lock on the restaurant',async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(),body=a.mail(box);
 await f.pool.query("UPDATE venues SET display_name='Café Norte',waitron_mail_reply_to='reply@cafe.example.test' WHERE id=$1",[box.grant.venueId]);
 await a.submit(box,body);
 const holder=await f.pool.connect();
 try{
  await holder.query('BEGIN');await holder.query('SELECT id FROM venues WHERE id=$1 FOR SHARE',[box.grant.venueId]);
  assert.equal(await new RelayWorker(f.pool,f.config,'test-venue-levels').runOnce(),true);
 }finally{await holder.query('ROLLBACK');holder.release();}
 assert.equal((await f.row(body.messageId)).state,'accepted');
 const sent=await inbox(body) as unknown as {From:{Name:string};ReplyTo:{Address:string}[]};
 assert.deepEqual([sent.From.Name,sent.ReplyTo.map(to=>to.Address)],['Café Norte',['reply@cafe.example.test']]);
});

test('an invoice needs no price plan: Test Cloud keeps it in the test inbox and a live Cloud sends it',async t=>{
 const f=await setup(t),a=asks(f),box=await f.venue(),smtp=await tlsSmtp();t.after(()=>smtp.close());
 const settings={...f.config,ses:{config:sesConfig(),recipientKeys:keys},sesSmtp:{smtp:{...smtpConfig,port:smtp.port},trust:{ca:smtp.cert}}};
 for(const [mode,providerMail] of [['test-venue-levels',0],['existing',1]] as const){
  const {body,detached}=invoice(a.mail(box));
  assert.equal((await a.submit(box,body,detached)).created,true);
  assert.equal(await new RelayWorker(f.pool,settings,mode).runOnce(),true);
  assert.equal((await f.row(body.messageId)).state,'accepted',mode);
  assert.equal(smtp.captured.length,providerMail,mode);
 }
});
