import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {BillingStore,createLeaseIssuer,transaction,type PlanMode} from '@waitron-cloud/registration';
import {endSession} from '@waitron-cloud/identity';
import {database} from './fixtures.ts';
import {createAccountApp} from '../src/app.ts';
import {anotherCopy,machineTarget,otherTarget,recoveryFixture,origin} from '../../backups/test/fixtures/recovery-v2.ts';
import {event} from '../../registration/test/fixtures/venue-service.ts';
let db:Awaited<ReturnType<typeof database>>;
before(async()=>{db=await database();});after(async()=>db?.close());
let fixtureNumber=0;
async function fixture(customerSnapshotsOnly=false,planMode?:PlanMode){
 const f=await recoveryFixture(db);const scopes:string[]=[];let grants=0,credentialBytes=6,ahead=0,duringGrant:undefined|(()=>Promise<void>);
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},...(planMode?{planMode}:{}),leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),captures:{customerSnapshotsOnly,vault:f.vault,objects:()=>f.store,async grant(_location,{scope}){grants++;scopes.push(scope);await duringGrant?.();return {credentials:{accessKeyId:'access',secretAccessKey:'s'.repeat(credentialBytes),sessionToken:'temporary'},expiresAt:new Date(Date.now()+900000+ahead).toISOString()};}}});
 const bindings={incoming:{socket:{remoteAddress:'192.0.2.'+(++fixtureNumber)}}};
 const post=(action:string,body:unknown,owner=false,headers:Record<string,string>={})=>app.request(origin+(owner?'/api/account/recovery/':'/api/recovery/')+action,{method:'POST',headers:{'content-type':'application/json',...(owner?{origin,cookie:'__Host-cloud_session='+f.session.token,'x-csrf-token':f.session.csrfToken}:{}),...headers},body:typeof body==='string'?body:JSON.stringify(body)},bindings);
 return {...f,post,app,bindings,grants:()=>grants,scopes,setCredentialBytes:(bytes:number)=>{credentialBytes=bytes;},setAhead:(ms:number)=>{ahead=ms;},duringGrant:(hook?:()=>Promise<void>)=>{duringGrant=hook;}};
}
test('the preparation account issues a restore grant for the snapshot selected by the replacement box',async()=>{
 const f=await fixture(true),t=machineTarget();
 assert.equal((await f.post('start',t.envelope('start'))).status,200);
 const inspect=()=>f.post('inspect',{requestId:t.id,code:t.code,venueId:f.installed.venueId},true,{'x-waitron-recovery-sources':'1'});
 const ineligible=await inspect();
 assert.equal(ineligible.status,200);
 assert.deepEqual((await ineligible.json()).snapshotCheck,{venueId:f.installed.venueId,status:'unavailable'});
 const approval={requestId:t.id,code:t.code,source:'snapshot',venueId:f.installed.venueId,oldServerUnavailable:'true',acceptDataLoss:'true'};
 const denied=await f.post('approve',approval,true);
 assert.equal(denied.status,403);
 assert.deepEqual(await denied.json(),{error:'permission_denied'});
 await db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[f.installed.venueId,f.owner.accountId]);
 const demo=await inspect();
 assert.equal(demo.status,200);
 assert.deepEqual((await demo.json()).snapshotCheck,{venueId:f.installed.venueId,status:'unavailable'});
 await db.pool.query("UPDATE venues SET venue_kind='preparation',demo_account_id=NULL,demo_expires_at=NULL WHERE id=$1",[f.installed.venueId]);
 const eligible=await inspect();
 assert.equal(eligible.status,200);
 assert.deepEqual((await eligible.json()).snapshotCheck,{venueId:f.installed.venueId,status:'checked'});
 assert.equal((await f.post('approve',approval,true)).status,200);
 assert.equal((await f.post('select',t.envelope('select',f.point.id))).status,200);
 const read=await f.post('read',t.envelope('read',f.point.digest));
 assert.equal(read.status,200);
 const grant=await read.json();
 assert.equal(grant.point.id,f.point.id);
 assert.equal(grant.recoveryKey,f.capture.keys.recoveryKey);
 assert.equal(f.grants(),1);
});
for(const action of ['read','restored'] as const)test(`a lapsed approving session asks for fresh proof on machine ${action}`,async()=>{
 const f=await fixture(),t=machineTarget();await f.post('start',t.envelope('start'));
 await f.post('approve',{requestId:t.id,code:t.code,pointId:f.point.id,oldServerUnavailable:'true',acceptDataLoss:'true'},true);
 await transaction(db.pool,client=>endSession(client,f.session.token));
 const response=await f.post(action,t.envelope(action,f.point.digest));
 assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:'proof_required'});assert.equal(f.grants(),0);
 assert.equal((await db.pool.query('SELECT status FROM backup_recoveries WHERE id=$1',[t.id])).rows[0].status,'pending');
});
for(const admission of ['enrollment','proof'] as const)test(`backup recovery approval requires ${admission} before creating an operation`,async()=>{
 const f=await fixture(),t=machineTarget();
 if(admission==='enrollment')await db.pool.query('DELETE FROM cloud_passkeys WHERE account_id=$1',[f.owner.accountId]);
 else await db.pool.query('UPDATE cloud_sessions SET action_proved_at=NULL WHERE account_id=$1',[f.owner.accountId]);
 assert.equal((await f.post('start',t.envelope('start'))).status,200);
 const response=await f.post('approve',{requestId:t.id,code:t.code,pointId:f.point.id,oldServerUnavailable:'true',acceptDataLoss:'true'},true);
 assert.equal(response.status,403);
 assert.deepEqual(await response.json(),{error:admission==='enrollment'?'enrollment_required':'proof_required'});
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_recoveries WHERE id=$1',[t.id])).rows[0].count,'0');
 assert.equal((await db.pool.query('SELECT operation_id FROM backup_recovery_requests WHERE id=$1',[t.id])).rows[0].operation_id,null);
 assert.equal(f.grants(),0);
});
test('only an authorised approval refused by an open recovery gets its stored expiry',async()=>{
 // Each fixture advances the verification policy, so create the point used below last.
 const unrelated=await fixture(),f=await fixture(),first=machineTarget(),second=machineTarget();
 const approval=(target:typeof first)=>({requestId:target.id,code:target.code,pointId:f.point.id,oldServerUnavailable:'true',acceptDataLoss:'true'});
 for(const target of [first,second])assert.equal((await f.post('start',target.envelope('start'))).status,200);
 const approved=await f.post('approve',approval(first),true);
 assert.equal(approved.status,200);
 const {operation}=await approved.json();
 const denied=await unrelated.post('approve',approval(second),true);
 assert.equal(denied.status,403);
 assert.deepEqual(await denied.json(),{error:'permission_denied'});
 const refused=await f.post('approve',approval(second),true);
 assert.equal(refused.status,409);
 assert.deepEqual(await refused.json(),{error:'recovery_active',recoveryExpiresAt:operation.expiresAt});
});
test('machine HTTP negotiates v2 and returns the same approved verification on metadata and download',async()=>{
 const f=await fixture(),t=machineTarget();
 const start=await f.post('start',t.envelope('start'));assert.equal(start.status,200);assert.equal((await start.json()).version,2);
 const owner=await f.post('approve',{requestId:t.id,code:t.code,pointId:f.point.id,oldServerUnavailable:'true',acceptDataLoss:'true'},true);assert.equal(owner.status,200);assert(!JSON.stringify(await owner.json()).includes('recoveryKey'));
 const info=await f.post('info',t.envelope('info'));assert.equal(info.status,200);const metadata=await info.json();assert.equal(metadata.version,2);assert.deepEqual(metadata.verification.target,t.target);assert(!('keys' in metadata));assert(!('recoveryKey' in metadata));
 const read=await f.post('read',t.envelope('read',f.point.digest));assert.equal(read.status,200);const grant=await read.json();assert.equal(grant.version,2);assert.deepEqual(grant.verification,metadata.verification);assert.equal(grant.recoveryKey,f.capture.keys.recoveryKey);assert(!JSON.stringify(grant).includes(f.capture.keys.streamKey));assert.equal(f.grants(),1);
 const restored=await f.post('restored',t.envelope('restored',f.point.digest));assert.deepEqual(await restored.json(),{version:2,status:'restored'});
 const bad=await f.post('read',t.envelope('read',f.point.digest,Date.now(),origin,1));assert.equal(bad.status,401);assert.equal(f.grants(),1);
});
test('source inspection checks only the requested box’s target and venue',async()=>{
 const foreign=await fixture(),f=await fixture(),matching=machineTarget(),other=machineTarget(otherTarget()),legacy=machineTarget();
 const venueId=f.installed.venueId,headers={'x-waitron-recovery-sources':'1'};
 const started=await f.post('start',matching.envelope('start'));
 assert.equal(started.status,200);
 const {expiresAt}=await started.json();
 assert.equal((await f.post('start',other.envelope('start'))).status,200);
 assert.equal((await f.post('start',legacy.envelope('start','',Date.now(),origin,1))).status,200);
 const body={requestId:matching.id,code:matching.code};
 const oldReply=await f.post('inspect',body,true);
 assert.equal(oldReply.status,200);
 assert.deepEqual(await oldReply.json(),{requestId:matching.id,state:'awaiting_owner',expiresAt,operationId:null,operation:null,replacement:null});
 const inspected=await f.post('inspect',body,true,headers);
 assert.equal(inspected.status,200);
 assert.equal((await inspected.json()).acceptedSource,'snapshot');
 const stream=await f.post('inspect',{requestId:legacy.id,code:legacy.code},true,headers);
 assert.equal(stream.status,200);
 assert.equal((await stream.json()).acceptedSource,'continuous');
 for(const [target,status] of [[matching,'checked'],[other,'none']] as const){
  const checked=await f.post('inspect',{requestId:target.id,code:target.code,venueId},true,headers);
  assert.equal(checked.status,200);
  assert.deepEqual((await checked.json()).snapshotCheck,{venueId,status});
 }
 const denied=await foreign.post('inspect',{...body,venueId},true,headers);
 assert.equal(denied.status,403);
 assert.deepEqual(await denied.json(),{error:'permission_denied'});
 assert.equal(f.grants(),0);
 const {rows}=await db.pool.query('SELECT operation_id FROM backup_recovery_requests WHERE id=$1',[matching.id]);
 assert.equal(rows[0].operation_id,null);
});

