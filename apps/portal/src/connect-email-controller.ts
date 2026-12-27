import type {accountRequest, ApiResult} from './api.ts';
import type {PortalApp} from './app.ts';
import {normaliseCode, validCode} from './authenticator-controller.ts';
import {changeSetupRecord, forgetEmailProof, setupRecord} from './links.ts';
import {focusControl, focusRedLine} from './page-parts.ts';

type SentCode = {token: string; expiresAt: string; resendInSeconds: number};
const secondsTo = (deadline: number) => Math.max(0, Math.ceil((deadline - performance.now()) / 1000));

/** `/connect-box`: the address that a waiting box's emailed code goes to, and the code itself. */
export class ConnectEmailController {
  asking = false;
  /** The box's name, when its link gave one. */
  box: string | undefined;
  /** The address that a code went to, while the page of that code shows. */
  sentTo = '';
  code = '';
  codeError: 'factorCodeRequired' | 'connectCodeWrong' | undefined;
  checking = false;
  /** Another code was asked for on the code's page, where the browser check may go first. */
  resending = false;
  sentAgain = false;
  #token: string | undefined;
  /** Cloud limits asking for a code and checking one separately. */
  #askFrom = 0;
  #checkFrom = 0;
  #resendFrom = 0;
  /** An answer to an earlier page is dropped. */
  #opened = 0;
  readonly #app: PortalApp;
  readonly #request: typeof accountRequest;
  constructor(app: PortalApp, request: typeof accountRequest) { this.#app = app; this.#request = request; }
  /** Somebody is using an emailed code, so a session found meanwhile must not take the box. */
  get busy() { return this.asking || !!this.sentTo; }
  /** The wait of the page's own button. */
  get waiting() { return secondsTo(this.sentTo ? this.#checkFrom : this.#askFrom); }
  get resendWaiting() { return this.sentTo ? secondsTo(Math.max(this.#resendFrom, this.#askFrom)) : 0; }
  open() {
    const app = this.#app, kept = app.setupPairing ? setupRecord() : undefined, record = app.path === '/connect-box' ? kept : undefined;
    this.#opened++;
    this.asking = this.checking = false;
    this.#emptyCode();
    this.box = kept?.box;
    this.#token = record?.token;
    this.sentTo = record?.token && record.step && record.email || '';
    this.#resendFrom = performance.now() + (record?.resendAt ?? 0) - Date.now();
  }
  #emptyCode() { this.code = ''; this.codeError = undefined; this.resending = this.sentAgain = false; }
  /** A valid address in the field is there again after a reload, and on the box's other pages. */
  keepAddress() {
    const {path, connect, fields: {email}} = this.#app;
    if (path === '/connect-box') changeSetupRecord({email});
    // Whoever goes on with a password has left the page of the code, which was for the address before.
    else if (connect.passwordPage) changeSetupRecord({email, step: undefined});
  }
  async ask() {
    const app = this.#app, again = !!this.sentTo, email = this.sentTo || app.fields.email, {locale, setupPairing} = app, opened = this.#opened;
    if (app.requiresTurnstile && !app.turnstileToken) { app.draw(); return; }
    const {turnstileToken} = app;
    app.turnstileToken = '';
    this.keepAddress();
    app.pending = this.asking = true;
    app.draw();
    const reply = await this.#request<SentCode>('/email-code/request', {email, locale, setupPairing,
      ...(this.#token && {token: this.#token}), ...(turnstileToken && {turnstileToken})});
    if (opened !== this.#opened) return;
    app.pending = this.asking = this.resending = false;
    if (reply.ok) {
      const {token, resendInSeconds} = reply.value;
      // Cloud sends the same code again while it lasts, so what somebody is typing may still be right.
      if (this.codeError || token !== this.#token) this.#emptyCode();
      this.#token = token;
      this.sentTo = email;
      this.sentAgain = again;
      this.#resendFrom = performance.now() + resendInSeconds * 1000;
      changeSetupRecord({email, token, step: 'code', resendAt: Date.now() + resendInSeconds * 1000});
    } else this.#refuse(reply, true);
    const typing = again && app.root.querySelector('wt-input:focus-within');
    app.draw();
    if (typing) return;
    if (app.error) focusRedLine(app.root); else await this.focus();
  }
  /** The browser check, where Cloud wants one, shows only from this press on, and the code goes once it passes. */
  async resend() {
    const app = this.#app, held = () => app.pending || this.resending || !!this.resendWaiting;
    const checkFailed = app.error === 'browserCheckFailed';
    if (held() || !await app.setupLive() || held()) return;
    app.error = undefined;
    app.turnstileUnavailable = this.sentAgain = false;
    this.resending = true;
    // Only a full load brings Cloudflare's key to a page without it.
    if (app.requiresTurnstile && !app.turnstileSiteKey) {
      if (checkFailed) { app.retryTurnstile(); return; }
      app.checkResult(null);
      focusRedLine(app.root);
      return;
    }
    await this.ask();
    app.root.querySelector<HTMLElement>('turnstile-widget')?.focus();
  }
  async check() {
    const app = this.#app, code = normaliseCode(this.code), opened = this.#opened;
    // Somebody who goes on with the code they have no longer waits for another.
    this.resending = app.turnstileUnavailable = false;
    app.turnstileToken = '';
    this.codeError = !code ? 'factorCodeRequired' : validCode(code, 'totp') ? undefined : 'connectCodeWrong';
    if (!this.codeError) {
      app.pending = this.checking = true;
      app.draw();
      const reply = await this.#request('/email-code/check', {token: this.#token, code, setupPairing: app.setupPairing});
      if (opened !== this.#opened) return;
      app.pending = this.checking = false;
      if (reply.ok) { changeSetupRecord({step: 'proved'}); app.cross('/login'); return; }
      if (reply.code === 'email_code_invalid' || reply.code === 'email_code_ended') this.codeError = 'connectCodeWrong';
      else this.#refuse(reply, false);
    }
    app.draw();
    if (this.codeError) await this.#focusField('emailedCode'); else if (app.error) focusRedLine(app.root);
  }
  #refuse({status, code, retryAfterMs}: Extract<ApiResult<unknown>, {ok: false}>, asking: boolean) {
    // An ended request already takes the page back to the box.
    if (code === 'pairing_expired') return;
    this.#app.error = code === 'browser_check_failed' ? 'browserCheckFailed' : code === 'signup_rate_limited' ? 'connectConnectionLimited'
      : code === 'email_code_limited' ? 'connectCodesLimited' : code === 'pairing_unavailable' ? 'connectTaken'
      : status === 429 ? 'limited'
      // Something in front of Cloud refused it.
      : asking && status === 403 && code === 'unexpected_response' ? 'connectCodesUnavailable' : 'requestFailed';
    if (this.#app.error !== 'limited') return;
    const from = performance.now() + retryAfterMs;
    if (asking) this.#askFrom = from; else this.#checkFrom = from;
  }
  /** Back to the address. The token goes along with the next request, unless its code was already entered. */
  changeAddress() {
    const app = this.#app;
    if (setupRecord()?.step === 'proved') { forgetEmailProof(); this.#token = undefined; }
    else changeSetupRecord({step: undefined});
    this.sentTo = '';
    this.#emptyCode();
    app.error = undefined;
    app.turnstileUnavailable = false;
    app.turnstileToken = '';
    app.draw();
    void this.focus();
  }
  #focusField(name: string) { return focusControl(this.#app.root, `wt-input[name=${name}]`); }
  /** The first empty field, otherwise the heading. */
  async focus() {
    const {fields, root, connect} = this.#app, name = this.sentTo ? 'emailedCode' : connect.passwordPage && fields.email ? 'password' : 'email';
    const value = this.sentTo ? this.code : fields[name as keyof typeof fields];
    if (!value && root.querySelector(`wt-input[name=${name}]`)) await this.#focusField(name); else this.#app.focusHeading();
  }
}
