import {validEmail} from './email.ts';
import type { Locale } from './locale.ts';
export const staffEmailPath='/account/staff-email';
export function captureStaffEmailProof(url:URL) {
  if(url.pathname!==staffEmailPath||url.search||url.hash.length>12200)return;
  const params=new URLSearchParams(url.hash.slice(1));
  const payload=params.get('payload'),signature=params.get('signature');
  if([...params].length===2&&payload&&payload.length<=12000&&/^[A-Za-z0-9_-]+$/.test(payload)&&signature&&/^[A-Za-z0-9_-]{86}$/.test(signature))
    return {payload,signature};
}
export type CapturedLink = {token?: string; cancelRecoveryToken?:string; emailChangeToken?:string; requestId?: string; pairingCode?: string; recoveryId?: string; operatorVenueId?:string; locale?: Locale; invalid: boolean};
export function captureLink(url: URL, replace: (url: string) => void, historyState?: {pairingRequestId?: unknown;operatorVenueId?:unknown}): CapturedLink {
  const params = [url.searchParams, new URLSearchParams(url.hash.slice(1))];
  const tokens = params.flatMap(p => p.getAll('token'));
  const languages = params.flatMap(p => p.getAll('lang'));
  // Scrub even rejected links before rendering or making a request.
  if (url.search || url.hash) replace(url.pathname);
  const result: CapturedLink = {invalid: false};
  if (tokens.length) {
    if (tokens.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(tokens[0]!) || !['/signup', '/reset-password'].includes(url.pathname)) result.invalid = true;
    else result.token = tokens[0];
  }
  if (languages.length === 1 && (languages[0] === 'en' || languages[0] === 'es')) result.locale = languages[0];
  const cancellations=params.flatMap(p=>p.getAll('cancel'));
  if(cancellations.length&&url.pathname==='/reset-password'){
    if(cancellations.length!==1||url.searchParams.has('cancel')||tokens.length||!/^[A-Za-z0-9_-]{43}$/.test(cancellations[0]!))result.invalid=true;
    else result.cancelRecoveryToken=cancellations[0];
  }
  const requests = params.flatMap(p => p.getAll('request'));
  if (requests.length) {
    if (requests.length !== 1 || url.searchParams.has('request') || !['/connect','/recover'].includes(url.pathname)
      || !pairingId.test(requests[0]!) || result.invalid) result.invalid = true;
    else if(url.pathname==='/recover')result.recoveryId=requests[0];else result.requestId = requests[0];
  }
  const changes=params.flatMap(p=>p.getAll('change'));
  if(changes.length){
    if(changes.length!==1||url.pathname!=='/account'||url.searchParams.has('change')||tokens.length||result.invalid||!/^[A-Za-z0-9_-]{43}$/.test(changes[0]!))result.invalid=true;
    else result.emailChangeToken=changes[0];
  }
  const codes = params.flatMap(p => p.getAll('code'));
  if (codes.length) {
    const code = codes[0]!;
    if (codes.length !== 1 || url.searchParams.has('code') || !result.requestId || result.invalid || !/^[0-9]{8}$/.test(code)) {
      return result.locale ? {invalid: true, locale: result.locale} : {invalid: true};
    }
    result.pairingCode = code;
  }
  if (!result.invalid && !result.requestId && ['/connect', '/login'].includes(url.pathname)) {
    const storedId = historyState?.pairingRequestId;
    if (typeof storedId === 'string' && pairingId.test(storedId)) result.requestId = storedId;
  }
  if(url.pathname==='/operator/venues'&&!result.invalid){
    const venues=params[1]!.getAll('venue');
    if(venues.length){
      if(venues.length===1&&pairingId.test(venues[0]!))result.operatorVenueId=venues[0];
      else result.invalid=true;
    }else if(!url.hash&&typeof historyState?.operatorVenueId==='string'&&pairingId.test(historyState.operatorVenueId)){
      result.operatorVenueId=historyState.operatorVenueId;
    }
  }
  return result;
}


