import { canonicalIp } from './client-address.ts';
import { createPublicKey } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { defaultSignupMailLimits, LocalPasswordCorpus, normaliseEmail, type PasswordScreeningProvider } from '@waitron-cloud/registration';
import type {FactorKeys} from '@waitron-cloud/identity';
import type {PasswordLoginPolicy,FactorManagementPolicy} from '@waitron-cloud/registration';
export interface FactorLimit {limit: number; windowSeconds: number}
export interface FactorPolicy extends PasswordLoginPolicy, FactorManagementPolicy {
  loginAccount: FactorLimit;
  completeIp: FactorLimit;
  completeAccount: FactorLimit;
  completeChallenge: FactorLimit;
  manageIp: FactorLimit;
  manageAccount: FactorLimit;
}
export interface FactorConfig {keys: FactorKeys | null; policy: FactorPolicy | null}
const factorLimits = ['loginAccount', 'completeIp', 'completeAccount', 'completeChallenge', 'manageIp', 'manageAccount'] as const;
function object(value: unknown): value is Record<string, unknown> {return !!value && typeof value === 'object' && !Array.isArray(value);}
function positive(value: unknown, max: number) {return Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= max;}
export function validateFactorConfig(config: FactorConfig): FactorConfig {
  let keys: FactorKeys | null = null, policy: FactorPolicy | null = null;
  const suppliedKeys = config.keys, suppliedPolicy = config.policy;
  if (suppliedKeys && typeof suppliedKeys.activeKeyId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(suppliedKeys.activeKeyId)
    && object(suppliedKeys.keys) && Object.hasOwn(suppliedKeys.keys, suppliedKeys.activeKeyId)
    && Object.entries(suppliedKeys.keys).every(([id, key]) => /^[A-Za-z0-9_-]{1,64}$/.test(id)
      && typeof key === 'string' && /^[A-Fa-f0-9]{64}$/.test(key))) {
    keys = Object.freeze({activeKeyId: suppliedKeys.activeKeyId, keys: Object.freeze({...suppliedKeys.keys})});
  }
  const fields = ['loginLifetimeMs', 'pendingLifetimeMs', 'challengeAttempts', 'enrolmentAttempts', ...factorLimits];
  if (object(suppliedPolicy) && Object.keys(suppliedPolicy).length === fields.length && fields.every(field => Object.hasOwn(suppliedPolicy, field))
    && positive(suppliedPolicy.loginLifetimeMs, 300000) && positive(suppliedPolicy.pendingLifetimeMs, 900000)
    && positive(suppliedPolicy.challengeAttempts, 2147483647) && positive(suppliedPolicy.enrolmentAttempts, 2147483647)
    && factorLimits.every(field => object(suppliedPolicy[field]) && Object.keys(suppliedPolicy[field]).length === 2
      && Object.hasOwn(suppliedPolicy[field], 'limit') && Object.hasOwn(suppliedPolicy[field], 'windowSeconds')
      && positive(suppliedPolicy[field].limit, 1000000) && positive(suppliedPolicy[field].windowSeconds, 86400))) {
    policy = Object.freeze({...suppliedPolicy, ...Object.fromEntries(factorLimits.map(field => [field, Object.freeze({...suppliedPolicy[field]})]))});
  }
  return {keys,policy};
}
export function factorConfigFromEnv(env: NodeJS.ProcessEnv): FactorConfig {
  let keys: FactorKeys | null = null, policy: FactorPolicy | null = null;
  try {keys = {activeKeyId: env.CLOUD_FACTOR_ACTIVE_KEY_ID!, keys: JSON.parse(env.CLOUD_FACTOR_KEYS!)};} catch {}
  try {policy = JSON.parse(env.CLOUD_FACTOR_POLICY!);} catch {}
  // An authenticator-app configuration outage leaves recognised password-only browsers and passkey sign-in available; country enrollment requirements still apply.
  return validateFactorConfig({keys,policy});
}
const defaultSignupLimits = {
  requestsPerHour: 5, accountsPerConnectionPerDay: 5, accountsPerDomainPerDay: 5,
  operatorWarningThreshold: 10, ...defaultSignupMailLimits,
};
export type SignupLimits = { [Key in keyof typeof defaultSignupLimits]: number };
function signupLimits(value: unknown): Readonly<SignupLimits> {
  if (value === undefined) return Object.freeze({...defaultSignupLimits});
  if (!object(value) || Object.entries(value).some(([key, limit]) =>
    !Object.hasOwn(defaultSignupLimits, key) || !positive(limit, key === 'resendSeconds' ? 86400 : 1000000))) {
    throw new Error('Invalid sign-up limits');
  }
  return Object.freeze({...defaultSignupLimits, ...value});
}

