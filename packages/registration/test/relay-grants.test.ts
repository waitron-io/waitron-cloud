import {setRecoveryScope} from './fixtures/recovery-scope.ts';
import {waitLock} from './fixtures/relay-stop-barrier.ts';
import {resetSchema} from './fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {spawn} from 'node:child_process';
import {after,before,beforeEach,test} from 'node:test';
import {Pool} from 'pg';
import {createSession,type SessionCredentials} from '@waitron-cloud/identity';
import {createLeaseIssuer,createLeaseTrust,encodeMachine} from '../src/installation-proof.ts';
import {RelayControl} from '../src/relay-control.ts';
import {migrate} from '../src/migrate.ts';
import {transaction} from '../src/transaction.ts';
import {AllowanceConfigStore,BillingStore} from '../src/index.ts';
import * as relay from '../src/relay-grants.ts';
const url=process.env.TEST_DATABASE_URL;
if(!url)throw new Error('Run through scripts/test-postgres.mjs');
const schema=`relay_${randomUUID().replaceAll('-','')}`;
const admin=new Pool({connectionString:url});
const pool=new Pool({connectionString:url,application_name:schema,options:`-c search_path=${schema} -c statement_timeout=5000`});
let account:string,otherAccount:string,org:string,otherOrg:string,installation:string,secondInstallation:string,foreignInstallation:string;
let session:SessionCredentials,otherSession:SessionCredentials;
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
beforeEach(async()=>{
 await resetSchema(pool);
 account=randomUUID();otherAccount=randomUUID();org=randomUUID();otherOrg=randomUUID();
 installation=randomUUID();secondInstallation=randomUUID();foreignInstallation=randomUUID();
 await pool.query('INSERT INTO cloud_accounts(id) VALUES($1),($2)',[account,otherAccount]);
 await pool.query("INSERT INTO cloud_credentials(account_id,email,email_verified_at) VALUES($1,'ana@example.test',clock_timestamp()),($2,'bea@example.test',clock_timestamp())",[account,otherAccount]);
 await pool.query('INSERT INTO organisations(id) VALUES($1),($2)',[org,otherOrg]);
 await pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true),($3,$4,true)',[account,org,otherAccount,otherOrg]);
 for(const [id,organisation] of [[installation,org],[secondInstallation,org],[foreignInstallation,otherOrg]]){
  const business=randomUUID(),venue=randomUUID();
  await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[business,organisation]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,organisation,business]);
  await pool.query("INSERT INTO installations(id,venue_id,public_key,lease_expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[id,venue,`key-${id}`]);
 }
 session=await transaction(pool,c=>createSession(c,account));otherSession=await transaction(pool,c=>createSession(c,otherAccount));
});
const origin='https://manage.example.test';
function configured(overrides:Record<string,unknown>={}){
 return {mode:'local-proof',consentVersion:'local-owner-v1',policy:{version:'local-test-v1',units:3,periodSeconds:3600,epoch:'2026-01-01T00:00:00.000Z',excess:'refuse',debit:'retain'},
  verifyOrigin:async (request:any)=>({...request,domainControl:true,httpsEndpoint:true,expiresAt:new Date(Date.now()+3600_000).toISOString()}),...overrides};
}
function store(config:any=configured()){
 assert.ok(relay?.RelayGrantStore,'disabled relay grant core must be implemented');
 return new relay.RelayGrantStore(pool,config);
}
function approval(id=installation,overrides:Record<string,unknown>={}){
 return {installationId:id,expectedRevision:0,consent:true as const,consentVersion:'local-owner-v1',managementOrigin:origin,expiresAt:new Date(Date.now()+1800_000).toISOString(),...overrides};
}
async function approve(s=store(),input:any=approval(),actor=session){return s.approve(actor.token,actor.csrfToken,input);}
async function code(action:Promise<unknown>,expected:string){await assert.rejects(action,(e:any)=>e?.code===expected);}

