import {businessLabels} from './business-labels.ts';
import {AccountBusinessesController} from './account-businesses-controller.ts';
import {OwnerRecoveryController} from './owner-recovery-controller.ts';
import {offeredNames, type OwnerTransfer} from './owner-transfer-types.ts';
import {OwnerTransferController} from './owner-transfer-controller.ts';
import type {CloudActionRequest} from './cloud-actions-controller.ts';
import {CloudActionsController} from './cloud-actions-controller.ts';
import {AccountActionProofController} from './account-action-proof-controller.ts';
import {bodyRefusal} from './body-refusal.ts';
import {validEmail} from './email.ts';
import {AuthenticatorController} from './authenticator-controller.ts';
import type {CodeSignIn} from './authenticator-types.ts';
import {RecoveryController} from './recovery-controller.ts';
import {RemoteController} from './remote-controller.ts';
import {TranslationConsentController} from './translation-consent-controller.ts';
import {AlertController} from './alert-controller.ts';
import {BackupController} from './backup-controller.ts';
import {clearAbandonedDatabaseDownload} from './backup-database-download.ts';
import {realVenue,venueSections,type AccountInstallation} from './installation-types.ts';
import {InstallationController} from './installation-controller.ts';
import { PairingController } from './pairing-controller.ts';
import {PasskeyController} from './passkey-controller.ts';
import {ConnectController} from './connect-controller.ts';
import {ConnectEmailController} from './connect-email-controller.ts';
import {AccountSecurityController} from './account-security-controller.ts';
import {BillingController} from './billing-controller.ts';
import {DiagnosticController} from './diagnostic-controller.ts';
import { html, render } from 'lit';
import type {WtInput} from '@waitron-io/ui-core/components/wt-input';
import { accountRequest,type OperatorVenue } from './api.ts';
import {OperatorVenuesController} from './operator-venues-controller.ts';
import { accountPlace, type AccountPlace, captureLink, captureSetupPairingLink, forgetSetupPairingLink, markSetupTaken, takeSetupTaken, keepSetupLocale, setupLocale, setupLifetimeMs, setupRecord, provedToken, recordHolds, storeSetupPairingLink, saveEmailRequestReturn, takeEmailRequestReturn, type CapturedLink, type SetupPairingLink } from './links.ts';
import { chooseLocale, translations, type Copy, type Locale } from './locale.ts';
import { PortalSession, type SessionState } from './session.ts';
import {sectionNames,venueStatus} from './installation-screen.ts';
import { screen } from './screens.ts';
import { focusControl, focusRedLine, redLineTarget } from './page-parts.ts';
import {dropAction, openAction, type ActionRequest, type ActionResult, type OpenAction} from './action-window.ts';
import {afterSecurityChange, type SecurityRead} from './passkey-screen.ts';
import {SentReportsController} from './sent-reports-controller.ts';
import {StaffHistoryController} from './staff-history-controller.ts';
import {CountryFeatureRequestsController} from './country-feature-requests-controller.ts';
export type Fields = {email: string; password: string};
type PasskeyAddRequest = {accountId: string; app?: boolean};
const emailRequestDocument = (path: string) => path === '/signup' || path === '/forgot-password' || path === '/connect-box';
const operatorVenuesPath='/operator/venues';

