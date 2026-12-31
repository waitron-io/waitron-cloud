import {html, nothing, type TemplateResult} from 'lit';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-form-actions';
import '@waitron-io/ui-core/components/wt-input';
import '@waitron-io/ui-core/components/wt-spinner';
import type {PortalApp} from './app.ts';
import type {Copy} from './locale.ts';
import {appStoreLinks, confirmationField, factorQrCode} from './authenticator-screen.ts';

/** A sentence whose {placeholder} is bold. */
export const naming = (sentence: string, value: string) => {
  const [before, after] = sentence.split(/\{\w+\}/);
  return html`${before}<strong>${value}</strong>${after}`;
};
export const boxName = ({copy: c, connectEmail: {box}}: PortalApp) => box ? html`<p class="connect-box-name">${naming(c.connectBox, box)}</p>` : nothing;

export const forgotLink = (app: PortalApp) => html`<a class="tap-link" href="/forgot-password" @click=${(event: MouseEvent) => app.follow(event, '/forgot-password')}>${app.copy.forgot}</a>`;

export function connectScreen(app: PortalApp, redLine: () => string) {
  return html`<div class="connect">${page(app, redLine)}</div>`;
}
/** The emailed code was entered before the password. */
export function codeFirstScreen(app: PortalApp, redLine: () => string, password: () => TemplateResult) {
  const c = app.copy, flow = app.connect, keys = app.passkeys, busy = app.pending || keys.pending;
  // A limit stops only the button that would repeat the refused call.
  const limited = busy || !!app.waiting;
  const only = (label: string, action: () => void, disabled = busy) => html`<wt-form-actions class="in-place" stacked .error=${redLine()}>
    <wt-button variant="primary" .disabled=${disabled} @click=${action}>${label}</wt-button></wt-form-actions>`;
  if (flow.stage === 'checking') return html`<wt-spinner .label=${c.checking}></wt-spinner>`;
  if (flow.stage === 'unchecked') return only(c.retry, () => { void flow.recheck(); }, limited);
  if (flow.stage === 'ended') return only(c.factorRestart, () => flow.signInAfresh());
  const known = flow.stage !== 'create';
  const email = html`<p class="connect-email"><strong>${flow.email}</strong></p>`;
  const ways = known ? html`<nav class="connect-ways">${forgotLink(app)}
    <button type="button" class="text-button" ?disabled=${busy} @click=${() => flow.signInAfresh()}>${c.changeEmail}</button></nav>` : nothing;
  if (flow.stage === 'choose') {
    const refusal = redLine() || boxPasskeyRefusal(app);
    return html`${email}${keys.notice === 'passkeyCancelled' ? html`<p role="status">${c.passkeyCancelled}</p>` : nothing}
      <wt-form-actions class="in-place" stacked .error=${refusal}>
        <wt-button id="connect-passkey" variant="primary" .disabled=${limited} .loading=${keys.pending} @click=${() => { void flow.usePasskey(); }}>${c.passkeySignIn}</wt-button>
        <wt-button variant="secondary" .disabled=${busy} @click=${() => { void flow.usePassword(); }}>${c.connectUsePassword}</wt-button>
      </wt-form-actions>${ways}`;
  }
  // The hidden field lets the browser save the password with its address.
  return html`${email}${flow.hasPasskey && !flow.offersPasskey ? html`<p role="status">${c.connectNoPasskeys}</p>` : nothing}<input type="text" name="username" autocomplete="username" .value=${flow.email} hidden readonly>
    ${password()}${known || app.errors.password === 'passwordHelp' ? nothing : html`<p class="help">${c.passwordHelp}</p>`}
    <wt-form-actions class="in-place" .error=${redLine()}>${flow.offersPasskey ? html`<wt-button variant="secondary" .disabled=${busy} @click=${() => { void flow.usePassword(false); }}>${c.connectAppBack}</wt-button>` : nothing}<wt-button id="submit" variant="primary" .disabled=${limited} .loading=${app.pending && !app.cancelling}
      @click=${() => { void app.submit(); }}>${c.continue}</wt-button></wt-form-actions>${ways}`;
}
/** Nothing says here whether the address has an account. */
export function boxPasswordScreen(app: PortalApp, redLine: () => string, email: () => TemplateResult, password: () => TemplateResult) {
  const c = app.copy, {error, pending} = app.authenticator, busy = app.pending || pending;
  const said = redLine(), refusal = !said || app.error || error === 'credentials' ? said : sentence(app, error);
  return html`${boxName(app)}${app.notice ? html`<p role="status">${c[app.notice]}</p>` : nothing}${email()}${password()}
    <wt-form-actions class="in-place" .error=${refusal}><wt-button variant="secondary" .disabled=${busy} @click=${() => app.cross('/connect-box')}>${c.connectAppBack}</wt-button>
      <wt-button id="submit" variant="primary" .disabled=${busy || !!app.waiting} .loading=${busy && !app.cancelling} @click=${() => { void app.submit(); }}>${c.continue}</wt-button></wt-form-actions>
    <nav class="connect-ways">${forgotLink(app)}</nav>`;
}
/** What the row of a waiting box's passkey button says, also about the return to the box that follows it. */
export function boxPasskeyRefusal(app: PortalApp): string {
  const {copy: c, connect, passkeys} = app;
  if (app.error === 'pairUnavailable' && app.returnRow === 'passkey') return c[connect.returnError];
  return passkeys.error ? sentence(app, passkeys.error) : app.path === '/connect-box' && !app.error && connect.authorizeWaiting ? c[connect.returnError] : '';
}
/** The account page's sentences send people to a list or settings that these pages lack, so a failure here says only what happened. */
function sentence({copy: c, connect}: PortalApp, error: keyof Copy | undefined): string {
  if (!error) return '';
  if (error === 'pairUnavailable') return c.connectTaken;
  return error === 'limited' || error === 'passkeyNotAccepted' || error === 'connectNewKey' || error === 'passkeyUnavailable' && connect.prompted ? c[error] : c.requestFailed;
}
function page(app: PortalApp, redLine: () => string) {
  const c = app.copy, f = app.authenticator, keys = app.passkeys, flow = app.connect, proof = app.actionProof;
  const busy = app.pending || f.pending || keys.actionPending || proof.pending || !!f.waiting || !!keys.waiting || !!flow.waiting;
  const refusal = () => {
    if (redLine()) return c[flow.returnError];
    const error = keys.error ?? (f.requiredField ? undefined : f.error);
    // Cloud wants the emailed code, which the page asks for next.
    return error === 'actionProofUnavailable' ? '' : sentence(app, error);
  };
  const button = (label: string, action: () => Promise<unknown> | void, options: {id?: string; primary?: boolean; loading?: boolean} = {}) =>
    html`<wt-button id=${options.id ?? nothing} variant=${options.primary ? 'primary' : 'secondary'} .disabled=${busy} .loading=${!!options.loading}
      @click=${() => { void action(); }}>${label}</wt-button>`;
  if (app.factorCodes.length) return html`<p>${c.connectCodesHelp}</p>
    <ul class="factor-codes">${app.factorCodes.map(code => html`<li><code>${code}</code></li>`)}</ul>
    <wt-form-actions class="in-place" stacked .error=${refusal()}>${button(c.connectCodesDownload, () => flow.downloadCodes())}
      ${button(c.factorCodesSaved, () => flow.finish(), {id: 'submit', primary: true, loading: app.pending})}</wt-form-actions>`;
  const cancel = html`<hr><wt-form-actions class="in-place" .error=${app.error === 'pairUnavailable' && app.returnRow === 'back' ? c[flow.returnError] : ''}>
    <button type="button" slot="start" class="text-button" ?disabled=${app.pending || keys.pending || f.pending || !!flow.returnWaiting}
      @click=${() => { void app.returnToSetup(true); }}>${c.pairSetupBack}</button></wt-form-actions>`;
  if (f.enrolment) return html`<p>${c.connectAppHelp}</p>${appStoreLinks(c)}
    <code class="factor-secret">${f.enrolment.secret}</code>
    <wt-form-actions class="in-place" stacked>${button(c.connectAppCopy, () => flow.copyKey())}</wt-form-actions>
    <p class="connect-copied" role="status">${flow.copied ? c[flow.copied] : nothing}</p>
    ${factorQrCode(app)}${confirmationField(app, c.connectAppCode)}
    <wt-form-actions class="in-place" .error=${refusal()}>${keys.supported === false ? nothing : button(c.connectAppBack, () => flow.back())}
      ${button(c.continue, () => flow.activate(), {id: 'submit', primary: true, loading: f.pending})}</wt-form-actions>${cancel}`;
  if (flow.tied) {
    // Only an app whose reply was lost, and its codes with it, has been read back as on.
    const appOn = f.status?.active;
    return html`${appOn ? html`<p role="status">${c.factorOn}</p><p>${c.connectCodesLost}</p>`
      : keys.notice ? html`<p role="status">${c[keys.notice]}</p>` : nothing}
      <wt-form-actions class="in-place" stacked .error=${refusal()}>${button(appOn ? c.continue : app.pending ? c.wait : c.retry, () => app.returnToSetup(), {primary: true, loading: app.pending})}</wt-form-actions>${cancel}`;
  }
  if (!proof.status) return html`${proof.error
    ? html`<wt-form-actions class="in-place" stacked .error=${sentence(app, proof.error)}>${button(c.retry, () => proof.load(), {primary: true})}</wt-form-actions>`
    : html`<wt-spinner .label=${c.checking}></wt-spinner>`}${cancel}`;
  if (app.provingFirstMethod) return html`<h2 id="action-proof-heading" tabindex="-1">${c.actionProofTitle}</h2>
    ${proof.challengeToken ? html`<wt-input name="actionProofCode" .label=${c.emailCode} .value=${proof.code} .error=${flow.codeError ? c[flow.codeError] : ''}
      .autocomplete=${'one-time-code'} .disabled=${proof.pending} .required=${true}
      @wt-change=${(event: CustomEvent<{value: string}>) => { proof.code = event.detail.value; if (flow.codeError) proof.error = undefined; app.draw(); }}></wt-input>` : nothing}
    <wt-form-actions class="in-place" stacked .error=${flow.codeError ? '' : sentence(app, proof.error)}>${proof.challengeToken
      ? html`${button(c.factorVerify, () => flow.verifyCode(), {id: 'submit', primary: true, loading: proof.pending})}
        ${proof.refused ? button(c.actionProofEmail, () => flow.emailCode()) : nothing}`
      : button(c.actionProofEmail, () => flow.emailCode(), {primary: true, loading: proof.pending})}</wt-form-actions>${cancel}`;
  const canMakePasskey = keys.supported !== false;
  return html`${canMakePasskey ? html`<p>${c.connectPasskeyHelp}</p><p>${c.connectPasskeyShared}</p>` : html`<p role="status">${c.connectNoPasskeys}</p>`}
    ${keys.notice && keys.notice !== 'passkeyUnsupported' ? html`<p role="status">${c[keys.notice]}</p>` : nothing}
    <wt-form-actions class="in-place" stacked .error=${refusal()}>
      ${canMakePasskey ? button(c.passkeyAdd, () => app.addPasskey(), {id: 'passkey-add', primary: true, loading: keys.actionPending}) : nothing}
      ${f.status?.available === false ? nothing : button(c.connectUseApp, () => flow.openApp(), {id: 'factor-enable', primary: !canMakePasskey, loading: flow.opening})}
    </wt-form-actions>${cancel}`;
}
