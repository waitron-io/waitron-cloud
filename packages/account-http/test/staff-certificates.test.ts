import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {verifyLease,type SignedEnvelope} from '@waitron-cloud/registration';
import {staffExchangeFixture} from '../../remote-access/test/staff-exchange-fixture.ts';
import {createAccountApp} from '../src/app.ts';
let f:Awaited<ReturnType<typeof staffExchangeFixture>>;
before(async()=>{f=await staffExchangeFixture();});after(async()=>f?.close());
const submit='staff-certificate-submit',status='staff-certificate-status';
test('discovery recovers the exact predecessor after lost local state and stale configuration',async()=>{
 const a=await f.venue(),body={version:1,requestId:null},discover=()=>f.request(status,a.proof(status,body,randomUUID(),a.lease));
 const empty=await discover();assert.equal(empty.status,200,await empty.clone().text());
 assert.deepEqual(await empty.json(),{version:1,installationId:a.installationId,hostname:a.body.hostname,revision:a.body.revision,request:null});
 for(const invalid of [{...body,extra:true},{...body,version:2},{version:1},{...body,requestId:''},{...body,requestId:0}])assert.equal((await f.request(status,a.proof(status,invalid,randomUUID(),a.lease))).status,400);
 const id=randomUUID();assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease))).status,200);
 const request={requestId:id,hostname:a.body.hostname,revision:a.body.revision,csrDigest:createHash('sha256').update(a.body.csr).digest('hex')};
 assert.deepEqual(await(await discover()).json(),{version:1,installationId:a.installationId,hostname:a.body.hostname,revision:a.body.revision,request});
 await f.db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[a.installationId]);
 for(let i=0;i<4;i++)assert.equal((await f.request(submit,a.proof(submit,{...a.body,revision:a.body.revision+1},randomUUID(),a.lease))).status,409);
 assert.equal((await f.request(status,a.proof(status,{version:1,requestId:id},randomUUID(),a.lease))).status,409);
 assert.deepEqual(await(await discover()).json(),{version:1,installationId:a.installationId,hostname:a.body.hostname,revision:a.body.revision+1,request});
 const replacement=randomUUID();assert.equal((await f.request(submit,a.proof(submit,{...a.body,revision:a.body.revision+1,previousRequestId:id},replacement,a.lease))).status,200);
 const hostname='moved-'+a.body.hostname;await f.db.pool.query("UPDATE remote_hostnames SET hostname=$2 WHERE venue_id=$1 AND kind='staff'",[a.venueId,hostname]);
 assert.deepEqual(await(await discover()).json(),{version:1,installationId:a.installationId,hostname,revision:a.body.revision+1,request:{...request,requestId:replacement,revision:a.body.revision+1}});
 const b=await f.venue();assert.equal((await f.request(status,b.proof(status,body,randomUUID(),b.lease,a.installationId))).status,401);
 assert.equal((await f.request(status,a.proof(status,body,randomUUID(),a.lease),{origin:f.origin})).status,403);
 await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[a.installationId]);
 assert.equal((await discover()).status,403);
});
test('signed CSR exchange survives a lost reply and binds a bounded current request to its installation',async()=>{
 const a=await f.venue(),id=randomUUID(),envelope=a.proof(submit,a.body,id,a.lease);
 const first=await f.request(submit,envelope);assert.equal(first.status,200,await first.clone().text());const accepted=await first.json();
 assert.equal(first.headers.get('cache-control'),'no-store');assert.equal(accepted.requestId,id);assert.equal(accepted.installationId,a.installationId);assert.equal(accepted.state,'pending');assert.equal(accepted.version,1);
 assert.deepEqual(await(await f.request(submit,envelope)).json(),accepted);
 assert.deepEqual(await(await f.request(status,a.proof(status,{version:1,requestId:id},randomUUID(),a.lease))).json(),accepted);
 assert.equal((await f.db.pool.query('SELECT count(*)::integer AS n FROM staff_certificate_exchange WHERE installation_id=$1',[a.installationId])).rows[0].n,1);
});
test('forgery, browser origin, wrong action, missing lease, tenant crossing and extra authority fields are refused',async()=>{
 const a=await f.venue(),b=await f.venue(),id=randomUUID();
 assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease),{origin:f.origin})).status,403);
 assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease,b.installationId))).status,401);
 assert.equal((await f.request(submit,a.proof(status,a.body,id,a.lease))).status,401);
 assert.equal((await f.request(submit,a.proof(submit,a.body,id))).status,401);
 assert.equal((await f.request(submit,a.proof(submit,{...a.body,dnsModule:'/attacker'},id,a.lease))).status,400);
 assert.equal((await f.request(submit,a.proof(submit,{...a.body,hostname:b.body.hostname},id,a.lease))).status,409);
 assert.equal((await f.request(submit,a.proof(submit,{...a.body,csr:b.body.csr},id,a.lease))).status,400);
 assert.equal((await f.request(submit,a.proof(submit,a.body,id,b.lease))).status,401);
 assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease))).status,200);
 assert.equal((await f.request(status,b.proof(status,{version:1,requestId:id},randomUUID(),b.lease))).status,409);
});
test('replacement requires the current predecessor and a stale retry cannot restore an older CSR',async()=>{
 const a=await f.venue(),id=randomUUID();assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease))).status,200);
 const changed={...a.body,previousRequestId:id},next=randomUUID();
 assert.equal((await f.request(submit,a.proof(submit,a.body,next,a.lease))).status,409);
 assert.equal((await f.request(submit,a.proof(submit,changed,id,a.lease))).status,409);
 assert.equal((await f.request(submit,a.proof(submit,changed,next,a.lease))).status,200);
 assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease))).status,409);
 assert.equal((await f.request(status,a.proof(status,{version:1,requestId:id},randomUUID(),a.lease))).status,409);
 assert.equal((await f.db.pool.query('SELECT request_id FROM staff_certificate_exchange WHERE installation_id=$1',[a.installationId])).rows[0].request_id,next);
});
test('current revision, live lease and revocation are checked again on reads and retries',async(t)=>{
 const a=await f.venue(),id=randomUUID();assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease))).status,200);
 const claims=JSON.parse(Buffer.from(a.lease.payload,'base64url').toString());
 // Advance only synchronous lease construction; the request must use the real clock.
 const now=Date.now();let tick=now;
 const clock=t.mock.method(Date,'now',()=>{const value=tick;tick+=2;return value;});let expired:SignedEnvelope;
 try{const issuedAt=Date.now()-3600000;expired=f.issuer.issue({origin:f.origin,leaseId:claims[3],installationId:a.installationId,venueId:a.venueId,environment:'test',publicKey:claims[7],issuedAt,expiresAt:issuedAt+3599999});}finally{clock.mock.restore();}
 assert.equal((await f.request(status,a.proof(status,{version:1,requestId:id},randomUUID(),expired))).status,401);
 await f.db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[a.installationId]);
 assert.equal((await f.request(status,a.proof(status,{version:1,requestId:id},randomUUID(),a.lease))).status,409);
 assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease))).status,409);
 await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[a.installationId]);
 assert.equal((await f.request(status,a.proof(status,{version:1,requestId:id},randomUUID(),a.lease))).status,403);
});

