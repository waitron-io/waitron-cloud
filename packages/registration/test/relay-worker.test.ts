import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {RelayKeys} from '../src/relay-payload.ts';
import {migrate} from '../src/migrate.ts';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {SMTPServer,type SMTPServerOptions} from 'smtp-server';
import * as registration from '../src/index.ts';
import {fixture} from './fixtures/relay-worker.ts';
import {processWorker,setup as setupProcessWorker} from './fixtures/relay-stop-barrier.ts';
import {migrationRelease} from './fixtures/migration-release.ts';
const Worker=(registration as any).RelayWorker;
async function setup(t:any){assert.equal(typeof Worker,'function','separate local relay worker must exist');const f=await fixture();t.after(()=>f.close());return f;}
async function smtp(t:any,options:SMTPServerOptions={}){
 const captured:string[]=[];
 const server=new SMTPServer({disabledCommands:['AUTH','STARTTLS'],logger:false,onData(stream,_session,done){let raw='';stream.on('data',b=>raw+=b);stream.on('end',()=>{captured.push(raw);done();});},...options});
 server.on('error',()=>{});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise<void>(r=>server.close(r)));const a=server.server.address();assert.ok(a&&typeof a!=='string');return {port:a.port,captured,server};
}
function readable(raw:string){return raw.replace(/=\r\n/g,'').replace(/=3D/g,'=');}

test('default worker leaves admitted mail queued and has no SMTP capability',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();assert.equal(await new Worker(f.pool).runOnce(),false);assert.equal((await f.row(b.messageId)).state,'queued');
});
test('two workers deliver two accounts exactly once and retain one debit and tombstone each',async t=>{
 const f=await setup(t),s=await smtp(t),a=await f.venue(),b=await f.venue(),aa=await a.submit(),bb=await b.submit();
 const one=new Worker(f.pool,{...f.config,smtpPort:s.port}),two=new Worker(f.pool,{...f.config,smtpPort:s.port});
 await Promise.all([one.runOnce(),two.runOnce(),one.runOnce(),two.runOnce()]);
 assert.equal(s.captured.length,2);
 for(const body of [aa,bb]){const row=await f.row(body.messageId);assert.equal(row.state,'accepted');assert.equal(row.reason,null);assert.equal(row.payload,null);assert.equal(row.attempts,1);assert.equal(row.status_revision,3);assert.equal((await f.messages.execute('email-submit',(body===aa?a:b).proof('email-submit',body))).status.state,'accepted');}
 assert.equal((await f.pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'2');
 const status=await one.status();assert.equal(status.counts.accepted,2);assert.equal(status.attempts,2);
 for(const secret of [aa.recipient,aa.code,aa.messageId,a.account,bb.recipient])assert.ok(!JSON.stringify(status).includes(secret));
});
test('all three templates use the box’s address, fixed sender and bounded structured fields',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),worker=new Worker(f.pool,{...f.config,smtpPort:s.port});
 for(const kind of ['invitation','password_reset','email_change']){
  const body=await v.submit({class:kind,locale:kind==='invitation'?'en':'es'});await worker.runOnce();const raw=readable(s.captured.at(-1)!);
  assert.match(raw,/From: Waitron <relay@example.test>/);assert.ok(raw.includes(body.recipient));
  assert.ok(raw.includes(body.code));
  if(kind!=='password_reset'){
   assert.match(raw,/Content-Type: text\/html/);
   assert.deepEqual(raw.match(/href="[^"]*"/g),[kind==='invitation'?'href="https://manage.example.test"':'href="https://manage.example.test/profile"']);
  }else assert.ok(!raw.includes('Content-Type: text/html'));
  assert.deepEqual(raw.split('Content-Type: text/html')[0]!.match(/https?:\/\/[^\s]+/g),{invitation:['https://manage.example.test'],password_reset:null,email_change:['https://manage.example.test/profile']}[kind]);
 }
});
test('password codes accept only the verified Dashboard and refuse a Dashboard for PIN recovery',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),worker=new Worker(f.pool,{...f.config,smtpPort:s.port});
 const dashboardOrigin='https://manage.example.test';
 await f.pool.query(`INSERT INTO installation_services(installation_id,service,state,configuration)
  VALUES($1,'remote_access','ready',$2)`,[v.installation,{staffHostname:'other.example.test'}]);
 for(const bad of ['',dashboardOrigin+'/profile','https://other.example.test'])
  await assert.rejects(v.submit({dashboardOrigin:bad}),{code:'invalid_message'});
 await assert.rejects(v.submit({purpose:'pin_recovery',dashboardOrigin}),{code:'invalid_message'});
 const body=await v.submit({dashboardOrigin,locale:'en-GB'});
 assert.equal(await worker.runOnce(),true);
 const raw=readable(s.captured[0]!);
 assert.ok(raw.includes(body.code));
 assert.match(raw,/\r?\n\r?\nhttps:\/\/manage\.example\.test\r?\n/);assert.ok(!raw.includes('Enter it in Password'));
 assert.ok(raw.includes('href="'+dashboardOrigin+'"'));
});
test('a login code goes to the assigned outside Dashboard until the box deadline', async t => {
 const f = await setup(t), s = await smtp(t), v = await f.venue();
 const worker = new Worker(f.pool, {...f.config, smtpPort: s.port});
 const dashboardOrigin = 'https://staff.example.test';
 const expiresAt = new Date(Date.now() + 600_000).toISOString();
 const login = {purpose: 'sign_in', code: '014529', locale: 'en-GB', dashboardOrigin, expiresAt};
 await assert.rejects(v.submit(login), {code: 'invalid_message'});
 await f.pool.query(`INSERT INTO installation_services(installation_id,service,state,configuration)
  VALUES($1,'remote_access','ready',$2)`, [v.installation, {staffHostname: 'staff.example.test'}]);
 for (const bad of [undefined, 'https://manage.example.test', 'https://other.example.test']) {
  await assert.rejects(v.submit({...login, dashboardOrigin: bad}), {code: 'invalid_message'});
 }
 const body = await v.submit(login);
 assert.equal((await f.row(body.messageId)).expires_at.toISOString(), expiresAt);
 assert.equal(await worker.runOnce(), true);
 const raw = readable(s.captured[0]!);
 assert.ok(raw.includes('014529'));
 assert.ok(raw.includes('href="' + dashboardOrigin + '"'));
 assert.ok(raw.includes('somebody else used your password'));
});

