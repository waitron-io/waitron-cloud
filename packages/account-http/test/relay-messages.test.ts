import {spawn} from 'node:child_process';
import {InstallationStore} from '@waitron-cloud/registration';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import {invoice, invoiceLogo} from '../../registration/test/fixtures/paid-relay.ts';
import {relayFixture} from './fixtures/relay.ts';
let f:Awaited<ReturnType<typeof relayFixture>>;
before(async()=>{f=await relayFixture();});after(async()=>f?.close());
beforeEach(async()=>{await f.db.pool.query('TRUNCATE account_rate_limits');});
const lookup=(id:string)=>({version:1,messageId:id});
async function submit(a:Awaited<ReturnType<typeof f.venue>>,body:unknown=a.body){return f.request('submit',a.proof('email-submit',body));}
async function read(a:Awaited<ReturnType<typeof f.venue>>,action='status',id=a.body.messageId){return f.request(action,a.proof('email-'+action,lookup(id)));}
async function count(table:string){return Number((await f.db.pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);}

test('signed admission commits one encrypted message and debit and replays after a lost reply and restart',async()=>{
 const a=await f.venue(),n=await count('relay_reservations');
 const first=await submit(a);assert.equal(first.status,202,first.text);
 assert.deepEqual(first.body,{version:1,messageId:a.body.messageId,state:'queued',statusRevision:1,expiresAt:a.body.expiresAt,reason:null});
 assert.equal(first.headers['cache-control'],'no-store');
 // Discard the accepted reply, then reconnect with the same durable ID and body.
 await f.restart();const again=await submit(a);assert.equal(again.status,200,again.text);assert.deepEqual(again.body,first.body);
 assert.deepEqual((await read(a)).body,first.body);assert.equal(await count('relay_reservations'),n+1);
 const row=(await f.db.pool.query('SELECT * FROM relay_messages WHERE message_id=$1',[a.body.messageId])).rows[0];
 for(const [field,secret] of Object.entries({recipient:a.body.recipient,code:a.body.code,displayName:a.body.displayName})){assert.equal(JSON.stringify(row).includes(secret),false);assert.equal(row.payload.toString('utf8').includes(JSON.stringify(field)+':'+JSON.stringify(secret)),false);}
 assert.ok(Buffer.isBuffer(row.payload));assert.ok(row.payload.length>28);
 assert.equal(await count('email_outbox'),0);
});
test('three classes match current Waitron deadlines and email change uses its shorter code deadline',async()=>{
 for(const kind of ['invitation','password_reset','email_change']){
  const a=await f.venue(),body:any={...a.body,class:kind,expiresAt:new Date(Date.now()+(kind==='invitation'?86400000:1800000)).toISOString()};
  if(kind==='email_change'){delete body.token;body.code='012345';body.codeExpiresAt=new Date(Date.now()+600000).toISOString();}
  const r=await submit(a,body);assert.equal(r.status,202,r.text);assert.equal(r.body.expiresAt,body.codeExpiresAt??body.expiresAt);
 }
});
test('signed security and role notices are admitted to the database',async()=>{
 const at=new Date().toISOString();
 for(const notice of [
  {class:'security_change',facts:{change:'google_disconnected',at}},
  {class:'role_membership_changed',facts:{change:'removed',editorName:'Ana',at,roleName:'Stock Lead'}},
 ]){
  const a=await f.venue();
  const {code: _code,...common}=a.body;
  const response=await submit(a,{...common,version:2,...notice});
  assert.equal(response.status,202,notice.class+' '+response.text);
 }
});

test('a signed v2 notice can be replayed, read and cancelled with v1 replies',async()=>{
 const a=await f.venue(),n=await count('relay_reservations');
 const {code: _code,...common}=a.body;
 const body={...common,version:2,class:'email_changed',facts:{editorName:'Ana',at:new Date().toISOString()}};
 const first=await submit(a,body);assert.equal(first.status,202,first.text);
 assert.deepEqual(first.body,{version:1,messageId:body.messageId,state:'queued',statusRevision:1,expiresAt:body.expiresAt,reason:null});
 const replay=await submit(a,body);assert.equal(replay.status,200,replay.text);assert.deepEqual(replay.body,first.body);
 assert.deepEqual((await read(a)).body,first.body);
 const changed=await submit(a,{...body,facts:{...body.facts,editorName:'Bea'}});
 assert.equal(changed.status,409,changed.text);
 const cancelled=await read(a,'cancel');
 assert.equal(cancelled.status,200,cancelled.text);
 assert.deepEqual(cancelled.body,{...first.body,state:'cancelled',statusRevision:2,reason:'cancelled'});
 assert.equal(await count('relay_reservations'),n+1);
});

test('a signed v2 notice with extra facts never queues or reserves allowance',async()=>{
 const a=await f.venue(),reservations=await count('relay_reservations'),messages=await count('relay_messages');
 const {code: _code,...common}=a.body;
 const body={...common,version:2,class:'email_changed',facts:{
  editorName:'Ana',at:new Date().toISOString(),newEmail:'private@example.test',
 }};
 const response=await submit(a,body);
 assert.equal(response.status,400,response.text);assert.deepEqual(response.body,{error:'invalid_message'});
 assert.equal(await count('relay_messages'),messages);
 assert.equal(await count('relay_reservations'),reservations);
});

test('parallel same-ID admissions debit once and a changed body conflicts',async()=>{
 const a=await f.venue(),before=await count('relay_reservations');
 const results=await Promise.all(Array.from({length:6},()=>submit(a)));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,200,200,200,200,202]);
 const changed=await submit(a,{...a.body,recipient:'bea@example.test'});assert.equal(changed.status,409,changed.text);
 assert.equal(await count('relay_reservations'),before+1);
});
test('wrong key, action, origin, lease and operation identity cannot admit work',async(t)=>{
 const a=await f.venue(),b=await f.venue(),n=await count('relay_reservations');
 // Advance only synchronous lease construction; the request must use the real clock.
 const now=Date.now();let tick=now;
 const clock=t.mock.method(Date,'now',()=>{const value=tick;tick+=2;return value;});let expired:ReturnType<typeof f.issuer.issue>;
 try{const issuedAt=Date.now()-3600000;expired=f.issuer.issue({...a.leaseInput,issuedAt,expiresAt:issuedAt+3599999});}finally{clock.mock.restore();}
 for(const proof of [a.proof('email-status'),a.proof('email-submit',a.body,{installationId:b.installationId}),a.proof('email-submit',a.body,{origin:'https://wrong.example.test'}),a.proof('email-submit',a.body,{lease:JSON.stringify(b.lease)}),a.proof('email-submit',a.body,{lease:JSON.stringify(expired)}),a.proof('email-submit',a.body,{issuedAt:Date.now()-120000})]){
  const r=await f.request('submit',proof);assert.equal(r.status,401,r.text);
 }
 const mismatch=await f.request('submit',a.proof('email-submit',a.body,{operationId:randomUUID()}));assert.equal(mismatch.status,400,mismatch.text);
 assert.equal((await f.request('submit',a.proof('email-submit'),{origin:f.origin})).status,403);
 assert.equal(await count('relay_reservations'),n);
});
test('unknown fields, HTML/header injection, supplied links and invalid version, class, token or expiry never queue',async()=>{
 const a=await f.venue(),n=await count('relay_reservations');
 for(const change of [{version:2},{class:'marketing'},{html:'<img src=x>'},{headers:{From:'attacker'}},{actionUrl:'https://evil.example.test'},{accountId:randomUUID()},{displayName:'<b>Ana</b>'},{displayName:'Ana\r\nBcc:x@y.test'},{recipient:'ana@example.test\r\nBcc:x@y.test'},{timeZone:'not-a-zone'},{locale:'xx'},{token:'not-a-token'},{expiresAt:'2000-01-01T00:00:00.000Z'},{expiresAt:new Date(Date.now()+90000000).toISOString()}]){
  const r=await submit(a,{...a.body,...change} as any);assert.equal(r.status,400,r.text);
 }
 assert.equal(await count('relay_reservations'),n);
});
test('foreign and missing IDs have identical status/cancel errors without revealing content',async()=>{
 const a=await f.venue(),b=await f.venue();assert.equal((await submit(a)).status,202);
 for(const action of ['status','cancel']){
  const foreign=await read(b,action,a.body.messageId),missing=await read(b,action,randomUUID());
  assert.equal(foreign.status,403);assert.deepEqual(foreign.body,missing.body);assert.equal(foreign.text.includes(a.body.recipient),false);
 }
 const forged=await submit(b,{...b.body,grantId:a.grant.id});assert.equal(forged.status,403,forged.text);
});
test('cancel clears queued ciphertext and records cancellation without changing a started handoff',async()=>{
 const a=await f.venue();assert.equal((await submit(a)).status,202);const n=await count('relay_reservations');
 const cancelled=await read(a,'cancel');assert.equal(cancelled.status,200);assert.equal(cancelled.body.state,'cancelled');assert.equal(cancelled.body.statusRevision,2);
 assert.deepEqual((await read(a,'cancel')).body,cancelled.body);assert.deepEqual((await submit(a)).body,cancelled.body);
 assert.equal((await f.db.pool.query('SELECT payload FROM relay_messages WHERE message_id=$1',[a.body.messageId])).rows[0].payload,null);assert.equal(await count('relay_reservations'),n);
 const b=await f.venue();assert.equal((await submit(b)).status,202);await f.db.pool.query("UPDATE relay_messages SET state='sending',status_revision=2,claim_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '60 seconds' WHERE message_id=$1",[b.body.messageId]);
 assert.equal((await read(b,'cancel')).body.state,'sending');
 assert.equal((await f.db.pool.query('SELECT cancel_requested FROM relay_messages WHERE message_id=$1',[b.body.messageId])).rows[0].cancel_requested,true);
});
for(const [name,sql] of [
 ['disabled owner account','UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=(SELECT m.account_id FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id JOIN installations i ON i.venue_id=v.id WHERE i.id=$1)'],
 ['ended pass',"UPDATE installations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1"],
 ['removed owner','DELETE FROM organisation_memberships WHERE organisation_id=(SELECT v.organisation_id FROM venues v JOIN installations i ON i.venue_id=v.id WHERE i.id=$1)'],
 ['revoked installation','UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1'],
] as const)test(`${name} fences submit retries, status and cancel`,async()=>{
 const a=await f.venue();assert.equal((await submit(a)).status,202);await f.db.pool.query(sql,[a.installationId]);
 for(const r of [await submit(a),await read(a),await read(a,'cancel')])assert.equal(r.status,403,r.text);
});
test('a box that states a new address keeps its waiting email, which never opens the new address',async()=>{
 const a=await f.venue(),change=()=>({...a.body,messageId:randomUUID(),class:'email_change',codeExpiresAt:a.body.expiresAt});
 const waiting=change(),later=change(),first=await submit(a,waiting);assert.equal(first.status,202,first.text);
 const stated=await f.request('/api/installations/configuration',a.proof('configuration',{servicesVersion:2,managementOrigin:'https://new.local'}));
 assert.equal(stated.status,200,stated.text);
 for(const r of [await read(a,'status',waiting.messageId),await submit(a,waiting)]){assert.equal(r.status,200,r.text);assert.deepEqual(r.body,first.body);}
 assert.equal((await submit(a,later)).status,202);
 const mail=await f.deliver();
 for(const [body,own,other] of [[waiting,'https://manage.example.test','https://new.local'],[later,'https://new.local','https://manage.example.test']] as const){
  const {text}=await mail(body);
  assert.ok(text.includes(own),text);assert.equal(text.includes(other),false,text);
 }
});
test('replay keys survive rotation; their loss fails closed without a second debit or content diagnostics',async()=>{
 const a=await f.venue(),body:any={...a.body,class:'email_change',code:'012345',codeExpiresAt:new Date(Date.now()+600000).toISOString()};delete body.token;
 assert.equal((await submit(a,body)).status,202);const n=await count('relay_reservations');
 const row=(await f.db.pool.query('SELECT * FROM relay_messages WHERE message_id=$1',[body.messageId])).rows[0];
 // A database copy has the message metadata and can guess six-digit codes; neither
 // a plain payload hash nor a public-metadata salt may validate those guesses.
 const storedDigest=row.binding.split(':').at(-1);
 assert.notEqual(storedDigest,createHash('sha256').update(JSON.stringify(body)).digest('hex'));
 assert.notEqual(storedDigest,createHash('sha256').update(JSON.stringify(['waitron-relay-v1',a.installationId,body.messageId,JSON.stringify(body)])).digest('hex'));
 assert.equal(JSON.stringify(row).includes(body.code),false);assert.equal(row.payload.toString('utf8').includes('"code":'+JSON.stringify(body.code)),false);
 const rotated={...f.relay,payloadKeys:{activeKeyId:'p2',keys:{...f.relay.payloadKeys.keys,p2:randomBytes(32).toString('hex')}},replayKeys:{activeKeyId:'r2',keys:{...f.relay.replayKeys.keys,r2:randomBytes(32).toString('hex')}}};
 try{
  await f.restart(rotated);assert.equal((await submit(a,body)).status,200);
  await f.restart({...rotated,replayKeys:{activeKeyId:'r2',keys:{r2:rotated.replayKeys.keys.r2}}});
  const r=await submit(a,body);assert.equal(r.status,503,r.text);assert.deepEqual(r.body,{error:'relay_unavailable'});
  assert.equal(await count('relay_reservations'),n);
 }finally{await f.restart();}
});

