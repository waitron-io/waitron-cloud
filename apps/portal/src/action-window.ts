import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-modal';
import '@waitron-io/ui-core/components/wt-form-actions';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {html,nothing,type LitElement,type TemplateResult} from 'lit';
import {secondsTo} from './connect-email-controller.ts';
import {naming} from './connect-screen.ts';
import {cooldown,focusControl} from './page-parts.ts';
import type {PortalApp} from './app.ts';
import type {Copy} from './locale.ts';

/** What one identity check inside a window has come to. */
export interface ProofPrompt {
 prompting?:boolean;sending?:boolean;useCode?:boolean;passkeyFailed?:boolean;codeMissing?:boolean;
 error?:keyof Copy;notice?:keyof Copy;codeError?:keyof Copy;
}
/** 'closed': the action has already left the page. */
export type ActionResult='done'|'proof'|'closed'|{error:keyof Copy};
interface ActionDetails {
 /** Stable, for tests. */
 name:string;
 /** Functions, so that a change of language redraws them. */
 heading:()=>string;
 body?:()=>unknown;
 /** The button names the action. */
 confirm:()=>string;
 cancel?:()=>string;
 back?:()=>void;
 dismissible?:()=>boolean;
 /** A red button. */
 danger?:boolean;
 /** The recent identity check the server requires. 'enrolled': a passkey, app or recovery code; an emailed code is refused. */
 proof:false|'any'|'enrolled';
 /** Must not ask for an identity check of its own: the window has already made it. */
 run:(checked:boolean)=>Promise<ActionResult>;
 /** False once what the window names is no longer offered: it closes and sends nothing. */
 valid?:()=>boolean;
 /** The window was closed without success. Not called when the page or account changes while the check or `run` is going, which may be its success, nor when `valid` turns false with no window open. */
 closed?:()=>void;
 /** The control that was pressed, from `event.currentTarget`. Every caller passes it: Safari does not focus a clicked button. */
 opener?:HTMLElement|null;
 refreshedOpener?:()=>HTMLElement|null;
 /** Where the keyboard goes after success. By default, back to the opener. */
 after?:()=>HTMLElement|null;
}
export type ActionRequest=ActionDetails&({
 /** The window asks a question, so the keyboard starts on Cancel: a second Enter must not answer it. */
 ask:true;
 question?:{render:()=>TemplateResult|typeof nothing;focusRetry:()=>Promise<void>;restoreFocus:()=>boolean};
 verifyHeading?:()=>string;
 /** While false the confirm button is off and nothing is sent. */
 ready?:()=>boolean;failed?:never}|{
 /** No question of its own. With a recent check it runs at once, without a window. */
 ask:false;ready?:never;
 /** The action failed with no window open. The page shows the error and moves the keyboard to it. */
 failed:(error:keyof Copy)=>void;
});
export interface OpenAction extends ProofPrompt {
 verifying?:boolean;
 acceptAt?:number;
 sendFailure?:'codeNotSent'|'newCodeNotSent';
 sent?:{email:string;again:boolean;resendAt:number};
 checking?:{code:string};
 checked?:boolean;
 request:ActionRequest;opener:HTMLElement|null;
 /** Under way with no window drawn. */
 hidden?:boolean;
 /** The server has asked for the identity check once already. */
 refused?:boolean;
}

const cancelButton='.action-window wt-button[slot=cancel]',confirmButton='.action-window [data-confirm]';
const emailButton='.action-window [data-email]',codeField='.action-window wt-input[name=actionProofCode]';

/** An emailed code once one was sent. Otherwise an app or recovery code: at once for an account without a passkey, or when the person switches from a passkey. */
export function takesCode({actionProof:{status,challengeToken}}:PortalApp,asked:ProofPrompt):boolean{
 return !!status&&!status.freshUntil&&(!!challengeToken||status.methods.some(m=>m==='app'||m==='recovery')&&((asked.useCode??asked.passkeyFailed)||!status.methods.includes('passkey')));
}

