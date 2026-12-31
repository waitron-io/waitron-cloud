import {html, nothing, render} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-card';
import '@waitron-io/ui-core/components/wt-form-actions';
import '@waitron-io/ui-core/components/wt-input';
import '@waitron-io/ui-core/components/wt-textarea';
import {validEmail} from './email.ts';
import {captureLink, captureSetupPairingLink, keepSetupLocale} from './links.ts';
import {chooseLocale, translations, type Copy, type Locale} from './locale.ts';
import {browserCheck, cooldown, focusRedLine, footLinks, pageHeader, retryBrowserCheck, type CheckedPage, type PublicForm} from './page-parts.ts';

const blank = () => ({address: '', explanation: '', name: '', email: '', message: '', childAbuse: false, goodFaith: false});
type Fields = ReturnType<typeof blank>;
type Text = {[Key in keyof Copy]: Copy[Key] extends string ? Key : never}[keyof Copy];
type Tick = 'childAbuse' | 'goodFaith';
type TextField = Exclude<keyof Fields, Tick>;
const companyLines = {name: 'companyName', address: 'companyAddress', taxNumber: 'companyTaxNumber', registerEntry: 'companyRegisterEntry'} as const;
type ContactDetails = {email: string; company?: Record<keyof typeof companyLines, string>};

/** The server refuses these characters in a one-line field. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '');
/** Runs before the field reads its box, so a break that was typed or pasted never reaches the page. */
const keepOneLine = {capture: true, handleEvent(event: Event) {
  const box = event.composedPath()[0] as HTMLTextAreaElement, text = oneLine(box.value);
  if (text === box.value) return;
  const cursor = oneLine(box.value.slice(0, box.selectionStart)).length;
  box.value = text;
  box.setSelectionRange(cursor, cursor);
}};