const companySettings = {name: 'CLOUD_COMPANY_NAME', address: 'CLOUD_COMPANY_ADDRESS', taxNumber: 'CLOUD_COMPANY_TAX_NUMBER', registerEntry: 'CLOUD_COMPANY_REGISTER_ENTRY'} as const;
export type CompanyDetails = Readonly<Record<keyof typeof companySettings, string>>;
export const companySettingNames = Object.values(companySettings).join(', ');
function companyDetails(env: NodeJS.ProcessEnv): CompanyDetails | undefined {
  const details = Object.entries(companySettings).map(([field, setting]) => ({field, setting, value: env[setting]?.trim() ?? ''}));
  if (details.every(({value}) => !value)) return undefined;
  for (const {setting, value} of details) {
    if (!value) throw new Error(`${setting} is empty but other company settings are set`);
    if (/[[\]]/.test(value)) throw new Error(`${setting} still holds a placeholder`);
  }
  return Object.freeze(Object.fromEntries(details.map(({field, value}) => [field, value]))) as CompanyDetails;
}
/** Production never shows the contact page with placeholders for the company's details. */
export function servedForms({contactEmail, company, production}: Pick<AccountHttpConfig, 'contactEmail' | 'company' | 'production'>) {
  return {report: !!contactEmail, contact: !!contactEmail && (!!company || !production)};
}

interface TurnstileConfig { siteKey: string; secretKey: string }
interface SetupPairingConfig { publicKey: string; redirectUri: string }
export interface AccountHttpConfig { portalOrigin: string; production: boolean; rateKey: string; trustedProxyIps: readonly string[]; requireEnrollment?: boolean; countryCode?: string; setupPairing?: Readonly<SetupPairingConfig>; demoPairing?: boolean; preparationPairing?: boolean; signupLimits?: Partial<SignupLimits>; signupEmail?: string; contactEmail?: string; company?: CompanyDetails; turnstile?: Readonly<TurnstileConfig>; }

export function isSetupPairingCallback(uri: string) {
  const callback = URL.parse(uri);
  return callback?.protocol === 'https:' && uri === `${callback.origin}/cloud/pairing/callback`;
}

function validateSetupPairing(config: SetupPairingConfig): Readonly<SetupPairingConfig> {
  const {publicKey, redirectUri} = config;
  if (typeof publicKey !== 'string' || publicKey.length > 128 || typeof redirectUri !== 'string') throw new Error();
  const key = createPublicKey({key: Buffer.from(publicKey, 'base64url'), type: 'spki', format: 'der'});
  if (key.asymmetricKeyType !== 'ed25519' || key.export({type: 'spki', format: 'der'}).toString('base64url') !== publicKey
    || !isSetupPairingCallback(redirectUri)) throw new Error();
  return Object.freeze({publicKey, redirectUri});
}

