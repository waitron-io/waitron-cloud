import {enrollmentError,redLineTarget} from './page-parts.ts';
import {openAction} from './action-window.ts';
import '@waitron-io/ui-core/components/wt-banner';
import {escapeStops,selectButton,selectionBar,tickRow} from './backup-delete-select.ts';
import {permissionActions} from './permission-actions.ts';
import {formatCaptureTimes,formatDateTime} from './dates.ts';
import {html,noChange,nothing} from 'lit';
import {live} from 'lit/directives/live.js';
import type {PortalApp} from './app.ts';
import type {BackupExport,BackupPointView} from './backup-types.ts';

function masterKeyName({masterKeyId,masterKeyDay}: BackupExport['manifest']) {
 const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
 // Waitron prints the first four of thirteen fixed-width base-31 digits alongside the date.
 let prefix = BigInt('0x'+masterKeyId) / 31n**9n;
 let symbols = '';
 for(let index = 0; index < 4; index++) {
  symbols = alphabet[Number(prefix % 31n)] + symbols;
  prefix /= 31n;
 }
 return `${masterKeyDay} · ${symbols}`;
}

import {formatRecentMinute} from '@waitron-io/ui-core';
import type {AccountInstallation} from './installation-types.ts';
import type {BackupDownload} from './backup-types.ts';

const dot=html`<dashboard-status-dot tone="warning"></dashboard-status-dot>`;
export function continuousCopyCard(app:PortalApp,i:AccountInstallation,warning:boolean){
 const c=app.copy,b=app.backups,stream=b.page?.continuousRecovery;
 if(i.revokedAt||b.downloadsEnded)return nothing;
 const state=i.services.find(s=>s.service==='continuous_backup')?.state;
 return html`<wt-card><div class="continuous-copy"><h2>${c.recoveryLiveBackup}</h2><b>
  ${warning?html`${dot}${c.healthFailed}`:b.pending?nothing:stream?html`<time datetime=${stream.recoverableAt}>${formatRecentMinute(stream.recoverableAt,app.locale)}</time>`:state==='unconfigured'?c.copyUnset:state==='provisioning'?c.copyStarting:c.copyUnknown}</b></div></wt-card>`;
}

