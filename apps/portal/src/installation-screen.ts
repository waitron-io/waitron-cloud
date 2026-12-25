import {formatRecentMinute} from '@waitron-io/ui-core';
import '@waitron-io/ui-core/components/wt-lozenge';
import '@waitron-io/ui-core/components/wt-banner';
import '@waitron-io/ui-core/components/wt-disclosure';
import '@waitron-io/ui-core/components/dashboard-status-dot';
import {permissionActions} from './permission-actions.ts';
import {formatDateTime} from './dates.ts';
import {translationConsentScreen} from './translation-consent-screen.ts';
import {remoteScreen} from './remote-screen.ts';
import {backupAlerts,monitoringScreen,remoteFaults,recentCheck} from './alert-screen.ts';
import {backupScreen} from './backup-screen.ts';
import {sentReportsScreen} from './sent-reports-screen.ts';
import {countryFeatureRequestsScreen} from './country-feature-requests-screen.ts';
import {html,nothing,type TemplateResult} from 'lit';
import {repeat} from 'lit/directives/repeat.js';
import {venueSections,type AccountInstallation} from './installation-types.ts';
import type {PortalApp} from './app.ts';
function boxState(i:AccountInstallation){
 const now=Date.now();
 return i.revokedAt?'accessStopped'
  :!i.lastContactAt?'accessPending'
  :Date.parse(i.lastContactAt)<now-300000?'accessOffline'
  :!i.leaseExpiresAt||Date.parse(i.leaseExpiresAt)<=now?'accessStale':'accessActive';
}

function venueRow(app:PortalApp,href:string|undefined,title:string,status:TemplateResult){
 const label=html`<strong>${title}</strong> <span>${status}</span>`;
 return href?html`<a class="venue-link" href=${href} @click=${(event:MouseEvent)=>app.follow(event,href)}>
   ${label}<wt-icon name="chevron-right"></wt-icon></a>`:html`<div class="venue-link">${label}</div>`;
}

function remoteStatus(app:PortalApp,i:AccountInstallation,faults:ReturnType<typeof remoteFaults>){
 const c=app.copy,m=i.monitoring,service=i.services.find(s=>s.service==='remote_access')!;
 const cutoff=Date.now()-300000;
 const fresh=(time:string|null)=>!!time&&Date.parse(time)>cutoff;
 if(i.revokedAt)return c.remoteStopped;
 const state=boxState(i);
 if(state==='accessPending'&&service.state==='unconfigured')return c.serviceUnconfigured;
 if(state!=='accessActive')return c.remoteUnknown;
 if(service.state==='unconfigured')return c.serviceUnconfigured;
 if(faults.size)return [...faults.values()].includes('failed')?c.healthFailed:c.healthDegraded;
 if(service.state!=='ready')return {provisioning:c.serviceProvisioning,failed:c.serviceFailed}[service.state];
 if(!fresh(service.observedAt))return c.remoteUnknown;
 if(service.health==='failed')return c.healthFailed;
 if(service.health==='degraded'||i.menuBlockedByWaitron)return c.healthDegraded;
 if(service.health!=='healthy')return c.remoteUnknown;
 if(i.environment==='production')return c.healthHealthy;
 if(m?.incidents.some(({kind})=>kind!=='snapshot_stale'&&kind!=='verification_failed'))return c.healthDegraded;
 if(!m?.enabled||!m.fresh||!fresh(m.checkedAt)||!m.remoteChecks)return c.remoteUnknown;
 const checks=Object.values(m.remoteChecks).map(check=>recentCheck(check,cutoff));
 if(checks.includes('failed'))return c.healthFailed;
 return checks.every(result=>result==='healthy')?c.healthHealthy:c.remoteUnknown;
}

export function sectionNames(app:PortalApp):Record<string,string>{
 const c=app.copy;
 return {details:c.venueDetails,translation:c.translationConsent,reports:c.sentReports,
  requests:c.countryFeatureRequests,diagnostics:c.diagnosticDownload,remove:c.removeVenue};
}