test('the relay delivers signed PIN recovery mail within the box deadline', async t => {
 const f = await setup(t), s = await smtp(t), v = await f.venue();
 const payload = {purpose: 'pin_recovery', code: '014529', token: undefined, locale: 'en-GB'};
 const expiresAt = new Date(Date.now() + 600_000).toISOString();
 const body = await v.submit({...payload, expiresAt});
 const queued = await f.row(body.messageId);
 assert.equal(queued.state, 'queued');
 assert.equal(queued.expires_at.toISOString(), expiresAt);
 const lateId = randomUUID();
 await assert.rejects(v.submit({...payload, messageId: lateId, expiresAt: new Date(Date.now() - 1000).toISOString()}),
  {code: 'invalid_message'});
 assert.equal(await f.row(lateId), undefined);
 assert.equal(await new Worker(f.pool, {...f.config, smtpPort: s.port}).runOnce(), true);
 assert.equal((await f.row(body.messageId)).state, 'accepted');
 assert.equal(s.captured.length, 1);
 const mail = readable(s.captured[0]!);
 assert.match(mail, /Subject: Reset your Waitron PIN/);
 assert.match(mail, /PIN recovery code: 014529/);
 assert.doesNotMatch(mail, /https?:\/\//);
});
for(const [name,sql] of [
 ['disabled account','UPDATE cloud_accounts SET disabled_at=clock_timestamp()'],
 ['owner removal','DELETE FROM organisation_memberships'],
 ['unverified account','UPDATE cloud_credentials SET email_verified_at=NULL'],
 ['revoked installation','UPDATE installations SET revoked_at=clock_timestamp()'],
 ['expired lease',"UPDATE installations SET lease_expires_at=clock_timestamp()-interval '1 second'"],
] as const)test(`${name} prevents handoff and clears terminal ciphertext`,async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit();await f.pool.query(sql);
 await new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce();const row=await f.row(b.messageId);assert.equal(row.state,'cancelled');assert.equal(row.payload,null);assert.equal(s.captured.length,0);
});
test('revocation committed while handoff waits wins before SMTP',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit(),lock=await f.pool.connect();
 await lock.query('BEGIN');await lock.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[v.installation]);
 const run=new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce();void run.catch(()=>{});
 try{await delay(100);await lock.query('COMMIT');await run;}finally{await lock.query('ROLLBACK');lock.release();}
 assert.equal((await f.row(b.messageId)).state,'cancelled');assert.equal(s.captured.length,0);
});
test('cancel before handoff prevents delivery, cancel after handoff preserves acceptance',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();await v.cancel(b.messageId);
 let reached!:()=>void,finish!:()=>void;const data=new Promise<void>(r=>reached=r);
 const s=await smtp(t,{onData(stream,_session,done){stream.resume();stream.on('end',()=>{finish=()=>done();reached();});}});
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});assert.equal(await worker.runOnce(),false);
 const c=await v.submit(),pending=worker.runOnce();await data;
 assert.equal((await v.cancel(c.messageId)).status.state,'sending');finish();await pending;assert.equal((await f.row(c.messageId)).state,'accepted');
});
test('expired queued work is cleared and never reaches SMTP',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit();await f.pool.query("UPDATE relay_messages SET expires_at=clock_timestamp()-interval '1 second'");
 const open=t.mock.method(RelayKeys.prototype,'open');
 assert.equal(await new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce(),true);
 const row=await f.row(b.messageId);
 assert.equal(row.state,'expired');assert.equal(row.payload,null);assert.equal(row.attempts,0);assert.equal(s.captured.length,0);
 assert.equal(open.mock.callCount(),0,'expired payload must be cleared without opening it');
});
test('suppression is keyed, survives key rotation and refuses missing historical keys',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit();const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});await worker.suppress(b.recipient);
 const stored=JSON.stringify((await f.pool.query('SELECT * FROM relay_suppressions')).rows);assert.ok(!stored.includes(b.recipient));
 const rotated={activeKeyId:'s2',keys:{...f.config.suppressionKeys.keys,s2:randomBytes(32).toString('hex')}};
 await new Worker(f.pool,{...f.config,smtpPort:s.port,suppressionKeys:rotated}).runOnce();assert.equal((await f.row(b.messageId)).reason,'refused');assert.equal(s.captured.length,0);
 const c=await v.submit();await assert.rejects(new Worker(f.pool,{...f.config,smtpPort:s.port,suppressionKeys:{activeKeyId:'s2',keys:{s2:rotated.keys.s2}}}).runOnce(),/relay_unavailable/);
 assert.equal((await f.row(c.messageId)).state,'queued');assert.equal(s.captured.length,0);
});
test('payload rotation keeps old mail readable and key loss clears unreadable mail without sending',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit();const key=randomBytes(32).toString('hex');
 await new Worker(f.pool,{...f.config,smtpPort:s.port,payloadKeys:{activeKeyId:'p2',keys:{...f.config.payloadKeys.keys,p2:key}}}).runOnce();assert.equal((await f.row(b.messageId)).state,'accepted');
 const c=await v.submit();await new Worker(f.pool,{...f.config,smtpPort:s.port,payloadKeys:{activeKeyId:'p2',keys:{p2:key}}}).runOnce();assert.equal((await f.row(c.messageId)).reason,'payload_unavailable');assert.equal((await f.row(c.messageId)).payload,null);assert.equal(s.captured.length,1);
});
for(const [command,responseCode,enhanced,state,reason] of [
 ['onRcptTo',451,'4.1.1 ','queued',null],['onRcptTo',550,'5.1.1 ','failed','recipient_refused'],['onMailFrom',550,'','failed','refused'],
] as const)test(`SMTP ${command} ${responseCode} is a confirmed refusal with fixed diagnostics`,async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();
 const refuse:NonNullable<SMTPServerOptions['onRcptTo']>=(_address,_session,done)=>done(Object.assign(new Error(`${enhanced}private ${b.code} ${b.recipient}`),{responseCode}));
 const s=await smtp(t,{[command]:refuse});
 await new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce();const row=await f.row(b.messageId);assert.equal(row.state,state);assert.equal(row.reason,reason);assert.equal(row.attempts,1);assert.ok(!JSON.stringify(row).includes(b.code));
 if(state==='queued'){assert.ok(row.available_at.getTime()-Date.now()>25000);assert.ok(row.payload);}
 else {
  assert.equal(row.payload,null);
  const {status}=await f.messages.execute('email-status',v.proof('email-status',{version:1,messageId:b.messageId}));
  assert.deepEqual(status,{version:1,messageId:b.messageId,state,statusRevision:3,expiresAt:b.expiresAt,reason});
 }
});
test('post-DATA disconnect becomes uncertain and cannot be resent by another worker',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();let accepted=0;
 const s=await smtp(t,{onData(stream,_session,_done){stream.resume();stream.on('end',()=>{accepted++;for(const client of (s.server as any).connections)client.close();});}});
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});await worker.runOnce();assert.equal(accepted,1);const row=await f.row(b.messageId);assert.equal(row.state,'uncertain');assert.equal(row.payload,null);assert.equal(await worker.runOnce(),false);
});
test('expired sending claims recover as uncertain while unstarted expired claims can retry',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit();
 await f.pool.query("UPDATE relay_messages SET state='sending',claim_id=gen_random_uuid(),lease_until=clock_timestamp()-interval '1 second',attempts=1,status_revision=2");
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});await worker.runOnce();assert.equal((await f.row(b.messageId)).state,'uncertain');assert.equal(s.captured.length,0);
 const c=await v.submit();await f.pool.query("UPDATE relay_messages SET claim_id=gen_random_uuid(),lease_until=clock_timestamp()-interval '1 second' WHERE message_id=$1",[c.messageId]);await worker.runOnce();assert.equal((await f.row(c.messageId)).state,'accepted');assert.equal(s.captured.length,1);
});
test('eight lost claims settle without more SMTP attempts, even across a temporary refusal',async t=>{
 const f=await setupProcessWorker(t),v=await f.venue(),b=await v.submit();
 let attempts=0;
 const s=await smtp(t,{onRcptTo(_a,_s,done){attempts++;done(Object.assign(new Error('temporary'),{responseCode:451}));}});
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});
 async function loseClaim(){
  const child=await processWorker(t,f,s.port);
  const pending=child.command('run',{pauseClaim:true});void pending.catch(()=>{});
  await Promise.race([child.claimed,pending.then(()=>assert.fail('worker completed before claiming'))]);
  await child.kill();await assert.rejects(pending,/worker exited/);
  await f.pool.query("UPDATE relay_messages SET lease_until=clock_timestamp()-interval '1 second' WHERE message_id=$1",[b.messageId]);
 }
 await loseClaim();await worker.runOnce();
 assert.equal((await f.row(b.messageId)).state,'queued');
 await f.pool.query('UPDATE relay_messages SET available_at=clock_timestamp() WHERE message_id=$1',[b.messageId]);
 for(let loss=2;loss<=8;loss++)await loseClaim();
 assert.equal(await worker.runOnce(),true);
 const row=await f.row(b.messageId);
 assert.equal(row.state,'failed');assert.equal(row.reason,'payload_unavailable');assert.equal(row.attempts,1);
 assert.equal(row.payload,null);assert.equal(row.claim_id,null);assert.equal(attempts,1);
 assert.equal((await f.pool.query('SELECT bytes::int FROM relay_queue_bytes')).rows[0].bytes,0);
 assert.equal(await worker.runOnce(),false);
});
test('a running worker with the wrong suppression key does not spend the lost-claim budget',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit(),s=await smtp(t);
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});
 await worker.suppress('other@example.test');
 const bad=new Worker(f.pool,{...f.config,smtpPort:s.port,suppressionKeys:{activeKeyId:'s2',keys:{s2:randomBytes(32).toString('hex')}}});
 for(let attempt=0;attempt<8;attempt++){
  await assert.rejects(bad.runOnce(),/relay_unavailable/);
  await f.pool.query(`UPDATE relay_messages SET available_at=clock_timestamp(),
   lease_until=CASE WHEN claim_id IS NOT NULL THEN clock_timestamp()-interval '1 second' END WHERE message_id=$1`,[b.messageId]);
 }
 assert.equal(await worker.runOnce(),true);
 const row=await f.row(b.messageId);
 assert.equal(row.state,'accepted');assert.equal(row.expired_claims,0);assert.equal(row.attempts,1);assert.equal(s.captured.length,1);
});
test('a failed claim release preserves the original handoff error',async t=>{
 const f=await setup(t),v=await f.venue();await v.submit();
 await new Worker(f.pool,f.config).suppress('other@example.test');
 await f.pool.query(`CREATE FUNCTION refuse_claim_release() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'claim release failed'; END $$;
  CREATE TRIGGER refuse_claim_release BEFORE UPDATE ON relay_messages FOR EACH ROW
  WHEN (OLD.claim_id IS NOT NULL AND NEW.claim_id IS NULL) EXECUTE FUNCTION refuse_claim_release()`);
 const worker=new Worker(f.pool,{...f.config,suppressionKeys:{activeKeyId:'s2',keys:{s2:randomBytes(32).toString('hex')}}});
 await assert.rejects(worker.runOnce(),(error:unknown)=>{
  assert.ok(error instanceof AggregateError);
  assert.ok(error.cause instanceof Error);
  assert.equal(error.cause.message,'relay_unavailable');
  assert.equal(error.errors[1].message,'claim release failed');
  return true;
 });
});
test('cancel during a temporary SMTP refusal settles without retry',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();
 let reached!:()=>void,refuse!:()=>void;const receiving=new Promise<void>(r=>reached=r);
 const s=await smtp(t,{onData(stream,_session,done){stream.resume();stream.on('end',()=>{
  refuse=()=>done(Object.assign(new Error('temporary'),{responseCode:451}));reached();
 });}});
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port}),run=worker.runOnce();
 try{await receiving;assert.equal((await v.cancel(b.messageId)).status.state,'sending');}
 finally{refuse?.();await run;}
 const row=await f.row(b.messageId);
 assert.equal(row.state,'cancelled');assert.equal(row.reason,'cancelled');assert.equal(row.attempts,1);
 assert.equal(row.payload,null);assert.equal((await f.pool.query('SELECT bytes::int FROM relay_queue_bytes')).rows[0].bytes,0);
 assert.equal(await worker.runOnce(),false);
});
test('database rejects inconsistent state/reason pairs',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();
 await assert.rejects(f.pool.query("UPDATE relay_messages SET reason='uncertain' WHERE message_id=$1",[b.messageId]),(e:any)=>e.code==='23514');
});