export function backupScreen(app:PortalApp,warning?:string){
 const c=app.copy,b=app.backups,page=b.page,exit=page?.exitRecovery;
 const points=page?.points??[],ordinary=points.filter(p=>!p.practiceUntil),practice=points.filter(p=>p.practiceUntil);
 const latest=ordinary[0];
 // The newest seven, or as far as the newest verified backup, or the one last chosen to download.
 const verified=ordinary.findIndex(p=>p.verification==='verified'&&!p.deleting);
 const shown=b.showAll||b.selecting?ordinary.length:Math.max(7,verified+1,ordinary.findIndex(p=>p.id===b.selected)+1);
 const captures=formatCaptureTimes(points.map(p=>p.capturedAt),app.locale);
 const disabled=app.installations.pending||b.pending||b.downloading&&!b.downloadProof||!!b.waiting||app.actionProof.pending;
 const refusal=b.error==='permissionBusiness'?html`<p role="alert">${c.permissionBusiness}</p>`:b.error&&(!page||!b.downloadError)?html`<wt-form-actions class="in-place" .error=${c[b.error]}></wt-form-actions>`:nothing;
 const focusDownload=(id?:string)=>queueMicrotask(()=>app.root.querySelector<HTMLElement>(`[data-point="${id}"] [data-download="download"]`)?.focus());
 const cancel=()=>{b.cancelDownload();app.draw();focusDownload(b.selected);};
 const row=(p:BackupPointView)=>{
  const selected=p.id===b.selected,proof=selected&&b.downloadProof;
  const type=p.practiceUntil?c.snapshotPractice:c.backupFrom;
  const capture=captures[points.indexOf(p)]!;
  const failure=selected&&b.downloadError;
  const start=(event:Event,kind:BackupDownload|'continue')=>{
   const {listing,venueId}=b;
   const ask=p.verification==='failed'&&kind!=='continue';
   if(!ask){b.downloadError=undefined;b.select(p.id);}
   const selectedAtPress=b.selected;
   const file=()=>app.root.querySelector<HTMLElement>(`[data-point="${p.id}"]`);
   const heading=()=>kind==='continue'?app.copy.verifyContinue:kind==='download'?app.copy.verifyBackup:
    kind==='download-database'?app.copy.verifyDatabase:app.copy.verifyManifest;
   const refreshedOpener=()=>app.root.querySelector<HTMLElement>(`[data-point="${p.id}"] [data-download="${kind}"]`);
   const check={
    refreshedOpener,
    after:()=>kind==='download-database'||kind==='continue'?file():null,
    name:kind,proof:'enrolled' as const,opener:event.currentTarget as HTMLElement,
    valid:()=>listing===b.listing&&venueId===b.venueId&&selectedAtPress===b.selected&&!b.page?.exitRecovery?.expired&&
     (kind==='continue'?b.downloadProof:!b.pending&&(!b.downloading||b.downloadProof)&&b.canDownload(kind,p.id)),
    confirm:()=>app.copy.saveFile,
    run:async()=>{
     if(kind==='continue')b.continueDownload();
     else {
      if(ask)b.select(p.id);
      const current=app.sameView();
      void b.download(kind).then(()=>{
       if(current()&&listing===b.listing&&p.id===b.selected&&(document.activeElement===document.body||document.activeElement===file()))
        refreshedOpener()?.focus({preventScroll:true});
      });
     }
     return 'done' as const;
    }
   };
   if(ask){
    void openAction(app,{...check,name:'download-failed',ask:true,heading:()=>app.copy.downloadFailedQuestion,
     body:()=>html`<p>${app.copy.mayNotRestore}</p>`,verifyHeading:heading});
   }else void openAction(app,{...check,ask:false,heading,failed:error=>{
    b.downloadError=error;
    queueMicrotask(async()=>{
     const row=file()?.querySelector('wt-form-actions');
     await row?.updateComplete;
     redLineTarget(row)?.focus();
    });
   }});
  };
  const action=(kind:BackupDownload,label:string)=>{
   if(proof||exit?.expired||!b.canDownload(kind,p.id))return nothing;
   const loading=selected&&b.exporting&&kind==='download';
   return html`<wt-button data-download=${kind} icon=${kind==='download'?'download':nothing}
    aria-label=${label+' '+type+' '+capture} .loading=${loading}
    .disabled=${!loading&&(disabled||(kind==='download-manifest'&&(!selected||!b.exportManifest)))}
    @click=${(event:Event)=>start(event,kind)}>${label}</wt-button>`;
  };
  const why=`why-${p.id}`,held=p.protection==='recovery'&&(!p.practiceUntil||b.selecting);
  const words=html`<div>
    <time datetime=${p.capturedAt}>${formatRecentMinute(p.capturedAt,app.locale)}${capture.slice(formatDateTime(p.capturedAt,app.locale).length)}</time>
    ${p.deleting?html`<wt-lozenge id=${why} tone="neutral">${c.fileDeleting}</wt-lozenge>`:p.practiceUntil&&p.verification!=='failed'?nothing:html`<wt-lozenge tone=${p.verification==='failed'?'danger':p.verification==='verified'?'success':'neutral'}>${p.verification==='failed'?c.fileFailed:p.verification==='verified'?c.snapshotVerified:c.filePending}</wt-lozenge>`}
   </div>`;
  return html`<div class="backup-file" tabindex="-1" data-point=${p.id}>
   ${b.selecting?tickRow(app,p,capture,why,words):html`<div class="file-line">${words}${action('download',c.saveFile)}</div>`}
   ${held?html`<p id=${p.deleting?nothing:why}>${c.snapshotRecoveryHold}</p>`:nothing}
   ${!proof&&!b.selecting&&b.canDownload('download-database',p.id)&&!exit?.expired?html`<div class="snapshot-actions">${action('download-database',c.snapshotDownloadDatabase)}${action('download-manifest',c.snapshotDownloadManifest)}</div>`:nothing}
   ${failure?html`<wt-form-actions class="in-place" .error=${failure==='pairEnrollment'?enrollmentError(app):c[failure]}></wt-form-actions>`:nothing}
   ${selected&&b.exportManifest?html`<p role="status">${c.snapshotMasterKey} <span class="backup-key-name">${masterKeyName(b.exportManifest)}</span></p>`:nothing}
   ${proof?html`<p role="status">${c.downloadPaused}</p><wt-form-actions class="in-place">
    <wt-button slot="cancel" @click=${cancel}>${c.cancelDownload}</wt-button>
    <wt-button variant="primary" @click=${(event:Event)=>start(event,'continue')}>${c.continue}</wt-button></wt-form-actions>`:nothing}
   ${selected&&b.downloading&&!proof&&!b.exporting?html`<p role="status">${c.wait}</p>`:nothing}
  </div>`;
 };
 return html`<section class=${b.selecting?'backup-list selecting':'backup-list'} aria-label=${c.snapshotHistory}><div class="list-head"><h2 tabindex="-1" aria-description=${warning??nothing}>${warning?dot:nothing}${c.snapshotHistory}</h2>${selectButton(app)}</div>
  ${exit?html`<dl><dt>${c.snapshotServiceEnded}</dt><dd><time datetime=${exit.effectiveEndAt}>${formatDateTime(exit.effectiveEndAt,app.locale,'UTC')} UTC</time></dd>
   <dt>${c.snapshotDownloadDeadline}</dt><dd><time datetime=${exit.deadlineAt}>${formatDateTime(exit.deadlineAt,app.locale,'UTC')} UTC</time></dd></dl>
   ${exit.expired?html`<p><strong>${c.snapshotDownloadsEnded}</strong></p>`:html`<wt-banner tone="warning" .message=${c.snapshotFiscalWarning}></wt-banner>`}`:nothing}
  ${!page&&!b.pending?html`${refusal}
    <wt-button .disabled=${disabled} @click=${()=>void b.load()}>${c.retry}</wt-button>`:nothing}${permissionActions(app,b.error)}
  ${b.pending&&!page?html`<p role="status">${c.wait}</p>`:nothing}
  ${selectionBar(app)}
  ${latest?ordinary.slice(0,shown).map(row):page?html`<p>${c.noFile}</p>`:nothing}
  ${ordinary.length>shown?html`<div class="more-files"><wt-button @click=${()=>{
   const added=ordinary[shown]!.id;
   b.showAll=true;app.draw();
   const line=app.root.querySelector<HTMLElement>(`[data-point="${added}"]`);
   if(line){line.tabIndex=-1;line.focus();}
  }}>${c.showMore}</wt-button></div>`:nothing}
  ${practice.length?html`<wt-disclosure class="preparation" .open=${b.selecting?live(true):practice.some(p=>p.id===b.selected)?true:noChange}
   @wt-toggle=${()=>app.draw()} @keydown=${escapeStops(app)}><span slot="heading">${c.practiceFiles}<span class="deadline">${c.snapshotKeptUntil} ${formatDateTime(practice[0]!.practiceUntil!,app.locale)}</span></span>${practice.map(row)}
  </wt-disclosure>`:nothing}
 </section>`;
}
