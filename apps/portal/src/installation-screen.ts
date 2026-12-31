import {focusControl,focusRedLine,venueMark} from './page-parts.ts';
import {openAction} from './action-window.ts';
import {formatRecentMinute} from '@waitron-io/ui-core';
import '@waitron-io/ui-core/components/wt-lozenge';
import '@waitron-io/ui-core/components/wt-banner';
import '@waitron-io/ui-core/components/wt-disclosure';
import '@waitron-io/ui-core/components/dashboard-status-dot';
import {permissionActions} from './permission-actions.ts';
import {formatDateTime} from './dates.ts';
import {translationConsentScreen} from './translation-consent-screen.ts';
import {venueEmailPage} from './venue-email-screen.ts';
import {remoteScreen,openTrial} from './remote-screen.ts';
import {serviceProblems,backupOverdue,monitoringScreen,remoteFaults,recentCheck} from './alert-screen.ts';
import {backupScreen} from './backup-screen.ts';
import {sentReportsScreen} from './sent-reports-screen.ts';
import {countryFeatureRequestsScreen} from './country-feature-requests-screen.ts';
import {html,nothing,type TemplateResult} from 'lit';
import {repeat} from 'lit/directives/repeat.js';
import {realVenue,venueSections,type AccountInstallation} from './installation-types.ts';
import type {BillingVenue} from './billing-types.ts';
import type {PortalApp} from './app.ts';
const dot=html`<dashboard-status-dot tone="warning"></dashboard-status-dot>`;
function boxState(i:AccountInstallation){
 const now=Date.now();
 return i.revokedAt?'accessStopped'
  :!i.lastContactAt?'accessPending'
  :Date.parse(i.lastContactAt)<now-300000?'accessOffline'
  :!i.leaseExpiresAt||Date.parse(i.leaseExpiresAt)<=now?'accessStale':'accessActive';
}

function backupStatus(i:AccountInstallation,verified=i.overview?.verifiedSnapshotAt){
 const o=i.overview;
 if(!o?.latestSnapshotAt&&!verified)return [8,'noSnapshot'] as const;
 const newer=verified&&o?.latestSnapshotAt&&Date.parse(verified)>Date.parse(o.latestSnapshotAt);
 const incidents=i.monitoring?.enabled?i.monitoring.incidents.map(x=>x.kind):[];
 if(!newer&&(o?.latestSnapshotVerification==='failed'||incidents.includes('verification_failed')))return [7,'failedBackup'] as const;
 if(backupOverdue(i,verified))return [7,'oldBackup'] as const;
 if(!verified&&(o?.verificationOverdue||incidents.includes('snapshot_stale')))return [7,'noVerifiedSnapshot'] as const;
 if(i.services.some(s=>s.service==='retained_snapshots'&&s.state==='unconfigured'))return [8,'backupsOff'] as const;
 if(!verified)return [9,'checkingBackup'] as const;
 return [10,'noProblems'] as const;
}

export function venueStatus(i:AccountInstallation,verified=i.overview?.verifiedSnapshotAt){
 const state=boxState(i);
 if(state==='accessStopped')return [1,state] as const;
 if(!i.canRevoke)return [state==='accessOffline'?3:state==='accessStale'?6:10,state] as const;
 if(i.menuBlockedByWaitron)return [2,'menuTrouble'] as const;
 if(state==='accessOffline'||state==='accessPending')return [3,state==='accessOffline'?'notSince':'notYet'] as const;
 const service=serviceProblems(i);
 if(service.remote)return [4,'remoteTrouble'] as const;
 if(service.live)return [5,'liveTrouble'] as const;
 if(state==='accessStale')return [6,state] as const;
 const backup=backupStatus(i,verified);
 if(backup[1]!=='noProblems')return backup;
 if(remoteStatus(i,remoteFaults(i))==='remoteUnknown')return [10,'remoteUnclear'] as const;
 const live=i.services.find(s=>s.service==='continuous_backup')!;
 if(live.state==='ready'&&(!live.observedAt||Date.parse(live.observedAt)<=Date.now()-300000||live.health==='unknown'))return [10,'liveUnclear'] as const;
 return backup;
}