test('default core exposes no grant capability even with complete caller fields',async()=>{
 assert.ok(relay?.RelayGrantStore);const s=new relay.RelayGrantStore(pool);await code(approve(s),'relay_disabled');
 assert.equal((await pool.query('SELECT count(*) FROM relay_grants')).rows[0].count,'0');
});
test('explicit owner consent binds a verified account and installation without paid services',async()=>{
 const g=await approve();assert.equal(g.accountId,account);assert.equal(g.organisationId,org);assert.equal(g.installationId,installation);
 assert.equal(g.managementOrigin,origin);assert.equal(g.revision,1);assert.equal(g.environment,'test');
 assert.equal((await pool.query('SELECT count(*) FROM installation_services')).rows[0].count,'0');
});
test('a demo installation cannot obtain a relay grant',async()=>{
 await pool.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=clock_timestamp()+interval '1 month'
  WHERE id=(SELECT venue_id FROM installations WHERE id=$1)`,[installation,account]);
 const s=store(configured({verifyOrigin:async()=>assert.fail('demo relay must stop before origin verification')}));
 await code(approve(s),'grant_unavailable');
 assert.equal((await pool.query('SELECT count(*) FROM relay_grants')).rows[0].count,'0');
});
test('a foreign owner, missing consent, stale consent version and forged attribution are refused',async()=>{
 const s=store();await code(approve(s,approval(),otherSession),'grant_unavailable');
 for(const fields of [{consent:false},{consentVersion:'wrong'},{accountId:otherAccount},{managementOrigin:'https://evil.example/path'}]){
  await code(approve(s,approval(installation,fields)),'invalid_input');
 }
 await code(s.approve(session.token,otherSession.csrfToken,approval()),'grant_unavailable');
});
test('origin evidence must bind both checks, installation, origin and challenge and must be live',async()=>{
 for(const change of [{domainControl:false},{httpsEndpoint:false},{installationId:randomUUID()},{managementOrigin:'https://evil.example'},{challenge:'wrong'},{expiresAt:'2000-01-01T00:00:00.000Z'}]){
  const s=store(configured({verifyOrigin:async (r:any)=>({...r,domainControl:true,httpsEndpoint:true,expiresAt:new Date(Date.now()+3600_000).toISOString(),...change})}));
  await code(approve(s),'origin_unverified');
 }
});
test('an unverified or disabled account, non-owner or production installation cannot approve',async()=>{
 await pool.query('UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1',[account]);await code(approve(),'grant_unavailable');
 await pool.query('UPDATE cloud_credentials SET email_verified_at=clock_timestamp() WHERE account_id=$1',[account]);
 await pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[account]);await code(approve(),'grant_unavailable');
 await pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[account]);
 await pool.query("UPDATE venues SET environment='production' WHERE organisation_id=$1",[org]);await code(approve(),'grant_unavailable');
 await pool.query("UPDATE venues SET environment='test' WHERE organisation_id=$1",[org]);
 await pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[account]);await code(approve(),'grant_unavailable');
});

function reservation(g:any,messageId=randomUUID(),overrides:Record<string,unknown>={}){
 return {grantId:g.id,grantRevision:g.revision,messageId,binding:'opaque-keyed-message-fingerprint',...overrides};
}
async function reserve(s:any,g:any,input=reservation(g),who={installationId:g.installationId,publicKey:`key-${g.installationId}`}){
 return transaction(pool,c=>s.reserve(c,who,input));
}

test('one account shares three units across installations; another account has its own balance',async()=>{
 const s=store(),a=await approve(s),b=await approve(s,approval(secondInstallation)),foreign=await approve(s,approval(foreignInstallation),otherSession);
 const outcomes=await Promise.allSettled(Array.from({length:12},(_,i)=>reserve(s,i%2?a:b)));
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,3);
 for(const x of outcomes)if(x.status==='rejected')assert.equal(x.reason.code,'allowance_exhausted');
 const accepted:any=await reserve(s,foreign);assert.equal(accepted.accountId,otherAccount);
 assert.equal((await pool.query('SELECT count(*) FROM relay_reservations WHERE account_id=$1',[account])).rows[0].count,'3');
});
test('concurrent duplicates debit once and changed binding conflicts without spending',async()=>{
 const s=store(),g=await approve(s),input=reservation(g);
 const values:any[]=await Promise.all(Array.from({length:8},()=>reserve(s,g,input)));
 assert.equal(values.filter(v=>!v.replay).length,1);assert.equal(new Set(values.map(v=>v.periodStart)).size,1);
 await code(reserve(s,g,{...input,binding:'changed'}),'message_conflict');
 assert.equal((await pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'1');
});
test('foreign installation, wrong public key and payload account ID cannot spend a grant',async()=>{
 const s=store(),g=await approve(s),input=reservation(g);
 await code(reserve(s,g,input,{installationId:foreignInstallation,publicKey:`key-${foreignInstallation}`}), 'grant_unavailable');
 await code(reserve(s,g,input,{installationId:installation,publicKey:'wrong'}),'grant_unavailable');
 await code(reserve(s,g,{...input,accountId:otherAccount} as any),'invalid_input');
 assert.equal((await pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'0');
});
test('revocation fences new calls and exact retries; fresh consent advances revision',async()=>{
 const s=store(),g=await approve(s),input=reservation(g);await reserve(s,g,input);
 await code(s.revoke(otherSession.token,otherSession.csrfToken,g.id),'grant_unavailable');
 await s.revoke(session.token,session.csrfToken,g.id);
 await code(reserve(s,g,input),'grant_unavailable');
 const newer=await approve(s,approval(installation,{expectedRevision:1}));assert.equal(newer.revision,2);
 await code(reserve(s,g),'grant_unavailable');
 await code(reserve(s,newer,reservation(newer,input.messageId)),'message_conflict');
 await reserve(s,newer);
});
test('origin changes require new evidence and invalidate the old revision',async()=>{
 const s=store(),g=await approve(s);
 const newer=await approve(s,approval(installation,{expectedRevision:1,managementOrigin:'https://new.example.test'}));
 assert.equal(newer.managementOrigin,'https://new.example.test');await code(reserve(s,g),'grant_unavailable');await reserve(s,newer);
 await code(approve(s,approval()),'grant_conflict');
});
for(const [name,sql] of [
 ['owner removal','DELETE FROM organisation_memberships WHERE account_id=$1'],
 ['disabled account','UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1'],
 ['lost email verification','UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1'],
 ['installation revocation','UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$2'],
 ['expired installation lease',"UPDATE installations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$2"],
 ['changed installation key',"UPDATE installations SET public_key='new-key' WHERE id=$2"],
 ['disabled grant','UPDATE relay_grants SET enabled=false WHERE installation_id=$2'],
 ['expired grant',"UPDATE relay_grants SET created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 second' WHERE installation_id=$2"],
 ['changed environment',"UPDATE venues SET environment='production' WHERE organisation_id=$3"],
] as const){test(`${name} prevents reservations including exact retries`,async()=>{
 const s=store(),g=await approve(s),input=reservation(g);await reserve(s,g,input);
 // Bind only parameters actually present in each authority mutation.
 const params=[account,installation,org];const index=Number(sql.match(/\$(\d)/)![1]);
 await pool.query(sql.replace(/\$\d/g,'$1'),[params[index-1]]);await code(reserve(s,g,input),'grant_unavailable');
 assert.equal((await pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'1');
});}
test('replacement cannot inherit the old grant or reset the account allowance',async()=>{
 const s=store(),g=await approve(s);await reserve(s,g);await reserve(s,g);await reserve(s,g);
 const replacement=randomUUID();await transaction(pool,async c=>{
  const venue=(await c.query('SELECT venue_id FROM installations WHERE id=$1',[installation])).rows[0].venue_id;
  await c.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1',[installation,replacement]);
  await c.query("INSERT INTO installations(id,venue_id,public_key,lease_expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[replacement,venue,`key-${replacement}`]);
 });
 await code(reserve(s,g),'grant_unavailable');
 const fresh=await approve(s,approval(replacement));await code(reserve(s,fresh),'allowance_exhausted');
});
test('rollback leaves no reservation and an exact retry can commit',async()=>{
 const s=store(),g=await approve(s),input=reservation(g);
 await assert.rejects(transaction(pool,async c=>{await s.reserve(c,{installationId:installation,publicKey:`key-${installation}`},input);throw Error('queue insert failed');}),/queue insert failed/);
 assert.equal((await pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'0');
 const accepted:any=await reserve(s,g,input);assert.equal(accepted.replay,false);
});
test('policy versions and changed values cannot reset an account balance',async()=>{
 const s=store(),g=await approve(s);await reserve(s,g);
 for(const fields of [{version:'v2'},{units:100},{periodSeconds:30},{epoch:'2026-01-01T00:00:01.000Z'}]){
  const c=configured();const changed=store({...c,policy:{...c.policy,...fields}});await code(reserve(changed,g),'policy_conflict');
 }
});
test('period rollover admits new work but replay retains its original period',async()=>{
 const c=configured();const s=store({...c,policy:{...c.policy,units:1,periodSeconds:1}}),g=await approve(s),input=reservation(g);
 const first:any=await reserve(s,g,input);
 await new Promise(r=>setTimeout(r,1100));
 const replay:any=await reserve(s,g,input);assert.equal(replay.periodStart,first.periodStart);assert.equal(replay.replay,true);
 const next:any=await reserve(s,g);assert.notEqual(next.periodStart,first.periodStart);
});
test('default startup refuses reservations against grants created by configured local proof',async()=>{
 const g=await approve();assert.ok(relay?.RelayGrantStore);const disabled=new relay.RelayGrantStore(pool);
 await code(reserve(disabled,g),'relay_disabled');
});

test('a fresh process returns the original reservation after restart',async()=>{
 const s=store(),g=await approve(s),input=reservation(g),first:any=await reserve(s,g,input);
 const child=spawn(process.execPath,['test/fixtures/relay-restart.ts'],{cwd:new URL('../',import.meta.url),env:{...process.env,TEST_DATABASE_OPTIONS:`-c search_path=${schema} -c statement_timeout=5000`},stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';child.stdout.on('data',b=>{stdout+=b;});child.stderr.on('data',b=>{stderr+=b;});
 const exited=new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
 child.stdin.end(JSON.stringify({config:configured(),authenticated:{installationId:installation,publicKey:`key-${installation}`},input}));
 assert.equal(await exited,0,stderr);assert.deepEqual(JSON.parse(stdout),{...first,replay:true});
 assert.equal((await pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'1');
});

test('expiry is checked after waiting for a grant lock',async()=>{
 const s=store(),g=await approve(s),block=await pool.connect();
 await block.query('BEGIN');await block.query("UPDATE relay_grants SET expires_at=clock_timestamp()+interval '200 milliseconds' WHERE id=$1",[g.id]);
 const pending=code(reserve(s,g),'grant_unavailable');
 try{await new Promise(r=>setTimeout(r,300));await block.query('COMMIT');await pending;}
 finally{await block.query('ROLLBACK');block.release();}
 assert.equal((await pool.query('SELECT count(*) FROM relay_reservations')).rows[0].count,'0');
});

test('owner removal committed during admission prevents a reservation',async()=>{
 const s=store(),g=await approve(s),block=await pool.connect();
 await block.query('BEGIN');await block.query('DELETE FROM organisation_memberships WHERE account_id=$1',[account]);
 const pending=code(reserve(s,g),'grant_unavailable');
 try{await new Promise(r=>setTimeout(r,30));await block.query('COMMIT');await pending;}
 finally{await block.query('ROLLBACK');block.release();}
});

test('new owner needs fresh consent and historical debits retain the original account',async()=>{
 const s=store(),g=await approve(s);await reserve(s,g);
 await pool.query('DELETE FROM organisation_memberships WHERE account_id=$1',[account]);
 await pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[otherAccount,org]);
 await code(reserve(s,g),'grant_unavailable');
 const next=await approve(s,approval(installation,{expectedRevision:1}),otherSession);await reserve(s,next);
 assert.deepEqual((await pool.query('SELECT account_id,count(*) FROM relay_reservations GROUP BY account_id ORDER BY account_id')).rows,
  [account,otherAccount].sort().map(account_id=>({account_id,count:'1'})));
});

test('incomplete or production configuration cannot enable the core',()=>{
 for(const fields of [{mode:'production'},{consentVersion:undefined},{verifyOrigin:undefined},{policy:{...configured().policy,version:undefined}},{policy:{...configured().policy,excess:'unlimited'}}]){
  assert.throws(()=>store(configured(fields)),(e:any)=>e.code==='invalid_input');
 }
});

test('policy lock contention cannot preserve an expired grant for a replay',async()=>{
 const s=store(),g=await approve(s),input=reservation(g);await reserve(s,g,input);
 await pool.query("UPDATE relay_grants SET expires_at=clock_timestamp()+interval '200 milliseconds' WHERE id=$1",[g.id]);
 const block=await pool.connect();await block.query('BEGIN');await block.query('SELECT version FROM relay_policies FOR UPDATE');
 const pending=code(reserve(s,g,input),'grant_unavailable');void pending.catch(()=>{});
 try{await new Promise(r=>setTimeout(r,300));await block.query('COMMIT');await pending;}
 finally{await block.query('ROLLBACK');block.release();}
});

test('a borrowed client without a transaction cannot commit an orphan reservation',async()=>{
 const s=store(),g=await approve(s),client=await pool.connect();
 try{await code(s.reserve(client,{installationId:installation,publicKey:`key-${installation}`},reservation(g)),'transaction_required');}
 finally{client.release();}
 for(const table of ['relay_reservations','relay_policies','relay_account_policies']){
  assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
 }
 await reserve(s,g);
});

test('revocation stays available when the store admission switch is off',async()=>{
 const s=store(),g=await approve(s);const disabled=new relay.RelayGrantStore(pool);
 await disabled.revoke(session.token,session.csrfToken,g.id);
 await code(reserve(s,g),'grant_unavailable');
 const row=(await pool.query('SELECT enabled,revoked_at FROM relay_grants WHERE id=$1',[g.id])).rows[0];
 assert.equal(row.enabled,false);assert.ok(row.revoked_at instanceof Date);
});

test('recovered scope: owner relay approval is confined while an existing machine grant remains independent',async()=>{
 const s=store(),g=await approve(s);await setRecoveryScope(pool,account,otherOrg);
 await assert.rejects(approve(s,approval(secondInstallation)),/grant_unavailable/);
 assert.equal((await transaction(pool,c=>relay.readRelayConfiguration(c,installation))).grant?.id,g.id);
 await setRecoveryScope(pool,account,org);assert.equal((await approve(s,approval(secondInstallation))).organisationId,org);
});

async function setupGrant(environment:'test'|'production'='test') {
 const keys=generateKeyPairSync('ed25519'),issuer=createLeaseIssuer(keys.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 const publicKey=keys.publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const {rows:[row]}=await pool.query('UPDATE installations SET public_key=$2,setup_pairing_account_id=$3 WHERE id=$1 RETURNING venue_id',[installation,publicKey,account]);
 await pool.query('UPDATE venues SET environment=$2 WHERE id=$1',[row.venue_id,environment]);
 const {venue_id:venueId}=row,cloudOrigin='https://cloud.example.test',managementOrigin='https://box.local:3000',issuedAt=Date.now();
 const setupExpiresAt=new Date(issuedAt+600_000).toISOString();
 const lease=issuer.issue({origin:cloudOrigin,leaseId:randomUUID(),installationId:installation,venueId,publicKey,environment,issuedAt,expiresAt:issuedAt+3600_000});
 const requestId=randomUUID(),binding={requestId,accountId:account,installationId:installation,venueId,managementOrigin,expiresAt:new Date(issuedAt+3600_000)};
 const payload=encodeMachine({origin:cloudOrigin,action:'configuration',installationId:installation,operationId:randomUUID(),issuedAt,
  lease:JSON.stringify(lease),body:JSON.stringify({purpose:'waitron-cloud-setup-email-consent-v1',requestId,consent:true,consentVersion:'local-owner-v1'})});
 const proof={payload:payload.toString('base64url'),signature:sign(null,payload,keys.privateKey).toString('base64url')};
 const config=configured({setupExpiresAt,testOrigin:{environment:'test',origin:cloudOrigin,trusted:createLeaseTrust(issuer)}});
 const issue=(overrides:Record<string,unknown>={})=>transaction(pool,client=>store({...config,...overrides}).issueSetup(client,binding,proof));
 return {issue,setupExpiresAt};
}

test('concurrent setup consent records one grant and a retry cannot restore it after revocation',async()=>{
 const {issue,setupExpiresAt}=await setupGrant();
 const [first,second]=await Promise.all([issue(),issue()]);
 assert.deepEqual(first,second);
 assert.equal(first.revision,1);
 assert.equal(first.expiresAt,setupExpiresAt);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM relay_grants')).rows[0].n,1);
 await store().revoke(session.token,session.csrfToken,first.id);
 await code(issue(),'grant_unavailable');
});

test('setup consent leaves a conflicting operator grant in place',async()=>{
 const {issue,setupExpiresAt}=await setupGrant();
 const existing=await approve();
 await code(issue(),'grant_conflict');
 assert.deepEqual((await pool.query('SELECT id,revision,management_origin FROM relay_grants')).rows,
  [{id:existing.id,revision:1,management_origin:origin}]);
 const matching=await approve(store(),approval(installation,{expectedRevision:1,managementOrigin:'https://box.local:3000'}));
 assert.notEqual(matching.expiresAt,setupExpiresAt);
 assert.deepEqual(await issue(),{id:matching.id,revision:2,enabled:true,expiresAt:matching.expiresAt});
});

test('setup consent is unavailable when the operator has left the pilot date unset or it has passed',async()=>{
 const {issue}=await setupGrant();
 for(const setupExpiresAt of [undefined,'2000-01-01T00:00:00.000Z'])await code(issue({setupExpiresAt}),'grant_unavailable');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM relay_grants')).rows[0].n,0);
});

const afterSetupOrigin='https://box.local:3000';
const afterSetupConsent={consent:true as const,consentVersion:'local-owner-v1',expectedRevision:0,expectedRevoked:false};

async function completedBox(environment:'test'|'production'='test') {
 const keys=generateKeyPairSync('ed25519'),issuer=createLeaseIssuer(keys.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 const publicKey=keys.publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const {rows:[{venue_id:venueId}]}=await pool.query('UPDATE installations SET public_key=$2 WHERE id=$1 RETURNING venue_id',[installation,publicKey]);
 await pool.query("UPDATE venues SET display_name='Café de prueba',environment=$2 WHERE id=$1",[venueId,environment]);
 const cloudOrigin='https://cloud.example.test',issuedAt=Date.now();
 const setupExpiresAt=new Date(issuedAt+600_000).toISOString();
 const testOrigin={environment:'test',origin:cloudOrigin,trusted:createLeaseTrust(issuer)};
 const leaseFrom=(time:number,lasts=3600_000)=>issuer.issue({origin:cloudOrigin,leaseId:randomUUID(),installationId:installation,venueId,publicKey,environment,issuedAt:time,expiresAt:time+lasts});
 const currentLease=leaseFrom(issuedAt);
 async function configuration(body='{"servicesVersion":2,"managementOrigin":"https://box.local:3000"}',recorded=true,time=issuedAt,operationId=randomUUID(),lease=currentLease) {
  const payload=encodeMachine({origin:cloudOrigin,action:'configuration',installationId:installation,operationId,issuedAt:time,lease:JSON.stringify(lease),body});
  if(recorded)await pool.query("INSERT INTO installation_operations(installation_id,operation_id,digest,result) VALUES($1,$2,$3,'{}')",
   [installation,operationId,createHash('sha256').update(JSON.stringify(['configuration',body])).digest('hex')]);
  return {payload:payload.toString('base64url'),signature:sign(null,payload,keys.privateKey).toString('base64url')};
 }
 /** A link the box asked for `age` ago, whose lease lasted `leaseLasts` from then. */
 async function askedAgo(age:number,leaseLasts?:number,operationId=randomUUID()){
  const time=Date.now()-age,link=await configuration(undefined,true,time,operationId,leaseFrom(time,leaseLasts));
  const {rows:[row]}=await pool.query("UPDATE installation_operations SET created_at=clock_timestamp()-$2*interval '1 millisecond' WHERE operation_id=$1 RETURNING created_at",[operationId,age]);
  return {link,askedAt:row.created_at as Date};
 }
 const s=store(configured({testOrigin,...(environment==='test'?{setupExpiresAt}:{})}));
 const {link:proof,askedAt}=await askedAgo(0);
 const proofExpiresAt=new Date(askedAt.getTime()+900_000).toISOString();
 return {s,proof,proofExpiresAt,configuration,askedAgo,issuedAt,setupExpiresAt,testOrigin};
}

test('post-setup owner can preview without writing and approve a classic pairing once',async()=>{
 const {s,proof,proofExpiresAt,configuration,setupExpiresAt}=await completedBox();
 const preview=await s.previewAfterSetup(session.token,session.csrfToken,proof);
 assert.deepEqual(preview,{venueName:'Café de prueba',pilotEndsAt:setupExpiresAt,proofExpiresAt,
  consentVersion:'local-owner-v1',revision:0,revoked:false});
 assert.equal((await pool.query('SELECT count(*) FROM relay_grants')).rows[0].count,'0');
 const first=await s.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent);
 assert.deepEqual(first,{id:first.id,revision:1,enabled:true,expiresAt:setupExpiresAt});
 await code(s.approveAfterSetup(session.token,session.csrfToken,proof,{...afterSetupConsent,expectedRevision:1}),'origin_unverified');
 const next=await configuration();
 const refreshed=await s.previewAfterSetup(session.token,session.csrfToken,next);
 assert.equal(refreshed.revision,1);
 assert.deepEqual(await s.approveAfterSetup(session.token,session.csrfToken,next,{...afterSetupConsent,expectedRevision:1}),first);
 assert.deepEqual((await pool.query('SELECT account_id,management_origin FROM relay_grants')).rows,
  [{account_id:account,management_origin:afterSetupOrigin}]);
});

test('post-setup approval refuses foreign and recovered owner scope and provisional pairings',async()=>{
 const {s,proof}=await completedBox();
 await code(s.previewAfterSetup(otherSession.token,otherSession.csrfToken,proof),'grant_unavailable');
 await setRecoveryScope(pool,account,otherOrg);
 await code(s.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent),'grant_unavailable');
 await setRecoveryScope(pool,account,org);
 await pool.query('UPDATE installations SET setup_pairing_account_id=$2 WHERE id=$1',[installation,account]);
 await code(s.previewAfterSetup(session.token,session.csrfToken,proof),'grant_unavailable');
 await pool.query('UPDATE installations SET setup_pairing_account_id=NULL WHERE id=$1',[installation]);
 assert.equal((await s.previewAfterSetup(session.token,session.csrfToken,proof)).revision,0);
});

test('post-setup approval requires the recorded private configuration proof while it is fresh',async()=>{
 const {s,proof,configuration,issuedAt}=await completedBox();
 for(const invalidProof of [await configuration(undefined,false),await configuration('{"servicesVersion":2}'),
  await configuration('{"servicesVersion":2,"managementOrigin":"https://public.example.test"}'),
  await configuration(undefined,true,issuedAt-61_000),{...proof,signature:Buffer.alloc(64).toString('base64url')}]){
  await code(s.approveAfterSetup(session.token,session.csrfToken,invalidProof,afterSetupConsent),'origin_unverified');
 }
 await pool.query('UPDATE installations SET lease_expires_at=clock_timestamp() WHERE id=$1',[installation]);
 await code(s.previewAfterSetup(session.token,session.csrfToken,proof),'grant_unavailable');
});

test('a link counts for 15 minutes from the box asking, also when its lease ended meanwhile',async()=>{
 const {s,askedAgo}=await completedBox();
 const late=await askedAgo(901_000);
 await code(s.previewAfterSetup(session.token,session.csrfToken,late.link),'origin_unverified');
 await code(s.approveAfterSetup(session.token,session.csrfToken,late.link,afterSetupConsent),'origin_unverified');
 const good=await askedAgo(840_000,120_000);
 assert.equal((await s.previewAfterSetup(session.token,session.csrfToken,good.link)).proofExpiresAt,new Date(good.askedAt.getTime()+900_000).toISOString());
 assert.equal((await s.approveAfterSetup(session.token,session.csrfToken,good.link,afterSetupConsent)).revision,1);
});

test('the same number signed again does not start the 15 minutes again',async()=>{
 const {s,configuration,askedAgo}=await completedBox(),operationId=randomUUID();
 await askedAgo(1200_000,undefined,operationId);
 const again=await configuration(undefined,false,Date.now(),operationId);
 await code(s.previewAfterSetup(session.token,session.csrfToken,again),'origin_unverified');
 await code(s.approveAfterSetup(session.token,session.csrfToken,again,afterSetupConsent),'origin_unverified');
});

test('a link agrees once, and not while a later withdrawal stands',async()=>{
 const {s,proof,configuration}=await completedBox(),second=await configuration(),unused=await configuration();
 const agree=(link:typeof proof,expectedRevision:number,expectedRevoked=false)=>s.approveAfterSetup(session.token,session.csrfToken,link,{...afterSetupConsent,expectedRevision,expectedRevoked});
 const refused=async(link:typeof proof,revoked:boolean)=>{
  await code(s.previewAfterSetup(session.token,session.csrfToken,link),'origin_unverified');
  await code(agree(link,1,revoked),'origin_unverified');
 };
 const first=await agree(proof,0);
 await refused(proof,false);
 // The permission is already on, so nothing changes, but this link is used too.
 assert.deepEqual(await agree(second,1),first);
 await refused(second,false);
 await s.revoke(session.token,session.csrfToken,first.id);
 for(const link of [proof,second,unused])await refused(link,true);
 const fresh=await configuration();
 assert.equal((await s.previewAfterSetup(session.token,session.csrfToken,fresh)).revoked,true);
 assert.deepEqual(await agree(fresh,1,true),{...first,revision:2});
});

test('an unused link stays refused after a newer link restores a withdrawn permission',async()=>{
 const {s,proof:unused,configuration}=await completedBox(),managementOrigin='https://box2.local:3000';
 const agree=(link:typeof unused,expectedRevision:number,expectedRevoked=false)=>s.approveAfterSetup(session.token,session.csrfToken,link,{...afterSetupConsent,expectedRevision,expectedRevoked});
 const first=await agree(await configuration(),0);
 await s.revoke(session.token,session.csrfToken,first.id);
 await agree(await configuration(JSON.stringify({servicesVersion:2,managementOrigin})),1,true);
 await code(s.previewAfterSetup(session.token,session.csrfToken,unused),'origin_unverified');
 await code(agree(unused,2),'origin_unverified');
 assert.deepEqual((await pool.query('SELECT revision,management_origin FROM relay_grants')).rows,[{revision:2,management_origin:managementOrigin}]);
});

test('the 15 minutes also end while an approval waits for the record of its link',async()=>{
 const {s,askedAgo}=await completedBox(),operationId=randomUUID(),{link}=await askedAgo(898_000,undefined,operationId);
 const blocker=await pool.connect();
 let pending:Promise<unknown>|undefined;
 try {
  await blocker.query('BEGIN');
  const {rows:[{pid}]}=await blocker.query('SELECT pg_backend_pid() AS pid FROM installation_operations WHERE operation_id=$1 FOR UPDATE',[operationId]);
  pending=s.approveAfterSetup(session.token,session.csrfToken,link,afterSetupConsent);
  void pending.catch(()=>{});
  await waitLock(pool,schema,'installation_operations',pid);
  await blocker.query("SELECT pg_sleep_until(created_at+interval '900100 milliseconds') FROM installation_operations WHERE operation_id=$1",[operationId]);
  await blocker.query('COMMIT');
  await code(pending,'origin_unverified');
 } finally {
  await blocker.query('ROLLBACK');
  blocker.release();
  await Promise.allSettled([pending]);
 }
 assert.equal((await pool.query('SELECT 1 FROM relay_grants')).rowCount,0);
});

test('two presses of one link agree once',async()=>{
 const {s,proof}=await completedBox();
 const presses=await Promise.allSettled([0,1].map(()=>s.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent)));
 assert.deepEqual(presses.map(press=>press.status==='fulfilled'?press.value.revision:press.reason.code).sort(),[1,'origin_unverified']);
 assert.deepEqual((await pool.query('SELECT revision FROM relay_grants')).rows,[{revision:1}]);
});

test('a refused press leaves the link usable',async()=>{
 const {s,proof,setupExpiresAt}=await completedBox(),existing=await approve();
 const agree=(expectedRevision:number)=>s.approveAfterSetup(session.token,session.csrfToken,proof,{...afterSetupConsent,expectedRevision});
 await code(agree(0),'grant_conflict');
 await pool.query("UPDATE relay_grants SET public_key='different-key'");
 await code(agree(1),'grant_conflict');
 await pool.query('UPDATE relay_grants SET public_key=(SELECT public_key FROM installations WHERE id=$1)',[installation]);
 assert.deepEqual(await agree(1),{id:existing.id,revision:2,enabled:true,expiresAt:setupExpiresAt});
});

test('post-setup approval refuses a stopped relay and a missing or ended pilot',async()=>{
 const {s,proof,testOrigin}=await completedBox();
 for(const setupExpiresAt of [undefined,'2000-01-01T00:00:00.000Z']){
  const disabled=store(configured({testOrigin,setupExpiresAt}));
  await code(disabled.previewAfterSetup(session.token,session.csrfToken,proof),'relay_disabled');
  await code(disabled.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent),'relay_disabled');
 }
 const control=new RelayControl(pool);
 await control.stop();
 try {
  await code(s.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent),'relay_disabled');
  assert.equal((await pool.query('SELECT count(*) FROM relay_grants')).rows[0].count,'0');
 } finally { await control.resume(); }
});

/** Presses while a withdrawal holds the permission, and says how the press is refused. */
async function pressDuringWithdrawal(grantId:string,press:()=>Promise<unknown>,refusal:string){
 const blocker=await pool.connect();
 let pending:Promise<unknown>|undefined;
 try {
  await blocker.query('BEGIN');
  const {rows:[{pid}]}=await blocker.query('SELECT pg_backend_pid() AS pid');
  await blocker.query('UPDATE relay_grants SET enabled=false,revoked_at=clock_timestamp() WHERE id=$1',[grantId]);
  pending=press();
  void pending.catch(()=>{});
  await waitLock(pool,schema,'SELECT * FROM relay_grants WHERE installation_id',pid);
  await blocker.query('COMMIT');
  await code(pending,refusal);
 } finally {
  await blocker.query('ROLLBACK');
  blocker.release();
  await Promise.allSettled([pending]);
 }
 assert.deepEqual((await pool.query('SELECT revision,revoked_at IS NOT NULL AS revoked FROM relay_grants WHERE id=$1',[grantId])).rows,[{revision:1,revoked:true}]);
}

test('a link previewed before a withdrawal is refused once the withdrawal is saved',async()=>{
 const {s,proof,configuration}=await completedBox(),first=await s.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent);
 const link=await configuration(),{revision,revoked}=await s.previewAfterSetup(session.token,session.csrfToken,link);
 await pressDuringWithdrawal(first.id,()=>s.approveAfterSetup(session.token,session.csrfToken,link,{...afterSetupConsent,expectedRevision:revision,expectedRevoked:revoked}),'origin_unverified');
});

test('post-setup approval preserves a revocation after preview and accepts fresh consent',async()=>{
 const {s,configuration}=await completedBox();
 const approveBoxes=async(expectedRevision:number,expectedRevoked=false)=>s.approveAfterSetup(session.token,session.csrfToken,await configuration(),{...afterSetupConsent,expectedRevision,expectedRevoked});
 const first=await approveBoxes(0);
 const preview=await s.previewAfterSetup(session.token,session.csrfToken,await configuration());
 await pressDuringWithdrawal(first.id,()=>approveBoxes(preview.revision,preview.revoked),'grant_conflict');
 const revoked=await s.previewAfterSetup(session.token,session.csrfToken,await configuration());
 assert.equal(revoked.revoked,true);
 assert.deepEqual(await approveBoxes(revoked.revision,revoked.revoked),{...first,revision:2});
 await pool.query("UPDATE relay_grants SET created_at=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[first.id]);
 assert.deepEqual(await approveBoxes(2),{...first,revision:3});
});

test('post-setup approval replaces an old signed box address with fresh consent',async()=>{
 const {s,proof,configuration}=await completedBox();
 const first=await s.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent);
 const managementOrigin='https://box2.local:3000';
 const moved=await configuration(JSON.stringify({servicesVersion:2,managementOrigin}));
 const preview=await s.previewAfterSetup(session.token,session.csrfToken,moved);
 const updated=await s.approveAfterSetup(session.token,session.csrfToken,moved,{...afterSetupConsent,expectedRevision:preview.revision});
 assert.deepEqual(updated,{...first,revision:2});
 assert.equal((await pool.query('SELECT management_origin FROM relay_grants WHERE id=$1',[first.id])).rows[0].management_origin,managementOrigin);
});

test('post-setup approval replaces an old consent version with fresh consent',async()=>{
 const {s,proof,configuration,testOrigin,setupExpiresAt}=await completedBox();
 const first=await s.approveAfterSetup(session.token,session.csrfToken,proof,afterSetupConsent);
 const consentVersion='local-owner-v2';
 const updatedStore=store(configured({testOrigin,setupExpiresAt,consentVersion}));
 const next=await configuration();
 const preview=await updatedStore.previewAfterSetup(session.token,session.csrfToken,next);
 const updated=await updatedStore.approveAfterSetup(session.token,session.csrfToken,next,{...afterSetupConsent,consentVersion,expectedRevision:preview.revision});
 assert.deepEqual(updated,{...first,revision:2});
 assert.equal((await pool.query('SELECT consent_version FROM relay_grants WHERE id=$1',[first.id])).rows[0].consent_version,consentVersion);
});

test('post-setup approval leaves a live grant for a different identity in place',async()=>{
 const {s,proof}=await completedBox();
 const existing=await approve();
 const {rows:[{venue_id:otherVenue}]}=await pool.query('SELECT venue_id FROM installations WHERE id=$1',[secondInstallation]);
 const {rows:[{venue_id:foreignVenue}]}=await pool.query('SELECT venue_id FROM installations WHERE id=$1',[foreignInstallation]);
 const conflicts={account:{account_id:otherAccount},key:{public_key:'different-key'},venue:{venue_id:otherVenue},
  'foreign venue and organisation':{venue_id:foreignVenue,organisation_id:otherOrg}};
 const {rows:[saved]}=await pool.query('SELECT id,revision,management_origin,account_id,public_key,venue_id,organisation_id FROM relay_grants');
 for(const [field,change] of Object.entries(conflicts)){
  const grant={...saved,...change};
  await pool.query('UPDATE relay_grants SET account_id=$2,public_key=$3,venue_id=$4,organisation_id=$5 WHERE id=$1',
   [existing.id,grant.account_id,grant.public_key,grant.venue_id,grant.organisation_id]);
  await assert.rejects(s.approveAfterSetup(session.token,session.csrfToken,proof,{...afterSetupConsent,expectedRevision:existing.revision}),{code:'grant_conflict'},field);
  assert.deepEqual((await pool.query('SELECT id,revision,management_origin,account_id,public_key,venue_id,organisation_id FROM relay_grants')).rows,[grant],field);
 }
});

const liveEnd='9999-12-31T23:59:59.999Z',{liveConsentVersion}=relay;
function liveConsent(expectedRevision=0,consentVersion=liveConsentVersion){return {consent:true as const,consentVersion,expectedRevision,expectedRevoked:false};}
async function changeOwner(){
 await pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1 AND organisation_id=$2',[account,org]);
 await pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[otherAccount,org]);
}

test('a live owner approves once, without an end date',async()=>{
 const {s,proof,proofExpiresAt,configuration,testOrigin}=await completedBox('production');
 const expected={venueName:'Café de prueba',proofExpiresAt,consentVersion:'live-2026-12-25',revision:0,revoked:false};
 assert.deepEqual(await s.previewAfterSetup(session.token,session.csrfToken,proof),expected);
 const ended=store(configured({testOrigin,setupExpiresAt:'2000-01-01T00:00:00.000Z'}));
 assert.deepEqual(await ended.previewAfterSetup(session.token,session.csrfToken,proof),expected);
 assert.equal((await pool.query('SELECT 1 FROM relay_grants')).rowCount,0);
 const first=await ended.approveAfterSetup(session.token,session.csrfToken,proof,liveConsent());
 assert.deepEqual(first,{id:first.id,revision:1,enabled:true,expiresAt:liveEnd});
 await code(s.approveAfterSetup(session.token,session.csrfToken,proof,liveConsent(1)),'origin_unverified');
 assert.deepEqual(await s.approveAfterSetup(session.token,session.csrfToken,await configuration(),liveConsent(1)),first);
 assert.deepEqual((await pool.query('SELECT account_id,environment,management_origin,consent_version,origin_verified_until FROM relay_grants')).rows,
  [{account_id:account,environment:'production',management_origin:afterSetupOrigin,consent_version:'live-2026-12-25',origin_verified_until:new Date(liveEnd)}]);
});

test('live and practice agree to their own version',async()=>{
 const live=await completedBox('production');
 await code(live.s.approveAfterSetup(session.token,session.csrfToken,live.proof,liveConsent(0,'local-owner-v1')),'invalid_input');
 await code(live.s.approveAfterSetup('no-session',session.csrfToken,live.proof,liveConsent(0,'neither')),'invalid_input');
 const practice=await completedBox();
 await code(practice.s.approveAfterSetup(session.token,session.csrfToken,practice.proof,liveConsent()),'invalid_input');
 assert.equal((await pool.query('SELECT 1 FROM relay_grants')).rowCount,0);
 await practice.s.approveAfterSetup(session.token,session.csrfToken,practice.proof,afterSetupConsent);
});

test('a newer agreement replaces a live one',async()=>{
 const {s,proof,configuration}=await completedBox('production');
 const first=await s.approveAfterSetup(session.token,session.csrfToken,proof,liveConsent());
 await pool.query("UPDATE relay_grants SET consent_version='live-old'");
 assert.deepEqual(await s.approveAfterSetup(session.token,session.csrfToken,await configuration(),liveConsent(1)),{...first,revision:2});
 assert.equal((await pool.query('SELECT consent_version FROM relay_grants')).rows[0].consent_version,liveConsentVersion);
});

test('a new owner replaces the permission of a former live owner',async()=>{
 const {s,proof,configuration}=await completedBox('production');
 const first=await s.approveAfterSetup(session.token,session.csrfToken,proof,liveConsent());
 await changeOwner();
 const next=await configuration();
 await code(s.approveAfterSetup(session.token,session.csrfToken,next,liveConsent(1)),'grant_unavailable');
 await code(s.approveAfterSetup(otherSession.token,otherSession.csrfToken,next,liveConsent()),'grant_conflict');
 assert.deepEqual(await s.approveAfterSetup(otherSession.token,otherSession.csrfToken,next,liveConsent(1)),{...first,revision:2});
 assert.deepEqual((await pool.query('SELECT account_id,revision FROM relay_grants')).rows,[{account_id:otherAccount,revision:2}]);
});

test('a live restaurant cannot have a second owner',async()=>{
 await completedBox('production');
 await assert.rejects(pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[otherAccount,org]),
  {constraint:'organisation_single_owner'});
});

test('a live permission for another key, restaurant or organisation stays',async()=>{
 const {s,proof,configuration}=await completedBox('production');
 await s.approveAfterSetup(session.token,session.csrfToken,proof,liveConsent());
 const next=await configuration();
 const {rows:[{venue_id:otherVenue}]}=await pool.query('SELECT venue_id FROM installations WHERE id=$1',[secondInstallation]);
 const {rows:[{venue_id:foreignVenue}]}=await pool.query('SELECT venue_id FROM installations WHERE id=$1',[foreignInstallation]);
 const {rows:[saved]}=await pool.query('SELECT * FROM relay_grants');
 for(const [field,change] of Object.entries({key:{public_key:'different-key'},venue:{venue_id:otherVenue},
  'foreign venue and organisation':{venue_id:foreignVenue,organisation_id:otherOrg}})){
  const grant={...saved,...change};
  await pool.query('UPDATE relay_grants SET public_key=$2,venue_id=$3,organisation_id=$4 WHERE id=$1',[grant.id,grant.public_key,grant.venue_id,grant.organisation_id]);
  await assert.rejects(s.approveAfterSetup(session.token,session.csrfToken,next,liveConsent(1)),{code:'grant_conflict'},field);
  assert.deepEqual((await pool.query('SELECT * FROM relay_grants')).rows,[grant],field);
 }
});

test('Demo, the operator tool and setup consent stay closed for live',async()=>{
 const {issue}=await setupGrant('production');
 await code(issue(),'grant_unavailable');
 await pool.query('UPDATE installations SET setup_pairing_account_id=NULL');
 await code(approve(store(configured({verifyOrigin:async()=>assert.fail('a live approval must stop before origin verification')}))),'grant_unavailable');
 await pool.query("UPDATE venues SET environment='test' WHERE organisation_id=$1",[org]);
 await code(approve(store(configured({verifyOrigin:async(request:any)=>{
  await pool.query("UPDATE venues SET environment='production' WHERE organisation_id=$1",[org]);
  return configured().verifyOrigin(request);
 }}))),'grant_unavailable');
 const {s,proof,testOrigin}=await completedBox();
 await pool.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=clock_timestamp()+interval '1 month'
  WHERE id=(SELECT venue_id FROM installations WHERE id=$1)`,[installation,account]);
 for(const demo of [s,store(configured({testOrigin}))]){
  await code(demo.previewAfterSetup(session.token,session.csrfToken,proof),'grant_unavailable');
  await code(demo.approveAfterSetup(session.token,session.csrfToken,proof,liveConsent()),'grant_unavailable');
 }
 assert.equal((await pool.query('SELECT 1 FROM relay_grants')).rowCount,0);
});