test('eight confirmed temporary failures exhaust attempts with bounded backoff',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit({class:'invitation',expiresAt:new Date(Date.now()+7200000).toISOString()});
 const s=await smtp(t,{onRcptTo(_a,_s,done){done(Object.assign(new Error('temporary'),{responseCode:451}));}}),worker=new Worker(f.pool,{...f.config,smtpPort:s.port});
 for(let attempt=1;attempt<=8;attempt++){
  await f.pool.query("UPDATE relay_messages SET available_at=clock_timestamp() WHERE message_id=$1",[b.messageId]);await worker.runOnce();const row=await f.row(b.messageId);assert.equal(row.attempts,attempt);
  if(attempt<8){const wait=(row.available_at.getTime()-Date.now())/1000;assert.ok(wait>Math.min(900,30*2**(attempt-1))-2);assert.ok(wait<=900);assert.equal(row.state,'queued');}
  else {assert.equal(row.state,'failed');assert.equal(row.payload,null);}
 }
 assert.equal(await worker.runOnce(),false);
});
test('a retry whose delay passes expiry ends without another send',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit({expiresAt:new Date(Date.now()+20000).toISOString()});
 const s=await smtp(t,{onRcptTo(_a,_s,done){done(Object.assign(new Error('temporary'),{responseCode:451}));}});
 await new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce();assert.equal((await f.row(b.messageId)).state,'expired');assert.equal((await f.row(b.messageId)).payload,null);
});
test('refused TCP connection can retry while a worker timeout is uncertain and closes the socket',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();const closed=createServer();await new Promise<void>(r=>closed.listen(0,'127.0.0.1',r));const a=closed.address();assert.ok(a&&typeof a!=='string');await new Promise<void>(r=>closed.close(()=>r()));
 await new Worker(f.pool,{...f.config,smtpPort:a.port}).runOnce();assert.equal((await f.row(b.messageId)).state,'queued');
 await f.pool.query("UPDATE relay_messages SET available_at=clock_timestamp()");
 let connections=0;const sockets=new Set<any>();const stalled=createServer(socket=>{connections++;sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.resume();});
 await new Promise<void>(r=>stalled.listen(0,'127.0.0.1',r));t.after(async()=>{for(const s of sockets)s.destroy();await new Promise<void>(r=>stalled.close(()=>r()));});
 const address=stalled.address();assert.ok(address&&typeof address!=='string');
 await new Worker(f.pool,{...f.config,smtpPort:address.port,sendTimeoutMs:80}).runOnce();await delay(50);
 assert.equal((await f.row(b.messageId)).state,'uncertain');assert.equal(connections,1);assert.equal(sockets.size,0);
});
test('global claim capacity limits parallel workers to four SMTP handoffs',async t=>{
 const f=await setup(t),v=await f.venue();for(let i=0;i<6;i++)await v.submit();
 let reached!:()=>void,exhausted!:()=>void,idle=0;const four=new Promise<void>(r=>reached=r),competitors=new Promise<void>(r=>exhausted=r),finishes:(()=>void)[]=[];
 const s=await smtp(t,{onData(stream,_session,done){stream.resume();stream.on('end',()=>{finishes.push(()=>done());if(finishes.length===4)reached();});}});
 const pending=Promise.all(Array.from({length:8},()=>new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce().then((worked:boolean)=>{if(!worked&&++idle===4)exhausted();return worked;})));void pending.catch(()=>{});
 // Keep the four SMTP calls open until every competing claim has decided; a later claim may use a slot freed by a completed delivery.
 await four;const counts=await new Worker(f.pool).status();assert.equal(counts.counts.sending,4);assert.equal(counts.counts.queued,2);await competitors;for(const finish of finishes)finish();await pending;
 assert.equal(finishes.length,4);
});
test('process death after DATA cannot cause resend on restart',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();let received!:()=>void;const data=new Promise<void>(r=>received=r);let deliveries=0;
 const s=await smtp(t,{onData(stream,_session,_done){stream.resume();stream.on('end',()=>{deliveries++;received();});}});
 const child=spawn(process.execPath,['test/fixtures/relay-worker-process.ts'],{cwd:new URL('../',import.meta.url),env:{...process.env,RELAY_TEST_SCHEMA:f.schema},stdio:['pipe','pipe','pipe']});
 let error='';child.stderr.on('data',b=>error+=b);const exit=new Promise<number|null>((r,j)=>{child.once('error',j);child.once('exit',r);});
 t.after(()=>{if(child.exitCode===null)child.kill('SIGKILL');});child.stdin.end(JSON.stringify({...f.config,smtpPort:s.port}));
 await Promise.race([data,exit.then(code=>{throw new Error(`worker exited ${code}: ${error}`);})]);
 assert.equal((await f.row(b.messageId)).state,'sending');child.kill('SIGKILL');await exit;
 await f.pool.query("UPDATE relay_messages SET lease_until=clock_timestamp()-interval '1 second'");
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});await worker.runOnce();assert.equal((await f.row(b.messageId)).state,'uncertain');assert.equal((await f.row(b.messageId)).payload,null);assert.equal(await worker.runOnce(),false);assert.equal(deliveries,1);
});

