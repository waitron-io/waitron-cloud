import {publicNamesSql} from '@waitron-cloud/registration';
import type {Pool} from 'pg';
import {customerGuestMenuVenueSql,type CustomerMenuCells} from './guest-menu.ts';
import {waitronBlockedSql} from './menu-block.ts';

export interface RemoteProbeTarget {
 installationId:string;
 venueId:string;
 revision:number;
 staffHostname:string;
 publicHostname:string;
}

interface TargetRow extends Omit<RemoteProbeTarget,'revision'> {revision:number|string}

export class RemoteProbeStore {
 readonly #pool:Pool;
 constructor(pool:Pool){this.#pool=pool;}
 async targets(limit=100):Promise<RemoteProbeTarget[]> {
  if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error('invalid_probe_limit');
  const {rows}=await this.#pool.query<TargetRow>(`SELECT i.id AS "installationId",i.venue_id AS "venueId",
   i.configuration_revision AS revision,s.hostname AS "staffHostname",p.hostname AS "publicHostname"
   FROM installations i
   JOIN installation_services x ON x.installation_id=i.id AND x.service='remote_access' AND x.state<>'unconfigured'
   JOIN remote_placements r ON r.installation_id=i.id AND r.venue_id=i.venue_id
   JOIN remote_hostnames s ON s.venue_id=i.venue_id AND s.kind='staff'
   JOIN remote_hostnames p ON p.venue_id=i.venue_id AND p.kind='public'
   WHERE i.revoked_at IS NULL AND i.superseded_by IS NULL
   ORDER BY i.venue_id,i.id LIMIT $1`,[limit]);
  return rows.map(row=>{
   const revision=Number(row.revision);if(!Number.isSafeInteger(revision)||revision<0)throw new Error('invalid_probe_revision');
   return {...row,revision};
  });
 }
}

export interface GuestReadinessScope {venueId:string;cellId:string;environment?:'production'|'test'}
interface GuestProbeTarget extends Pick<RemoteProbeTarget,'installationId'|'publicHostname'|'revision'> {
 /** Rises with every change by the owner or Waitron. */
 sharingRevision:string;
 names:string[];
 blocked:boolean;
 moved:boolean;
}

const guestProbeSource=`FROM venues v
  JOIN remote_placements p ON p.venue_id=v.id
  JOIN remote_cells c ON c.id=p.cell_id AND c.country='ES' AND c.environment=v.environment
  JOIN installations i ON i.id=p.installation_id AND i.venue_id=v.id
  JOIN installation_services s ON s.installation_id=i.id AND s.service='remote_access' AND s.state IN ('ready','provisioning')
  JOIN remote_hostnames h ON h.venue_id=v.id AND h.kind='public'
  LEFT JOIN guest_menus m ON m.venue_id=v.id
  WHERE i.revoked_at IS NULL AND i.superseded_by IS NULL AND ${customerGuestMenuVenueSql}`;

export async function guestProbeScopes(client:Pick<Pool,'query'>,{production,preparation}:CustomerMenuCells):Promise<GuestReadinessScope[]>{
 const {rows}=await client.query<GuestReadinessScope>(`SELECT v.id AS "venueId",c.id AS "cellId",c.environment ${guestProbeSource}
  AND (c.id,c.environment) IN (($1::uuid,'production'),($2::uuid,'test')) ORDER BY v.id`,[production,preparation]);
 return rows;
}

export async function guestProbeTarget(client:Pick<Pool,'query'>,{venueId,cellId,environment='production'}:GuestReadinessScope):Promise<GuestProbeTarget|undefined>{
 const {rows}=await client.query<GuestProbeTarget>(`
  SELECT i.id AS "installationId",i.configuration_revision AS revision,h.hostname AS "publicHostname",${publicNamesSql('h')} AS names,
   (COALESCE(m.revision,0)+(SELECT count(*)+count(w.lifted_at) FROM menu_blocks w WHERE w.venue_id=v.id))::text AS "sharingRevision",
   (m.state IS NOT DISTINCT FROM 'blocked' OR ${waitronBlockedSql}) AS blocked,
   h.record_moved_at IS NOT NULL AND h.hostname<>h.assigned_hostname AS moved
  ${guestProbeSource} AND v.id=$1 AND c.id=$2 AND v.environment=$3`,[venueId,cellId,environment]);
 return rows[0];
}
