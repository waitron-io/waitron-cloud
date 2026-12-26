import {html, nothing, type TemplateResult} from 'lit';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-form-actions';
import type {PortalApp} from './app.ts';
import {passkeyRefusal} from './connect-screen.ts';
import {setupRecord} from './links.ts';
import {retryBrowserCheck} from './page-parts.ts';

/** A sentence whose {value} is bold. */
const naming = (sentence: string, value: string) => {
  const [before, after] = sentence.split('{value}');
  return html`${before}<strong>${value}</strong>${after}`;
};
export function connectEmailScreen(app: PortalApp, redLine: () => string, email: () => TemplateResult, check: () => TemplateResult | typeof nothing) {
  const c = app.copy, flow = app.connectEmail, keys = app.passkeys, busy = app.pending || keys.pending;
  if (flow.sentTo) return html`<p class="connect-email">${naming(c.connectCodeSent, flow.sentTo)}</p>
    <nav class="connect-ways"><button type="button" class="text-button" @click=${() => flow.changeAddress()}>${c.changeEmail}</button></nav>`;
  const {box} = setupRecord() ?? {};
  return html`${box ? html`<p class="connect-box-name">${naming(c.connectBox, box)}</p>` : nothing}${email()}${check()}
    <wt-form-actions class="in-place" .error=${redLine()}>${app.error === 'browserCheckFailed' ? retryBrowserCheck(app, true) : nothing}<wt-button id="submit" variant="primary"
      .disabled=${busy || !!app.waiting || app.requiresTurnstile && !app.turnstileToken} .loading=${flow.asking} @click=${() => { void app.submit(); }}>${c.continue}</wt-button></wt-form-actions>
    <p class="separator"><span>${c.connectHaveAccount}</span></p>
    ${keys.notice === 'passkeyCancelled' ? html`<p role="status">${c.passkeyCancelled}</p>` : nothing}
    <wt-form-actions class="in-place" stacked .error=${passkeyRefusal(app)}>
      ${keys.supported === false ? nothing : html`<wt-button id="connect-passkey" variant="secondary" .disabled=${busy || !!app.tieWaiting} .loading=${keys.pending} @click=${() => { void app.connect.usePasskey(); }}>${c.passkeySignIn}</wt-button>`}
      <wt-button variant="secondary" .disabled=${busy} @click=${() => app.cross('/login')}>${c.connectUsePassword}</wt-button>
    </wt-form-actions>`;
}