/** One try at the identity check. What it came to, if not proved, is left in `asked`. */
export async function proveInWindow(app:PortalApp,asked:ProofPrompt):Promise<boolean>{
 const p=app.actionProof;
 if(p.waiting)asked.error='limited';
 else if(!p.status)asked.error=p.error==='pairSession'?p.error:'requestFailed';
 else if(takesCode(app,asked)&&p.code.trim()){
  if(await p.verify(p.challengeToken?'email':/^\d{6}$/.test(p.code.replace(/\s/g,''))?'app':'recovery'))return true;
  if(p.refused||p.error==='factorCodeInvalid')asked.codeError='connectCodeWrong';
  else asked.error=p.error==='limited'||p.error==='pairSession'?p.error:'requestFailed';
 }else if(asked.useCode&&takesCode(app,asked))asked.codeError='factorCodeRequired';
 else if(p.status.methods.includes('passkey')){
  asked.prompting=true;
  const proved=await app.proveWithPasskey();
  asked.prompting=false;
  if(proved)return true;
  asked.passkeyFailed=true;
  if(asked.useCode!==undefined)asked.useCode=app.passkeys.supported===false;
  asked.error=p.error;asked.notice=p.notice;
 }else if(takesCode(app,asked))asked.codeError='factorCodeRequired';
 return false;
}

/** The server lists the emailed code only for an account with no passkey or app, so there a recent check is not enough either. */
function lacksMethod({actionProof:{status}}:PortalApp,{request,error}:OpenAction){
 return error==='pairEnrollment'||request.proof==='enrolled'&&!!status?.methods.every(m=>m==='email');
}
function emailOnly({actionProof:{status}}:PortalApp,{request}:OpenAction){
 return request.proof==='any'&&!!status&&!status.freshUntil&&status.methods.includes('email');
}
const unready=({request}:OpenAction)=>request.ready?.()===false;
function confirmOff(app:PortalApp,asked:OpenAction){
 return !!asked.codeMissing||unready(asked)||lacksMethod(app,asked)||asked.verifying&&(app.actionProof.pending||!!app.actionProof.waiting||emailOnly(app,asked)&&!app.actionProof.challengeToken);
}
/** The control that takes the next step. */
function nextControl(app:PortalApp,asked:OpenAction){
 if(lacksMethod(app,asked)||asked.verifying&&asked.error==='passkeyUnavailable')return cancelButton;
 if(asked.verifying&&takesCode(app,asked))return codeField;
 if(asked.verifying&&emailOnly(app,asked)&&!app.actionProof.challengeToken)return emailButton;
 return unready(asked)?cancelButton:confirmButton;
}

/** To `place`, or to the page's title when that has gone or cannot take the keyboard. */
async function returnKeyboard(app:PortalApp,place:HTMLElement|null){
 const current=app.sameView();
 await (place as LitElement|null)?.updateComplete;
 if(!current()||app.action)return;
 place?.focus();
 if(!place?.matches(':focus-within'))app.focusHeading();
}

export async function openAction(app:PortalApp,request:ActionRequest):Promise<void>{
 if(app.action)return;
 const focused=document.activeElement;
 const asked:OpenAction=app.action={request,hidden:!request.ask,opener:request.opener??(focused instanceof HTMLElement&&focused!==document.body?focused:null)};
 if(request.proof!==false){
  // A check made for this action must not also set off something else that was waiting for one.
  app.stopProvingFirstMethod();
  app.actionProof.fence();
 }
 await (request.ask?showWindow(app,asked):submitAction(app));
}

async function showWindow(app:PortalApp,asked:OpenAction){
 const {request}=asked,p=app.actionProof;
 asked.hidden=asked.sending=false;app.draw();
 const reading=request.proof!==false&&!p.status?p.load():undefined;
 if(request.ask&&request.question&&!asked.verifying)return;
 const place=()=>{const next=nextControl(app,asked);return request.ask&&!asked.verifying&&next===confirmButton?cancelButton:next;};
 // The dialog moves the keyboard itself as it opens.
 await app.root.querySelector<LitElement>('.action-window')?.updateComplete;
 const first=place();
 await focusControl(app.root,first);
 await reading;
 if(app.action!==asked||asked.sending)return;
 const next=place(),active=document.activeElement;
 if(next!==first&&(active===document.body||active===app.root.querySelector(first)))await focusControl(app.root,next);
}

