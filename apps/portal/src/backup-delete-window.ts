import '@waitron-io/ui-core/components/wt-delete-dialog';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {html,nothing} from 'lit';
import {deletionOutcome,type BackupDeletion} from './backup-delete.ts';
import {formatCaptureTimes,formatDateTime,formatSentenceMinute} from './dates.ts';
import {focusControl} from './page-parts.ts';
import type {PortalApp} from './app.ts';
import type {BackupPointView} from './backup-types.ts';

const impact={target:{id:'backups',name:''},refusals:[],ends:[],removes:[]};
const codeField='wt-delete-dialog wt-input[name=actionProofCode]';
const confirmButton=(app:PortalApp)=>app.root.querySelector('wt-delete-dialog')?.shadowRoot?.querySelector<HTMLElement>('[data-test=delete-confirm]')??null;
/** An app or recovery code: at once for an account without a passkey, otherwise once the passkey has failed. */
function takesCode({actionProof:{status}}:PortalApp,asked:BackupDeletion){
 return !!status&&!status.freshUntil&&status.methods.some(m=>m==='app'||m==='recovery')&&(!!asked.passkeyFailed||!status.methods.includes('passkey'));
}

export function openDeleteWindow(app:PortalApp){
 app.backups.openDeletion();
 if(!app.backups.deletion)return;
 app.actionProof.fence();
 void app.actionProof.load();
}

async function prove(app:PortalApp,asked:BackupDeletion){
 const p=app.actionProof;
 if(p.waiting)asked.error='limited';
 else if(!p.status)asked.error=p.error==='pairSession'?p.error:'requestFailed';
 else if(takesCode(app,asked)&&p.code.trim()){
  if(await p.verify(/^\d{6}$/.test(p.code.replace(/\s/g,''))?'app':'recovery'))return true;
  if(p.refused||p.error==='factorCodeInvalid')asked.codeError='connectCodeWrong';
  else asked.error=p.error==='limited'||p.error==='pairSession'?p.error:'requestFailed';
 }else if(p.status.methods.includes('passkey')){
  if(await app.proveWithPasskey())return true;
  asked.passkeyFailed=true;asked.error=p.error;asked.notice=p.notice;
 }else asked.codeError='factorCodeRequired';
 return false;
}

export async function deleteBackups(app:PortalApp){
 const b=app.backups,p=app.actionProof,asked=b.deletion,current=app.sameView();
 if(!asked||asked.sending)return;
 app.readFields();
 asked.sending=true;asked.error=asked.notice=asked.codeError=undefined;app.draw();
 if(p.pending||!p.status)await p.ensure();
 let refused=false;
 while(b.deletion===asked&&(p.status?.freshUntil||await prove(app,asked))){
  const outcome=await b.orderDeletion(asked);
  if(outcome==='deleted'){
   void app.installations.load();
   // Selecting can end by itself meanwhile, and has then closed this window and moved the keyboard.
   if(!current()||!asked.sending)return;
   p.fence();app.draw();
   app.root.querySelector<HTMLElement>('.backup-list h2')?.focus();
   return;
  }
  if(asked.error==='pairSession')void app.session.check({fresh:true});
  if(outcome!=='proof'||b.deletion!==asked||asked.blocked)break;
  // The ten minutes ran out since the window read the check. A second refusal is no longer that.
  if(refused){asked.error='actionProofUnavailable';break;}
  refused=true;
  await p.load();
  if(p.status&&!p.status.freshUntil&&!p.status.methods.includes('passkey'))break;
 }
 if(b.deletion!==asked)return;
 asked.sending=false;app.draw();
 if(asked.blocked)return;
 await app.root.querySelector('wt-delete-dialog')?.updateComplete;
 if(takesCode(app,asked))await focusControl(app.root,codeField);
 else confirmButton(app)?.focus();
 // Not before: the shared window moves the keyboard to Cancel when Delete is off as sending ends.
 if(asked.codeError==='factorCodeRequired'){asked.codeMissing=true;app.draw();}
}

export function deleteWindow(app:PortalApp){
 const c=app.copy,b=app.backups,p=app.actionProof,asked=b.deletion;
 if(!asked)return nothing;
 const {count,only,newest}=deletionOutcome(asked);
 const captures=formatCaptureTimes(asked.points.map(point=>point.capturedAt),app.locale);
 const time=(point:BackupPointView)=>formatSentenceMinute(point.capturedAt,app.locale)
  +captures[asked.points.findIndex(p=>p.id===point.id)]!.slice(formatDateTime(point.capturedAt,app.locale).length);
 const unenrolled=asked.error==='pairEnrollment'||!!p.status?.methods.every(m=>m==='email');
 const off=unenrolled||!!asked.blocked,held=asked.held??[];
 const inUse=held.length===1?c.heldOne.replace('{time}',time(held[0]!)):held.length?c.heldMany.replace('{count}',String(held.length)):c.heldSome;
 const paragraphs=newest&&!off?[newest.left?c.newestLeft.replace('{time}',time(newest.left)):c.noneLeft]:[];
 return html`<wt-delete-dialog open .impact=${impact} .submitting=${!!asked.sending} .confirmDisabled=${off||!!asked.codeMissing}
   .copy=${{heading:only?c.deleteAskOne.replace('{time}',time(only)):c.deleteAsk.replace('{count}',String(count)),
    cancel:c.billingBackupCancel,confirm:c.deleteFiles,retry:c.retry,loading:c.wait,refusals:'',ends:'',refusal:()=>'',
    summary:()=>({sentence:'',paragraphs,ends:[],irreversible:off?'':c.deleteForGood})}}
   .actionError=${unenrolled?html`${c.pairEnrollment} <a href="/account" @click=${(event:MouseEvent)=>app.openAccountSecurity(event)}>${c.accountSecurity}</a>`:asked.error?asked.error==='snapshotRecoveryHold'?inUse:c[asked.error]:''}
   @wt-close=${()=>{p.fence();b.closeDeletion();}} @wt-delete-confirm=${()=>void deleteBackups(app)}>
   ${asked.notice?html`<p role="status">${c[asked.notice]}</p>`:nothing}
   ${takesCode(app,asked)?html`<wt-input name="actionProofCode" required wrap-label .label=${c.deleteCode} .value=${p.code} .error=${asked.codeError?c[asked.codeError]:''}
    .autocomplete=${'one-time-code'} .disabled=${!!asked.sending}
    @wt-change=${(event:CustomEvent<{value:string}>)=>{p.code=event.detail.value;asked.codeError=undefined;asked.codeMissing=false;app.draw();}}
    @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,confirmButton(app))}></wt-input>`:nothing}
  </wt-delete-dialog>`;
}
