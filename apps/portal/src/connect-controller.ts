import type {WtButton} from '@waitron-io/ui-core/components/wt-button';
import type {WtInput} from '@waitron-io/ui-core/components/wt-input';
import type {ApiResult} from './api.ts';
import type {PortalApp} from './app.ts';
import {saveBackupBlob} from './backup-database-download.ts';
import type {Copy} from './locale.ts';
import {focusRedLine} from './page-parts.ts';
import type {SessionState} from './session.ts';

/** Gives an account its first passkey or app while a box waits, and goes back to the box with it. */
export class ConnectController {
  /** The new passkey or app is saved and this session may connect the box, so only the return is left. */
  tied = false;
  codesSaved = false;
  copied: keyof Copy | undefined;
  /** Why the last return to the box, or its cancellation, failed. */
  returnError: 'connectTaken' | 'limited' | 'requestFailed' = 'requestFailed';
  /** Cloud has sent what the passkey prompt needs and refused nothing since, so a failure is the device's own. */
  prompted = false;
  /** Cloud refused the emailed code itself. */
  codeRefused = false;
  /** The app's key is on its way. */
  opening = false;
  #offeredApp = false;
  /** The reply to a save was lost, so the account may have the method although no read has shown it yet. */
  #unsure = false;
  readonly #app: PortalApp;
  constructor(app: PortalApp) { this.#app = app; }
  reset() { this.tied = this.codesSaved = this.#offeredApp = this.#unsure = false; this.copied = undefined; }
  /** The shared controllers use one sentence for several of Cloud's answers, which these pages tell apart. */
  heard(path: string, reply: ApiResult<unknown>) {
    if (path.startsWith('/passkeys')) this.prompted = reply.ok && (path === '/passkeys/registration/options' || this.prompted);
    if (path === '/action-proof/email/verify') this.codeRefused = !reply.ok && reply.code === 'proof_required';
    if (path.startsWith('/pairing/')) this.returnError = reply.ok ? 'requestFailed' : reply.status === 429 ? 'limited'
      : reply.code === 'pairing_unavailable' || reply.code === 'permission_denied' ? 'connectTaken' : 'requestFailed';
  }
  /** This sign-in is giving the account a method, also after a reload. */
  get enrolling() { return this.#app.path === '/login' && history.state?.setupEnrollment === true; }
  /** The pages that give the account its first passkey or app, and connect the box with it. */
  get active() {
    const app = this.#app;
    return app.path === '/login' && !!app.setupPairing && (this.tied
      || app.enrollmentPage && !app.actionProof?.status?.methods.some(method => method !== 'email'));
  }
  /** The limit on the emailed code counts here only; the sign-in page has its own. */
  get waiting() { return this.active ? this.#app.actionProof.waiting : 0; }
  /** The session ended before a method was saved, so the sign-in shows again and starts afresh. */
  signInAgain(state: SessionState) {
    const app = this.#app;
    if (state.kind !== 'anonymous' || !app.setupPairing || !this.enrolling) return false;
    this.reset();
    history.replaceState({...history.state, setupEnrollment: undefined}, '');
    if (state.expired) app.notice = 'sessionExpired';
    return true;
  }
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
  async addPasskey() {
    const app = this.#app, keys = app.passkeys, current = app.sameView();
    if (await this.#savedBefore(current)) return;
    app.authenticator.error = undefined;
    await keys.enrollAfterList(app.setupPairing);
    if (!current()) return;
    this.#unsure ||= keys.error === 'passkeyChangeUncertain' || !!keys.error && !keys.listLoaded;
    if (keys.notice === 'passkeyAdded') { this.tie(); await app.returnToSetup(); }
    else if (keys.error === 'actionProofUnavailable') await this.#prove(false, current);
    else if (keys.error) focusRedLine(app.root);
    else if (keys.notice === 'passkeyCancelled') {
      const button = app.root.querySelector<WtButton>('#passkey-add');
      // It was switched off while the prompt was open.
      await button?.updateComplete;
      button?.focus();
    }
  }
  async openApp() {
    this.opening = true;
    try { await this.#openApp(); }
    finally { this.opening = false; this.#app.draw(); }
  }
  async #openApp() {
    const app = this.#app, f = app.authenticator, current = app.sameView();
    this.#offeredApp = true;
    this.copied = undefined;
    if (await this.#savedBefore(current)) return;
    app.passkeys.error = app.passkeys.notice = undefined;
    if (f.loadAttempted && !f.loaded) await f.load();
    await f.begin(app.setupPairing);
    if (!current()) return;
    if (f.error === 'actionProofUnavailable') { await this.#prove(true, current); return; }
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
    // The controller has checked that the session lives, so Cloud refused the code itself.
    if (f.error === 'credentials') { f.error = 'connectCodeWrong'; f.requiredField = 'confirmation'; }
    const error = f.error;
    // Cloud answers too many wrong codes as invalid input.
    const lapsed = error === 'factorSetupUnavailable' || error === 'factorCheckSettings';
    if (result === 'reconcile' || lapsed) {
      this.#unsure = true;
      f.enrolment = undefined;
      await f.load();
      if (!current()) return;
      if (f.status?.active) { this.tie(); this.#show(); return; }
    }
    if (lapsed) {
      this.copied = undefined;
      await f.begin(app.setupPairing);
      if (!current()) return;
    }
    f.error ??= lapsed ? 'connectNewKey' : error;
    if (f.error === 'actionProofUnavailable') {
      f.enrolment = undefined;
      await this.#prove(true, current);
      return;
    }
    this.#show();
  }
  /** Goes on with a method that an earlier press saved without its reply, instead of starting another. */
  async #savedBefore(current: () => boolean) {
    if (!this.#unsure) return false;
    const app = this.#app, f = app.authenticator, keys = app.passkeys;
    await Promise.all([f.load(), keys.load()]);
    if (!current()) return true;
    if (f.status?.active) { this.tie(); this.#show(); return true; }
    if (keys.passkeys.length) { this.tie(); await app.returnToSetup(); return true; }
    if (f.loaded && keys.listLoaded) return false;
    app.draw();
    focusRedLine(app.root);
    return true;
  }
  /** Asks for the emailed code, unless another session gave the account a method: then only a sign-in with it connects the box. */
  async #prove(forApp: boolean, current: () => boolean) {
    const app = this.#app;
    await app.actionProof.load();
    if (!current()) return;
    if (this.active) { app.proveFirstMethod(forApp); return; }
    app.passkeys.error = app.authenticator.error = undefined;
    // The list brings the link to that sign-in.
    await app.passkeys.load();
    if (current()) app.focusHeading();
  }
  async emailCode() {
    const app = this.#app, current = app.sameView();
    await app.actionProof.email(app.locale);
    if (current()) await this.#focusCode();
  }
  async verifyCode() {
    const app = this.#app, p = app.actionProof, current = app.sameView();
    if (p.code.trim()) await app.proveWithCode('email');
    else { p.error = 'factorCodeRequired'; app.draw(); }
    if (current() && app.provingFirstMethod) await this.#focusCode();
  }
  async #focusCode() {
    const {root, actionProof: p} = this.#app;
    if (!p.challengeToken || p.error && !this.codeError) { focusRedLine(root); return; }
    const input = root.querySelector<WtInput>('wt-input[name=actionProofCode]');
    await input?.updateComplete;
    input?.focus();
  }
  /** What the field of the emailed code says. */
  get codeError() {
    const {error} = this.#app.actionProof;
    return error === 'factorCodeRequired' ? error
      : error === 'factorCodeInvalid' || error === 'actionProofUnavailable' && this.codeRefused ? 'connectCodeWrong' : undefined;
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
    catch { this.copied = 'connectCopyFailed'; }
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