test('an approval stops when the restaurant changes environment or business while it waits',async()=>{
 for(const [from,change,consent] of [['test',"environment='production'",afterSetupConsent],['production',"environment='test'",liveConsent()],
  ['production','legal_business_id=(SELECT legal_business_id FROM venues WHERE id=(SELECT venue_id FROM installations WHERE id=$2))',liveConsent()]] as const){
  const {s,proof}=await completedBox(from),blocker=await pool.connect();
  let pending:Promise<unknown>|undefined;
  try{
   await blocker.query('BEGIN');
   const {rows:[{pid}]}=await blocker.query('SELECT pg_backend_pid() AS pid');
   await blocker.query(`UPDATE venues SET ${change} WHERE id=(SELECT venue_id FROM installations WHERE id=$1) AND $2::uuid IS NOT NULL`,[installation,secondInstallation]);
   pending=s.approveAfterSetup(session.token,session.csrfToken,proof,consent);
   void pending.catch(()=>{});
   await waitLock(pool,schema,'FROM venues WHERE id=$1 AND venue_kind',pid);
   await blocker.query('COMMIT');
   await code(pending,'grant_unavailable');
  }finally{await blocker.query('ROLLBACK');blocker.release();await Promise.allSettled([pending]);}
 }
});

/** A published policy of two emails a month at every price level. */
function publishTwoEmails(effectiveFrom='2020-01-01'){
 const level={transactional_email:'2',address_lookup:'0',sms:'0',content_translation:'0',rota_solver:'0'};
 return new AllowanceConfigStore(pool).publish({revision:1,effectiveFrom,limits:{registered:level,connected:level,hosted:level},unpaidTrial:{content_translation:'0',rota_solver:'0'}});
}
/** A practice box of the same account, under the published monthly policy. */
async function monthlyPractice(){
 const {rows:[scope]}=await pool.query(`SELECT v.organisation_id AS "organisationId",v.legal_business_id AS "legalBusinessId"
  FROM venues v JOIN installations i ON i.venue_id=v.id WHERE i.id=$1`,[secondInstallation]);
 await new BillingStore(pool).execute(scope,{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},{type:'ensure_business'});
 const s=new relay.RelayGrantStore(pool,configured() as relay.RelayConfig,'test-venue-levels',{mode:'test',calendar:'UTC'}),grant=await approve(s,approval(secondInstallation));
 return ()=>reserve(s,grant);
}
async function liveBox(){
 const {s,proof,configuration}=await completedBox('production');
 const grant=await s.approveAfterSetup(session.token,session.csrfToken,proof,liveConsent());
 const {rows:[{public_key:publicKey}]}=await pool.query('SELECT public_key FROM installations WHERE id=$1',[installation]);
 const send=(intent:'free-submit'|'paid-submit'|'status'|'handoff'='free-submit',messageId=randomUUID(),permission:{id:string;revision:number}=grant)=>
  transaction(pool,c=>s.reserve(c,{installationId:installation,publicKey},reservation(permission,messageId),intent));
 return {s,configuration,grant,send};
}

