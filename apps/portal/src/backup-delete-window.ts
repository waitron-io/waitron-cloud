import '@waitron-io/ui-core/components/wt-delete-dialog';
import {html,nothing} from 'lit';
import {closeAction,openAction,submitAction} from './action-window.ts';
import {deletionOutcome} from './backup-delete.ts';
import {formatCaptureTimes,formatDateTime,formatSentenceMinute} from './dates.ts';
import type {PortalApp} from './app.ts';
import type {BackupPointView} from './backup-types.ts';

const impact={target:{id:'backups',name:''},refusals:[],ends:[],removes:[]};

export function openDeleteWindow(app:PortalApp){
 const b=app.backups;
 b.openDeletion();
 const asked=b.deletion;
 if(!asked)return;
 void openAction(app,{
  name:'delete-backups',ask:true,proof:'enrolled',
  heading:()=>app.copy.verifyDeleteBackups,confirm:()=>app.copy.deleteFiles,
  question:{render:()=>deleteWindow(app),restoreFocus:()=>b.selecting,focusRetry:async()=>{
   const dialog=app.root.querySelector('wt-delete-dialog');
   await dialog?.updateComplete;
   dialog?.shadowRoot?.querySelector<HTMLElement>('[data-test=delete-confirm]:not([disabled])')?.focus();
  }},
  valid:()=>b.deletion===asked,ready:()=>!asked.blocked,
  closed:()=>{if(b.deletion===asked)b.closeDeletion();},
  after:()=>app.root.querySelector('.backup-list h2'),
  run:async()=>{
   const outcome=await b.orderDeletion(asked);
   if(outcome==='deleted'){void app.installations.load();return 'done';}
   if(outcome==='proof'&&!asked.blocked)return 'proof';
   if(asked.error==='pairSession')void app.session.check({fresh:true});
   return {error:asked.error??'requestFailed'};
  }
 });
}

function deleteWindow(app:PortalApp){
 const c=app.copy,b=app.backups,p=app.actionProof,asked=b.deletion;
 if(!asked)return nothing;
 const {count,only,newest}=deletionOutcome(asked);
 const captures=formatCaptureTimes(asked.points.map(point=>point.capturedAt),app.locale);
 const time=(point:BackupPointView)=>formatSentenceMinute(point.capturedAt,app.locale)
  +captures[asked.points.findIndex(p=>p.id===point.id)]!.slice(formatDateTime(point.capturedAt,app.locale).length);
 const error=asked.blocked?asked.error:app.action?.error??asked.error;
 const unenrolled=error==='pairEnrollment'||!!p.status?.methods.every(m=>m==='email');
 const off=unenrolled||!!asked.blocked,held=asked.held??[];
 const inUse=held.length===1?c.heldOne.replace('{time}',time(held[0]!)):held.length?c.heldMany.replace('{count}',String(held.length)):c.heldSome;
 const paragraphs=newest&&!off?[newest.left?c.newestLeft.replace('{time}',time(newest.left)):c.noneLeft]:[];
 return html`<wt-delete-dialog open .impact=${impact} .submitting=${!!app.action?.sending&&!app.action.checking} .confirmDisabled=${off||!!app.action?.checking}
   .copy=${{heading:only?c.deleteAskOne.replace('{time}',time(only)):c.deleteAsk.replace('{count}',String(count)),
    cancel:c.billingBackupCancel,confirm:c.deleteFiles,retry:c.retry,loading:c.wait,refusals:'',ends:'',refusal:()=>'',
    summary:()=>({sentence:'',paragraphs,ends:[],irreversible:off?'':c.deleteForGood})}}
   .actionError=${unenrolled?html`${c.pairEnrollment} <a href="/account/settings" @click=${(event:MouseEvent)=>app.openAccountSecurity(event)}>${c.accountSecurity}</a>`:error?error==='snapshotRecoveryHold'?inUse:c[error]:''}
   @wt-close=${()=>closeAction(app)} @wt-delete-confirm=${()=>void submitAction(app)}></wt-delete-dialog>`;
}