test('simultaneous replacements serialize on their predecessor and stale issued proofs cannot create work',async()=>{
 const a=await f.venue(),id=randomUUID();assert.equal((await f.request(submit,a.proof(submit,a.body,id,a.lease))).status,200);
 const replies=await Promise.all([randomUUID(),randomUUID()].map(next=>f.request(submit,a.proof(submit,{...a.body,previousRequestId:id},next,a.lease))));assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
 const proof=a.proof(status,{version:1,requestId:id},randomUUID(),a.lease),values=JSON.parse(Buffer.from(proof.payload,'base64url').toString());values[5]-=120000;
 assert.equal((await f.request(status,{...proof,payload:Buffer.from(JSON.stringify(values)).toString('base64url')})).status,401);
});

test('exchange is disabled unless the account service explicitly enables it',async()=>{
 const disabled=await staffExchangeFixture(false);
 try{const a=await disabled.venue();assert.equal((await disabled.request(submit,a.proof(submit,a.body,randomUUID(),a.lease))).status,503);assert.equal((await disabled.db.pool.query('SELECT count(*)::integer AS n FROM staff_certificate_exchange')).rows[0].n,0);}finally{await disabled.close();}
});
test('local exchange refuses a production installation even with its matching live lease',async(t)=>{
 const a=await f.venue();await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[a.venueId]);const c=JSON.parse(Buffer.from(a.lease.payload,'base64url').toString());
 // Advance only lease construction; restore before using the lease.
 const now=Date.now();let tick=now;
 const clock=t.mock.method(Date,'now',()=>tick++);let lease:SignedEnvelope;
 try{const issuedAt=Date.now();lease=f.issuer.issue({origin:f.origin,leaseId:c[3],installationId:a.installationId,venueId:a.venueId,environment:'production',publicKey:c[7],issuedAt,expiresAt:issuedAt+3600000});}finally{clock.mock.restore();}
 const claims=verifyLease(lease,new Map([[f.issuer.keyId,f.issuer.publicKey]]),f.origin,now);
 assert.equal(claims.expiresAt-claims.issuedAt,3600000);
 assert.equal((await f.request(submit,a.proof(submit,a.body,randomUUID(),lease))).status,403);
});

