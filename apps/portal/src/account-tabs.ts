import '@waitron-io/ui-core/components/wt-modal';
import {cooldown} from './page-parts.ts';
import {html} from 'lit';
import type {PortalApp} from './app.ts';
import {accountSecurityScreen} from './account-security-screen.ts';
import {alertScreen} from './alert-screen.ts';

export function accountTabs(app: PortalApp) {
  const c = app.copy;
  const visible = !app.action || app.action.hidden;
  const alerts = app.path === '/account/settings/alerts';
  const select = (showAlerts: boolean) => {
    app.path = showAlerts ? '/account/settings/alerts' : '/account/settings';
    history.replaceState(history.state, '', app.path);
    app.draw();
    app.root.querySelector<HTMLButtonElement>('.account-settings [aria-selected=true]')?.focus();
  };
  const tab = (id: string, label: string, selected: boolean, showAlerts: boolean) => html`
    <button type="button" role="tab" id=${id} aria-controls=${id + '-panel'}
      aria-selected=${String(selected)} tabindex=${selected ? 0 : -1}
      @click=${() => select(showAlerts)}>${label}</button>`;
  return html`<wt-modal class="account-settings" .size=${app.phoneLayout.matches ? 'wide' : 'compact'}
    .blockStart=${app.phoneLayout.matches ? undefined : 40} .fullScreen=${app.phoneLayout.matches} .heading=${c.accountSettings}
    .dismissible=${!app.awaitingFactorReply} .open=${visible} @wt-close=${() => { if (visible) app.closeAccountSettings(); }}>
    <div role="tablist" aria-label=${c.accountSettings} @keydown=${(event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      select(!alerts);
    }}>
      ${tab('sign-in-tab', c.signInTab, !alerts, false)}
      ${tab('alerts-tab', c.emailAlerts, alerts, true)}
    </div>
    <div role="tabpanel" id="sign-in-tab-panel" aria-labelledby="sign-in-tab" ?hidden=${alerts}>${accountSecurityScreen(app)}</div>
    <div role="tabpanel" id="alerts-tab-panel" aria-labelledby="alerts-tab" ?hidden=${!alerts}>${alertScreen(app)}</div>
    ${cooldown(c, app.waiting, false)}
    <wt-form-actions slot="footer">
      <wt-button .disabled=${app.awaitingFactorReply} @click=${() => app.closeAccountSettings()}>${c.close}</wt-button>
    </wt-form-actions>
  </wt-modal>`;
}
