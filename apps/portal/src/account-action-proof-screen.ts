import {html,nothing} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {PortalApp} from './app.ts';
export function accountActionProofScreen(app:PortalApp,headingLevel:2|3=3,cancel?:()=>void,retryProof?:()=>void){
 const p=app.actionProof,c=app.copy,disabled=p.pending||!!p.waiting||app.passkeys.pending;
 const verify=(method:'email'|'app'|'recovery',label:string,id?:string)=>html`<wt-button id=${id??nothing} .disabled=${disabled||!p.code} @click=${()=>{void app.proveWithCode(method);}}>${label}</wt-button>`;
 const passkeyOnly=cancel&&p.status?.methods.length===1&&p.status.methods[0]==='passkey'&&!p.status.freshUntil;
 const passkey=html`<wt-button variant=${passkeyOnly?'primary':'secondary'} .disabled=${disabled} @click=${()=>{void app.proveWithPasskey();}}>${c.actionProofPasskey}</wt-button>`;
 const retry=html`<wt-button .disabled=${disabled} @click=${retryProof??(()=>{void p.load();})}>${c.retry}</wt-button>`;
 const stop=cancel?html`<wt-button slot="cancel" @click=${cancel}>${c.billingBackupCancel}</wt-button>`:nothing;
 const takesCode=!!p.challengeToken||!!p.status?.methods.some(m=>m==='app'||m==='recovery');
 const refusedCode=takesCode&&p.refused&&p.error==='actionProofUnavailable';
 return html`<section class="action-proof" aria-labelledby="action-proof-heading">${headingLevel===2?html`<h2 id="action-proof-heading" tabindex="-1">${c.actionProofTitle}</h2>`:html`<h3 id="action-proof-heading" tabindex="-1">${c.actionProofTitle}</h3>`}
  ${passkeyOnly?nothing:html`<p>${p.status?.freshUntil ? c.actionProofReady : app.verifyingToAddPasskey ? c.actionProofAddPasskey : c.actionProofHelp}</p>`}${p.error?html`<p role="alert">${c[refusedCode?'connectCodeWrong':p.error]}</p>`:p.notice?html`<p role="status">${c[p.notice]}</p>`:nothing}
  ${p.status?.freshUntil?nothing:html`
   ${passkeyOnly?html`<wt-form-actions class="in-place">${stop}${passkey}</wt-form-actions>`:p.status?.methods.includes('passkey')?passkey:nothing}
   ${p.status?.methods.includes('email')&&(!p.challengeToken||p.refused)?html`<wt-button .disabled=${disabled} @click=${()=>{void p.email(app.locale);}}>${c.actionProofEmail}</wt-button>`:nothing}
   ${takesCode?html`<wt-input name="actionProofCode" .label=${c.factorProof} .value=${p.code} .error=${p.error==='factorCodeInvalid'?c.factorCodeInvalid:refusedCode?c.connectCodeWrong:''} .autocomplete=${'one-time-code'} .disabled=${disabled}
    @wt-change=${(e:CustomEvent<{value:string}>)=>{p.code=e.detail.value;if(p.error==='factorCodeInvalid'||refusedCode)p.error=undefined;app.draw();}} @keydown=${(e:KeyboardEvent)=>submitOnEnter(e,app.root.querySelector('#action-proof-verify'))}></wt-input>
    <wt-form-actions class=${cancel?"in-place":nothing}>${stop}${p.challengeToken?verify('email',c.factorVerify,'action-proof-verify'):html`${p.status?.methods.includes('app')?verify('app',c.factorTotp,'action-proof-verify'):nothing}${verify('recovery',c.factorRecovery,p.status?.methods.includes('app')?undefined:'action-proof-verify')}`}</wt-form-actions>`:nothing}
   ${!p.status?cancel?html`<wt-form-actions class="in-place">${stop}${retry}</wt-form-actions>`:retry:nothing}`}
 ${cancel&&p.status?.freshUntil?html`<wt-form-actions class="in-place">${stop}</wt-form-actions>`:nothing}</section>`;
}
