import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {createLeaseIssuer} from '@waitron-cloud/registration';
import {connectedVenue,database} from '../../translation/test/fixtures.ts';
import {createAccountApp} from '../src/app.ts';

const origin='https://cloud.example.test';
const source='packages/storage/src/archive.ts#write';
const report=(version='1.0.0',code='storage.disk_full',count=1)=>({code,source,version,time:1700000000000,count,logs:[{level:'error',code,source}]});
async function fixture(notify=false){
 const db=await database();try{
  const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const box=await connectedVenue(db,issuer,origin);
  const options={pool:db.pool,outbox:db.outbox,leaseIssuer:issuer,planMode:'test-free-paid' as const,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]}};
  const app=createAccountApp(notify?{...options,operatorAccountId:box.accountId}:options);
  const request=(action:string,proof:unknown,headers:Record<string,string>={},method='POST')=>app.request(origin+'/api/installations/'+action,{method,headers:{'content-type':'application/json',...headers},...(method==='GET'?{}:{body:JSON.stringify(proof)})},{incoming:{socket:{remoteAddress:'203.0.113.61'}}} as HttpBindings);
  const send=(body:unknown,who=box,operationId=randomUUID())=>request('error-report',who.proof('error-report',body,operationId,who.lease));
  const held=async(version:string,who=box)=>{const r=await request('release-held',who.proof('release-held',{version},randomUUID(),who.lease));assert.equal(r.status,200,await r.clone().text());return r.json();};
  return {db,issuer,box,options,app,request,send,held};
 }catch(error){await db.close();throw error;}
}

test('a free registered box submits through the real signed route without usage or contact writes',async()=>{
 const f=await fixture();try{
  const before=(await f.db.pool.query('SELECT last_contact_at FROM installations WHERE id=$1',[f.box.installationId])).rows[0];
  const operations=(await f.db.pool.query('SELECT count(*) FROM installation_operations')).rows[0].count;
  const body=report(),r=await f.send(body);assert.equal(r.status,200,await r.clone().text());assert.deepEqual(await r.json(),{accepted:true});
  assert.deepEqual((await f.db.pool.query('SELECT code,source,occurrences::text AS count,logs FROM installation_error_reports')).rows,[{code:body.code,source,count:'1',logs:body.logs}]);
  assert.deepEqual(await f.held('1.0.0'),{version:'1.0.0',held:false});
  assert.deepEqual((await f.db.pool.query('SELECT last_contact_at FROM installations WHERE id=$1',[f.box.installationId])).rows[0],before);
  assert.equal((await f.db.pool.query('SELECT count(*) FROM installation_operations')).rows[0].count,operations);
  assert.equal(r.headers.get('cache-control'),'no-store');
 }finally{await f.db.close();}
});

test('the first signed test report keeps its exact body and committed owner through handover and retry',async()=>{
 const f=await fixture(),holder=await f.db.secondPool.connect();try{
  const successor=await connectedVenue(f.db,f.issuer,origin);
  const operationId=randomUUID(),body={...report(),time:Date.now()};
  const {logs,...fields}=body;
  const raw=JSON.stringify({logs,...fields});
  const send=async()=>{
   const reply=await f.request('error-report',f.box.proof('error-report',body,operationId,f.box.lease,raw));
   assert.equal(reply.status,200,await reply.clone().text());
  };
  await holder.query('BEGIN');
  await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[f.box.organisationId]);
  await holder.query('DELETE FROM organisation_memberships WHERE organisation_id=$1',[f.box.organisationId]);
  await holder.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,owner_since) VALUES($1,$2,true,$3)',
   [successor.accountId,f.box.organisationId,new Date(body.time+1)]);
  const firstSend=send();
  try{
   const deadline=new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('automatic receipt waited for handover')),2500).unref());
   await Promise.race([firstSend,deadline]);
  }finally{await holder.query('COMMIT');await firstSend;}
  await send();
  const earlier=randomUUID();
  assert.equal((await f.send(body,f.box,earlier)).status,200);
  const {rows}=await f.db.pool.query(`SELECT automatic_receipt_owner_id AS owner,automatic_report_body AS body
   FROM installation_error_reports WHERE operation_id IN ($1,$2) ORDER BY operation_id=$2`,[operationId,earlier]);
  assert.deepEqual(rows,[{owner:f.box.accountId,body:raw},{owner:null,body:null}]);
 }finally{await holder.query('ROLLBACK');holder.release();await f.db.close();}
});

