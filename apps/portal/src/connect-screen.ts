import {html, nothing} from 'lit';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-form-actions';
import '@waitron-io/ui-core/components/wt-input';
import '@waitron-io/ui-core/components/wt-spinner';
import {accountActionProofScreen} from './account-action-proof-screen.ts';
import type {PortalApp} from './app.ts';
import {confirmationField, factorQrCode} from './authenticator-screen.ts';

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
  if (flow.tied) {
    // Only an app whose reply was lost, and its codes with it, has been read back as on.
    const appOn = f.status?.active;
    return html`${appOn ? html`<p role="status">${c.factorOn}</p><p>${c.factorRecoveryHelp}</p>`
      : keys.notice ? html`<p role="status">${c[keys.notice]}</p>` : nothing}
      <wt-form-actions class="in-place" stacked .error=${refusal()}>${button(appOn ? c.continue : c.retry, () => app.returnToSetup(), {primary: true, loading: app.pending})}</wt-form-actions>${cancel}`;
  }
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