test('snapshot inspection shares the existing request-code limit',async()=>{
 const f=await fixture(),t=machineTarget(),headers={'x-waitron-recovery-sources':'1'};
 assert.equal((await f.post('start',t.envelope('start'))).status,200);
 const body={requestId:t.id,venueId:f.installed.venueId};
 for(let attempt=0;attempt<5;attempt++)assert.equal((await f.post('inspect',{...body,code:'00000000'},true,headers)).status,410);
 const inspect=await f.post('inspect',{requestId:t.id,code:t.code},true);
 assert.equal(inspect.status,410);
 assert.deepEqual(await inspect.json(),{error:'unavailable'});
});

test('one box address and one account each get 120 recovery requests a minute',async()=>{
 const f=await fixture(),t=machineTarget();
 assert.equal((await f.requests.machine('start',t.envelope('start'))).version,2);
 const inspect=(address:string)=>f.app.request(origin+'/api/account/recovery/inspect',{method:'POST',headers:{'content-type':'application/json',origin,cookie:'__Host-cloud_session='+f.session.token,'x-csrf-token':f.session.csrfToken},body:JSON.stringify({requestId:t.id,code:t.code})},{incoming:{socket:{remoteAddress:address}}});
 for(let n=1;n<=120;n++){
  assert.equal((await f.post('status',t.envelope('status'))).status,200);
  assert.equal((await inspect('198.51.100.'+n)).status,200);
 }
 assert.equal((await f.post('status',t.envelope('status'))).status,429);
 assert.equal((await inspect('198.51.100.200')).status,429);
});