test('every kind of a live restaurant is accepted and recorded',async()=>{
 const {send}=await liveBox();
 for(const [intent,paid] of [['paid-submit',true],['free-submit',false]] as const){
  const messageId=randomUUID(),records=async()=>(await pool.query("SELECT state,units::int FROM billing_allowance_reservations WHERE service='transactional_email' AND operation_id=$1",[messageId])).rows;
  const first=await send(intent,messageId);
  assert.equal(first.paid,paid);assert.equal(first.replay,false);
  assert.deepEqual(await records(),[{state:'spent',units:1}]);
  for(const again of [intent,'handoff','status'] as const)assert.deepEqual(await send(again,messageId),{...first,replay:true},again);
  assert.deepEqual(await records(),[{state:'spent',units:1}]);
  await pool.query(`ALTER TABLE billing_allowance_reservations DISABLE TRIGGER billing_allowance_reservations_immutable;
   DELETE FROM billing_allowance_reservations WHERE operation_id='${messageId}';
   ALTER TABLE billing_allowance_reservations ENABLE TRIGGER billing_allowance_reservations_immutable`);
  await code(send(intent,messageId),'allowance_unavailable');
 }
 assert.equal((await pool.query('SELECT 1 FROM billing_businesses')).rowCount,0);
});

for(const policy of ['no version','a version that starts later'])test('a live email is recorded with '+policy,async()=>{
 const {send}=await liveBox();
 if(policy!=='no version')await publishTwoEmails('2099-01-01');
 for(const intent of ['paid-submit','free-submit'] as const)await send(intent);
 assert.deepEqual((await pool.query('SELECT state,units::int,revision FROM billing_allowance_reservations')).rows,
  Array(2).fill({state:'spent',units:1,revision:null}));
 assert.equal((await pool.query('SELECT 1 FROM billing_businesses')).rowCount,0);
});

