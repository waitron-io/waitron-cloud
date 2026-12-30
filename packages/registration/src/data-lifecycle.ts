import type {Pool,PoolClient} from 'pg';
import {transaction} from './transaction.ts';

export interface LifecycleRef {venueId:string;revision:number}
export type LifecycleState='active'|'exit preparing'|'read-only until deadline'|'purging'|'purged';
export type LifecycleKind='cancel'|'delete'|'resubscribe'|'export';
export interface LifecycleRequest {
 venueId:string;operationId:string;expectedRevision:number;kind:LifecycleKind;fingerprint:string;effectiveEndAt?:string;
}
export interface LifecycleOperation {
 operationId:string;kind:LifecycleKind;fingerprint:string;revision:number;requestedAt:string;
 effectiveEndAt:string|null;deadlineAt:string|null;claimRevision:number;leaseUntil:string|null;
}
export interface LifecycleEffect {
 operationId:string;effectId:string;requestFingerprint:string;phase:'intent'|'uncertain'|'confirmed'|'refused';resourceReference:string|null;
}
export type LifecycleEffectInput=Omit<LifecycleEffect,'operationId'|'resourceReference'>&{resourceReference?:string};
export interface LifecycleView {
 ref:LifecycleRef;state:LifecycleState;requestedAt:string;effectiveEndAt:string|null;deadlineAt:string|null;
 operations:LifecycleOperation[];effects:LifecycleEffect[];
}
export class LifecycleError extends Error {
 readonly code:'invalid_lifecycle_input'|'lifecycle_unavailable'|'lifecycle_conflict'|'stale_lifecycle_claim'|'effect_uncertain';
 constructor(code:LifecycleError['code']){super(code);this.name='LifecycleError';this.code=code;}
}
function fail(code:LifecycleError['code']):never{throw new LifecycleError(code);}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fingerprint=/^[a-f0-9]{64}$/;
const id=(value:unknown)=>typeof value==='string'&&uuid.test(value);
const revision=(value:unknown)=>Number.isInteger(value)&&Number(value)>=0&&Number(value)<=2147483647;
export function lifecycleDownloadDeadline(end:Date):Date {
 return new Date(end.getTime()+90*24*60*60*1000);
}
function serviceEnd(value:unknown):boolean {
 if(typeof value!=='string')return false;
 const instant=new Date(value),deadline=lifecycleDownloadDeadline(instant);
 return Number.isFinite(instant.getTime())&&instant.getUTCFullYear()>=1&&deadline.getUTCFullYear()<=9999&&instant.toISOString()===value;
}
function validateRequest(input:LifecycleRequest):void {
 if(!input||typeof input!=='object'||Object.keys(input).some(key=>!['venueId','operationId','expectedRevision','kind','fingerprint','effectiveEndAt'].includes(key))
  ||!id(input.venueId)||!id(input.operationId)||!revision(input.expectedRevision)
  ||!['cancel','delete','resubscribe','export'].includes(input.kind)||typeof input.fingerprint!=='string'||!fingerprint.test(input.fingerprint)
  ||input.effectiveEndAt!==undefined&&(input.kind!=='cancel'||!serviceEnd(input.effectiveEndAt)))fail('invalid_lifecycle_input');
}
interface Row {venue_id:string;revision:number;state:LifecycleState;requested_at:Date;effective_end_at:Date|null;deadline_at:Date|null}
interface OperationRow {
 operation_id:string;kind:LifecycleKind;fingerprint:string;expected_revision:number;revision:number;
 requested_effective_end_at:Date|null;requested_at:Date;effective_end_at:Date|null;deadline_at:Date|null;
 claim_revision:number;claim_lifecycle_revision:number|null;lease_until:Date|null;
}
const iso=(value:Date|null)=>value?.toISOString()??null;

type ExitRecoveryWindow={effectiveEndAt:string;deadlineAt:string;expired:boolean};