test('machine HTTP accepts a 32-owner target above the generic 16KiB body cap without widening owner forms',async()=>{
 const f=await fixture(),target=otherTarget();for(const m of target.modules){m.packageVersion='v'.repeat(256);}
 // Recompute a valid large descriptor independently of the HTTP reader.
 const {backupVerificationTargetDigests}=await import('../../backups/src/verification-protocol.ts');Object.assign(target,backupVerificationTargetDigests(target));
 const t=machineTarget(target),body=JSON.stringify(t.envelope('start'));assert(Buffer.byteLength(body)>16384);assert(Buffer.byteLength(JSON.stringify(target))<=30000);
 const response=await f.post('start',body);assert.equal(response.status,200);assert.equal((await response.json()).version,2);
 assert.equal((await f.post('inspect',JSON.stringify({requestId:t.id,code:t.code,extra:'x'.repeat(17000)}),true)).status,413);
});
for(const fault of ['duplicate-root','duplicate-nested','unknown','mixed','tamper','oversized-target','oversized-body','utf8','trailing','exponent'] as const)test(`machine HTTP refuses ${fault} before a request or grant exists`,async()=>{
 const f=await fixture(),t=machineTarget();let raw=JSON.stringify(t.envelope('start'));
 if(fault==='duplicate-root')raw=raw.replace('"version":2','"version":1,"vers\\u0069on":2');
 if(fault==='duplicate-nested')raw=raw.replace('"fingerprint":','"fingerprint":"'+'f'.repeat(64)+'","fingerpr\\u0069nt":');
 if(fault==='unknown')raw=raw.replace('{','{"extra":true,');
 if(fault==='mixed')raw=raw.replace('"version":2','"version":1');
 if(fault==='tamper')raw=raw.replace(t.target.digest,'0'.repeat(64));
 if(fault==='oversized-target'){const target=otherTarget(64);for(const m of target.modules)m.packageVersion='v'.repeat(256);const {backupVerificationTargetDigests}=await import('../../backups/src/verification-protocol.ts');Object.assign(target,backupVerificationTargetDigests(target));raw=JSON.stringify(machineTarget(target).envelope('start'));assert(Buffer.byteLength(JSON.stringify(target))>30000);assert(Buffer.byteLength(raw)<65536);}
 if(fault==='oversized-body')raw+=' '.repeat(65536);
 if(fault==='trailing')raw+='{}';
 if(fault==='exponent')raw=raw.replace('"version":2','"version":2e0');
 let response:Response;
 if(fault==='utf8'){const at=raw.indexOf('"payload":"')+11;response=await f.app.request(origin+'/api/recovery/start',{method:'POST',headers:{'content-type':'application/json'},body:Buffer.concat([Buffer.from(raw.slice(0,at)),Buffer.from([0xff]),Buffer.from(raw.slice(at+1))])},f.bindings);}
 else response=await f.post('start',raw);
 assert.equal(response.status,fault==='oversized-body'?413:400);
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_recovery_requests WHERE id=$1',[t.id])).rows[0].count,'0');assert.equal(f.grants(),0);
});