for(const order of ['before','after'])test(`two emails a month, published ${order} the live agreement, limit practice and never live`,async()=>{
 if(order==='before')await publishTwoEmails();
 const {send}=await liveBox(),practice=await monthlyPractice();
 for(let i=0;i<3;i++)assert.equal((await send('paid-submit')).replay,false);
 if(order==='after')await publishTwoEmails();
 await practice();await practice();
 await code(practice(),'allowance_exhausted');
 assert.equal((await send('paid-submit')).replay,false);
});

test('a live agreement publishes no limit for practice',async()=>{
 const practice=await monthlyPractice();
 await code(practice(),'allowance_unavailable');
 const {send}=await liveBox();await send();
 await code(practice(),'allowance_unavailable');
 assert.equal((await pool.query('SELECT 1 FROM billing_allowance_versions')).rowCount,0);
 assert.equal((await publishTwoEmails()).revision,1);
 await practice();
});

test("a live restaurant's emails arriving together are all accepted",async()=>{
 const {send}=await liveBox();
 const results=await Promise.allSettled(Array.from({length:40},()=>send('paid-submit')));
 assert.deepEqual(results.flatMap(result=>result.status==='rejected'?[String(result.reason)]:[]),[]);
 assert.equal((await pool.query("SELECT 1 FROM billing_allowance_reservations WHERE state='spent'")).rowCount,40);
});