test('payload loss and swapped ciphertext fail closed; cancel still clears unavailable content',async()=>{
 const a=await f.venue(),b=await f.venue();assert.equal((await submit(a)).status,202);assert.equal((await submit(b)).status,202);
 const ar=(await f.db.pool.query('SELECT * FROM relay_messages WHERE message_id=$1',[a.body.messageId])).rows[0];
 await f.db.pool.query('UPDATE relay_messages SET payload=$2 WHERE message_id=$1',[b.body.messageId,ar.payload]);
 assert.equal((await read(b)).status,503);assert.equal((await read(b,'cancel')).body.state,'cancelled');
 try{
  await f.restart({...f.relay,payloadKeys:{activeKeyId:'p2',keys:{p2:randomBytes(32).toString('hex')}}});
  const r=await submit(a);assert.equal(r.status,503);assert.deepEqual(r.body,{error:'relay_unavailable'});
  assert.equal((await read(a)).status,503);assert.equal((await read(a,'cancel')).body.state,'cancelled');
 }finally{await f.restart();}
});
test('message insert failure rolls back its reservation and diagnostics never echo database errors',async()=>{
 const a=await f.venue(),n=await count('relay_reservations');
 await f.db.pool.query(`CREATE FUNCTION refuse_relay_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'secret-recipient@example.test'; END $$;
 CREATE TRIGGER refuse_relay_insert BEFORE INSERT ON relay_messages FOR EACH ROW EXECUTE FUNCTION refuse_relay_insert()`);
 try{const r=await submit(a);assert.equal(r.status,503);assert.equal(r.text.includes('secret-recipient'),false);assert.equal(await count('relay_reservations'),n);}
 finally{await f.db.pool.query('DROP TRIGGER refuse_relay_insert ON relay_messages; DROP FUNCTION refuse_relay_insert()');}
 assert.equal((await submit(a)).status,202);assert.equal(await count('relay_reservations'),n+1);
});
test('queued expiry clears payload and retry returns the expired tombstone with no new debit',async()=>{
 const a=await f.venue();assert.equal((await submit(a)).status,202);const n=await count('relay_reservations');
 await f.db.pool.query("UPDATE relay_messages SET expires_at=clock_timestamp()-interval '1 second' WHERE message_id=$1",[a.body.messageId]);
 const r=await read(a);assert.equal(r.body.state,'expired');assert.equal(r.body.statusRevision,2);
 assert.deepEqual((await submit(a)).body,r.body);assert.equal(await count('relay_reservations'),n);
 assert.equal((await f.db.pool.query('SELECT payload FROM relay_messages WHERE message_id=$1',[a.body.messageId])).rows[0].payload,null);
});
test('parallel emails keep to each restaurant’s own hourly limit, even under one owner',async t=>{
 const f=await relayFixture();t.after(()=>f.close());
 // The concurrent burst must share one window.
 f.relay.bounds.grantLimit=2;f.relay.bounds.windowSeconds=366*86400;await f.restart();
 const a=await f.venue(),b=await f.venue(a);
 const results=await Promise.all(Array.from({length:8},(_,i)=>{const v=i%2?a:b;return f.request('submit',v.proof('email-submit',{...v.body,messageId:randomUUID()}));}));
 for(const own of [0,1])assert.deepEqual(results.filter((_,i)=>i%2===own).map(r=>r.status).sort(),[202,202,429,429]);
 for(const v of [a,b])assert.equal((await f.db.pool.query('SELECT count(*) FROM relay_reservations WHERE installation_id=$1',[v.installationId])).rows[0].count,'2');
});
test('a box removed while admission waits is rechecked under transaction locks',async()=>{
 const a=await f.venue(),block=await f.db.pool.connect();await block.query('BEGIN');
 const pid=(await block.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
 await block.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[a.installationId]);
 const pending=submit(a);
 try{
  let blocked=false;
  for(let i=0;i<200&&!blocked;i++){
   blocked=!!(await f.db.secondPool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.db.schema,pid])).rowCount;
   if(!blocked)await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(blocked,true,'admission must have read the box before it is removed');
  await block.query('COMMIT');const r=await pending;assert.equal(r.status,403,r.text);assert.deepEqual(r.body,{error:'grant_unavailable'});
 }finally{await block.query('ROLLBACK');block.release();await pending;}
 assert.equal((await f.db.pool.query('SELECT count(*) FROM relay_reservations WHERE installation_id=$1',[a.installationId])).rows[0].count,'0');
});
test('a lease expiring behind a grant lock is refused without charging allowance',async()=>{
 const a=await f.venue(),block=await f.db.pool.connect();await block.query('BEGIN');await block.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[a.installationId]);
 const lease=f.issuer.issue({...a.leaseInput,expiresAt:Date.now()+150});
 const pending=f.request('submit',a.proof('email-submit',a.body,{lease:JSON.stringify(lease)}));
 try{await new Promise(r=>setTimeout(r,200));await block.query('COMMIT');assert.equal((await pending).status,401);}
 finally{await block.query('ROLLBACK');block.release();}
 assert.equal((await f.db.pool.query('SELECT count(*) FROM relay_reservations WHERE installation_id=$1',[a.installationId])).rows[0].count,'0');
});

