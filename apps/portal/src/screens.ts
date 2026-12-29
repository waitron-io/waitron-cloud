import {browserCheck, cooldown, footLinks, pageHeader, retryBrowserCheck} from './page-parts.ts';
import {accountBusinessesScreen} from './account-businesses-screen.ts';
import {ownerRecoveryScreen} from './owner-recovery-screen.ts';
import {ownerTransferScreen} from './owner-transfer-screen.ts';
import {cloudActionsScreen} from './cloud-actions-screen.ts';
import {operatorVenuesScreen} from './operator-venues-screen.ts';
import {accountActionProofScreen} from './account-action-proof-screen.ts';
import {billingScreen} from './billing-screen.ts';
import {authenticatorAccountScreen,authenticatorLoginScreen,authenticatorCodesScreen} from './authenticator-screen.ts';
import {recoveryScreen} from './recovery-screen.ts';
import {installationScreen, restaurantHeader, restaurantRefresh} from './installation-screen.ts';
import { pairingScreen } from './pairing-screen.ts';
import {connectEmailScreen} from './connect-email-screen.ts';
import {boxPasswordScreen, codeFirstScreen, connectScreen} from './connect-screen.ts';
import {passkeyAccountScreen,passkeySignInScreen} from './passkey-screen.ts';
import {alertScreen} from './alert-screen.ts';
import {accountSecurityScreen} from './account-security-screen.ts';
import { html, nothing } from 'lit';
import { submitOnEnter } from '@waitron-io/ui-core/submit-on-enter';
import '@waitron-io/ui-core/components/wt-card';
import '@waitron-io/ui-core/components/wt-input';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-form-actions';
import '@waitron-io/ui-core/components/wt-spinner';
import type {PortalApp, Fields} from './app.ts';
import type { Copy } from './locale.ts';
// ISO 3166-1 alpha-2 codes; Intl also names regions that are not countries.
const countryCodes = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
import {historyRefresh, staffHistoryScreen} from './staff-history-screen.ts';
import {actionWindow} from './action-window.ts';

export const accountPages = {
  '/account': 'account',
  '/account/venues': 'venues',
  '/account/remote-access': 'remoteAccess',
  '/account/billing': 'billing',
  '/account/staff-history': 'staffHistory',
} as const;

