import {weeklyServiceSql} from '@waitron-cloud/backups/catalogue';
import {organisationScopeSql} from '@waitron-cloud/identity';
import {waitronBlockedSql} from '@waitron-cloud/remote-access/menu-block';
import type {Pool} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {transaction,type InstallationView} from '@waitron-cloud/registration';
function remoteChecks(value:Record<'public'|'staff',{status:'healthy'|'failed';checkedAt:string;certificateNotAfter:string|null}|null>|null){
 if(!value)return null;
 return Object.fromEntries((['public','staff'] as const).map(kind=>{const check=value[kind];return [kind,check?{status:check.status,checkedAt:new Date(check.checkedAt).toISOString(),certificateNotAfter:check.certificateNotAfter?new Date(check.certificateNotAfter).toISOString():null}:null];}));
}
/** Recheck authority after lifecycle reads; overview metadata never contains storage authority. */
export async function venueOverview(pool:Pool,token:string,installations:InstallationView[],featureCountry?:string){
 return transaction(pool,async client=>{
  const session=await resolveSession(client,token,{touch:false});
  const memberships=await client.query(`SELECT organisation_id,is_owner FROM organisation_memberships WHERE account_id=$1 AND ${organisationScopeSql('account_id','organisation_id')} FOR SHARE`,[session.accountId]);
  const rows=await client.query(`SELECT v.id,v.organisation_id,v.display_name,v.venue_kind,v.environment,${waitronBlockedSql} AS menu_blocked,o.name AS organisation_name,b.name AS business_name,b.country_code,
   n.id AS installation_id,n.revoked_at,n.portal_removed_at,${weeklyServiceSql('n.id')} AS weekly,
   snapshots.*,
   CASE WHEN v.venue_kind='preparation' THEN NULL
    WHEN plan.level IN ('connected','hosted') AND plan.lapsed_on IS NULL AND plan.scheduled_level IS DISTINCT FROM 'registered' THEN 'now'
    WHEN payer.current_method_id IS NOT NULL AND (plan.plan_chosen OR EXISTS(SELECT 1 FROM billing_venues other
     WHERE (other.organisation_id,other.legal_business_id)=(v.organisation_id,v.legal_business_id) AND other.venue_id<>v.id
      AND other.level IN ('connected','hosted') AND other.lapsed_on IS NULL AND other.scheduled_level IS DISTINCT FROM 'registered')) AND EXISTS(SELECT 1 FROM billing_trials t
     WHERE (t.organisation_id,t.legal_business_id,t.venue_id)=(v.organisation_id,v.legal_business_id,v.id) AND t.state='active') THEN 'after_trial'
   END AS charges,
   (SELECT CASE
     WHEN h.hostname<>h.assigned_hostname AND h.record_moved_at IS NOT NULL THEN 'trouble'
     WHEN s.state='provisioning' AND s.configuration->>'publicHostname'=h.hostname
      AND s.configuration->'guestRoot404'='true'::jsonb THEN 'off'
     WHEN s.state='provisioning' AND s.configuration->'guestRoot404'='false'::jsonb
      AND s.configuration->>'publicHostname'=ANY(h.opened_names) THEN 'trouble'
    END FROM remote_placements p JOIN remote_hostnames h ON h.venue_id=p.venue_id
    JOIN installation_services s ON s.installation_id=p.installation_id AND s.service='remote_access'
    WHERE p.installation_id=n.id AND p.venue_id=v.id AND h.kind='public') AS guest_state,
   mon.checked_at,COALESCE(mon.checked_at>clock_timestamp()-interval '5 minutes',false) AS monitor_fresh,
   (v.environment='test' AND n.revoked_at IS NULL AND EXISTS(SELECT 1 FROM installation_services s WHERE s.installation_id=n.id AND s.state<>'unconfigured' AND s.service<>'content_translation')) AS monitor_enabled,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('kind',x.kind,'openedAt',x.opened_at,'changedAt',x.changed_at) ORDER BY x.kind) FROM venue_incidents x WHERE x.venue_id=v.id AND x.status='open'
    AND EXISTS(SELECT 1 FROM installation_services s WHERE s.installation_id=n.id AND s.state<>'unconfigured' AND s.service<>'content_translation'
     AND (x.kind='disconnected' OR (x.kind IN ('snapshot_stale','verification_failed') AND s.service='retained_snapshots')
      OR (x.kind IN ('public_route_failed','staff_route_failed','public_probe_stale','staff_probe_stale','public_record_moved','staff_record_moved') AND s.service='remote_access'
       AND EXISTS(SELECT 1 FROM remote_placements p JOIN remote_hostnames h ON h.venue_id=p.venue_id WHERE p.installation_id=n.id AND p.venue_id=v.id
        AND h.kind=CASE WHEN x.kind LIKE 'public_%' THEN 'public' ELSE 'staff' END))))),'[]') AS incidents,
   CASE WHEN n.revoked_at IS NULL AND EXISTS(SELECT 1 FROM installation_services s WHERE s.installation_id=n.id AND s.service='remote_access' AND s.state<>'unconfigured')
    AND EXISTS(SELECT 1 FROM remote_placements p WHERE p.installation_id=n.id AND p.venue_id=v.id)
   THEN jsonb_build_object(
    'public',(SELECT jsonb_build_object('status',r.status,'checkedAt',r.checked_at,'certificateNotAfter',r.certificate_not_after) FROM remote_probe_observations r JOIN remote_hostnames h ON h.venue_id=r.venue_id AND h.kind=r.service AND h.hostname=r.hostname WHERE r.installation_id=n.id AND r.venue_id=v.id AND r.configuration_revision=n.configuration_revision AND r.service='public'),
    'staff',(SELECT jsonb_build_object('status',r.status,'checkedAt',r.checked_at,'certificateNotAfter',r.certificate_not_after) FROM remote_probe_observations r JOIN remote_hostnames h ON h.venue_id=r.venue_id AND h.kind=r.service AND h.hostname=r.hostname WHERE r.installation_id=n.id AND r.venue_id=v.id AND r.configuration_revision=n.configuration_revision AND r.service='staff'))
   END AS remote_checks
   FROM venues v JOIN organisations o ON o.id=v.organisation_id JOIN legal_businesses b ON b.id=v.legal_business_id JOIN installations n ON n.venue_id=v.id AND n.superseded_by IS NULL LEFT JOIN venue_monitors mon ON mon.venue_id=v.id AND v.environment='test'
   LEFT JOIN billing_venues plan ON (plan.organisation_id,plan.legal_business_id,plan.venue_id)=(v.organisation_id,v.legal_business_id,v.id)
   LEFT JOIN billing_businesses payer ON (payer.organisation_id,payer.legal_business_id)=(v.organisation_id,v.legal_business_id)
   CROSS JOIN LATERAL (
    SELECT max(p.captured_at) AS latest_snapshot_at,
     max(p.captured_at) FILTER (WHERE q.current_verification='verified') AS verified_snapshot_at,
     (array_agg(COALESCE(q.current_verification,'pending') ORDER BY p.captured_at DESC,p.id DESC))[1] AS latest_check,
     min(c.created_at)<clock_timestamp()-interval '24 hours' AS past_check_window
    FROM backup_points p JOIN backup_captures c ON c.id=p.id LEFT JOIN backup_point_qualification q ON q.point_id=p.id
    WHERE p.venue_id=v.id AND p.kind='snapshot' AND NOT p.deleting AND p.deleted_at IS NULL
   ) snapshots
   WHERE v.id=ANY($1::uuid[]) AND v.organisation_id=ANY($2::uuid[])`,[installations.map(i=>i.venueId),memberships.rows.map(m=>m.organisation_id)]);
  const result=installations.flatMap(({needsPlan,...i})=>{const row=rows.rows.find(r=>r.id===i.venueId&&r.organisation_id===i.organisationId);if(!row)return [];
   const canRevoke=memberships.rows.find(m=>m.organisation_id===i.organisationId).is_owner;
   const featureRequests=featureCountry!==undefined&&row.country_code===featureCountry&&canRevoke&&row.environment==='test'
    &&row.installation_id===i.installationId&&!row.revoked_at&&!row.portal_removed_at;
   return [{...i,...(canRevoke&&row.menu_blocked?{menuBlockedByWaitron:true as const}:{}),...(featureRequests?{countryFeatureRequestsAvailable:true as const}:{}),monitoring:{enabled:row.monitor_enabled,fresh:row.monitor_fresh,checkedAt:row.checked_at?.toISOString()??null,incidents:row.monitor_enabled?row.incidents:[],remoteChecks:row.monitor_enabled?remoteChecks(row.remote_checks):null},canRevoke,overview:{
    ...(canRevoke?{latestSnapshotVerification:row.latest_check,
     ...(row.guest_state&&row.installation_id===i.installationId&&!row.revoked_at&&i.services.some(s=>s.service==='remote_access'&&s.state!=='unconfigured')
      ?row.guest_state==='off'?{guestMenuOff:true as const}:{remoteTrouble:true as const}:{}),
     ...(needsPlan?{needsPlan}:{}),
     ...(row.charges?{charges:row.charges as 'now'|'after_trial'}:{}),
     ...(row.past_check_window&&!row.verified_snapshot_at?{verificationOverdue:true as const}:{})}:{}),
    ...(row.weekly?{weekly:true as const}:{}),
    ...(row.venue_kind==='preparation'?{preparation:true as const}:{}),
    ...(row.display_name?{venueName:row.display_name}:{}),organisationName:row.organisation_name?.trim()??i.organisationId,businessName:row.business_name?.trim()??i.legalBusinessId,countryCode:row.country_code,latestSnapshotAt:row.latest_snapshot_at?.toISOString()??null,verifiedSnapshotAt:row.verified_snapshot_at?.toISOString()??null}}];});
  await resolveSession(client,token,{touch:false});return result;
 });
}
