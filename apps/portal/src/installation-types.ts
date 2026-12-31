export type MonitoringIncidentKind='disconnected'|'snapshot_stale'|'verification_failed'|'public_route_failed'|'staff_route_failed'|'public_probe_stale'|'staff_probe_stale'|'public_record_moved'|'staff_record_moved';
export interface RemoteCheck {status:'healthy'|'failed';checkedAt:string;certificateNotAfter:string|null;}
export interface AccountInstallation {
 installationId:string;venueId:string;organisationId:string;legalBusinessId:string;environment:string;revision:number;
 revokedAt:string|null;lastContactAt:string|null;leaseExpiresAt:string|null;canRevoke?:boolean;portalRemovedAt?:string|null;
 countryFeatureRequestsAvailable?:true;menuBlockedByWaitron?:true;
 overview?:{guestMenuOff?:true;remoteTrouble?:true;needsPlan?:true;charges?:'now'|'after_trial';verificationOverdue?:true;latestSnapshotVerification?:'pending'|'verified'|'failed'|null;
  weekly?:true;preparation?:true;venueName?:string;organisationName:string;businessName:string;countryCode:string|null;latestSnapshotAt:string|null;verifiedSnapshotAt:string|null};
 monitoring?:{enabled:boolean;fresh:boolean;checkedAt:string|null;incidents:{kind:MonitoringIncidentKind;openedAt:string;changedAt:string}[];remoteChecks?:{public:RemoteCheck|null;staff:RemoteCheck|null}|null};
 services:{service:'continuous_backup'|'remote_access'|'retained_snapshots';state:'unconfigured'|'provisioning'|'ready'|'failed';health:'unknown'|'healthy'|'degraded'|'failed';failure:string|null;observedAt:string|null}[];
}
export function validInstallation(value:unknown):value is AccountInstallation {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const v=value as Record<string,unknown>;
 const id=(s:unknown)=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
 const date=(s:unknown)=>s===null||(typeof s==='string'&&Number.isFinite(Date.parse(s)));
 return ['installationId','venueId','organisationId','legalBusinessId'].every(k=>id(v[k]))&&['test','production'].includes(String(v.environment))&&Number.isSafeInteger(v.revision)&&Number(v.revision)>=0
  &&(v.countryFeatureRequestsAvailable===undefined||v.countryFeatureRequestsAvailable===true)
  &&(v.menuBlockedByWaitron===undefined||v.menuBlockedByWaitron===true)
  &&(v.portalRemovedAt===undefined||date(v.portalRemovedAt)&&(v.portalRemovedAt===null||!!v.revokedAt))
  &&['revokedAt','lastContactAt','leaseExpiresAt'].every(k=>date(v[k]))&&(v.canRevoke===undefined||typeof v.canRevoke==='boolean')&&(v.overview===undefined||validOverview(v.overview))&&(v.monitoring===undefined||validMonitoring(v.monitoring))&&Array.isArray(v.services)&&v.services.length===3
  &&new Set(v.services.map(s=>s?.service)).size===3&&v.services.every(s=>s&&['continuous_backup','remote_access','retained_snapshots'].includes(s.service)&&['unconfigured','provisioning','ready','failed'].includes(s.state)&&['unknown','healthy','degraded','failed'].includes(s.health)&&date(s.observedAt));
}

function validOverview(value:unknown):boolean{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const v=value as Record<string,unknown>;
 const date=(s:unknown)=>s===null||(typeof s==='string'&&Number.isFinite(Date.parse(s)));
 const {venueName,latestSnapshotVerification:check}=v;
 return (v.weekly===undefined||v.weekly===true)&&(v.preparation===undefined||v.preparation===true)
  &&(v.guestMenuOff===undefined||v.guestMenuOff===true)
  &&(v.remoteTrouble===undefined||v.remoteTrouble===true)
  &&(v.needsPlan===undefined||v.needsPlan===true)&&(v.charges===undefined||v.charges==='now'||v.charges==='after_trial')&&(v.verificationOverdue===undefined||v.verificationOverdue===true)
  &&(check===undefined||check===null||check==='verified'||check==='pending'||check==='failed')
  &&(venueName===undefined||(typeof venueName==='string'&&venueName.trim().length>0&&[...venueName].length<=120))
  &&['organisationName','businessName'].every(k=>typeof v[k]==='string'&&v[k].length>0&&[...v[k]].length<=200)&&(v.countryCode===null||(typeof v.countryCode==='string'&&/^[A-Z]{2}$/.test(v.countryCode)))&&date(v.latestSnapshotAt)&&date(v.verifiedSnapshotAt);
}

function validMonitoring(value:unknown):boolean{
 if(!value||typeof value!=='object')return false;const v=value as Record<string,unknown>;
 const date=(s:unknown)=>typeof s==='string'&&Number.isFinite(Date.parse(s));
 const kinds=['disconnected','snapshot_stale','verification_failed','public_route_failed','staff_route_failed','public_probe_stale','staff_probe_stale','public_record_moved','staff_record_moved'];
 const checks=v.remoteChecks,check=(c:unknown)=>{
  if(!c||typeof c!=='object'||Array.isArray(c))return false;const r=c as Record<string,unknown>;
  return Object.keys(r).length===3&&['status','checkedAt','certificateNotAfter'].every(k=>k in r)&&['healthy','failed'].includes(String(r.status))&&date(r.checkedAt)&&(r.certificateNotAfter===null||date(r.certificateNotAfter));
 };
 return typeof v.enabled==='boolean'&&typeof v.fresh==='boolean'&&(v.checkedAt===null||date(v.checkedAt))&&Array.isArray(v.incidents)&&v.incidents.length<=9&&new Set(v.incidents.map(i=>i?.kind)).size===v.incidents.length&&v.incidents.every(i=>i&&kinds.includes(i.kind)&&date(i.openedAt)&&date(i.changedAt))
  &&(checks===undefined||checks===null||!!checks&&typeof checks==='object'&&!Array.isArray(checks)&&Object.keys(checks).length===2&&['public','staff'].every(k=>k in checks&&((checks as Record<string,unknown>)[k]===null||check((checks as Record<string,unknown>)[k]))));
}

/** A venue of a customer: it is live, or in Preparation. The others are our own test venues. */
export const realVenue=(i:AccountInstallation)=>i.environment==='production'||!!i.overview?.preparation;

export function venueSections(i:AccountInstallation){
 return ['details',...(i.canRevoke?['backups','remote-access','email','translation','reports',
  ...(i.environment==='test'&&i.countryFeatureRequestsAvailable?['requests']:[]),
  'diagnostics','remove']:[])];
}