test("live staff emails and practice's number are apart",async()=>{
 const {s,send}=await liveBox(),practice=await approve(s,approval(secondInstallation));
 for(let i=0;i<10;i++)await send();
 for(let i=0;i<3;i++)await reserve(s,practice);
 await code(reserve(s,practice),'allowance_exhausted');
 assert.equal((await send()).replay,false);
});

test('an old agreement or a replaced permission sends nothing',async()=>{
 const {s,configuration,grant,send}=await liveBox();
 await pool.query("UPDATE relay_grants SET consent_version='live-old'");
 for(const intent of ['free-submit','paid-submit'] as const)await code(send(intent),'grant_unavailable');
 await pool.query('UPDATE relay_grants SET consent_version=$1',[liveConsentVersion]);
 await changeOwner();
 await code(send(),'grant_unavailable');
 const next=await s.approveAfterSetup(otherSession.token,otherSession.csrfToken,await configuration(),liveConsent(1));
 await code(send('free-submit',randomUUID(),grant),'grant_unavailable');
 assert.equal((await pool.query('SELECT 1 FROM relay_reservations')).rowCount,0);
 assert.equal((await send('paid-submit',randomUUID(),next)).accountId,otherAccount);
});

test('practice in the ordinary plan mode still sends only the free kinds',async()=>{
 const s=store(),grant=await approve(s);
 await publishTwoEmails();
 assert.equal((await reserve(s,grant) as {paid:boolean}).paid,false);
 await code(transaction(pool,c=>s.reserve(c,{installationId:installation,publicKey:`key-${installation}`},reservation(grant),'paid-submit')),'grant_unavailable');
 assert.equal((await pool.query('SELECT 1 FROM billing_allowance_reservations')).rowCount,0);
});
