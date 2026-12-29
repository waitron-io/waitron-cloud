import {formatDateTime} from './dates.ts';
import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
import type {AccountInstallation,RemoteCheck} from './installation-types.ts';
export function alertScreen(app:PortalApp){
 const a=app.alerts,c=app.copy,disabled=a.pending||!!a.waiting;
 return html`<section aria-label=${c.serviceAlerts}><h2>${c.serviceAlerts}</h2><p>${c.alertsHelp}</p>
  ${a.error?html`<p role="alert">${c[a.error]}</p>`:nothing}
  ${a.saved?html`<p role="status">${c.alertsSaved}</p>`:nothing}
  ${!a.loaded?html`<wt-button .disabled=${disabled} @click=${()=>{void a.load();}}>${c.alertsLoad}</wt-button>`:html`
   <label class="alert-choice"><input id="service-alerts-enabled" type="checkbox" .checked=${a.enabled} ?disabled=${disabled} @change=${(e:Event)=>a.choose((e.target as HTMLInputElement).checked,a.locale)}>${c.alertsReceive}</label>
   <div class="business-choice"><label for="alert-language">${c.alertsLanguage}</label><select id="alert-language" ?disabled=${disabled} @change=${(e:Event)=>a.choose(a.enabled,(e.target as HTMLSelectElement).value==='es'?'es':'en')}><option value="en" .selected=${a.locale==='en'}>English</option><option value="es" .selected=${a.locale==='es'}>Español</option></select></div>
   <wt-form-actions class="in-place"><wt-button .disabled=${disabled||!a.dirty} @click=${()=>{void a.save();}}>${c.alertsSave}</wt-button></wt-form-actions>`}
 </section>`;
}
export function recentCheck(check:RemoteCheck|null,cutoff:number){
 return check&&Date.parse(check.checkedAt)>cutoff?check.status:'unknown';
}
export function backupOverdue(i:AccountInstallation,date:string|null|undefined){
 if(!i.services.some(s=>s.service==='retained_snapshots'&&s.state!=='unconfigured'))return false;
 return !!date&&Date.parse(date)<Date.now()-(i.overview?.weekly?8:2)*86400000;
}
export function backupAlerts(app:PortalApp,i:AccountInstallation,failedBadge:boolean,listed?:string){
 const m=i.monitoring,c=app.copy;
 if(i.revokedAt)return nothing;
 const verified=listed??i.overview?.verifiedSnapshotAt;
 const last=verified??i.overview?.latestSnapshotAt;
 const incidents=m?.enabled?m.incidents.map(i=>i.kind):[];
 const overdue=backupOverdue(i,last)||(!verified&&incidents.includes('snapshot_stale'));
 return html`${overdue?html`<wt-banner tone="warning" .message=${i.overview?.weekly?c.noRecentWeeklyBackup:c.noRecentBackup}></wt-banner>`:nothing}
  ${!failedBadge&&incidents.includes('verification_failed')?html`<wt-banner tone="warning" .message=${c.snapshotFailed}></wt-banner>`:nothing}`;
}

export function remoteFaults(i:AccountInstallation){
 const m=i.monitoring,cutoff=Date.now()-300000;
 const faults=new Map<'public'|'staff','moved'|'failed'>();
 if(!m?.enabled)return faults;
 const current=new Set(m.incidents.map(x=>x.kind));
 for(const route of ['public','staff'] as const){
  if(current.has(`${route}_record_moved`))faults.set(route,'moved');
  else if(m.fresh&&m.checkedAt&&Date.parse(m.checkedAt)>cutoff&&!current.has(`${route}_probe_stale`)
   &&recentCheck(m.remoteChecks?.[route]??null,cutoff)==='failed')faults.set(route,'failed');
 }
 return faults;
}
export function monitoringScreen(app:PortalApp,installation:AccountInstallation){
 const m=installation.monitoring,c=app.copy;
 if(!m?.enabled)return html`<p>${c.monitorOff}</p>`;
 const cutoff=Date.now()-300000;
 const fresh=m.fresh&&m.checkedAt&&Date.parse(m.checkedAt)>cutoff;
 const clear=!m.incidents.length&&(!m.remoteChecks||Object.values(m.remoteChecks).every(check=>recentCheck(check,cutoff)==='healthy'));
 const copy={disconnected:c.monitorDisconnected,snapshot_stale:installation.overview?.weekly?c.monitorWeeklyStale:c.monitorSnapshotStale,verification_failed:c.monitorVerificationFailed};
 const current=new Set(m.incidents.map(i=>i.kind));
 const remote=(['public','staff'] as const).map(kind=>{
  const check=m.remoteChecks?.[kind],stale=current.has(`${kind}_probe_stale`),result=recentCheck(check??null,cutoff);
  const state=!fresh||result==='unknown'||stale?(kind==='public'?c.monitorPublicUnknown:c.monitorStaffUnknown):result==='failed'?(kind==='public'?c.monitorPublicFailed:c.monitorStaffFailed):(kind==='public'?c.monitorPublicHealthy:c.monitorStaffHealthy);
  return html`<section role="group" aria-label=${kind==='public'?c.monitorPublic:c.monitorStaff}><h3>${kind==='public'?c.monitorPublic:c.monitorStaff}</h3><p>${state}</p>
   ${current.has(`${kind}_record_moved`)?html`<p>${c.monitorRecordMoved}</p>`:nothing}
   ${check?html`<p>${c.monitorRouteChecked}: <time datetime=${check.checkedAt}>${formatDateTime(check.checkedAt,app.locale)}</time></p>`:nothing}
   </section>`;
 });
 return html`<section role="group" aria-label=${c.monitoring}><h2>${c.monitoring}</h2>
  ${!fresh?html`<p role="status">${c.monitorUnknown}</p>`:clear?html`<p>${c.monitorNoAlerts}</p>`:nothing}
  ${m.checkedAt?html`<p>${c.monitorChecked}: <time datetime=${m.checkedAt}>${formatDateTime(m.checkedAt,app.locale)}</time></p>`:nothing}
  ${m.incidents.filter(i=>Object.hasOwn(copy,i.kind)).map(i=>html`<p>${copy[i.kind as keyof typeof copy]}</p><p>${c.monitorSince}: <time datetime=${i.openedAt}>${formatDateTime(i.openedAt,app.locale)}</time></p>`)}
  ${m.remoteChecks?remote:nothing}
 </section>`;
}
