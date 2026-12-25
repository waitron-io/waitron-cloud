import {backupAlerts} from './alert-screen.ts';
import '@waitron-io/ui-core/components/wt-banner';
import {permissionActions} from './permission-actions.ts';
import {accountActionProofScreen} from './account-action-proof-screen.ts';
import {formatCaptureTimes,formatDateTime} from './dates.ts';
import {html,noChange,nothing} from 'lit';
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

export function backupScreen(app:PortalApp,i:AccountInstallation){
 const c=app.copy,b=app.backups,page=b.page,exit=page?.exitRecovery;
 const points=page?.points??[],ordinary=points.filter(p=>!p.practiceUntil),practice=points.filter(p=>p.practiceUntil);
 const [latest,...older]=ordinary;
 const captures=formatCaptureTimes(points.map(p=>p.capturedAt),app.locale);
 const disabled=app.installations.pending||b.pending||b.downloading||!!b.waiting||app.actionProof.pending;
 const continuous=i.services.find(s=>s.service==='continuous_backup')?.state;
 const stream=page?.continuousRecovery;
 const recent=(value:string)=>html`<time datetime=${value}>${formatRecentMinute(value,app.locale)}</time>`;
 const refusal=b.error==='permissionBusiness'?html`<p role="alert">${c.permissionBusiness}</p>`:b.error&&(!page||!b.downloadError)?html`<wt-form-actions class="in-place" .error=${c[b.error]}></wt-form-actions>`:nothing;
 const focusDownload=(id?:string)=>queueMicrotask(()=>app.root.querySelector<HTMLElement>(`[data-point="${id}"] [data-download="download"]`)?.focus());
 const cancel=()=>{b.cancelDownload();app.draw();focusDownload(b.selected);};
 const row=(p:BackupPointView)=>{
  const selected=p.id===b.selected,proof=selected&&b.downloadProof;
  const type=p.practiceUntil?c.snapshotPractice:p.retention==='daily'?c.dailyFile:c.monthlyFile;
  const capture=captures[points.indexOf(p)]!;
  const failure=selected&&b.downloadError;
  const action=(kind:BackupDownload,label:string)=>{
   if(proof||exit?.expired||!b.canDownload(kind,p.id))return nothing;
   const loading=selected&&b.exporting&&!proof&&kind==='download';
   return html`<wt-button data-download=${kind} icon=${kind==='download'?'download':nothing}
    aria-label=${label+' '+type+' '+capture} .loading=${loading}
    .disabled=${!loading&&(disabled||(kind==='download-manifest'&&(!selected||!b.exportManifest)))}
    @click=${()=>{b.select(p.id);void app.downloadBackup(kind);}}>${label}</wt-button>`;
  };
  return html`<div class="backup-file" data-point=${p.id}>
   <div class=${p===latest?"file-line newest":"file-line"}><div>${p===latest||p.retention==='monthly'?html`<span>${type}</span>`:nothing}
    <time datetime=${p.capturedAt}>${formatRecentMinute(p.capturedAt,app.locale)}${capture.slice(formatDateTime(p.capturedAt,app.locale).length)}</time>
    ${p.practiceUntil&&p.verification!=='failed'?nothing:html`<wt-lozenge tone=${p.verification==='failed'?'danger':p.verification==='verified'?'success':'neutral'}>${p.verification==='failed'?c.fileFailed:p.verification==='verified'?c.snapshotVerified:c.filePending}</wt-lozenge>`}
   </div>${action('download',c.saveFile)}</div>
   ${!p.practiceUntil&&p.protection==='recovery'?html`<p>${c.snapshotRecoveryHold}</p>`:nothing}
   ${b.canDownload('download-database',p.id)&&!exit?.expired?html`<div class="snapshot-actions">${action('download-database',c.snapshotDownloadDatabase)}${action('download-manifest',c.snapshotDownloadManifest)}</div>`:nothing}
   ${failure&&!proof?html`<wt-form-actions class="in-place" .error=${c[failure]}></wt-form-actions>`:nothing}
   ${selected&&b.exportManifest?html`<p role="status">${c.snapshotMasterKey} <span class="backup-key-name">${masterKeyName(b.exportManifest)}</span></p>`:nothing}
   ${proof?html`${p.practiceUntil||i.overview?.preparation?nothing:html`<p>${c.cutoff.replace('{time}',capture.replaceAll(' ','\u00a0'))}</p>`}
    ${b.error==='pairEnrollment'?html`<wt-form-actions class="in-place" .error=${c.pairEnrollment}><a href="/account" @click=${(event:MouseEvent)=>app.openAccountSecurity(event)}>${c.accountSecurity}</a> <wt-button slot="cancel" @click=${cancel}>${c.billingBackupCancel}</wt-button></wt-form-actions>`:accountActionProofScreen(app,3,cancel,b.pendingDownload)}`:nothing}
   ${selected&&b.downloading&&!proof&&!b.exporting?html`<p role="status">${c.wait}</p>`:nothing}
  </div>`;
 };
 return html`<section class="backup-list" aria-label=${c.snapshotHistory}><h2>${c.snapshotHistory}</h2>
  ${exit?html`<dl><dt>${c.snapshotServiceEnded}</dt><dd><time datetime=${exit.effectiveEndAt}>${formatDateTime(exit.effectiveEndAt,app.locale,'UTC')} UTC</time></dd>
   <dt>${c.snapshotDownloadDeadline}</dt><dd><time datetime=${exit.deadlineAt}>${formatDateTime(exit.deadlineAt,app.locale,'UTC')} UTC</time></dd></dl>
   ${exit.expired?html`<p><strong>${c.snapshotDownloadsEnded}</strong></p>`:html`<wt-banner tone="warning" .message=${c.snapshotFiscalWarning}></wt-banner>`}`:nothing}
  ${page&&!i.revokedAt&&!exit?.expired?html`<div class="file-line continuous"><span>${c.continuousCopy}</span><b>
    ${stream?recent(stream.recoverableAt):continuous==='unconfigured'?c.copyUnset:continuous==='provisioning'?c.copyStarting:c.copyUnknown}</b></div>`:nothing}
  ${!page&&!b.pending?html`${refusal}
    <wt-button .disabled=${disabled} @click=${()=>void b.load()}>${c.retry}</wt-button>`:nothing}${permissionActions(app,b.error)}
  ${b.pending&&!page?html`<p role="status">${c.wait}</p>`:nothing}
  ${backupAlerts(app,i,latest?.verification==='failed')}
  ${latest?row(latest):page?html`<p>${c.noFile}</p>`:nothing}
  ${latest&&latest.verification!=='verified'?html`<p>${i.overview?.verifiedSnapshotAt?html`${c.lastVerifiedFile} · ${recent(i.overview.verifiedSnapshotAt)}`:c.noVerifiedFile}</p>`:nothing}
  ${older.length||page?.nextCursor?html`<wt-disclosure heading=${c.olderSnapshots} .open=${older.some(p=>p.id===b.selected)?true:noChange}>
    ${older.map(row)}
    ${b.pending?html`<p role="status">${c.wait}</p>`:nothing}
    ${refusal}
    ${page?.nextCursor?html`<div class="more-files"><wt-button aria-label=${c.loadOlder} .disabled=${disabled||b.downloadProof} @click=${async(e:Event)=>{
     const group=(e.currentTarget as HTMLElement).closest('wt-disclosure');
     await b.load(true);
     if(b.page&&!b.page.nextCursor){
      const first=b.page.points[points.length];
      if(first?.practiceUntil)app.root.querySelector('wt-disclosure.preparation')?.setAttribute('open','');
      if(first)focusDownload(first.id);
     }
     group?.querySelector(':scope > wt-form-actions')?.scrollIntoView({block:'center',behavior:'instant'});
    }}>${c.olderSnapshots}</wt-button></div>`:nothing}
  </wt-disclosure>`:nothing}
  ${practice.length?html`<wt-disclosure class="preparation" .open=${practice.some(p=>p.id===b.selected)?true:noChange}
   ><span slot="heading">${c.practiceFiles}<span class="deadline">${c.snapshotKeptUntil} ${formatDateTime(practice[0]!.practiceUntil!,app.locale)}</span></span>${practice.map(row)}
  </wt-disclosure>`:nothing}
 </section>`;
}
