import '@waitron-io/ui-core/components/wt-modal';
import {openAction} from './action-window.ts';
import {cooldown,focusRedLine} from './page-parts.ts';
import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
import {accountSecurityScreen} from './account-security-screen.ts';
import {alertScreen} from './alert-screen.ts';

export function accountTabs(app: PortalApp) {
  const c = app.copy;
  const visible = !app.action || app.action.hidden;
  const alerts = app.path === '/account/settings/alerts';
  const a = app.alerts;
  const beforeClose = async () => {
    if (!a.dirty || a.pending) return true;
    void openAction(app, {name:'discard-alerts', ask:true, proof:false, danger:true,
      heading:()=>app.copy.discardAlerts, cancel:()=>app.copy.keepEditing, confirm:()=>app.copy.discard,
      run:async()=>{ a.discard(); app.closeAccountSettings(); return 'closed'; }});
    return false;
  };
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
  return html`<wt-modal class="account-settings" .size=${app.phoneLayout.matches ? 'wide' : 'standard'}
    .blockStart=${app.phoneLayout.matches ? undefined : 40} .fullScreen=${app.phoneLayout.matches} .heading=${c.accountSettings}
    .beforeClose=${beforeClose} .dismissible=${!app.awaitingFactorReply} .open=${visible} @wt-close=${() => { if (visible) app.closeAccountSettings(); }}>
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
    <div slot="footer" class="remote-actions"><wt-form-actions .error=${a.loaded && a.error ? c[a.error] : ''}>
      ${a.loaded && !a.pending && a.dirty ? html`<span role="status">${c.alertsUnsaved}</span>` : nothing}
      <wt-button slot="cancel" .disabled=${app.awaitingFactorReply}
        @click=${async()=>{if(await beforeClose())app.closeAccountSettings();}}>${a.dirty && !a.pending ? c.billingBackupCancel : c.close}</wt-button>
      ${alerts && a.loaded ? html`<wt-button variant="primary" .loading=${a.pending} .disabled=${!a.dirty || a.pending || !!a.waiting}
        @click=${async(e:Event)=>{
          const button=e.currentTarget as HTMLElement;
          await a.save();
          if(a.error)focusRedLine(button.isConnected?button:app.root.querySelector<HTMLElement>('#alerts-tab-panel')??app.root);
        }}>${c.alertsSave}</wt-button>` : nothing}
    </wt-form-actions></div>
  </wt-modal>`;
}
