import {html, nothing, type LitElement} from 'lit';
import {keyed} from 'lit/directives/keyed.js';
import type {WtFormActions} from '@waitron-io/ui-core/components/wt-form-actions';
import '@waitron-io/ui-core/components/wt-icon';
import '@waitron-io/ui-core/components/wt-lozenge';
import './turnstile-widget.ts';
import {cloudLogo} from './cloud-logo.ts';
import type {PortalApp} from './app.ts';
import type {Copy, Locale} from './locale.ts';

export function factRow(app:PortalApp,href:string|undefined,label:string|ReturnType<typeof html>,trouble:boolean,value:unknown,description?:string,action:unknown=nothing){
 const words=html`<span class="fact-words"><span class="fact-label">${label}</span> <span class="fact-value">${trouble?html`<dashboard-status-dot tone="warning"></dashboard-status-dot>`:nothing}${value}</span></span>`;
 return href?html`<a class="venue-fact" href=${href} aria-description=${description??nothing} @click=${(event:MouseEvent)=>app.follow(event,href)}>${words}<wt-icon name="chevron-right"></wt-icon></a>`
  :html`<div class="venue-fact">${words}${action}</div>`;
}

export function pageHeader(page: {copy: Copy; locale: Locale; setLocale(locale: Locale): void}, follow?: (event: MouseEvent) => void, account?: {signedIn: boolean; checking: boolean; business?: string | undefined; person: ReturnType<typeof html>; actions: ReturnType<typeof html>; refresh(): void}) {
  const c = page.copy;
  const language = html`<label class="language">${c.language}<select aria-label=${c.language} .value=${page.locale}
      @change=${(event: Event) => page.setLocale((event.target as HTMLSelectElement).value as Locale)}><option value="en">English</option><option value="es">Español</option></select></label>`;
  return html`<a class="skip-link tap-link" href="#content" @click=${(event: MouseEvent) => {
    event.preventDefault();
    document.querySelector<HTMLElement>('#account-nav:popover-open')?.hidePopover();
    document.querySelector<HTMLElement>('main h1')?.focus();
  }}>${c.skipContent}</a><header class=${account ? 'account-bar' : nothing}><a class="brand" href="/" @click=${follow}>${cloudLogo}</a>
    ${account?.signedIn ? html`<button class="phone-menu" popovertarget="account-nav" aria-label=${c.menu}><wt-icon name="hamburger"></wt-icon></button>
      <span class="business">${account.business}</span>` : nothing}
    ${account?.checking ? nothing : !account?.signedIn ? language : html`
      <button class="account-toggle" popovertarget="account-menu" aria-label=${c.accountMenu}><wt-icon name="account-person" size="lg"></wt-icon></button>
      <div id="account-menu" popover="auto" @toggle=${account.refresh}>${account.person}${language}${account.actions}</div>`}
  </header>`;

}

const publicForms = {report: 'reportTitle', contact: 'contactTitle'} as const;
export type PublicForm = keyof typeof publicForms;
/** The server marks each document with the public forms it serves. */
export function footLinks({copy, locale}: {copy: Copy; locale: Locale}, current?: PublicForm) {
  const served = (Object.keys(publicForms) as PublicForm[]).filter(form => form !== current && document.querySelector(`meta[name="${form}-page"]`));
  return served.length ? html`<footer>${served.map(form => html`<a href=${`/${form}#lang=${locale}`}>${copy[publicForms[form]]}</a>`)}</footer>` : nothing;
}

export interface CheckedPage {
  copy: Copy; locale: Locale; showTurnstile: boolean; turnstileUnavailable: boolean; turnstileSiteKey?: string; turnstileToken: string;
  checkResult(token: string | null): void; retryTurnstile(): void;
}
export function retryBrowserCheck(page: CheckedPage, failed: boolean) {
  return html`<button type="button" slot=${failed ? 'start' : nothing} class="text-button" @click=${() => page.retryTurnstile()}>${page.copy.retry}</button>`;
}
/** When the red line reports the failed check, the button to try again stands in its row instead. */
export function browserCheck(page: CheckedPage, action: string, failed: boolean) {
  if (!page.showTurnstile) return nothing;
  const c = page.copy;
  let control;
  if (failed) control = nothing;
  else if (page.turnstileUnavailable || !page.turnstileSiteKey) control = retryBrowserCheck(page, failed);
  else control = html`${keyed(page.locale, html`<turnstile-widget tabindex="-1" role="group" aria-label=${c.browserCheckLabel}
      .siteKey=${page.turnstileSiteKey} .locale=${page.locale} .action=${action}
      @check-result=${(event: CustomEvent<string | null>) => page.checkResult(event.detail)}></turnstile-widget>`)}
    ${page.turnstileToken ? nothing : html`<p class="help" role="status">${c.browserChecking}</p>`}`;
  return html`
    <p class="help">${c.browserCheckNotice} <a href="https://www.cloudflare.com/turnstile-privacy-policy/" target="_blank" rel="noopener noreferrer">${c.browserCheckPrivacy}</a></p>
    ${control}`;
}

