import type {WtInput} from '@waitron-io/ui-core/components/wt-input';
import type {accountRequest, ApiResult} from './api.ts';
import type {PortalApp} from './app.ts';
import {changeSetupRecord, forgetEmailProof, setupRecord} from './links.ts';
import {focusRedLine} from './page-parts.ts';

export type SentCode = {token: string; expiresAt: string; resendInSeconds: number};

/** `/connect-box`: the address that a waiting box's emailed code goes to. */
export class ConnectEmailController {
  asking = false;
  /** The address that a code went to, while the page of that code shows. */
  sentTo = '';
  #token: string | undefined;
  #retryUntil = 0;
  /** An answer to an earlier page is dropped. */
  #opened = 0;
  readonly #app: PortalApp;
  readonly #request: typeof accountRequest;
  constructor(app: PortalApp, request: typeof accountRequest) { this.#app = app; this.#request = request; }
  /** Somebody is using an emailed code, so a session found meanwhile must not take the box. */
  get busy() { return this.asking || !!this.sentTo; }
  get waiting() { return Math.max(0, Math.ceil((this.#retryUntil - performance.now()) / 1000)); }
  open() {
    const app = this.#app, record = app.path === '/connect-box' && app.setupPairing ? setupRecord() : undefined;
    this.#opened++;
    this.asking = false;
    this.#token = record?.token;
    this.sentTo = record?.token && record.step && record.email || '';
  }
  /** What stands in the field is there again after a reload, and on the box's other pages. */
  keepAddress() { if (this.#app.path === '/connect-box') changeSetupRecord({email: this.#app.fields.email}); }
  async ask() {
    const app = this.#app, {email} = app.fields, {locale, setupPairing} = app, opened = this.#opened;
    if (app.requiresTurnstile && !app.turnstileToken) { app.draw(); return; }
    const {turnstileToken} = app;
    app.turnstileToken = '';
    this.keepAddress();
    app.pending = this.asking = true;
    app.draw();
    const reply = await this.#request<SentCode>('/email-code/request', {email, locale, setupPairing,
      ...(this.#token && {token: this.#token}), ...(turnstileToken && {turnstileToken})});
    if (opened !== this.#opened) return;
    app.pending = this.asking = false;
    if (reply.ok) {
      const {token, resendInSeconds} = reply.value;
      this.#token = token;
      this.sentTo = email;
      changeSetupRecord({email, token, step: 'code', resendAt: Date.now() + resendInSeconds * 1000});
    } else this.#refuse(reply);
    app.draw();
    if (app.error) focusRedLine(app.root); else app.focusHeading();
  }
  #refuse({status, code, retryAfterMs}: Extract<ApiResult<unknown>, {ok: false}>) {
    // An ended request already takes the page back to the box.
    if (code === 'pairing_expired') return;
    this.#app.error = code === 'browser_check_failed' ? 'browserCheckFailed' : code === 'signup_rate_limited' ? 'signupConnectionLimited'
      : code === 'email_code_limited' ? 'connectCodesLimited' : code === 'pairing_unavailable' ? 'connectTaken'
      : code === 'rate_limited' ? 'limited'
      // Something in front of Cloud refused it.
      : status === 403 && code === 'unexpected_response' ? 'connectCodesUnavailable' : 'requestFailed';
    if (code === 'rate_limited') this.#retryUntil = performance.now() + retryAfterMs;
  }
  /** Back to the address. The token goes along with the next request, unless its code was already entered. */
  changeAddress() {
    const app = this.#app;
    if (setupRecord()?.step === 'proved') { forgetEmailProof(); this.#token = undefined; }
    else changeSetupRecord({step: undefined});
    this.sentTo = '';
    app.error = undefined;
    app.draw();
    void this.focus();
  }
  /** The first empty field, otherwise the heading. */
  async focus() {
    const app = this.#app, field = app.fields.email || this.sentTo ? null : app.root.querySelector<WtInput>('wt-input[name=email]');
    await field?.updateComplete;
    if (field) field.focus(); else app.focusHeading();
  }
}