export function restaurantRefresh(app:PortalApp){
 const controller=app.installations,c=app.copy;
 return html`<wt-button shape="round" icon="menu-retry" aria-label=${c.refreshStatus}
       .disabled=${controller.pending||!!controller.waiting} .loading=${controller.pending} @click=${()=>{
         if(app.backups.venueId&&!app.venueRoute?.[3]&&!app.backups.downloading&&!app.backups.downloadProof)void app.backups.load();
         void controller.load();
       }}></wt-button>`;
}
export function restaurantHeader(app:PortalApp,venue:AccountInstallation){
 const c=app.copy,controller=app.installations,state=boxState(venue);
 const refresh=restaurantRefresh(app);
 const base='/account/venues/'+venue.venueId;
 if(app.venueRoute?.[3])return html`<a class="tap-link" href=${base} @click=${(e:MouseEvent)=>app.follow(e,base)}><wt-icon name="chevron-left"></wt-icon>${app.venueTitle(venue)}</a>
   <div class="restaurant-title"><h1 tabindex="-1">${sectionNames(app)[app.venueRoute[3]]}</h1>${refresh}</div>`;
 const multiple=controller.organisations.length>1||controller.visible.length>1;
 return html`<div class="restaurant-header">
   ${multiple?html`<a class="tap-link" href="/account/venues" @click=${(e:MouseEvent)=>app.follow(e,'/account/venues')}><wt-icon name="chevron-left"></wt-icon>${c.venues}</a>`:nothing}
   <div class="restaurant-title">
     <h1 tabindex="-1">${app.venueTitle(venue)}</h1>
     ${venue.overview?.preparation?html`<wt-lozenge tone="neutral">${c.snapshotPractice}</wt-lozenge>`:nothing}
     ${refresh}
   </div>
   <div role="status"><dashboard-status-dot tone=${state==='accessActive'?'success':state==='accessPending'?'hollow':state==='accessStopped'?'danger':'warning'}></dashboard-status-dot><span><strong>${c[state]}</strong>${state==='accessOffline'&&venue.lastContactAt?html` · <span class="contact">${c.lastContact.toLocaleLowerCase(app.locale)} <time datetime=${venue.lastContactAt}>${formatRecentMinute(venue.lastContactAt,app.locale).replace(/^./,first=>first.toLocaleLowerCase(app.locale))}</time></span>`:nothing}</span></div>
 </div>`;
}