/** Forgets the window without drawing, for a page that is about to be drawn anyway. */
export function dropAction(app:PortalApp):void{
 const asked=app.action;
 app.action=undefined;
 if(asked?.prompting)app.passkeys.fence();
 if(asked&&asked.request.proof!==false)app.actionProof.fence();
 if(!asked?.sending&&!asked?.hidden)asked?.request.closed?.();
}

/** Takes the window away, and lets a check that the page shows itself start again. */
function removeAction(app:PortalApp){
 const checked=app.action?.request.proof!==false;
 dropAction(app);
 app.draw();
 if(checked&&app.root.querySelector('.action-proof'))void app.actionProof.load();
}

export function closeAction(app:PortalApp):void{
 const asked=app.action;
 if(!asked)return;
 if(asked.checking)asked.sending=false;
 removeAction(app);
 if(asked.request.ask&&asked.request.question&&!asked.request.question.restoreFocus())return;
 void returnKeyboard(app,asked.request.refreshedOpener?.()??asked.opener);
}

// Keep the main button focusable while it replaces the control just pressed.
function guardPress(app:PortalApp,asked:OpenAction){
 const until=asked.acceptAt=performance.now()+800;
 setTimeout(()=>{if(app.action===asked&&asked.acceptAt===until)app.draw();},800);
}
const tooSoon=(asked:OpenAction)=>!!asked.verifying&&performance.now()<(asked.acceptAt??0);

async function emailCode(app:PortalApp){
 const asked=app.action,p=app.actionProof;
 if(!asked||asked.sending||!p.challengeToken&&tooSoon(asked)||p.pending||p.challengeToken&&asked.sent&&secondsTo(asked.sent.resendAt))return;
 asked.error=asked.notice=asked.codeError=undefined;asked.codeMissing=false;
 const again=!!p.challengeToken;
 asked.sent=undefined;asked.sendFailure=undefined;
 const result=await p.email(app.locale);
 if(app.action!==asked)return;
 if(result?.ok)guardPress(app,asked);
 if(result?.ok&&typeof result.value.email==='string'&&result.value.email)asked.sent={email:result.value.email,again,resendAt:performance.now()+60_000};
 // Cloud emails no code to an account that has a passkey or app, and this one may have gained one since the window opened.
 if(p.refused){await p.load();if(app.action!==asked)return;}
 if((p.error||!p.challengeToken)&&(!p.status||emailOnly(app,asked))){
  asked.error=p.waiting?'limited':p.error??'actionProofUnavailable';
  if(result&&!result.ok){
   if(result.code==='unexpected_response'||result.code==='network_error')asked.error='requestFailed';
   else if(!p.refused&&asked.error!=='pairSession')asked.sendFailure=again?'newCodeNotSent':'codeNotSent';
  }
 }
 app.draw();
 await focusControl(app.root,nextControl(app,asked));
}