/** /report and /contact, for anyone: no session, and no request before Send. */
export class PublicFormPage implements CheckedPage {
  readonly turnstileSiteKey = document.querySelector<HTMLMetaElement>('meta[name="turnstile-site-key"]')?.content;
  turnstileToken = '';
  turnstileUnavailable = false;
  locale: Locale;
  readonly #root: HTMLElement;
  readonly #form: PublicForm;
  #fields = blank();
  #tried = false;
  #pending = false;
  #error: Text | undefined;
  #sent: {emailed: boolean; menuUrl?: string} | undefined;
  #retryAt = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, form: PublicForm) {
    this.#root = root;
    this.#form = form;
    const url = new URL(location.href);
    this.#fields.address = oneLine(new URLSearchParams(url.hash.slice(1)).get('menu') ?? '').slice(0, 2000);
    const link = captureLink(url, path => history.replaceState(null, '', path));
    // The waiting box stays, as on the page for a forgotten password.
    captureSetupPairingLink(url);
    let saved: string | null = null;
    try { saved = localStorage.getItem('cloud.locale'); } catch { /* Storage is optional. */ }
    this.locale = link.locale ?? chooseLocale(saved, navigator.languages);
    this.draw();
  }
  get copy(): Copy { return translations[this.locale]; }
  get showTurnstile() { return !!this.turnstileSiteKey && !this.#pending && !this.#waiting; }
  get #waiting() { return Math.max(0, Math.ceil((this.#retryAt - performance.now()) / 1000)); }

  setLocale(locale: Locale) {
    this.turnstileToken = '';
    this.turnstileUnavailable = false;
    if (this.#error === 'browserCheckFailed') this.#error = undefined;
    this.locale = locale;
    keepSetupLocale();
    try { localStorage.setItem('cloud.locale', locale); } catch { /* The current tab still changes language. */ }
    this.draw();
  }
  checkResult(token: string | null) {
    const focusWasInCheck = token === null && this.#root.querySelector('turnstile-widget')?.contains(document.activeElement);
    this.turnstileToken = token ?? '';
    if (token === null) { this.turnstileUnavailable = true; this.#error = 'browserCheckFailed'; }
    this.draw();
    if (focusWasInCheck) focusRedLine(this.#root);
  }
  retryTurnstile() {
    this.turnstileUnavailable = false;
    this.#error = undefined;
    this.draw();
    this.#root.querySelector<HTMLElement>('turnstile-widget')?.focus();
  }

  /** In the order the fields stand on the page. */
  get #errors(): Partial<Record<keyof Fields, Text>> {
    if (!this.#tried) return {};
    const f = this.#fields, report = this.#form === 'report', email = oneLine(f.email).trim();
    return {
      ...(report && !f.address.trim() && {address: 'reportAddressRequired'}),
      ...(report && !f.explanation.trim() && {explanation: 'reportExplanationRequired'}),
      ...(!report && !f.message.trim() && {message: 'contactMessageRequired'}),
      ...(report && !f.childAbuse && !oneLine(f.name).trim() && {name: 'reportNameRequired'}),
      ...((email || !f.childAbuse) && !validEmail(email) && {email: 'emailError'}),
      ...(report && !f.goodFaith && {goodFaith: 'reportGoodFaithRequired'}),
    };
  }

  async #submit() {
    if (this.#pending || this.#waiting) return;
    this.#tried = true;
    this.#error = undefined;
    this.draw();
    const [invalid] = Object.keys(this.#errors);
    if (invalid) { this.#root.querySelector<HTMLElement>(`[name=${invalid}]`)?.focus(); return; }
    if (this.turnstileSiteKey && !this.turnstileToken) return;
    const {address, explanation, name, email, message, childAbuse, goodFaith} = this.#fields, from = oneLine(email).trim();
    const body = {
      ...(this.#form === 'report' ? {address: address.trim(), explanation, childAbuse, goodFaith, name: oneLine(name).trim() || undefined} : {message}),
      email: from || undefined, locale: this.locale, turnstileToken: this.turnstileToken || undefined,
    };
    this.turnstileToken = '';
    this.#pending = true;
    this.draw();
    let status = 0, retryAfter: string | null = null, reply: {status?: unknown; error?: unknown; menuUrl?: unknown} | null = null;
    try {
      const response = await fetch(`/api/${this.#form}`, {method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body), signal: AbortSignal.timeout(15_000)});
      status = response.status;
      retryAfter = response.headers.get('retry-after');
      reply = await response.json();
    } catch { /* No answer, or not ours: the send failed. */ }
    this.#pending = false;
    if (status === 202 && reply?.status === 'accepted') {
      const menuUrl = typeof reply.menuUrl === 'string' && URL.parse(reply.menuUrl)?.protocol === 'https:' ? reply.menuUrl : undefined;
      this.#sent = {emailed: !!from, menuUrl};
      this.#fields = blank();
    } else if (reply?.error === 'rate_limited') {
      this.#error = 'limited';
      this.#retryAt = performance.now() + (Number(retryAfter) * 1000 || 0);
    } else this.#error = reply?.error === 'browser_check_failed' ? 'browserCheckFailed' : 'requestFailed';
    this.draw();
    if (this.#sent) this.#root.querySelector('h1')?.focus(); else focusRedLine(this.#root);
  }

  draw() {
    const c = this.copy, title = c[`${this.#form}${this.#sent ? 'Sent' : 'Title'}` as const];
    document.documentElement.lang = this.locale;
    document.title = `${title} · Waitron Cloud`;
    render(html`${pageHeader(this)}<main id="content"><wt-card><h1 tabindex="-1">${title}</h1>
      ${this.#sent ? this.#sentText(this.#sent) : this.#form === 'report' ? this.#report() : this.#contact()}</wt-card></main>${footLinks(this, this.#form)}`, this.#root);
    clearTimeout(this.#timer);
    if (this.#waiting) this.#timer = setTimeout(() => this.draw(), 1000);
  }
  #sentText({emailed, menuUrl}: {emailed: boolean; menuUrl?: string}) {
    const c = this.copy;
    return this.#form === 'contact' ? nothing : html`<p>${emailed ? c.reportSentEmail : c.reportSentAnonymous}</p>
      ${menuUrl ? html`<a class="tap-link" href=${menuUrl}>${c.reportBack}</a>` : nothing}`;
  }
  #report() {
    const c = this.copy, required = !this.#fields.childAbuse;
    return html`<p>${c.reportIntro}</p>${this.#formOf(c.reportPrivacy, html`
      <wt-textarea name="address" .label=${c.reportAddress} .value=${this.#fields.address} .rows=${1} .autogrow=${true} .maxlength=${2000} .spellcheck=${false} autocapitalize="none"
        .required=${true} .disabled=${this.#pending} .error=${this.#message('address')} @input=${keepOneLine} @wt-change=${this.#changed('address')}></wt-textarea>
      ${this.#longText('explanation', c.reportExplanation)}
      ${this.#tick('childAbuse', c.reportChildAbuse, c.reportChildAbuseHelp)}
      ${this.#input('name', c.reportName, 'text', required)}${this.#input('email', c.email, 'email', required)}
      ${this.#tick('goodFaith', c.reportGoodFaith)}`)}`;
  }
  #contact() {
    const c = this.copy, {email, company} = JSON.parse(document.querySelector<HTMLMetaElement>('meta[name="contact-details"]')!.content) as ContactDetails;
    return html`<p>${c.contactIntro}</p><p class="contact-email"><a class="tap-link" href=${`mailto:${email}`}>${email}</a></p><p>${c.contactLanguages}</p>
      <section class="operator-section"><h2>${c.contactSend}</h2>
        ${this.#formOf(c.contactPrivacy, html`${this.#longText('message', c.contactMessage)}${this.#input('email', c.email, 'email', true)}`)}</section>
      <section class="operator-section"><h2>${c.companyDetails}</h2><p class="company">
        ${(Object.keys(companyLines) as (keyof typeof companyLines)[]).map(key => html`<span>${company?.[key] ?? c[companyLines[key]]}</span>`)}</p></section>`;
  }
  #formOf(privacy: string, fields: unknown) {
    const c = this.copy, invalid = Object.keys(this.#errors).length;
    const error = this.#error ?? (this.showTurnstile && this.turnstileUnavailable ? 'browserCheckFailed' : undefined);
    const count = this.#form === 'report' && invalid ? invalid === 1 ? c.oneFieldInvalid : c.fieldsInvalid.replace('{count}', String(invalid)) : '';
    const checkFailed = !count && error === 'browserCheckFailed';
    return html`<form class="public-form" novalidate @submit=${(event: Event) => event.preventDefault()}
        @keydown=${(event: KeyboardEvent) => submitOnEnter(event, this.#root.querySelector('#submit'))}>
      ${fields}<p class="help">${privacy}</p>${browserCheck(this, this.#form, checkFailed)}
      <wt-form-actions .error=${count || (error ? c[error] : '')}>${checkFailed ? retryBrowserCheck(this, true) : nothing}
        <wt-button variant="primary" id="submit" .disabled=${!!invalid || !!this.#waiting || this.#pending || (!!this.turnstileSiteKey && !this.turnstileToken)}
          .loading=${this.#pending} @click=${() => { void this.#submit(); }}>${this.#pending ? c.wait : c.send}</wt-button></wt-form-actions>
      ${cooldown(c, this.#waiting, true)}</form>`;
  }
  #message(name: keyof Fields) { const error = this.#errors[name]; return error ? this.copy[error] : ''; }
  #changed(name: TextField) { return (event: CustomEvent<{value: string}>) => { this.#fields[name] = event.detail.value; this.draw(); }; }
  #longText(name: 'explanation' | 'message', label: string) {
    return html`<wt-textarea name=${name} .label=${label} .value=${this.#fields[name]} .rows=${4} .maxlength=${5000} .required=${true}
      .disabled=${this.#pending} .error=${this.#message(name)} @wt-change=${this.#changed(name)}></wt-textarea>`;
  }
  #input(name: 'name' | 'email', label: string, type: string, required: boolean) {
    return html`<wt-input name=${name} .label=${label} .value=${this.#fields[name]} .type=${type} .autocomplete=${name} .maxlength=${name === 'name' ? 200 : 254} .required=${required}
      .disabled=${this.#pending} .error=${this.#message(name)} @wt-change=${this.#changed(name)}></wt-input>`;
  }
  #tick(name: Tick, label: string, help = '') {
    const error = this.#message(name), detail = error || help;
    return html`<div class="tick"><label><input type="checkbox" name=${name} .checked=${this.#fields[name]} ?disabled=${this.#pending} ?required=${name === 'goodFaith'}
        aria-invalid=${error ? 'true' : nothing} aria-describedby=${detail ? `${name}-detail` : nothing}
        @change=${(event: Event) => { this.#fields[name] = (event.target as HTMLInputElement).checked; this.draw(); }}>
      <span>${label}${name === 'goodFaith' ? html`<span class="star" aria-hidden="true">*</span>` : nothing}</span></label>
      ${detail ? html`<p id=${`${name}-detail`} class=${error ? 'error' : nothing}>${detail}</p>` : nothing}</div>`;
  }
}