export function cooldown(c: Copy, seconds: number, inMinutes: boolean) {
  if (!seconds) return nothing;
  const minutes = inMinutes && seconds >= 60 ? Math.ceil(seconds / 60) : 0;
  return html`<p class="help" role="status">${c.cooldown} ${minutes ? `${minutes} ${minutes === 1 ? c.minute : c.minutes}` : `${seconds} ${seconds === 1 ? c.second : c.seconds}`}</p>`;
}

/** A control that was just drawn or switched on takes the focus only after its own update. */
export async function focusControl(root: HTMLElement, selector: string) {
  const control = root.querySelector<LitElement>(selector);
  await control?.updateComplete;
  control?.focus();
}
export function redLineTarget(row: WtFormActions | null | undefined) {
  const line = row?.renderRoot.querySelector<HTMLElement>('[data-error]');
  if (line) line.tabIndex = -1;
  return line;
}
export function focusRedLine(root: HTMLElement, showButtons = false) {
  queueMicrotask(async () => {
    const row = root.closest<WtFormActions>('wt-form-actions') ?? [...root.querySelectorAll<WtFormActions>('wt-form-actions')].find(actions => actions.error);
    await row?.updateComplete;
    const active = document.activeElement;
    if (root.id !== 'portal' && row && active && active !== document.body && !row.contains(active)) return;
    const line = redLineTarget(row);
    line?.focus();
    if (line && showButtons) row?.scrollIntoView({block: 'nearest'});
  });
}

/** For a test or preparation venue only. An ordinary venue has no mark. */
export function venueMark(c: Copy, preparation: boolean | undefined) {
  return html`<wt-lozenge tone="neutral">${preparation ? c.snapshotPractice : c.pairTest}</wt-lozenge>`;
}

export function enrollmentError(app:import('./app.ts').PortalApp) {
  return html`<span>${app.copy.pairEnrollment}</span> <a href="/account/settings" @click=${(event:MouseEvent)=>app.openAccountSecurity(event)}>${app.copy.accountSettings}</a>`;
}

export function retrySecurityRead(c: Copy, method: {
  pending: boolean; waiting: number; error?: keyof Copy; load(): Promise<void>;
}) {
  const error = method.error;
  return html`<wt-form-actions class="in-place" .error=${error === 'forbidden' ? c.staffHistoryUnverified : error ? c[error] : ''}>
    <wt-button .disabled=${method.pending || !!method.waiting} @click=${async (event: Event) => {
      const section = (event.currentTarget as HTMLElement).closest('section');
      await method.load();
      if (section?.isConnected && method.error) focusRedLine(section);
    }}>${c.retry}</wt-button>
  </wt-form-actions>`;
}

export async function copyText(value: string) {
  try { await navigator.clipboard.writeText(value); return 'venueDnsCopied' as const; }
  catch { return 'connectCopyFailed' as const; }
}

export function dnsFields(c: Copy, record: {name: string; value: string}, disabled: boolean) {
  const copy = async (event: Event, value: string) => {
    const feedback = (event.currentTarget as HTMLElement).closest('.remote-confirmation, section')?.querySelector('.venue-dns-feedback');
    const result = await copyText(value);
    if (feedback?.isConnected) feedback.textContent = c[result];
  };
  return html`
   <dt>${c.remoteRecordName}</dt><dd><span>${record.name}</span> <wt-button .disabled=${disabled} @click=${(event:Event)=>void copy(event,record.name)}>${c.venueDnsCopyName}</wt-button></dd>
   <dt>${c.remoteRecordValue}</dt><dd><span>${record.value}</span> <wt-button .disabled=${disabled} @click=${(event:Event)=>void copy(event,record.value)}>${c.venueDnsCopyTarget}</wt-button></dd>
  `;
}