test('expired content is cleared even when an old suppression key is missing',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit();await new Worker(f.pool,f.config).suppress(b.recipient);
 await f.pool.query("UPDATE relay_messages SET expires_at=clock_timestamp()-interval '1 second'");
 await new Worker(f.pool,{...f.config,smtpPort:s.port,suppressionKeys:{activeKeyId:'s2',keys:{s2:randomBytes(32).toString('hex')}}}).runOnce();
 assert.equal((await f.row(b.messageId)).state,'expired');assert.equal((await f.row(b.messageId)).payload,null);assert.equal(s.captured.length,0);
});

async function waitForSuppression(f:Awaited<ReturnType<typeof fixture>>){
 for(let i=0;i<100;i++){
  if((await f.pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%relay-suppression%'",[f.schema])).rowCount)return;
  await delay(10);
 }
 assert.fail('worker did not reach suppression lock');
}
test('orderly shutdown releases the unstarted claim for the next worker',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit(),lock=await f.pool.connect();
 const stop=new AbortController();
 await lock.query('BEGIN');await lock.query("SELECT pg_advisory_xact_lock(hashtextextended(current_schema()||':relay-suppression',0))");
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});
 const run=worker.runOnce({stop:stop.signal,drain:AbortSignal.timeout(5000)});void run.catch(()=>{});
 try{await waitForSuppression(f);stop.abort();await lock.query('COMMIT');await run;}
 finally{await lock.query('ROLLBACK');lock.release();}
 const row=await f.row(b.messageId);
 assert.equal(row.state,'queued');assert.equal(row.claim_id,null);assert.equal(row.lease_until,null);assert.equal(row.attempts,0);
 assert.equal(s.captured.length,0);
 assert.equal(await worker.runOnce(),true);assert.equal((await f.row(b.messageId)).state,'accepted');
});
for(const stolen of [true,false])test(`handoff refuses a ${stolen?'stolen':'expired'} claim after a lock wait`,async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue(),b=await v.submit(),lock=await f.pool.connect();
 await lock.query('BEGIN');await lock.query("SELECT pg_advisory_xact_lock(hashtextextended(current_schema()||':relay-suppression',0))");
 const run=new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce();void run.catch(()=>{});
 try{
  await waitForSuppression(f);
  await f.pool.query(stolen?"UPDATE relay_messages SET claim_id=gen_random_uuid() WHERE message_id=$1":"UPDATE relay_messages SET lease_until=clock_timestamp()-interval '1 second' WHERE message_id=$1",[b.messageId]);
  await lock.query('COMMIT');await run;
 }finally{await lock.query('ROLLBACK');lock.release();}
 assert.equal((await f.row(b.messageId)).state,'queued');assert.equal((await f.row(b.messageId)).attempts,0);assert.equal(s.captured.length,0);
});
for(const kind of ['relay-worker-capacity','relay-suppression'])test(`${kind} lock in another Cloud schema does not block this worker`,async t=>{
 const f=await setup(t),other=await fixture();t.after(()=>other.close());const s=await smtp(t),v=await other.venue(),b=await v.submit(),lock=await f.pool.connect();
 await lock.query('BEGIN');await lock.query("SELECT pg_advisory_xact_lock(hashtextextended(current_schema()||':'||$1,0))",[kind]);
 const run=new Worker(other.pool,{...other.config,smtpPort:s.port}).runOnce();void run.catch(()=>{});
 let independent=false;
 try{independent=await Promise.race([run.then(()=>true),delay(1000).then(()=>false)]);await lock.query('COMMIT');await run;}
 finally{await lock.query('ROLLBACK');lock.release();}
 assert.equal(independent,true,'an unrelated Cloud schema blocked handoff');assert.equal((await other.row(b.messageId)).state,'accepted');
});
test('a late SMTP reply cannot overwrite a reaped claim',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();let reached!:()=>void,finish!:()=>void;const data=new Promise<void>(r=>reached=r);
 const s=await smtp(t,{onData(stream,_session,done){stream.resume();stream.on('end',()=>{finish=()=>done();reached();});}});
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port}),run=worker.runOnce();await data;
 await f.pool.query("UPDATE relay_messages SET lease_until=clock_timestamp()-interval '1 second'");await new Worker(f.pool,f.config).runOnce();
 const recovered=await f.row(b.messageId);finish();await run;assert.equal(recovered.state,'uncertain');assert.equal((await f.row(b.messageId)).status_revision,recovered.status_revision);
});
test('a successful reply after its lease expires is uncertain even before reaping',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();let reached!:()=>void,finish!:()=>void;const data=new Promise<void>(r=>reached=r);
 const s=await smtp(t,{onData(stream,_session,done){stream.resume();stream.on('end',()=>{finish=()=>done();reached();});}});
 const run=new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce();await data;
 await f.pool.query("UPDATE relay_messages SET lease_until=clock_timestamp()-interval '1 second'");finish();await run;
 assert.equal((await f.row(b.messageId)).state,'uncertain');assert.equal((await f.row(b.messageId)).payload,null);
});
test('migration 111 preserves queued ciphertext and defaults to no lost claims or cancellation',async t=>{
 const release=await migrationRelease(110);t.after(()=>release.close());
 const f=await fixture(release);t.after(()=>f.close());
 const v=await f.venue(),body=await v.submit(),before=await f.row(body.messageId);
 await migrate(f.pool);
 const {expired_claims,cancel_requested,...after}=await f.row(body.messageId);
 assert.equal(expired_claims,0);assert.equal(cancel_requested,false);assert.deepEqual(after,before);
});
test('migration 033 preserves existing queue ciphertext without rewriting the table',async t=>{
 const f=await setup(t),v=await f.venue(),b=await v.submit();
 await f.pool.query('ALTER TABLE relay_messages DROP COLUMN claim_id CASCADE, DROP COLUMN lease_until CASCADE, DROP COLUMN attempts, DROP COLUMN available_at CASCADE, DROP CONSTRAINT relay_state_reason');
 await f.pool.query('DROP TABLE relay_suppressions');await f.pool.query("DELETE FROM schema_migrations WHERE name='033_relay_worker.sql'");
 const before=await f.row(b.messageId),node=(await f.pool.query("SELECT relfilenode FROM pg_class WHERE oid='relay_messages'::regclass")).rows[0].relfilenode;
 await migrate(f.pool);const after=await f.row(b.messageId);
 assert.deepEqual(after.payload,before.payload);assert.equal(after.state,'queued');assert.equal(after.binding,before.binding);
 assert.equal((await f.pool.query("SELECT relfilenode FROM pg_class WHERE oid='relay_messages'::regclass")).rows[0].relfilenode,node,'adding scheduling metadata rewrote the message table');
});