async function locked(client:PoolClient,ref:LifecycleRef):Promise<Row>{
 if(!ref||!id(ref.venueId)||!revision(ref.revision)||ref.revision<1)fail('invalid_lifecycle_input');
 const row=(await client.query<Row>('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[ref.venueId])).rows[0];
 if(!row||row.revision!==ref.revision)fail('lifecycle_conflict');return row;
}

// A recorded request or outcome grants no permission to run its effect.
// Setup writes the address on completion. Clearing it marks the retained venue as cleaned.
const expiredDemo="venue_kind='demo' AND demo_expires_at<=clock_timestamp() AND setup_address IS NOT NULL";

export class LifecycleStore {
 readonly #pool:Pool;
 constructor(pool:Pool){this.#pool=pool;}

 async purgeExpiredDemos(onFailure:(venueId:string,error:unknown)=>void):Promise<number>{
  const {rows}=await this.#pool.query<{id:string}>(`SELECT id FROM venues WHERE ${expiredDemo} ORDER BY demo_expires_at,id`);
  let removed=0;
  for(const {id} of rows){
   try{if(await this.#purgeExpiredDemo(id))removed++;}
   catch(error){onFailure(id,error);}
   if(removed===25)break;
  }
  return removed;
 }

 async #purgeExpiredDemo(venueId:string):Promise<boolean>{
  return transaction(this.#pool,async client=>{
   const {rows}=await client.query<{locked:boolean}>(`SELECT
    pg_try_advisory_xact_lock(hashtext(current_schema()),hashtext('expired-demo-cleanup:' || $1)) AS locked`,[venueId]);
   if(!rows[0]?.locked)return false;
   const {rows:[venue]}=await client.query<{organisation_id:string;legal_business_id:string}>(`SELECT organisation_id,legal_business_id
    FROM venues WHERE id=$1 AND ${expiredDemo}`,[venueId]);
   if(!venue)return false;
   const {organisation_id:organisationId,legal_business_id:businessId}=venue;

   // Pairing and recovery lock their requests before the organisation, venue or installation.
   // A first passkey or app locks an organisation with a pending handover before the request it ties, which must be open; this deletes finished ones.
   await client.query(`DELETE FROM setup_pairing_attempts WHERE intent='waitron-cloud-pair-demo-v1'
    AND result->>'venueId'=$1`,[venueId]);
   await client.query('DELETE FROM connection_requests WHERE legal_business_id=$1',[businessId]);
   await client.query(`DELETE FROM password_reset_requests WHERE purpose='owner_recovery'
    AND recovery_binding->>'venueId'=$1`,[venueId]);
   // Owner transfer locks the organisation before touching offers or memberships.
   await client.query('UPDATE organisations SET name=NULL WHERE id=$1',[organisationId]);
   await client.query('DELETE FROM owner_transfers WHERE organisation_id=$1',[organisationId]);
   await client.query('DELETE FROM organisation_memberships WHERE organisation_id=$1',[organisationId]);
   await client.query(`UPDATE venues SET display_name=NULL,setup_address=NULL,
    invoice_letters=NULL,invoice_letters_tax_number=NULL WHERE id=$1`,[venueId]);
   await client.query('DELETE FROM translation_consents WHERE venue_id=$1',[venueId]);
   const {rows:installations}=await client.query<{id:string}>(`SELECT id FROM installations
    WHERE venue_id=$1 ORDER BY id FOR UPDATE`,[venueId]);
   const installationIds=installations.map(installation=>installation.id);
   await client.query('DELETE FROM guest_menus WHERE venue_id=$1',[venueId]);
   await client.query('DELETE FROM menu_blocks WHERE venue_id=$1',[venueId]);
   await client.query('DELETE FROM remote_hostnames WHERE venue_id=$1',[venueId]);
   await client.query('DELETE FROM remote_placements WHERE venue_id=$1',[venueId]);
   for(const table of ['installation_observations','installation_operations','installation_revocations',
    'installation_error_reports','address_lookup_calls','installation_services','staff_certificate_exchange',
    'remote_probe_observations','remote_hostname_changes','remote_cell_moves']){
    await client.query(`DELETE FROM ${table} WHERE installation_id=ANY($1::uuid[])`,[installationIds]);
   }
   await client.query('DELETE FROM address_lookup_stopped_venues WHERE venue_id=$1',[venueId]);
   await client.query('DELETE FROM installations WHERE id=ANY($1::uuid[])',[installationIds]);
   // The audit rows and the one-demo binding keep their original identifiers.
   await client.query('UPDATE legal_businesses SET name=NULL,country_code=NULL WHERE id=$1',[businessId]);
   return true;
  });
 }

 // Lock the venue even before a lifecycle exists so a first cancellation waits for the download decision.
 static async readExitRecovery(client:PoolClient,venueId:string):Promise<{allowed:boolean;window?:ExitRecoveryWindow}>{
  const venue=await client.query('SELECT id FROM venues WHERE id=$1 FOR KEY SHARE',[venueId]);
  if(!venue.rowCount)return {allowed:false};
  const {rows:[row]}=await client.query<Pick<Row,'state'>>('SELECT state FROM data_lifecycles WHERE venue_id=$1 FOR SHARE',[venueId]);
  if(!row)return {allowed:true};
  if(row.state==='purging'||row.state==='purged')return {allowed:false};
  // Read the database clock after any lock wait and compare at database precision.
  const {rows:[window]}=await client.query<{effective_end_at:Date;deadline_at:Date;expired:boolean}>(`SELECT effective_end_at,deadline_at,deadline_at<=clock.now AS expired
   FROM data_lifecycles CROSS JOIN (SELECT clock_timestamp() AS now) AS clock
   WHERE venue_id=$1 AND effective_end_at<=clock.now`,[venueId]);
  if(!window)return {allowed:true};
  return {allowed:!window.expired,window:{effectiveEndAt:window.effective_end_at.toISOString(),deadlineAt:window.deadline_at.toISOString(),expired:window.expired}};
 }

 async request(input:LifecycleRequest):Promise<LifecycleRef>{
  // Bind the operation before borrowing a connection; callers retain their input object.
  const request={...input};
  validateRequest(request);
  return transaction(this.#pool,client=>this.requestOn(client,request));
 }

 async requestOn(client:PoolClient,input:LifecycleRequest):Promise<LifecycleRef>{
  input={...input};
  validateRequest(input);
  if(!(await client.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[input.venueId])).rowCount)fail('lifecycle_unavailable');
  const row=(await client.query<Row>('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[input.venueId])).rows[0];
  const prior=(await client.query<OperationRow>('SELECT * FROM data_lifecycle_operations WHERE venue_id=$1 AND operation_id=$2',[input.venueId,input.operationId])).rows[0];
  if(prior){
   if(prior.kind!==input.kind||prior.fingerprint!==input.fingerprint||prior.expected_revision!==input.expectedRevision
    ||iso(prior.requested_effective_end_at)!==(input.effectiveEndAt??null))fail('lifecycle_conflict');
   return {venueId:input.venueId,revision:prior.revision};
  }
  if((row?.revision??0)!==input.expectedRevision||input.expectedRevision===2147483647)fail('lifecycle_conflict');
  const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
  if(row&&(row.state==='purging'||row.state==='purged'||input.kind==='resubscribe'&&row.deadline_at!==null&&row.deadline_at.getTime()<=now.getTime()))fail('lifecycle_unavailable');
  let end=row?.effective_end_at??null;
  if(input.kind==='cancel'){
   if(end&&input.effectiveEndAt!==undefined&&end.toISOString()!==input.effectiveEndAt)fail('lifecycle_conflict');
   end??=input.effectiveEndAt===undefined?now:new Date(input.effectiveEndAt);
  }
  if(input.kind==='cancel'||input.kind==='delete')
   await client.query('UPDATE billing_venues SET plan_chosen=false WHERE venue_id=$1 AND plan_chosen',[input.venueId]);
  const deadline=end?lifecycleDownloadDeadline(end):null;
  const next=input.expectedRevision+1;
  const state=(!row||row.state==='active')&&(input.kind==='cancel'||input.kind==='delete')?'exit preparing':row?.state??'active';
  await client.query(`INSERT INTO data_lifecycles(venue_id,revision,state,requested_at,effective_end_at,deadline_at)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(venue_id) DO UPDATE SET revision=$2,state=$3,requested_at=$4,
   effective_end_at=COALESCE(data_lifecycles.effective_end_at,$5),deadline_at=COALESCE(data_lifecycles.deadline_at,$6)`,
  [input.venueId,next,state,now,end,deadline]);
  await client.query("UPDATE data_lifecycle_effects SET phase='uncertain' WHERE venue_id=$1 AND phase='intent'",[input.venueId]);
  await client.query('UPDATE data_lifecycle_operations SET lease_until=NULL,claim_lifecycle_revision=NULL WHERE venue_id=$1',[input.venueId]);
  await client.query(`INSERT INTO data_lifecycle_operations(venue_id,operation_id,kind,fingerprint,expected_revision,revision,requested_effective_end_at,requested_at,effective_end_at,deadline_at)
   SELECT $1,$2,$3,$4,$5,$6,$7,$8,effective_end_at,deadline_at FROM data_lifecycles WHERE venue_id=$1`,[input.venueId,input.operationId,input.kind,input.fingerprint,input.expectedRevision,next,input.effectiveEndAt??null,now]);
  return {venueId:input.venueId,revision:next};
 }

 async read(venueId:string):Promise<LifecycleView>{
  if(!id(venueId))fail('invalid_lifecycle_input');
  return transaction(this.#pool,async client=>{
   const row=(await client.query<Row>('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR SHARE',[venueId])).rows[0];
   if(!row)fail('lifecycle_unavailable');
   const operations=(await client.query<OperationRow>('SELECT * FROM data_lifecycle_operations WHERE venue_id=$1 ORDER BY revision',[venueId])).rows;
   const effects=(await client.query('SELECT * FROM data_lifecycle_effects WHERE venue_id=$1 ORDER BY operation_id,effect_id',[venueId])).rows;
   return {ref:{venueId,revision:row.revision},state:row.state,requestedAt:row.requested_at.toISOString(),effectiveEndAt:iso(row.effective_end_at),deadlineAt:iso(row.deadline_at),
    operations:operations.map(op=>({operationId:op.operation_id,kind:op.kind,fingerprint:op.fingerprint,revision:op.revision,requestedAt:op.requested_at.toISOString(),
     effectiveEndAt:iso(op.effective_end_at),deadlineAt:iso(op.deadline_at),claimRevision:op.claim_revision,leaseUntil:iso(op.lease_until)})),
    effects:effects.map(effect=>({operationId:effect.operation_id,effectId:effect.effect_id,requestFingerprint:effect.request_fingerprint,phase:effect.phase,resourceReference:effect.resource_reference}))};
  });
 }

 async claim(ref:LifecycleRef,operationId:string):Promise<{claimRevision:number}|null>{
  ref={...ref};
  if(!id(operationId))fail('invalid_lifecycle_input');
  return transaction(this.#pool,async client=>{
   await locked(client,ref);
   const operation=(await client.query<OperationRow>('SELECT * FROM data_lifecycle_operations WHERE venue_id=$1 AND operation_id=$2',[ref.venueId,operationId])).rows[0];
   if(!operation)return null;
   const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
   if((await client.query('SELECT 1 FROM data_lifecycle_operations WHERE venue_id=$1 AND lease_until>$2',[ref.venueId,now])).rowCount)return null;
   if(operation.claim_revision>=2147483647)fail('lifecycle_conflict');
   // A vanished claimant cannot tell us whether its recorded call reached the outside service.
   await client.query("UPDATE data_lifecycle_effects SET phase='uncertain' WHERE venue_id=$1 AND phase='intent'",[ref.venueId]);
   const claimRevision=operation.claim_revision+1;
   await client.query(`UPDATE data_lifecycle_operations SET claim_revision=$3,claim_lifecycle_revision=$4,
    lease_until=$5::timestamptz+interval '60 seconds' WHERE venue_id=$1 AND operation_id=$2`,[ref.venueId,operationId,claimRevision,ref.revision,now]);
   return {claimRevision};
  });
 }

 async recordEffect(ref:LifecycleRef,operationId:string,claimRevision:number,effect:LifecycleEffectInput):Promise<void>{
  ref={...ref};effect={...effect};
  if(!id(operationId)||!revision(claimRevision)||claimRevision<1||!effect||typeof effect!=='object'
   ||Object.keys(effect).some(key=>!['effectId','requestFingerprint','phase','resourceReference'].includes(key))
   ||!id(effect.effectId)||typeof effect.requestFingerprint!=='string'||!fingerprint.test(effect.requestFingerprint)
   ||!['intent','uncertain','confirmed','refused'].includes(effect.phase)
   ||effect.resourceReference!==undefined&&(typeof effect.resourceReference!=='string'||!/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,255}$/.test(effect.resourceReference)))fail('invalid_lifecycle_input');
  await transaction(this.#pool,async client=>{
   await locked(client,ref);
   const op=(await client.query<OperationRow>('SELECT * FROM data_lifecycle_operations WHERE venue_id=$1 AND operation_id=$2',[ref.venueId,operationId])).rows[0];
   const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
   if(!op||op.claim_revision!==claimRevision||op.claim_lifecycle_revision!==ref.revision||op.lease_until===null||op.lease_until.getTime()<=now.getTime())fail('stale_lifecycle_claim');
   const prior=(await client.query('SELECT * FROM data_lifecycle_effects WHERE venue_id=$1 AND operation_id=$2 AND effect_id=$3',[ref.venueId,operationId,effect.effectId])).rows[0];
   const resource=effect.resourceReference??null;
   if(prior){
    if(prior.request_fingerprint!==effect.requestFingerprint||prior.resource_reference!==null&&prior.resource_reference!==resource)fail('lifecycle_conflict');
    if(prior.phase==='confirmed'||prior.phase==='refused'){
     if(prior.phase!==effect.phase||prior.resource_reference!==resource)fail('lifecycle_conflict');return;
    }
    if(effect.phase==='intent')fail('effect_uncertain');
    await client.query('UPDATE data_lifecycle_effects SET phase=$4,resource_reference=$5 WHERE venue_id=$1 AND operation_id=$2 AND effect_id=$3',
     [ref.venueId,operationId,effect.effectId,effect.phase,resource]);
   }else{
    if(effect.phase!=='intent')fail('lifecycle_conflict');
    if((await client.query("SELECT 1 FROM data_lifecycle_effects WHERE venue_id=$1 AND phase IN ('intent','uncertain')",[ref.venueId])).rowCount)fail('effect_uncertain');
    await client.query('INSERT INTO data_lifecycle_effects(venue_id,operation_id,effect_id,request_fingerprint,phase,resource_reference) VALUES($1,$2,$3,$4,$5,$6)',
     [ref.venueId,operationId,effect.effectId,effect.requestFingerprint,effect.phase,resource]);
   }
  });
 }
}