export function installationScreen(app:PortalApp, remoteOnly = false){
 const c=app.copy,controller=app.installations,disabled=controller.pending||!!controller.waiting;
 const venueId=app.venueRoute?.[2];
 const venues=controller.visible.filter(i=>!venueId||i.venueId===venueId).sort((a,b)=>app.venueTitle(a).localeCompare(app.venueTitle(b),app.locale)||a.venueId.localeCompare(b.venueId));
 const list=!remoteOnly&&!venueId;
 const refresh=()=>void controller.load();
 const venueLink=(i:AccountInstallation)=>{
  const href='/account/venues/'+i.venueId, state=boxState(i);
  const problem=state!=='accessActive'&&state!=='accessPending';
  return venueRow(app,href,app.venueTitle(i),html`${problem?html`<dashboard-status-dot tone=${state==='accessStopped'?'danger':'warning'}></dashboard-status-dot>`:nothing}${c[state]}`);
 };
 const canWithdrawPaidMail=(i:AccountInstallation)=>i.revokedAt&&i.canRevoke&&i.paidMailConsent;
 const removedPaidMail=remoteOnly&&!venueId?controller.installations.filter(i=>i.portalRemovedAt&&canWithdrawPaidMail(i)):[];
 const withdrawPaidMail=(i:AccountInstallation)=>html`<p>${c.venuePaidNoBox}</p>
  <wt-button .disabled=${disabled} @click=${()=>void controller.withdrawPaidMail(i.installationId)}>${c.venuePaidTurnOff}</wt-button>`;
 const consent=app.translationConsent,session=app.session.state;
 const billingAvailable=session.kind==='authenticated'&&session.billingTrialAvailable===true;
 const translationReadError=!remoteOnly&&!consent.errorVenueId&&venues.some(i=>i.canRevoke)?consent.error:undefined;
 const date=(v:string|null)=>v?html`<time datetime=${v}>${formatDateTime(v,app.locale)}</time>`:c.neverContacted;
 const labels={remote_access:c.remoteAccess,continuous_backup:c.continuousBackup,retained_snapshots:c.retainedSnapshots};
 const states={unconfigured:c.serviceUnconfigured,provisioning:c.serviceProvisioning,ready:c.serviceReady,failed:c.serviceFailed};
 const health={unknown:c.healthUnknown,healthy:c.healthHealthy,degraded:c.healthDegraded,failed:c.healthFailed};
 const section=app.venueRoute?.[3];
 const remoteSummary=(i:AccountInstallation)=>{
  const faults=boxState(i)==='accessActive'?remoteFaults(i):new Map<'public'|'staff','failed'|'moved'>();
  return html`${venueRow(app,i.canRevoke?'/account/remote-access/'+i.venueId:undefined,c.remoteAccess,html`${remoteStatus(app,i,faults)}`)}
    ${i.menuBlockedByWaitron?html`<p>${c.guestMenuTitle} · ${c.menuBlockState}</p>`:nothing}
    ${faults.size?html`<div role="group" aria-label=${c.monitoring}>${Array.from(faults,([route,reason])=>{
      const label=route==='public'?c.monitorPublic:c.monitorStaff;
      return html`<div role="group" aria-label=${label}><p>${label} · <span>${reason==='failed'?c.healthFailed:c.monitorRecordMoved}</span></p></div>`;
    })}</div>`:nothing}`;
 };
 const content=(i:AccountInstallation)=>{
  switch(section){
   case 'details':return html`<div class="venue-details">
    <p>${i.environment==='test'?c.pairTest:c.pairProduction}${i.overview?.countryCode?html` · ${i.overview.countryCode}`:nothing}</p>
    <dl>${i.overview?html`<dt>${c.legalName}</dt><dd>${i.overview.businessName}</dd>`:nothing}<dt>${c.pairVenue}</dt><dd class="venue-id">${i.venueId}</dd><dt>${c.lastContact}</dt><dd>${date(i.lastContactAt)}</dd><dt>${c.accessExpires}</dt><dd>${date(i.leaseExpiresAt)}</dd>
      ${i.services.map(s=>html`<dt>${labels[s.service]}</dt><dd>${states[s.state]} · ${health[!i.revokedAt&&s.observedAt&&Date.parse(s.observedAt)>Date.now()-300000?s.health:'unknown']}</dd>`)}</dl>
    ${i.overview?html`<dl><dt>${c.latestSnapshot}</dt><dd>${i.overview.latestSnapshotAt?date(i.overview.latestSnapshotAt):c.noSnapshot}</dd><dt>${c.verifiedSnapshot}</dt><dd>${i.overview.verifiedSnapshotAt?date(i.overview.verifiedSnapshotAt):c.noVerifiedSnapshot}</dd></dl>
      ${i.overview.verifiedSnapshotAt&&Date.parse(i.overview.verifiedSnapshotAt)<Date.now()-172800000?html`<p>${c.snapshotOld}</p>`:nothing}`:nothing}
    ${monitoringScreen(app,i)}</div>`;
   case 'translation':return translationConsentScreen(app,i.venueId);
   case 'reports':return sentReportsScreen(app,i.venueId);
   case 'requests':return countryFeatureRequestsScreen(app,i.venueId);
   case 'diagnostics':return html`<p class="help">${c.diagnosticHelp}</p><wt-button .disabled=${controller.pending||app.diagnostics.pending||!!app.diagnostics.waiting}
      .loading=${app.diagnostics.pending&&app.diagnostics.selected===i.installationId} @click=${()=>{void app.diagnostics.download(i.installationId);}}>${c.diagnosticDownload}</wt-button>
    ${app.diagnostics.error&&app.diagnostics.errorInstallationId===i.installationId?html`<p role="alert">${c[app.diagnostics.error]}</p>${permissionActions(app,app.diagnostics.error)}`:nothing}
`;
   case 'remove':return html`    ${controller.confirming===i.installationId?html`<div role="group" aria-label=${c.removeVenue} aria-describedby=${'remove-help-'+i.installationId}><div id=${'remove-help-'+i.installationId}><p>${c.removeHelp}</p>${i.environment==='test'&&billingAvailable?html`<p>${c.removeBackupDates}</p>`:nothing}</div>
      <wt-form-actions><wt-button .disabled=${controller.pending} @click=${()=>controller.choose()}>${c.cancelRemove}</wt-button><wt-button .disabled=${disabled} @click=${()=>{void controller.remove();}}>${c.confirmRemove}</wt-button></wt-form-actions></div>`
      :i.canRevoke?html`<wt-button .disabled=${disabled} @click=${()=>controller.choose(i.installationId)}>${c.removeVenue}</wt-button>`:nothing}
`;
  }
 };
 return html`<section aria-label=${!remoteOnly&&venueId&&venues[0]?(section?sectionNames(app)[section]:app.venueTitle(venues[0])):c.installations}>${remoteOnly?html`<h2>${c.installations}</h2>`:nothing}
  ${controller.error==='permissionBusiness'?html`<p role="alert">${c.permissionBusiness}</p>`:controller.error?html`<wt-form-actions class="in-place" .error=${c[controller.error]}></wt-form-actions>`:nothing}${permissionActions(app,controller.error)}
  ${!controller.loaded?html`<p role="status">${c.wait}</p>`:!controller.organisations.length&&!controller.error?html`<p>${controller.installations.length?c.removedVenuesElsewhere:c.noInstallations}</p>`:nothing}
  ${venueId?nothing:controller.organisations.length>1?html`<div class="business-choice"><label for="venue-organisation">${c.chooseOrganisation}</label><select id="venue-organisation" ?disabled=${controller.pending} @change=${(e:Event)=>controller.selectOrganisation((e.target as HTMLSelectElement).value)}>${controller.organisations.map(o=>html`<option value=${o.id} .selected=${o.id===controller.selectedOrganisation}>${o.name}</option>`)}</select></div>`:remoteOnly&&controller.organisations.length?html`<p>${controller.organisations[0]!.name}</p>`:nothing}
  ${translationReadError?html`<p class="translation-read-error" role="alert">${c[translationReadError]}</p>${permissionActions(app,translationReadError)}`:nothing}
  ${list?repeat(venues,i=>i.installationId,venueLink):repeat(venues,i=>i.installationId,i=>html`<article class="installation">
    ${remoteOnly ? html`<h3>${app.venueTitle(i)}</h3>
      ${i.revokedAt ? html`<p role="status">${c.accessStopped}</p><p>${c.remoteRevoked}</p>` : nothing}
      ${i.canRevoke ? remoteScreen(app, i) : nothing}
      ${canWithdrawPaidMail(i)?withdrawPaidMail(i):nothing}
    ` : section&&venueSections(i).includes(section)?html`<wt-card>${content(i)}</wt-card>`:html`
    <div class="restaurant-cards">
    ${i.canRevoke?html`<wt-card>${backupScreen(app,i.venueId)}${backupAlerts(app,i)}</wt-card>`:nothing}
    <wt-card>
    ${remoteSummary(i)}
    </wt-card>
    <wt-card>
    <wt-disclosure heading=${c.more}>${venueSections(i).map(key=>
      venueRow(app,'/account/venues/'+i.venueId+'/'+key,sectionNames(app)[key]!,html``))}</wt-disclosure>
    </wt-card>
    </div>`}
  </article>`)}
  ${repeat(removedPaidMail,i=>i.venueId,i=>html`<article class="installation"><h3>${app.venueTitle(i)}</h3>${withdrawPaidMail(i)}</article>`)}
  ${remoteOnly?html`<p role="status">${controller.paidMailWithdrawn?c.venuePaidSaved:nothing}</p>`:nothing}
  ${remoteOnly||controller.loaded&&venueId&&!venues.length?html`<wt-button .disabled=${disabled} @click=${refresh}>${c.refreshStatus}</wt-button>`:nothing}
 </section>`;
}