test('the worker sends version 2 account, box and certificate notices through loopback',async t=>{
 const f=await setup(t),s=await smtp(t),v=await f.venue();
 const worker=new Worker(f.pool,{...f.config,smtpPort:s.port});
 const cases=[
  ['email_changed',{editorName:'Ana',at:new Date().toISOString()},/Your sign-in email was changed/,/Ana changed the email address/],
  ['box_alert',{code:'storage.space_low'},/nearly out of disk space/,/Box status/],
  ['certificate_reminder',{stage:'due',date:'2026-12-01',daysLeft:9},/AEAT certificate expires/,/1 Dec 2026/],
 ] as const;
 for(const [kind,facts,subject,text] of cases){
  const body=await v.submit({version:2,class:kind,recipient:'old@example.test',locale:'en-GB',facts});
  assert.equal(await worker.runOnce(),true);
  assert.equal((await f.row(body.messageId)).state,'accepted');
  const raw=readable(s.captured.at(-1)!);
  assert.match(raw,/^To: old@example\.test\r?$/m);
  assert.match(raw,subject);
  assert.match(raw,text);
  assert.match(raw,/Content-Type: text\/plain/i);
  assert.match(raw,/Content-Type: text\/html/i);
  assert.doesNotMatch(raw,/https?:\/\//);
 }
 assert.equal(s.captured.length,3);
});

test('migrations 081 and 082 preserve a link queued on schema 080 but the worker refuses delivery',async t=>{
 const release=await migrationRelease(80);t.after(()=>release.close());
 const f=await fixture(release);t.after(()=>f.close());
 const s=await smtp(t),v=await f.venue(),body=await v.submit();
 const before=await f.row(body.messageId);
 const ledger=async()=>(await f.pool.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
 const old=await ledger();assert.equal(old.length,80);

 await migrate(f.pool);
 const upgraded=await ledger();
 assert.deepEqual(upgraded.slice(0,80),old);
 assert.deepEqual(upgraded.slice(80).map(row=>row.name),['081_relay_staff_notices.sql','082_relay_box_notices.sql','083_sent_report_bodies.sql','084_venue_snapshot_recovery.sql','085_address_lookup.sql','086_operator_venues.sql','087_venue_mail_sender.sql','088_venue_mail_domain.sql','089_venue_mail_signing.sql','090_venue_mail_sender_selection.sql','091_venue_mail_ses_delivery.sql','092_venue_mail_signing_failure.sql','093_staff_bug_status.sql','094_delayed_email_recovery.sql','095_country_feature_requests.sql','096_paid_venue_mail.sql','097_cloud_country_release.sql','098_retire_hosted_guest_menus.sql','099_venue_mail_rotation_recovery.sql','100_paid_mail_typed_retry.sql','101_paid_mail_retention.sql','102_paid_mail_pause.sql','103_paid_mail_pause_notices.sql','104_sent_feature_requests.sql','105_billing_trial_reminders.sql','106_feature_request_votes_and_hiding.sql','107_emergency_handover.sql','108_automatic_report_receipts.sql','109_country_feature_request_comments.sql','110_demo_pairing.sql','111_relay_claim_settlement.sql','112_preparation_venues.sql','113_preparation_go_live.sql','114_relay_recipient_refusal.sql','115_translation_scale.sql','116_staff_history_coverage.sql','117_refused_venue_views.sql','118_passkey_aaguid.sql','119_operator_search_history.sql','120_private_bug_status.sql','121_menu_blocks.sql','122_contact_messages.sql','123_pairing_replacement.sql','124_pairing_other_business.sql','125_backup_stopped_notice.sql','126_backup_downloads.sql','127_collection_ready_mail.sql','128_practice_backup_keep.sql','129_email_codes.sql','130_backup_cleanup.sql','131_operator_alert_time.sql','134_backup_deletion.sql','135_connection_sends_email.sql','137_cloud_listening.sql','138_venue_mail_choice_gone.sql','139_shared_backup_places.sql','140_replacement_chart.sql','141_live_recovery.sql','142_venue_names.sql','143_weekly_backups.sql','144_release_removed_address.sql','145_source_go_live.sql','146_monthly_backups.sql','147_pending_monthly_copy.sql','148_booking_mail.sql','149_billing_choices.sql','150_first_bills.sql','151_sign_in_device.sql','152_venue_invoice_letters.sql','153_business_added_at.sql','154_go_live_groups.sql','155_one_business.sql']);
 const after=await f.row(body.messageId);
 assert.deepEqual(after.payload,before.payload);
 assert.equal(after.binding,before.binding);
 const messages=new registration.RelayMessages(f.pool,f.issuer,'http://localhost',f.relay);
 const replay=await messages.execute('email-submit',v.proof('email-submit',body));
 assert.equal(replay.created,false);assert.equal(replay.status.state,'queued');
 assert.deepEqual((await f.pool.query('SELECT paid FROM relay_reservations')).rows,[{paid:false}]);
 assert.equal(await new Worker(f.pool,{...f.config,smtpPort:s.port}).runOnce(),true);
 assert.equal(s.captured.length,0);
 const stopped=await f.row(body.messageId);
 assert.equal(stopped.state,'failed');
 assert.equal(stopped.reason,'refused');
});

test('the paid relay migration reserves invoice and report kinds while signed submit refuses incomplete facts',async t=>{
 const f=await fixture();t.after(()=>f.close());
 const v=await f.venue(),queued=await v.submit();
 const {token,...details}=queued;
 for(const kind of ['invoice','daily_report']){
  const message={...details,messageId:randomUUID(),version:2,class:kind,facts:{}};
  await assert.rejects(f.messages.execute('email-submit',v.proof('email-submit',message)),{code:'invalid_message'});
  assert.equal((await f.pool.query('UPDATE relay_messages SET class=$2 WHERE message_id=$1 RETURNING class',
   [queued.messageId,kind])).rows[0].class,kind);
 }
});