function trialPrice(app:PortalApp,{currency,netCents}:NonNullable<BillingVenue['connectedPrice']>){
 const price=new Intl.NumberFormat(app.locale==='en'?'en-GB':'es-ES',{style:'currency',currency,trailingZeroDisplay:'stripIfInteger'}).format(netCents/100);
 return html`<p>${app.copy.trialPrice.replace('{price}',()=>price)}</p>`;
}

function nextStep(app:PortalApp,i:AccountInstallation,verified?:string|null){
 const [rank,key]=venueStatus(i,verified),c=app.copy;
 if(rank>8)return nothing;
 const plan=rank>=7&&i.overview?.needsPlan;
 const offer=plan&&app.billing.venues.find(v=>v.venueId===i.venueId&&v.level==='registered'&&v.canStartTrial);
 const remote='/account/venues/'+i.venueId+'/remote-access';
 const notice=key==='menuTrouble'?'#guest-menu-status-'+i.installationId:'';
 const advice=key==='notSince'?c.boxAdvice:key==='notYet'?c.connectAdvice:key==='accessStopped'?c.stoppedAdvice
  :key==='accessStale'?c.staleAdvice:plan?c.planAdvice:rank===8?c.setupAdvice:c.checkAdvice;
 return html`<wt-card class="venue-step">
  ${notice||key==='remoteTrouble'?html`<a class="tap-link" href=${remote+notice} @click=${(event:MouseEvent)=>app.follow(event,remote,false,notice)}>${c[key]}</a>`
   :html`<strong>${rank===5||rank===7?c[key]:advice}</strong>
   ${rank===5||rank===7||key==='notSince'?html`<p>${key==='notSince'?c.sellingAdvice:advice}</p>`:nothing}`}
  ${rank===7&&verified?html`<p>${c.verifiedSnapshot} · <time datetime=${verified}>${formatRecentMinute(verified,app.locale)}</time></p>`:nothing}
  ${offer?html`${offer.connectedPrice?trialPrice(app,offer.connectedPrice):nothing}<div class="snapshot-actions"><wt-button variant="primary" @click=${(event:MouseEvent)=>openTrial(app,event,i.venueId)}>${c.billingStart}</wt-button></div>`:nothing}
  ${!(plan&&rank===8)&&document.querySelector('meta[name="contact-page"]')?html`<a class="tap-link" href=${'/contact#lang='+app.locale}>${c.contactTitle}</a>`:nothing}
 </wt-card>`;
}

type VenueRow={venue:AccountInstallation,status:ReturnType<typeof venueStatus>};

function venueRow(app:PortalApp,href:string,title:string,status:TemplateResult){
 return html`<a class="venue-link" href=${href} @click=${(event:MouseEvent)=>app.follow(event,href)}>
   <strong>${title}</strong> <span>${status}</span><wt-icon name="chevron-right"></wt-icon></a>`;
}

/** One line of the venue's card: what it is, how it is now, and the page behind it if this person may open it. */
function factRow(app:PortalApp,href:string|undefined,label:string,trouble:boolean,value:unknown,description?:string){
 const words=html`<span class="fact-words"><span class="fact-label">${label}</span> <span class="fact-value">${trouble?dot:nothing}${value}</span></span>`;
 return href?html`<a class="venue-fact" href=${href} aria-description=${description??nothing} @click=${(event:MouseEvent)=>app.follow(event,href)}>${words}<wt-icon name="chevron-right"></wt-icon></a>`
  :html`<div class="venue-fact">${words}</div>`;
}

/** A recent minute as it stands inside a sentence. */
function minuteInSentence(app:PortalApp,time:string){
 const label=formatRecentMinute(time,app.locale);
 return app.locale==='es'&&/^\d/.test(label)?'el '+label:label.replace(/^./,first=>first.toLocaleLowerCase(app.locale));
}

