import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {cooldown,factRow,retrySecurityRead} from './page-parts.ts';
import {html,nothing} from 'lit';
import {ref} from 'lit/directives/ref.js';
import QRCode from 'qrcode';
import type {PortalApp} from './app.ts';
import type {Copy} from './locale.ts';
function clearRequired(app:PortalApp,field:'password'|'proof'|'confirmation',value:string){const f=app.authenticator;
  const required=f.error===(field==='password'?'requiredPassword':'factorCodeRequired')&&(field==='password'?value:value.replace(/\s/g,''));
  const malformed=f.error==='connectCodeWrong'||f.error===(field==='proof'?'factorCodeInvalid':'factorConfirmationInvalid');
  if(f.requiredField===field&&(required||malformed)){
    f.error=undefined;f.requiredField=undefined;app.draw();
  }
}
const askedForRecovery=(app:PortalApp)=>!!app.authenticator.challenge&&'recoveryRequired' in app.authenticator.challenge;
/** While a box connects, a recovery code never replaces the emailed code. */
const emailOnly=(app:PortalApp)=>{const challenge=app.authenticator.challenge;return !!challenge&&'emailRequired' in challenge&&(!!challenge.rememberBrowserAllowed||!!app.setupPairing);};
/** The pages that ask for a code while a box connects. */
const connectingWithCode=(app:PortalApp)=>!!app.setupPairing&&!!app.authenticator.challenge;
function proof(app:PortalApp){const c=app.copy,f=app.authenticator,recovery=askedForRecovery(app),connecting=connectingWithCode(app);
  return html`${recovery||emailOnly(app)?nothing:html`<label class="factor-proof-type">${c.factorProofType}<select aria-label=${c.factorProofType} .value=${f.proofKind} ?disabled=${f.pending}
    @change=${(e:Event)=>{app.readFields();f.proofKind=(e.target as HTMLSelectElement).value as typeof f.proofKind;f.proofCode='';app.draw();}}>
    <option value="totp">${f.challenge&&'emailRequired' in f.challenge?c.emailCode:c.factorTotp}</option><option value="recovery">${c.factorRecovery}</option></select></label>`}
    <wt-input name="factorProof" .error=${f.requiredField==='proof'&&f.error?c[f.error]:''} .label=${recovery?c.factorRecovery:connecting&&f.challenge&&'emailRequired' in f.challenge?c.emailCode:c.factorProof} .required=${connecting} .value=${f.proofCode} .autocomplete=${recovery?'off':'one-time-code'} .disabled=${f.pending}
      @wt-change=${(e:CustomEvent<{value:string}>)=>{f.proofCode=e.detail.value;clearRequired(app,'proof',f.proofCode);}}></wt-input>`;}
export function rememberBrowserChoice(app:PortalApp){const c=app.copy,f=app.authenticator;
  return html`<label class="disclosure"><input name="rememberBrowser" type="checkbox" .checked=${f.rememberBrowser} ?disabled=${app.pending||f.pending}
    @change=${(event:Event)=>{f.rememberBrowser=(event.target as HTMLInputElement).checked;}}> ${c.rememberBrowser}</label><p class="help">${c.rememberBrowserHelp}</p>`;
}
export function authenticatorLoginScreen(app:PortalApp,refusal:string){const c=app.copy,f=app.authenticator;
  return html`<p>${askedForRecovery(app)?c.connectRecoveryHelp:f.challenge&&'emailRequired' in f.challenge?(emailOnly(app)?c.emailCheckHelp:c.emailOrRecoveryHelp):c.factorLoginHelp}</p>${proof(app)}${f.challenge&&'emailRequired' in f.challenge&&f.challenge.rememberBrowserAllowed?rememberBrowserChoice(app):nothing}<wt-form-actions .error=${refusal}>
    <wt-button id="submit" variant="primary" .disabled=${f.pending||!!f.waiting||!!app.tieWaiting} .loading=${f.pending} @click=${()=>{void app.completeFactorLogin();}}>${c.factorVerify}</wt-button>
    <wt-button .disabled=${f.pending} @click=${()=>{app.navigate('/login');}}>${c.factorRestart}</wt-button></wt-form-actions>`;}
export function authenticatorCodesScreen(app:PortalApp){const c=app.copy;
  return html`<p>${c.factorCodesHelp}</p><ul class="factor-codes">${app.factorCodes.map(code=>html`<li><code>${code}</code></li>`)}</ul>
    <wt-button id="submit" variant="primary" @click=${()=>{app.navigate('/login');}}>${c.factorCodesSaved}</wt-button>`;}
const appStores=[['App Store','https://apps.apple.com/app/google-authenticator/id388497605'],
  ['Google Play','https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2']] as const;