test('v2 refuses a provider grant that would exceed Waitron’s 65536-byte response budget',async()=>{
 const f=await fixture(),t=machineTarget();await f.post('start',t.envelope('start'));
 await f.post('approve',{requestId:t.id,code:t.code,pointId:f.point.id,oldServerUnavailable:'true',acceptDataLoss:'true'},true);
 f.setCredentialBytes(65536);const response=await f.post('read',t.envelope('read',f.point.digest));
 assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'temporarily_unavailable'});
});

test('a restore passes with the storage clock 5 seconds ahead and is refused at 2 minutes',async()=>{
 const f=await fixture(),t=machineTarget();await f.post('start',t.envelope('start'));
 await f.post('approve',{requestId:t.id,code:t.code,pointId:f.point.id,oldServerUnavailable:'true',acceptDataLoss:'true'},true);
 const read=()=>f.post('read',t.envelope('read',f.point.digest));
 f.setAhead(5000);assert.equal((await read()).status,200);
 f.setAhead(120000);const late=await read();
 assert.equal(late.status,503);assert.deepEqual(await late.json(),{error:'temporarily_unavailable'});
});

test('machine reader bounds advertised and split streamed bytes before parsing',async()=>{
 const {readRecoveryMachineBody}=await import('../src/recovery-machine-body.ts');
 const body=JSON.stringify(machineTarget().envelope('start'));
 await assert.rejects(readRecoveryMachineBody(new Request(origin,{method:'POST',headers:{'content-type':'application/json','content-length':'65537'},body}),false),e=>e instanceof Error&&'status' in e&&e.status===413);
 let cancelled=false;
 const stream=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new Uint8Array(40000));controller.enqueue(new Uint8Array(40000));},cancel(){cancelled=true;}});
 await assert.rejects(readRecoveryMachineBody(new Request(origin,{method:'POST',headers:{'content-type':'application/json'},body:stream,duplex:'half'} as RequestInit),false),e=>e instanceof Error&&'status' in e&&e.status===413);assert(cancelled);
});
test('machine reader rejects aborted requests and cancels a stalled stream on abort',async()=>{
 const {readRecoveryMachineBody}=await import('../src/recovery-machine-body.ts');
 const aborted=new AbortController();aborted.abort();
 await assert.rejects(readRecoveryMachineBody(new Request(origin,{method:'POST',headers:{'content-type':'application/json'},body:'{}',signal:aborted.signal}),false),e=>e instanceof Error&&'status' in e&&e.status===408);
 const controller=new AbortController();let cancelled=false,readStarted!:()=>void;const reading=new Promise<void>(resolve=>{readStarted=resolve;});
 const body=new ReadableStream<Uint8Array>({pull(){readStarted();},cancel(){cancelled=true;}});
 const pending=readRecoveryMachineBody(new Request(origin,{method:'POST',headers:{'content-type':'application/json'},body,signal:controller.signal,duplex:'half'} as RequestInit),false);
 const refused=assert.rejects(pending,e=>e instanceof Error&&'status' in e&&e.status===408);await reading;controller.abort();await refused;assert(cancelled);
});
for(const fault of ['version','missing-id','start-id','payload-bound','signature-bound','content-type','encoding'] as const)test(`machine reader preserves ${fault} rejection`,async()=>{
 const {readRecoveryMachineBody}=await import('../src/recovery-machine-body.ts');
 const proof:Record<string,unknown>={...machineTarget().envelope('start')};
 if(fault==='version')proof.version=3;
 if(fault==='start-id')proof.id='11111111-1111-4111-8111-111111111111';
 if(fault==='payload-bound')proof.payload='a'.repeat(2049);
 if(fault==='signature-bound')proof.signature='a'.repeat(87);
 const headers={'content-type':fault==='content-type'?'text/plain':'application/json',...(fault==='encoding'?{'content-encoding':'gzip'}:{})};
 await assert.rejects(readRecoveryMachineBody(new Request(origin,{method:'POST',headers,body:JSON.stringify(proof)}),fault==='missing-id'),e=>e instanceof Error&&'status' in e&&e.status===(fault==='content-type'||fault==='encoding'?415:400));
});

