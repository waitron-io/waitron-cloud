import {recoveryTransaction,validStreamCredentials} from '@waitron-cloud/backups/managed-streams';
import type {RecoveryCodeKeys} from '@waitron-cloud/backups/recovery-codes';
import {ReplacementStore} from '@waitron-cloud/backups/replacement';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {resolveSession,IdentityError} from '@waitron-cloud/identity';
import {readVenuePermissions,transaction,type VenuePermission} from '@waitron-cloud/registration';
import {RecoveryRequests,verifyRecoveryRequest} from '@waitron-cloud/backups/recovery-request';
import {BackupRecovery,RecoveryActiveError,type RecoveryAccess,type RecoveryAction} from '@waitron-cloud/backups/recovery';
import {MAX_RESTORE_KEY_MS,type CaptureOptions} from '@waitron-cloud/backups/captures';
import {readSessionCookie} from './cookies.ts';
import {readRecoveryMachineBody} from './recovery-machine-body.ts';
import {readAccountBody} from './request.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
const requestsPerMinute=120;
function recoveryDestination(access:RecoveryAccess){
 return JSON.stringify('stream' in access
  ?[access.source,access.stream.venueId,access.stream.location,access.stream.prefix,access.stream.readerReference,access.stream.pointerSignerPublicKey,access.stream.streamId,access.stream.generation]
  :[access.source,access.point.venueId,access.location,access.point.objectKey,access.point.keyVersion,access.point.digest]);
}
export async function recoveryResponse(c:Context,options:{recoveryCodeKeys:RecoveryCodeKeys|null;pool:Pool;origin:string;ip:string;captures?:CaptureOptions;customerGuestMenu?:boolean;consume:(rules:RateRule[])=>Promise<void>}){
 const {pool,origin,captures,consume}=options;
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(!captures)throw new AccountHttpError(503,'temporarily_unavailable');
 const owner=c.req.path.startsWith('/api/account/'),action=c.req.path.split('/').at(-1)!;
 if(!(owner?['inspect','approve','close','replace']:['start','status','info','read','restored','points','select']).includes(action))throw new AccountHttpError(404,'not_found');
 if(owner?c.req.header('origin')!==origin:c.req.header('origin')!==undefined)throw new AccountHttpError(403,'forbidden');
 const replacements=new ReplacementStore(pool,captures.vault,origin,captures.planMode,captures.customerSnapshotsOnly,options.customerGuestMenu,!!captures.managedStreams);
 const requests=new RecoveryRequests(pool,captures.vault,origin,options.recoveryCodeKeys,captures.planMode,captures.customerSnapshotsOnly,captures.managedStreams),recovery=new BackupRecovery(pool,captures.vault,origin,undefined,captures.planMode,captures.customerSnapshotsOnly,captures.managedStreams);
 try{
  if(owner){
   const token=readSessionCookie(c,new URL(origin).protocol==='https:')??'',csrf=c.req.header('x-csrf-token')??'';
   const session=await transaction(pool,client=>resolveSession(client,token,{csrfToken:csrf,touch:false}));
   await consume([{scope:'recovery-account',subject:session.accountId,limit:requestsPerMinute,windowSeconds:60}]);
   // Older portal bundles validate the exact inspection reply.
   const inspectSources=action==='inspect'&&c.req.header('x-waitron-recovery-sources')==='1';
   const body=await readAccountBody(c.req.raw,['requestId','code',...(action==='approve'?['oldServerUnavailable','acceptDataLoss']:action==='replace'?['oldInstallationId','oldServerUnavailable','confirmReplacement']:[])],action==='approve'?['source','pointId','venueId']:inspectSources?['venueId']:[]),id=body.requestId!,code=body.code!;
   const withReplacement=async(view:Awaited<ReturnType<typeof requests.inspect>>)=>{
    const replacement=view.operationId?await replacements.inspect(view.operationId,token,csrf):null;
    return {...view,replacement:view.operation?.status==='closed'&&replacement?.state==='awaiting_owner'?null:replacement};
   };
   if(action==='approve'){
    const confirmation={oldServerUnavailable:body.oldServerUnavailable==='true',acceptDataLoss:body.acceptDataLoss==='true'};
    const selection=body.source==='continuous'&&body.venueId&&!body.pointId?{source:'continuous' as const,venueId:body.venueId,...confirmation}
     :(body.source===undefined||body.source==='snapshot')&&body.pointId&&!body.venueId?{source:'snapshot' as const,pointId:body.pointId,...confirmation}
     :body.source==='snapshot'&&body.venueId&&!body.pointId?{source:'snapshot' as const,venueId:body.venueId,...confirmation}:null;
    if(!selection)throw new AccountHttpError(400,'invalid_input');
    return c.json(await withReplacement(await requests.approve(id,code,token,csrf,selection)));
   }
   const view=await requests.inspect(id,code,token,csrf,inspectSources?{venueId:body.venueId}:undefined);
   if(action==='replace'){
    if(!view.operationId)throw new AccountHttpError(409,'approval_required');
    await replacements.complete(view.operationId,token,csrf,{oldInstallationId:body.oldInstallationId!,oldServerUnavailable:body.oldServerUnavailable==='true',confirmReplacement:body.confirmReplacement==='true'});
    return c.json(await withReplacement(await requests.inspect(id,code,token,csrf)));
   }
   if(action==='close'){
    if(!view.operationId)throw new AccountHttpError(409,'approval_required');
    const replacement=await replacements.inspect(view.operationId,token,csrf).catch(error=>{
     if(error instanceof Error&&error.message==='backup.unavailable')return null;
     throw error;
    });
    const operation=await recovery.close(token,csrf,view.operationId);
    return c.json({...view,operation,replacement:replacement?.state==='complete'?replacement:null});
   }
   return c.json(await withReplacement(view));
  }
  await consume([{scope:action==='start'?'recovery-start-ip':'recovery-ip',subject:options.ip,limit:action==='start'?10:requestsPerMinute,windowSeconds:action==='start'?900:60}]);
  const body=await readRecoveryMachineBody(c.req.raw,action!=='start'&&action!=='status');
  const proof=body;
  const machineJson=(value:Record<string,unknown>)=>{
   if(body.version===2&&Buffer.byteLength(JSON.stringify(value))>65536)throw new AccountHttpError(503,'temporarily_unavailable');
   return c.json(value);
  };
  if(action==='start'||action==='status'){
   const identity=verifyRecoveryRequest(origin,action,proof);
   await consume([{scope:action==='start'?'recovery-start-key':'recovery-key',subject:identity.publicKey,limit:action==='start'?10:requestsPerMinute,windowSeconds:action==='start'?900:60}]);
   return machineJson(await requests.machine(action,proof));
  }
  const identity=await recovery.authenticate(body.id!,action as RecoveryAction,proof);
  await consume([{scope:'recovery-key',subject:identity.publicKey,limit:requestsPerMinute,windowSeconds:60}]);
  if(action==='points')return machineJson(await recovery.points(body.id!,proof));
  if(action==='select')return machineJson(await recovery.select(body.id!,proof));
  if(action==='info')return machineJson(await recovery.target(body.id!,'info',proof));
  if(action==='restored'){await recovery.target(body.id!,'restored',proof);return machineJson({...('version' in body&&body.version===2?{version:2 as const}:{}),status:'restored'});}
  let permission:VenuePermission|undefined,destination:string|undefined,pointId:string|undefined;
  // The proof signs the archive digest, which two copies can share.
  const sameCopy=(access:RecoveryAccess)=>{
   if('point' in access){
    if(pointId!==undefined&&access.point.id!==pointId)throw new Error('backup.invalid_proof');
    pointId=access.point.id;
   }
   return access;
  };
  const read=async()=>{
   if(captures.planMode!=='test-venue-levels')return sameCopy(await recovery.target(body.id!,'read',proof));
   return recoveryTransaction(pool,async (client,seen)=>{
    const access=await new BackupRecovery(pool,captures.vault,origin,client,captures.planMode,captures.customerSnapshotsOnly,captures.managedStreams,seen).target(body.id!,'read',proof);
    // Target admission holds venue authority through this snapshot; provider work happens after commit.
    const current=await readVenuePermissions(client,'stream' in access?access.stream.venueId:access.point.venueId,'test-venue-levels');
    if(permission&&(current.revision!==permission.revision||current.organisationId!==permission.organisationId||current.legalBusinessId!==permission.legalBusinessId||current.venueId!==permission.venueId))throw new Error('backup.conflict');
    sameCopy(access);
    const currentDestination=recoveryDestination(access);
    if(destination!==undefined&&currentDestination!==destination)throw new Error('backup.conflict');
    permission??=current;destination??=currentDestination;
    return access;
   });
  };
  const first=await read();
  if('stream' in first){
   const reader=captures.managedStreams?.reader;if(!reader)throw new AccountHttpError(503,'temporarily_unavailable');
   const credentials=await reader({reference:first.stream.readerReference,venueId:first.stream.venueId,location:first.stream.location,prefix:first.stream.prefix});
   const current=await read();
   if(!('stream' in current)||!validStreamCredentials(credentials))throw new AccountHttpError(503,'temporarily_unavailable');
   if(first.version===2){
    const expires=Date.parse(credentials.expiresAt??'');
    if(!credentials.sessionToken||!(expires<=Date.parse(current.operationExpiresAt))||
       recoveryDestination(first)!==recoveryDestination(current))throw new AccountHttpError(503,'temporarily_unavailable');
   }
   const recoveryKit='WAITRON-RECOVERY-KIT-2:'+Buffer.from(JSON.stringify({version:2,streamId:current.stream.streamId,bucket:{...current.stream.location,prefix:current.stream.prefix,...credentials},pointerSignerPublicKey:current.stream.pointerSignerPublicKey})).toString('base64url');
   return machineJson({...(current.version===2?{version:2}:{}),source:current.source,recoveryKit,operationExpiresAt:current.operationExpiresAt});
  }
  const grant=await captures.grant(first.location,{kind:'restore',bucket:first.location.bucket,scope:first.point.objectKey});
  // Cancellation or another choice of copy can commit while the provider issues credentials. Recheck before disclosing keys.
  const current=await read(),expires=Date.parse(grant.expiresAt);
  if(!Number.isFinite(expires)||expires<=Date.now()||expires>Date.now()+MAX_RESTORE_KEY_MS||!grant.credentials.accessKeyId||!grant.credentials.secretAccessKey||!grant.credentials.sessionToken)throw new AccountHttpError(503,'temporarily_unavailable');
  if(!('point' in current))throw new AccountHttpError(503,'temporarily_unavailable');
  const released=machineJson({...('version' in current&&current.version===2?{version:2 as const,verification:current.verification}:{}),point:current.point,location:current.location,recoveryKey:current.keys.recoveryKey,operationExpiresAt:current.operationExpiresAt,...grant});
  console.info('Cloud recovery copy released',body.id,current.point.id);
  return released;
 }catch(error){
  if(owner&&action==='approve'&&error instanceof RecoveryActiveError)return c.json({error:'recovery_active',recoveryExpiresAt:error.recoveryExpiresAt},409);
  if(!owner&&(action==='read'||action==='restored'||action==='select')&&error instanceof IdentityError&&(error.code==='session_unavailable'||error.code==='session_expired'))throw new AccountHttpError(403,'proof_required');
  const code=error instanceof Error?error.message:'';
  if(code==='backup.temporarily_unavailable')throw new AccountHttpError(503,'temporarily_unavailable');
  const statuses:Record<string,400|401|403|409|410>={'backup.invalid_proof':401,'backup.revoked':403,'backup.permission_denied':403,'backup.local_integration_only':403,'backup.unavailable':410,'backup.conflict':409,'backup.approval_required':409,'backup.selection_required':409,'backup.target_not_fresh':409,'backup.recovery_active':409,'backup.confirmation_required':400,'backup.invalid_input':400,'backup.unverified':400};
  if(statuses[code])throw new AccountHttpError(statuses[code],code.slice(7));throw error;
 }
}