function notConnectedSince(app:PortalApp,time:string){
 return html`${app.copy.notSince} <time datetime=${time}>${minuteInSentence(app,time)}</time>`;
}

function connectionRow(app:PortalApp,i:AccountInstallation){
 const c=app.copy,state=boxState(i);
 return factRow(app,undefined,c.connection,state!=='accessActive',state==='accessOffline'?notConnectedSince(app,i.lastContactAt!)
  :c[state==='accessActive'?'connected':state==='accessPending'?'notYet':state]);
}

function liveBackupRow(app:PortalApp,i:AccountInstallation){
 const c=app.copy,b=app.backups,stream=b.page?.continuousRecovery;
 const trouble=!i.revokedAt&&serviceProblems(i).live,state=i.services.find(s=>s.service==='continuous_backup')?.state;
 const upTo=(time:string)=>c.copyUpTo.replace('{time}',minuteInSentence(app,time).replace(/^(today|hoy)\s/,app.locale==='es'?'las ':'').replace(/^las 01/,'la 01'));
 return factRow(app,undefined,c.recoveryLiveBackup,trouble,i.revokedAt?c.copyStopped:trouble?c.healthFailed:b.pending?nothing
  :stream&&b.downloadsEnded?c.copyStopped
  :stream?html`<time datetime=${stream.recoverableAt}>${upTo(stream.recoverableAt)}</time>`
  :state==='unconfigured'?c.copyUnset:state==='provisioning'?c.copyStarting:c.copyUnknown);
}

function backupsRow(app:PortalApp,i:AccountInstallation,verified?:string|null){
 const c=app.copy,[rank,key]=backupStatus(i,verified),trouble=!i.revokedAt&&rank<=8;
 return factRow(app,'/account/venues/'+i.venueId+'/backups',c.snapshotHistory,trouble,
  key==='noSnapshot'?c.backupsNone:verified&&(key==='noProblems'||key==='oldBackup')
   ?html`<time datetime=${verified}>${formatRecentMinute(verified,app.locale)}</time>`:c[key],trouble&&verified&&key==='oldBackup'?c.oldBackup:undefined);
}

function remoteStatus(i:AccountInstallation,faults:ReturnType<typeof remoteFaults>,warning=false){
 const m=i.monitoring,service=i.services.find(s=>s.service==='remote_access')!;
 const cutoff=Date.now()-300000;
 const fresh=(time:string|null)=>!!time&&Date.parse(time)>cutoff;
 if(i.revokedAt)return 'remoteStopped';
 const state=boxState(i);
 if(i.canRevoke&&i.menuBlockedByWaitron)return 'remoteBlockState';
 if(warning||i.overview?.remoteTrouble)return 'healthFailed';
 if(state==='accessPending'&&service.state==='unconfigured')return 'serviceUnconfigured';
 if(state!=='accessActive')return 'remoteUnknown';
 if(service.state==='unconfigured')return 'serviceUnconfigured';
 if(faults.size)return [...faults.values()].includes('failed')?'healthFailed':'healthDegraded';
 if(service.state==='provisioning'&&i.overview?.guestMenuOff)return 'guestMenuOff';
 if(service.state!=='ready')return service.state==='failed'?'serviceFailed':'serviceProvisioning';
 if(service.observedAt!==null||!i.canRevoke){
  if(!fresh(service.observedAt))return 'remoteUnknown';
  if(service.health==='failed')return 'healthFailed';
  if(service.health==='degraded'||i.menuBlockedByWaitron)return 'healthDegraded';
  if(service.health!=='healthy')return 'remoteUnknown';
 }
 if(i.environment==='production')return 'healthHealthy';
 const ignored=['snapshot_stale','verification_failed',...(realVenue(i)?['staff_route_failed','staff_probe_stale']:[])];
 if(m?.incidents.some(({kind})=>!ignored.includes(kind)))return i.canRevoke?'remoteUnknown':'healthDegraded';
 if(!m?.enabled||!m.fresh||!fresh(m.checkedAt)||!m.remoteChecks)return 'remoteUnknown';
 const checks=(realVenue(i)?[m.remoteChecks.public]:Object.values(m.remoteChecks)).map(check=>recentCheck(check,cutoff));
 if(checks.includes('failed'))return 'healthFailed';
 return checks.every(result=>result==='healthy')?'healthHealthy':'remoteUnknown';
}

