import {RecoveryCodes,recoveryCodeKeysFromEnv,type RecoveryCodeKeys} from './recovery-codes.ts';
import {verify} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {recordSecurityAuditEvent,requireConnectionProof,transaction,type PlanMode} from '@waitron-cloud/registration';
import {BackupRecovery,decode,publicKey,type RecoveryApprovalInput} from './recovery.ts';
import {backupFail,uuid,uniqueViolation} from './catalogue.ts';
import type {BackupKeyVault} from './keys.ts';
import {recoveryNegotiation,requestPayloadV2,type RecoveryMachineEnvelope} from './recovery-v2.ts';
import type {BackupVerificationTarget} from './verification-protocol.ts';
import {recoveryTransaction,type ManagedStreamAuthority} from './managed-streams.ts';
type SourceInspection={venueId?:string};
type Action='start'|'status';
interface Claims {live:boolean;id:string;publicKey:string;code:string;issuedAt:number;version:1|2;target:BackupVerificationTarget|null;}
interface Row {live_requested:boolean;id:string;public_key:string;code_hash:string;expires_at:Date;failed_codes:number;account_id:string|null;operation_id:string|null;protocol_version:2|null;verification_target:BackupVerificationTarget|null;}
export function requestPayload(origin:string,id:string,action:Action,key:string,code:string,issuedAt:number){return Buffer.from(JSON.stringify(['waitron-cloud-recovery-request-v1',origin,id,action,key,code,issuedAt]));}
export function verifyRecoveryRequest(origin:string,action:Action,proof:RecoveryMachineEnvelope):Claims {
 try{
  const negotiation=recoveryNegotiation(proof),bytes=decode(proof.payload,2048),v:unknown=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
  const version=negotiation.version,time=version===2?7:6;
  const live=version===2&&Array.isArray(v)&&v[8]==='live';
  if(!Array.isArray(v)||v.length!==(live?9:version===2?8:7)||!uuid(v[2])||typeof v[4]!=='string'||typeof v[5]!=='string'||!/^\d{8}$/.test(v[5])||!Number.isSafeInteger(v[time])||Math.abs(Date.now()-v[time])>60000)throw Error();
  const expected=version===2?requestPayloadV2(origin,v[2],action,v[4],v[5],negotiation.target!.digest,v[time],live):requestPayload(origin,v[2],action,v[4],v[5],v[time]);
  if(!expected.equals(bytes)||!verify(null,bytes,publicKey(v[4]),decode(proof.signature,86)))throw Error();
  return {live,id:v[2],publicKey:v[4],code:v[5],issuedAt:v[time],...negotiation};
 }catch{return backupFail('invalid_proof');}
}
async function lock(client:PoolClient,id:string):Promise<Row>{
 if(!uuid(id))backupFail('unavailable');const row=(await client.query<Row>('SELECT * FROM backup_recovery_requests WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!row)backupFail('unavailable');return row;
}
async function available(client:PoolClient,row:Row){if(!row.operation_id&&(row.failed_codes>=5||!(await client.query('SELECT expires_at>clock_timestamp() AS valid FROM backup_recovery_requests WHERE id=$1',[row.id])).rows[0]?.valid))backupFail('unavailable');}
function view(row:Row){return {requestId:row.id,state:row.operation_id?'approved' as const:'awaiting_owner' as const,expiresAt:row.expires_at.toISOString(),operationId:row.operation_id};}
/** Request locks precede account, membership, policy and venue locks, including direct recovery starts. */
export class RecoveryRequests {
 readonly streams?:ManagedStreamAuthority;
 readonly planMode:PlanMode;readonly pool:Pool;readonly vault:BackupKeyVault;readonly origin:string;readonly #codes:RecoveryCodes;readonly #customerSnapshotsOnly:boolean;
 constructor(pool:Pool,vault:BackupKeyVault,origin:string,keys:RecoveryCodeKeys|null|undefined=recoveryCodeKeysFromEnv(process.env),planMode:PlanMode='existing',customerSnapshotsOnly=false,streams?:ManagedStreamAuthority){this.streams=streams;this.planMode=planMode;this.#customerSnapshotsOnly=customerSnapshotsOnly;this.pool=pool;this.vault=vault;this.origin=origin;this.#codes=new RecoveryCodes(keys??undefined);}
 async machine(action:Action,proof:RecoveryMachineEnvelope){
  const c=verifyRecoveryRequest(this.origin,action,proof);
  if(this.#customerSnapshotsOnly&&c.version!==2)backupFail('permission_denied');
  return transaction(this.pool,async client=>{
   if(action==='start'){
    if((await client.query('SELECT 1 FROM installations WHERE public_key=$1 UNION ALL SELECT 1 FROM backup_recoveries WHERE target_public_key=$1 AND id<>$2',[c.publicKey,c.id])).rowCount)backupFail('target_not_fresh');
    await client.query('INSERT INTO backup_recovery_requests(id,public_key,code_hash,protocol_version,verification_target,live_requested) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING',[c.id,c.publicKey,this.#codes.protect({id:c.id,public_key:c.publicKey},c.code),c.version===2?2:null,c.target,c.live]);
   }
   const row=await lock(client,c.id);if(row.live_requested!==c.live||(row.protocol_version??1)!==c.version||(row.verification_target?.digest??null)!==(c.target?.digest??null)||row.public_key!==c.publicKey||!this.#codes.matches(row,row.code_hash,c.code))backupFail('conflict');await available(client,row);verifyRecoveryRequest(this.origin,action,proof);return {...(row.protocol_version===2?{version:2 as const}:{}),...view(row)};
  }).catch(error=>{if(uniqueViolation(error,'backup_recovery_requests_public_key_key'))backupFail('target_not_fresh');throw error;});
 }
 async #browser(id:string,code:string,token:string,csrf:string,input?:RecoveryApprovalInput,sources?:SourceInspection){
  const result=await recoveryTransaction(this.pool,async (client,seen)=>{
   const row=await lock(client,id),session=input?await requireConnectionProof(client,token,csrf):await resolveSession(client,token,{csrfToken:csrf,touch:false});await available(client,row);
   if((row.account_id&&row.account_id!==session.accountId)||(this.#customerSnapshotsOnly&&row.protocol_version!==2))backupFail('permission_denied');
   // Check key availability even for malformed guesses, so an outage cannot spend attempts.
   const matches=this.#codes.matches(row,row.code_hash,typeof code==='string'?code:'');
   if(typeof code!=='string'||!/^\d{8}$/.test(code)||!matches){if(!row.operation_id)await client.query('UPDATE backup_recovery_requests SET failed_codes=LEAST(5,failed_codes+1) WHERE id=$1',[id]);return null;}
   const recovery=new BackupRecovery(this.pool,this.vault,this.origin,client,this.planMode,this.#customerSnapshotsOnly,this.streams,seen);
   if(input){
    const operation=await recovery.start(token,csrf,{...input,id,mode:'failure',targetPublicKey:row.public_key});
    await available(client,row);
    await client.query('UPDATE backup_recovery_requests SET account_id=$2,operation_id=id WHERE id=$1',[id,session.accountId]);row.account_id=session.accountId;row.operation_id=id;
    const venue=(await client.query<{organisation_id:string}>('SELECT organisation_id FROM venues WHERE id=$1',[operation.venueId])).rows[0];
    if(!venue)backupFail('unavailable');
    await recordSecurityAuditEvent(client,{organisationId:venue.organisation_id,venueId:operation.venueId,type:'recovery.approved',actorKind:'account',actorId:session.accountId,subjectKind:'recovery',subjectId:id,sourceId:id});
   }
   const acceptedSource=row.protocol_version===2?'snapshot' as const:'continuous' as const;
   const venueId=sources?.venueId;
   if(venueId!==undefined&&(row.operation_id||acceptedSource!=='snapshot'))backupFail('conflict');
   const snapshotCheck=venueId===undefined?undefined:await recovery.snapshotCheck(session.accountId,venueId,row.verification_target,row.live_requested);
   const operation=row.operation_id?await recovery.status(token,row.operation_id):null;
   await resolveSession(client,token,{csrfToken:csrf,touch:false});await available(client,row);
   if(operation&&input&&seen?.failed&&!operation.liveApproved)
    return {...view(row),operation:{...operation,liveUnavailable:true as const}};
   return {...view(row),operation,...(sources&&!operation?{acceptedSource}:{}),...(snapshotCheck?{snapshotCheck}:{})};
  });
  // A rejected code must commit its attempt counter without committing an approval.
  if(!result)backupFail('unavailable');return result;
 }
 inspect(id:string,code:string,token:string,csrf:string,sources?:SourceInspection){return this.#browser(id,code,token,csrf,undefined,sources);}
 approve(id:string,code:string,token:string,csrf:string,input:RecoveryApprovalInput){return this.#browser(id,code,token,csrf,input);}
}