test('signed box requests list and select a copy after venue-only approval',async()=>{
 const f=await fixture(),t=machineTarget();
 const expectError=async(action:string,body:unknown,status:number,error:string)=>{
  const response=await f.post(action,body);
  assert.equal(response.status,status);
  assert.deepEqual(await response.json(),{error});
 };
 assert.equal((await f.post('start',t.envelope('start'))).status,200);
 await expectError('points',t.envelope('points'),409,'approval_required');
 const forged=t.envelope('points');
 forged.signature=machineTarget().sign(Buffer.from(forged.payload,'base64url'));
 await expectError('points',forged,401,'invalid_proof');
 const approval=await f.post('approve',{requestId:t.id,code:t.code,source:'snapshot',venueId:f.installed.venueId,oldServerUnavailable:'true',acceptDataLoss:'true'},true);
 assert.equal(approval.status,200);
 const {operation}=await approval.json();
 assert.equal(operation.pointId,null);
 await expectError('info',t.envelope('info'),409,'selection_required');
 await expectError('read',t.envelope('read'),409,'selection_required');
 await expectError('restored',t.envelope('restored'),401,'invalid_proof');
 assert.equal(f.grants(),0);
 const list=await f.post('points',t.envelope('points'));
 assert.equal(list.status,200);
 assert.deepEqual(await list.json(),{version:2,venueId:f.installed.venueId,operationExpiresAt:operation.expiresAt,points:[{...f.point,verification:'verified'}]});
 await expectError('select',t.envelope('select',f.point.id,Date.now(),origin,1),401,'invalid_proof');
 const selected=await f.post('select',t.envelope('select',f.point.id));
 assert.equal(selected.status,200);
 const metadata=await selected.json();
 assert.equal(metadata.point.id,f.point.id);
 assert.deepEqual(metadata.verification.target,t.target);
 assert.deepEqual(await (await f.post('info',t.envelope('info'))).json(),metadata);
 const read=await f.post('read',t.envelope('read',f.point.digest));
 assert.equal(read.status,200);
 assert.equal((await read.json()).recoveryKey,f.capture.keys.recoveryKey);
 assert.equal(f.grants(),1);
 assert.equal((await f.post('close',{requestId:t.id,code:t.code},true)).status,200);
 await expectError('points',t.envelope('points'),410,'unavailable');
});