export function appStoreLinks(c:Copy){
  const [apple,google]=appStores.map(([store,url])=>html`<a class="tap-link" href=${url} target="_blank" rel="noopener noreferrer" aria-label=${`Google Authenticator: ${store} ${c.factorNewTab}`}>${store}</a>`);
  return html`<p class="help">${c.factorNoApp} Google Authenticator: <span class="app-stores">${apple} · ${google}</span></p>`;
}
export function factorQrCode(app:PortalApp){const f=app.authenticator;
  return html`<canvas role="img" aria-label=${app.copy.factorQR} ${ref((element)=>{
    if(!(element instanceof HTMLCanvasElement)||!f.enrolment)return;const uri=f.enrolment.uri;
    void QRCode.toCanvas(element,uri,{width:240,margin:4}).then(()=>{if(!element.isConnected||f.enrolment?.uri!==uri)element.width=0;}).catch(()=>{element.width=0;});
  })}></canvas>`;}
export function confirmationField(app:PortalApp,label:string){const c=app.copy,f=app.authenticator;
  return html`<wt-input name="factorConfirmation" .error=${f.requiredField==='confirmation'&&f.error?c[f.error]:''} .label=${label} .value=${f.confirmation} .autocomplete=${'one-time-code'} .disabled=${f.pending} .required=${app.connect.active} .inputMode=${app.connect.active?'numeric':''}
    @keydown=${(event:KeyboardEvent)=>{if(app.path==='/account/settings')submitOnEnter(event,app.root.querySelector('#factor-activate'));}}
    @wt-change=${(e:CustomEvent<{value:string}>)=>{f.confirmation=e.detail.value;clearRequired(app,'confirmation',f.confirmation);}}></wt-input>`;}
function recoveryRow(app: PortalApp) {
  const c = app.copy, f = app.authenticator;
  const passkeyOnly = !f.status?.active && f.loaded && app.passkeys.passkeys.length > 0;
  if (app.enrollmentPage || (!f.status?.active && !passkeyOnly)) return nothing;
  const count = f.status?.recoveryCodesRemaining ?? 0;
  const left = count ? c.codesLeft.replace('{count}', String(count)) : c.codesNone;
  const replace = passkeyOnly || (f.status?.available && !f.enrolment)
    ? html`<wt-button aria-label=${count ? c.codesReplaceLabel : c.codesAddLabel} .disabled=${f.pending || !!f.waiting || (passkeyOnly && app.passkeys.pending)} .loading=${f.pending}
        @click=${(event: Event) => app.askFactor('regenerate', passkeyOnly, event.currentTarget as HTMLElement)}>${count ? c.codesReplace : c.codesAdd}</wt-button>`
    : nothing;
  return factRow(app, undefined, c.factorCodesLabel, false, left, undefined, replace);
}

