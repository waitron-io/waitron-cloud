import {factRow, retrySecurityRead} from './page-parts.ts';
import {html, nothing} from 'lit';
import '@waitron-io/ui-core/components/wt-input';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-form-actions';
import type {PortalApp} from './app.ts';
import {formatRecentMinute} from '@waitron-io/ui-core';
import {formatDate, formatSentenceDate} from './dates.ts';

export function passkeySignInScreen(app: PortalApp, refusal: string) {
  const c = app.copy;
  return html`<div class="passkey-signin">
    <p class="separator"><span>${c.passkeys}</span></p>
    <label class="disclosure"><input type="checkbox" .checked=${app.passkeys.remember}
      ?disabled=${app.passkeys.pending} @change=${(event: Event) => {
        app.readFields(); app.passkeys.fence(); app.passkeys.setRemember((event.target as HTMLInputElement).checked); app.draw();
      }}> ${c.passkeyRemember}</label>
    ${app.passkeys.supported === false ? html`<p class="help" role="status">${c.passkeyUnsupported}</p>` : nothing}
    <wt-form-actions class="in-place" stacked .error=${refusal}><wt-button .disabled=${app.pending || app.passkeys.pending || !!app.passkeys.waiting} .loading=${app.passkeys.pending}
      @click=${() => {void app.signInWithPasskey();}}>${app.passkeys.pending ? c.wait : c.passkeySignIn}</wt-button></wt-form-actions>
  </div>`;
}

/** Which answers came when the window read them again. */
export interface SecurityRead {passkeys: boolean; app: boolean; transfers: boolean}

/** How the person will sign in without that passkey or app. Nothing unless both were read, as it could be untrue. */
function signInAfter({copy: c, passkeys, authenticator}: PortalApp, removed: {passkey: string} | 'app', read: SecurityRead) {
  if (!read.passkeys || !passkeys.listLoaded || !read.app) return undefined;
  const password = authenticator.status?.recoveryCodesRemaining ? `${c.signInPasswordLeft} ${c.signInCodesEnd}` : c.signInPasswordLeft;
  if (removed === 'app') return passkeys.passkeys.length ? c.signInPasskeyLeft : password;
  return passkeys.passkeys.some(({id}) => id !== removed.passkey) ? c.signInOtherPasskeys
    : authenticator.status?.active ? c.signInAppLeft : password;
}

/** What is true after removing one passkey, removing the app or replacing the recovery codes. */
export function afterSecurityChange(app: PortalApp, change: {passkey: string} | 'remove' | 'regenerate', read: SecurityRead | undefined) {
  const c = app.copy;
  return html`<div role="status">${!read ? html`<p>${c.wait}</p>` : [change !== 'regenerate' ? signInAfter(app, change === 'remove' ? 'app' : change, read) : read.app && app.authenticator.status?.recoveryCodesRemaining ? c.factorOldCodes : undefined,
    typeof change === 'string' ? c.factorWillSignOut : undefined, read.transfers && app.transfers.offerPending ? c.transferWillCancel : undefined]
    .map(sentence => sentence ? html`<p>${sentence}</p>` : nothing)}</div>`;
}

function removalName(app: PortalApp, id: string, question = false) {
  const keys = app.passkeys.passkeys, index = keys.findIndex(key => key.id === id);
  const key = keys[index], c = app.copy;
  if (!key) return '';
  if (!key.providerName) return c.passkeyUnnamed.replace('{number}', String(index + 1));
  const name = question ? c.passkeyNamed.replace('{name}', () => key.providerName!) : key.providerName;
  return keys.some(other => other.id !== id && other.providerName === key.providerName)
    ? name + c.passkeyAddedOn.replace('{date}', formatSentenceDate(key.createdAt, app.locale))
    : name;
}