test('a production automatic report is accepted without retaining its exact body',async()=>{
 const f=await fixture(true);try{
  assert.equal((await f.send(report())).status,200);
  const {box}=f,now=Date.now(),operationId=randomUUID();
  await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[box.venueId]);
  const lease=f.issuer.issue({origin,leaseId:randomUUID(),installationId:box.installationId,venueId:box.venueId,environment:'production',
   publicKey:box.installationKey,issuedAt:now,expiresAt:now+3600000});
  const reply=await f.request('error-report',box.proof('error-report',{...report(),time:now},operationId,lease));
  assert.equal(reply.status,200,await reply.clone().text());
  const {rows}=await f.db.pool.query('SELECT environment,automatic_receipt_owner_id,automatic_report_body FROM installation_error_reports WHERE operation_id=$1',[operationId]);
  assert.deepEqual(rows,[{environment:'production',automatic_receipt_owner_id:null,automatic_report_body:null}]);
  const notices=await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='operator_notice' ORDER BY available_at");
  assert.equal(notices.rowCount,2);
  assert.deepEqual(Reflect.get(f.db.outbox.open(notices.rows[1]),'codes'),[{country:'ES',environment:'production',code:'storage.disk_full'}]);
 }finally{await f.db.close();}
});

test('new errors need five occurrences and two boxes; a lone invented predecessor cannot hide the hold',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin);
  for(const who of [f.box,b])assert.equal((await f.send(report('1.9.0','network.unavailable',2),who)).status,200);
  assert.equal((await f.send(report('1.10.0','storage.disk_full',4))).status,200);
  assert.deepEqual(await f.held('1.10.0'),{version:'1.10.0',held:false});
  assert.equal((await f.send(report('1.10.0','storage.disk_full',1),b)).status,200);
  assert.deepEqual(await f.held('1.10.0'),{version:'1.10.0',held:true});
  assert.equal((await f.send(report('1.9.999','storage.disk_full',100))).status,200);
  assert.deepEqual(await f.held('1.10.0'),{version:'1.10.0',held:true});
  assert.deepEqual(await f.held('9.0.0'),{version:'9.0.0',held:false});
  assert.deepEqual(await f.held('1.9.0'),{version:'1.9.0',held:false});
 }finally{await f.db.close();}
});

test('duplicate concurrent deliveries count once and changed bodies conflict',async()=>{
 const f=await fixture();try{
  const id=randomUUID(),body=report(),responses=await Promise.all([f.send(body,f.box,id),f.send(body,f.box,id)]);
  for(const r of responses)assert.equal(r.status,200,await r.clone().text());
  assert.equal((await f.db.pool.query('SELECT sum(occurrences)::text AS n FROM installation_error_reports')).rows[0].n,'1');
  const r=await f.send({...body,count:2},f.box,id);assert.equal(r.status,409);assert.deepEqual(await r.json(),{error:'conflict'});
  assert.equal((await f.send({...body,source:'packages/storage/src/other.ts#write',time:body.time+1000,count:3})).status,200);
  assert.deepEqual((await f.db.pool.query("SELECT code,concat_ws('.',version_major,version_minor,version_patch) AS version,sum(occurrences)::text AS count,min(reported_at) AS first,max(reported_at) AS last FROM installation_error_reports GROUP BY code,version_major,version_minor,version_patch")).rows,[{code:body.code,version:'1.0.0',count:'4',first:new Date(body.time),last:new Date(body.time+1000)}]);
 }finally{await f.db.close();}
});