export class PortalApp {
  root: HTMLElement;
  path = location.pathname;
  enteringRecipient = false;
  addingBusiness = this.path === '/account/business' && location.hash === '#add';
  link: Omit<CapturedLink, 'pairingCode'>;
  setupPairing: SetupPairingLink | undefined;
  /** This page forgot the record itself when it left for the box, so a record without the box says nothing about this page. */
  #sentToBox = false;
  locale: Locale;
  fields: Fields = {email: '', password: ''};
  errors: Partial<Record<keyof Fields, keyof Copy>> = {};
  error: keyof Copy | undefined;
  /** The row that holds a refused return to the box, when it is not the main one. */
  returnRow: 'passkey' | 'back' | undefined;
  notice: keyof Copy | undefined;
  requested = false;
  pending = false;
  /** The box's request is being cancelled, so Continue on the password page only dims. */
  cancelling = false;
  readonly #turnstileEnabled = !!document.querySelector('meta[name="turnstile-enabled"]');
  readonly turnstileSiteKey = document.querySelector<HTMLMetaElement>('meta[name="turnstile-site-key"]')?.content;
  turnstileToken = '';
  turnstileUnavailable = false;
  #pageHidden = false;
  #serverCooldowns = new Map<string, number>();
  #emailCooldowns = new Map<string, number>();
  session: PortalSession;
  pairing: PairingController;
  installations: InstallationController;
  backups: BackupController;
  recoveryBackups: BackupController;
  sentReports: SentReportsController;
  staffHistory: StaffHistoryController;
  countryFeatureRequests: CountryFeatureRequestsController;
  recovery: RecoveryController;
  remote: RemoteController;
  alerts: AlertController;
  translationConsent: TranslationConsentController;
  passkeys: PasskeyController;
  passkeyFirst: boolean;
  transfers:OwnerTransferController;
  businesses: AccountBusinessesController;
  multipleBusinesses = false;
  ownerRecovery:OwnerRecoveryController;
  security: AccountSecurityController;
  authenticator: AuthenticatorController;
  actionProof:AccountActionProofController;
  factorCodes: string[] = [];
  /** The action whose window is open. */
  action: OpenAction | undefined;
  #actionAccount: string | undefined;
  readonly connect = new ConnectController(this, (...args) => this.#request(...args));
  readonly connectEmail = new ConnectEmailController(this, (...args) => this.#request(...args));
  billing: BillingController;
  diagnostics: DiagnosticController;
  cloudActions:CloudActionsController;
  operatorVenues:OperatorVenuesController;
  #route = 0;
  #passkeyAddRequest: PasskeyAddRequest | undefined;
  #opened = accountPlace(location.pathname, location.hash);
  /** The venue on Remote access had already stopped when its settings were asked for, so they are not out of date. */
  #remoteStopped = false;
  /** The page of a link to one part of Remote access, until its settings are read and the keyboard goes there. */
  #remoteLink = this.#opened?.focus && this.#opened;
  /** The page this tab was opened on, kept only until somebody reaches it signed in, opens another page or presses Sign out. Only the address is kept. */
  #signInReturn = this.#opened?.returns && this.#opened.path;
  #operatorSignin:{path:string;venueId?:string}|undefined;
  #passkeyOffered = false;
  #setupResumeAttempted = false;
  #setupResume?: Promise<void>;
  /** Cloud has said who is signed in here, or could not be asked, since the page opened. */
  #sessionHeard = false;
  /** Cloud has not yet said whether the last sign-in is tied to the request. */
  #tieUnsure = false;
  /** The step after the password whose own lost answer left #tieUnsure. */
  #tieStep: AuthenticatorController['challenge'];
  #setupEndsAt = 0;
  #setupTimer: ReturnType<typeof setTimeout> | undefined;
  #setupReturn: Promise<boolean> | undefined;
  #enrollmentRestricted = false;
  #signOutCheck: PortalSession | undefined;
  /** A change whose answer alone can hold the recovery codes, and the ended session or failed check heard before that answer. */
  #factorChange: {route: number; session: PortalSession; heard: SessionState | undefined} | undefined;
  #routeEntrySession: PortalSession | undefined;
  #pairTimer: ReturnType<typeof setTimeout> | undefined;
  #checkingPair = false;
  #watchPairing(delay = 3000) {
    const view = this.pairing.view;
    if (this.path !== '/connect' || view?.state !== 'awaiting_local' || this.pairing.error) {
      clearTimeout(this.#pairTimer); this.#pairTimer = undefined; return;
    }
    if (this.#checkingPair || this.#pairTimer !== undefined) return;
    this.#pairTimer = setTimeout(async () => {
      this.#pairTimer = undefined;
      this.#checkingPair = true;
      try { await this.pairing.checkCompletion(); }
      finally { this.#checkingPair = false; this.#watchPairing(6000); }
    }, Math.max(delay, this.pairing.waiting * 1000));
  }
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly phoneLayout = matchMedia('(width <= 48rem)');
  constructor(root: HTMLElement) {
    this.phoneLayout.addEventListener('change', () => { if (this.accountPage) this.draw(); });
    this.root = root;
    this.pairing = new PairingController(() => {
      this.#loadBusinessOptions();
      this.draw();
    });
    const returned = takeEmailRequestReturn(this.path);
    if (returned?.pairingId) this.pairing.open(returned.pairingId);
    if (this.path === '/login' && takeSetupTaken()) this.error = 'connectTakenBefore';
    this.link = this.#capture();
    this.#move(this.#opened);
    this.fields.email = this.#setupEmail;
    let saved: string | null = null;
    try { saved = localStorage.getItem('cloud.locale'); } catch { /* Storage is optional. */ }
    const preferred = returned?.forwarded ? returned.locale : setupLocale() ?? saved ?? returned?.locale ?? null;
    const entryLocale=this.path===operatorVenuesPath?history.state?.operatorVenueLocale:undefined;
    this.locale = this.link.locale ?? chooseLocale(preferred??(entryLocale==='en'||entryLocale==='es'?entryLocale:null), navigator.languages);
    this.actionProof=new AccountActionProofController(()=>{
      if(!this.actionProof.pending&&this.actionProof.status?.methods.some(m=>m==='app'||m==='passkey')&&this.billing?.error==='pairEnrollment')this.billing.error=undefined;
      if(!this.actionProof.pending&&this.actionProof.status?.freshUntil&&(this.billing?.error==='actionProofUnavailable'||this.billing?.error==='billingProofRequired'))this.billing.error=undefined;
      if(!this.actionProof.pending&&this.actionProof.status?.freshUntil)for(const page of [this.cloudActions,this.operatorVenues])if(page?.error==='actionProofUnavailable')page.error=undefined;
      this.draw();
    },this.#request,()=>{void this.session.check({fresh:true});});
    this.authenticator = new AuthenticatorController(() => this.draw(), this.#request);
    this.passkeys = new PasskeyController(() => this.draw(), this.#request);
    this.passkeys.onRemovalConfirmed = () => { void this.#afterRemoval(this.sameView()); };
    this.passkeyFirst = this.passkeys.preferred;
    this.security = new AccountSecurityController(() => this.draw(), async reason => {
      const session = this.session;
      const credentialNotice=this.security.notice;
      if(credentialNotice==='credentialChangeUncertain'){
        this.session.dispose();this.session=this.#session();
        // The credential check has already read a 401 for this session.
        this.session.state={kind:'anonymous'};
        this.#sessionChanged(this.session.state);
        this.notice=credentialNotice;this.draw();return;
      }
      if (reason === 'signedOut') this.#signOutCheck = session;
      // Revocation needs a read started after the write, not an older session snapshot.
      try { await session.check({fresh: reason === 'signedOut'}); }
      finally { if (this.#signOutCheck === session) this.#signOutCheck = undefined; }
      if(this.session===session&&session.state.kind==='anonymous'&&(credentialNotice==='passwordChanged'||credentialNotice==='emailChanged')){this.notice=credentialNotice;this.draw();}
    });
    void this.passkeys.checkSupport();
    this.ownerRecovery=new OwnerRecoveryController(()=>this.draw(),async accountId=>{
      await this.session.check({fresh:true});
      if(this.session.state.kind==='authenticated'&&this.session.state.accountId===accountId){this.navigate('/account');return true;}return false;
    });
    this.#openOwnerRecovery();
    this.staffHistory = new StaffHistoryController(() => this.draw(), () => {void this.session.check({fresh: true});});
    this.businesses = new AccountBusinessesController(() => {
      if (this.businesses.data) this.multipleBusinesses = this.businesses.data.businesses.length > 1;
      const firstOrganisation = this.businesses.data?.organisations[0]?.id;
      if (this.accountPage === 'staffHistory' && !this.staffHistory.organisationId && firstOrganisation) {
        this.staffHistory.select(firstOrganisation);
      }
      this.draw();
    });
    this.transfers=new OwnerTransferController(()=>this.draw());
    this.alerts = new AlertController(() => this.draw());
    this.translationConsent = new TranslationConsentController(() => this.draw());
    this.billing = new BillingController(() => {
      const b=this.billing;
      if(this.accountPage==='billing'&&b.loaded&&!b.busy&&!b.readFailure){
        const onSteps=this.path==='/account/billing/paid-plan';
        const saved=history.state;
        if(onSteps&&!saved?.billingOwner&&b.venues.length>1)this.closePlan();
        else if(onSteps&&saved?.billingOwner&&(this.session.state.kind!=='authenticated'||
          saved.billingOwner!==this.session.state.accountId||saved.billingVenue!==b.selected))this.closePlan();
        else if(onSteps&&!b.planStep&&b.offersPlan)this.openPlan(false);
        else if(onSteps&&!b.offersPlan){
          if(saved?.fromBilling&&b.planSaved)history.back();
          else this.closePlan();
        }
        else if(!onSteps&&b.planStep&&b.offersPlan)this.openPlan(false);
      }
      this.draw();
    });
    this.billing.onBilling=()=>this.accountPage==='billing';
    this.diagnostics = new DiagnosticController(() => this.draw());
    this.cloudActions=new CloudActionsController(()=>this.draw());
    this.operatorVenues=new OperatorVenuesController(()=>this.draw());
    this.remote = new RemoteController(() => { this.draw(); this.#focusRemoteLink(); });
    this.recovery = new RecoveryController(() => this.draw());
    this.recovery.open(this.link.recoveryId ?? returned?.recoveryId);
    void clearAbandonedDatabaseDownload();
    this.backups = new BackupController(() => this.draw(),undefined,'restaurant');
    this.recoveryBackups = new BackupController(() => {
      const {page,selectedSource,hasCheckedSnapshot}=this.recoveryBackups;
      const accepted=this.recovery.view?.acceptedSource;
      if(page?.continuousRecovery&&accepted!=='snapshot'&&(accepted==='continuous'||selectedSource==='continuous'||!hasCheckedSnapshot))this.recovery.chooseContinuous(page.venueId);
      else {
        const check=this.recovery.snapshotCheck;
        const available=(check?.status==='live'||check?.status==='months')&&check.venueId===page?.venueId;
        this.recovery.choose((available||hasCheckedSnapshot)&&accepted!=='continuous'?page?.venueId:undefined);
      }
      if(this.path==='/recover')void this.recovery.checkSnapshots(this.recoveryBackups.venueId);
      this.draw();
    });
    this.sentReports = new SentReportsController(() => this.draw());
    this.countryFeatureRequests = new CountryFeatureRequestsController(() => this.draw());
    this.installations = new InstallationController(() => {
      const asked = this.action;
      const {installationId, view, reading} = this.remote;
      const shown = this.installations.visible.find(i => i.installationId === installationId && i.canRevoke);
      const stopped = !!shown?.revokedAt;
      // #resolveVenue asks again for settings asked for before the venue stopped.
      if (installationId && (!shown || stopped && !this.#remoteStopped && (reading || view && !view.revoked))) this.remote.close();
      this.#remoteStopped = stopped;
      this.#resolveVenue();
      this.#loadTransfers();
      this.#loadBusinessOptions();
      const removed = new Set(this.installations.installations.filter(i => i.portalRemovedAt).map(i => i.venueId));
      if (removed.size) this.billing.hideRemovedVenues(removed);
      if(this.backups.venueId&&!this.installations.visible.some(i=>i.venueId===this.backups.venueId&&i.canRevoke))this.backups.close();
      if(this.recoveryBackups.venueId&&!this.installations.visible.some(i=>i.venueId===this.recoveryBackups.venueId&&i.canRevoke)){this.recoveryBackups.close();this.recovery.choose(undefined);}
      if(this.sentReports.venueId&&!this.installations.visible.some(i=>i.venueId===this.sentReports.venueId&&i.canRevoke))this.sentReports.close();
      if (this.countryFeatureRequests.venueId && !this.installations.visible.some(i => i.venueId === this.countryFeatureRequests.venueId
        && i.countryFeatureRequestsAvailable)) this.countryFeatureRequests.close();
      this.draw();
      if (asked && !this.action) this.#focusTitleIfLost();
    });
    this.session = this.#session();
    window.addEventListener('popstate', () => {
      if(this.path==='/account/billing/paid-plan'&&location.pathname==='/account/billing'&&this.billing.planSaved){
        this.path=location.pathname;this.draw();this.focusHeading();return;
      }
      this.navigate(location.pathname, false);
    });
    window.addEventListener('pagehide', () => { if (this.action) { dropAction(this); this.draw(); } });
    window.addEventListener('pagehide', () => {
      if(this.path!==operatorVenuesPath)return;
      this.#route++;
      this.session.dispose();
      this.cloudActions.account(undefined);
      this.operatorVenues.account(undefined);
      this.draw();
    });
    document.addEventListener('keydown', event => { if (this.sessionPage || this.connect.active) void this.session.activity(event); }, true);
    document.addEventListener('pointerdown', event => { if (this.sessionPage || this.connect.active) void this.session.activity(event); });
    if (this.turnstileSiteKey) window.addEventListener('pagehide', () => {
      this.#pageHidden = true;
      this.turnstileToken = '';
      this.draw();
    });
    window.addEventListener('pagehide', () => {
      if (this.accountPage !== 'staffHistory') return;
      this.session.dispose();
      this.staffHistory.account(undefined);
      this.businesses.account(undefined);
      this.draw();
    });
    window.addEventListener('pagehide', () => { this.sentReports.account(undefined); this.countryFeatureRequests.account(undefined); this.#passkeyAddRequest = undefined; this.ownerRecovery.open(); this.transfers.account(undefined);this.businesses.account(undefined); this.cloudActions.account(undefined); this.operatorVenues.account(undefined); this.actionProof.account(undefined); this.billing.account(undefined,true); this.remote.account(undefined); this.session.dispose(); this.authenticator.account(undefined); this.authenticator.fence(); this.factorCodes = []; this.fields.password = ''; this.root.querySelectorAll('canvas').forEach(canvas => {canvas.width=0;}); this.pairing.discardLinkedCode(); this.draw(); this.pairing.account(undefined); this.installations.account(undefined); this.backups.account(undefined); this.recoveryBackups.account(undefined); this.recovery.account(undefined); this.alerts.account(undefined); this.translationConsent.account(undefined); this.diagnostics.account(undefined); this.passkeys.account(undefined); this.passkeys.fence(); this.security.account(undefined); clearTimeout(this.#timer); }, {once: true});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.#returnEndedSetup(); });
    // Fires when the browser gives up leaving, for instance on its Stop button. Without it, a reload frees the page.
    (window as {navigation?: EventTarget}).navigation?.addEventListener('navigateerror', () => this.#leaving(false));
    window.addEventListener('pageshow', event => {
      if (event.persisted) {
        if (this.#recordMoved) { location.reload(); return; }
        this.#leaving(false);
        this.#takeAddress();
      }
      void this.#returnEndedSetup();
      if (event.persisted) {
        if (this.signInPage && !this.enrollmentPage) this.passkeys.fence();
        this.session = this.#session();
        this.#sessionHeard = false;
        if (this.turnstileSiteKey) this.#pageHidden=false;
        if(this.turnstileSiteKey||this.path===operatorVenuesPath)this.draw();
        void this.session.check();
      }
    });
    this.installations.showRecovery(this.path==='/recover');
    this.draw(); void this.session.check();
    // The new card shows its heading only after its first update.
    if (this.path === '/connect-box' || this.connect.passwordPage && !this.connect.enrolling) setTimeout(() => { void this.connectEmail.focus(); });
  }
  /** Takes the address its page now has. / waits for the answer about who is signed in, because it leads a signed-out person to the sign-in page. */
  #move(place: AccountPlace | undefined) {
    if (!place || this.path === '/' || place.path === this.path) return;
    this.path = place.path;
    history.replaceState(history.state, '', place.path);
  }
  #capture() {
    const url = new URL(location.href);
    const setup = captureSetupPairingLink(url);
    this.setupPairing = setup?.link;
    this.#sentToBox = false;
    this.#setupEndsAt = setup?.endsAt ?? 0;
    this.#watchSetup();
    const {pairingCode, ...link} = captureLink(url, path => history.replaceState(history.state, '', path),
      {...history.state,pairingRequestId:this.pairing.requestId?undefined:history.state?.pairingRequestId});
    if (setup && url.pathname === '/login' && link.locale) keepSetupLocale(link.locale);
    if(url.pathname===operatorVenuesPath&&url.hash)
      history.replaceState({...history.state,operatorVenueId:link.operatorVenueId,operatorVenueLocale:link.locale},'');
    this.connect.open(setup && url.pathname === '/login' ? provedToken() : undefined);
    this.connectEmail.open();
    if (link.requestId || link.invalid) this.pairing.open(link.requestId, pairingCode);
    if (url.pathname === '/connect' || url.pathname === '/login') {
      // Browsers may persist history state. The code stays in memory.
      const {pairingRequestId, ...state} = history.state ?? {};
      const requestId = link.invalid ? undefined : this.pairing.requestId;
      if (pairingRequestId !== requestId) {
        history.replaceState(requestId ? {...state, pairingRequestId: requestId} : state, '');
      }
    }
    return link;
  }
  /** The address to fill in while a box waits. */
  get #setupEmail() { return this.setupPairing && ['/login', '/forgot-password', '/connect-box'].includes(this.path) ? setupRecord()?.email ?? '' : ''; }
  /** This page has to load again: /connect-box always, /login when the box's other pages have changed the record since. */
  get #recordMoved() {
    return this.path === '/connect-box' || this.path === '/login' && !!this.setupPairing && !this.#sentToBox
      && (!recordHolds(this.setupPairing) || this.connect.proofChanged);
  }
  /** The address may have been changed on the first page of the box since. */
  #takeAddress() {
    const email = this.connect.passwordPage && !this.#sentToBox && setupRecord()?.email;
    if (!email || email === this.fields.email) return;
    this.fields.email = email;
    delete this.errors.email;
    this.draw();
  }
  #session() { return new PortalSession(state => this.#sessionChanged(state)); }
  #sessionChanged(state: SessionState) {
    const change = this.#factorChange;
    if (change?.route === this.#route && change.session === this.session) {
      // Taken up only if the change does not go through. A failed check does not undo an end already heard.
      if (state.kind !== 'authenticated') { if (change.heard?.kind !== 'anonymous') change.heard = state; return; }
      change.heard = undefined;
    }
    const typed = this.#typing;
    this.#sessionHeard = true;
    this.#resumeSetup(state);
    const signInAgain = this.connect.signInAgain(state);
    if (state.kind !== 'authenticated' || this.#passkeyAddRequest?.accountId !== state.accountId) {
      this.#passkeyAddRequest = undefined;
    }
    const restricted = state.kind === 'authenticated' && state.enrollmentRequired === true;
    const account = state.kind === 'authenticated' ? state.accountId : undefined;
    const windowLost = !!this.action && (account !== this.#actionAccount || restricted && !this.#enrollmentRestricted);
    this.#actionAccount = account;
    if (windowLost) dropAction(this);
    // A restriction can follow a method change on the same account; reload its setup controls.
    if (restricted && !this.#enrollmentRestricted) { this.passkeys.account(undefined); this.authenticator.account(undefined); }
    this.#enrollmentRestricted = restricted;
    const ordinary = state.kind === 'authenticated' && !state.enrollmentRequired;
    const enrolling = this.enrollmentPage;
    if (state.kind === 'authenticated') this.#passkeyOffered = false;
    // Used up on arrival, so a session that ends in use leads to Account. Required setup has not arrived yet.
    if (ordinary && this.path === this.#signInReturn) this.#signInReturn = undefined;
    // Redirect before starting reads so navigation cannot discard their replies.
    if (this.path === '/' && state.kind === 'authenticated') this.#replace('/account');
    if (ordinary && this.accountPage === 'billing' && state.billingTrialAvailable !== true) {
      this.#replace('/account');
    }
    const page = this.accountPage;
    const verificationPage = page === 'remoteAccess' || page === 'billing';
    this.actionProof.account(state.kind==='authenticated'?state.accountId:undefined);
    if(state.kind==='authenticated'&&(verificationPage || enrolling)&&!this.actionProof.loaded&&!this.actionProof.pending)void this.actionProof.load();
    // Without a waiting box, a password sign-in does not belong to the session this browser had before; settings already asked for do.
    if (!typed) this.authenticator.account(state.kind === 'authenticated' ? state.accountId : undefined, !this.setupPairing && !restricted);
    if (state.kind === 'authenticated' && (page === 'account' || enrolling) && !this.authenticator.loadAttempted) void this.authenticator.load();
    this.cloudActions.account(ordinary?state.accountId:undefined);
    this.operatorVenues.account(ordinary&&this.path===operatorVenuesPath?state.accountId:undefined);
    if(this.path==='/operator/actions'&&ordinary&&!this.cloudActions.loadAttempted)void this.cloudActions.load();
    if(this.path===operatorVenuesPath&&ordinary&&!this.cloudActions.loadAttempted)void this.loadOperatorVenues();
    this.diagnostics.account(ordinary ? state.accountId : undefined);
    const billingAccount=ordinary && state.billingTrialAvailable === true ? state.accountId : undefined;
    this.billing.account(billingAccount);
    if ((page === 'billing' || page === 'remoteAccess') && billingAccount && !this.billing.loadAttempted) {
      if(this.path==='/account/billing/paid-plan'&&history.state?.billingOwner===billingAccount)
        this.billing.selected=history.state.billingVenue;
      void this.billing.load();
    }
    this.staffHistory.account(ordinary && page === 'staffHistory' ? state.accountId : undefined);
    if (!ordinary) this.multipleBusinesses = false;
    this.businesses.account(ordinary ? state.accountId : undefined);
    this.transfers.account(ordinary?state.accountId:undefined);
    this.#loadTransfers();
    this.security.account(ordinary ? state.accountId : undefined);
    if (page === 'account' && ordinary && !this.security.loadAttempted) void this.security.load();
    this.passkeys.account(state.kind === 'authenticated' ? state.accountId : undefined);
    if (state.kind === 'authenticated' && (page === 'account' || enrolling) && !this.passkeys.loaded) void this.passkeys.load();
    this.recovery.account(ordinary ? state.accountId : undefined);
    this.alerts.account(ordinary ? state.accountId : undefined);
    if (page === 'account' && ordinary && !this.alerts.loaded && !this.alerts.loadAttempted) void this.alerts.load();
    this.translationConsent.account(ordinary ? state.accountId : undefined);
    if (page === 'venues' && this.place?.section !== 'email' && ordinary && !this.translationConsent.loaded && !this.translationConsent.loadAttempted) void this.translationConsent.load();
    this.remote.account(ordinary ? state.accountId : undefined);
    this.backups.account(ordinary ? state.accountId : undefined);
    this.recoveryBackups.account(ordinary ? state.accountId : undefined);
    this.sentReports.account(ordinary ? state.accountId : undefined);
    this.countryFeatureRequests.account(ordinary && page === 'venues' ? state.accountId : undefined);
    this.installations.account(ordinary ? state.accountId : undefined);
    if ((page || this.path === '/recover') && ordinary && !this.installations.loaded) void this.installations.load();
    if (state.kind === 'unavailable') this.pairing.suspend();
    else this.pairing.account(state.kind === 'authenticated' ? state.accountId : undefined, !restricted);
    if (this.path === '/connect' && ordinary && !this.pairing.loaded) void this.pairing.load();
    this.#loadBusinessOptions();
    const malformedPairingLink = this.path === '/connect' && this.link.invalid;
    if (this.sessionPage && state.kind === 'anonymous' && (state.expired || !malformedPairingLink)) {
      const signedOut = this.#signOutCheck === this.session;
      if(this.path==='/operator/actions'||this.path===operatorVenuesPath)
        this.#operatorSignin={path:this.path,venueId:this.link.operatorVenueId};
      this.#replace('/login');
      if (state.expired || signedOut) { this.notice = state.expired ? 'sessionExpired' : 'signedOut'; this.draw(); }
    }
    else this.draw();
    if (signInAgain) this.focusHeading();
    if (windowLost) this.#focusTitleIfLost();
    this.#offerPasskeys();
  }
  /** Somebody is signing in with what they typed. A session found meanwhile must not take the box, or clear their step. */
  get #typing() {
    return !!this.setupPairing && (this.path === '/login' ? !this.connect.enrolling && (this.authenticator.pending || !!this.authenticator.challenge) : this.connectEmail.busy);
  }
  #resumeSetup(state = this.session.state) {
    if (this.#typing) {
      if (state.kind === 'authenticated' && !this.#setupResumeAttempted) this.#tieUnsure = true;
      return;
    }
    if (!this.signInPage || !this.setupPairing || this.#setupEnded || state.kind !== 'authenticated'
      || state.enrollmentRequired || this.connect.enrolling || this.connect.tied || this.#setupResumeAttempted) return;
    this.#setupResumeAttempted = true;
    this.#setupResume = this.returnToSetup(false, true);
  }
  #loadTransfers() {
    const state = this.session.state;
    if (state.kind === 'authenticated' && !state.enrollmentRequired && (this.accountPage === 'account' || this.accountPage === 'business' || this.firstPage) && !this.transfers.loadAttempted) void this.transfers.load();
  }
  #loadBusinessOptions() {
    if (this.businesses.attempted) return;
    if (this.accountPage || (this.path === '/connect' && this.pairing.loaded && !this.pairing.businesses.length))
      void this.businesses.request();
  }
  #offerPasskeys() {
    if (this.path !== '/login' || this.session.state.kind !== 'anonymous' || !this.passkeys.preferred || this.#passkeyOffered || this.factorCodes.length || this.setupPairing) return;
    // Offering one starts a new sign-in, which would drop the password one that somebody already sent.
    if (this.authenticator.pending || this.authenticator.challenge) return;
    this.#passkeyOffered = true;
    void this.signInWithPasskey(true);
  }
  get place() { return accountPlace(this.path); }
  get accountPage() { return this.place?.page; }
  get sessionPage() {
    return !!this.accountPage || ['/connect', '/recover', '/operator/actions',operatorVenuesPath].includes(this.path);
  }
  /** The two pages where somebody signs in for a waiting box. */
  get signInPage() { return this.path === '/login' || this.path === '/connect-box'; }
  get copy() { return translations[this.locale]; }
  get enrollmentPage() {
    const state = this.session.state;
    if(this.ownerRecovery?.stage==='cancel'||this.ownerRecovery?.stage==='cancelled')return false;
    return state.kind === 'authenticated' && (this.setupPairing ? this.connect.enrolling : state.enrollmentRequired === true);
  }
  get completion() { return (this.path === '/signup' && !!this.link.token) || this.path === '/reset-password' || this.connect.stage === 'create'; }
  get operation() {
    if (this.path === '/signup') return this.link.token ? '/signup/complete' : '/signup/request';
    if (this.path === '/forgot-password') return '/password-reset/request';
    if (this.path === '/reset-password') return '/password-reset/complete';
    return this.path;
  }
  get requiresTurnstile() {
    return this.#turnstileEnabled && emailRequestDocument(this.path) && !this.completion && !this.link.invalid && !this.notice && !this.connect.active && (!this.connectEmail.sentTo || this.connectEmail.resending);
  }
  get showTurnstile() {
    const {resending, resendWaiting} = this.connectEmail;
    return this.requiresTurnstile && !(resending ? resendWaiting : this.waiting) && !this.pending && !this.#pageHidden;
  }
  checkResult(token: string | null) {
    const focusWasInCheck = token === null
      && this.root.querySelector('turnstile-widget')?.contains(document.activeElement);
    this.readFields();
    this.turnstileToken = token ?? '';
    if (token === null) {
      this.turnstileUnavailable = true;
      this.error = 'browserCheckFailed';
      // On the page of the code, "Resend code" starts the next check.
      this.connectEmail.resending = false;
    }
    this.draw();
    if (focusWasInCheck) this.#focusRefusal();
    if (token && this.connectEmail.resending) void this.connectEmail.ask();
  }
  retryTurnstile() {
    if (!this.turnstileSiteKey) {
      this.#carryEmailRequest(this.path);
      location.reload();
      return;
    }
    this.readFields();
    this.turnstileUnavailable = false;
    this.error = undefined;
    this.draw();
    this.root.querySelector<HTMLElement>('turnstile-widget')?.focus();
  }
  get #emailCooldown() {
    return this.#emailCooldowns.get(`${this.operation}:${this.fields.email.trim().toLowerCase()}`) ?? 0;
  }
  get waitingForSignupEmail() {
    return this.operation === '/signup/request' && this.#emailCooldown > (this.#serverCooldowns.get(this.operation) ?? 0);
  }
  get waiting() {
    if(this.path==='/reset-password'&&this.ownerRecovery.stage!=='idle')return this.ownerRecovery.waiting;
    if(this.path==='/operator/actions')return Math.max(this.session.waiting,this.cloudActions.waiting);
    if(this.path===operatorVenuesPath)return Math.max(this.session.waiting,this.cloudActions.waiting,this.operatorVenues.waiting,this.actionProof.waiting);
    if (this.path === '/recover') return Math.max(this.recovery.waiting, this.recoveryBackups.waiting, this.installations.waiting, this.session.waiting);
    if (this.path === '/connect') return Math.max(this.pairing.waiting, this.session.waiting);
    switch (this.accountPage) {
      case 'business': return Math.max(this.session.waiting, this.transfers.waiting, this.businesses.waiting, this.installations.waiting);
      case 'account': return Math.max(this.session.waiting, this.authenticator.waiting, this.passkeys.waiting, this.security.waiting, this.transfers.waiting, this.installations.waiting, this.alerts.waiting, this.businesses.waiting);
      case 'venues': return Math.max(this.session.waiting, this.place?.section==='email' ? this.remote.waiting : 0, this.firstPage ? this.transfers.waiting : 0, this.installations.waiting, this.backups.waiting, this.sentReports.waiting, this.countryFeatureRequests.waiting, this.translationConsent.waiting, this.diagnostics.waiting);
      case 'remoteAccess': return Math.max(this.session.waiting, this.installations.waiting, this.remote.waiting, this.actionProof.waiting);
      case 'billing': return Math.max(this.session.waiting, this.billing.waiting, this.actionProof.waiting);
      case 'staffHistory': return Math.max(this.session.waiting, this.businesses.waiting, this.staffHistory.waiting);
    }
    if (this.connect.stage) return this.connect.waiting;
    if (this.path === '/connect-box') return this.connect.active ? this.connect.waiting : this.connectEmail.waiting;
    const deadline = Math.max(this.#emailCooldown, this.#serverCooldowns.get(this.operation) ?? 0);
    return Math.max(0, Math.ceil((deadline - performance.now()) / 1000), this.path === '/login' ? Math.max(this.authenticator.waiting, this.passkeys.waiting, this.connect.waiting) : 0);
  }
  /** Every venue that was not removed, in any business. */
  get #venues() { return this.installations.installations.filter(i=>!i.portalRemovedAt); }
  get soleVenue() {
    const available=this.#venues;
    return available.length===1&&!this.installations.error ? available[0] : undefined;
  }
  get venueWord() { return this.#venues.length > 1 ? this.copy.venues : this.copy.venueTitle; }
  get venueLink() { return this.soleVenue ? '/account/venues/' + this.soleVenue.venueId : '/account'; }
  /** Cloud has said that this account has no venue. An unread or failed list says nothing. */
  get withoutVenues() { return this.installations.known && !this.installations.error && !this.#venues.length; }
  /** The list, the steps, or the page of the only venue. */
  get firstPage() {
    const {page, venueId, section} = this.place ?? {}, venues = this.#venues;
    return page === 'venues' && !section && (!venueId || venues.length === 1 && venues[0]!.venueId === venueId);
  }
  get selectedBusiness() {
    const rows = this.businesses.data?.businesses ?? [], id = this.place?.businessId;
    return id ? rows.find(row => row.id === id) : rows.length === 1 ? rows[0] : undefined;
  }
  /** The business of the venue that is open, or the only one this account is known to have. */
  get businessName() {
    if (this.accountPage === 'business' && this.selectedBusiness) return this.title();
    const venueId = this.place?.venueId, names = new Map<string, string | null | undefined>();
    for (const i of this.#venues) if (!venueId || i.venueId === venueId) names.set(i.legalBusinessId, i.overview?.businessName);
    if (!venueId) for (const b of this.businesses.data?.businesses ?? []) names.set(b.id, names.get(b.id) ?? b.legalName);
    return names.size === 1 ? [...names.values()][0] ?? undefined : undefined;
  }
  #openRestaurantBackups(venue: AccountInstallation) {
    if (!venue.canRevoke || ![undefined, 'backups'].includes(this.place?.section)) return;
    if (venue.overview?.needsPlan && [7,8].includes(venueStatus(venue)[0]) && !this.billing.loadAttempted
        && this.session.state.kind==='authenticated' && this.session.state.billingTrialAvailable) void this.billing.load();
    if (this.backups.venueId !== venue.venueId) {
      void this.backups.open(venue.venueId);
    }
  }
  #resolveVenue() {
    const {venueId, section} = this.place ?? {};
    const controller = this.installations;
    if ((!venueId && !['/account', '/account/venues'].includes(this.path)) || !controller.loaded || controller.pending) return;
    const target = controller.installations.find(i => !i.portalRemovedAt && i.venueId === venueId);
    if (target) {
      if (section && !venueSections(target).includes(section)) {
        dropAction(this);
        this.path = '/account/venues/' + target.venueId;
        history.replaceState(null, '', this.path);
      }
      if (controller.selectedOrganisation !== target.organisationId) controller.selectOrganisation(target.organisationId);
      if ((this.accountPage === 'remoteAccess' || this.place?.section === 'email') && this.remote.installationId !== target.installationId) {
        this.#remoteStopped = !!target.revokedAt;
        void this.remote.open(target.installationId, target.overview?.venueName, realVenue(target), this.place?.section==='email').then(() => {
          this.readOlderList();
        });
      }
      if (this.place?.section === 'reports' && this.sentReports.venueId !== target.venueId) void this.sentReports.open(target.venueId);
      this.#openRestaurantBackups(target);
      return;
    }
    if(venueId&&(controller.error==='unavailable'||controller.error==='limited'))return;
    const sole = !venueId && this.soleVenue;
    const next = sole ? '/account/venues/' + sole.venueId : venueId ? '/account/venues' : this.path;
    if (next !== this.path) {
      dropAction(this);
      this.path = next;
      history.replaceState(null, '', next);
      if (sole) this.#openRestaurantBackups(sole);
    }
  }
  get recoveryRestaurants() {
    return this.installations.visible.filter(i=>i.canRevoke && (i.environment==='test'||this.recovery.view?.acceptedSource!=='continuous'));
  }
  draw() {
    this.remote.expireForward();
    if(this.path==='/recover' && this.recoveryBackups.venueId &&
       (this.recovery.error==='recoveryTestOnly'||!this.recoveryRestaurants.some(i=>i.venueId===this.recoveryBackups.venueId))) {
      this.recoveryBackups.close();
      this.recovery.choose(undefined);
    }
    document.documentElement.lang = this.locale;
    const title = this.title(); document.title = `${title} · Waitron Cloud`;
    const focusedTitle=document.activeElement?.matches('main h1')?document.activeElement:null;
    render(screen(this), this.root);
    this.#watchPairing();
    if (this.connect.active) this.connect.settle();
    if(focusedTitle&&!focusedTitle.isConnected)this.focusHeading();
    clearTimeout(this.#timer);
    if (this.waiting || this.tieWaiting || this.connectEmail.resendWaiting || ((this.accountPage || this.path === '/recover') && this.session.state.kind === 'authenticated')) this.#timer = setTimeout(() => this.draw(), 1000);
  }
  venueTitle(i: AccountInstallation): string {
    return i.overview?.venueName ?? `${this.copy.venueTitle} · ${i.venueId.slice(0,8)}`;
  }
  openPlan(push=true){
    const b=this.billing;
    this.path='/account/billing/paid-plan';
    const state={fromBilling:push||history.state?.fromBilling,billingVenue:b.selected,billingOwner:this.session.state.kind==='authenticated'?this.session.state.accountId:undefined};
    if(push)history.pushState(state,'',this.path);
    else history.replaceState(state,'',this.path);
    b.planStep??=b.venue?.paymentMethods?.selected&&!b.pendingDebit?'tax':'method';
    if(push){this.draw();this.focusHeading();}
  }
  closePlan(){
    this.path='/account/billing';
    history.replaceState(null,'',this.path);
    this.billing.planStep=undefined;
  }
  title(): string {
    if(this.accountPage==='billing'&&this.billing.planStep)return this.copy.billingMove;
    const c = this.copy;
    if (this.connect.active) return this.connect.title();
    if (this.enrollmentPage) return c.enrollmentRequiredTitle;
    if (this.path === '/login' && this.factorCodes.length) return c.factorCodesTitle;
    if (this.path === '/login' && this.authenticator.challenge) return 'recoveryRequired' in this.authenticator.challenge?c.factorRecovery:'emailRequired' in this.authenticator.challenge?(this.authenticator.proofKind==='recovery'&&!this.authenticator.challenge.rememberBrowserAllowed?c.factorRecovery:c.emailCheckTitle):c.factorTitle;
    if (this.connect.stage) return this.connect.title();
    if (this.connectEmail.sentTo) return c.checkEmail;
    if (this.setupPairing && this.signInPage) return c.pairSetupSignIn;
    if(this.path==='/operator/actions')return c.cloudActionsTitle;
    if(this.path===operatorVenuesPath){
      const venue=this.operatorVenues.venue;
      return venue?venue.name??c.operatorUnnamedVenue:c.operatorFindVenue;
    }
    if (this.path === '/recover') return c.recoveryTitle;
    if (this.path === '/connect') return this.pairing.replacing ? c.pairReplaceTitle : c.connect;
    if (this.path === '/receive-business') return c.receiveBusinessTitle;
    if (this.notice) return c[this.notice === 'signupReady' ? 'completeSignup' : this.notice === 'resetReady' ? 'reset' : 'login'];
    if (this.requested) return c.checkEmail;
    if (this.path === '/signup') return c[this.link.token ? 'completeSignup' : 'signup'];
    if (this.path === '/forgot-password') return c.forgot;
    if (this.path === '/reset-password') return this.ownerRecovery.stage==='idle'?c.reset:c.ownerRecoveryTitle;
    const place = this.place, state = this.session.state;
    if (place?.venueId && state.kind === 'authenticated') {
      const venue = this.installations.visible.find(i => i.venueId === place.venueId);
      if (venue) {
        const name = this.venueTitle(venue), section = place.section && sectionNames(this, venue)[place.section];
        return section ? place.section === 'remove' ? section : section + ' · ' + name : name;
      }
    }
    if (place?.section) return sectionNames(this)[place.section] ?? this.venueWord;
    if (place?.page === 'venues') return !place.venueId && state.kind === 'authenticated' && this.withoutVenues ? c.connect : this.venueWord;
    if (place?.page === 'business') {
      const rows = this.businesses.data?.businesses ?? [], selected = this.selectedBusiness;
      return selected ? businessLabels(rows.map(b => b.legalName || c.unnamedBusiness))[rows.indexOf(selected)]!
        : this.multipleBusinesses ? c.recoveryOrganisation : c.pairBusiness;
    }
    if (place) return c[place.page];
    return c.login;
  }
  #carryEmailRequest(path: string) {
    // This carries only the operation IDs and language, never a code or a link's secret.
    saveEmailRequestReturn({path, pairingId: this.pairing.requestId, recoveryId: this.recovery.requestId, locale: this.locale});
  }
  /** Always a full load, so that Cloudflare's script never shares a page with a password, the app's key or recovery codes. The tab's record carries everything. */
  cross(path: string) {
    this.readFields();
    this.connectEmail.keepAddress();
    this.#leaving(true);
    location.assign(path);
  }
  /** Takes the current history entry, so Back does not land on an address that only leads here again. */
  #replace(path: string) {
    history.replaceState(null, '', path);
    this.navigate(path, false);
  }
  navigate(path: string, push = true, hash = '') {
    // Only the browser moving by itself, as Back does, can bring a # with it.
    const fragment = push ? hash : location.hash;
    const place = accountPlace(path, fragment);
    this.enteringRecipient = false;
    this.addingBusiness = path === '/account/business' && fragment === '#add';
    dropAction(this);
    this.root.querySelector<HTMLElement>('#account-menu:popover-open, #account-nav:popover-open')?.hidePopover();
    if (path === '/connect-box' || this.path === '/connect-box') {
      if (push) this.cross(path); else location.reload();
      return;
    }
    if (!push && this.turnstileSiteKey && path === '/signup' && new URLSearchParams(location.hash.slice(1)).has('token')) {
      // An email link can arrive as a fragment change in the tab where the widget already ran.
      this.#carryEmailRequest(path);
      location.reload();
      return;
    }
    if (this.#turnstileEnabled && push && (path !== this.path && (emailRequestDocument(path) || !!this.turnstileSiteKey)
      || emailRequestDocument(path) && !this.turnstileSiteKey)) {
      this.#carryEmailRequest(path);
      location.assign(path);
      return;
    }
    this.turnstileToken = '';
    this.turnstileUnavailable = false;
    this.sentReports.close();
    this.staffHistory.account(undefined);
    this.countryFeatureRequests.close();
    const venue=this.place?.venueId;
    if(!venue||place?.venueId!==venue){this.backups.close();this.remote.close();}
    // Opening the page again tries a failed read again.
    else if((this.place?.section==='email')!==(place?.section==='email')||
      !this.remote.view&&!this.remote.pending&&!this.remote.waiting)this.remote.close();
    this.backups.stopSelecting();
    if(this.place?.section==='remove'&&path!==this.path)this.installations.leaveRemoval();
    this.#signOutCheck = undefined;
    if (path !== '/connect' && (path !== '/login' || this.session.state.kind !== 'anonymous')) this.pairing.discardLinkedCode();
    const venueId=path===operatorVenuesPath&&this.path==='/login'?this.#operatorSignin?.venueId:undefined;
    if(path!=='/login')this.#operatorSignin=undefined;
    // The logo leads through / back to the sign-in page.
    if(push&&place?.focus)this.#remoteLink=place;
    if(!['/','/login',this.#remoteLink?.path].includes(path))this.#remoteLink=undefined;
    if(!['/','/login',this.#signInReturn].includes(path))this.#signInReturn=undefined;
    this.transfers.account(undefined);this.businesses.account(undefined);this.cloudActions.account(undefined);this.operatorVenues.account(undefined);
    this.billing.fence();
    if (path === '/login') this.passkeyFirst = this.passkeys.preferred;
    this.#passkeyAddRequest = undefined;
    this.actionProof.fence();this.#route++; this.path = path;
    const accountPage = this.accountPage;
    const session = this.session;
    const route = this.#route;
    // Keep the actions disabled through the session check that can start the page's guarded reads.
    const waitForSession = accountPage === 'venues' ? !this.installations.loaded || this.firstPage
      : accountPage === 'account' || accountPage === 'business' || accountPage === 'billing' || accountPage === 'remoteAccess' || accountPage === 'staffHistory' || path === '/connect' || path === '/recover';
    this.#routeEntrySession = waitForSession ? session : undefined;
    this.passkeys.fence(); this.security.fence(); this.authenticator.fence(); this.factorCodes = []; this.connect.reset();
    // Only failed preferences need a new navigation attempt; pending work keeps its attempt.
    if(!this.alerts.pending&&!this.alerts.loaded)this.alerts.loadAttempted=false;
    if(!this.translationConsent.pending&&!this.translationConsent.loaded)this.translationConsent.loadAttempted=false;
    if (push) history.pushState(path===operatorVenuesPath?{operatorVenueId:venueId}:null, '', path);
    this.link = this.#capture();
    this.#move(place);
    this.#openOwnerRecovery();
    if (this.link.recoveryId || this.link.invalid) this.recovery.open(this.link.recoveryId);
    this.locale = this.link.locale ?? this.locale;
    if(path===operatorVenuesPath)history.replaceState({...history.state,operatorVenueLocale:this.locale},'');
    this.root.querySelector<WtInput>('wt-input[name=password], wt-input[name=ownerRecoveryPassword]')?.maskPassword();
    this.fields = {email: this.#setupEmail, password: ''};
    this.errors = {}; this.error = undefined; this.notice = undefined; this.requested = false;
    this.pending = false;
    // Keep the cooldown across in-page navigation. Full reloads rely on the server limit.
    this.installations.showRecovery(path==='/recover');
    this.#resolveVenue();
    this.draw(); this.focusHeading();
    // A newly mounted card projects its heading into the page on its first update.
    const beforeProjection=document.activeElement;
    if(!beforeProjection?.matches("main h1"))queueMicrotask(()=>{
      if(route===this.#route&&document.activeElement===beforeProjection)this.focusHeading();
    });
    queueMicrotask(()=>{if(route===this.#route)this.#focusRemoteLink();});
    if (this.routeEntrySessionPending) {
      void session.check().finally(() => {
        if (route !== this.#route || session !== this.session) return;
        this.#routeEntrySession = undefined;
        this.draw();
      });
    } else if (this.sessionPage) void this.session.check();
    if (path === '/login' && this.#tieUnsure) void this.returnToSetup(false, true);
    this.#offerPasskeys();
  }
  follow(event: MouseEvent, path: string, skipCurrent = false, hash = '') {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const venue=this.soleVenue;
    const soleVenue=!!venue&&this.path==='/account/venues/'+venue.venueId&&['/','/account','/account/venues'].includes(path);
    const shown=path===this.path||soleVenue||path==='/account'&&this.path==='/account/venues';
    if (path === '/' && (soleVenue || ['/account', '/login'].includes(this.path))) this.#replace(path);
    else if (!skipCurrent || !shown) this.navigate(path, true, hash);
    else {
      this.root.querySelector<HTMLElement>('#account-menu:popover-open, #account-nav:popover-open')?.hidePopover();
      this.focusHeading();
    }
  }
  get awaitingFactorReply() {
    return this.#factorChange?.route === this.#route && this.#factorChange.session === this.session && this.authenticator.pending;
  }
  closeAccountSettings() {
    this.#replace('/account');
    this.root.querySelector<HTMLButtonElement>('[popovertarget="account-menu"]')?.focus();
  }
  openAccountSecurity(event: MouseEvent) {
    this.follow(event, '/account/settings');
    // The section is in a new card, which shows it only after its first update.
    if (event.defaultPrevented) queueMicrotask(() => this.root.querySelector<HTMLElement>('#account-security-heading')?.focus());
  }
  readFields() {
    const ownerPassword=this.root.querySelector('wt-input[name=ownerRecoveryPassword]')?.shadowRoot?.querySelector('input')?.value;if(ownerPassword!==undefined)this.ownerRecovery.password=ownerPassword;
    for(const [name,key] of [['newAccountPassword','newPassword'],['newAccountEmail','newEmail']] as const){
      const value=this.root.querySelector(`wt-input[name="${name}"]`)?.shadowRoot?.querySelector('input')?.value;if(value!==undefined)this.security[key]=value;
    }
    for (const [name,key] of [['factorPassword','password'],['factorProof','proofCode'],['factorConfirmation','confirmation']] as const) {
      const value=this.root.querySelector(`wt-input[name="${name}"]`)?.shadowRoot?.querySelector('input')?.value;
      if(value!==undefined)this.authenticator[key]=value;
    }
    const codeField='wt-input[name=actionProofCode]',codeInput=this.root.querySelector(`.action-window ${codeField}`)??this.root.querySelector(codeField);
    const actionCode=codeInput?.shadowRoot?.querySelector('input')?.value;if(actionCode!==undefined)this.actionProof.code=actionCode;
    const emailedCode=this.root.querySelector('wt-input[name=emailedCode]')?.shadowRoot?.querySelector('input')?.value;if(emailedCode!==undefined)this.connectEmail.code=emailedCode;
    const passkeyPassword=this.root.querySelector('wt-input[name="passkeyPassword"]')?.shadowRoot?.querySelector('input')?.value;
    if(passkeyPassword!==undefined)this.passkeys.password=passkeyPassword;
    const recoveryCode=this.root.querySelector('wt-input[name="recoveryCode"]')?.shadowRoot?.querySelector('input')?.value;if(recoveryCode!==undefined)this.recovery.code=recoveryCode;
    const code = this.root.querySelector('wt-input[name="pairingCode"]')?.shadowRoot?.querySelector('input')?.value;
    if (code !== undefined) this.pairing.code = code;
    for (const key of Object.keys(this.fields) as (keyof Fields)[]) {
      const value = this.root.querySelector(`wt-input[name="${key}"]`)?.shadowRoot?.querySelector('input')?.value;
      if (value !== undefined) this.fields[key] = value;
    }
  }
  setLocale(locale: Locale) {
    this.readFields();
    if (locale !== this.locale) {
      this.turnstileToken = '';
      this.turnstileUnavailable = false;
      if (this.error === 'browserCheckFailed') this.error = undefined;
    }
    this.locale = locale;
    if(this.path===operatorVenuesPath)history.replaceState({...history.state,operatorVenueLocale:locale},'');
    keepSetupLocale();
    try { localStorage.setItem('cloud.locale', locale); } catch { /* The current tab still changes language. */ }
    this.draw();
  }
  /** After a window went with its page. A new card shows its title only after its first update. */
  #focusTitleIfLost() { queueMicrotask(() => { if (document.activeElement === document.body) this.focusHeading(); }); }
  focusHeading() { this.root.querySelector<HTMLElement>('h1')?.focus(); }
  /** Starting another attempt clears the last refusal. A field that is still wrong keeps its message. */
  #clearRefusal() {
    this.error = undefined;
    if (this.signInPage && !this.enrollmentPage) {
      this.passkeys.error = undefined;
      if (!this.authenticator.requiredField) this.authenticator.error = undefined;
    }
    if (this.path === '/connect' && this.pairing.view?.state !== 'awaiting_local' && this.pairing.error !== 'pairCodeError' && this.pairing.error !== 'pairChoice') this.pairing.error = undefined;
    if (this.path === '/recover' && this.recovery.error !== 'pairCodeError') this.recovery.error = undefined;
  }
  /** After an attempt: the first field it marked, or else the red line. */
  #focusErrors() {
    queueMicrotask(() => {
      const field = [...this.root.querySelectorAll<WtInput | HTMLSelectElement>('wt-input, select')]
        .find(control => control instanceof HTMLSelectElement ? control.matches('[aria-invalid=true]') : control.error);
      if (field) field.focus(); else this.#focusRefusal();
    });
  }
  #focusRefusal() { focusRedLine(this.root); }
  async loadPairingBusinesses() {
    const route = this.#route;
    this.error = undefined;
    await this.pairing.load();
    if (route !== this.#route) return;
    if (this.pairing.error) this.#focusErrors(); else this.focusHeading();
  }
  async submitPairing() {
    const route = this.#route;
    this.readFields();
    this.#clearRefusal();
    const p=this.pairing,view=p.view,business=p.businesses.find(b=>b.legalBusinessId===p.selected);
    if(view?.state==='awaiting_cloud'&&business){
      const replacing=p.replacing?.installationId,code=p.code;
      return openAction(this,{
        name:'approve-venue',ask:false,proof:'enrolled',opener:this.root.querySelector<HTMLElement>('#submit'),
        heading:()=>replacing?this.copy.pairReplaceProof:this.copy.pairApproveProof,
        confirm:()=>replacing?this.copy.pairReplace:this.copy.pairApprove,
        valid:()=>p.view===view&&p.requestId===view.requestId&&p.code===code&&p.replacing?.installationId===replacing
          &&p.selected===business.legalBusinessId&&p.businesses.includes(business),
        run:async()=>{
          await p.approve();
          if(p.error==='actionProofUnavailable'){p.error=undefined;return 'proof';}
          return 'done';
        },
        failed:error=>{p.error=error;this.#focusErrors();},
        after:()=>p.businessError?this.root.querySelector<HTMLSelectElement>('select[name=legalBusinessId]'):p.error?redLineTarget(this.root.querySelector('#submit')?.closest('wt-form-actions'))??null:this.root.querySelector('h1'),
      });
    }
    if (this.pairing.view) await this.pairing.approve(); else await this.pairing.inspect();
    if (route !== this.#route) return;
    if (this.pairing.error) this.#focusErrors(); else this.focusHeading();
  }
  async inspectRecovery() {
    this.readFields();
    this.error = undefined;
    await this.recovery.inspect();
    if (this.recovery.error) this.#focusErrors();
  }
  async approveRecovery(opener:HTMLElement){
    const r=this.recovery,view=r.view,op=view?.operation;
    if(!view||(op?op.status!=='pending':view.state!=='awaiting_owner')||r.pending||r.waiting)return;
    const {code,venueId,source}=r;
    this.error=r.error=undefined;r.action='approve';
    return openAction(this,{
      name:'approve-recovery',ask:false,proof:'enrolled',opener,
      heading:()=>this.copy.recoveryProofRequired,confirm:()=>this.copy.recoveryApprove,
      valid:()=>r.view===view&&r.requestId===view.requestId&&r.code===code&&r.venueId===venueId&&r.source===source
        &&r.stopped&&r.acceptLoss&&!r.uncertain&&Date.parse(op?.expiresAt??view.expiresAt)>Date.now(),
      run:async()=>{
        await r.approve();
        if(r.error==='recoveryProofRequired'){r.error=undefined;return 'proof';}
        return 'done';
      },
      failed:error=>{r.error=error;this.#focusErrors();},
      after:()=>r.error?redLineTarget(opener.closest('wt-form-actions'))??this.root.querySelector('[role=alert]'):this.root.querySelector('h1'),
    });
  }
  async startPaymentMethod(kind:'card'|'direct_debit',opener:HTMLElement){
    const billing=this.billing,venue=billing.venue;
    if(!venue?.paymentMethods||billing.pending||billing.waiting)return;
    const focusFailure=()=>{const panel=this.root.querySelector<HTMLElement>('.billing-methods');if(panel&&billing.error)focusRedLine(panel);};
    billing.error=undefined;
    await openAction(this,{
      name:'payment-'+kind,ask:false,proof:'enrolled',opener,
      heading:()=>this.copy.verifyPaymentMethod,confirm:()=>kind==='card'?this.copy.billingAddCard:this.copy.billingAddDebit,
      valid:()=>billing.venue===venue&&!billing.pending&&!billing.waiting,
      run:async()=>{
        await billing.startMethod(kind);
        if(billing.error==='billingProofRequired'){billing.error=undefined;return 'proof';}
        return 'done';
      },
      after:()=>{focusFailure();return null;},
      failed:error=>{billing.error=error;billing.errorAction='start';focusFailure();},
    });
  }
  focusMenuStatus(id:string) {
    const line=this.root.querySelector<HTMLElement>('#guest-menu-status-'+id);
    if(line){line.hidden=false;line.focus();}
  }
  #focusRemoteLink() {
    const link = this.#remoteLink, id = this.remote.installationId;
    if (!link || link.path !== this.path || !id || this.remote.pending) return;
    this.#remoteLink = undefined;
    if (link.focus === 'menuNotice') queueMicrotask(() => this.focusMenuStatus(id));
    else {
      const heading = this.root.querySelector<HTMLElement>('#remote-name-public');
      // The card must render its slot before the heading can receive focus.
      queueMicrotask(() => {
        if (document.activeElement === document.body || document.activeElement?.matches('main h1')) heading?.focus();
      });
    }
  }
  /** The venue list was read before the latest change of the open venue's settings. */
  get #listBehind(){
    const {view}=this.remote;
    return !!view&&this.installations.installations.some(i=>i.installationId===view.installationId&&i.revision<view.revision);
  }
  /** Call it once after an action that may have brought newer settings, never while drawing: a refused read must not start another. */
  readOlderList(){
    if(this.#listBehind)void this.installations.load();
  }
  focusPublicAddress(){
    if(document.activeElement===document.body)this.root.querySelector<HTMLElement>('#remote-name-public')?.focus();
  }
  async applyDomain():Promise<ActionResult>{
    const r=this.remote;
    await r.apply();
    if(r.error==='actionProofUnavailable'){r.error=undefined;return 'proof';}
    if(r.notice)void this.installations.load();
    else this.readOlderList();
    return 'done';
  }
  async beginOwnerRecovery(){const route=this.#route;this.link.token=undefined;this.error=undefined;await this.ownerRecovery.act('begin',this.locale);this.#showOwnerRecovery(route);}
  async startEmailRecovery(){const route=this.#route;await this.ownerRecovery.act('email-start',this.locale);this.#showOwnerRecovery(route);}
  #showOwnerRecovery(route:number){if(route!==this.#route)return;this.draw();if(this.ownerRecovery.error)this.#focusErrors();else this.focusHeading();}
  #openOwnerRecovery(){
    const link=this.path==='/reset-password'&&!this.link.invalid?this.link:undefined;
    this.ownerRecovery.open(link?.token,link?.cancelRecoveryToken);
    this.link.cancelRecoveryToken=undefined;
  }
  async submit() {
    if (!this.pending) this.cancelling = false;
    if (this.signInPage && this.#setupEnded && !await this.#returnEndedSetup(true)) return;
    if(this.path==='/reset-password'&&this.ownerRecovery.stage!=='idle'){const route=this.#route;this.readFields();await this.ownerRecovery.submit(this.locale);this.#showOwnerRecovery(route);return;}
    if(this.path==='/operator/actions'){await this.proposeCloudAction();return;}
    if(this.path==='/login' && this.authenticator.challenge){await this.completeFactorLogin();return;}
    if(this.path==='/login' && this.factorCodes.length)return;
    if(this.path==='/recover'){await this.inspectRecovery();return;}
    if (this.accountPage || this.enrollmentPage) return;
    if (this.path === '/connect') { await this.submitPairing(); return; }
    if (this.pending || this.waiting || (this.signInPage && this.passkeys.pending)) return;
    this.readFields(); this.errors = {}; this.error = undefined;
    if (this.signInPage) this.passkeys.fence();
    if (this.connectEmail.sentTo) { await this.connectEmail.check(); return; }
    const f = this.fields;
    const emailNeeded = this.path === '/login' ? !this.connect.stage : !this.completion;
    const passwordNeeded = this.path === '/login' || this.completion;
    if (emailNeeded) f.email = f.email.trim();
    if (emailNeeded && !validEmail(f.email)) this.errors.email = 'emailError';
    if (passwordNeeded && (new TextEncoder().encode(f.password).length > 1024 || (this.completion ? [...f.password].length < 15 : !f.password)))
      this.errors.password = new TextEncoder().encode(f.password).length > 1024 ? 'passwordLong' : this.completion ? 'passwordHelp' : 'requiredPassword';
    if (Object.keys(this.errors).length) { this.draw(); this.#focusErrors(); return; }
    if (this.link.invalid || (this.path === '/reset-password' && !this.link.token)) return;
    if (this.path === '/connect-box') { await this.connectEmail.ask(); return; }
    if (this.connect.stage) {
      if (this.#mayBeTied && !await this.settleTie()) return;
      const route = this.#route;
      await this.connect.sendPassword();
      if (route !== this.#route) return;
      this.draw();
      if (this.error || this.errors.password) this.#focusErrors();
      return;
    }
    if(this.path==='/login'){
      const route=this.#route;const previouslyAnonymous=this.session.state.kind==='anonymous';const result=await this.authenticator.startLogin(f.email,f.password,this.locale);this.fields.password='';
      if(route!==this.#route)return;await this.#factorLoginResult(result,route,previouslyAnonymous);return;
    }
    let path: string; let body: Record<string, string>;
    if (this.path === '/signup' && this.link.token) {
      path = '/signup/complete'; body = {token: this.link.token, password: f.password, locale: this.locale};
    } else if (this.path === '/reset-password') { path = '/password-reset/complete'; body = {token: this.link.token!, password: f.password, locale: this.locale}; }
    else {
      path = this.path === '/signup' ? '/signup/request' : '/password-reset/request';
      body = {email: f.email, locale: this.locale};
      if (this.requiresTurnstile) {
        if (!this.turnstileToken) {this.draw(); return;}
        body.turnstileToken = this.turnstileToken;
        this.turnstileToken = '';
      }
    }
    this.pending = true; const route = this.#route;
    this.draw();
    const result = await accountRequest(path, body);
    // A late reply still sets the wait for the operation that sent it.
    if (!result.ok && result.code !== 'signup_rate_limited') this.#serverCooldowns.set(path, Math.max(this.#serverCooldowns.get(path) ?? 0, performance.now() + result.retryAfterMs));
    if (route !== this.#route) return;
    this.pending = false;
    if (result.ok) {
      if (path.endsWith('/request')) {
        this.requested = true;
        this.#emailCooldowns.set(`${this.operation}:${body.email!.trim().toLowerCase()}`,
          performance.now() + (path === '/signup/request' ? 300_000 : 60_000));
      }
      else { this.notice = path.startsWith('/signup/') ? 'signupReady' : 'resetReady'; this.link = {invalid: false}; this.fields.password = ''; }
    } else {
      const cause = bodyRefusal(result);
      if (cause) this.error = `${path.startsWith('/signup/')&&path.endsWith('/complete')?'accountCreate':path==='/password-reset/complete'?'accountPassword':path==='/password-reset/request'?'accountReset':'account'}Request${cause}`;
      else if (result.code === 'password_compromised') this.errors.password = 'passwordCompromised';
      else this.error = result.code === 'browser_check_failed' ? 'browserCheckFailed'
        : result.code === 'signup_rate_limited' ? 'signupConnectionLimited'
        : result.code === 'signup_domain_limited' ? 'signupDomainLimited'
        : result.code === 'link_unavailable' ? 'linkUnavailable'
        : result.code === 'credentials_invalid' ? 'credentials'
        : result.status === 429 ? 'limited' : result.status === 403 ? 'forbidden'
        : result.status === 0 ? (path.endsWith('/complete') ? 'uncertain' : 'unavailable')
        : result.status >= 500 ? (path.endsWith('/complete') && result.code !== 'temporarily_unavailable' ? 'uncertain' : 'unavailable') : 'invalid';
    }
    this.draw(); if (this.error || Object.keys(this.errors).length) this.#focusErrors(); else this.focusHeading();
  }
  #signedInPath(){return this.#operatorSignin?.path??(this.recovery.requestId?'/recover':this.pairing.requestId?'/connect':this.#signInReturn??'/account');}
  get #setupEnded() { return !!this.setupPairing && Date.now() >= this.#setupEndsAt; }
  #watchSetup(delay?: number) {
    clearTimeout(this.#setupTimer);
    // A clock moved back must not put the end more than an hour away.
    this.#setupEndsAt = Math.min(this.#setupEndsAt, Date.now() + setupLifetimeMs);
    // Once the wait is over Cloud is asked, whatever this device's clock says by then.
    if (this.setupPairing) this.#setupTimer = setTimeout(() => { this.#setupEndsAt = 0; void this.#returnEndedSetup(); }, Math.max(0, delay ?? this.#setupEndsAt - Date.now()));
  }
  /** True when the request is still live, so a press can go on. */
  setupLive() { return this.#returnEndedSetup(true); }
  async #returnEndedSetup(press = false): Promise<boolean> {
    if (!this.#setupEnded) { this.#watchSetup(); return true; }
    if (!this.#setupReturn && this.#setupReturnHeld()) return false;
    this.#setupReturn ??= this.#askEndedSetup(this.setupPairing!, press).finally(() => { this.#setupReturn = undefined; });
    const live = await this.#setupReturn;
    if (press && !live && this.error) this.#focusRefusal();
    return live;
  }
  #setupReturnHeld() {
    // Recovery codes are shown once, so only their own button leaves the page.
    if (this.factorCodes.length && !this.connect.codesSaved) return true;
    if (!this.pending && !this.authenticator.pending) return false;
    this.#watchSetup(1000);
    return true;
  }
  /** This device's clock may be wrong, so Cloud decides: onlyIfEnded never cancels a live request. */
  async #askEndedSetup(link: SetupPairingLink, press: boolean) {
    const route = this.#route, {requestId, state} = link;
    if (press) { this.#clearRefusal(); this.pending = true; this.draw(); }
    const reply = await this.#request<{returnUrl: string; remainingMs?: number}>('/pairing/cancel', {requestId, state, onlyIfEnded: 'true'});
    if (this.setupPairing?.requestId !== requestId) return false;
    if (route !== this.#route) { this.#watchSetup(0); return false; }
    if (press) this.pending = false;
    if (reply.ok && reply.value.remainingMs !== undefined) {
      this.#setupEndsAt = Date.now() + reply.value.remainingMs;
      storeSetupPairingLink(link, this.#setupEndsAt);
      this.#watchSetup();
      if (this.error === 'pairUnavailable' && this.returnRow === 'back') this.error = undefined;
      this.draw();
      if (!press) this.#resumeSetup();
      return true;
    }
    if (this.#setupReturnHeld()) return false;
    if (reply.ok && this.#goToBox(link, reply.value.returnUrl, true)) return false;
    this.error = 'pairUnavailable'; this.returnRow = 'back';
    if (!reply.ok && reply.code === 'pairing_unavailable') {
      if (this.path === '/connect-box') { markSetupTaken(); this.#leaving(true); location.replace('/login'); return false; }
      if (this.connect.active || this.connect.stage || this.connect.passwordPage) this.error = 'connectTakenBefore';
      // Someone else's sign-in used it, so this is now an ordinary sign-in page.
      forgetSetupPairingLink(); this.setupPairing = this.returnRow = undefined;
    } else if (!reply.ok && (reply.status === 0 || reply.status === 429 || reply.status >= 500)) this.#watchSetup(30_000);
    this.draw();
    return false;
  }
  #request: typeof accountRequest = async <T>(...args: Parameters<typeof accountRequest>) => {
    const reply = await accountRequest<T>(...args); this.connect.heard(args[0], reply);
    if (!reply.ok && reply.code === 'pairing_expired') { this.#setupEndsAt = 0; this.#watchSetup(); }
    if (!reply.ok && reply.status === 401 && this.enrollmentPage && this.setupPairing) void this.session.check({fresh: true});
    return reply;
  };
  #goToBox({requestId, state}: SetupPairingLink, returnUrl: string, cancel: boolean) {
    const url = URL.parse(returnUrl);
    if (!url || url.protocol !== 'https:' || url.pathname !== '/cloud/pairing/callback'
      || url.username || url.password || url.hash || url.searchParams.size !== 3
      || url.searchParams.get('request_id') !== requestId || url.searchParams.get('state') !== state
      || !(cancel ? ['access_denied', 'expired'].includes(url.searchParams.get('error') ?? '')
        : /^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('code') ?? ''))) return false;
    forgetSetupPairingLink();
    this.#sentToBox = true;
    this.#leaving(true);
    location.replace(url.href);
    return true;
  }
  /** A slow box leaves this page on screen: recovery codes shown now would be lost, so nothing can be pressed. */
  #leaving(leaving: boolean) {
    if (this.root.inert === leaving) return;
    this.root.inert = this.pending = leaving;
    this.draw();
  }
  /** A reload forgets a failed return, and without the session nothing else says that an earlier sign-in is there. */
  get #mayBeTied() { return !!this.setupPairing && (this.#tieUnsure || this.session.state.kind === 'unavailable'); }
  /** The wait of the passkey button of a waiting box, and of a step after the password that would first repeat the return. */
  get tieWaiting() {
    const {challenge} = this.authenticator;
    if (this.path === '/connect-box') return this.connect.active || this.connectEmail.sentTo ? 0 : Math.max(this.connect.authorizeWaiting, this.passkeys.waiting);
    return this.path === '/login' && this.setupPairing && challenge && challenge === this.#tieStep ? this.connect.authorizeWaiting : 0;
  }
  /** An earlier sign-in may still hold the request when the return to the box failed, and Cloud then refuses every new one. True when a new one may go ahead; a return refused only for the moment is said in the caller's row instead.
   * Awaited only when the request may be held: any other wait before the caller is pending lets a second press through. */
  async settleTie(row: {error: keyof Copy | undefined} = this) {
    if (!this.#mayBeTied) return true;
    const route = this.#route;
    row.error = undefined;
    await this.returnToSetup(false, true);
    if (route !== this.#route || this.pending) return false;
    if (!this.#tieUnsure) return true;
    row.error = this.connect.returnError;
    this.draw();
    this.#focusRefusal();
    return false;
  }
  async returnToSetup(cancel = false, resume = false, passkey = false) {
    const link = this.setupPairing;
    if (!link || this.pending) return;
    const route = this.#route;
    if (!resume) this.#clearRefusal();
    this.pending = true; this.cancelling = cancel;
    this.draw();
    const {requestId, state} = link;
    const reply = await this.#request<{returnUrl: string}>(cancel ? '/pairing/cancel' : '/pairing/authorize',
      cancel ? {requestId, state} : {...link});
    if (route !== this.#route) return;
    if (!cancel) this.#tieUnsure = !reply.ok && (reply.status === 0 || reply.status === 429 || reply.status >= 500);
    if (reply.ok && this.#goToBox(link, reply.value.returnUrl, cancel)) return;
    this.pending = false;
    // The session has ended: the box is told, and the person starts again there.
    if (!reply.ok && reply.status === 401 && !cancel && this.connect.tied) { await this.returnToSetup(true); return; }
    if (!resume) { this.error = 'pairUnavailable'; this.returnRow = cancel ? 'back' : passkey ? 'passkey' : undefined; }
    this.draw();
    if (!resume) this.#focusRefusal();
  }
  async #factorLoginResult(result:'authenticated'|'tied'|'factor'|'reconcile'|false,route:number,previouslyAnonymous:boolean,challenge?:AuthenticatorController['challenge']) {
    if (this.setupPairing && result === 'tied') { this.connect.tie(true); await this.returnToSetup(); return; }
    if (result === 'reconcile' && this.setupPairing && challenge) {
      // The lost reply may have tied the sign-in, and only Cloud knows.
      await this.returnToSetup(false, true);
      if (route !== this.#route || this.pending) return;
      this.#tieStep = challenge;
      if (!('emailRequired' in challenge)) result = false;
    }
    if (this.setupPairing && (result === 'authenticated' || result === 'reconcile')) {
      // An email or password-only session can enrol a stronger method. It connects the box only by saving the account's first method.
      history.replaceState({...history.state, setupEnrollment: true}, '', location.pathname);
      this.#setupResumeAttempted = true;
      this.session.dispose(); this.session = this.#session();
      await this.session.check();
      if (route === this.#route) {
        if (this.authenticator.error) this.#focusErrors();
        else this.focusHeading();
      }
      return;
    }
    if(result==='authenticated'||result==='tied'){this.session.dispose();this.session=this.#session();this.navigate(this.#signedInPath());return;}
    if(result==='reconcile'){
      this.session.dispose();this.session=this.#session();await this.session.check();
      if(route!==this.#route)return;
      if(previouslyAnonymous&&this.session.state.kind==='authenticated'){this.navigate(this.#signedInPath());return;}
    }
    this.draw();if(this.authenticator.error)this.#focusErrors();else this.focusHeading();
  }
  /** The password after an emailed code is right. Without an answer, only the new session shows it. */
  async passwordAccepted(answer?: CodeSignIn) {
    const route = this.#route;
    if (answer && 'challengeToken' in answer) {
      this.pending = false;
      this.authenticator.startStep(answer);
      await this.#factorLoginResult('factor', route, false);
      return;
    }
    if (answer?.setupTied) {
      this.pending = false;
      await this.#factorLoginResult('tied', route, false);
      return;
    }
    if (!answer) {
      // The lost reply may have tied the sign-in, and only Cloud knows.
      this.pending = false;
      await this.returnToSetup(false, true);
      if (route !== this.#route || this.pending) return;
      this.pending = true;
    }
    await this.#factorLoginResult('authenticated', route, false);
    if (route === this.#route) this.pending = false;
  }
  async completeFactorLogin() {
    if (this.#setupEnded && !await this.#returnEndedSetup(true)) return;
    this.readFields();
    this.error = undefined;
    // An older doubt is another sign-in's, which must not replace the code typed here.
    if (this.#tieUnsure && this.#tieStep === this.authenticator.challenge && !await this.settleTie()) return;
    const route = this.#route, previouslyAnonymous = this.session.state.kind === 'anonymous';
    const {challenge, proofCode} = this.authenticator, older = !!this.setupPairing && this.#tieUnsure;
    let result = await this.authenticator.completeLogin(this.setupPairing);
    if (older && result === 'reconcile') {
      // Repeating the return would connect the older sign-in, so the code stays for the next press.
      Object.assign(this.authenticator, {challenge, proofCode, error: 'requestFailed'});
      result = false;
    }
    if (route === this.#route) await this.#factorLoginResult(result, route, previouslyAnonymous, challenge);
  }
  /** Runs a change whose answer can hold the recovery codes, so an ended session or a failed check waits for that answer. */
  async changeFactor<T>(run: () => Promise<T>, wentThrough = (result: T) => !!result): Promise<T | false> {
    // Both presses of a double click get here, and only the first one sends anything.
    if (this.authenticator.pending) return false;
    const {session} = this, change = this.#factorChange = {route: this.#route, session, heard: undefined as SessionState | undefined};
    const same = () => change.route === this.#route && session === this.session;
    let done = false;
    try {
      const result = await run();
      done = wentThrough(result);
      return same() && result;
    } finally {
      if (this.#factorChange === change) this.#factorChange = undefined;
      if (!done && change.heard && same()) this.#sessionChanged(change.heard);
    }
  }
  async manageFactor(action:'begin'|'activate'|'regenerate'|'remove'|'cancel'|'refresh',passkeyRecovery=false){
    this.readFields();const route=this.#route;
    if(!['activate','cancel','refresh'].includes(action)&&!await this.#requireActionProof())return;
    if(route!==this.#route||this.pending)return;
    if(action==='begin'||action==='cancel'||action==='refresh'){
      if(action==='refresh')this.security.editing.authenticator=false;
      await this.authenticator[action]();
      if(route===this.#route){
        this.#finishSecurityAction(this.authenticator.error?'.authenticator':undefined);
        if(action==='cancel'&&!this.authenticator.error)await focusControl(this.root,'#edit-authenticator');
      }
      return;
    }
    if(await this.#changeFactor(action)||route!==this.#route||!this.authenticator.error)return;
    if(!passkeyRecovery){
      if(this.authenticator.requiredField==='confirmation')await focusControl(this.root,'wt-input[name=factorConfirmation]');
      else if(this.authenticator.setupFailed)this.#finishSecurityAction('.authenticator');
      return;
    }
    this.#showFactorErrorInPasskeys();this.draw();
    const alert=this.root.querySelector<HTMLElement>('.passkeys [role=alert]');if(alert){alert.tabIndex=-1;alert.focus();}
  }
  #showFactorErrorInPasskeys(){
    this.passkeys.addFailed=false;
    this.passkeys.error=this.authenticator.error==='credentials'?'actionProofUnavailable':this.authenticator.error;this.authenticator.error=undefined;
  }
  /** True once the change has signed the person out and left for the sign-in page. */
  async #changeFactor(action:'activate'|'regenerate'|'remove'):Promise<boolean>{
    const route=this.#route,run=()=>this.authenticator[action]();
    const result=await(action==='remove'?run():this.changeFactor(run));if(route!==this.#route||!result)return false;
    const codes=typeof result==='object'&&result.recoveryCodes?[...result.recoveryCodes]:[];
    this.session.dispose();this.session=this.#session();
    // Clear ended account authority before the login view can start another sign-in.
    this.#sessionChanged(this.session.state);this.navigate('/login');
    // Keep the committed one-time reply in this view after navigation fences all earlier authority.
    this.factorCodes=codes;this.notice=result==='reconcile'?'factorChangeUncertain':action==='remove'?'factorRemoved':action==='regenerate'?'recoveryCodesChanged':'factorChanged';this.draw();this.focusHeading();
    void this.session.check();
    return true;
  }
  /** `passkeyRecovery`: pressed among the passkeys, by an account without an app. */
  askFactor(action:'begin'|'regenerate'|'remove',passkeyRecovery=false,opener?:HTMLElement|null){
    if(this.enrollmentPage||this.connect.active){void this.manageFactor(action,passkeyRecovery);return;}
    const remove=action==='remove',f=this.authenticator;
    if(action==='begin'){
      void openAction(this,{name:'factor-begin',ask:false,proof:'any',opener,
        heading:()=>f.status?.active?this.copy.verifyReplaceApp:this.copy.verifySetupApp,confirm:()=>f.status?.active?this.copy.factorReplace:this.copy.factorEnable,
        run:async()=>{
          if(f.waiting)return {error:'limited'};
          await f.begin();
          if(f.enrolment)return 'done';
          return f.error==='actionProofUnavailable'?this.#refused(f):{error:f.error??'requestFailed'};
        },
        failed:error=>{f.error=error;f.setupFailed=true;this.#finishSecurityAction('.authenticator');},
        after:()=>this.root.querySelector('wt-input[name=factorConfirmation]')});
      return;
    }
    this.#askSecurityChange(action,{name:`factor-${action}`,danger:remove,opener,
      verifyHeading:()=>remove?this.copy.verifyRemoveApp:f.status?.recoveryCodesRemaining===0?this.copy.verifyAddCodes:this.copy.verifyReplaceCodes,
      heading:()=>remove?this.copy.factorRemoveAsk:f.status?.recoveryCodesRemaining===0?this.copy.factorCreateCodesAsk:this.copy.factorRegenerateAsk,
      confirm:()=>remove?this.copy.factorRemove:f.status?.recoveryCodesRemaining===0?this.copy.factorAddCodes:this.copy.factorReplaceCodes,
      valid:()=>!!f.status?.active||!remove&&!!this.passkeys.passkeys.length,
      run:async()=>{
        if(f.waiting)return {error:'limited'};
        f.error=undefined;
        if(await this.#changeFactor(action))return 'closed';
        if(passkeyRecovery&&f.error==='credentials')f.error='actionProofUnavailable';
        const refused=this.#refused(f);
        if(typeof refused==='object'&&refused.error==='staffHistoryUnverified')f.error=undefined;
        return refused;
      }});
  }
  /** Asks about a change to how the person signs in, once what the window says of it has been read again. */
  #askSecurityChange(change:{passkey:string}|'regenerate'|'remove',request:{verifyHeading:()=>string}&Pick<ActionRequest,'name'|'danger'|'opener'|'heading'|'confirm'|'valid'|'after'|'run'>){
    if(this.action)return;
    let read:SecurityRead|undefined;
    void openAction(this,{...request,ask:true,proof:'any',body:()=>afterSecurityChange(this,change,read),ready:()=>!!read});
    const asked=this.action as OpenAction|undefined;
    void Promise.all([this.passkeys.reread(),this.authenticator.reread(),this.transfers.reread()]).then(([passkeys,app,transfers])=>{
      read={passkeys,app,transfers};
      if(asked&&this.action===asked)this.draw();
    });
  }
  /** What a change that did not happen came to. The caller clears earlier errors, so none means that nothing was sent. */
  #refused(from:{error:keyof Copy|undefined}):ActionResult{
    if(from.error==='forbidden'&&(from===this.passkeys||from===this.authenticator))return {error:'staffHistoryUnverified'};
    if(from.error==='factorRequestInterrupted')return {error:'requestBodyInterrupted'};
    if(from.error==='factorRequestSize')return {error:'actionRequestSize'};
    if(from.error==='factorRequestFormat')return {error:'actionRequestFormat'};
    if(from.error!=='actionProofUnavailable')return {error:from.error??'requestFailed'};
    from.error=undefined;return 'proof';
  }
  async signInWithPasskey(autofill = false) {
    if (!autofill && !this.#sessionHeard && !await this.#firstSessionAnswer()) return;
    const unchanged = this.#signInUnchanged();
    if (this.#setupEnded) {
      if (!await this.#returnEndedSetup(true)) return;
      await this.#setupResume;
      if (this.pending || !unchanged()) return;
    }
    if (!autofill) {
      this.#clearRefusal();
      if (this.#mayBeTied && !(await this.settleTie(this.passkeys) && unchanged())) return;
    }
    const route = this.#route;
    this.authenticator.fence();this.factorCodes=[];
    const result = await this.passkeys.signIn(autofill, false, this.setupPairing);
    if (route !== this.#route) return;
    if (!result) { if (!autofill && this.passkeys.error) this.#focusUnlessTyping(); return; }
    if (this.setupPairing) {
      // This session holds the request now, so only the return can be tried again, not another sign-in.
      if (result === 'authenticated') this.connect.tie(true);
      await this.returnToSetup(false, false, !this.connect.tied);
      return;
    }
    this.session.dispose(); this.session = this.#session();
    if (result === 'authenticated') { this.navigate(this.#signedInPath()); return; }
    await this.session.check();
    if (route === this.#route && this.session.state.kind !== 'authenticated') { this.draw(); if (!autofill) this.#focusUnlessTyping(); }
  }
  /** Call before a wait. The function it returns says, after the wait, whether page, session, account and waiting box are still the same. */
  #signInUnchanged(link = this.setupPairing) {
    const route = this.#route, {session} = this;
    const account = () => session.state.kind === 'authenticated' ? session.state.accountId : undefined, before = account();
    return () => route === this.#route && session === this.session && link === this.setupPairing && before === account();
  }
  /** The first answer drops a passkey sign-in already under way when it names an account, so the press waits for it. True when the sign-in may start: page, session, account and waiting box are still the same, and nothing else is under way. */
  async #firstSessionAnswer() {
    if (this.passkeys.pending) return false;
    const route = this.#route, session = this.session, link = this.setupPairing;
    // As at the start of any passkey sign-in: a password still being sent would replace the session waited for.
    this.authenticator.fence();
    this.passkeys.pending = true;
    this.draw();
    await session.check();
    if (route !== this.#route || session !== this.session) return false;
    this.passkeys.pending = false;
    const unchanged = this.#signInUnchanged(link);
    await this.#setupResume;
    this.draw();
    return unchanged() && !this.pending && !this.enrollmentPage;
  }
  // The fields stay open while a passkey is checked, so someone can already be typing a password.
  #focusUnlessTyping() { if (!this.root.querySelector('wt-input:focus-within')) this.#focusRefusal(); }
  async #writeCloudAction(write:()=>Promise<void>){
    if(!await this.#requireActionProof())return;
    const route=this.#route;
    await write();
    if(route===this.#route&&this.cloudActions.error==='actionProofUnavailable')await this.#requireActionProof();
  }
  proposeCloudAction(){return this.#writeCloudAction(()=>this.cloudActions.propose());}
  decideCloudAction(request:CloudActionRequest,decision:'approved'|'rejected'){return this.#writeCloudAction(()=>this.cloudActions.decide(request,decision));}
  async loadOperatorVenues(){
    const route=this.#route;
    await this.cloudActions.load();
    if(route===this.#route&&this.cloudActions.view?.operatorVenues&&this.link.operatorVenueId)
      await this.operatorVenues.read(this.link.operatorVenueId);
  }
  async openOperatorVenue(event:MouseEvent,venue:OperatorVenue){
    if(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    history.pushState({operatorVenueId:venue.id,operatorVenueLocale:this.locale},'',operatorVenuesPath);
    this.link.operatorVenueId=venue.id;
    const route=++this.#route;
    this.operatorVenues.clear();
    await this.operatorVenues.read(venue.id);
    if(route===this.#route)this.focusHeading();
  }
  async revealOperatorEmail(){
    const route=this.#route;
    await this.operatorVenues.revealEmail();
    if(route===this.#route)this.root.querySelector<HTMLElement>('#operator-owner-email, #operator-email-refusal')?.focus();
  }
  async hideOperatorFeature(requestId:string,commentId?:string){
    const controller=this.operatorVenues;
    if(!this.cloudActions.view?.operatorFeatureRequests||(commentId?
      controller.confirmCommentId!==commentId||controller.comments?.requestId!==requestId:controller.confirmFeatureId!==requestId))return;
    this.#operatorProofTarget=commentId?`#confirm-comment-${commentId}`:`#confirm-feature-${requestId}`;
    if(!await this.#requireActionProof()||this.link.operatorVenueId)return;
    const route=this.#route;
    if(commentId)await controller.hideComment(requestId,commentId);
    else await controller.hideFeature(requestId);
    if(route!==this.#route)return;
    if(controller.error==='actionProofUnavailable')await this.#requireActionProof();
    else if(!controller.confirmFeatureId&&!controller.confirmCommentId){
      const target=commentId?this.root.querySelector<HTMLElement>(`#show-comments-${requestId}`):null;
      (target??this.root.querySelector<HTMLElement>('#operator-feature-requests'))?.focus();
    }
  }
  #operatorProofTarget='#operator-venue-switch';
  async resumeOperatorPaidMail(venue:OperatorVenue){
    this.#operatorProofTarget='#operator-paid-mail-resume';
    if(!await this.#requireActionProof())return;
    const route=this.#route;
    await this.operatorVenues.resumePaidMail(venue);
    if(route!==this.#route)return;
    if(this.operatorVenues.resumedPaidMail)this.root.querySelector<HTMLElement>('#operator-paid-mail-status')?.focus();
    if(this.operatorVenues.error==='actionProofUnavailable')await this.#requireActionProof();
  }
  #focusOperatorAction(){
    const target=this.root.querySelector<HTMLElement>(this.#operatorProofTarget)
      ??this.root.querySelector<HTMLElement>('#operator-venue-switch');
    target?.focus();
  }
  async setOperatorVenue(venue:OperatorVenue){
    this.#operatorProofTarget='#operator-venue-switch';
    if(!await this.#requireActionProof())return;
    await this.operatorVenues.set(venue);
    if(this.operatorVenues.error==='actionProofUnavailable')await this.#requireActionProof();
  }
  async #requireActionProof(add?: PasskeyAddRequest) {
    const current = this.sameView();
    this.#passkeyAddRequest = add;
    const proved = await this.actionProof.ensure();
    if (!current() || (add && add !== this.#passkeyAddRequest)) return false;
    if (proved) {
      if (add) this.#passkeyAddRequest = undefined;
      return true;
    }
    this.draw();
    this.root.querySelector<HTMLElement>('#action-proof-heading')?.focus();
    return false;
  }
  get verifyingToAddPasskey() { return !!this.#passkeyAddRequest && !this.#passkeyAddRequest.app; }
  get provingFirstMethod() { return !!this.#passkeyAddRequest; }
  /** Asks for the emailed code that this session has not given yet, then goes on with the passkey or the app. */
  proveFirstMethod(app: boolean) {
    if (this.session.state.kind !== 'authenticated') return;
    this.passkeys.error = this.authenticator.error = undefined;
    this.#passkeyAddRequest = {accountId: this.session.state.accountId, app};
    this.draw();
    this.root.querySelector<HTMLElement>('#action-proof-heading')?.focus();
  }
  stopProvingFirstMethod() { this.#passkeyAddRequest = undefined; }
  /** Says later whether the page and the account are still the same. */
  sameView() {
    const route = this.#route, account = this.session.state.kind === 'authenticated' ? this.session.state.accountId : undefined;
    return () => route === this.#route && this.session.state.kind === 'authenticated' && this.session.state.accountId === account;
  }
  async proveWithCode(method: 'email' | 'app' | 'recovery') {
    const route=this.#route,add = this.#passkeyAddRequest;
    const proved = await this.actionProof.verify(method);
    if(proved&&route===this.#route&&this.path===operatorVenuesPath)this.#focusOperatorAction();
    if (!proved && route === this.#route && this.root.querySelector<WtInput>('.action-proof wt-input[name=actionProofCode]')?.error)
      await focusControl(this.root, '.action-proof wt-input[name=actionProofCode]');
    await this.#continuePasskeyAdd(add, proved);
  }
  async proveWithPasskey(): Promise<boolean> {
    const current = this.sameView(), action = this.action;
    const add = this.#passkeyAddRequest;
    const result = await this.passkeys.signIn(false, true);
    if (!current()) return false;
    const {error, notice, waiting} = this.passkeys;
    this.passkeys.error = undefined;
    this.passkeys.notice = undefined;
    if (action !== this.action) return false;
    await this.actionProof.load();
    if (!current() || action !== this.action) return false;
    const proved = !!result && !!this.actionProof.status?.freshUntil;
    if (!proved && this.actionProof.status) {
      if (notice === 'passkeyCancelled') this.actionProof.notice = notice;
      // Cloud refuses a passkey here with the same code as a missing check.
      else this.actionProof.error = error === 'actionProofUnavailable' || error === 'passkeyNotAccepted' ? 'passkeyNotAccepted'
        : error === 'limited' || waiting ? 'limited' : notice === 'passkeyUnsupported' ? 'passkeyUnavailable' : 'requestFailed';
    }
    this.draw();
    if(proved&&this.path===operatorVenuesPath)this.#focusOperatorAction();
    await this.#continuePasskeyAdd(add, proved);
    return proved;
  }
  async #continuePasskeyAdd(add: PasskeyAddRequest | undefined, proved: boolean) {
    if (!proved || !add || add !== this.#passkeyAddRequest) return;
    this.#passkeyAddRequest = undefined;
    if (add.app) await this.connect.openApp();
    else if (this.connect.active) await this.connect.addPasskey();
    else await this.#enrollPasskey(true);
  }
  async refreshPasskeys() {
    const route = this.#route;
    await this.passkeys.refresh();
    if (route === this.#route) this.#finishSecurityAction(this.passkeys.error ? '.passkeys' : undefined);
  }
  #finishSecurityAction(failedSection?: string) {
    this.draw();
    const section = failedSection && this.root.querySelector<HTMLElement>(failedSection);
    if (section) focusRedLine(section, true);
    else (this.root.querySelector<HTMLElement>('#account-security-heading') ?? this.root.querySelector<HTMLElement>('h1'))?.focus();
  }
  get enrollmentCancelsTransfer(){
    return this.transfers.offerPending && (!!this.passkeys.passkeys.length || !!this.authenticator.status?.active ||
      this.transfers.data.offers.some(o=>!o.incoming&&o.state==='pending'&&Date.parse(o.expiresAt)>Date.now()));
  }
  async addPasskey(opener?:HTMLElement) {
    this.readFields();
    if (this.session.state.kind !== 'authenticated') return;
    if (this.connect.active) await this.connect.addPasskey();
    else if (this.enrollmentPage) {
      if (await this.#requireActionProof({accountId: this.session.state.accountId})) await this.#enrollPasskey();
    } else await openAction(this, {
      name:'passkey-add', ask:false, proof:'any', opener,
      heading:()=>this.copy.verifyAddPasskey, confirm:()=>this.copy.passkeyAdd,
      run:async checked=>{
        const result=await this.#enrollPasskey(checked);
        if(result==='proof')return this.#refused(this.passkeys);
        return this.passkeys.error?{error:this.passkeys.error}:'done';
      },
      failed:error=>{this.passkeys.error=error;this.passkeys.addFailed=true;this.#finishSecurityAction('.passkeys');},
    });
  }
  async #enrollPasskey(continued = false) {
    const current = this.sameView();
    const result=await this.passkeys.enrollAfterList();
    if (!current()) return;
    if(this.passkeys.notice==='passkeyAdded'&&!this.enrollmentPage){
      this.authenticator.dropEnrolment();
      void this.transfers.reread();
    }
    if(this.passkeys.error==='passkeyChangeUncertain'&&this.passkeys.listLoaded)this.passkeys.error='requestFailed';
    const retry = continued && this.passkeys.notice === 'passkeyCancelled';
    if (retry) { this.passkeys.notice = 'passkeyAddAgain'; this.draw(); }
    await this.actionProof.load();
    if (!current()) return;
    if (this.setupPairing && this.connect.enrolling && this.passkeys.notice === 'passkeyAdded') { this.navigate('/connect-box'); return; }
    if (this.session.state.kind === 'authenticated' && this.session.state.enrollmentRequired) await this.session.check({fresh: true});
    if (current() && this.enrollmentPage && this.passkeys.error) this.#finishSecurityAction('.passkeys');
    if (!continued || !current()) return result;
    if (retry) this.root.querySelector<HTMLElement>('#passkey-add')?.focus();
    else if (this.passkeys.notice === 'passkeyAdded') this.root.querySelector<HTMLElement>('#passkey-feedback')?.focus();
    return result;
  }
  async removePasskey(id: string) {
    this.readFields();
    if(!await this.#requireActionProof())return;
    await this.passkeys.remove(id, '');await this.actionProof.load();
    if (this.passkeys.notice === 'passkeyRemoved') await this.session.check({fresh: true});
  }
  async #afterRemoval(current: () => boolean) {
    if (!current()) return;
    this.authenticator.dropEnrolment();
    await this.session.check({fresh:true});
    // The removal may have ended recovery codes and a pending transfer.
    if(current()&&!this.enrollmentPage){void this.authenticator.reread();void this.transfers.reread();}
  }
  askRemovePasskey(id:string,name:()=>string,opener?:HTMLElement|null){
    if(this.enrollmentPage||this.connect.active){void this.removePasskey(id);return;}
    const listed=()=>this.passkeys.passkeys.some(passkey=>passkey.id===id);
    let lastName = name();
    this.#askSecurityChange({passkey:id},{name:'passkey-remove',danger:true,opener,
      verifyHeading:()=>this.copy.verifyRemovePasskey,
      heading:()=>{lastName = name() || lastName; return this.copy.passkeyRemoveAsk.replace('{name}',()=>lastName);},
      confirm:()=>this.copy.passkeyRemove,valid:listed,after:()=>this.root.querySelector<HTMLElement>('#passkey-feedback'),
      run:async()=>{
        if(this.passkeys.waiting)return {error:'limited'};
        const current=this.sameView();
        this.passkeys.error=undefined;
        await this.passkeys.remove(id,'');
        // An earlier removal's notice stays when this one was never sent. The session check can clear the notice.
        if(this.passkeys.notice!=='passkeyRemoved'||listed()){
          if(this.passkeys.listLoaded&&this.passkeys.error==='passkeyChangeUncertain'&&listed())this.passkeys.error='requestFailed';
          const refused=this.#refused(this.passkeys);
          if(typeof refused==='object'&&refused.error==='staffHistoryUnverified')this.passkeys.error=undefined;
          return refused;
        }
        await this.#afterRemoval(current);
        return 'done';
      }});
  }
  askTransfer(opener:HTMLElement|null){
    const t=this.transfers,organisationId=t.organisationId,venues=this.installations;
    const field=this.root.querySelector('wt-input[name=ownerTransferEmail]');
    const email=(field?.shadowRoot?.querySelector('input')?.value??t.email).trim().toLowerCase();
    if(!validEmail(email)){
      t.emailError='emailError';this.draw();void focusControl(this.root,'wt-input[name=ownerTransferEmail]');return;
    }
    this.enteringRecipient = false;
    const businesses=()=>this.businesses.data?.businesses.filter(b=>b.organisationId===organisationId);
    const ids=()=>businesses()?.map(b=>b.id).sort().join(',');
    let listed:string|undefined;
    const load=()=>{void this.businesses.request();void venues.load();};
    load();
    const failure=()=>venues.error??this.businesses.error;
    const unmatched=()=>venues.installations.some(v=>v.organisationId===organisationId&&!businesses()?.some(b=>b.id===v.legalBusinessId));
    const loading=()=>!venues.loaded||venues.pending||this.businesses.pending;
    const complete=()=>!!listed&&!unmatched()&&!failure()&&!loading();
    void openAction(this,{name:'transfer-create',ask:true,proof:'any',danger:true,opener,
      back:()=>{
        dropAction(this);
        t.email=email;
        this.enteringRecipient=true;
        this.draw();
        void focusControl(this.root,'wt-input[name=ownerTransferEmail]');
      },
      verifyHeading:()=>this.copy.verifySendTransfer,
      heading:()=>this.copy.transferQuestion.replace('{email}',()=>email),
      confirm:()=>this.copy.transferSend,ready:()=>complete()&&!t.pending,
      valid:()=>t.organisationId===organisationId&&t.data.organisations.some(o=>o.id===organisationId)&&(listed===undefined||listed===ids()),
      body:()=>{
        const c=this.copy,error=failure();
        if(venues.pending||this.businesses.pending)return html`<p>${c.wait}</p>`;
        if(error||!ids()||unmatched())return html`
          <wt-form-actions class="in-place" .error=${c[error??'transferUnavailable']}>
            <wt-button .disabled=${!!(venues.waiting||this.businesses.waiting)} @click=${load}>${c.retry}</wt-button>
          </wt-form-actions>`;
        listed??=ids();
        const all=this.businesses.data!.businesses;
        const labels=businessLabels(all.map(b=>b.legalName||c.unnamedBusiness));
        return html`${businesses()?.map(b=>html`<div class="transfer-business"><strong>${labels[all.indexOf(b)]}</strong>
          ${venues.installations.filter(v=>v.legalBusinessId===b.id).map(v=>html`<div>${this.venueTitle(v)}${v.portalRemovedAt?c.transferRemoved:''}</div>`)}</div>`)}
          <p>${c.transferLoss}</p>`;
      },
      closed:()=>{if(venues.error&&!venues.waiting)venues.loaded=false;},
      after:()=>this.root.querySelector<HTMLElement>('#owner-transfer-heading'),
      run:()=>this.#finishTransfer('create',{organisationId,email})});
  }
  askTransferDecision(opener:HTMLElement,offer:OwnerTransfer,action:'accept'|'cancel'){
    const accept=action==='accept',refuse=!accept&&offer.incoming;
    const businesses=offeredNames(offer,this.locale,this.copy.unnamedBusiness);
    void openAction(this,{name:accept?'transfer-accept':refuse?'transfer-refuse':'transfer-cancel',
      ask:true,opener,proof:accept?'enrolled':'any',danger:!accept,
      verifyHeading:()=>accept?this.copy.verifyAcceptTransfer:refuse?this.copy.verifyRefuseTransfer:this.copy.verifyCancelTransfer,
      heading:()=>(accept?this.copy.transferAcceptQuestion:refuse?this.copy.transferRefuseQuestion:this.copy.transferCancelQuestion)
        .replace(/\{businesses\}|\{email\}/g,key=>key==='{businesses}'?businesses||this.copy.unnamedBusiness
          :offer.incoming?offer.senderEmail:offer.recipientEmail),
      body:()=>accept?html`<p>${this.copy.transferOwnership}</p><p>${this.copy.transferSettings}</p>`:undefined,
      confirm:()=>accept?this.copy.transferAccept:refuse?this.copy.transferRefuse:this.copy.transferCancel,
      cancel:()=>offer.incoming?this.copy.billingBackupCancel:this.copy.connectAppBack,
      valid:()=>this.transfers.data.offers.some(o=>o.id===offer.id&&o.state==='pending'&&Date.parse(o.expiresAt)>Date.now()),
      after:()=>this.root.querySelector<HTMLElement>(this.firstPage?'h1':'#owner-transfer-heading'),
      run:()=>this.#finishTransfer(action,offer.id)});
  }
  async #finishTransfer(action:'create'|'accept'|'cancel',target:string|{organisationId:string;email:string}):Promise<ActionResult>{
    if(this.transfers.waiting)return {error:'limited'};
    if(await this.transfers.act(action,this.locale,target)){
      for(const controller of [this.installations,this.backups,this.recoveryBackups,this.sentReports,this.countryFeatureRequests,this.recovery,this.remote,this.translationConsent,this.billing,this.diagnostics,this.businesses])controller.account(undefined);
      await this.session.check({fresh:true});
      return 'done';
    }
    const refusal=this.#refused(this.transfers);
    this.transfers.error=undefined;
    return refusal;
  }
  get routeEntrySessionPending() { return this.#routeEntrySession === this.session; }
  async revokeSession(id: string) {
    if (this.routeEntrySessionPending) return;
    await this.security.revoke(id);
  }
  async changeCredentials(kind:'password'|'email'|'verify',opener?:HTMLElement|null){
    this.readFields();
    const security=this.security;
    const focusFailure=()=>{const section=this.root.querySelector<HTMLElement>('.credential-settings');if(section&&security.error)focusRedLine(section);};
    if(kind==='verify'){await security.change(kind,this.locale,this.link.emailChangeToken);focusFailure();return;}
    const password=kind==='password',field=password?'newPassword':'newEmail';
    const selector=password?'wt-input[name=newAccountPassword]':'wt-input[name=newAccountEmail]';
    if(!security.check(kind)){this.draw();await focusControl(this.root,selector);return;}
    const value=security[field];
    await openAction(this,{
      name:'change-'+kind,ask:false,proof:'any',opener,
      heading:()=>password?this.copy.verifyPassword:this.copy.verifyEmail,confirm:()=>password?this.copy.savePassword:this.copy.saveEmail,
      valid:()=>security[field]===value&&!security.waiting&&!security.pending,
      run:async()=>{
        await security.change(kind,this.locale);
        if(security.error==='actionProofUnavailable'){security.error=undefined;return 'proof';}
        return security.error?{error:security.error}:'done';
      },
      after:()=>this.root.querySelector(security.fieldError[kind]?selector:'.credential-settings [role=status]'),
      failed:error=>{security.credentialFeedback=kind;security.error=error;this.draw();focusFailure();},
    });
  }
  get logoutWaiting() { return this.session.waiting; }
  // Share admission with the buttons so startup reads cannot leave an enabled, ignored sign-out.
  get logoutDisabled() { return this.routeEntrySessionPending || this.transfers.pending || ((this.accountPage === 'account' || this.accountPage === 'business' || this.accountPage === 'staffHistory') && this.businesses.pending) || this.pending || !!this.logoutWaiting || this.pairing.pending || this.installations.pending || this.remote.pending || this.recovery.pending || this.security.pending || this.billing.pending || this.authenticator.pending; }
  async logout() {
    if (this.logoutDisabled) return;
    dropAction(this);
    this.sentReports.close();
    this.staffHistory.clear();
    this.countryFeatureRequests.close();
    this.#passkeyAddRequest = undefined;
    this.#clearRefusal();
    this.pending = true; this.draw();
    const route = this.#route;
    const success = await this.session.logout();
    // Failed sign-out feedback belongs to the view that started it.
    if (!success && route !== this.#route) return;
    // A confirmed anonymous session may already have routed to login.
    if (success) {
      this.#signInReturn = undefined;
      if (this.setupPairing) {
        this.pending = false;
        await this.returnToSetup(true);
        if (route !== this.#route) return;
      }
      if (this.path !== '/login') this.navigate('/login');
      this.notice = 'signedOut';
    }
    else this.error = (!this.accountPage || this.enrollmentPage) && this.session.logoutCause ? `logoutRequest${this.session.logoutCause}` : 'logoutFailed';
    this.pending = false; this.draw();
    if (!success) {
      if (this.place?.section === 'reports') this.#resolveVenue();
      this.#focusRefusal();
    }
  }
}