export function screen(app: PortalApp) {
  const c = app.copy;
  const countryNames = new Intl.DisplayNames([app.locale], {type: 'region'});
  const countries = countryCodes.map(code => ({code, name: countryNames.of(code)!})).sort((a, b) => a.name.localeCompare(b.name, app.locale));
  const link = (path: string, label: string) => html`<a href=${path} @click=${(event: MouseEvent) => app.follow(event, path)}>${label}</a>`;
  const field = (key: keyof Fields, label: keyof Copy, type = 'text', autocomplete = '') => html`
    <wt-input name=${key} .label=${c[label]} .value=${app.fields[key]} .type=${type} .autocomplete=${autocomplete}
      .disabled=${app.pending||app.authenticator.pending} .required=${true} .error=${app.errors[key] ? c[app.errors[key]!] : ''}
      .passwordVisibility=${key === 'password' ? c : undefined}
      @wt-change=${(event: CustomEvent<{value: string}>) => {app.fields[key] = event.detail.value; delete app.errors[key]; if (key === 'email') app.connectEmail.keepAddress(); app.draw();}}>
    </wt-input>`;
  const password = (label: keyof Copy = app.completion ? 'newPassword' : 'password') => field('password', label, 'password', app.completion ? 'new-password' : 'current-password');
  const signingIn = app.path === '/login' && !app.enrollmentPage;
  const returnRow = app.error === 'pairUnavailable' ? app.returnRow : undefined;
  const refusal = returnRow ? undefined : app.error ?? (signingIn && !app.authenticator.requiredField ? app.authenticator.error : undefined)
    ?? (app.path === '/reset-password' && !app.ownerRecovery.passwordError ? app.ownerRecovery.error : undefined)
    ?? (app.path === '/connect' && !app.pairing.codeError && !app.pairing.businessError ? app.pairing.error : undefined)
    ?? (app.showTurnstile && app.turnstileUnavailable ? 'browserCheckFailed' : undefined);
  const passkeyRefusal = signingIn && !refusal && app.passkeys.error ? c[app.passkeys.error] as string : '';
  // These pages have no code from the box to check, so a refused return says only what happened. setupPairing is not asked: a request that somebody else took is already forgotten when its page says so.
  const boxPage = !!app.authenticator.challenge || !!app.connect.stage || app.connect.passwordPage || app.path === '/connect-box';
  const returnRefusal = c[boxPage ? app.connect.returnError : 'pairUnavailable'];
  const refusalText = refusal === 'pairUnavailable' ? returnRefusal : refusal ? c[refusal] as string : '';
  let refusalShown = false;
  // Whichever row of buttons takes the line shows it. A page without one gets a row of its own below.
  const redLine = () => { refusalShown = true; return refusalText; };
  const browserCheckFailed = refusal === 'browserCheckFailed';
  const action = (label: string, fn = () => {void app.submit();}) => html`<wt-form-actions .error=${redLine()}>${browserCheckFailed ? retryBrowserCheck(app, true) : nothing}<wt-button variant="primary" id="submit" .disabled=${!!app.waiting || app.pending||app.authenticator.pending || (app.requiresTurnstile && !app.turnstileToken) || (app.path === '/login' && app.passkeys.pending)}
    .loading=${app.pending} @click=${fn}>${app.pending ? c.wait : label}</wt-button></wt-form-actions>`;
  const check = () => browserCheck(app, app.path === '/signup' ? 'signup' : app.path === '/connect-box' ? 'email_code' : 'password_reset', browserCheckFailed);
  const retryLink = app.path === '/signup' ? '/signup' : '/forgot-password';
  const accountPage = app.accountPage;
  const state = app.session.state;
  const receiveBusiness = app.path === '/receive-business' && !app.enrollmentPage;
  const signedIn = state.kind === 'authenticated' && !state.enrollmentRequired;
  const restaurant = signedIn && accountPage === 'venues' && app.venueRoute
    ? app.installations.visible.find(i => i.venueId === app.venueRoute?.[2]) : undefined;
  const logoutError = signedIn && accountPage && refusal === 'logoutFailed';
  const menuOpen = app.root.querySelector('#account-menu:popover-open');
  const banner = accountPage && (signedIn || (app.path !== '/' && (state.kind === 'checking' || state.kind === 'unavailable'))) ? {
    signedIn, checking: state.kind === 'checking',
    refresh: () => { if (logoutError) app.draw(); },
    actions: html`<wt-form-actions .error=${logoutError && menuOpen ? redLine() : ''}>
      <wt-button .loading=${app.pending} .disabled=${app.logoutDisabled || app.diagnostics.pending}
        @click=${() => {void app.logout();}}>${c.signout}</wt-button></wt-form-actions>`,
    business: accountPage === 'staffHistory' && app.businesses.data?.organisations.length === 1
      ? app.businesses.data.organisations[0]?.name ?? c.unnamedOrganisation
      : accountPage === 'remoteAccess' || (accountPage === 'venues' && (app.venueRoute || app.installations.organisations.length === 1))
      ? app.installations.visible.find(i => i.overview)?.overview?.organisationName : undefined,
  } : undefined;
  const accountNav = accountPage && signedIn
    ? html`<nav id="account-nav" @beforetoggle=${(event: ToggleEvent) => {
        const nav = event.currentTarget as HTMLElement;
        if (event.newState === 'open') nav.style.setProperty('--drawer-top', nav.previousElementSibling!.getBoundingClientRect().bottom + 'px');
      }} popover=${app.phoneLayout.matches ? 'auto' : nothing} class="account-nav" aria-label=${c.accountNav}><ul role="list">
      ${Object.entries(accountPages).filter(([, page]) => page !== 'billing' || state.billingTrialAvailable === true)
        .map(([path, page]) => html`<li><a href=${path} aria-current=${page === accountPage ? 'page' : nothing}
          @click=${(event: MouseEvent) => app.follow(event, path, true)}>${c[page === 'account' ? 'accountLink' : page]}</a></li>`)}
      </ul></nav>` : nothing;
  let content;
  const hasSetupMethod = app.setupPairing && (app.passkeys.passkeys.length > 0 || app.authenticator.status?.active);
  const enrollmentHelp = app.setupPairing ? c.pairSetupSignInAgain : c.enrollmentRequiredHelp;
  if (app.connect.active) content = connectScreen(app, redLine);
  else if (app.connect.stage) content = codeFirstScreen(app, redLine, () => password('password'));
  else if (app.enrollmentPage) content = html`<p>${enrollmentHelp}</p>
    <section aria-labelledby="enrollment-security-heading"><h2 id="enrollment-security-heading">${c.accountSecurity}</h2>
      ${accountActionProofScreen(app)}${passkeyAccountScreen(app)}${authenticatorAccountScreen(app)}</section>
    <wt-form-actions .error=${redLine()}>${hasSetupMethod ? link('/connect-box', c.login) : nothing}<wt-button .disabled=${app.logoutDisabled}
      @click=${() => {void app.logout();}}>${c.signout}</wt-button></wt-form-actions>`;
  else if(app.path==='/operator/actions')content=cloudActionsScreen(app);
  else if(app.path==='/operator/venues')content=operatorVenuesScreen(app,countryNames);
  else if (app.path === '/recover') content = recoveryScreen(app, redLine);
  else if (app.path === '/connect') content = pairingScreen(app, redLine);
  else if (app.path === '/login' && app.factorCodes.length) content = authenticatorCodesScreen(app);
  else if (app.path === '/login' && app.authenticator.challenge) content = authenticatorLoginScreen(app, redLine());
  else if (app.notice && !['signedOut', 'sessionExpired','factorChanged','factorRemoved','factorChangeUncertain'].includes(app.notice)) content = html`<p role="status">${c[app.notice]}</p>${link('/login', c.login)}`;
  else if (accountPage) {
    const accountContent = () => {
      switch (accountPage) {
        case 'account': return html`<p>${c.accountIntro}</p>${accountBusinessesScreen(app, countries, countryNames)}${accountSecurityScreen(app)}${alertScreen(app)}${ownerTransferScreen(app)}<p>${link('/forgot-password', c.forgot)}</p>`;
        case 'venues': return html`${installationScreen(app)}`;
        case 'remoteAccess': return html`${installationScreen(app, true)}${app.remote.installationId && !app.remote.addressProof ? accountActionProofScreen(app, 2) : nothing}`;
        case 'staffHistory': return html`<div class="staff-history">${staffHistoryScreen(app)}</div>`;
        case 'billing': return html`${billingScreen(app)}${app.billing.venue?.paymentMethods || app.billing.venue?.backupEnd?.scheduled === false ? accountActionProofScreen(app, 2) : nothing}`;
      }
    };
    content = state.kind === 'authenticated'
      ? accountContent()
      : html`<p role="status">${state.kind === 'unavailable' ? c.sessionUnavailable : c.checking}</p>
          ${state.kind === 'unavailable' ? html`<wt-button .disabled=${!!app.waiting} @click=${() => {void app.session.check();}}>${c.retry}</wt-button>` : html`<wt-spinner .label=${c.checking}></wt-spinner>`}`;
  } else if(app.path==='/reset-password'&&app.ownerRecovery.stage!=='idle')content=ownerRecoveryScreen(app,redLine);
  else if (app.link.invalid || (app.path === '/reset-password' && !app.link.token)) {
    content = html`<p>${app.link.invalid ? c.linkUnavailable : c.missingLink}</p><nav>${link(retryLink, c.requestLink)} ${link('/login', c.login)}</nav>`;
  } else if (app.path === '/connect-box') {
    content = connectEmailScreen(app, redLine, () => field('email', 'email', 'email', 'email'), check);
  } else if (app.requested) {
    content = html`<p role="status">${c.emailSent}</p>
      ${app.path === '/signup' ? html`<p>${c.signupEmailLimit}</p>` : nothing}${check()}${action(c.resend)}
      <button class="text-button" type="button" ?disabled=${app.pending} @click=${() => {app.requested = false; app.error = undefined; app.draw(); app.focusHeading();}}>${c.changeEmail}</button>
      ${app.setupPairing ? html`<p>${link('/login', c.login)}</p>` : nothing}`;
  } else if (app.connect.passwordPage) {
    content = boxPasswordScreen(app, redLine, () => field('email', 'email', 'email', 'username'), password);
  } else if (app.path === '/login') {
    content = html`${app.notice ? html`<p role="status">${c[app.notice]}</p>` : nothing}${app.passkeyFirst ? passkeySignInScreen(app, passkeyRefusal) : nothing}${field('email', 'email', 'email', 'username webauthn')}${password()}
      ${app.passkeys.notice && app.passkeys.notice !== 'passkeyUnsupported' ? html`<p role="status">${c[app.passkeys.notice]}</p>` : nothing}
      ${action(c.login)}${app.passkeyFirst ? nothing : passkeySignInScreen(app, passkeyRefusal)}<nav>${link('/forgot-password', c.forgot)}<span>${c.signupLink} ${link('/signup', c.signup)}</span></nav>`;
  } else if (app.path === '/signup' && app.link.token) {
    content = html`${password()}<p class="help">${c.passwordHelp}</p>${action(c.create)}`;
  } else if (app.path === '/reset-password') content = html`${password()}<p class="help">${c.passwordHelp}</p>${action(c.savePassword)}<button type="button" class="text-button" ?disabled=${app.ownerRecovery.pending} @click=${()=>{void app.beginOwnerRecovery();}}>${c.ownerRecoveryLost}</button>`;
  else content = html`<p>${app.path === '/signup' ? c.emailIntro : c.resetIntro}</p>${field('email', 'email', 'email', 'email')}
    ${check()}${action(app.path === '/signup' ? c.continue : c.sendReset)}<p>${app.path === '/signup' ? c.loginLink + ' ' : nothing}${link('/login', c.login)}</p>`;
  const signupRefusal = app.error === 'signupConnectionLimited' || app.error === 'signupDomainLimited';
  const form = html`<form class=${app.path === '/reset-password' ? 'password-reset' : nothing} novalidate @submit=${(event: Event) => {event.preventDefault(); void app.submit();}}
        @keydown=${(event: KeyboardEvent) => submitOnEnter(event, app.root.querySelector('#submit'))}>
        ${content}
        ${refusalText && !refusalShown && !logoutError ? html`<wt-form-actions class="in-place" .error=${refusalText}></wt-form-actions>` : nothing}
        ${app.setupPairing && !app.connect.active ? html`${boxPage ? html`<hr>` : nothing}<wt-form-actions class="in-place" .error=${returnRow === 'back' ? returnRefusal : ''}><button type="button" slot="start" class="text-button" ?disabled=${app.pending || app.passkeys.pending || app.authenticator.pending}
          @click=${() => {void app.returnToSetup(true);}}>${c.pairSetupBack}</button></wt-form-actions>` : nothing}
        ${signupRefusal && app.link.token ? html`<nav>${link(retryLink, c.requestLink)}</nav>` : nothing}
        ${app.error === 'uncertain' || app.error === 'linkUnavailable' ? html`<nav>${link('/login', c.login)} ${link(retryLink, c.requestLink)}</nav>` : nothing}
        ${cooldown(c, Math.max(app.waiting, app.tieWaiting), app.waitingForSignupEmail)}
      </form>`;
  return html`${pageHeader(app, event => app.follow(event, '/'), banner)}
    ${accountNav}<main>${logoutError && !menuOpen ? html`<wt-form-actions .error=${redLine()}></wt-form-actions>` : nothing}${restaurant ? restaurantHeader(app, restaurant) : nothing}
      ${restaurant ? form : signedIn && (accountPage === 'staffHistory' || (accountPage === 'venues' && !app.venueRoute)) ? html`<div class="restaurant-title"><h1 tabindex="-1">${app.title()}</h1>${accountPage === 'staffHistory' ? historyRefresh(app) : app.installations.loaded ? restaurantRefresh(app) : nothing}</div>${form}` : html`<wt-card><h1 class=${app.path==='/operator/venues'?'venue-id operator-venue-title':nothing} tabindex="-1">${app.title()}</h1>
      ${receiveBusiness ? html`<p>${c.receiveBusinessScope}</p>
        ${state.kind === 'authenticated' ? html`<nav>${link('/account', c.accountLink)}</nav>`
          : html`<p>${c.receiveBusinessSignup}</p>
            <nav>${link('/login', c.login)} ${link('/signup', c.signup)}</nav>`}` : html`
      ${form}`}</wt-card>`}</main>${actionWindow(app)}${footLinks(app)}`;
}
