import {forgotLink} from './connect-screen.ts';
import {cooldown, factRow, focusControl, focusRedLine} from './page-parts.ts';
import {authenticatorAccountScreen} from './authenticator-screen.ts';
import {html, nothing} from 'lit';
import '@waitron-io/ui-core/components/wt-button';
import {passkeyAccountScreen} from './passkey-screen.ts';
import type {PortalApp} from './app.ts';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {formatRecentMinute} from '@waitron-io/ui-core';
import {signInDeviceName} from './sign-in-device.ts';

export function accountSecurityScreen(app: PortalApp) {
  const c = app.copy;
  const message = app.security.error ?? app.security.notice;
  const saving=app.action?.hidden?app.action.request.name:undefined;
  const checking = saving === 'change-password' || saving === 'change-email';
  const busy = app.security.pending || !!app.security.waiting || checking;
  const {fieldError,credentialFeedback}=app.security;
  const sessionError = !credentialFeedback && app.security.error ? c[app.security.error] : '';
  const sessionAction = async (event: Event, id?: string) => {
    const section = (event.currentTarget as HTMLElement).closest('.sessions');
    if (id === undefined) await app.security.load();
    else await app.revokeSession(id);
    if (section instanceof HTMLElement && app.security.error) focusRedLine(section);
  };
  const refusal=(kind:typeof credentialFeedback)=>credentialFeedback===kind&&app.security.error?c[app.security.error]:'';
  const feedback=message?html`<p tabindex="-1" role=${app.security.error?'alert':'status'}>${c[message]}</p>`:nothing;
  const session = app.session.state, editing = app.security.editing;
  const emailOpen = editing.email || !!app.link.emailChangeToken;
  const kind = emailOpen ? 'email' : editing.password ? 'password' : undefined;
  const verify = !!app.link.emailChangeToken;
  const sent = emailOpen && app.security.notice === 'emailChangeSent';
  const locked = checking || (app.security.pending && !!credentialFeedback);
  const close = (event: Event) => {
    event.stopPropagation();
    if (!kind || locked || (app.action && !app.action.hidden)) return;
    editing[kind] = false;
    delete fieldError[kind];
    if (kind === 'email') app.security.newEmail = '';
    else app.security.newPassword = '';
    if (credentialFeedback === (verify ? 'verify' : kind)) {
      app.security.notice = undefined;
      app.security.error = undefined;
      app.security.credentialFeedback = undefined;
    }
    delete app.link.emailChangeToken;
    app.draw();
    app.root.querySelector<HTMLElement>('#edit-' + kind)?.focus();
  };
  const row = (kind: 'email' | 'password', value?: string) => {
    return factRow(app, undefined, c[kind], false, value, undefined,
      html`<wt-button id=${'edit-' + kind} aria-haspopup="dialog"
        aria-label=${`${c.changeSetting} · ${c[kind]}`} .disabled=${(app.security.pending && credentialFeedback === kind) || (kind === 'email' && !!app.link.emailChangeToken)}
        @click=${() => { editing[kind] = true; app.draw(); void focusControl(app.root, '#' + kind + '-fields wt-input'); }}>${c.changeSetting}</wt-button>`);
  };
  const count = app.security.sessions.length;
  const deviceCount = count === 1 ? c.oneDevice : c.devices.replace('{count}', String(count));
  const spokenNames = app.security.sessions.map(session => session.current ? c.currentSession : signInDeviceName(c, session.device));
  return html`<section class="account-security" aria-labelledby="account-security-heading">
    <h2 id="account-security-heading" tabindex="-1">${c.accountSecurity}</h2>
    <div class="credential-settings">
      ${row('email', session.kind === 'authenticated' ? session.email : undefined)}
      ${row('password', c.passwordSet)}
      ${kind ? html`<wt-modal size="compact" id=${kind + '-fields'} .heading=${c[kind]}
        .open=${!app.action || app.action.hidden} .dismissible=${!locked} @wt-close=${close}>
        ${verify || sent ? nothing : html`<p class="help">${c.credentialChangesHelp}</p>`}
        ${app.transfers.offerPending?html`<p>${c.credentialTransferWarning}</p>`:nothing}
        ${sent ? nothing : verify ? html`<p>${c.emailChangeConfirm}</p>` : emailOpen ? html`
          <wt-input name="newAccountEmail" .type=${'email'} .autocomplete=${'email'} .label=${c.newEmail}
            .error=${fieldError.email?c[fieldError.email]:''} .value=${app.security.newEmail} .disabled=${busy}
            @wt-change=${(e:CustomEvent<{value:string}>)=>{delete fieldError.email;app.security.newEmail=e.detail.value;app.draw();}}
            @keydown=${(e:KeyboardEvent)=>submitOnEnter(e,app.root.querySelector('#change-email'))}></wt-input>
        ` : html`
          <wt-input name="newAccountPassword" .type=${'password'} .autocomplete=${'new-password'} .label=${c.newPassword}
            .error=${fieldError.password?c[fieldError.password]:''} .value=${app.security.newPassword} .disabled=${busy}
            @wt-change=${(e:CustomEvent<{value:string}>)=>{delete fieldError.password;app.security.newPassword=e.detail.value;app.draw();}}
            @keydown=${(e:KeyboardEvent)=>submitOnEnter(e,app.root.querySelector('#change-password'))}></wt-input>
          ${fieldError.password==='passwordHelp'?nothing:html`<p class="help">${c.passwordHelp}</p>`}
          ${forgotLink(app)}
        `}
        ${credentialFeedback===(verify?'verify':kind)&&!app.security.error?feedback:nothing}
        ${cooldown(c, app.waiting, false)}
        <div slot="footer" class="remote-actions"><wt-form-actions .error=${refusal(verify?'verify':kind)}>
          <wt-button slot="cancel" .disabled=${locked} @click=${close}>${sent ? c.close : c.billingBackupCancel}</wt-button>
          ${sent ? nothing : html`<wt-button variant="primary" id=${verify?'verify-email':'change-'+kind}
            .loading=${verify?locked:saving==='change-'+kind}
            .disabled=${busy || (verify?!app.security.loadAttempted:emailOpen?!app.security.newEmail:!app.security.newPassword)}
            @click=${(event:Event)=>{void app.changeCredentials(verify?'verify':kind,event.currentTarget as HTMLElement);}}>
            ${verify?c.emailChangeVerify:emailOpen?c.saveEmail:c.savePassword}</wt-button>`}
        </wt-form-actions></div>
      </wt-modal>` : nothing}
    </div>
    ${passkeyAccountScreen(app)}${authenticatorAccountScreen(app)}
    <section class="sessions" aria-labelledby="sessions-heading">
      ${credentialFeedback || sessionError ? nothing : feedback}
      ${app.security.loadAttempted && !app.security.loaded && !app.security.pending ? html`<wt-form-actions class="in-place" .error=${sessionError}>
        <wt-button .disabled=${app.security.pending || !!app.security.waiting}
        @click=${sessionAction}>${c.retry}</wt-button></wt-form-actions>` : nothing}
      <details><summary class="venue-fact">
        <span class="fact-words"><span class="fact-label" id="sessions-heading">${c.activeSessions}</span>
          ${app.security.loaded ? html`<span class="fact-value">${deviceCount}</span>` : nothing}</span>
        <span class="view-devices">${c.viewDevices}</span><span class="hide-devices">${c.hideDevices}</span>
      </summary>
      <ul class="session-list">${app.security.sessions.map((session, index) => {
        const name = signInDeviceName(c, session.device), spokenName = spokenNames[index]!, signedIn = formatRecentMinute(session.createdAt, app.locale);
        const spoken = spokenNames.indexOf(spokenName) === spokenNames.lastIndexOf(spokenName) ? spokenName : `${spokenName} · ${c.sessionSignedIn} ${signedIn}`;
        return html`<li>
        <div class="security-details">
          ${session.current ? html`<strong>${c.currentSession}</strong><div>${name}</div>` : html`<strong>${name}</strong>`}
          <span><span class="security-label">${c.sessionSignedIn}</span> ${signedIn}</span>
          <span><span class="security-label">${c.sessionLastUsed}</span> ${formatRecentMinute(session.lastUsedAt, app.locale)}</span>
          <span><span class="security-label">${c.sessionExpires}</span> ${formatRecentMinute(session.expiresAt, app.locale)}</span>
        </div>
        <wt-form-actions class="in-place" .error=${app.security.sessionErrorId === session.id ? sessionError : ''}>
          <wt-button aria-label=${`${c.signout} · ${spoken}`} .disabled=${app.routeEntrySessionPending || app.security.pending || !!app.security.waiting}
            @click=${(event: Event) => sessionAction(event, session.id)}>${c.signout}</wt-button>
        </wt-form-actions>
      </li>`; })}</ul></details>
    </section>
  </section>`;
}