export async function submitAction(app:PortalApp):Promise<void>{
 const asked=app.action,p=app.actionProof;
 if(!asked||asked.sending||tooSoon(asked)||confirmOff(app,asked))return;
 const {request}=asked,checks=request.proof!==false;
 if(request.valid?.()===false){closeAction(app);return;}
 if(checks&&!asked.hidden)app.readFields();
 asked.sending=true;asked.sendFailure=undefined;asked.error=asked.notice=asked.codeError=undefined;app.draw();
 if(checks&&(p.pending||!p.status)){
  asked.checking={code:p.code};app.draw();
  await p.ensure();
  asked.checking=undefined;if(app.action===asked)app.draw();
 }
 // Whatever changes the page or the account has taken this window away.
 while(app.action===asked&&!lacksMethod(app,asked)){
  if(checks&&!p.status?.freshUntil){
   const automatic=!asked.verifying&&!!p.status;
   if(automatic&&p.status){
    asked.verifying=true;guardPress(app,asked);
    if(!p.status.methods.includes('passkey'))break;
    asked.useCode=false;asked.hidden=false;
   }
   asked.checking={code:p.code};app.draw();
   if(automatic){
    // The initial list read holds the same busy flag as the device prompt.
    if(app.passkeys.listRead)await app.passkeys.listRead;
    if(app.action!==asked)return;
   }
   const proved=await proveInWindow(app,asked);
   if(app.action!==asked)return;
   if(!proved&&asked.error==='limited')p.code=asked.checking.code;
   asked.checking=undefined;
   if(!proved){
    if(!p.status){
     asked.verifying=false;asked.hidden=!request.ask;
     asked.error??='requestFailed';
     break;
    }
    if(automatic&&asked.error==='passkeyUnavailable'&&takesCode(app,asked))asked.error=undefined;
    if(automatic&&asked.notice==='passkeyCancelled')asked.notice=undefined;
    break;
   }
   asked.checked=true;app.draw();
  }
  if(request.valid?.()===false){asked.sending=false;closeAction(app);return;}
  if(unready(asked))break;
  if(!request.ask&&!asked.hidden){asked.hidden=true;app.draw();asked.opener?.focus();}
  let result:ActionResult;
  try{result=await request.run(!!asked.checked);}catch{result={error:'requestFailed'};}
  if(app.action!==asked)return;
  if(result==='done'||result==='closed'){
   removeAction(app);
   const after=result==='done'?request.after?.():null;
   // Without a window the keyboard may have moved on meanwhile.
   if(after||!asked.hidden||document.activeElement===document.body)await returnKeyboard(app,after||asked.opener);
   return;
  }
  asked.verifying=false;asked.checked=false;asked.sent=undefined;
  if(result!=='proof'||!checks){asked.refused=false;asked.error=result==='proof'?'requestFailed':result.error;break;}
  // The ten minutes ran out since the check was read. A second refusal is no longer that.
  asked.refused=!asked.refused;
  if(!asked.refused){asked.error='actionProofUnavailable';break;}
  asked.checking={code:p.code};app.draw();
  await p.load();
  asked.checking=undefined;if(app.action===asked)app.draw();
 }
 if(app.action!==asked)return;
 if(asked.hidden){
  if(lacksMethod(app,asked))asked.error='pairEnrollment';
  if(!asked.error)return showWindow(app,asked);
  removeAction(app);
  request.failed?.(asked.error);
  app.draw();
  return;
 }
 asked.sending=false;app.draw();
 if(request.ask&&request.question&&!asked.verifying)return request.question.focusRetry();
 await focusControl(app.root,nextControl(app,asked));
 // Not before: a button that goes off as sending ends would take the keyboard with it.
 if(app.action===asked&&asked.codeError==='factorCodeRequired'){asked.codeMissing=true;app.draw();}
}

