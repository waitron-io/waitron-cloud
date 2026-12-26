import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {createSession} from '@waitron-cloud/identity';
import {createLeaseIssuer,createLeaseTrust,InstallationStore,transaction,type RelayAdmissionConfig,type SignedEnvelope} from '@waitron-cloud/registration';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {connectedVenue,database} from '../../translation/test/fixtures.ts';
import {createAccountApp} from '../src/app.ts';

const origin='https://cloud.example.test';
const bindings={incoming:{socket:{remoteAddress:'192.0.2.20'}}} as HttpBindings;
const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
const pilotEndsAt=new Date(Date.now()+600_000).toISOString();
let db:Awaited<ReturnType<typeof database>>;
let box:Awaited<ReturnType<typeof connectedVenue>>;
let owner:Awaited<ReturnType<typeof createSession>>;
let proof:SignedEnvelope;
let app:ReturnType<typeof createAccountApp>;

function accountApp(production=false, setupExpiresAt:string|undefined=pilotEndsAt, relayOrigin=origin, live=false) {
 const keys={activeKeyId:'test',keys:{test:db.rateKey}};
 const relay:RelayAdmissionConfig={mode:'local-proof',payloadKeys:keys,replayKeys:keys,
  bounds:{version:'test-v1',epoch:'2026-01-01T00:00:00.000Z',windowSeconds:3600,recipientLimit:100,grantLimit:100,queuedPayloadBytes:100000,maxCounterRows:1000,recipientKeys:keys},
  grants:{mode:'local-proof',...(live?{}:{setupExpiresAt}),consentVersion:'local-v1',testOrigin:{environment:'test',origin:relayOrigin,trusted:createLeaseTrust(issuer)},
   policy:{version:'local-v1',units:100,periodSeconds:3600,epoch:'2026-01-01T00:00:00.000Z',excess:'refuse',debit:'retain'},
   verifyOrigin:async()=>{throw new Error('box proof must not call a network verifier');}}};
 return createAccountApp({pool:db.pool,outbox:db.outbox,leaseIssuer:issuer,relay,planMode:live?'existing':'test-venue-levels',
  config:{portalOrigin:origin,production,rateKey:db.rateKey,trustedProxyIps:[]}});
}

before(async()=>{db=await database();});
after(async()=>{await db?.close();});
beforeEach(async()=>{
 await resetSchema(db.pool);
 box=await connectedVenue(db,issuer,origin);
 await db.pool.query("UPDATE venues SET display_name='Café Sol' WHERE id=$1",[box.venueId]);
 proof=link();
 await new InstallationStore(db.pool,issuer,origin).execute('configuration',proof);
 owner=await transaction(db.pool,client=>createSession(client,box.accountId));
 app=accountApp();
});

const link=(lease=box.lease)=>box.proof('configuration',{servicesVersion:2,managementOrigin:'https://box.local:3000'},randomUUID(),lease);
function request(action:'preview'|'approve',body:object=proof,headers:Record<string,string>={},target=app) {
 return target.request(`${origin}/api/account/staff-email/${action}`,{method:'POST',headers:{origin,cookie:`__Host-cloud_session=${owner.token}`,
  'x-csrf-token':owner.csrfToken,'content-type':'application/json',...headers},body:JSON.stringify(body)},bindings);
}
const consent={consent:true,consentVersion:'local-v1',expectedRevision:0,expectedRevoked:false};

async function grantCount(){return (await db.pool.query('SELECT count(*)::int AS count FROM relay_grants')).rows[0].count;}

test('staff email preview requires the owner browser session, Origin and CSRF token',async()=>{
 assert.equal((await request('preview',proof,{cookie:''})).status,401);
 assert.equal((await request('preview',proof,{origin:'https://other.example.test'})).status,403);
 assert.equal((await request('preview',proof,{'x-csrf-token':''})).status,403);
 assert.equal(await grantCount(),0);
});

test('staff email preview is private and only explicit approval writes a grant',async()=>{
 const preview=await request('preview');
 assert.equal(preview.status,200,await preview.clone().text());
 assert.equal(preview.headers.get('cache-control'),'no-store');
 const view=await preview.json();
 assert.equal(view.venueName,'Café Sol');assert.equal(view.revision,0);
 assert.equal(await grantCount(),0);
 assert.equal((await request('approve',{...proof,...consent,consent:false})).status,400);
 assert.equal(await grantCount(),0);
 const approval=await request('approve',{...proof,...consent});
 assert.equal(approval.status,200,await approval.clone().text());
 assert.equal((await approval.json()).revision,1);
 assert.equal(await grantCount(),1);
 const usedLink=await request('approve',{...proof,...consent,expectedRevision:1});
 assert.equal(usedLink.status,400);
 assert.deepEqual(await usedLink.json(),{error:'origin_unverified'});
 const next=link();
 await configuration(next);
 const staleApproval=await request('approve',{...next,...consent});
 assert.equal(staleApproval.status,409);
 assert.deepEqual(await staleApproval.json(),{error:'grant_conflict'});
});

