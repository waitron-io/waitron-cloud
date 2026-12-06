import type {Pool} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {probeGuestMenu} from './probe.ts';
import {guestProbeTarget,type GuestReadinessScope} from './probe-targets.ts';

export async function checkGuestReadiness(pool:Pool,scope:GuestReadinessScope,signal:AbortSignal,probe=probeGuestMenu):Promise<void>{
 if(signal.aborted)return;
 const target=await guestProbeTarget(pool,scope);
 if(!target||signal.aborted)return;

 const result=target.blocked||target.moved?undefined:await probe(target,{signal});
 if(result===null||signal.aborted)return;
 await transaction(pool,async client=>{
  // The venue lock also covers the first block, before a guest_menus row exists.
  await client.query('SELECT id FROM venues WHERE id=$1 FOR SHARE',[scope.venueId]);
  await client.query('SELECT id FROM installations WHERE id=$1 FOR SHARE',[target.installationId]);
  const current=await guestProbeTarget(client,scope);
  if(signal.aborted||!current||current.installationId!==target.installationId||current.revision!==target.revision
   ||current.publicHostname!==target.publicHostname||current.sharingRevision!==target.sharingRevision)return;

  const state=result?.status==='healthy'&&!current.blocked&&!current.moved?'ready':'provisioning';
  await client.query(`UPDATE installation_services SET state=$2 WHERE installation_id=$1 AND service='remote_access'
   AND state IN ('provisioning','ready') AND state<>$2`,[target.installationId,state]);
 });
}