export function validateConfig(config: AccountHttpConfig) {
  const limits = signupLimits(config?.signupLimits);
  try {
    const origin = new URL(config.portalOrigin);
    const countryCode = config.countryCode ?? 'ES';
    if (typeof countryCode !== 'string' || !/^[A-Z]{2}$/.test(countryCode)) throw new Error();
    if (config.requireEnrollment !== undefined && typeof config.requireEnrollment !== 'boolean') throw new Error();
    if (config.demoPairing !== undefined && typeof config.demoPairing !== 'boolean') throw new Error();
    if (config.preparationPairing !== undefined && typeof config.preparationPairing !== 'boolean') throw new Error();
    if (typeof config.production !== 'boolean' || !/^[0-9a-fA-F]{64}$/.test(config.rateKey)
      || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
      || !['https:', 'http:'].includes(origin.protocol)
      || (origin.protocol === 'http:' && (config.production || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)))
      || !Array.isArray(config.trustedProxyIps)) throw new Error();
    const trustedProxyIps = Object.freeze(config.trustedProxyIps.map(canonicalIp));
    const setupPairing = config.setupPairing === undefined ? undefined : validateSetupPairing(config.setupPairing);
    if (setupPairing && (config.demoPairing || config.preparationPairing)) throw new Error();
    const signupEmail = normaliseEmail(config.signupEmail);
    if (config.signupEmail !== undefined && !signupEmail) throw new Error();
    const contactEmail = normaliseEmail(config.contactEmail);
    if (config.contactEmail !== undefined && !contactEmail) throw new Error();
    const turnstile = config.turnstile;
    if (turnstile !== undefined && (!turnstile || typeof turnstile.siteKey !== 'string' || typeof turnstile.secretKey !== 'string'
      || !/^[A-Za-z0-9_-]{1,256}$/.test(turnstile.siteKey) || !turnstile.secretKey.trim()
      || turnstile.secretKey !== turnstile.secretKey.trim())) throw new Error();
    return Object.freeze({countryCode, portalOrigin: origin.origin, production: config.production, rateKey: config.rateKey, trustedProxyIps,
      demoPairing: config.demoPairing === true, preparationPairing: config.preparationPairing === true,
      ...(config.requireEnrollment ? {requireEnrollment: true} : {}), ...(setupPairing ? {setupPairing} : {}), ...(signupEmail ? {signupEmail} : {}), ...(contactEmail ? {contactEmail} : {}), ...(config.company ? {company: config.company} : {}), signupLimits: limits, turnstile: turnstile && Object.freeze({...turnstile})});
  } catch { throw new Error('Invalid account HTTP configuration'); }
}
export function accountHttpConfig(env: NodeJS.ProcessEnv) {
  if (env.CLOUD_REQUIRE_ENROLLMENT !== undefined && !['true', 'false'].includes(env.CLOUD_REQUIRE_ENROLLMENT)) throw new Error('Invalid enrollment requirement');
  if (env.CLOUD_DEMO_PAIRING !== undefined && !['true', 'false'].includes(env.CLOUD_DEMO_PAIRING)) throw new Error('Invalid demo pairing setting');
  if (env.CLOUD_PREPARATION_PAIRING !== undefined && !['true', 'false'].includes(env.CLOUD_PREPARATION_PAIRING)) throw new Error('Invalid preparation pairing setting');
  const {CLOUD_SETUP_PAIRING_PUBLIC_KEY: publicKey, CLOUD_SETUP_PAIRING_REDIRECT_URI: redirectUri} = env;
  const setupPairing = publicKey === undefined && redirectUri === undefined ? undefined : {publicKey: publicKey ?? '', redirectUri: redirectUri ?? ''};
  const {CLOUD_TURNSTILE_SITE_KEY: siteKey, CLOUD_TURNSTILE_SECRET_KEY: secretKey} = env;
  const turnstile = siteKey || secretKey ? {siteKey: siteKey ?? '', secretKey: secretKey ?? ''} : undefined;
  let limits: unknown;
  try { limits = env.CLOUD_SIGNUP_LIMITS ? JSON.parse(env.CLOUD_SIGNUP_LIMITS) : undefined; }
  catch { throw new Error('Invalid sign-up limits'); }
  return validateConfig({signupLimits: signupLimits(limits), signupEmail: env.CLOUD_SIGNUP_EMAIL, contactEmail: env.CLOUD_CONTACT_EMAIL || undefined, company: companyDetails(env), countryCode: env.CLOUD_COUNTRY_CODE, portalOrigin: env.CLOUD_PORTAL_ORIGIN ?? '', production: env.NODE_ENV === 'production',
    demoPairing: env.CLOUD_DEMO_PAIRING === 'true', preparationPairing: env.CLOUD_PREPARATION_PAIRING === 'true',
    rateKey: env.CLOUD_HTTP_RATE_KEY ?? '', requireEnrollment: env.CLOUD_REQUIRE_ENROLLMENT === 'true',
    trustedProxyIps: env.CLOUD_HTTP_TRUSTED_PROXY_IPS ? env.CLOUD_HTTP_TRUSTED_PROXY_IPS.split(',').map(value => value.trim()) : [], setupPairing, turnstile});
}

export function passwordCorpusPath(env: NodeJS.ProcessEnv): string | undefined {
  const value = env.CLOUD_COMPROMISED_PASSWORD_CORPUS;
  if (value === undefined && env.NODE_ENV !== 'production') return undefined;
  if (typeof value !== 'string' || !value || value.trim() !== value || value.length > 4096
    || value.includes('\0') || !isAbsolute(value)) throw new Error('Invalid compromised-password configuration');
  return value;
}

export async function passwordScreeningFromEnv(env: NodeJS.ProcessEnv): Promise<PasswordScreeningProvider | undefined> {
  const path = passwordCorpusPath(env);
  return path ? LocalPasswordCorpus.load(path) : undefined;
}

export interface BillingAccountOptions {accountIds:readonly string[]}
export function parseTestBillingProviderAccount(value:unknown):{provider:'stripe'|'sumup';accountId:string}{
 if(typeof value!=='string')throw new Error('billing_methods.invalid_provider_account');
 const match=/^(stripe-test|sumup-sandbox):([A-Za-z0-9_]+)$/.exec(value);
 if(!match||match[0]!==value||value.length>256)throw new Error('billing_methods.invalid_provider_account');
 return {provider:match[1]==='stripe-test'?'stripe':'sumup',accountId:match[2]!};
}
export function validateBillingAccountOptions(value:BillingAccountOptions|undefined,mode:import('@waitron-cloud/registration').PlanMode):Readonly<BillingAccountOptions>|undefined{
 if(value===undefined)return undefined;
 if(mode!=='test-venue-levels')throw new Error('billing_account.test_mode_required');
 if(!object(value)||Object.keys(value).length!==1||!Array.isArray(value.accountIds)||!value.accountIds.length
  ||value.accountIds.some(id=>typeof id!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))
  ||new Set(value.accountIds).size!==value.accountIds.length)throw new Error('billing_account.invalid_config');
 return Object.freeze({accountIds:Object.freeze([...value.accountIds])});
}
export function billingAccountOptionsFromEnv(env:NodeJS.ProcessEnv,mode:import('@waitron-cloud/registration').PlanMode):Readonly<BillingAccountOptions>|undefined{
 const value=env.CLOUD_BILLING_ACCOUNT_TEST_IDS;
 return !value?.trim()?undefined:validateBillingAccountOptions({accountIds:value.split(',').map(id=>id.trim())},mode);
}