export function passkeyAccountScreen(app: PortalApp) {
  const c = app.copy;
  const message = app.action?.request.name==='passkey-remove'&&app.action.error ? undefined : app.passkeys.error ?? app.passkeys.notice;
  const check = app.passkeys.error === 'passkeyDuplicate' || app.passkeys.error === 'passkeyRegistrationRefused' || app.passkeys.error === 'passkeyRemovalRefused'
    || ['passkeyRequestInterrupted', 'passkeyRequestSize', 'passkeyRequestFormat'].includes(app.passkeys.error ?? '');
  const addError = app.passkeys.addFailed && app.passkeys.error && app.passkeys.supported !== false
    ? app.passkeys.error === 'forbidden' ? c.staffHistoryUnverified : c[app.passkeys.error] : '';
  const retry = app.passkeys.loaded && !app.passkeys.listLoaded && !check;
  const add = app.passkeys.supported === false ? nothing : html`<wt-form-actions class="in-place" .error=${retry ? '' : addError}>
      <wt-button id="passkey-add" .disabled=${app.passkeys.actionPending || !!app.passkeys.waiting} .loading=${app.passkeys.actionPending}
        @click=${(event:Event) => {void app.addPasskey(event.currentTarget as HTMLElement);}}>${app.passkeys.actionPending ? c.wait : c.passkeyAdd}</wt-button>
    </wt-form-actions>`;
  const warning = app.passkeys.supported !== false && app.enrollmentCancelsTransfer ? html`<p>${c.passkeyTransferWarning}</p>` : nothing;
  const heading = html`<h3 id="passkeys-heading">${c.passkeys}</h3>`;
  const empty = app.passkeys.listLoaded && !app.passkeys.passkeys.length;
  return html`<section class="passkeys" aria-labelledby="passkeys-heading">
    ${app.enrollmentPage ? nothing : warning}
    ${app.enrollmentPage ? html`${heading}<p>${c.passkeyIntro}</p>`
      : factRow(app, undefined, heading, false, empty ? c.passkeyNone : nothing, undefined, add)}
    ${message && !check && (!retry || !app.passkeys.error) && !addError ? html`<p id="passkey-feedback" tabindex="-1" role=${app.passkeys.error ? 'alert' : 'status'}>${message==='forbidden'?c.staffHistoryUnverified:c[message]}</p>` : nothing}
    ${check ? html`<wt-form-actions class="in-place" .error=${message && !addError ? c[message] : ''}>
      <wt-button .disabled=${app.passkeys.pending || !!app.passkeys.waiting}
      @click=${() => {void app.refreshPasskeys();}}>${c.passkeyRefresh}</wt-button></wt-form-actions>` : nothing}
    ${app.enrollmentPage && empty ? html`<p>${c.passkeyEmptyMessage}</p>` : nothing}
    ${retry ? retrySecurityRead(c, app.passkeys) : nothing}
    ${app.passkeys.passkeys.length ? html`<ul class="passkey-list">${app.passkeys.passkeys.map((passkey, index) => {
      const name = passkey.providerName ?? c.passkeyUnnamed.replace('{number}', String(index + 1));
      const remove = html`<wt-button aria-label=${`${c.passkeyRemove} · ${removalName(app, passkey.id)}`} .disabled=${app.routeEntrySessionPending || app.passkeys.pending || !!app.passkeys.waiting}
          @click=${(event: Event) => {app.askRemovePasskey(passkey.id, () => removalName(app, passkey.id, true), event.currentTarget as HTMLElement);}}>${c.confirmRemove}</wt-button>`;
      const used = passkey.lastUsedAt
        ? html`<span>${c.passkeyLastUsed}</span> ${formatRecentMinute(passkey.lastUsedAt, app.locale)}`
        : c.passkeyNeverUsed;
      const details = html`<span>${c.passkeyCreated}</span> ${formatDate(passkey.createdAt, app.locale)} · ${used}`;
      return html`<li>${factRow(app, undefined, html`<strong>${name}</strong>`, false, details, undefined, remove)}</li>`;
    })}</ul>` : nothing}
    ${app.passkeys.supported === false ? html`<p class="help" role="status">${c.passkeyUnsupported}</p>` : nothing}
    ${app.enrollmentPage&&app.passkeys.passkeys.length&&app.authenticator.loaded&&!app.authenticator.status?.active?html`<p>${c.accountRecoveryHelp}</p>
      <p>${c.factorRemaining} ${app.authenticator.status?.recoveryCodesRemaining??0}</p>
      <wt-button .disabled=${app.passkeys.pending||app.authenticator.pending||!!app.authenticator.waiting} .loading=${app.authenticator.pending}
        @click=${(event:Event)=>{app.askFactor('regenerate',true,event.currentTarget as HTMLElement);}}>${c.factorRegenerate}</wt-button>`:nothing}
    ${app.enrollmentPage ? warning : nothing}
    ${app.enrollmentPage ? add : nothing}
  </section>`;
}