export function actionWindow(app:PortalApp):TemplateResult|typeof nothing{
 const asked=app.action;
 if(!asked||asked.hidden)return nothing;
 const {request}=asked,sending=!!asked.sending,c=app.copy,p=app.actionProof;
 const wait=asked.sent?secondsTo(asked.sent.resendAt):0;
 const dismissible=(!sending||!!asked.checking)&&request.dismissible?.()!==false;
 const verifying=asked.verifying;
 const sendEmail=verifying&&emailOnly(app,asked)&&!p.challengeToken;
 const pageKey=verifying&&p.status?.methods.includes('passkey');
 const passkey=pageKey&&!asked.useCode&&!takesCode(app,asked);
 const codeLabel=p.challengeToken?c.emailCode
  :p.status?.methods.includes('app')?p.status.methods.includes('recovery')?c.authOrRecovery:c.factorTotp:c.factorRecovery;
 const choice=pageKey&&!asked.checked&&app.passkeys.supported!==false&&p.status?.methods.some(m=>m==='app'||m==='recovery');
 function switchMethod(){
  if(!asked||sending)return;
  guardPress(app,asked);asked.useCode=!!passkey;asked.codeMissing=false;p.code='';
  asked.error=asked.notice=asked.codeError=undefined;
  app.draw();void focusControl(app.root,nextControl(app,asked));
 }
 // While sending, the action itself may have taken away what it names.
 if(!sending&&request.valid?.()===false){
  queueMicrotask(()=>{if(app.action===asked)closeAction(app);});
  return nothing;
 }
 if(request.ask&&request.question&&!verifying)return request.question.render();
 // A button that goes off takes the keyboard with it.
 if(!sending&&unready(asked)&&app.root.querySelector(confirmButton)?.matches(':focus-within'))void focusControl(app.root,cancelButton);
 const back=!verifying&&request.back;
 const prefix=asked.sendFailure?c[asked.sendFailure]+' ':'';
 const error=lacksMethod(app,asked)?html`${c.pairEnrollment} <a href="/account/settings" @click=${(event:MouseEvent)=>app.openAccountSecurity(event)}>${c.accountSettings}</a>`:asked.error?prefix+c[asked.error]:'';
 return html`<wt-modal size="compact" class="action-window" open .heading=${verifying&&request.ask&&request.verifyHeading?request.verifyHeading():request.heading()} .dismissible=${dismissible} @wt-close=${()=>closeAction(app)}>
  ${verifying?nothing:request.body?.()}
  ${asked.notice?html`<p role="status">${c[asked.notice]}</p>`:nothing}
  ${asked.sent&&p.challengeToken?html`<p class="connect-email" role="status">${naming(asked.sent.again?c.actionCodeResent:c.connectCodeSent,asked.sent.email)}</p>`:nothing}
  ${verifying&&takesCode(app,asked)?html`<wt-input name="actionProofCode" required wrap-label .label=${codeLabel} .value=${asked.checking?.code??p.code}
   .invalid=${asked.codeError==='factorCodeRequired'} .error=${asked.codeError&&asked.codeError!=='factorCodeRequired'?c[asked.codeError]:''}
   .autocomplete=${'one-time-code'} .disabled=${sending}
   @wt-change=${(event:CustomEvent<{value:string}>)=>{p.code=event.detail.value;asked.codeError=undefined;asked.codeMissing=false;app.draw();}}
   @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector<HTMLElement>(confirmButton))}></wt-input>`:nothing}
  ${verifying?cooldown(c,p.waiting,false):nothing}
  ${verifying&&!sendEmail&&emailOnly(app,asked)?html`<div class="verify-other"><wt-button data-email variant=${p.challengeToken?'link':'primary'}
   .disabled=${sending||p.pending||!!p.waiting||!!wait} @click=${()=>void emailCode(app)}>
   ${wait?c.sendNewCodeIn.replace('{seconds}',String(wait)):p.challengeToken?c.sendNewCode:c.actionProofEmail}</wt-button></div>`:nothing}
  ${choice?html`<div class="verify-other"><wt-button variant="link" .disabled=${sending||!!p.waiting} @click=${switchMethod}>${passkey?c.useProofCode:c.actionProofPasskey}</wt-button></div>`:nothing}
  <wt-form-actions slot="footer" .error=${error}>
   <wt-button slot="cancel" .disabled=${!dismissible} @click=${back||(()=>closeAction(app))}>${back?c.connectAppBack:request.cancel?.()??c.billingBackupCancel}</wt-button>
   ${verifying&&asked.error==='passkeyUnavailable'?nothing:sendEmail?html`<wt-button data-email aria-disabled=${tooSoon(asked)?'true':nothing} variant="primary" .loading=${p.pending} .disabled=${sending||p.pending||!!p.waiting} @click=${()=>void emailCode(app)}>${c.actionProofEmail}</wt-button>`
    :html`<wt-button data-confirm aria-disabled=${tooSoon(asked)?'true':nothing} variant=${!verifying&&request.danger?'danger':'primary'} .disabled=${sending||confirmOff(app,asked)} .loading=${sending} @click=${()=>void submitAction(app)}>${passkey?c.actionProofPasskey:verifying?c.factorVerify:request.confirm()}</wt-button>`}
  </wt-form-actions>
 </wt-modal>`;
}
