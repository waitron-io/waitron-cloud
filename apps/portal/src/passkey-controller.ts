import type {SetupPairingLink} from './links.ts';
import {
  browserSupportsPasskeys,
  browserSupportsWebAuthnAutofill,
  WebAuthnAbortService,
  startAuthentication,
  startRegistration,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import {accountRequest, type ApiResult} from './api.ts';
import type {Copy} from './locale.ts';
import type {AuthenticationOptions, ListedPasskey, PasskeySummary, RegistrationOptions} from './passkey-types.ts';

export type PasskeyBrowser = {
  supported(): Promise<boolean>;
  register(options: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON>;
  authenticate(options: PublicKeyCredentialRequestOptionsJSON, autofill?: boolean): Promise<AuthenticationResponseJSON>;
  autofill?(): Promise<boolean>;
  cancel?(): void;
};

const defaultBrowser: PasskeyBrowser = {
  supported: browserSupportsPasskeys,
  register: optionsJSON => startRegistration({optionsJSON}),
  // wt-input owns the eligible input inside its shadow root.
  authenticate: (optionsJSON, useBrowserAutofill) => startAuthentication({optionsJSON, useBrowserAutofill, verifyBrowserAutofillInput: false}),
  autofill: browserSupportsWebAuthnAutofill,
  cancel: () => WebAuthnAbortService.cancelCeremony(),
};
type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Request = <T>(path: string, body?: Record<string, unknown>) => Promise<ApiResult<T>>;

export class PasskeyController {
  supported: boolean | undefined;
  preferred = false;
  remember = false;
  #autofill = false;
  #storage: () => PreferenceStorage;
  passkeys: ListedPasskey[] = [];
  password = '';
  pending = false;
  // Server delays measure elapsed time, including across account and wall-clock changes.
  #retryUntil = 0;
  get retryAt() { const remaining = this.#retryUntil - performance.now(); return remaining > 0 ? Date.now() + remaining : 0; }
  loaded = false;
  listLoaded = false;
  addFailed = false;
  error: keyof Copy | undefined;
  notice: keyof Copy | undefined;
  #account: string | undefined;
  #generation = 0;
  #asking?: Promise<void>;
  #listRead?: Promise<void>;
  #enrollingAfter?: Promise<void>;
  #reads = 0;
  #lastRefresh = 0;
  #unconfirmedRemoval?: string;
  onRemovalConfirmed?: () => void;

  #acceptList(keys: ListedPasskey[]) {
    this.passkeys = keys;
    const id = this.#unconfirmedRemoval;
    this.#unconfirmedRemoval = undefined;
    if (id && !keys.some(key => key.id === id)) {
      this.error = undefined;
      this.notice = 'passkeyRemoved';
      this.onRemovalConfirmed?.();
    }
  }
  #changed: () => void;
  #request: Request;
  #browser: PasskeyBrowser;

  constructor(changed: () => void, request: Request = accountRequest, browser: PasskeyBrowser = defaultBrowser, storage: () => PreferenceStorage = () => window.localStorage) {
    this.#changed = changed;
    this.#request = request;
    this.#browser = browser;
    this.#storage = storage;
    try { this.preferred = this.remember = storage().getItem('cloud.passkeyFirst') === 'true'; } catch { /* Storage is optional. */ }
  }

  setRemember(remember: boolean) {
    this.remember = remember;
    if (!remember) {
      this.preferred = false;
      try { this.#storage().removeItem('cloud.passkeyFirst'); } catch { /* Storage is optional. */ }
    }
  }

  get waiting() { return Math.max(0, Math.ceil((this.#retryUntil - performance.now()) / 1000)); }
  // A press during the first list read can wait for it. Subsequent reads keep the controls busy.
  get listRead() { return this.#listRead; }
  get actionPending() { return this.pending && (this.loaded || !this.#listRead || this.#enrollingAfter === this.#listRead); }

  fence() { this.#generation++; this.#unconfirmedRemoval = undefined; this.#listRead = undefined; this.#browser.cancel?.(); this.#autofill = false; this.pending = false; this.error = undefined; this.notice = undefined; }

  account(id: string | undefined) {
    if (id === this.#account) return;
    this.#account = id;
    this.fence();
    this.passkeys = [];
    this.password = '';
    this.loaded = false;
    this.listLoaded = false;
  }

  /** One question at a time, so everybody who waits goes on together. */
  checkSupport() { return this.#asking ??= this.#askSupport().finally(() => { this.#asking = undefined; }); }
  async #askSupport() {
    const generation = this.#generation;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A browser without WebAuthn answers at once, so one that stays silent has it, and its prompt decides.
    const silent = new Promise<boolean>(resolve => { timer = setTimeout(resolve, 2000, true); });
    try { this.supported = await Promise.race([this.#browser.supported(), silent]); }
    catch { this.supported = false; }
    finally { clearTimeout(timer); }
    if (generation === this.#generation) this.#changed();
  }

  #cancelled(error: unknown) {
    return error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name);
  }

  #failure(result: Extract<ApiResult<unknown>, {ok: false}>, password = false, refusal?: 'passkeyRegistrationRefused' | 'passkeyRemovalRefused' | 'signIn') {
    this.#retryUntil = Math.max(this.#retryUntil, performance.now() + result.retryAfterMs);
    const body = result.code === 'invalid_input' && refusal
      ? result.status === 408 ? 'passkeyRequestInterrupted' : result.status === 413 ? 'passkeyRequestSize' : result.status === 415 ? 'passkeyRequestFormat' : undefined
      : undefined;
    this.error = result.code==='proof_required'||password && result.code === 'credentials_invalid' ? 'actionProofUnavailable'
      : result.code === 'pairing_unavailable' ? 'pairUnavailable'
      : result.status === 429 ? 'limited'
      : result.status === 401 ? refusal === 'signIn' ? 'passkeyNotAccepted' : 'pairSession'
      : result.status === 403 ? 'forbidden'
      : body ? refusal === 'signIn' ? `${body}SignIn` : body
      : result.status === 400 && result.code === 'invalid_input' && refusal && refusal !== 'signIn' ? refusal
      : 'passkeyUnavailable';
  }

  async #list(generation: number): Promise<boolean> {
    const read = ++this.#reads;
    const result = await this.#request<{passkeys: ListedPasskey[]}>('/passkeys');
    if (generation !== this.#generation) return false;
    if (read < this.#lastRefresh) return false;
    this.loaded = true;
    this.listLoaded = result.ok;
    if (result.ok) { this.#acceptList(result.value.passkeys); return true; }
    this.#failure(result);
    return false;
  }

  async load() {
    if (!this.#account || this.pending || this.waiting) return;
    const generation = this.#generation;
    this.pending = true; this.error = undefined; this.notice = undefined;
    this.addFailed = false;
    const read = this.#list(generation).then(() => {
      if (generation !== this.#generation) return;
      this.pending = false; this.#changed();
    }).finally(() => {
      if (this.#listRead === read) this.#listRead = undefined;
    });
    this.#listRead = read;
    this.#changed();
    await read;
  }

  /** Reads the list again without holding up the page. False if that failed, which leaves the page as it was. */
  async reread(): Promise<boolean> {
    if (!this.#account || this.waiting) return false;
    const generation = this.#generation, read = ++this.#reads;
    const result = await this.#request<{passkeys: ListedPasskey[]}>('/passkeys');
    // A change that began meanwhile reads the list itself.
    if (generation !== this.#generation || read !== this.#reads) return false;
    if (!result.ok) this.#retryUntil = Math.max(this.#retryUntil, performance.now() + result.retryAfterMs);
    else {
      this.#lastRefresh = read;
      if (!this.listLoaded) this.error = undefined;
      this.#acceptList(result.value.passkeys); this.loaded = this.listLoaded = true;
    }
    this.#changed();
    return result.ok;
  }

  async refresh() {
    if (!this.#account || this.pending || this.waiting) return;
    this.password = '';
    await this.load();
  }

  async signIn(autofill = false,actionProof=false,setupPairing?:SetupPairingLink): Promise<'authenticated' | 'reconcile' | false> {
    if (this.pending || this.waiting || (autofill && this.#autofill)) return false;
    if (!autofill && this.#autofill) this.fence();
    const generation = this.#generation;
    if (autofill) {
      this.#autofill = true;
      let available = false;
      try { available = this.preferred && !!await this.#browser.autofill?.(); } catch { /* Keep the explicit button available. */ }
      if (generation === this.#generation && !available) this.#autofill = false;
      if (!available) return false;
    }
    if (this.supported === undefined) await this.checkSupport();
    if (generation !== this.#generation || this.pending) return false;
    if (!this.supported) { this.notice = 'passkeyUnsupported'; this.#changed(); return false; }
    this.#autofill = autofill;
    this.pending = !autofill; this.error = undefined; this.notice = undefined; this.#changed();
    const proofPath=actionProof?'/action-proof/passkey':'/passkeys/authentication';
    const options = await this.#request<AuthenticationOptions>(`${proofPath}/options`, {});
    if (generation !== this.#generation) return false;
    if (!options.ok) { this.#autofill = false; this.pending = false; this.#failure(options, false, 'signIn'); this.#changed(); return false; }
    let response: AuthenticationResponseJSON;
    try { response = await this.#browser.authenticate(options.value.options, autofill); }
    catch (error) {
      if (generation !== this.#generation) return false;
      this.#autofill = false; this.pending = false;
      if (error instanceof Error && error.cause instanceof DOMException) error = error.cause;
      if (this.#cancelled(error)) this.notice = 'passkeyCancelled'; else this.error = 'passkeyUnavailable';
      this.#changed(); return false;
    }
    if (generation !== this.#generation) return false;
    this.#autofill = false; this.pending = true; this.#changed();
    const result = await this.#request<{accountId: string}>(`${proofPath}/verify`, {ceremonyId: options.value.ceremonyId, response, ...(setupPairing && !actionProof ? {setupPairing} : {})});
    if (generation !== this.#generation) return false;
    this.pending = false;
    if (result.ok) {
      if(actionProof){this.#changed();return 'authenticated';}
      this.preferred = this.remember;
      try { if (this.remember) this.#storage().setItem('cloud.passkeyFirst', 'true'); } catch { /* Sign-in does not depend on storage. */ }
      this.#changed(); return 'authenticated';
    }
    if (result.status === 0 || result.status >= 500) { this.error = 'passkeySignInUncertain'; this.#changed(); return 'reconcile'; }
    this.#failure(result, false, 'signIn'); this.#changed(); return false;
  }

  #registrationRefused(result: Extract<ApiResult<unknown>, {ok: false}>, options: boolean) {
    this.#failure(result, options, 'passkeyRegistrationRefused');
    this.#changed();
    return result.code === 'proof_required' ? 'proof' as const : undefined;
  }

  async enrollAfterList(setupPairing?: SetupPairingLink) {
    const generation = this.#generation, list = this.#listRead;
    // The list owns pending state until it finishes. Drop the click if the page or account changes while it waits.
    if (list) {
      this.#enrollingAfter = list;
      this.#changed();
      try { await list; }
      finally { if (this.#enrollingAfter === list) this.#enrollingAfter = undefined; }
    }
    if (generation === this.#generation) return this.enroll(undefined, setupPairing);
  }

  /** With a box's request, the new passkey also connects the box. */
  async enroll(_password?: string, setupPairing?: SetupPairingLink) {
    if (!this.#account || this.pending || this.waiting) return;
    const generation = this.#generation;
    this.addFailed = false;
    const before = new Set(this.passkeys.map(passkey => passkey.id));
    this.pending = true; this.error = undefined; this.notice = undefined; this.#changed();
    const request = setupPairing ? {setupPairing} : {};
    const options = await this.#request<RegistrationOptions>('/passkeys/registration/options', request);
    if (generation !== this.#generation) return;
    if (!options.ok) { this.pending = false; return this.#registrationRefused(options, true); }
    let response: RegistrationResponseJSON;
    try { response = await this.#browser.register(options.value.options); }
    catch (error) {
      if (generation !== this.#generation) return;
      this.pending = false;
      if (error instanceof Error && error.cause instanceof DOMException) error = error.cause;
      if (this.#cancelled(error)) this.notice = 'passkeyCancelled';
      else this.error = error instanceof DOMException && error.name === 'InvalidStateError' ? 'passkeyDuplicate' : 'passkeyUnavailable';
      this.#changed(); return;
    }
    if (generation !== this.#generation) return;
    const result = await this.#request<PasskeySummary>('/passkeys/registration/verify', {ceremonyId: options.value.ceremonyId, response, ...request});
    if (generation !== this.#generation) return;
    if (result.ok && setupPairing) { this.pending = false; this.notice = 'passkeyAdded'; this.#changed(); return; }
    if (!result.ok) this.#retryUntil = Math.max(this.#retryUntil, performance.now() + result.retryAfterMs);
    const listed = await this.#list(generation);
    if (generation !== this.#generation) return;
    this.pending = false; this.password = '';
    if (listed && (result.ok || this.passkeys.some(passkey => !before.has(passkey.id)))) this.notice = 'passkeyAdded';
    else if (!result.ok && (result.status === 0 || result.status >= 500)) this.error = 'passkeyChangeUncertain';
    else if (!result.ok) return this.#registrationRefused(result, false);
    this.#changed();
  }

  async remove(id: string, _password?: string) {
    if (!this.#account || this.pending || this.waiting || !this.passkeys.some(passkey => passkey.id === id)) return;
    const generation = this.#generation;
    this.pending = true; this.error = undefined; this.notice = undefined; this.#changed();
    this.addFailed = false;
    const result = await this.#request<void>('/passkeys/remove', {id});
    if (generation !== this.#generation) return;
    if (!result.ok) this.#retryUntil = Math.max(this.#retryUntil, performance.now() + result.retryAfterMs);
    const listed = await this.#list(generation);
    if (generation !== this.#generation) return;
    this.pending = false; this.password = '';
    if (!listed && (result.ok || result.status === 0 || result.status >= 500)) this.#unconfirmedRemoval = id;
    if (listed && !this.passkeys.some(passkey => passkey.id === id)) this.notice = 'passkeyRemoved';
    else if (!result.ok && (result.status === 0 || result.status >= 500)) this.error = 'passkeyChangeUncertain';
    else if (!result.ok) this.#failure(result, true, 'passkeyRemovalRefused');
    else if (!listed) this.error = 'passkeyChangeUncertain';
    this.#changed();
  }
}