test('a new process replays the committed message using the original key rings and charges nothing',async()=>{
 const a=await f.venue(),first=await submit(a);assert.equal(first.status,202);const n=await count('relay_reservations');
 const child=spawn(process.execPath,['test/fixtures/relay-process.ts'],{env:process.env,stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';child.stdout.on('data',b=>{stdout+=b;});child.stderr.on('data',b=>{stderr+=b;});
 const exit=new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
 child.stdin.end(JSON.stringify({schema:f.db.schema,issuerKey:f.issuerKey,config:f.relay,origin:f.origin,envelope:a.proof('email-submit')}));
 assert.equal(await exit,0,stderr);assert.deepEqual(JSON.parse(stdout),{created:false,status:first.body});assert.equal(await count('relay_reservations'),n);
});
test('installation owner revocation and admission finish without reversing their shared lock order',async()=>{
 const a=await f.venue(),lifecycle=new InstallationStore(f.db.secondPool,f.issuer,f.origin);
 const [admitted,revoked]=await Promise.all([submit(a),lifecycle.revokeWithSession(a.session.token,a.session.csrfToken,a.installationId)]);
 assert.ok([202,403].includes(admitted.status),admitted.text);assert.ok(revoked.revokedAt);
 assert.equal((await submit(a)).status,403);assert.equal((await read(a)).status,403);
});

test('disconnecting before reading the committed response replays the one durable admission',async()=>{
 const a=await f.venue(),n=await count('relay_reservations');
 await f.discardReply(a.proof('email-submit'));
 const retry=await submit(a);assert.equal(retry.status,200,retry.text);assert.equal(retry.body.state,'queued');
 assert.equal(await count('relay_reservations'),n+1);
});
test('forged installation IDs spend ingress but cannot exhaust the victim installation limit',async()=>{
 const a=await f.venue(),b=await f.venue();
 for(let i=0;i<31;i++)assert.equal((await f.request('submit',a.proof('email-submit',a.body,{installationId:b.installationId}))).status,401);
 assert.equal((await submit(b)).status,202);
});

for(const requeued of [false,true])test(`cancel waiting for ${requeued?'a retry to queue':'handoff to start'} uses the committed state`,async()=>{
 const a=await f.venue();assert.equal((await submit(a)).status,202);
 const handoff=await f.db.pool.connect();
 const sending="UPDATE relay_messages SET state='sending',status_revision=2,claim_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '60 seconds' WHERE message_id=$1";
 if(requeued)await handoff.query(sending,[a.body.messageId]);
 await handoff.query('BEGIN');
 const pid=(await handoff.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
 await handoff.query(requeued?"UPDATE relay_messages SET state='queued',status_revision=3,claim_id=NULL,lease_until=NULL WHERE message_id=$1":sending,[a.body.messageId]);
 const pending=read(a,'cancel');
 try{
  let blocked=false;
  for(let i=0;i<100;i++){
   const r=await f.db.secondPool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.db.schema,pid]);
   if(r.rowCount){blocked=true;break;}await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(blocked,true,'cancellation must reach the row lock before the competing change commits');
  await handoff.query('COMMIT');const r=await pending;assert.equal(r.status,200,r.text);
  assert.equal(r.body.state,requeued?'cancelled':'sending');assert.equal(r.body.statusRevision,requeued?4:2);
  const {payload,cancel_requested}=(await f.db.pool.query('SELECT payload,cancel_requested FROM relay_messages WHERE message_id=$1',[a.body.messageId])).rows[0];
  assert.equal(Boolean(payload),!requeued);assert.equal(cancel_requested,!requeued);
 }finally{await handoff.query('ROLLBACK');handoff.release();await pending;}
});

test('signed relay routes remain HTTP APIs when the account portal is served alongside them',async()=>{
 const a=await f.venue();
 try{
  await f.restart(f.relay,true);const r=await submit(a);assert.equal(r.status,202,r.text);assert.equal((await read(a)).body.state,'queued');
  await f.restart(null,true);const disabled=await submit(a);assert.equal(disabled.status,404);assert.deepEqual(disabled.body,{error:'not_found'});
 }finally{await f.restart();}
});

test('a clock-ahead invitation is admitted but its queue deadline never exceeds 24 Cloud hours',async()=>{
 const a=await f.venue(),cloudNow=Date.now(),issuedAt=cloudNow+3000,body={...a.body,class:'invitation',expiresAt:new Date(issuedAt+86400000).toISOString()};
 const r=await f.request('submit',a.proof('email-submit',body,{issuedAt}));
 assert.equal(r.status,202,r.text);assert.ok(Date.parse(r.body.expiresAt)<=Date.now()+86400000);assert.ok(Date.parse(r.body.expiresAt)<Date.parse(body.expiresAt));
 const beyond={...body,messageId:randomUUID(),expiresAt:new Date(issuedAt+86400001).toISOString()};
 assert.equal((await f.request('submit',a.proof('email-submit',beyond,{issuedAt}))).status,400);
});
test('the signed request age is rechecked after a grant lock wait even when its lease stays live',async()=>{
 const a=await f.venue(),block=await f.db.pool.connect();await block.query('BEGIN');await block.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[a.installationId]);
 const issuedAt=Date.now()-55000,pending=f.request('submit',a.proof('email-submit',a.body,{issuedAt}));
 try{
  let blocked=false;for(let i=0;i<200;i++){const r=await f.db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'SELECT id FROM installations WHERE id=%'",[f.db.schema]);if(r.rowCount){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}
  assert.equal(blocked,true,'proof must authenticate before the grant wait');
  await new Promise(r=>setTimeout(r,Math.max(0,issuedAt+60050-Date.now())));await block.query('COMMIT');
  const r=await pending;assert.equal(r.status,401,r.text);
 }finally{await block.query('ROLLBACK');block.release();await pending;}
 assert.equal((await f.db.pool.query('SELECT count(*) FROM relay_reservations WHERE installation_id=$1',[a.installationId])).rows[0].count,'0');
});
test('relay and lifecycle requests share the same authenticated machine request budget',async()=>{
 const a=await f.venue();
 for(let i=0;i<30;i++){
  const r=await f.request('/api/installations/configuration',a.proof('configuration',{}));assert.equal(r.status,200,r.text);
 }
 const r=await submit(a);assert.equal(r.status,429,r.text);assert.deepEqual(r.body,{error:'rate_limited'});
});

test('paid invoice binds detached bytes before reserving and before replay', async t => {
 const paid = await relayFixture();
 t.after(() => paid.close());
 const venue = await paid.venue();
 await paid.enablePaid(venue);
 const {body, detached} = invoice(venue.body);
 const envelope = venue.proof('email-submit', body);
 const altered = {attachment: Buffer.alloc(Buffer.from(detached.attachment, 'base64').length, 'x').toString('base64')};
 const expectNoExtraDebit = async (count: number) => {
  for (const table of ['relay_messages', 'relay_reservations', 'billing_allowance_reservations']) {
   assert.equal((await paid.db.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, count, table);
  }
 };
 for (const invalid of [{}, {...detached, report: '{}'}, altered]) {
  const result = await paid.request('submit', {...envelope, ...invalid});
  assert.equal(result.status, 400, result.text);
 }
 await expectNoExtraDebit(0);
 const accepted = await paid.request('submit', {...envelope, ...detached});
 assert.equal(accepted.status, 202, accepted.text);
 assert.equal((await paid.request('submit', {...envelope, ...altered})).status, 400);
 const replay = await paid.request('submit', {...envelope, ...detached});
 assert.equal(replay.status, 200, replay.text);
 assert.deepEqual(replay.body, accepted.body);
 await expectNoExtraDebit(1);

 const privacy = {...body.facts.privacy, issuerName: 'Charcutería La Buena SL'};
 const named = {...body, messageId: randomUUID(), facts: {...body.facts, privacy}};
 const result = await paid.request('submit', {...venue.proof('email-submit', named), ...detached});
 assert.equal(result.status, 202, result.text);
 const bill = invoice({...venue.body, messageId: randomUUID()}, Buffer.alloc(1048576));
 const {proof, logo} = invoiceLogo(448, 72);
 const signed = venue.proof('email-submit', {...bill.body, logo: proof});
 const changed = invoiceLogo().logo;
 for (const invalid of [{...signed, ...bill.detached}, {...envelope, ...detached, logo},
  {...signed, ...bill.detached, logo: changed},
  {...venue.proof('email-submit', {...body, messageId: randomUUID(), logo: {...proof, extra: true}}), ...detached, logo},
  ...[invoiceLogo(1, 2), invoiceLogo(2, 73), invoiceLogo(2, 2, 32),
   invoiceLogo(2, 2, 33, 0), invoiceLogo(449), invoiceLogo(2, 1), invoiceLogo(2, 2, 98305)].map(image => ({
   ...venue.proof('email-submit', {...body, messageId: randomUUID(), logo: image.proof}),
   ...detached, logo: image.logo,
  }))]) {
  const refused = await paid.request('submit', invalid);
  assert.equal(refused.status, 400, refused.text);
 }
 await expectNoExtraDebit(2);
 const branded = await paid.request('submit', {...signed, logo, ...bill.detached});
 assert.equal(branded.status, 202, branded.text);
 assert.equal((await paid.request('submit', {...signed, ...bill.detached, logo: changed})).status, 400);
 assert.equal((await paid.request('submit', {...signed, ...bill.detached, logo})).status, 200);
 await expectNoExtraDebit(3);
});