test('only bounded code references cross the report body boundary',async()=>{
 const f=await fixture();try{
  const base=report(),bad=[{...base,venueName:'private'}, {...base,code:'typed words'}, {...base,source:'/private/file.ts'}, {...base,source:'../file.ts'},
   {...base,version:'1.0.0-beta'}, {...base,version:'01.0.0'}, {...base,version:'2147483648.0.0'}, {...base,time:-1}, {...base,time:Date.now()+120000},
   {...base,count:0}, {...base,count:1.5}, {...base,count:1000001}, {...base,logs:['private text']}, {...base,logs:[{...base.logs[0],text:'private'}]},
   {...base,logs:[{...base.logs[0],details:{email:'private'}}]}, {...base,logs:[{...base.logs[0],level:'fatal'}]}, {...base,logs:Array(9).fill(base.logs[0])},
   {...base,code:'a'.repeat(129)}, {...base,source:'a'.repeat(161)}, {...base,source:'https://example.test/file'}, {...base,source:'file\\name'}, {...base,source:'file/./name'}];
  for(const body of bad){await f.db.pool.query('DELETE FROM account_rate_limits');const r=await f.send(body);assert.equal(r.status,400,JSON.stringify(body)+':'+await r.clone().text());}
  for(const raw of ['{"version":"1.0.0","version":"1.0.1"}',' {"version":"1.0.0"}']){
   await f.db.pool.query('DELETE FROM account_rate_limits');assert.equal((await f.request('release-held',f.box.proof('release-held',{},randomUUID(),f.box.lease,raw))).status,400);
  }
  assert.equal((await f.db.pool.query('SELECT count(*) FROM installation_error_reports')).rows[0].count,'0');
 }finally{await f.db.close();}
});

test('proof, lease, revocation and browser boundaries protect both report actions',async()=>{
 const f=await fixture();try{
  const other=await connectedVenue(f.db,f.issuer,origin),body=report();
  assert.equal((await f.request('error-report',{...f.box.proof('error-report',body,randomUUID(),f.box.lease),signature:'a'.repeat(86)})).status,401);
  const valid=f.box.proof('error-report',body,randomUUID(),f.box.lease);
  assert.equal((await f.request('error-report',{...valid,signature:sign(null,Buffer.from(valid.payload,'base64url'),generateKeyPairSync('ed25519').privateKey).toString('base64url')})).status,401);
  const forgedLease={...f.box.lease,signature:sign(null,Buffer.from(f.box.lease.payload,'base64url'),generateKeyPairSync('ed25519').privateKey).toString('base64url')};
  assert.equal((await f.request('error-report',f.box.proof('error-report',body,randomUUID(),forgedLease))).status,401);
  assert.equal((await f.request('error-report',f.box.proof('report',body,randomUUID(),f.box.lease))).status,401);
  assert.equal((await f.request('error-report',f.box.proof('error-report',body,randomUUID(),other.lease))).status,401);
  assert.equal((await f.request('error-report',f.box.proof('error-report',body,randomUUID()))).status,401);
  assert.equal((await f.request('error-report',f.box.proof('error-report',body,randomUUID(),f.box.lease,undefined,Date.now()-60001))).status,401);
  assert.equal((await f.request('error-report',f.box.proof('error-report',body,randomUUID(),f.box.lease,undefined,Date.now(),{origin:'https://elsewhere.example.test'}))).status,401);
  assert.equal((await f.request('error-report',{}, {origin})).status,403);
  assert.equal((await f.request('release-held',{}, {},'GET')).status,405);
  await f.db.pool.query('DELETE FROM account_rate_limits');
  await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.box.installationId]);
  assert.equal((await f.send(body)).status,403);
  assert.equal((await f.request('release-held',f.box.proof('release-held',{version:'1.0.0'},randomUUID(),f.box.lease))).status,403);
  assert.equal((await f.db.pool.query('SELECT count(*) FROM installation_error_reports')).rows[0].count,'0');
 }finally{await f.db.close();}
});

test('a moved source stays the same error and the doubled count boundary is inclusive',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin);
  for(const who of [f.box,b])assert.equal((await f.send(report('2.0.0','storage.disk_full',3),who)).status,200);
  assert.equal((await f.send({...report('2.1.0','storage.disk_full',5),source:'packages/storage/src/new.ts#write'})).status,200);
  assert.equal((await f.send({...report('2.1.0','storage.disk_full',6),source:'packages/storage/src/new.ts#write'},b)).status,200);
  assert.deepEqual(await f.held('2.1.0'),{version:'2.1.0',held:false});
  assert.equal((await f.send(report('2.1.0','storage.disk_full',1))).status,200);
  assert.deepEqual(await f.held('2.1.0'),{version:'2.1.0',held:true});
 }finally{await f.db.close();}
});

test('new error count floor still applies when two boxes reported it',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin);
  for(const who of [f.box,b])assert.equal((await f.send(report('3.0.0','network.unavailable',1),who)).status,200);
  assert.equal((await f.send(report('3.1.0','storage.disk_full',3))).status,200);
  assert.equal((await f.send(report('3.1.0','storage.disk_full',1),b)).status,200);
  assert.deepEqual(await f.held('3.1.0'),{version:'3.1.0',held:false});
  assert.equal((await f.send(report('3.1.0','storage.disk_full',1))).status,200);
  assert.deepEqual(await f.held('3.1.0'),{version:'3.1.0',held:true});
 }finally{await f.db.close();}
});

