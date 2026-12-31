import type {Pool,PoolClient} from 'pg';
import type {EmailOutbox} from './email-outbox.ts';
import type {IncidentKind,ServiceAlert} from './service-alert.ts';
import {lastWeeklyPassSql,monitoredCopySql,monitoredResultSql} from './deleted-copies.ts';
import {validatedMonitorConfig} from './monitor-config.ts';
import {transaction} from './transaction.ts';
type AlertEvidence = Pick<ServiceAlert,'weekly'|'checkedAt'|'hostname'|'target'|'lastContactAt'|'venueName'>;
export interface MonitorConfig {silentBoxAlerts?:boolean;weeklyBackupAlerts?:boolean;skipTestAlerts?:boolean;probeStaleSeconds?:number;quietSeconds?:number;reminderSeconds?:number}
export class MonitorWorker {
 readonly #silentBoxAlerts:boolean;
 readonly #weeklyBackupAlerts:boolean;
 readonly #skipTestAlerts:boolean;
 readonly #pool:Pool;readonly #outbox:EmailOutbox;readonly #probeStaleSeconds:number;readonly #quietSeconds:number;readonly #reminderSeconds:number;
 constructor(pool:Pool,outbox:EmailOutbox,config:MonitorConfig={}){
  const options=validatedMonitorConfig(config);
  this.#silentBoxAlerts=options.silentBoxAlerts===true;
  this.#weeklyBackupAlerts=this.#silentBoxAlerts&&options.weeklyBackupAlerts===true;
  this.#skipTestAlerts=options.skipTestAlerts===true;
  this.#pool=pool;this.#outbox=outbox;this.#probeStaleSeconds=options.probeStaleSeconds;
  this.#quietSeconds=options.quietSeconds;this.#reminderSeconds=options.reminderSeconds;
 }
 async schedule(ready=false){
  if(this.#silentBoxAlerts&&ready)await this.#pool.query(`INSERT INTO cloud_listening(id,listening_since,checked_at)
   VALUES(true,statement_timestamp(),statement_timestamp())
   ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at,
   listening_since=CASE WHEN cloud_listening.checked_at>=excluded.checked_at-interval '10 minutes'
    THEN cloud_listening.listening_since ELSE excluded.listening_since END`);
  // An older database without venue kinds still follows the test alert rules.
  const result=await this.#pool.query(`INSERT INTO venue_monitors(venue_id)
   SELECT i.venue_id FROM installations i JOIN venues v ON v.id=i.venue_id
   WHERE i.revoked_at IS NULL AND i.superseded_by IS NULL AND ((NOT $2 AND v.environment='test' AND (to_jsonb(v)->>'venue_kind') IS DISTINCT FROM 'demo'
    AND EXISTS(SELECT 1 FROM installation_services s WHERE s.installation_id=i.id AND s.state<>'unconfigured' AND s.service<>'content_translation'))
    OR ($1 AND v.environment='production' AND i.last_contact_at IS NOT NULL))
    AND NOT EXISTS(SELECT 1 FROM venue_monitors m WHERE m.venue_id=i.venue_id)
   ORDER BY i.venue_id LIMIT 100 ON CONFLICT DO NOTHING`,[this.#silentBoxAlerts,this.#skipTestAlerts]);return result.rowCount??0;
 }
 async runOnce(){
  let retryVenue:string|undefined;
  try{return await transaction(this.#pool,async client=>{
   const monitor=(await client.query(`SELECT * FROM venue_monitors m WHERE next_check_at<=clock_timestamp()
    AND (NOT $1 OR EXISTS(SELECT 1 FROM venues v WHERE v.id=m.venue_id AND v.environment='production'))
    ORDER BY next_check_at,venue_id LIMIT 1 FOR UPDATE SKIP LOCKED`,[this.#skipTestAlerts])).rows[0];
   if(!monitor)return false;retryVenue=monitor.venue_id;
   // Lifecycle configuration and revocation take this installation lock before changing services.
   const installation=(await client.query(`SELECT i.*,v.environment,to_jsonb(v)->>'display_name' AS display_name,to_jsonb(v)->>'venue_kind' AS venue_kind
    FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.venue_id=$1 AND i.superseded_by IS NULL FOR SHARE OF i SKIP LOCKED`,[monitor.venue_id])).rows[0];
   if(!installation){
    await client.query("UPDATE venue_monitors SET next_check_at=clock_timestamp()+interval '30 seconds' WHERE venue_id=$1",[monitor.venue_id]);
    return true;
   }
   const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
   const configured=(await client.query("SELECT service,configuration FROM installation_services WHERE installation_id=$1 AND state<>'unconfigured' AND service<>'content_translation'",[installation?.id])).rows;
   const services=configured.map(r=>r.service);
   const weekly=configured.some(r=>r.service==='retained_snapshots'&&r.configuration.schedule==='weekly');
   const active=installation&&installation.environment==='test'&&installation.venue_kind!=='demo'&&!installation.revoked_at&&services.length>0;
   const snapshots=active&&services.includes('retained_snapshots');
   const contactSince:Date|null=active?(monitor.contact_since??now):null;
   const liveWeekly=this.#weeklyBackupAlerts&&installation.environment==='production'&&weekly&&!installation.revoked_at;
   const snapshotSince:Date|null=snapshots||liveWeekly?(monitor.snapshot_since??now):null;
   const latest=snapshots?(await client.query(`SELECT p.id,COALESCE(q.current_verification,'pending') AS verification,
     EXISTS(SELECT 1 FROM backup_points f WHERE f.id=$2 AND f.ordered_at IS NOT NULL) AS failure_ordered
    FROM backup_points p LEFT JOIN backup_point_qualification q ON q.point_id=p.id WHERE p.venue_id=$1 AND p.kind='snapshot' AND ${monitoredCopySql('p')} ORDER BY p.captured_at DESC,p.id DESC LIMIT 1`,[monitor.venue_id,monitor.failure_point_id])).rows[0]:undefined;
   const verified:Date|undefined=snapshots?(await client.query(`SELECT max(p.captured_at) AS captured_at FROM backup_points p JOIN backup_point_qualification q ON q.point_id=p.id WHERE p.venue_id=$1 AND ${monitoredResultSql('p')}='verified'`,[monitor.venue_id])).rows[0].captured_at:undefined;
   const failurePoint=latest?.verification==='failed'?latest.id:null;
   // The owner deleting the failed copy does not start the wait again for the failed one under it.
   const failureSince:Date|null=failurePoint?(monitor.failure_point_id===failurePoint||latest.failure_ordered?monitor.failure_since??now:now):null;
   const old=(date:Date,seconds:number)=>now.getTime()-date.getTime()>=seconds*1000;
   const remoteConfigured=active&&services.includes('remote_access');
   const remote=remoteConfigured?(await client.query('SELECT venue_id FROM remote_placements WHERE installation_id=$1 AND venue_id=$2',[installation.id,monitor.venue_id])).rows[0]:undefined;
   const names=remote?(await client.query(`SELECT h.kind,h.hostname,h.assigned_hostname,h.record_moved_at,o.status,o.checked_at,
     o.certificate_not_before,o.certificate_not_after
    FROM remote_hostnames h LEFT JOIN remote_probe_observations o ON o.venue_id=h.venue_id AND o.service=h.kind AND o.hostname=h.hostname
      AND o.installation_id=$1 AND o.configuration_revision=$3 WHERE h.venue_id=$2`,[installation.id,monitor.venue_id,installation.configuration_revision])).rows:[];
   const checks=(['public','staff'] as const).map(service=>{
    const observation=names.find(row=>row.kind===service),fresh=!!observation?.checked_at&&!old(observation.checked_at,this.#probeStaleSeconds)&&observation.checked_at.getTime()<=now.getTime()+60000;
    const custom=!!observation&&observation.hostname!==observation.assigned_hostname;
    const moved=custom&&!!observation.record_moved_at;
    const ready=fresh&&observation.status==='healthy'&&!moved&&
     !!observation.certificate_not_before&&observation.certificate_not_before<=now&&
     !!observation.certificate_not_after&&observation.certificate_not_after>now;
    return {service,observation,fresh,custom,moved,ready};
   });
   if(remoteConfigured){
    // Alert delivery locks services before incidents. Keep the revision used by the probes.
    const state=checks.every(check=>check.ready)?'ready':'provisioning';
    await client.query(`UPDATE installation_services SET state=$2 WHERE installation_id=$1 AND service='remote_access'
     AND state IN ('provisioning','ready') AND state<>$2`,[installation.id,state]);
   }
   if(installation.environment==='production')await this.#silentBox(client,installation,now,monitor.checked_at);
   else await this.#transition(client,installation.id,monitor.venue_id,'disconnected',!!active,!!active&&old(installation.last_contact_at??contactSince,900),now);
   if(liveWeekly){
    const last=(await client.query(`SELECT ${lastWeeklyPassSql('$1')} AS passed`,[monitor.venue_id])).rows[0].passed??snapshotSince;
    const late=old(last,8*86400);
    // Contact gates only opening. Losing it is not evidence that a backup passed.
    const mayOpen=late&&installation.last_contact_at&&!old(installation.last_contact_at,900)&&
     (await client.query(`SELECT 1 FROM security_audit_events e JOIN venues v ON v.id=e.venue_id AND v.organisation_id=e.organisation_id
      WHERE v.id=$1 AND e.event_type='installation.credentials_renewed' AND e.subject_id=$2
      AND e.occurred_at>$3::timestamptz+interval '8 days' AND e.occurred_at<$4::timestamptz-interval '1 day' LIMIT 1`,
      [monitor.venue_id,installation.id,last,now])).rowCount;
    const venueName=installation.display_name?.trim().replace(/[\r\n]+/g,' ');
    if(!late||mayOpen)await this.#transition(client,installation.id,monitor.venue_id,'snapshot_stale',true,late,now,
     {weekly:true,...(venueName?{venueName}:{})},true);
   }else await this.#transition(client,installation.id,monitor.venue_id,'snapshot_stale',!!snapshots,!!snapshots&&old(verified??snapshotSince!,weekly?8*86400:172800),now,weekly?{weekly:true}:{});
   await this.#transition(client,installation.id,monitor.venue_id,'verification_failed',!!snapshots,!!failureSince&&old(failureSince,300),now);
   for(const {service,observation,fresh,custom,moved} of checks){
    const checkedAt=observation?.checked_at?.toISOString();
    await this.#transition(client,installation.id,monitor.venue_id,`${service}_route_failed`,!!remote&&fresh,!!remote&&fresh&&observation.status==='failed',now,checkedAt?{checkedAt}:{});
    await this.#transition(client,installation.id,monitor.venue_id,`${service}_probe_stale`,!!remote,!!remote&&!fresh,now,checkedAt?{checkedAt}:{});
    await this.#transition(client,installation.id,monitor.venue_id,`${service}_record_moved`,custom,moved,now,custom?{
     hostname:observation.hostname,target:observation.assigned_hostname,
    }:{});
   }
   await client.query(`UPDATE venue_monitors SET checked_at=$2,next_check_at=LEAST($2::timestamptz+interval '1 minute',
    (SELECT min(e.opening_due_at) FROM venue_alert_episodes e JOIN venue_incidents i ON i.id=e.incident_id WHERE i.venue_id=$1 AND e.status='open' AND e.opening_processed_at IS NULL AND e.opening_due_at>$2),
    (SELECT min(r.reminder_due_at) FROM venue_alert_recipients r JOIN venue_alert_episodes e ON e.id=r.episode_id JOIN venue_incidents i ON i.id=e.incident_id WHERE i.venue_id=$1 AND e.status='open' AND r.reminder_status='waiting' AND r.reminder_due_at>$2)),contact_since=$3,snapshot_since=$4,failure_point_id=$5,failure_since=$6 WHERE venue_id=$1`,[monitor.venue_id,now,contactSince,snapshotSince,failurePoint,failureSince]);
   return true;
  });}catch(error){
   // A rolled-back venue retries later so another due venue can still be observed.
   if(retryVenue)try{await this.#pool.query("UPDATE venue_monitors SET next_check_at=clock_timestamp()+interval '30 seconds' WHERE venue_id=$1 AND next_check_at<=clock_timestamp()",[retryVenue]);}catch{/* Database recovery leaves the original due row available. */}
   throw error;
  }
 }
 async #silentBox(client:PoolClient,box:{id:string;venue_id:string;display_name:string|null;revoked_at:Date|null;last_contact_at:Date|null},now:Date,checked:Date|null){
  const last=box.last_contact_at;
  const previous=(await client.query("SELECT status,opened_at FROM venue_incidents WHERE venue_id=$1 AND kind='disconnected'",[box.venue_id])).rows[0];
  const enabled=this.#silentBoxAlerts&&!box.revoked_at&&last;
  // Contact may resume and stop again between two scans. A switch change alone never starts a new silence.
  if(previous&&enabled&&last<=previous.opened_at)return;
  if(previous?.status==='open')await this.#transition(client,box.id,box.venue_id,'disconnected',false,false,now);
  if(!enabled||now.getTime()-last.getTime()<7200000)return;
  const quarter=(at:Date)=>Math.floor((at.getTime()-last.getTime())/900000);
  if(checked&&quarter(checked)===quarter(now))return;
  const listening:Date|undefined=(await client.query(`SELECT listening_since FROM cloud_listening
   WHERE checked_at >= $1::timestamptz-interval '10 minutes'`,[now])).rows[0]?.listening_since;
  if(!listening||now.getTime()-listening.getTime()<7200000)return;
  const {due}=(await client.query(`SELECT $3::timestamptz >= greatest($2::timestamptz,$4::timestamptz) + interval '2 hours'
    + LEAST(coalesce(max(gap),interval '0'),interval '72 hours') AS due
   FROM (SELECT created_at-lag(created_at,1,(
      SELECT max(created_at) FROM installation_operations
      WHERE installation_id=$1 AND created_at < $2::timestamptz-interval '336 hours'
    )) OVER (ORDER BY created_at) AS gap
    FROM installation_operations WHERE installation_id=$1
    AND created_at BETWEEN $2::timestamptz-interval '336 hours' AND $3::timestamptz) history`,[box.id,last,now,listening])).rows[0];
  if(!due)return;
  const venueName=box.display_name?.trim().replace(/[\r\n]+/g,' ');
  await this.#transition(client,box.id,box.venue_id,'disconnected',true,true,now,
   {lastContactAt:last.toISOString(),...(venueName?{venueName}:{})});
 }
 async #transition(client:PoolClient,installationId:string,venueId:string,kind:IncidentKind,enabled:boolean,bad:boolean,now:Date,evidence:AlertEvidence={},once=!!evidence.lastContactAt){
  const previous=(await client.query('SELECT * FROM venue_incidents WHERE venue_id=$1 AND kind=$2',[venueId,kind])).rows[0];
  const status=!enabled?'suppressed':bad?'open':'recovered';
  if(!previous&&status!=='open')return;
  const changed=previous?.status!==status;
  const row=changed?(await client.query(`INSERT INTO venue_incidents(venue_id,kind,status,revision,opened_at,changed_at) VALUES($1,$2,$3,1,$4,$4)
   ON CONFLICT(venue_id,kind) DO UPDATE SET status=EXCLUDED.status,revision=venue_incidents.revision+1,
   opened_at=CASE WHEN EXCLUDED.status='open' THEN EXCLUDED.opened_at ELSE venue_incidents.opened_at END,changed_at=EXCLUDED.changed_at RETURNING *`,[venueId,kind,status,now])).rows[0]:previous;
  if(changed&&status==='open'){
   const obsolete=(await client.query("SELECT id FROM venue_alert_episodes WHERE incident_id=$1 AND status<>'suppressed' ORDER BY opening_revision FOR UPDATE",[row.id])).rows;
   for(const old of obsolete)await suppressAlertEpisode(client,old.id,now);
   const episode=(await client.query(`INSERT INTO venue_alert_episodes(incident_id,installation_id,opening_revision,opened_at,quiet_seconds,reminder_seconds,opening_due_at,status)
    VALUES($1,$2,$3,$4,$5,$6,$4::timestamptz+$5::integer*interval '1 second','open') RETURNING *`,[row.id,installationId,row.revision,row.opened_at,once?0:this.#quietSeconds,once?0:this.#reminderSeconds])).rows[0];
   const recipients=await this.#eligible(client,venueId,kind,installationId);
   for(let offset=0;offset<recipients.length;offset+=100){
    const accounts=recipients.slice(offset,offset+100).map(r=>r.id);
    await client.query(`INSERT INTO venue_alert_recipients(episode_id,account_id,reminder_status,recovery_status)
     SELECT $1,id,$3,'waiting' FROM unnest($2::uuid[]) id`,[episode.id,accounts,once||this.#reminderSeconds===0?'cancelled':'waiting']);
   }
  }
  const episode=(await client.query(`SELECT * FROM venue_alert_episodes WHERE incident_id=$1 AND ($2::integer IS NULL OR opening_revision=$2) ORDER BY opening_revision DESC LIMIT 1 FOR UPDATE`,[row.id,status==='open'?row.revision:null])).rows[0];
  if(!episode)return;
  await settleEpisodeSlots(client,episode.id);
  // Completed history is immutable on unchanged scans; active claims and slots still need reconciliation.
  if(!changed&&status!=='open'&&episode.recovery_complete&&!(await client.query(`SELECT 1 FROM venue_alert_recipients WHERE episode_id=$1 AND (reminder_status='queued' OR recovery_status='queued')
   UNION ALL SELECT 1 FROM service_alert_deliveries d JOIN email_outbox e ON e.id=d.outbox_id WHERE d.episode_id=$1 AND e.status IN ('pending','processing') LIMIT 1`,[episode.id])).rowCount)return;
  if(status==='suppressed'||episode.installation_id!==installationId){
   await suppressAlertEpisode(client,episode.id,now);return;
  }
  if(changed&&status==='recovered'){
   await client.query(`UPDATE venue_alert_episodes SET status='recovered',recovery_revision=$2,opening_processed_at=COALESCE(opening_processed_at,$3) WHERE id=$1`,[episode.id,row.revision,now]);
  }
  if(status==='recovered'){await cancelEpisodeMail(client,episode.id,true);await settleEpisodeSlots(client,episode.id);}
  if(status==='open'&&episode.status==='open'&&episode.installation_id===installationId&&episode.opening_processed_at===null&&episode.opening_due_at<=now){
   const recipients=await this.#eligible(client,venueId,kind,installationId,episode.id);
   await this.#enqueue(client,row,episode.id,recipients,'open',evidence);
   await client.query('UPDATE venue_alert_episodes SET opening_processed_at=$2 WHERE id=$1',[episode.id,now]);
  }
  if(status==='open'&&episode.status==='open'&&episode.installation_id===installationId&&!episode.legacy&&episode.reminder_seconds>0){
   const slots=(await client.query(`SELECT r.account_id,r.reminder_due_at,e.status AS opening_status,e.finished_at FROM venue_alert_recipients r
    LEFT JOIN service_alert_deliveries d ON d.episode_id=r.episode_id AND d.account_id=r.account_id AND d.state='open' AND d.notification='transition'
    LEFT JOIN email_outbox e ON e.id=d.outbox_id WHERE r.episode_id=$1 AND r.reminder_status='waiting' ORDER BY r.account_id`,[episode.id])).rows;
   const eligible=await this.#eligible(client,venueId,kind,installationId,episode.id);
   for(let offset=0;offset<slots.length;offset+=100){
    const batch=slots.slice(offset,offset+100),ready:{id:string;email:string;locale:'en'|'es'}[]=[],updates:unknown[]=[],values:string[]=[];
    for(const slot of batch){
     // A committed opening receipt fixes this recipient's deadline once; retries and restarts cannot move it.
     const deadline:Date|null=slot.reminder_due_at??(slot.opening_status==='sent'?new Date(slot.finished_at.getTime()+episode.reminder_seconds*1000):null);
     let outcome='waiting';
     if(deadline&&deadline<=now){
      const recipient=eligible.find(r=>r.id===slot.account_id);
      if(slot.opening_status==='sent'&&recipient){ready.push(recipient);outcome='queued';}else outcome='cancelled';
     }else if(['failed','expired','cancelled'].includes(slot.opening_status))outcome='cancelled';
     const base=updates.length;updates.push(slot.account_id,deadline,outcome);values.push(`($${base+2}::uuid,$${base+3}::timestamptz,$${base+4}::text)`);
    }
    await this.#enqueue(client,row,episode.id,ready,'open',evidence,'reminder');
    await client.query(`UPDATE venue_alert_recipients r SET reminder_due_at=v.deadline,reminder_status=v.outcome FROM (VALUES ${values.join(',')}) v(account_id,deadline,outcome) WHERE r.episode_id=$1 AND r.account_id=v.account_id`,[episode.id,...updates]);
   }
  }
  if(status==='recovered'&&episode.installation_id===installationId){
   const recipients=await this.#eligible(client,venueId,kind,episode.installation_id,episode.id);
   const slots=(await client.query(`SELECT r.*,opened.status AS opening_status,recovered.status AS recovery_outcome FROM venue_alert_recipients r
    LEFT JOIN service_alert_deliveries d ON d.episode_id=r.episode_id AND d.account_id=r.account_id AND d.state='open' AND d.notification='transition'
    LEFT JOIN email_outbox opened ON opened.id=d.outbox_id
    LEFT JOIN service_alert_deliveries recovery ON recovery.episode_id=r.episode_id AND recovery.account_id=r.account_id AND recovery.state='recovered'
    LEFT JOIN email_outbox recovered ON recovered.id=recovery.outbox_id WHERE r.episode_id=$1 ORDER BY r.account_id`,[episode.id])).rows;
   for(let offset=0;offset<slots.length;offset+=100){
    const batch=slots.slice(offset,offset+100),ready:{id:string;email:string;locale:'en'|'es'}[]=[],updates:unknown[]=[],values:string[]=[];
    for(const slot of batch){
     let recovery=slot.recovery_status;
     if(recovery==='waiting'){
      const recipient=recipients.find(r=>r.id===slot.account_id);
      if(!recipient)recovery='cancelled';
      else if(slot.opening_status==='sent'){ready.push(recipient);recovery='queued';}
      else if(!['pending','processing'].includes(slot.opening_status))recovery='cancelled';
     }else if(recovery==='queued'&&!['pending','processing'].includes(slot.recovery_outcome))recovery='done';
     const base=updates.length;updates.push(slot.account_id,recovery);values.push(`($${base+2}::uuid,$${base+3}::text)`);
    }
    await this.#enqueue(client,row,episode.id,ready,'recovered',evidence);
    await client.query(`UPDATE venue_alert_recipients r SET reminder_status=CASE WHEN reminder_status='waiting' THEN 'cancelled' ELSE reminder_status END,recovery_status=v.outcome
     FROM (VALUES ${values.join(',')}) v(account_id,outcome) WHERE r.episode_id=$1 AND r.account_id=v.account_id`,[episode.id,...updates]);
   }
   // Processing openings may still commit a truthful sent receipt after recovery.
   await client.query(`UPDATE venue_alert_episodes SET recovery_complete=NOT EXISTS(SELECT 1 FROM venue_alert_recipients WHERE episode_id=$1 AND recovery_status IN ('waiting','queued'))
    AND NOT EXISTS(SELECT 1 FROM service_alert_deliveries d JOIN email_outbox e ON e.id=d.outbox_id WHERE d.episode_id=$1 AND e.status IN ('pending','processing')) WHERE id=$1`,[episode.id]);
  }
 }
 async #eligible(client:PoolClient,venueId:string,kind:IncidentKind,installationId:string,episodeId?:string):Promise<{id:string;email:string;locale:'en'|'es'}[]>{
  return(await client.query(`SELECT a.id,c.email,COALESCE(p.locale,'es') AS locale FROM cloud_accounts a JOIN cloud_credentials c ON c.account_id=a.id
   LEFT JOIN account_alert_preferences p ON p.account_id=a.id JOIN organisation_memberships m ON m.account_id=a.id JOIN venues v ON v.organisation_id=m.organisation_id
   JOIN installations n ON n.venue_id=v.id AND n.id=$3
   WHERE v.id=$1 AND m.is_owner AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL AND p.enabled IS NOT FALSE
    AND n.revoked_at IS NULL AND n.superseded_by IS NULL
    AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM venue_alert_recipients r WHERE r.episode_id=$4 AND r.account_id=a.id))
    AND ((v.environment='production' AND $2 IN ('disconnected','snapshot_stale') AND $5) OR (v.environment='test'
    AND EXISTS(SELECT 1 FROM installation_services s WHERE s.installation_id=n.id AND s.state<>'unconfigured' AND s.service<>'content_translation'
     AND ($2='disconnected' OR ($2 IN ('snapshot_stale','verification_failed') AND s.service='retained_snapshots')
      OR ($2 IN ('public_route_failed','staff_route_failed','public_probe_stale','staff_probe_stale','public_record_moved','staff_record_moved') AND s.service='remote_access'
       AND EXISTS(SELECT 1 FROM remote_placements rp JOIN remote_hostnames h ON h.venue_id=rp.venue_id WHERE rp.installation_id=n.id AND rp.venue_id=v.id
        AND h.kind=CASE WHEN $2 LIKE 'public_%' THEN 'public' ELSE 'staff' END)))))) ORDER BY a.id`,[venueId,kind,installationId,episodeId??null,kind==='snapshot_stale'?this.#weeklyBackupAlerts:this.#silentBoxAlerts])).rows;
 }
 async #enqueue(client:PoolClient,row:{id:string;revision:number;venue_id:string;kind:IncidentKind},episodeId:string,recipients:{id:string;email:string;locale:'en'|'es'}[],state:'open'|'recovered',evidence:AlertEvidence,notification?:'reminder'){
  for(let offset=0;offset<recipients.length;offset+=100){
   const batch=recipients.slice(offset,offset+100);
   const messages:ServiceAlert[]=batch.map(recipient=>({email:recipient.email,locale:recipient.locale,incidentId:row.id,revision:row.revision,venueId:row.venue_id,issue:row.kind,state,...evidence,...(notification?{notification}:{})}));
   const outboxIds=await this.#outbox.enqueueServiceAlerts(client,messages);
   const parameters:unknown[]=[];
   const values=batch.map((recipient,index)=>{
    const base=index*7;parameters.push(outboxIds[index],row.id,row.revision,state,recipient.id,episodeId,notification??'transition');
    return`($${base+1},$${base+2},$${base+3},$${base+4},$${base+5},$${base+6},$${base+7})`;
   });
   await client.query(`INSERT INTO service_alert_deliveries(outbox_id,incident_id,revision,state,account_id,episode_id,notification) VALUES ${values.join(',')}`,parameters);
  }
 }
 async status(){return monitorStatus(this.#pool);}
}
export async function monitorStatus(pool:Pool){
 const row=(await pool.query(`SELECT count(*)::integer AS venues,count(*) FILTER(WHERE next_check_at<=clock_timestamp())::integer AS due,
  count(*) FILTER(WHERE checked_at IS NULL OR checked_at<=clock_timestamp()-interval '5 minutes')::integer AS unknown,min(checked_at) AS oldest_check_at FROM venue_monitors`)).rows[0];
 const incidents=(await pool.query("SELECT count(*)::integer AS count FROM venue_incidents WHERE status='open'")).rows[0].count;
 return {venues:row.venues,due:row.due,unknown:row.unknown,incidents,oldestCheckAt:row.oldest_check_at?.toISOString()??null};
}

async function cancelEpisodeMail(client:PoolClient,episodeId:string,openOnly:boolean){
 while(true){
  const cancelled=await client.query(`WITH pending AS(SELECT e.id FROM email_outbox e JOIN service_alert_deliveries d ON d.outbox_id=e.id
   WHERE d.episode_id=$1 AND e.status='pending' AND (NOT $2::boolean OR d.state='open') ORDER BY e.id LIMIT 100 FOR UPDATE OF e SKIP LOCKED)
   UPDATE email_outbox e SET status='cancelled',payload=NULL,key_id=NULL,claim_id=NULL,lease_until=NULL,finished_at=clock_timestamp() FROM pending WHERE e.id=pending.id`,[episodeId,openOnly]);
  if(!cancelled.rowCount)break;
 }
}
export async function resetInstallationMonitor(client:PoolClient,venueId:string){
 const kinds=['disconnected'];
 if((await client.query("SELECT 1 FROM venues WHERE id=$1 AND environment='production'",[venueId])).rowCount)kinds.push('snapshot_stale');
 // A monitor already holding the old installation can finish its venue foreign-key checks; later monitors skip this installation lock.
 await client.query("UPDATE venue_monitors SET checked_at=NULL,contact_since=clock_timestamp(),next_check_at=clock_timestamp() WHERE venue_id=$1",[venueId]);
 await client.query("UPDATE venue_incidents SET status='suppressed',revision=revision+1,changed_at=clock_timestamp() WHERE venue_id=$1 AND kind=ANY($2) AND status='open'",[venueId,kinds]);
 const episodes=(await client.query(`SELECT e.id FROM venue_alert_episodes e JOIN venue_incidents i ON i.id=e.incident_id WHERE i.venue_id=$1 AND i.kind=ANY($2) AND e.status<>'suppressed' ORDER BY e.opening_revision FOR UPDATE OF e`,[venueId,kinds])).rows;
 const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
 for(const episode of episodes)await suppressAlertEpisode(client,episode.id,now);
}

export async function suppressAlertEpisode(client:PoolClient,episodeId:string,now:Date){
 await client.query("UPDATE venue_alert_episodes SET status='suppressed',recovery_revision=NULL,opening_processed_at=COALESCE(opening_processed_at,$2),recovery_complete=true WHERE id=$1",[episodeId,now]);
 const accounts=(await client.query('SELECT account_id FROM venue_alert_recipients WHERE episode_id=$1 ORDER BY account_id',[episodeId])).rows;
 for(let offset=0;offset<accounts.length;offset+=100)await client.query(`UPDATE venue_alert_recipients SET reminder_status=CASE WHEN reminder_status='waiting' THEN 'cancelled' ELSE reminder_status END,
  recovery_status=CASE WHEN recovery_status='waiting' THEN 'cancelled' ELSE recovery_status END WHERE episode_id=$1 AND account_id=ANY($2::uuid[])`,[episodeId,accounts.slice(offset,offset+100).map(r=>r.account_id)]);
 await cancelEpisodeMail(client,episodeId,false);
 await settleEpisodeSlots(client,episodeId);
}

async function settleEpisodeSlots(client:PoolClient,episodeId:string){
 const slots=(await client.query(`SELECT r.*,reminder.status AS reminder_outcome,recovery.status AS recovery_outcome FROM venue_alert_recipients r
  LEFT JOIN service_alert_deliveries rem ON rem.episode_id=r.episode_id AND rem.account_id=r.account_id AND rem.state='open' AND rem.notification='reminder'
  LEFT JOIN email_outbox reminder ON reminder.id=rem.outbox_id
  LEFT JOIN service_alert_deliveries rec ON rec.episode_id=r.episode_id AND rec.account_id=r.account_id AND rec.state='recovered' AND rec.notification='transition'
  LEFT JOIN email_outbox recovery ON recovery.id=rec.outbox_id
  WHERE r.episode_id=$1 AND ((r.reminder_status='queued' AND reminder.status IN ('sent','failed','expired','cancelled'))
   OR (r.recovery_status='queued' AND recovery.status IN ('sent','failed','expired','cancelled'))) ORDER BY r.account_id`,[episodeId])).rows;
 for(let offset=0;offset<slots.length;offset+=100){
  const parameters:unknown[]=[],values:string[]=[];
  const outcome=(status:string,mail:string)=>status!=='queued'||!['sent','failed','expired','cancelled'].includes(mail)?status:mail==='cancelled'?'cancelled':'done';
  for(const slot of slots.slice(offset,offset+100)){
   const base=parameters.length;parameters.push(slot.account_id,outcome(slot.reminder_status,slot.reminder_outcome),outcome(slot.recovery_status,slot.recovery_outcome));
   values.push(`($${base+2}::uuid,$${base+3}::text,$${base+4}::text)`);
  }
  // Processing claims retain their slot until their truthful terminal outcome is committed.
  await client.query(`UPDATE venue_alert_recipients r SET reminder_status=v.reminder,recovery_status=v.recovery
   FROM (VALUES ${values.join(',')}) v(account_id,reminder,recovery) WHERE r.episode_id=$1 AND r.account_id=v.account_id`,[episodeId,...parameters]);
 }
}
