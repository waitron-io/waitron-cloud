import type {accountRequest, ApiResult} from './api.ts';
import type {PortalApp} from './app.ts';
import type {CodeSignIn} from './authenticator-types.ts';
import {saveBackupBlob} from './backup-database-download.ts';
import {changeSetupRecord, forgetEmailProof, provedToken, setupRecord} from './links.ts';
import type {Copy} from './locale.ts';
import {focusControl, focusRedLine} from './page-parts.ts';
import type {SessionState} from './session.ts';

/** The pages of a waiting box: the password or passkey after an emailed code, the account's first passkey or app, and the return to the box. */
export class ConnectController {
  /** This session may connect the box, so only the return is left. */
  tied = false;
  /** The sign-in itself tied the session, so the account got no new method. */
  #bySignIn = false;
  codesSaved = false;
  copied: keyof Copy | undefined;
  /** Why the last return to the box, or its cancellation, failed. */
  returnError: 'connectTaken' | 'limited' | 'requestFailed' = 'requestFailed';
  /** Cloud has sent what the passkey prompt needs and no passkey request has failed since, so a failure is the device's own. */
  prompted = false;
  /** The app's key is on its way. */
  opening = false;
  #returnUntil = 0;
  /** The part of #returnUntil that a new sign-in would meet: Cloud limits the cancellation separately. */
  #authorizeUntil = 0;
  #offeredApp = false;
  /** The reply to a save was lost, so the account may have the method although no read has shown it yet. */
  #unsure = false;
  #stage: 'checking' | 'unchecked' | 'ended' | 'create' | 'choose' | 'password' | undefined;
  /** The account has a passkey, which only a right emailed code may say. */
  hasPasskey = false;
  /** The passkey is a choice beside the password only where this browser can use one. */
  get offersPasskey() { return this.hasPasskey && this.#app.passkeys.supported !== false; }
  /** The address that the emailed code went to, as Cloud names it with the account. */
  email = '';
  /** The token of the emailed code. */
  #proof: string | undefined;
  #proofWaitUntil = 0;
  readonly #app: PortalApp;
  readonly #request: typeof accountRequest;
  constructor(app: PortalApp, request: typeof accountRequest) { this.#app = app; this.#request = request; }
  reset() { this.#stage = this.#proof = undefined; this.tied = this.#bySignIn = this.codesSaved = this.#offeredApp = this.#unsure = false; this.copied = undefined; }
  /** The shared controllers use one sentence for several of Cloud's answers, which these pages tell apart. */
  heard(path: string, reply: ApiResult<unknown>) {
    if (path.startsWith('/passkeys')) this.prompted = reply.ok && (path.endsWith('/options') || this.prompted);
    if (!path.startsWith('/pairing/')) return;
    this.#returnUntil = reply.ok ? 0 : performance.now() + reply.retryAfterMs;
    if (path === '/pairing/authorize') this.#authorizeUntil = this.#returnUntil;
    this.returnError = reply.ok ? 'requestFailed' : reply.status === 429 ? 'limited'
      : reply.code === 'pairing_unavailable' || reply.code === 'permission_denied' ? 'connectTaken' : 'requestFailed';
  }
  /** This sign-in is giving the account a method, also after a reload. */
  get enrolling() { return this.#app.path === '/login' && history.state?.setupEnrollment === true; }
  /** The pages that give the account its first passkey or app, and connect the box with it, or retry the return after a confirmed sign-in. */
  get active() {
    const app = this.#app;
    return app.signInPage && !!app.setupPairing && (this.tied
      || app.enrollmentPage && !app.actionProof?.status?.methods.some(method => method !== 'email'));
  }
  /** The wait after a refused return or cancellation, which the limit on the emailed code does not lengthen. */
  get returnWaiting() { return this.active ? Math.max(0, Math.ceil((this.#returnUntil - performance.now()) / 1000)) : 0; }
  /** The wait after a refused return alone. */
  get authorizeWaiting() { return Math.max(0, Math.ceil((this.#authorizeUntil - performance.now()) / 1000)); }
  /** On /login these limits count only while these pages show; the sign-in form has its own. After an emailed code, only the limits on what the page's own button sends count, which may start with the return to the box. */
  get waiting() {
    return this.active ? Math.max(this.#app.actionProof.waiting, this.returnWaiting)
      : !this.stage || this.stage === 'ended' ? 0
      : Math.max(this.authorizeWaiting, this.stage === 'choose' ? this.#app.passkeys.waiting : Math.ceil((this.#proofWaitUntil - performance.now()) / 1000));
  }
  /** The page for somebody whose emailed code came before the password, until that password or a passkey is accepted. */
  get stage() {
    const app = this.#app;
    return app.path === '/login' && app.setupPairing && !this.active && !app.authenticator?.challenge ? this.#stage : undefined;
  }
  /** The page for the password of a waiting box's owner, where nothing is proved yet. */
  get passwordPage() {
    const app = this.#app;
    return app.path === '/login' && !!app.setupPairing && !this.active && !this.stage && !app.enrollmentPage && !app.authenticator?.challenge && !app.factorCodes.length;
  }
  /** Another page of this tab dropped the emailed code since, or entered one. A first method, and what follows it, no longer depends on the code. */
  get proofChanged() { return !this.enrolling && !this.tied && this.#proof !== provedToken(); }
  open(proof: string | undefined) {
    this.#proof = proof;
    if (proof) void this.checkProof();
  }
  #check(token: string) {
    return this.#request<{email: string; account: boolean; passkey?: boolean}>('/email-code/check', {token, setupPairing: this.#app.setupPairing});
  }
  /** Asks what the address has, which Cloud says only once its code was entered. */
  async checkProof() {
    const app = this.#app, proof = this.#proof;
    if (!proof) return;
    // Not after the waits: a cancellation can fail meanwhile, and its refusal stays.
    app.error = undefined;
    this.#stage = 'checking';
    const reply = await this.#check(proof);
    const hasPasskey = reply.ok && reply.value.passkey === true;
    if (hasPasskey && app.passkeys.supported === undefined) await app.passkeys.checkSupport();
    if (proof !== this.#proof) return;
    if (reply.ok) {
      this.email = reply.value.email;
      changeSetupRecord({email: this.email});
      this.hasPasskey = hasPasskey;
      this.#stage = !reply.value.account ? 'create' : this.offersPasskey ? 'choose' : 'password';
    }
    // An ended request already takes the page back to the box.
    else if (reply.code !== 'pairing_expired' && !this.#proofEnded(reply)) { this.#stage = 'unchecked'; this.#refuse(reply); }
    app.draw();
    if (app.error) focusRedLine(app.root); else if (this.stage === 'create' || this.stage === 'password') await this.#focusPassword(); else app.focusHeading();
  }
  /** The request may be refused because an earlier sign-in here holds it, so that one goes first. */
  async recheck() {
    if (!await this.#app.settleTie()) return;
    void this.checkProof();
    this.#app.draw();
  }
  #focusPassword() { return focusControl(this.#app.root, 'wt-input[name=password]'); }
  #refuse(reply: Extract<ApiResult<unknown>, {ok: false}>) {
    this.#app.error = reply.code === 'pairing_unavailable' ? 'connectTaken' : reply.code === 'signup_rate_limited' ? 'signupConnectionLimited'
      : reply.code === 'signup_domain_limited' ? 'signupDomainLimited' : reply.status === 429 ? 'limited' : 'requestFailed';
    if (this.#app.error === 'limited') this.#proofWaitUntil = performance.now() + reply.retryAfterMs;
  }
  #proofEnded(reply: ApiResult<unknown>) {
    if (reply.ok || reply.code !== 'email_code_ended' && reply.code !== 'email_code_invalid') return false;
    this.#forgetProof();
    this.#stage = 'ended';
    this.#app.error = 'connectCodeEnded';
    return true;
  }
  /** Makes the account, or signs in to it. Cloud uses the token up when the password is accepted. */
  async sendPassword() {
    const app = this.#app, proof = this.#proof, password = app.fields.password;
    // Nothing while Cloud has not said who is signed in here.
    const session = () => { const {state} = app.session; return state.kind === 'authenticated' ? {accountId: state.accountId} : state.kind === 'anonymous' ? {accountId: undefined} : undefined; };
    if (!proof) return;
    app.pending = true;
    app.draw();
    if (!session()) await app.session.check();
    if (proof !== this.#proof) return;
    const before = session();
    const reply = await this.#request<CodeSignIn>('/email-code/password', {token: proof, password, locale: app.locale, setupPairing: app.setupPairing});
    if (proof !== this.#proof) return;
    if (reply.ok) { await this.#accepted(reply.value); return; }
    const lost = reply.status === 0 || reply.status >= 500;
    if (lost || reply.code === 'email_code_ended') {
      // The lost reply may have signed this browser in. A browser can also repeat the call by itself, and then the used token is refused.
      await app.session.check({fresh: true});
      if (proof !== this.#proof) return;
      const now = session()?.accountId;
      if (before && now && now !== before.accountId) { await this.#accepted(); return; }
    }
    const checked = lost ? await this.#check(proof) : reply;
    if (proof !== this.#proof) return;
    app.pending = false;
    const refused = checked.ok ? reply : checked;
    if (refused.code === 'credentials_invalid') {
      app.error = 'connectPasswordRefused'; app.fields.password = '';
      // The address had no account when the page opened, so somebody has made one since.
      if (this.#stage === 'create') this.#stage = 'password';
    }
    else if (refused.code === 'password_compromised') app.errors.password = 'passwordCompromised';
    else if (refused.code !== 'pairing_expired' && !this.#proofEnded(refused)) this.#refuse(refused);
  }
  async #accepted(answer?: CodeSignIn) {
    const app = this.#app;
    this.#forgetProof();
    app.fields.password = '';
    await app.passwordAccepted(answer);
    this.#stage = undefined;
  }
  #forgetProof() { forgetEmailProof(); this.#proof = undefined; }
  async usePasskey() {
    const app = this.#app;
    await app.signInWithPasskey();
    if (app.passkeys.notice === 'passkeyCancelled') await focusControl(app.root, '#connect-passkey');
  }
  async usePassword(use = true) {
    const app = this.#app;
    this.#stage = use ? 'password' : 'choose';
    app.error = app.passkeys.error = app.passkeys.notice = undefined;
    app.errors = {};
    app.fields.password = '';
    app.draw();
    if (use) await this.#focusPassword(); else app.focusHeading();
  }
  /** Leaves for the first page of a waiting box, where any address can be used. The page keeps its own token: it still works if the browser stops leaving, and differs from the record if the browser brings the page back. */
  signInAfresh() {
    forgetEmailProof();
    this.#app.cross('/connect-box');
  }
  /** The session ended before a method was saved, so the sign-in shows again and starts afresh. */
  signInAgain(state: SessionState) {
    const app = this.#app;
    if (state.kind !== 'anonymous' || !app.setupPairing || !this.enrolling) return false;
    this.reset();
    history.replaceState({...history.state, setupEnrollment: undefined}, '');
    if (state.expired) app.notice = 'sessionExpired';
    app.fields.email = setupRecord()?.email ?? app.fields.email;
    return true;
  }
  title(): string {
    if (this.stage) return this.#app.copy[this.stage === 'create' ? 'connectCreateTitle' : this.stage === 'choose' || this.stage === 'password' ? 'connectKnownTitle' : 'pairSetupSignIn'];
    const {copy: c, factorCodes, authenticator} = this.#app;
    return factorCodes.length ? c.factorCodesTitle : authenticator.enrolment ? c.connectAppTitle : this.#bySignIn ? c.pairSetupSignIn : c.connectTitle;
  }
  tie(bySignIn = false) {
    this.#forgetProof();
    this.tied = true;
    this.#bySignIn = bySignIn;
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
    else if (keys.notice === 'passkeyCancelled') await focusControl(app.root, '#passkey-add');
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
    const result = await app.changeFactor(() => f.activate(app.setupPairing), answer => typeof answer === 'object');
    if (result && result !== 'reconcile') {
      this.tie();
      app.factorCodes = [...result.recoveryCodes ?? []];
      if (app.factorCodes.length) this.#show(); else await app.returnToSetup();
      return;
    }
    if (!current()) return;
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
    await this.#signInWithMethod(current);
  }
  async #signInWithMethod(current: () => boolean) {
    const app = this.#app;
    app.stopProvingFirstMethod();
    app.actionProof.challengeToken = undefined;
    app.actionProof.code = '';
    app.passkeys.error = app.authenticator.error = undefined;
    // The list brings the link to that sign-in.
    await app.passkeys.load();
    if (current()) app.focusHeading();
  }
  async emailCode() {
    const app = this.#app, current = app.sameView();
    await app.actionProof.email(app.locale);
    if (current()) await this.#afterCode(current);
  }
  async verifyCode() {
    const app = this.#app, p = app.actionProof, current = app.sameView();
    if (p.code.trim()) await app.proveWithCode('email');
    else { p.error = 'factorCodeRequired'; app.draw(); }
    if (current() && app.provingFirstMethod) await this.#afterCode(current);
  }
  async #afterCode(current: () => boolean) {
    const {root, actionProof: p} = this.#app, {error} = p;
    // Cloud refuses in the same words once another session has given the account a method.
    if (p.refused && error === 'actionProofUnavailable') {
      await p.load();
      if (!current()) return;
      if (!this.active) { await this.#signInWithMethod(current); return; }
      p.error ??= error;
      this.#app.draw();
    }
    if (!p.challengeToken || p.error && !this.codeError) { focusRedLine(root); return; }
    await focusControl(root, 'wt-input[name=actionProofCode]');
  }
  /** What the field of the emailed code says. */
  get codeError() {
    const p = this.#app.actionProof, {error} = p;
    return error === 'factorCodeRequired' ? error
      : error === 'factorCodeInvalid' || error === 'actionProofUnavailable' && p.challengeToken && p.refused ? 'connectCodeWrong' : undefined;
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