test('a test version never supplies a production predecessor; late predecessors recompute the read',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin);
  for(const who of [f.box,b])assert.equal((await f.send(report('4.1.0','storage.disk_full',3),who)).status,200);
  assert.deepEqual(await f.held('4.1.0'),{version:'4.1.0',held:false});
  for(const who of [f.box,b])assert.equal((await f.send(report('4.0.0','network.unavailable',1),who)).status,200);
  assert.deepEqual(await f.held('4.1.0'),{version:'4.1.0',held:true});
  const p=await connectedVenue(f.db,f.issuer,origin);
  await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[p.venueId]);
  const pub=(await f.db.pool.query('SELECT public_key FROM installations WHERE id=$1',[p.installationId])).rows[0].public_key,now=Date.now();
  const lease=f.issuer.issue({origin,leaseId:randomUUID(),installationId:p.installationId,venueId:p.venueId,environment:'production',publicKey:pub,issuedAt:now,expiresAt:now+3600000});
  const r=await f.request('release-held',p.proof('release-held',{version:'4.1.0'},randomUUID(),lease));assert.equal(r.status,200);assert.deepEqual(await r.json(),{version:'4.1.0',held:false});
 }finally{await f.db.close();}
});

test('doubling normalizes by all reporting boxes and needs two boxes seeing the error',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin),c=await connectedVenue(f.db,f.issuer,origin),d=await connectedVenue(f.db,f.issuer,origin);
  for(const who of [f.box,b])assert.equal((await f.send(report('5.0.0','storage.disk_full',3),who)).status,200);
  for(const who of [f.box,b])assert.equal((await f.send(report('5.1.0','storage.disk_full',6),who)).status,200);
  for(const who of [c,d])assert.equal((await f.send(report('5.1.0','network.unavailable',1),who)).status,200);
  assert.deepEqual(await f.held('5.1.0'),{version:'5.1.0',held:false});
  assert.equal((await f.send(report('5.1.0','storage.disk_full',12))).status,200);
  assert.deepEqual(await f.held('5.1.0'),{version:'5.1.0',held:true});
  assert.equal((await f.send(report('5.2.0','storage.disk_full',100))).status,200);
  assert.deepEqual(await f.held('5.2.0'),{version:'5.2.0',held:false});
  assert.equal((await f.send(report('5.2.0','storage.disk_full',1),b)).status,200);
  assert.deepEqual(await f.held('5.2.0'),{version:'5.2.0',held:true});
 }finally{await f.db.close();}
});

test('an error flood uses its own key allowance and still permits credential renewal',async()=>{
 const f=await fixture();try{
  for(let i=0;i<10;i++)assert.equal((await f.send(report())).status,200);
  const refused=await f.send(report());assert.equal(refused.status,429);assert(Number(refused.headers.get('retry-after'))>0);
  assert.deepEqual(await f.held('1.0.0'),{version:'1.0.0',held:false});
  const renewed=await f.request('renew',f.box.proof('renew',{}));assert.equal(renewed.status,200,await renewed.clone().text());
  for(let i=0;i<29;i++)assert.deepEqual(await f.held('1.0.0'),{version:'1.0.0',held:false});
  assert.equal((await f.request('release-held',f.box.proof('release-held',{version:'1.0.0'},randomUUID(),f.box.lease))).status,429);
 }finally{await f.db.close();}
});