export function sectionNames(app:PortalApp,venue?:AccountInstallation):Record<string,string>{
 const c=app.copy;
 return {backups:c.snapshotHistory,'remote-access':c.remoteAccess,details:c.venueDetails,email:c.venueEmailPage,translation:c.translationConsent,reports:c.sentReports,
  requests:c.countryFeatureRequests,diagnostics:c.diagnostics,remove:venue?c.removeVenue.replace('{venue}',()=>app.venueTitle(venue)):c.confirmRemove};
}

/** Why the menu translation choices could not be read, when one of these venues shows that. */
export function translationReadError(app:PortalApp,venues:AccountInstallation[]){
 const consent=app.translationConsent;
 return app.accountPage==='venues'&&app.place?.section!=='email'&&!consent.errorVenueId&&venues.some(i=>i.canRevoke)?consent.error:undefined;
}

export function restaurantRefresh(app:PortalApp){
 const controller=app.installations,c=app.copy,remote=app.accountPage==='remoteAccess'||app.place?.section==='email';
 const reports=app.place?.section==='reports'?app.sentReports:undefined;
 return html`<wt-button shape="round" icon="menu-retry" aria-label=${c.refreshStatus}
       .disabled=${!!controller.waiting||!!reports?.waiting||reports?.pending&&reports.target!=='newest'||remote&&(app.remote.changing||!!app.remote.waiting||!!app.action)} .loading=${controller.pending||!!reports?.pending&&reports.target==='newest'} @click=${()=>{
         if(reports)void reports.load();
         if(remote){
          const current=app.sameView();
          void app.remote.load().then(async()=>{
           const active=document.activeElement;
           if(current()&&(active===document.body||active?.matches('.restaurant-title wt-button')))await focusControl(app.root,'#remote-error');
          });
         }
         if(app.firstPage&&!app.action&&!app.transfers.pending)void app.transfers.load();
         if(app.backups.venueId&&[undefined,'backups'].includes(app.place?.section)&&!app.backups.downloading&&!app.backups.downloadProof)void app.backups.load();
         void controller.load();
       }}></wt-button>`;
}
export function restaurantHeader(app:PortalApp,venue:AccountInstallation){
 const c=app.copy,controller=app.installations;
 const refresh=restaurantRefresh(app);
 const base='/account/venues/'+venue.venueId;
 if(app.place?.section)return html`<a class="tap-link" href=${base} @click=${(e:MouseEvent)=>app.follow(e,base)}><wt-icon name="chevron-left"></wt-icon>${app.venueTitle(venue)}</a>
   <div class="restaurant-title"><h1 tabindex="-1">${sectionNames(app,venue)[app.place.section]}</h1>${refresh}</div>`;
 const multiple=controller.organisations.length>1||controller.visible.length>1;
 return html`<div class="restaurant-header">
   ${multiple?html`<a class="tap-link" href="/account/venues" @click=${(e:MouseEvent)=>app.follow(e,'/account/venues')}><wt-icon name="chevron-left"></wt-icon>${c.venues}</a>`:nothing}
   <div class="restaurant-title">
     <h1 tabindex="-1">${app.venueTitle(venue)}</h1>
     ${venue.overview?.preparation?html`<wt-lozenge tone="neutral">${c.snapshotPractice}</wt-lozenge>`:nothing}
     ${refresh}
   </div>
 </div>`;
}

/** How remote access is now: the same word on the venue's card and on its own page. */
function remoteState(i:AccountInstallation){
 const faults=boxState(i)==='accessActive'?remoteFaults(i):new Map<'public'|'staff','failed'|'moved'>();
 const warning=!!i.canRevoke&&!i.revokedAt&&serviceProblems(i).remote;
 return {faults,warning,status:remoteStatus(i,faults,warning)} as const;
}