for(const mode of ['existing','test-venue-levels'] as const)for(const identical of [false,true])test(`changing copy${identical?' to one with identical bytes':''} while storage access is issued releases no key in ${mode} mode`,async context=>{
 const f=await fixture(false,mode),t=machineTarget();
 if(mode==='test-venue-levels'){
  const billing=new BillingStore(db.pool),scope={organisationId:f.owner.organisationId,legalBusinessId:f.owner.legalBusinessId};
  await billing.execute(scope,event(),{type:'ensure_business'});
  const {revision}=await billing.venue(scope,f.installed.venueId);
  await billing.transition(scope,event(),{type:'set_venue',venueId:f.installed.venueId,expectedRevision:revision,value:{level:'connected',connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
 }
 const other=await anotherCopy(db.pool,f,identical?{bytes:f.objects.get(f.point.objectKey)!}:{});
 assert.notEqual(other.id,f.point.id);
 assert.equal(other.digest===f.point.digest,identical);
 assert.equal((await f.post('start',t.envelope('start'))).status,200);
 assert.equal((await f.post('approve',{requestId:t.id,code:t.code,source:'snapshot',venueId:f.installed.venueId,oldServerUnavailable:'true',acceptDataLoss:'true'},true)).status,200);
 assert.equal((await f.post('select',t.envelope('select',f.point.id))).status,200);
 const info=context.mock.method(console,'info',()=>{}),released=()=>info.mock.calls.map(call=>call.arguments).filter(([message])=>message==='Cloud recovery copy released');
 let changed:number|undefined;
 f.duringGrant(async()=>{changed=(await f.post('select',t.envelope('select',other.id))).status;});
 const refused=await f.post('read',t.envelope('read',f.point.digest));
 assert.equal(changed,200);
 assert.equal(refused.status,401);
 assert.deepEqual(await refused.json(),{error:'invalid_proof'});
 assert.deepEqual(released(),[]);
 f.duringGrant();
 const read=await f.post('read',t.envelope('read',other.digest));
 assert.equal(read.status,200);
 assert.equal((await read.json()).point.id,other.id);
 assert.deepEqual(released(),[['Cloud recovery copy released',t.id,other.id]]);
 assert.equal(f.grants(),2);
 assert.deepEqual(f.scopes,[f.point.objectKey,other.objectKey]);
});

test('pending month replies contain no grant and expired proofs cannot retry',async()=>{
 const f=await fixture(),t=machineTarget(),id=f.point.id;
 await f.post('start',t.envelope('start'));
 const approval=await f.post('approve',{requestId:t.id,code:t.code,source:'snapshot',venueId:f.installed.venueId,oldServerUnavailable:'true',acceptDataLoss:'true'},true);
 const {operation}=await approval.json();
 await db.pool.query("UPDATE backup_points SET weekly=true,paris_only=true,paris_month='2026-07-01' WHERE id=$1",[id]);
 await db.pool.query("UPDATE backup_jobs SET status='completed' WHERE target_id=$1",[id]);
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 const pending=await f.post('select',t.envelope('select',id));
 assert.deepEqual(await pending.json(),{version:2,checking:id,operationExpiresAt:operation.expiresAt});
 assert.equal((await f.post('read',t.envelope('read'))).status,409);
 assert.equal(f.grants(),0);
 await db.pool.query("UPDATE backup_jobs SET status='failed' WHERE target_id=$1",[id]);
 assert.equal((await f.post('select',t.envelope('select',id,Date.now()-61000))).status,401);
 assert.equal((await db.pool.query('SELECT status FROM backup_jobs WHERE target_id=$1',[id])).rows[0].status,'failed');
});
