import {factRow,focusRedLine} from './page-parts.ts';
import {formatDateTime} from './dates.ts';
import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
import {realVenue,type AccountInstallation,type RemoteCheck} from './installation-types.ts';
export function alertScreen(app:PortalApp){
 const a=app.alerts,c=app.copy,disabled=a.pending||!!a.waiting;
 const submit=async(event:Event)=>{
  const section=(event.currentTarget as HTMLElement).closest('section');
  if(a.loaded)await a.save();else await a.load();
  if(a.error&&section)focusRedLine(section);
 };
 return html`<section aria-label=${c.serviceAlerts}>
  ${a.saved?html`<p role="status">${c.alertsSaved}</p>`:nothing}
  ${!a.loaded?nothing:html`
   ${factRow(app, undefined, c.alertsEvent, false, a.enabled ? c.alertsOn : c.alertsOff, undefined,
     html`<wt-button id="service-alerts-enabled" .disabled=${disabled}
       @click=${() => a.choose(!a.enabled, a.locale)}>${a.enabled ? c.alertsTurnOff : c.alertsTurnOn}</wt-button>`)}
   ${factRow(app, undefined, c.language, false, a.locale === 'es' ? 'Español' : 'English', undefined,
     html`<wt-button aria-controls="alert-language" aria-expanded=${String(a.editingLanguage)} .disabled=${disabled}
       @click=${() => { a.editingLanguage = !a.editingLanguage; app.draw(); }}>${c.changeSetting}</wt-button>`)}
   <div ?hidden=${!a.editingLanguage}><div class="business-choice"><label for="alert-language">${c.alertsLanguage}</label><select id="alert-language" ?disabled=${disabled} @change=${(e:Event)=>a.choose(a.enabled,(e.target as HTMLSelectElement).value==='es'?'es':'en')}><option value="en" .selected=${a.locale==='en'}>English</option><option value="es" .selected=${a.locale==='es'}>Español</option></select></div></div>
  `}
  ${a.dirty && !a.pending ? html`<p role="status">${c.alertsUnsaved}</p>` : nothing}
  <wt-form-actions class="in-place" .error=${a.error?c[a.error]:''}>
   <wt-button .loading=${a.pending && a.dirty} .disabled=${disabled||(a.loaded&&!a.dirty)} @click=${submit}>${a.loaded?c.alertsSave:c.alertsLoad}</wt-button>
  </wt-form-actions>
 </section>`;
}
export function recentCheck(check:RemoteCheck|null,cutoff:number){
 return check&&Date.parse(check.checkedAt)>cutoff?check.status:'unknown';
}
export function backupOverdue(i:AccountInstallation,date:string|null|undefined){
 if(!i.services.some(s=>s.service==='retained_snapshots'&&s.state!=='unconfigured'))return false;
 return !!date&&Date.parse(date)<Date.now()-(i.overview?.weekly?8:2)*86400000;
}
/** The staff address of a real venue cannot be used from outside, so a failed check of it is no fault. */
export function remoteFaults(i:AccountInstallation){
 const m=i.monitoring,cutoff=Date.now()-300000;
 const faults=new Map<'public'|'staff','moved'|'failed'>();
 if(!m?.enabled)return faults;
 const current=new Set(m.incidents.map(x=>x.kind));
 for(const route of ['public','staff'] as const){
  if(current.has(`${route}_record_moved`))faults.set(route,'moved');
  else if(!(route==='staff'&&realVenue(i))&&m.fresh&&m.checkedAt&&Date.parse(m.checkedAt)>cutoff&&!current.has(`${route}_probe_stale`)
   &&recentCheck(m.remoteChecks?.[route]??null,cutoff)==='failed')faults.set(route,'failed');
 }
 return faults;
}
export function monitoringScreen(app:PortalApp,installation:AccountInstallation){
 const m=installation.monitoring,c=app.copy;
 if(!m?.enabled)return nothing;
 const cutoff=Date.now()-300000;
 const fresh=m.fresh&&m.checkedAt&&Date.parse(m.checkedAt)>cutoff;
 const clear=!m.incidents.length&&(!m.remoteChecks||Object.values(m.remoteChecks).every(check=>recentCheck(check,cutoff)==='healthy'));
 const copy={disconnected:c.monitorDisconnected,snapshot_stale:installation.overview?.weekly?c.monitorWeeklyStale:c.monitorSnapshotStale,verification_failed:c.monitorVerificationFailed};
 const current=new Set(m.incidents.map(i=>i.kind));
 const remote=(['public','staff'] as const).map(kind=>{
  const check=m.remoteChecks?.[kind],stale=current.has(`${kind}_probe_stale`),result=recentCheck(check??null,cutoff);
  const label=kind==='public'?c.monitorPublic:c.monitorStaff;
  const state=current.has(`${kind}_record_moved`)?c.monitorRecordMoved:!fresh||result==='unknown'||stale?c.remoteUnknown:result==='failed'?c.healthFailed:c.healthHealthy;
  return html`<section role="group" aria-label=${label}><h3>${label}</h3><p>${state}</p>
   ${check?html`<p>${c.monitorRouteChecked}: <time datetime=${check.checkedAt}>${formatDateTime(check.checkedAt,app.locale)}</time></p>`:nothing}
   </section>`;
 });
 return html`<section role="group" aria-label=${c.monitoring}><h2>${c.monitoring}</h2>
  ${!fresh?html`<p role="status">${c.remoteUnknown}</p>`:clear?html`<p>${c.monitorNoAlerts}</p>`:nothing}
  ${m.checkedAt?html`<p>${c.monitorChecked}: <time datetime=${m.checkedAt}>${formatDateTime(m.checkedAt,app.locale)}</time></p>`:nothing}
  ${m.incidents.filter(i=>Object.hasOwn(copy,i.kind)).map(i=>html`<p>${copy[i.kind as keyof typeof copy]}</p><p>${c.monitorSince}: <time datetime=${i.openedAt}>${formatDateTime(i.openedAt,app.locale)}</time></p>`)}
  ${m.remoteChecks?remote:nothing}
 </section>`;
}

export function serviceProblems(i:AccountInstallation){
 const failed=(service:AccountInstallation['services'][number]['service'])=>{
  const s=i.services.find(s=>s.service===service)!;
  return s.state==='failed'||s.state==='ready'&&!!s.observedAt&&Date.parse(s.observedAt)>Date.now()-300000
   &&(s.health==='failed'||s.health==='degraded');
 };
 return {remote:!!(i.menuBlockedByWaitron||i.overview?.remoteTrouble||failed('remote_access')||remoteFaults(i).size),
  live:failed('continuous_backup')};
}