export interface SetupPairingLink {requestId: string; state: string; codeChallenge: string}
const setupStorageKey = 'cloud.setupPairing';
export const setupLifetimeMs = 3_600_000;
const setupReturnMs = 86_400_000;
const pairingToken = /^[A-Za-z0-9_-]{43}$/;
const pairingId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function validSetupPairingLink(value: Partial<SetupPairingLink>): value is SetupPairingLink {
  return typeof value.requestId === 'string' && pairingId.test(value.requestId)
    && typeof value.state === 'string' && pairingToken.test(value.state)
    && typeof value.codeChallenge === 'string' && pairingToken.test(value.codeChallenge);
}

/** What this tab keeps while a box's request waits. Anybody can have sent the link, so its name and email are only shown until a press. */
export interface SetupRecord extends SetupPairingLink {
  /** The end by this device's clock. */
  expiresAt: number;
  box?: string;
  email?: string;
  /** The language the box asked for, until the person picks one. */
  locale?: Locale;
  /** The emailed code's token. */
  token?: string;
  /** A code was asked for, or the right one was entered. */
  step?: 'code' | 'proved';
  /** The end of the wait before another code can be asked for. */
  resendAt?: number;
}

/** A bad optional field is dropped alone. */
function validSetupRecord(value: Partial<Record<keyof SetupRecord, unknown>> | null): SetupRecord | undefined {
  const {requestId, state, codeChallenge, expiresAt, box, email, locale, token, step, resendAt} = value ?? {};
  const link = {requestId, state, codeChallenge} as Partial<SetupPairingLink>;
  if (!validSetupPairingLink(link) || typeof expiresAt !== 'number') return;
  return {...link, expiresAt,
    ...(typeof box === 'string' && /^box-[0-9a-f]{4}$/.test(box) && {box}),
    ...(typeof email === 'string' && validEmail(email) && {email: email.trim()}),
    ...((locale === 'en' || locale === 'es') && {locale}),
    ...(typeof token === 'string' && pairingToken.test(token) && {token}),
    ...((step === 'code' || step === 'proved') && {step}),
    // The clock may have gone back since.
    ...(typeof resendAt === 'number' && {resendAt: Math.min(resendAt, Date.now() + 60_000)})};
}
export function setupRecord(): SetupRecord | undefined {
  try { return validSetupRecord(JSON.parse(sessionStorage.getItem(setupStorageKey) ?? 'null')); }
  catch { /* Unavailable or invalid tab storage carries no authority. */ }
}
function saveSetupRecord(record: SetupRecord) {
  try { sessionStorage.setItem(setupStorageKey, JSON.stringify(record)); }
  catch { /* The current page can still sign in. */ }
}
/** An undefined field is removed. Without a waiting box nothing is kept. */
export function changeSetupRecord(changes: {[Key in keyof Omit<SetupRecord, keyof SetupPairingLink>]?: SetupRecord[Key] | undefined}) {
  const record = setupRecord(), changed = record && validSetupRecord({...record, ...changes});
  if (changed) saveSetupRecord(changed);
}
export function keepSetupLocale(locale?: Locale) { changeSetupRecord({locale}); }
export function setupLocale() { return setupRecord()?.locale; }
export function forgetEmailProof() { changeSetupRecord({token: undefined, step: undefined, resendAt: undefined}); }
/** The token of an emailed code that was already entered. */
export function provedToken() {
  const record = setupRecord();
  return record?.step === 'proved' ? record.token : undefined;
}
export function forgetSetupPairingLink() {
  try { sessionStorage.removeItem(setupStorageKey); } catch { /* The current page can still sign in. */ }
}

/** All that is left of a box whose request somebody else took, until the ordinary sign-in says so. */
const takenMark = JSON.stringify({taken: true});
export function markSetupTaken() {
  try { sessionStorage.setItem(setupStorageKey, takenMark); } catch { /* The ordinary sign-in still opens. */ }
}
export function takeSetupTaken(): boolean {
  try { if (sessionStorage.getItem(setupStorageKey) !== takenMark) return false; } catch { return false; }
  forgetSetupPairingLink();
  return true;
}

const sameRequest = (a: SetupPairingLink, b: SetupPairingLink) => a.requestId === b.requestId && a.state === b.state && a.codeChallenge === b.codeChallenge;