export function authenticatorAccountScreen(app:PortalApp){const c=app.copy,f=app.authenticator;
  const setupError=f.setupFailed&&f.error&&!f.requiredField&&f.loaded&&f.status?.available
    ?f.error==='forbidden'?c.staffHistoryUnverified:c[f.error]:'';
  const check=f.error&&['factorCheckSettings','factorNotActive','factorRequestInterrupted','factorRequestSize','factorRequestFormat'].includes(f.error);
  const reason=f.loaded&&f.error&&!f.requiredField&&!setupError&&!(app.action?.request.name.startsWith('factor-')&&app.action.error)
    ?f.error==='forbidden'?c.staffHistoryUnverified:c[f.error]:'';
  const button=(label:string,action:'begin'|'activate'|'regenerate'|'remove'|'cancel', short?:string)=>html`<wt-button aria-label=${short ? label : nothing} slot=${action==='cancel'?'cancel':nothing} id=${action==='begin'&&!f.status?.active?'factor-enable':action==='activate'?'factor-activate':nothing} variant=${!app.enrollmentPage && (action==='activate'||action==='begin'&&f.status?.active)?'primary':nothing} .disabled=${f.pending||!!f.waiting} .loading=${f.pending}
    @click=${(event:Event)=>{if(action==='begin'||action==='regenerate'||action==='remove')app.askFactor(action,false,event.currentTarget as HTMLElement);else void app.manageFactor(action);}}>${short ?? label}</wt-button>`;
  const editable = !app.enrollmentPage && f.status?.active && f.status.available && !f.enrolment;
  const off = !app.enrollmentPage && f.status?.available && !f.status.active && !f.enrolment;
  const open = !off && (!editable || app.security.editing.authenticator);
  const enable = html`<wt-form-actions class="in-place" .error=${setupError}>${button(c.factorEnable,'begin')}</wt-form-actions>`;
  const heading = html`<h3 id="authenticator-heading">${app.enrollmentPage ? c.factorTitle : c.factorApp}</h3>`;
  if (!app.enrollmentPage && !f.loaded) return html`<section class="authenticator" aria-labelledby="authenticator-heading">
    ${factRow(app, undefined, heading, false, nothing, undefined, f.readFailed ? retrySecurityRead(c, f) : nothing)}
  </section>`;
  const compact = !app.enrollmentPage && (editable && open || !!f.enrolment);
  const locked = (app.action?.hidden && app.action.request.name === 'factor-begin') || f.pending || app.awaitingFactorReply || (!!f.enrolment && !!f.waiting);
  const close = (event: Event) => {
    event.stopPropagation();
    if (locked || (app.action && !app.action.hidden)) return;
    app.security.editing.authenticator = false;
    if (f.enrolment) { void app.manageFactor('cancel'); return; }
    app.draw();
    app.root.querySelector<HTMLElement>('#edit-authenticator')?.focus();
  };
  const setupButtons = html`${button(c.factorCancel,'cancel')}${button(c.factorActivate,'activate')}`;
  const actions=html`<div class="factor-actions">
    ${button(c.factorReplace,'begin')}${button(c.factorRegenerate,'regenerate')}${button(c.factorRemove,'remove')}
  </div>`;
  const foot = html`<div slot="footer" class="remote-actions"><wt-form-actions .error=${setupError} .stacked=${!!f.enrolment && app.phoneLayout.matches}>
    ${f.enrolment ? setupButtons : html`
      <wt-button slot="cancel" .disabled=${locked} @click=${close}>${c.billingBackupCancel}</wt-button>
      ${button(c.factorRemove,'remove',c.confirmRemove)}${button(c.factorReplace,'begin',c.codesReplace)}`}
  </wt-form-actions></div>`;
  const content = html`
    ${check?html`<wt-form-actions class="in-place" .stacked=${app.phoneLayout.matches} .error=${reason}>
      <wt-button .disabled=${f.pending||!!f.waiting} @click=${()=>{void app.manageFactor('refresh');}}>${c.factorRefresh}</wt-button>
    </wt-form-actions>`:reason?html`<p role="alert" tabindex="-1">${reason}</p>`:nothing}
    ${f.status&&!compact&&!editable&&!off?html`<p>${f.status.active?c.factorOn:c.factorOffMessage}</p>${app.enrollmentPage&&f.status.active?html`<p>${c.factorRemaining} ${f.status.recoveryCodesRemaining}</p>`:nothing}`:nothing}
    ${!f.loaded?retrySecurityRead(c,f):nothing}
    ${f.status?.available?html`${open?html`<p class="help">${c.factorSessions}</p>${app.enrollmentPage?html`<p class="help">${c.factorRecoveryHelp}</p>`:nothing}`:nothing}
      ${f.enrolment?html`<p>${c.factorScan}</p>${appStoreLinks(c)}${factorQrCode(app)}<code class="factor-secret">${f.enrolment.secret}</code><p class="help">${c.factorConfirmHelp}</p>`:nothing}

      ${compact ? cooldown(c, f.waiting, false) : nothing}
      ${app.enrollmentCancelsTransfer?html`<p>${c.factorTransferWarning}</p>`:nothing}
      ${compact ? (f.enrolment ? confirmationField(app,c.factorConfirmation) : nothing) : html`<div id="authenticator-actions" ?hidden=${!open}>${f.enrolment?html`${confirmationField(app,c.factorConfirmation)}<wt-form-actions class="in-place" .stacked=${app.phoneLayout.matches} .error=${setupError}>${setupButtons}</wt-form-actions>`
        :off?nothing:!f.status.active?enable
        :setupError?html`<wt-form-actions class="in-place" .error=${setupError}>${actions}</wt-form-actions>`:actions}</div>`}`
      :f.loaded?html`<p role="status">${c.factorUnavailable}</p>${f.enrolment?button(c.factorCancel,'cancel'):nothing}`:nothing}
  `;
  return html`<section class="authenticator" aria-labelledby="authenticator-heading">
    ${off ? factRow(app, undefined, heading, false, c.factorOff, undefined, enable) : editable ? factRow(app, undefined, heading, false, c.factorSetUp, undefined, html`
      <wt-button id="edit-authenticator" aria-haspopup="dialog" aria-label=${`${c.changeSetting} · ${c.factorApp}`}
        @click=${() => { app.security.editing.authenticator = true; app.draw(); }}>${c.changeSetting}</wt-button>`) : compact ? factRow(app, undefined, heading, false, f.status?.active ? c.factorSetUp : c.factorOff) : heading}
    ${app.enrollmentPage ? html`<p>${c.factorIntro}</p>` : nothing}
    ${compact ? html`<wt-modal size="compact" .heading=${c.factorApp} .open=${!app.action || app.action.hidden}
      .dismissible=${!locked} @wt-close=${close}>${content}${foot}</wt-modal>` : content}
    ${recoveryRow(app)}
    </section>`;
}