/** The newest checked backup, from the list or from the venue's summary, whichever knows a later one. */
function verifiedBackup(app:PortalApp,i:AccountInstallation){
 const page=app.backups.page;
 const listed=page?.venueId===i.venueId?page.points.find(p=>!p.practiceUntil&&!p.deleting&&p.verification==='verified')?.capturedAt:undefined;
 const known=i.overview?.verifiedSnapshotAt;
 return listed&&(!known||Date.parse(listed)>Date.parse(known))?listed:known;
}

export function installationScreen(app:PortalApp){
 const c=app.copy,controller=app.installations,disabled=controller.pending||!!controller.waiting;
 const venueId=app.place?.venueId;
 const list=!venueId;
 const byName=(a:AccountInstallation,b:AccountInstallation)=>app.venueTitle(a).localeCompare(app.venueTitle(b),app.locale)||a.venueId.localeCompare(b.venueId);
 const venues=list?controller.installations.filter(i=>!i.portalRemovedAt):controller.visible.filter(i=>!venueId||i.venueId===venueId).sort(byName);
 const business=(i:AccountInstallation)=>i.overview?.businessName??i.legalBusinessId;
 const groups=new Map<string,VenueRow[]>();
 if(list)for(const i of venues){
  const group=groups.get(i.legalBusinessId);
  const row={venue:i,status:venueStatus(i)};
  if(group)group.push(row);
  else groups.set(i.legalBusinessId,[row]);
 }
 const byProblem=(a:VenueRow,b:VenueRow)=>a.status[0]-b.status[0]||byName(a.venue,b.venue);
 const businesses=[...groups.values()].map(group=>group.sort(byProblem)).sort((a,b)=>a[0]!.status[0]-b[0]!.status[0]||business(a[0]!.venue).localeCompare(business(b[0]!.venue),app.locale));
 const refresh=()=>void controller.load();
 const venueLink=({venue:i,status:[rank,key]}:VenueRow)=>
  venueRow(app,'/account/venues/'+i.venueId,app.venueTitle(i),html`${rank<=8?dot:nothing}${key==='notSince'?notConnectedSince(app,i.lastContactAt!):c[key]}`);
 const translationError=translationReadError(app,venues);
 const date=(v:string|null)=>v?html`<time datetime=${v}>${formatDateTime(v,app.locale)}</time>`:c.neverContacted;
 const labels={remote_access:c.remoteAccess,continuous_backup:c.recoveryLiveBackup,retained_snapshots:c.retainedSnapshots};
 const states={unconfigured:c.serviceUnconfigured,provisioning:c.serviceProvisioning,ready:c.serviceReady,failed:c.serviceFailed};
 const health={healthy:c.healthHealthy,degraded:c.healthDegraded,failed:c.healthFailed};
 const section=app.place?.section;
 const remoteSummary=(i:AccountInstallation)=>{
  const {faults,warning,status}=remoteState(i);
  return html`${factRow(app,i.canRevoke?'/account/venues/'+i.venueId+'/remote-access':undefined,c.remoteAccess,warning,c[status])}
    ${!i.canRevoke&&i.menuBlockedByWaitron?html`<p>${c.guestMenuTitle} · ${c.menuBlockState}</p>`:nothing}
    ${!i.canRevoke&&faults.size?html`<div role="group" aria-label=${c.monitoring}>${Array.from(faults,([route,reason])=>{
      const label=route==='public'?c.monitorPublic:c.monitorStaff;
      return html`<div role="group" aria-label=${label}><p>${label} · <span>${reason==='failed'?c.healthFailed:c.monitorRecordMoved}</span></p></div>`;
    })}</div>`:nothing}`;
 };
 const summary=(i:AccountInstallation)=>{
  const verified=verifiedBackup(app,i);
  return html`
    ${i.canRevoke?nextStep(app,i,verified):nothing}
    <div class="restaurant-cards">
    <wt-card>
    ${connectionRow(app,i)}
    ${remoteSummary(i)}
    ${i.canRevoke?html`${liveBackupRow(app,i)}${backupsRow(app,i,verified)}`:nothing}
    </wt-card>
    <wt-card>
    <wt-disclosure heading=${c.more}>${venueSections(i).filter(key=>key!=='backups'&&key!=='remote-access').map(key=>
      venueRow(app,'/account/venues/'+i.venueId+'/'+key,sectionNames(app,i)[key]!,html``))}</wt-disclosure>
    </wt-card>
    </div>`;
 };
 const content=(i:AccountInstallation)=>{
  switch(section){
   case 'backups':return backupScreen(app);
   case 'remote-access':return html`${i.revokedAt?html`<p role="status">${c.accessStopped}</p>`:nothing}${remoteScreen(app,i,remoteState(i).status)}`;
   case 'email':return venueEmailPage(app,!!i.revokedAt);
   case 'details':return html`<div class="venue-details">
    ${i.environment==='test'?html`<p>${venueMark(c,i.overview?.preparation)}</p>`:nothing}
    <dl>${i.overview?html`<dt>${c.legalName}</dt><dd>${i.overview.businessName}</dd>`:nothing}<dt>${c.lastContact}</dt><dd>${date(i.lastContactAt)}</dd>
      ${i.services.map(s=>{
        if(s.service==='remote_access'&&i.canRevoke&&!i.revokedAt){
          const warning=serviceProblems(i).remote;
          if(warning||i.overview?.guestMenuOff)
            return html`<dt>${c.remoteAccess}</dt><dd>${c[remoteStatus(i,remoteFaults(i),warning)]}</dd>`;
        }
        const state=s.service==='retained_snapshots'&&(s.state==='ready'||s.state==='provisioning'&&i.overview?.latestSnapshotAt)
          ?c.snapshotsConfigured
          :s.state==='unconfigured'&&s.service!=='remote_access'?s.service==='continuous_backup'?c.copyUnset:c.snapshotsUnset:states[s.state];
        const current=!i.revokedAt&&s.observedAt&&Date.parse(s.observedAt)>Date.now()-300000;
        return html`<dt>${labels[s.service]}</dt><dd>${state}${current&&s.health!=='unknown'?' · '+health[s.health]:nothing}</dd>`;
      })}</dl>
    ${i.overview?html`<dl><dt>${c.latestSnapshot}</dt><dd>${i.overview.latestSnapshotAt?date(i.overview.latestSnapshotAt):c.noSnapshot}</dd><dt>${c.verifiedSnapshot}</dt><dd>${i.overview.verifiedSnapshotAt?date(i.overview.verifiedSnapshotAt):c.noVerifiedSnapshot}</dd></dl>
      ${!(i.monitoring?.enabled&&i.monitoring.incidents.some(x=>x.kind==='snapshot_stale'))&&backupOverdue(i,i.overview.verifiedSnapshotAt)?html`<p>${i.overview.weekly?c.weeklySnapshotOld:c.snapshotOld}</p>`:nothing}`:nothing}
    ${monitoringScreen(app,i)}</div>`;
   case 'translation':return translationConsentScreen(app,i.venueId);
   case 'reports':return sentReportsScreen(app,i.venueId);
   case 'requests':return countryFeatureRequestsScreen(app,i.venueId);
   case 'diagnostics':{
    const d=app.diagnostics,error=d.errorInstallationId===i.installationId?d.error:undefined;
    return html`<p class="help">${c.diagnosticHelp}</p>
     <wt-form-actions class="in-place" .error=${error?c[error]:''}>
      <wt-button .disabled=${controller.pending||d.pending||!!d.waiting} .loading=${d.pending&&d.selected===i.installationId}
       @click=${async(event:Event)=>{
        const row=(event.currentTarget as HTMLElement).closest('article');
        await d.download(i.installationId);
        if(row?.isConnected&&d.errorInstallationId===i.installationId)focusRedLine(row);
       }}>${c.diagnosticDownload}</wt-button>
     </wt-form-actions>${permissionActions(app,error)}`;
   }
   case 'remove':return i.canRevoke?html`<wt-button .disabled=${disabled} @click=${(event:Event)=>{
    const id=i.installationId;
    const charged=()=>(controller.installations.find(row=>row.installationId===id)??i).overview?.charges;
    controller.choose(id);
    void openAction(app,{
     name:'remove-venue',ask:true,proof:false,danger:true,opener:event.currentTarget as HTMLElement,
     heading:()=>app.copy.removeQuestion.replace('{venue}',()=>app.venueTitle(i)),
     body:()=>{
      const charges=charged();
      return html`<p>${app.copy.removeHelp}</p>${charges?html`<p>${charges==='now'?app.copy.removeChargesNow:app.copy.removeChargesAfterTrial}</p>`:nothing}${permissionActions(app,controller.error)}`;
     },
     confirm:()=>app.copy.confirmRemove,valid:()=>controller.confirming===id,
     ready:()=>!controller.pending&&!controller.waiting,
     closed:()=>controller.leaveRemoval(),after:()=>app.root.querySelector<HTMLElement>('h1'),
     run:async()=>{
      const shown=charged();
      await controller.load();
      // The person confirmed the sentence about charges that the window showed, and no other.
      if(!controller.error&&charged()===shown)await controller.remove();
      const uncertain=controller.error==='removeUncertain'&&controller.confirming===id;
      if(uncertain)await controller.load();
      const venue=controller.installations.find(row=>row.installationId===id);
      if(venue?.portalRemovedAt)return 'done';
      if(uncertain)return {error:venue&&!controller.error?'requestFailed':'removeUncertain'};
      return {error:controller.error==='permissionBusiness'?'removeDenied':controller.error??'requestFailed'};
     },
    });
    const asked=app.action;
    void controller.load().then(()=>{
     if(controller.error==='limited'&&asked&&app.action===asked){asked.error='limited';app.draw();}
    });
   }}>${sectionNames(app,i)[section]}</wt-button>`:nothing;
  }
 };
 const reportsFailed=section==='reports'&&app.sentReports.error==='unavailable';
 const pageError=reportsFailed&&controller.error==='unavailable'||app.action?.request.name==='remove-venue'?undefined:controller.error;
 return html`<section aria-label=${venueId&&venues[0]?(section&&section!=='backups'?sectionNames(app,venues[0])[section]:app.venueTitle(venues[0])):c.installations}>
  ${pageError==='permissionBusiness'?html`<p role="alert">${c.permissionBusiness}</p>`:pageError?html`<wt-form-actions class="in-place" .error=${c[pageError]}></wt-form-actions>`:nothing}${permissionActions(app,pageError)}
  ${!controller.loaded?html`<p role="status">${c.wait}</p>`:app.withoutVenues?html`<wt-card><ol class="steps"><li>${c.connectStepDashboard}</li><li>${c.connectStepServices}</li><li>${c.connectStepPress}</li></ol><p>${c.connectAfter}</p></wt-card>
   ${controller.installations.length?html`<p>${c.removedVenuesElsewhere}</p>`:nothing}`:nothing}
  ${translationError?html`<p class="translation-read-error" role="alert">${c[translationError]}</p>${permissionActions(app,translationError)}`:nothing}
  ${list?businesses.map(group=>html`
    ${groups.size>1?html`<h2 class="business-name">${business(group[0]!.venue)}</h2>`:nothing}
    <wt-card class="venue-group"><section>${repeat(group,row=>row.venue.installationId,venueLink)}</section></wt-card>`):repeat(venues,i=>i.installationId,i=>html`<article class="installation">
    ${section&&venueSections(i).includes(section)?section==='reports'?content(i):html`<wt-card>${content(i)}</wt-card>`:summary(i)}
  </article>`)}
  ${controller.loaded&&venueId&&!venues.length?html`<wt-button .disabled=${disabled} @click=${refresh}>${c.refreshStatus}</wt-button>`:nothing}
 </section>`;
}
