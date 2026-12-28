import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-dialog';
import '@waitron-io/ui-core/components/wt-form-actions';
import {html,nothing,type LitElement,type TemplateResult} from 'lit';
import {focusControl} from './page-parts.ts';
import type {PortalApp} from './app.ts';
import type {Copy} from './locale.ts';

/** What one identity check inside a window has come to. */
export interface ProofPrompt {
 sending?:boolean;passkeyFailed?:boolean;codeMissing?:boolean;
 error?:keyof Copy;notice?:keyof Copy;codeError?:keyof Copy;
}
/** 'closed': the action has already left the page. */
export type ActionResult='done'|'proof'|'closed'|{error:keyof Copy};
export interface ActionRequest {
 /** Stable, for tests. */
 name:string;
 /** Functions, so that a change of language redraws them. */
 heading:()=>string;
 body?:()=>unknown;
 /** The button names the action. */
 confirm:()=>string;
 /** A red button, and the keyboard starts on Cancel. */
 danger?:boolean;
 /** The recent identity check the server requires. 'enrolled': a passkey, app or recovery code; an emailed code is refused. */
 proof:false|'any'|'enrolled';
 /** false: no question of its own. With a recent check it runs at once, without a window. */
 ask:boolean;
 /** Must not ask for an identity check of its own: the window has already made it. */
 run:()=>Promise<ActionResult>;
 /** False once what the window names is no longer offered: it closes and sends nothing. */
 valid?:()=>boolean;
 /** The window was closed without success. Not called when the page or account changes while `run` is going: that may be its success. */
 closed?:()=>void;
 /** The control that was pressed, from `event.currentTarget`. Every caller passes it: Safari does not focus a clicked button. */
 opener?:HTMLElement|null;
 /** Where the keyboard goes after success. By default, back to the opener. */
 after?:()=>HTMLElement|null;
}
export interface OpenAction extends ProofPrompt {request:ActionRequest;opener:HTMLElement|null}

const cancelButton='.action-window wt-button[slot=cancel]',confirmButton='.action-window wt-button:not([slot])';

/** To `place`, or to the page's title when that has gone or cannot take the keyboard. */
async function returnKeyboard(app:PortalApp,place:HTMLElement|null){
 const current=app.sameView();
 await (place as LitElement|null)?.updateComplete;
 if(!current()||app.action)return;
 place?.focus();
 if(!place?.matches(':focus-within'))app.focusHeading();
}

export async function openAction(app:PortalApp,request:ActionRequest):Promise<void>{
 if(request.proof!==false)throw new Error('The action window cannot check who you are yet');
 if(app.action)return;
 const focused=document.activeElement;
 app.action={request,opener:request.opener??(focused instanceof HTMLElement&&focused!==document.body?focused:null)};
 app.draw();
 // The dialog moves the keyboard itself as it opens.
 await app.root.querySelector<LitElement>('.action-window')?.updateComplete;
 await focusControl(app.root,request.danger?cancelButton:confirmButton);
}

/** Forgets the window without drawing, for a page that is about to be drawn anyway. */
export function dropAction(app:PortalApp):void{
 const asked=app.action;
 app.action=undefined;
 if(!asked?.sending)asked?.request.closed?.();
}

export function closeAction(app:PortalApp):void{
 const asked=app.action;
 if(!asked)return;
 dropAction(app);
 app.draw();
 void returnKeyboard(app,asked.opener);
}

export async function submitAction(app:PortalApp):Promise<void>{
 const asked=app.action;
 if(!asked||asked.sending)return;
 const {request}=asked;
 if(request.valid?.()===false){closeAction(app);return;}
 asked.sending=true;asked.error=undefined;app.draw();
 let result:ActionResult;
 try{result=await request.run();}catch{result={error:'requestFailed'};}
 // Whatever changes the page or the account has taken this window away.
 if(app.action!==asked)return;
 if(result==='done'||result==='closed'){
  app.action=undefined;app.draw();
  await returnKeyboard(app,(result==='done'&&request.after?.())||asked.opener);
  return;
 }
 asked.sending=false;asked.error=result==='proof'?'requestFailed':result.error;app.draw();
 await focusControl(app.root,confirmButton);
}

export function actionWindow(app:PortalApp):TemplateResult|typeof nothing{
 const asked=app.action;
 if(!asked)return nothing;
 const {request}=asked,sending=!!asked.sending;
 // While sending, the action itself may have taken away what it names.
 if(!sending&&request.valid?.()===false){
  queueMicrotask(()=>{if(app.action===asked)closeAction(app);});
  return nothing;
 }
 return html`<wt-dialog class="action-window" open .heading=${request.heading()} .dismissible=${!sending} @wt-close=${()=>closeAction(app)}>
  ${request.body?.()}
  <wt-form-actions slot="footer" .error=${asked.error?app.copy[asked.error]:''}>
   <wt-button slot="cancel" .disabled=${sending} @click=${()=>closeAction(app)}>${app.copy.billingBackupCancel}</wt-button>
   <wt-button variant=${request.danger?'danger':'primary'} .disabled=${sending} .loading=${sending} @click=${()=>void submitAction(app)}>${request.confirm()}</wt-button>
  </wt-form-actions>
 </wt-dialog>`;
}
