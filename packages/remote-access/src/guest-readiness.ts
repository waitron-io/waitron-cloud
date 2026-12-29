import type {Pool} from 'pg';
import {transaction,readRemotePlacement} from '@waitron-cloud/registration';
import {probeGuestMenu} from './probe.ts';
import {guestProbeTarget,type GuestReadinessScope} from './probe-targets.ts';

export async function checkGuestReadiness(pool:Pool,scope:GuestReadinessScope,signal:AbortSignal,probe=probeGuestMenu):Promise<void>{
 if(signal.aborted)return;
 const target=await guestProbeTarget(pool,scope);
 if(!target||signal.aborted)return;

 const checks=await Promise.all(target.names.map(async publicHostname=>{
  if(target.blocked||target.moved&&publicHostname===target.publicHostname)return undefined;
  return probe({publicHostname},{signal});
 }));
 if(signal.aborted)return;
 await transaction(pool,async client=>{
  // The venue lock also covers the first block, before a guest_menus row exists.
  await client.query('SELECT id FROM venues WHERE id=$1 FOR SHARE',[scope.venueId]);
  await client.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[target.installationId]);
  const current=await guestProbeTarget(client,scope);
  if(signal.aborted||!current||current.installationId!==target.installationId||current.revision!==target.revision
   ||current.publicHostname!==target.publicHostname||current.sharingRevision!==target.sharingRevision)return;

  const opened=target.names.filter((name,index)=>checks[index]?.status==='healthy'&&current.names.includes(name)
   &&!current.blocked&&!(current.moved&&name===current.publicHostname));
  if(opened.length)await client.query(`UPDATE remote_hostnames SET opened_names=ARRAY(
   SELECT DISTINCT name FROM unnest(opened_names || $2::text[]) name ORDER BY name)
   WHERE venue_id=$1 AND kind='public' AND NOT opened_names @> $2::text[]`,[scope.venueId,opened]);

  const placement=await readRemotePlacement(client,target.installationId);
  if(!placement)return;
  const preferred=placement.publicHostname,index=target.names.indexOf(preferred);
  if(index<0||checks[index]===null)return;
  const state=opened.includes(preferred)?'ready':'provisioning';
  const check=checks[index];
  const menuOff=check?.status==='failed'?!!check.menuOff:null;
  await client.query(`UPDATE installation_services SET state=$2,
   configuration=(configuration-'guestRoot404') || jsonb_strip_nulls(jsonb_build_object('publicHostname',$3::text,'guestRoot404',$4::boolean))
   WHERE installation_id=$1 AND service='remote_access' AND state IN ('provisioning','ready')
   AND (state<>$2 OR configuration->>'publicHostname' IS DISTINCT FROM $3
    OR configuration->'guestRoot404' IS DISTINCT FROM to_jsonb($4::boolean))`,[target.installationId,state,preferred,menuOff]);
 });
}
