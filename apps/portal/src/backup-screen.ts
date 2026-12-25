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
 const wait=b.waiting?html`<p role="status">${c.snapshotRetry}</p>`:nothing;
 const cancel=()=>{b.cancelDownload();app.draw();};
 const row=(p:BackupPointView)=>{
  const selected=p.id===b.selected,proof=selected&&b.downloadProof;
  const type=p.practiceUntil?c.snapshotPractice:p.retention==='daily'?c.dailyFile:c.monthlyFile;
  const capture=captures[points.indexOf(p)]!;
  const failure=selected&&b.downloadError;
  const action=(kind:BackupDownload,label:string)=>{
   if(exit?.expired||!b.canDownload(kind,p.id))return nothing;
   const loading=selected&&b.exporting&&!proof&&kind==='download';
   return html`<wt-button data-download=${kind} icon=${kind==='download'?'download':nothing}
    aria-label=${label+' '+type+' '+capture} .loading=${loading}
    .disabled=${!loading&&(disabled||(kind==='download-manifest'&&(!selected||!b.exportManifest)))}
    @click=${()=>{b.select(p.id);void app.downloadBackup(kind);}}>${label}</wt-button>`;
  };
  return html`<div class="backup-file" data-point=${p.id}>
   <div class="file-line"><div>${p===latest||p.retention==='monthly'?html`<strong>${type}</strong>`:nothing}
    <time datetime=${p.capturedAt}>${formatRecentMinute(p.capturedAt,app.locale)}${capture.slice(formatDateTime(p.capturedAt,app.locale).length)}</time>
    ${p.practiceUntil&&p.verification!=='failed'?nothing:html`<wt-lozenge tone=${p.verification==='failed'?'danger':p.verification==='verified'?'success':'neutral'}>${p.verification==='failed'?c.fileFailed:p.verification==='verified'?c.snapshotVerified:c.filePending}</wt-lozenge>`}
   </div>${action('download',c.saveFile)}</div>
   ${!p.practiceUntil&&p.protection?html`<p>${p.protection==='recovery'?c.snapshotRecoveryHold:c.snapshotFallback}</p>`:nothing}
   ${b.canDownload('download-database',p.id)&&!exit?.expired?html`<div class="snapshot-actions">${action('download-database',c.snapshotDownloadDatabase)}${action('download-manifest',c.snapshotDownloadManifest)}</div>`:nothing}
   ${failure?wait:nothing}
   ${failure&&failure!=='snapshotDownloadProof'?html`<wt-form-actions class="in-place" .error=${c[failure]}></wt-form-actions>`:nothing}
   ${selected&&b.exportManifest?html`<p role="status">${c.snapshotMasterKey} <span class="backup-key-name">${masterKeyName(b.exportManifest)}</span></p>`:nothing}
   ${proof?html`${p.practiceUntil||i.overview?.preparation?nothing:html`<p>${c.cutoff.replace('{time}',capture)}</p>`}
    ${b.error==='pairEnrollment'?html`<wt-form-actions class="in-place"><a href="/account" @click=${(event:MouseEvent)=>app.openAccountSecurity(event)}>${c.accountSecurity}</a> <wt-button slot="cancel" @click=${cancel}>${c.billingBackupCancel}</wt-button></wt-form-actions>`:accountActionProofScreen(app,3,cancel)}`:nothing}
   ${selected&&b.downloading&&!proof&&!b.exporting?html`<p role="status">${c.wait}</p>`:nothing}
  </div>`;
 };
 return html`<section class="backup-list" aria-label=${c.snapshotHistory}><h2>${c.snapshotHistory}</h2>
  ${exit?html`<dl><dt>${c.snapshotServiceEnded}</dt><dd><time datetime=${exit.effectiveEndAt}>${formatDateTime(exit.effectiveEndAt,app.locale,'UTC')}</time></dd>
   <dt>${c.snapshotDownloadDeadline}</dt><dd><time datetime=${exit.deadlineAt}>${formatDateTime(exit.deadlineAt,app.locale,'UTC')}</time></dd></dl>
   <wt-banner tone="warning" .message=${exit.expired?c.snapshotDownloadsEnded:c.snapshotFiscalWarning}></wt-banner>`:nothing}
  ${page&&!i.revokedAt&&!exit?.expired?html`<div class="file-line"><strong>${c.continuousCopy}</strong>
    ${stream?recent(stream.recoverableAt):continuous==='unconfigured'?c.copyUnset:continuous==='provisioning'?c.copyStarting:c.copyUnknown}</div>`:nothing}
  ${!page&&!b.pending?html`${b.error?html`<p role="alert">${c[b.error]}</p>`:nothing}
    <wt-button .disabled=${disabled} @click=${()=>void b.load()}>${c.latestSnapshots}</wt-button>`:nothing}${permissionActions(app,b.error)}
  ${b.pending&&!page?html`<p role="status">${c.wait}</p>`:nothing}
  ${!page?wait:nothing}
  ${latest?row(latest):page?html`<p>${c.noFile}</p>`:nothing}
  ${latest&&latest.verification!=='verified'?html`<p>${c.verifiedSnapshot} · ${i.overview?.verifiedSnapshotAt?recent(i.overview.verifiedSnapshotAt):c.noVerifiedSnapshot}</p>`:nothing}
  ${older.length||page?.nextCursor?html`<wt-disclosure heading=${c.olderSnapshots} .open=${older.some(p=>p.id===b.selected)?true:noChange}>
    ${older.map(row)}
    ${b.pending?html`<p role="status">${c.wait}</p>`:nothing}
    ${b.error&&!b.downloadError?html`<div role="alert">${c[b.error]}${wait}</div>`:nothing}
    ${page?.nextCursor?html`<wt-button aria-label=${c.loadOlder} .disabled=${disabled||b.downloadProof} @click=${async(e:Event)=>{
     const group=(e.currentTarget as HTMLElement).closest('wt-disclosure');
     await b.load(true);
     group?.querySelector('[role=alert]')?.scrollIntoView({block:'center',behavior:'instant'});
    }}>${c.olderSnapshots}</wt-button>`:nothing}
  </wt-disclosure>`:nothing}
  ${practice.length?html`<wt-disclosure heading=${c.practiceFiles} .open=${practice.some(p=>p.id===b.selected)?true:noChange}
   summary=${c.snapshotKeptUntil+' '+formatDateTime(practice[0]!.practiceUntil!,app.locale)}>
   <p>${c.snapshotKeptUntil} ${formatDateTime(practice[0]!.practiceUntil!,app.locale)}</p>${practice.map(row)}
  </wt-disclosure>`:nothing}
 </section>`;
}