/** The tab's record is about this very request. */
export function recordHolds(link: SetupPairingLink) {
  const record = setupRecord();
  return !!record && sameRequest(record, link);
}
/** Changes the end alone, and only of this request. The record is not judged by its age, which the wrong clock may have set. */
export function storeSetupPairingLink(link: SetupPairingLink, endsAt: number) {
  if (recordHolds(link)) changeSetupRecord({expiresAt: endsAt});
}

/** The box's own link: the request in the query, and its name, the owner's email and the language after the #. */
function linkedSetupRecord({searchParams: query, hash}: URL): SetupRecord | undefined {
  if (query.size !== 4 || query.get('code_challenge_method') !== 'S256') return;
  const shown = new URLSearchParams(hash.slice(1));
  const once = (name: string) => { const values = shown.getAll(name); return values.length === 1 ? values[0] : undefined; };
  return validSetupRecord({requestId: query.get('request_id'), state: query.get('state'), codeChallenge: query.get('code_challenge'),
    expiresAt: Date.now() + setupLifetimeMs, box: once('box'), email: once('email'), locale: once('lang')});
}

/** endsAt is this device's estimate. Only Cloud knows whether the request has ended. The language comes only from the box's own link. */
export function captureSetupPairingLink(url: URL): {link: SetupPairingLink; endsAt: number; locale?: Locale} | undefined {
  const {pathname} = url, passing = ['/signup', '/forgot-password', '/reset-password'].includes(pathname);
  if (!passing && pathname !== '/login' && pathname !== '/connect-box') { forgetSetupPairingLink(); return; }
  const opened = ({requestId, state, codeChallenge, expiresAt}: SetupRecord) => ({link: {requestId, state, codeChallenge}, endsAt: expiresAt});
  let kept = setupRecord();
  if (kept && kept.expiresAt + setupReturnMs <= Date.now()) kept = undefined;
  if (pathname === '/login' && url.search) {
    const linked = linkedSetupRecord(url);
    // The box sends the same link again within the hour, and the owner may be further on by then.
    if (!linked || !kept || !sameRequest(kept, linked)) {
      forgetSetupPairingLink();
      if (!linked) return;
      saveSetupRecord(kept = linked);
    }
    return {...opened(kept), ...(kept.locale && {locale: kept.locale})};
  }
  if (!kept) { forgetSetupPairingLink(); return; }
  if (passing) forgetEmailProof();
  return pathname === '/reset-password' ? undefined : opened(kept);
}

const pageReturnKey = 'cloud.emailRequestReturn';
type PageReturn = {path: string; pairingId?: string; recoveryId?: string; locale: Locale};

export function saveEmailRequestReturn(value: PageReturn) {
  history.replaceState({...history.state, emailRequestReturn: {...value, path: location.pathname}}, '');
  try {sessionStorage.setItem(pageReturnKey, JSON.stringify(value));} catch { /* Storage is optional. */ }
}

function emailRequestReturn(value: Partial<PageReturn> | null | undefined, path: string): PageReturn | undefined {
  if (value?.path !== path || (value.locale !== 'en' && value.locale !== 'es')) return;
  const id = (candidate: unknown) => typeof candidate === 'string' && pairingId.test(candidate) ? candidate : undefined;
  return {path, locale: value.locale, pairingId: id(value.pairingId), recoveryId: id(value.recoveryId)};
}

export function takeEmailRequestReturn(path: string): (PageReturn & {forwarded: boolean}) | undefined {
  let forwarded: ReturnType<typeof emailRequestReturn>;
  try {
    const raw = sessionStorage.getItem(pageReturnKey);
    sessionStorage.removeItem(pageReturnKey);
    if (raw) forwarded = emailRequestReturn(JSON.parse(raw), path);
  } catch { /* Unavailable or invalid tab storage carries no context. */ }
  if (forwarded) {
    history.replaceState({...history.state, emailRequestReturn: forwarded}, '');
    return {...forwarded, forwarded: true};
  }
  const restored = emailRequestReturn(history.state?.emailRequestReturn, path);
  return restored && {...restored, forwarded: false};
}