for(const mode of ['revocation','key rotation','lease expiry','proof expiry','proof expiry after insert wait','proof expiry after held wait'] as const)test('report rechecks '+mode+' under real PostgreSQL contention',async()=>{
 const f=await fixture(),lock=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  const now=Date.now(),issuedAt=mode.startsWith('proof expiry')?now-58000:now,expiresAt=now+1000;
  const lease=mode==='lease expiry'?f.issuer.issue({origin,leaseId:randomUUID(),installationId:f.box.installationId,venueId:f.box.venueId,environment:'test',publicKey:f.box.installationKey,issuedAt:now-1000,expiresAt}):f.box.lease;
  await lock.query('BEGIN');
  if(mode.endsWith('held wait'))await lock.query('LOCK TABLE installation_error_reports IN ACCESS EXCLUSIVE MODE');
  else if(mode.endsWith('insert wait'))await lock.query('LOCK TABLE installation_error_reports IN SHARE MODE');
  else await lock.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[f.box.installationId]);
  const action=mode.endsWith('held wait')?'release-held':'error-report';
  pending=Promise.resolve(f.request(action,f.box.proof(action,action==='release-held'?{version:'1.0.0'}:report(),randomUUID(),lease,undefined,issuedAt)));
  const pattern=mode.endsWith('held wait')?'WITH predecessor%':mode.endsWith('insert wait')?'INSERT INTO installation_error_reports%':'SELECT public_key,venue_id,revoked_at%';
  let waiting=false;const deadline=Date.now()+5000;
  while(Date.now()<deadline){
   if((await f.db.pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE $2",[f.db.schema,pattern])).rowCount){waiting=true;break;}
   await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.equal(waiting,true,'the real report query must reach the held lock');
  if(mode==='revocation')await lock.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.box.installationId]);
  else if(mode==='key rotation')await lock.query('UPDATE installations SET public_key=$2 WHERE id=$1',[f.box.installationId,generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url')]);
  else await new Promise(resolve=>setTimeout(resolve,Math.max(0,(mode==='lease expiry'?expiresAt:issuedAt+60001)-Date.now()+10)));
  await lock.query('COMMIT');const r=await pending;assert.equal(r.status,mode==='revocation'?403:401,await r.clone().text());
  assert.equal((await f.db.pool.query('SELECT count(*) FROM installation_error_reports')).rows[0].count,'0');
 }finally{await lock.query('ROLLBACK');lock.release();await pending;await f.db.close();}
});

test('one box cannot hold a new error even with five occurrences',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin);
  for(const who of [f.box,b])assert.equal((await f.send(report('6.0.0','network.unavailable',1),who)).status,200);
  assert.equal((await f.send(report('6.1.0','storage.disk_full',5))).status,200);
  assert.deepEqual(await f.held('6.1.0'),{version:'6.1.0',held:false});
  assert.equal((await f.send(report('6.1.0','storage.disk_full',1),b)).status,200);
  assert.deepEqual(await f.held('6.1.0'),{version:'6.1.0',held:true});
 }finally{await f.db.close();}
});

test('the shared error IP allowance applies across installation keys and leaves renewals available',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin),c=await connectedVenue(f.db,f.issuer,origin);
  for(const who of [f.box,b,c])for(let i=0;i<20;i++)assert.deepEqual(await f.held('1.0.0',who),{version:'1.0.0',held:false});
  const limited=await f.request('release-held',f.box.proof('release-held',{version:'1.0.0'},randomUUID(),f.box.lease));
  assert.equal(limited.status,429);assert(Number(limited.headers.get('retry-after'))>0);
  assert.equal((await f.request('renew',f.box.proof('renew',{}))).status,200);
 }finally{await f.db.close();}
});

test('error routes still share the account API IP ceiling',async()=>{
 const f=await fixture();try{
  for(let i=0;i<120;i++)assert.equal((await f.request('not-found',{})).status,404);
  for(const [action,body] of [['error-report',report()],['release-held',{version:'1.0.0'}]] as const){
   const r=await f.request(action,f.box.proof(action,body,randomUUID(),f.box.lease));assert.equal(r.status,429);assert(Number(r.headers.get('retry-after'))>0);
  }
 }finally{await f.db.close();}
});

test('unreadable replies count as reporting boxes but cannot trigger a release hold',async()=>{
 const f=await fixture();try{
  const b=await connectedVenue(f.db,f.issuer,origin);
  const fiscal='fiscal.unreadable_reply.list.unexpected_consulta_record_state',similar='fiscal.unreadable_replyx.list';
  for(const who of [f.box,b])assert.equal((await f.send(report('3.0.0',fiscal),who)).status,200);
  for(const code of [fiscal,similar]){
   assert.equal((await f.send(report('3.1.0',code,4))).status,200);
   assert.equal((await f.send(report('3.1.0',code),b)).status,200);
   assert.deepEqual(await f.held('3.1.0'),{version:'3.1.0',held:code===similar});
  }
 }finally{await f.db.close();}
});

