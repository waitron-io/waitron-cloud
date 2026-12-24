import '@waitron-io/ui-core/components/wt-banner';
import {permissionActions} from './permission-actions.ts';
import {accountActionProofScreen} from './account-action-proof-screen.ts';
import {formatCaptureTimes,formatDateTime} from './dates.ts';
import {html,nothing} from 'lit';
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

export function backupScreen(app:PortalApp,venueId:string){
 const c=app.copy,b=app.backups;
 if(b.venueId!==venueId)return html`<wt-button .disabled=${app.installations.pending} @click=${()=>{void b.open(venueId);}}>${c.viewSnapshots}</wt-button>`;
 const selected=b.page?.points.find(p=>p.id===b.selected),disabled=app.installations.pending||b.pending||b.downloading||!!b.waiting;
 const states={pending:c.snapshotPending,verified:c.snapshotVerified,failed:c.snapshotFailed};
 const preparationOnly=selected?!!selected.practiceUntil:!!b.page?.points.length&&b.page.points.every(p=>p.practiceUntil);
 const result=(p:BackupPointView)=>p.practiceUntil
  ?p.verification==='failed'?`${c.snapshotFailed} · ${c.snapshotPractice}`:c.snapshotPractice
  :states[p.verification];
 const date=(s:string)=>formatDateTime(s,app.locale);
 const captures=formatCaptureTimes(b.page?.points.map(p=>p.capturedAt)??[],app.locale);
 const exit=b.page?.exitRecovery;
 const exported=b.exportManifest,actions=b.canDownload('download')||b.canDownload('download-database');
 const refusal=actions&&b.downloadError;
 const loading=b.exporting&&!b.downloadProof;
 return html`<section aria-label=${c.snapshotHistory}><h2>${c.snapshotHistory}</h2>
  ${preparationOnly?nothing:html`<p>${c.snapshotPurpose}</p><p>${c.recoveryUnavailable}</p>`}
  ${exit?html`<dl><dt>${c.snapshotServiceEnded}</dt><dd><time datetime=${exit.effectiveEndAt}>${formatDateTime(exit.effectiveEndAt,app.locale,'UTC')}</time></dd>
   <dt>${c.snapshotDownloadDeadline}</dt><dd><time datetime=${exit.deadlineAt}>${formatDateTime(exit.deadlineAt,app.locale,'UTC')}</time></dd></dl>
   ${exit.expired?html`<wt-banner tone="warning" .message=${c.snapshotDownloadsEnded}></wt-banner>`:html`<wt-banner tone="warning" .message=${c.snapshotFiscalWarning}></wt-banner>`}`:nothing}
  ${b.error&&!refusal?html`<p role="alert">${c[b.error]}</p>`:nothing}${permissionActions(app,b.error)}
  ${b.pending||b.downloading?html`<p role="status">${c.wait}</p>`:nothing}
  ${b.waiting?html`<p role="status">${c.snapshotRetry}</p>`:nothing}
  ${b.page&&!b.page.points.length?html`<p>${c.noBackups}</p>`:nothing}
  ${b.page?.points.length?html`<div class="business-choice"><label for="snapshot-choice">${c.chooseSnapshot}</label><select id="snapshot-choice" ?disabled=${disabled} @change=${(e:Event)=>b.select((e.target as HTMLSelectElement).value)}>${!selected?html`<option value="" disabled selected></option>`:nothing}${b.page.points.map((p,index)=>html`<option value=${p.id} .selected=${p.id===b.selected}>${captures[index]} · ${result(p)} · ${p.id.slice(0,8)}</option>`)}</select></div>`:nothing}
  ${selected?html`<dl><dt>${c.snapshotCaptured}</dt><dd><time datetime=${selected.capturedAt}>${captures[b.page!.points.indexOf(selected)]}</time></dd>
    ${selected.practiceUntil?html`<dt>${c.snapshotKeptUntil}</dt><dd><time datetime=${selected.practiceUntil}>${date(selected.practiceUntil)}</time></dd>`
    :html`<dt>${c.snapshotCheck}</dt><dd>${states[selected.verification]}</dd>
    <dt>${c.snapshotRetention}</dt><dd>${selected.retention==='daily'?c.snapshotDaily:c.snapshotMonthly}</dd><dt>${c.snapshotExpiry}</dt><dd><time datetime=${selected.expiresAt}>${date(selected.expiresAt)}</time></dd>`}
    <dt>${c.backupIdentifier}</dt><dd>${selected.id}</dd></dl>
    ${selected.practiceUntil&&selected.verification!=='failed'?nothing:html`<p>${selected.verification==='verified'?c.snapshotDataChecked:selected.verification==='failed'?c.snapshotIntegrityFailed:c.snapshotCheckUnavailable}</p>`}
    ${!selected.practiceUntil&&selected.protection?html`<p>${selected.protection==='recovery'?c.snapshotRecoveryHold:c.snapshotFallback}</p>`:nothing}`:nothing}
  ${preparationOnly?nothing:html`<p class="help">${c.snapshotRetentionHelp}</p>`}
  ${actions?html`<p>${c.snapshotLaterChanges}</p><wt-form-actions class="in-place" .error=${refusal&&refusal!=='snapshotDownloadProof'?c[refusal]:''}>
   ${b.canDownload('download-database')?html`<wt-button data-download="download-database" .disabled=${disabled||app.actionProof.pending} @click=${()=>{void app.downloadBackup('download-database');}}>${c.snapshotDownloadDatabase}</wt-button>`:nothing}
   ${b.canDownload('download')?html`<wt-button data-download="download" .loading=${loading} .disabled=${!loading&&(disabled||app.actionProof.pending)} @click=${()=>{void app.downloadBackup('download');}}>${c.snapshotDownload}</wt-button>`:nothing}
   ${b.canDownload('download-manifest')?html`<wt-button data-download="download-manifest" .disabled=${!exported||disabled||app.actionProof.pending} @click=${()=>{void app.downloadBackup('download-manifest');}}>${c.snapshotDownloadManifest}</wt-button>`:nothing}</wt-form-actions>
   ${exported?html`<p role="status">${c.snapshotMasterKey} <span class="backup-key-name">${masterKeyName(exported)}</span></p>`:nothing}
   ${b.downloadProof?(b.error==='pairEnrollment'?html`<a href="/account" @click=${(event:MouseEvent)=>app.openAccountSecurity(event)}>${c.accountSecurity}</a>`:accountActionProofScreen(app)):nothing}`:nothing}
  <div class="snapshot-actions"><wt-button .disabled=${disabled} @click=${()=>{void b.load();}}>${c.latestSnapshots}</wt-button>
   ${b.page?.nextCursor?html`<wt-button .disabled=${disabled} @click=${()=>{void b.load(true);}}>${c.olderSnapshots}</wt-button>`:nothing}
   <wt-button @click=${()=>{b.close();app.draw();}}>${c.closeSnapshots}</wt-button></div>
 </section>`;
}