test('only the placed production pilot can exchange its assigned certificate',async t=>{
 const f=await staffExchangeFixture();t.after(()=>f.close());
 const cellId=await f.productionCell(),pilot=await f.productionVenue(),other=await f.productionVenue();
 const app=f.pilotApp(pilot.venueId,cellId),read={version:1,requestId:null};
 const request=async(box:typeof pilot,action:string,body:unknown,id?:ReturnType<typeof randomUUID>,target=app)=>
  f.request(action,box.proof(action,body,id),{},target);
 assert.equal((await request(pilot,status,read)).status,403);
 const {body}=await f.placePilot(pilot,app);
 const {body:otherBody}=await f.placePilot(other,f.pilotApp(other.venueId,cellId));
 const id=randomUUID(),accepted=await request(pilot,submit,body,id);
 assert.equal(accepted.status,200,await accepted.clone().text());
 const lookup={version:1,requestId:id};
 const ready=await request(pilot,status,lookup);
 assert.equal(ready.status,200,await ready.clone().text());
 assert.deepEqual(await ready.json(),{version:1,installationId:pilot.installationId,requestId:id,
  hostname:body.hostname,revision:body.revision,csrDigest:createHash('sha256').update(body.csr).digest('hex'),state:'pending'});
 assert.equal((await request(pilot,submit,{...body,hostname:otherBody.hostname})).status,409);
 assert.equal((await request(pilot,submit,{...body,csr:otherBody.csr})).status,400);
 assert.equal((await request(other,submit,otherBody)).status,403);
 assert.equal((await request(other,status,read)).status,403);
 assert.equal((await request(pilot,status,lookup,undefined,f.app)).status,403);
 assert.equal((await request(pilot,submit,body,id,f.pilotApp(pilot.venueId,cellId,false))).status,503);
 const wrongCell=f.pilotApp(pilot.venueId,randomUUID());
 assert.equal((await request(pilot,submit,body,id,wrongCell)).status,403);
 assert.equal((await request(pilot,status,lookup,undefined,wrongCell)).status,403);
 await f.db.pool.query("UPDATE remote_hostnames SET hostname=$2 WHERE venue_id=$1 AND kind='staff'",[pilot.venueId,'custom.example.test']);
 assert.equal((await request(pilot,submit,body,id)).status,403);
 assert.equal((await request(pilot,status,read)).status,403);
 await f.db.pool.query("UPDATE remote_hostnames SET hostname=assigned_hostname WHERE venue_id=$1 AND kind='staff'",[pilot.venueId]);
 await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[pilot.installationId]);
 assert.equal((await request(pilot,status,lookup)).status,403);
 assert.deepEqual((await f.db.pool.query('SELECT installation_id,request_id FROM staff_certificate_exchange WHERE installation_id IN ($1,$2)',
  [pilot.installationId,other.installationId])).rows,[{installation_id:pilot.installationId,request_id:id}]);
});