test('automatic notices queue once across boxes and versions and group later codes at one hour',async()=>{
 const f=await fixture(true);try{
  const b=await connectedVenue(f.db,f.issuer,origin);
  const notices=async()=>(await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='operator_notice' ORDER BY available_at")).rows;
  const id=randomUUID(),first=report();
  for(const response of await Promise.all([f.send(first,f.box,id),f.send(report('2.0.0'),b),f.send(first,f.box,id)]))assert.equal(response.status,200);
  const rows=await notices();assert.equal(rows.length,1);
  assert.ok(rows[0].available_at.getTime()<=Date.now());
  assert.deepEqual(f.db.outbox.open(rows[0]),{
   email:(await f.db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1',[f.box.accountId])).rows[0].email,
   locale:'en',accountId:f.box.accountId,event:'automatic_codes',codes:[{country:'ES',environment:'test',code:first.code}],
  });
  await f.db.pool.query("UPDATE email_outbox SET status='sent',finished_at=now(),payload=NULL,key_id=NULL WHERE id=$1",[rows[0].id]);
  assert.equal((await f.send(report('2.0.0','network.failed'))).status,200);
  await f.db.pool.query("UPDATE cloud_credentials SET email='updated@example.test' WHERE account_id=$1",[f.box.accountId]);
  await f.db.pool.query("INSERT INTO account_alert_preferences(account_id,enabled,locale) VALUES($1,true,'es') ON CONFLICT(account_id) DO UPDATE SET locale='es'",[f.box.accountId]);
  assert.equal((await f.send(report('2.0.0','storage.failed'))).status,200);
  const grouped=await notices();assert.equal(grouped.length,2);
  assert.equal(grouped[1].available_at-rows[0].available_at,3600000);
  assert.equal(f.db.outbox.open(grouped[1]).locale,'es');
  assert.equal(f.db.outbox.open(grouped[1]).email,'updated@example.test');
  assert.deepEqual(Reflect.get(f.db.outbox.open(grouped[1]),'codes'),['network.failed','storage.failed'].map(code=>({country:'ES',environment:'test',code})));
 }finally{await f.db.close();}
});

test('automatic notices keep the report when mail cannot be queued',async()=>{
 const f=await fixture(true);try{
  assert.equal((await f.send(report('1.0.0','network.failed'))).status,200);
  assert.equal((await f.db.pool.query("SELECT id FROM email_outbox WHERE kind='operator_notice'")).rowCount,1);
  await f.db.pool.query("ALTER TABLE email_outbox ADD CONSTRAINT refuse_notice CHECK(kind<>'operator_notice') NOT VALID");
  assert.equal((await f.send(report())).status,200);
  assert.equal((await f.db.pool.query("SELECT code FROM installation_error_reports WHERE code='storage.disk_full'")).rows[0].code,'storage.disk_full');
 }finally{await f.db.close();}
});

test('a known code can be reported while another box holds the first notice lock',async()=>{
 const f=await fixture(true),holder=await f.db.secondPool.connect();try{
  const other=await connectedVenue(f.db,f.issuer,origin);
  assert.equal((await f.send(report())).status,200);
  await holder.query('BEGIN');
  await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify({country:'ES',environment:'test',code:report().code})]);
  const pending=f.send(report(),other);
  try{
   const deadline=new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('known code waited for first notice')),2500).unref());
   assert.equal((await Promise.race([pending,deadline])).status,200);
  }finally{await holder.query('ROLLBACK');await pending;}
 }finally{holder.release();await f.db.close();}
});

test('concurrent new codes share one batch and the same code in another country is new',async()=>{
 const f=await fixture(true);try{
  const other=await connectedVenue(f.db,f.issuer,origin);
  await f.db.pool.query("UPDATE legal_businesses SET country_code='FR' WHERE id=(SELECT legal_business_id FROM venues WHERE id=$1)",[other.venueId]);
  assert.equal((await f.send(report())).status,200);
  for(const response of await Promise.all([f.send(report(),other),f.send(report('2.0.0','network.failed'))]))assert.equal(response.status,200);
  const {rows}=await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='operator_notice' ORDER BY available_at");
  assert.equal(rows.length,2);
  assert.deepEqual(new Set(Reflect.get(f.db.outbox.open(rows[1]),'codes')),new Set([
   {country:'FR',environment:'test',code:'storage.disk_full'},
   {country:'ES',environment:'test',code:'network.failed'},
  ]));
 }finally{await f.db.close();}
});