test('staff email account rate limit rejects the next preview',async()=>{
 for(let i=0;i<30;i++)assert.equal((await request('preview')).status,200);
 const limited=await request('preview');
 assert.equal(limited.status,429);assert.ok(Number(limited.headers.get('retry-after'))>0);
});

test('staff email approval refuses production even with pilot settings',async()=>{
 const result=await request('approve',{...proof,...consent},{},accountApp(true));
 assert.equal(result.status,403);
 assert.deepEqual(await result.json(),{error:'relay_disabled'});
 assert.equal(await grantCount(),0);
});

async function configuration(envelope=link(),target=app){
 const response=await target.request(origin+'/api/installations/configuration',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(envelope)},bindings);
 assert.equal(response.status,200,await response.clone().text());
 return response.json();
}

test("the link's message cannot be repeated at the box's address",async()=>{
 const send=(envelope:SignedEnvelope)=>app.request(origin+'/api/installations/configuration',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(envelope)},bindings);
 const repeated=async(envelope:SignedEnvelope)=>{
  const reply=await send(envelope);
  assert.equal(reply.status,400);assert.deepEqual(await reply.json(),{error:'conflict'});
 };
 const stated=link();
 assert.equal((await send(stated)).status,200);
 await repeated(stated);
 assert.equal((await request('approve',{...stated,...consent})).status,200);
 await repeated(stated);
 const plain=box.proof('configuration',{servicesVersion:2},randomUUID(),box.lease);
 for(let i=0;i<2;i++)assert.equal((await send(plain)).status,200);
});

test('a live owner approves on the page and the box learns it, but never in production',async()=>{
 await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[box.venueId]);
 const {lease}=await new InstallationStore(db.pool,issuer,origin).execute('renew',box.proof('renew'));
 const stated=link(lease);
 const live=accountApp(false,undefined,origin,true),production=accountApp(true,undefined,origin,true);
 const first=await configuration(stated,live);
 assert.equal(first.staffEmailApproval,true);assert.deepEqual(first.emailRelay,{version:1,grant:null});
 assert.equal((await configuration(link(lease),production)).staffEmailApproval,undefined);
 assert.equal((await configuration(link(lease),accountApp(false,undefined,'https://different-cloud.example.test',true))).staffEmailApproval,undefined);
 const preview=await request('preview',stated,{},live);
 assert.equal(preview.status,200,await preview.clone().text());
 const view=await preview.json();assert.equal('pilotEndsAt' in view,false);
 const agreed={...stated,...consent,consentVersion:view.consentVersion};
 const refused=await request('approve',agreed,{},production);
 assert.equal(refused.status,403);assert.deepEqual(await refused.json(),{error:'relay_disabled'});
 assert.equal(await grantCount(),0);
 const approved=await request('approve',agreed,{},live);
 assert.equal(approved.status,200,await approved.clone().text());
 const grant=await approved.json();
 const next=box.proof('configuration',{servicesVersion:2},randomUUID(),lease);
 assert.deepEqual((await configuration(next,live)).emailRelay,{version:1,grant:{...grant,remoteLinks:true,paid:true,collectionMail:true,dailyReportStuckOrders:true,invoiceBranding:true}});
 // Production still passes on the agreement it has settings for; it only takes no new one.
 assert.equal((await configuration(next,production)).emailRelay.grant.enabled,true);
});

test('signed configuration advertises approval only for a completed test box with a private origin and a live pilot',async()=>{
 assert.equal((await configuration()).staffEmailApproval,true);
 assert.equal((await configuration(link(),accountApp(false,'2026-01-01T00:00:00.000Z'))).staffEmailApproval,undefined);
 assert.equal((await configuration(link(),accountApp(true))).staffEmailApproval,undefined);
 assert.equal((await configuration(link(),accountApp(false,pilotEndsAt,'https://different-cloud.example.test'))).staffEmailApproval,undefined);
 const check=box.proof('configuration',{servicesVersion:2},randomUUID(),box.lease);
 assert.equal((await configuration(check)).staffEmailApproval,undefined);
 await db.pool.query('UPDATE installations SET setup_pairing_account_id=$2 WHERE id=$1',[box.installationId,box.accountId]);
 assert.equal((await configuration()).staffEmailApproval,undefined);
});
