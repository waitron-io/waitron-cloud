import {html, nothing} from 'lit';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-form-actions';
import '@waitron-io/ui-core/components/wt-input';
import '@waitron-io/ui-core/components/wt-spinner';
import {accountActionProofScreen} from './account-action-proof-screen.ts';
import type {PortalApp} from './app.ts';
import {confirmationField, factorQrCode} from './authenticator-screen.ts';
import {saveBackupBlob} from './backup-database-download.ts';
import type {Copy} from './locale.ts';
import {focusRedLine} from './page-parts.ts';

/** Gives an account its first passkey or app while a box waits, and goes back to the box with it. */
export class ConnectFlow {
  /** The new passkey or app is saved and this session may connect the box, so only the return is left. */
  tied = false;
  codesSaved = false;
  copied: keyof Copy | undefined;
  #offeredApp = false;
  readonly #app: PortalApp;
  constructor(app: PortalApp) { this.#app = app; }
  reset() { this.tied = this.codesSaved = this.#offeredApp = false; this.copied = undefined; }
  title(): string {
    const {copy: c, factorCodes, authenticator} = this.#app;
    return factorCodes.length ? c.factorCodesTitle : authenticator.enrolment ? c.connectAppTitle : c.connectTitle;
  }
  tie() {
    this.tied = true;
    // A reload from here carries on to the box instead of offering a first method again.
    history.replaceState({...history.state, setupEnrollment: undefined}, '');
  }
  /** A device that cannot make a passkey starts with the app. */
  settle() {
    const {passkeys, authenticator: f, actionProof} = this.#app;
    if (this.#offeredApp || this.tied || passkeys.supported !== false || !actionProof.status || !f.status?.available || f.pending) return;
    this.#offeredApp = true;
    void this.openApp();
  }
  async openApp() {
    const app = this.#app, f = app.authenticator, current = app.sameView();
    this.#offeredApp = true;
    this.copied = undefined;
    app.passkeys.error = app.passkeys.notice = undefined;
    if (f.loadAttempted && !f.loaded) await f.load();
    await f.begin(app.setupPairing);
    if (!current()) return;
    if (f.refusal === 'proof_required') { app.proveFirstMethod(true); return; }
    this.#show();
  }
  async activate() {
    const app = this.#app, f = app.authenticator, current = app.sameView();
    app.readFields();
    const result = await f.activate(app.setupPairing);
    if (!current()) return;
    if (result && result !== 'reconcile') {
      this.tie();
      app.factorCodes = [...result.recoveryCodes ?? []];
      if (app.factorCodes.length) this.#show(); else await app.returnToSetup();
      return;
    }
    const error = f.error;
    if (result === 'reconcile') {
      await f.load();
      if (!current()) return;
      if (f.status?.active) this.tie();
    } else if (error === 'factorSetupUnavailable') {
      this.copied = undefined;
      await f.begin(app.setupPairing);
      if (!current()) return;
    }
    f.error ??= error;
    this.#show();
  }
  async back() {
    const app = this.#app, current = app.sameView();
    await app.authenticator.cancel();
    if (!current()) return;
    app.authenticator.error = undefined;
    this.#show();
  }
  async copyKey() {
    const key = this.#app.authenticator.enrolment?.secret;
    if (!key) return;
    try { await navigator.clipboard.writeText(key); this.copied = 'venueDnsCopied'; }
    catch { this.copied = 'venueDnsCopyFailed'; }
    this.#app.draw();
  }
  downloadCodes() {
    saveBackupBlob(new Blob([this.#app.factorCodes.join('\n') + '\n'], {type: 'text/plain'}), 'waitron-cloud-recovery-codes.txt');
  }
  finish() { this.codesSaved = true; return this.#app.returnToSetup(); }
  #show() {
    const app = this.#app, f = app.authenticator;
    app.draw();
    if (f.requiredField) app.root.querySelector<HTMLElement>('wt-input[name=factorConfirmation]')?.focus();
    else if (f.error) focusRedLine(app.root);
    else app.focusHeading();
  }
}

export function connectScreen(app: PortalApp, redLine: () => string) {
  return html`<div class="connect">${page(app, redLine)}</div>`;
}
function page(app: PortalApp, redLine: () => string) {
  const c = app.copy, f = app.authenticator, keys = app.passkeys, flow = app.connect;
  const busy = app.pending || f.pending || keys.actionPending || !!f.waiting || !!keys.waiting;
  const refusal = () => redLine() || (keys.error ? c[keys.error] : f.error && !f.requiredField ? c[f.error] : '');
  const button = (label: string, action: () => Promise<unknown> | void, options: {id?: string; primary?: boolean; loading?: boolean} = {}) =>
    html`<wt-button id=${options.id ?? nothing} variant=${options.primary ? 'primary' : 'secondary'} .disabled=${busy} .loading=${!!options.loading}
      @click=${() => { void action(); }}>${label}</wt-button>`;
  if (app.factorCodes.length) return html`<p>${c.connectCodesHelp}</p>
    <ul class="factor-codes">${app.factorCodes.map(code => html`<li><code>${code}</code></li>`)}</ul>
    <wt-form-actions class="in-place" stacked .error=${refusal()}>${button(c.connectCodesDownload, () => flow.downloadCodes())}
      ${button(c.factorCodesSaved, () => flow.finish(), {id: 'submit', primary: true, loading: app.pending})}</wt-form-actions>`;
  const cancel = html`<hr><wt-form-actions class="in-place" .error=${app.error === 'pairUnavailable' && app.returnRow === 'back' ? c.pairUnavailable : ''}>
    <button type="button" slot="start" class="text-button" ?disabled=${app.pending || keys.pending || f.pending}
      @click=${() => { void app.returnToSetup(true); }}>${c.connectCancel}</button></wt-form-actions>`;
  if (f.enrolment) return html`<p>${c.connectAppHelp}</p>
    <code class="factor-secret">${f.enrolment.secret}</code>
    <wt-form-actions class="in-place" stacked>${button(c.connectAppCopy, () => flow.copyKey())}</wt-form-actions>
    <p class="connect-copied" role="status">${flow.copied ? c[flow.copied] : nothing}</p>
    ${factorQrCode(app)}${confirmationField(app, c.connectAppCode)}
    <wt-form-actions class="in-place" .error=${refusal()}>${keys.supported === false ? nothing : button(c.connectAppBack, () => flow.back())}
      ${button(c.continue, () => flow.activate(), {id: 'submit', primary: true, loading: f.pending})}</wt-form-actions>${cancel}`;
  if (flow.tied) return html`${keys.notice ? html`<p role="status">${c[keys.notice]}</p>` : nothing}
    <wt-form-actions class="in-place" stacked .error=${refusal()}>${button(c.retry, () => app.returnToSetup(), {primary: true, loading: app.pending})}</wt-form-actions>${cancel}`;
  const proof = app.actionProof;
  if (!proof.status) return html`${proof.error
    ? html`<wt-form-actions class="in-place" stacked .error=${c[proof.error]}>${button(c.retry, () => proof.load(), {primary: true})}</wt-form-actions>`
    : html`<wt-spinner .label=${c.checking}></wt-spinner>`}${cancel}`;
  const canMakePasskey = keys.supported !== false;
  return html`${canMakePasskey ? html`<p>${c.connectPasskeyHelp}</p><p>${c.connectPasskeyShared}</p>` : html`<p role="status">${c.passkeyUnsupported}</p>`}
    ${keys.notice && keys.notice !== 'passkeyUnsupported' ? html`<p role="status">${c[keys.notice]}</p>` : nothing}
    ${app.provingFirstMethod ? accountActionProofScreen(app, 2) : nothing}
    <wt-form-actions class="in-place" stacked .error=${refusal()}>
      ${canMakePasskey ? button(c.passkeyAdd, () => app.addPasskey(), {id: 'passkey-add', primary: true, loading: keys.actionPending}) : nothing}
      ${f.status?.available === false ? nothing : button(c.connectUseApp, () => flow.openApp(), {id: 'factor-enable', primary: !canMakePasskey})}
    </wt-form-actions>${cancel}`;
}
