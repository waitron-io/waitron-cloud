import {createHash} from 'node:crypto';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {EMERGENCY_HANDOVER_REQUEST_MAX_BYTES,InstallationError,levelAllows,readMachineClaims,readVenuePermissions,verifyEmergencyHandover} from '@waitron-cloud/registration';
import {readRemotePlacement,RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {AccountHttpError} from './errors.ts';
import {currentTestSource,handoverTransaction,moveHandoverPlacement,readHandoverSource} from './planned-handover.ts';
import type {RateRule} from './rate-limit.ts';
import {readAccountBody} from './request.ts';

const denied=()=>new AccountHttpError(403,'permission_denied');
const notMoved=()=>new AccountHttpError(409,'handover_not_moved');

export async function emergencyHandoverResponse(c:Context,{pool,origin,ip,consume}:{
 pool:Pool;origin:string;ip:string;consume:(rules:RateRule[])=>Promise<void>;
}){
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==undefined)throw new AccountHttpError(403,'forbidden');
 await consume([{scope:'installation-ip',subject:ip,limit:60,windowSeconds:60}]);
 const envelope=await readAccountBody(c.req.raw,['payload','signature'],[],EMERGENCY_HANDOVER_REQUEST_MAX_BYTES);
 const claims=readMachineClaims(envelope);
 if(claims.action!=='emergency-handover')throw new InstallationError('invalid_proof');
 const old=await readHandoverSource(pool,claims.installationId);
 if(old?.environment!=='test'||!old.emergency_handover)throw denied();
 verifyEmergencyHandover(envelope,{origin,sourceInstallationId:old.id,venueId:old.venue_id,spare:old.emergency_handover.spare},Date.now());
 await consume([{scope:'installation-key',subject:old.emergency_handover.spare.cloudPublicKey,limit:30,windowSeconds:60}]);

 try{
  return c.json(await handoverTransaction(pool,async client=>{
   const permission=await readVenuePermissions(client,old.venue_id,'test-venue-levels');
   const locked=await readHandoverSource(client,old.id,true);
   if(locked?.environment!=='test'||locked.venue_id!==old.venue_id||!locked.emergency_handover)throw denied();
   const state=locked.emergency_handover,{spare,completed}=state;
   const move=verifyEmergencyHandover(envelope,{origin,sourceInstallationId:locked.id,venueId:locked.venue_id,spare},Date.now());
   // The signed body stays the same when a retry refreshes the outer proof's timestamp.
   const digest=createHash('sha256').update(claims.body).digest('hex');
   if(completed){
    if(completed.operationId!==move.operationId||completed.digest!==digest)throw notMoved();
    const {rows:[successor]}=await client.query<{id:string}>(`SELECT id FROM installations
     WHERE id=$1 AND venue_id=$2 AND public_key=$3 AND revoked_at IS NULL AND superseded_by IS NULL FOR SHARE`,
    [locked.superseded_by,locked.venue_id,spare.cloudPublicKey]);
    const placement=successor&&await readRemotePlacement(client,successor.id);
    if(placement?.peerPublicKey!==spare.tunnelPublicKey||placement.venueId!==locked.venue_id)throw notMoved();
    return {installationId:placement.installationId,venueId:placement.venueId,placement};
   }
   if(!levelAllows(permission.level,'remote_access')||!currentTestSource(locked)||state.expiresAt<=Date.now())throw denied();
   const result=await moveHandoverPlacement(client,new RemoteAccessStore(pool,'test-venue-levels'),locked,spare);
   if(state.expiresAt<=Date.now())throw denied();
   await client.query('UPDATE installations SET emergency_handover=$2 WHERE id=$1',
    [locked.id,{...state,completed:{operationId:move.operationId,digest,chart:move.chart}}]);
   return result;
  }));
 }catch(error){
  if(error instanceof Error){
   if(error.message==='permission_denied')throw denied();
   if(error.message==='placement_conflict'||('code' in error&&error.code==='23505'))throw notMoved();
  }
  throw error;
 }
}