test('ordinary Cloud issues only the currently placed real box its own assigned certificate',async t=>{
 const f=await staffExchangeFixture();t.after(()=>f.close());
 const production=await f.productionCell(),otherCell=randomUUID();
 const preparation=(await f.db.pool.query("SELECT id FROM remote_cells WHERE environment='test'")).rows[0].id;
 await f.store.createCell({id:otherCell,country:'ES',provider:'aws',environment:'production',suffix:'other-real.example.test',subnet:54,
  publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.example.test:51820'});
 const target=createAccountApp({pool:f.db.pool,outbox:f.db.outbox,leaseIssuer:f.issuer,staffCertificates:true,
  config:{portalOrigin:f.origin,production:true,rateKey:f.db.rateKey,trustedProxyIps:[]},
  tunnelProvision:{mode:'customer',cells:{production,preparation}}});
 const box=await f.productionVenue();
 const {body}=await f.placePilot(box,target);
 const other=await f.productionVenue();
 const {body:otherCertificate}=await f.placePilot(other,target);
 const request=(body:unknown)=>f.request(submit,box.proof(submit,body),{},target);
 const accepted=await request(body);
 assert.equal(accepted.status,200,await accepted.clone().text());
 assert.equal((await accepted.clone().json()).hostname,body.hostname);
 assert.equal((await request({...body,hostname:otherCertificate.hostname})).status,409);
 await f.db.pool.query('UPDATE remote_placements SET cell_id=$1 WHERE venue_id=$2',[otherCell,box.venueId]);
 assert.equal((await request(body)).status,403);
 await f.db.pool.query('UPDATE remote_placements SET cell_id=$1 WHERE venue_id=$2',[production,box.venueId]);
 await f.db.pool.query("UPDATE remote_hostnames SET hostname='custom.example.test' WHERE venue_id=$1 AND kind='staff'",[box.venueId]);
 // The box keeps its assigned name while the portal shows the owner's own, and gets no certificate for that one.
 const current=(await accepted.json()).requestId;
 const kept=await request({...body,previousRequestId:current});
 assert.equal(kept.status,200,await kept.clone().text());
 assert.equal((await kept.json()).hostname,body.hostname);
 assert.equal((await request({...body,hostname:'custom.example.test'})).status,409);
 await f.db.pool.query("UPDATE remote_hostnames SET hostname=assigned_hostname WHERE venue_id=$1 AND kind='staff'",[box.venueId]);
 await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[box.installationId]);
 assert.equal((await request(body)).status,403);
});

test('ordinary Cloud issues a preparation box certificate but refuses engineer and expired demo boxes',async t=>{
 const f=await staffExchangeFixture();t.after(()=>f.close());
 const production=await f.productionCell(),box=await f.venue();
 const {cell_id:preparation}=(await f.db.pool.query('SELECT cell_id FROM remote_placements WHERE installation_id=$1',[box.installationId])).rows[0];
 const target=createAccountApp({pool:f.db.pool,outbox:f.db.outbox,leaseIssuer:f.issuer,staffCertificates:true,
  config:{portalOrigin:f.origin,production:true,rateKey:f.db.rateKey,trustedProxyIps:[]},
  tunnelProvision:{mode:'customer',cells:{production,preparation}}});
 const request=()=>f.request(submit,box.proof(submit,box.body,randomUUID(),box.lease),{},target);
 assert.equal((await request()).status,403);
 await f.db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[box.venueId]);
 assert.equal((await request()).status,200);
 await f.db.pool.query(`UPDATE venues v SET venue_kind='demo',demo_account_id=m.account_id,demo_expires_at=now()+interval '1 month'
  FROM organisation_memberships m WHERE v.id=$1 AND m.organisation_id=v.organisation_id AND m.is_owner`,[box.venueId]);
 const read=()=>f.request(status,box.proof(status,{version:1,requestId:null},randomUUID(),box.lease),{},target);
 assert.equal((await read()).status,200);
 await f.db.pool.query("UPDATE venues SET demo_expires_at=now()-interval '1 second' WHERE id=$1",[box.venueId]);
 assert.equal((await request()).status,403);
});
