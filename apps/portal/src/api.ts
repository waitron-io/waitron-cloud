import {validAccountBusinesses} from './account-businesses-controller.ts';
import {validOwnerRecoveryResult} from './owner-recovery-controller.ts';
import {validOwnerTransfer,validOwnerTransferList} from './owner-transfer-types.ts';
import {translations} from './locale.ts';
import {validPasswordLogin,validLoginCompletion,validCodeSignIn,validFactorStatus,validFactorEnrolment,validFactorChange} from './authenticator-types.ts';
import {validRecoveryDate,validRecoveryView} from './recovery-types.ts';
import {validRemoteView,validRemoteDns,validGuestMenuView,validVenueEmail} from './remote-types.ts';
import {validBackupPage,validBackupRangeStage} from './backup-types.ts';
import {validOperatorReports, validSentReportDetail, validSentReportsPage} from './sent-reports-types.ts';
import {validEmail} from './email.ts';
import {validStaffHistoryPage} from './staff-history-types.ts';
import {validInstallation} from './installation-types.ts';
import { validBusinesses, validPairingView } from './pairing-types.ts';
import {validAuthenticationOptions, validPasskeyList, validPasskeySummary, validRegistrationOptions} from './passkey-types.ts';
import {validAccountSessions} from './account-security-types.ts';
import {validDiagnosticExport} from './diagnostic-types.ts';
import {validBackupEndResult,validBillingView,validMethodPresentation,validMethodResult} from './billing-types.ts';
export const enrollmentRequiredEvent = 'cloud-enrollment-required';
export type StaffEmailPreview={venueName:string|null;pilotEndsAt:string;proofExpiresAt:string;consentVersion:string;revision:number;revoked:boolean};
export type ApiResult<T> = {ok: true; value: T} | {ok: false; status: number; code: string; retryAfterMs: number; recoveryExpiresAt?: string};
const operatorId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
type PaidPause={pauseId:string;operatorRequired:boolean};
export type OperatorVenue={id:string;name:string|null;stopped:boolean;paidPause?:PaidPause;ownerAccountId?:string};
export type OperatorVenueSearch={venues:OperatorVenue[];tooMany?:true};
function validOperatorVenue(value:unknown,detail=false):value is OperatorVenue{
  if(!value||typeof value!=='object')return false;
  const {id,name,stopped,paidPause,ownerAccountId}=value as OperatorVenue;
  const keys=Object.keys(value).filter(key=>key!=='ownerAccountId').sort().join(',');
  if(keys!=='id,name,stopped'&&keys!=='id,name,paidPause,stopped')return false;
  return typeof id==='string'&&operatorId.test(id)&&(name===null||typeof name==='string')&&typeof stopped==='boolean'
    &&(!Object.hasOwn(value,'ownerAccountId')||detail&&typeof ownerAccountId==='string'&&operatorId.test(ownerAccountId))
    &&(keys==='id,name,stopped'||!!paidPause&&Object.keys(paidPause).sort().join(',')==='operatorRequired,pauseId'
      &&typeof paidPause.pauseId==='string'&&operatorId.test(paidPause.pauseId)&&typeof paidPause.operatorRequired==='boolean');
}
export type FeatureRequestText = {id: string; title: string; description: string};
export type FeatureRequest = FeatureRequestText & {voteCount: number; voted: boolean};
export type FeatureVote = {id: string; voteCount: number; voted: true};
export type FeatureComment = {id: string; text: string};
function validFeatureComment(value: unknown): value is FeatureComment {
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== 'id,text') return false;
  const {id, text} = value as FeatureComment;
  return typeof id === 'string' && operatorId.test(id) && typeof text === 'string' && !!text.trim() && [...text].length <= 2000;
}
function validFeatureVote(data: Record<string, unknown>, cast: boolean) {
  return typeof data.id === 'string' && operatorId.test(data.id) && typeof data.voted === 'boolean'
    && (!cast || data.voted) && typeof data.voteCount === 'number' && Number.isSafeInteger(data.voteCount)
    && data.voteCount >= Number(data.voted);
}
function validCountryFeatureRequests(data: Record<string, unknown>, votes: boolean): boolean {
  const keys = votes ? 'description,id,title,voteCount,voted' : 'description,id,title';
  return Object.keys(data).length === 1 && Array.isArray(data.requests) && data.requests.length <= 50
    && data.requests.every(request => request && typeof request === 'object' && !Array.isArray(request)
      && Object.keys(request).sort().join(',') === keys && typeof request.id === 'string' && operatorId.test(request.id)
      && typeof request.title === 'string' && typeof request.description === 'string'
      && (!votes || validFeatureVote(request, false)));
}
function validResult(path: string, value: unknown, status: number, body?: Record<string, unknown>): boolean {
  if(path==='/staff-email/preview'){
    const preview=value as Partial<StaffEmailPreview>|null;
    return status===200&&!!preview&&(preview.venueName===null||typeof preview.venueName==='string')
      &&validRecoveryDate(preview.pilotEndsAt)&&validRecoveryDate(preview.proofExpiresAt)&&typeof preview.consentVersion==='string'
      &&Number.isSafeInteger(preview.revision)&&Number(preview.revision)>=0&&typeof preview.revoked==='boolean';
  }
  if(path==='/staff-email/approve')return status===200&&(value as {enabled?:unknown}|null)?.enabled===true;
  if(path==='/backups/download-range/start')return status===200&&validBackupRangeStage(value);
  if(path.startsWith('/owner-recovery/'))return status===200&&validOwnerRecoveryResult(path,value);
  if (path === '/businesses' || path === '/organisations/rename') return status === 200 && validAccountBusinesses(value);
  if(path==='/owner-transfers')return status===200&&validOwnerTransferList(value);
  if(path==='/owner-transfers/create')return status===202&&!!value&&typeof value==='object'&&(value as {status?:unknown}).status==='accepted';
  if(path==='/owner-transfers/accept'||path==='/owner-transfers/cancel')return status===200&&validOwnerTransfer(value);
  if(path==='/operator/actions/requests'||path==='/operator/actions/decide')return [200,201].includes(status)&&validCloudActionRequest(value);
  if(path==='/operator/actions'){
    const view=value as {actions?:unknown;requests?:unknown;operatorVenues?:unknown;operatorFeatureRequests?:unknown;operatorCountry?:unknown}|null;
    const actions=view?.actions;
    return status===200&&(view?.operatorVenues===undefined||view.operatorVenues===true)
      &&(view?.operatorCountry===undefined||view.operatorVenues===true&&typeof view.operatorCountry==='string'&&/^[A-Z]{2}$/.test(view.operatorCountry))
      &&(view?.operatorFeatureRequests===undefined||view.operatorFeatureRequests===true&&view.operatorVenues===true)&&Array.isArray(view?.requests)
      &&view.requests.every(validCloudActionRequest)&&Array.isArray(actions)&&actions.length>0&&actions.length<=16&&new Set(actions.map(a=>a?.id)).size===actions.length&&actions.every(a=>
      a&&typeof a.id==='string'&&Object.hasOwn(translations.en,`cloudAction_${a.id}`)&&['ask-first','act-and-report'].includes(a.policy)&&a.available===false);
  }
  if(path==='/operator/venues/read'){
    const search=value as Partial<OperatorVenueSearch>|null;
    return status===200&&Array.isArray(search?.venues)&&search.venues.length<=10&&search.venues.every(venue=>validOperatorVenue(venue,typeof body?.venueId==='string'))
      &&(search.tooMany===undefined||search.tooMany===true&&search.venues.length===0);
  }
  if(path==='/operator/venues/address-lookup'||path==='/operator/venues/paid-mail-resume')return status===200&&validOperatorVenue(value);
  if(path==='/operator/venues/reports/find')return status===200&&validOperatorReports(value);
  if(path==='/operator/venues/owner-account/reveal-email'){
    const entry=value as {email?:unknown}|null;
    return status===200&&!!entry&&Object.keys(entry).length===1&&typeof entry.email==='string'&&entry.email===entry.email.trim()&&validEmail(entry.email);
  }
  if(path==='/security/email')return status===202&&!!value&&typeof value==='object'&&(value as {status?:unknown}).status==='accepted';
  if(path==='/billing/method/start')return status===200&&validMethodPresentation(value);
  if(path==='/billing/method/verify')return status===200&&validMethodResult(value);
  if(path==='/billing/schedule-test-backup-end')return status===200&&validBackupEndResult(value);
  if(path==='/billing/read'||path==='/billing/start-trial'||path==='/billing/tax/save')return status===200&&validBillingView(value);
  if(path==='/action-proof')return status===200&&!!value&&typeof value==='object'&&Array.isArray((value as any).methods)&&(value as any).methods.length>0&&(value as any).methods.every((m:unknown)=>['email','app','passkey','recovery'].includes(String(m)))&&((value as any).freshUntil===null||typeof (value as any).freshUntil==='string'&&Number.isFinite(Date.parse((value as any).freshUntil)));
  if(path==='/action-proof/email')return status===200&&!!value&&typeof value==='object'&&typeof (value as any).challengeToken==='string'&&/^[A-Za-z0-9_-]{43}$/.test((value as any).challengeToken)&&typeof (value as any).expiresAt==='string'&&Number.isFinite(Date.parse((value as any).expiresAt));
  if(path==='/action-proof/passkey/options')return status===200&&validAuthenticationOptions(value);
  if(path==='/login')return validPasswordLogin(value,status);
  if((path==='/login/factor'||path==='/login/email'||path==='/login/recovery'))return validLoginCompletion(value,status,path,body?.setupPairing!==undefined);
  if(path==='/email-code/request'){
    const sent=value as {token?:unknown;expiresAt?:unknown;resendInSeconds?:unknown}|null;
    return status===202&&typeof sent?.token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(sent.token)
      &&typeof sent.expiresAt==='string'&&Number.isFinite(Date.parse(sent.expiresAt))
      &&Number.isInteger(sent.resendInSeconds)&&Number(sent.resendInSeconds)>=0&&Number(sent.resendInSeconds)<=60;
  }
  if(path==='/email-code/check'){
    const answer=value as {email?:unknown;account?:unknown;passkey?:unknown}|null;
    return status===200&&typeof answer?.email==='string'&&validEmail(answer.email)
      &&(answer.account===false&&answer.passkey===undefined||answer.account===true&&typeof answer.passkey==='boolean');
  }
  if(path==='/email-code/password')return validCodeSignIn(value,status);
  if(path==='/authenticator')return status===200&&validFactorStatus(value);
  if(path==='/authenticator/begin')return status===200&&validFactorEnrolment(value);
  if(path==='/authenticator/activate'||path==='/authenticator/regenerate')return status===200&&validFactorChange(value,path==='/authenticator/activate'?'activate':'regenerate');
  if(path==='/authenticator/remove')return status===200&&validFactorChange(value,'remove');
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  if(path==='/sessions')return validAccountSessions(value);
  if(path==='/passkeys')return validPasskeyList(value);
  if(path==='/passkeys/authentication/options')return validAuthenticationOptions(value);
  if(path==='/passkeys/registration/options')return validRegistrationOptions(value);
  if(path==='/passkeys/registration/verify')return validPasskeySummary(value);
  if(path==='/passkeys/authentication/verify')return typeof data.accountId==='string'&&data.accountId.length>0;
  if(path.startsWith('/recovery/'))return validRecoveryView(value);
  if(path==='/remote-access/status'||path==='/remote-access/apply'||path==='/remote-access/recheck')return validRemoteView(value);
  if(path==='/remote-access/dns')return validRemoteDns(value);
  if(path.startsWith('/venue-email/'))return status===200&&validVenueEmail(value);
  if(path==='/guest-menu/takedown'||path==='/guest-menu/enable')return status===200&&validGuestMenuView(value);
  if(path==='/translation-consent')return status===200&&validTranslationConsents(value);
  if(path==='/alerts')return typeof data.enabled==='boolean'&&typeof data.locale==='string'&&['en','es'].includes(data.locale);
  if(path==='/diagnostics/read')return validDiagnosticExport(value);
  if(path==='/backups/list')return validBackupPage(value);
  if(path==='/country-feature-requests/list')return status===200&&validCountryFeatureRequests(data,true);
  if(path==='/country-feature-requests/vote')return status===200&&Object.keys(data).sort().join(',')==='id,voteCount,voted'&&validFeatureVote(data,true);
  if(path==='/operator/venues/feature-requests/list')return status===200&&validCountryFeatureRequests(data,false);
  if(path==='/country-feature-requests/comments/list'||path==='/operator/venues/feature-requests/comments/list')
    return status===200&&Object.keys(data).length===1&&Array.isArray(data.comments)&&data.comments.length<=50&&data.comments.every(validFeatureComment);
  if(path==='/country-feature-requests/comments/post')return status===200&&validFeatureComment(data);
  if(path==='/operator/venues/feature-requests/hide'||path==='/operator/venues/feature-requests/comments/hide')
    return status===200&&Object.keys(data).length===1&&data.hidden===true;
  if(path==='/sent-reports/list')return status===200&&validSentReportsPage(value);
  if(path==='/security-audit/read')return status===200&&validStaffHistoryPage(value,body?.organisationId);
  if(path==='/sent-reports/read')return status===200&&validSentReportDetail(value);
  if (path === '/pairing/businesses') return validBusinesses(data.businesses);
  if (path === '/pairing/cancel' && body?.onlyIfEnded && typeof data.remainingMs === 'number') return status === 200 && data.remainingMs > 0;
  if (path === '/pairing/authorize' || path === '/pairing/cancel') return status === 200 && typeof data.returnUrl === 'string';
  if (path === '/pairing/inspect' || path === '/pairing/approve') return validPairingView(data);
  if(path==='/installations') return Array.isArray(data.installations)&&data.installations.every(v=>validInstallation(v)&&typeof v.canRevoke==='boolean');
  if(path==='/installations/remove') return status===200&&validInstallation(data)&&typeof data.portalRemovedAt==='string';
  const account = typeof data.accountId === 'string' && data.accountId.length > 0;
  if (path === '/session' || path === '/session/activity') return account && typeof data.expiresAt === 'string' && Number.isFinite(Date.parse(data.expiresAt)) && (data.billingTrialAvailable === undefined || data.billingTrialAvailable === true) && (data.enrollmentRequired === undefined || data.enrollmentRequired === true);
  if (path === '/signup/complete') return status === 201 && typeof data.accountId === 'string' && data.accountId.trim().length > 0;
  if (path === '/signup/request' || path === '/password-reset/request') return status === 202 && data.status === 'accepted';
  return path === '/password-reset/complete' && status === 200 && data.status === 'completed';
}
export function browserCsrfToken() {
 const name=location.protocol==='https:'?'__Host-cloud_csrf':'cloud_csrf';
 const values=document.cookie.split(';').map(value=>value.trim()).filter(value=>value.startsWith(name+'='));
 return values.length===1?values[0]!.slice(name.length+1):'';
}
export async function accountRequest<T>(path: string, body?: Record<string, unknown>, signal?: AbortSignal, csrfOverride?: string, options?: {recoverySources?: boolean}): Promise<ApiResult<T>> {
  const keyDownload = path === '/backups/download-key';
  const manifestDownload = path === '/backups/download-manifest';
  const exporting = path === '/backups/export';
  const wholeDownload = exporting || keyDownload || manifestDownload || path === '/backups/download';
  const rangeRead = path === '/backups/download-range/read';
  const rangeRelease = path === '/backups/download-range/release';
  const download = wholeDownload || rangeRead || rangeRelease || path === '/backups/download-range/start';
  const installationWrite = path === '/installations/remove';
  const reportProof = path === '/sent-reports/list' || path === '/sent-reports/read' || path.startsWith('/country-feature-requests/');
  const auditRead = path === '/security-audit/read';
  const businessPath = path === '/businesses' || path === '/organisations/rename';
  const operatorVenue = path.startsWith('/operator/venues/');
  const venueEmail = path.startsWith('/venue-email/'), staffEmail = path.startsWith('/staff-email/');
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (path === '/recovery/inspect' && options?.recoverySources) headers['X-Waitron-Recovery-Sources'] = '1';
  if ((businessPath && body) || path.startsWith('/owner-transfers/') || path.startsWith('/operator/actions/') || operatorVenue || venueEmail || staffEmail || path.startsWith('/security/') || path.startsWith('/action-proof/') || path.startsWith('/billing/') || path.startsWith('/recovery/') || path.startsWith('/remote-access/') || path.startsWith('/guest-menu/') || path === '/diagnostics/read' || (path === '/alerts' && body) || (path === '/translation-consent' && body) || path === '/backups/list' || download || reportProof || auditRead || path === '/session/activity' || path === '/logout' || path === '/sessions/revoke' || installationWrite || (path.startsWith('/pairing/') && body) || path.startsWith('/passkeys/registration/') || path === '/passkeys/remove' || (path.startsWith('/authenticator/') && body)) {
    headers['X-CSRF-Token'] = csrfOverride ?? browserCsrfToken();
  }
  try {
    const timeout = exporting ? undefined : AbortSignal.timeout(download ? 30_000 : 15_000);
    const response = await fetch(`/api/account${path}`, {method: body ? 'POST' : 'GET', credentials: 'same-origin',
      headers, ...(body ? {body: JSON.stringify(body)} : {}), signal: !timeout ? signal : signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(download ? {mode: 'same-origin', redirect: 'error', cache: 'no-store'} : {})});
    if (rangeRead && response.ok) {
      if (response.status === 206 && response.body && response.headers.get('content-type') === 'application/octet-stream') return {ok:true,value:response as T};
      await response.body?.cancel().catch(()=>{});
      return {ok:false,status:503,code:'unexpected_response',retryAfterMs:0};
    }
    if (rangeRelease && response.status === 204) return {ok:true,value:undefined as T};
    if (wholeDownload && response.ok) {
      const contentType = manifestDownload ? 'application/json' : keyDownload ? 'text/plain; charset=utf-8' : 'application/octet-stream';
      if (response.status === 200 && response.headers.get('content-type') === contentType) {
        if (csrfOverride !== undefined && !keyDownload && !manifestDownload) return {ok: true, value: response as T};
        const value = await response.blob();
        const maxBytes = manifestDownload ? 1024 : 16 * 1024 * 1024;
        if (keyDownload ? value.size === 44 : value.size > 0 && value.size <= maxBytes) return {ok: true, value: value as T};
      }
      return {ok: false, status: 503, code: 'unexpected_response', retryAfterMs: 0};
    }
    const elapsedRetry = businessPath || path.startsWith('/owner-recovery/') || path.startsWith('/owner-transfers') || path.startsWith('/operator/actions') || operatorVenue || venueEmail || path.startsWith('/security/') || path.startsWith('/action-proof') || path.startsWith('/billing/') || path === '/alerts' || path === '/backups/list' || download || reportProof || auditRead || path.startsWith('/pairing/') || path === '/installations' || installationWrite || path === '/diagnostics/read' || path.startsWith('/remote-access/') || path.startsWith('/guest-menu/') || path.startsWith('/recovery/') || path === '/translation-consent' || path.startsWith('/passkeys') || path.startsWith('/authenticator') || path.startsWith('/email-code/') || ['/login', '/login/factor', '/login/email', '/login/recovery', '/sessions', '/sessions/revoke', '/session', '/session/activity', '/logout', '/signup/request', '/signup/complete', '/password-reset/request', '/password-reset/complete'].includes(path), receivedAt = elapsedRetry ? performance.now() : 0;
    const retry = response.headers.get('retry-after') ?? '';
    const serverDate = elapsedRetry ? Date.parse(response.headers.get('date') ?? '') : NaN;
    const retryAfterMs = Math.max(0, /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - (Number.isFinite(serverDate) ? serverDate : Date.now())) || 0;
    if (response.ok && (path==='/security/password'||path==='/security/email/verify'||path==='/action-proof/email/verify'||path==='/action-proof/factor'||path==='/action-proof/passkey/verify'||path === '/logout' || path === '/sessions/revoke' || path === '/passkeys/remove' || path === '/authenticator/cancel') && response.status === 204) return {ok: true, value: undefined as T};
    const value: unknown = await response.json().catch(() => null);
    if (response.ok && validResult(path, value, response.status, body)) return {ok: true, value: value as T};
    const codes = ['proof_required','enrollment_required','dns_not_verified','hostname_conflict','revision_conflict','remote_not_placed','invalid_hostname','pairing_unavailable', 'pairing_expired', 'permission_denied', 'binding_conflict', 'invalid_input', 'credentials_invalid', 'unauthenticated', 'session_expired', 'forbidden', 'link_unavailable', 'password_compromised', 'rate_limited', 'temporarily_unavailable'];
    if(path==='/pairing/approve'&&response.status===403)codes.push('venue_in_other_business','venue_went_live');
    if ([400, 503].includes(response.status) && ['/signup/request', '/password-reset/request', '/email-code/request'].includes(path)) codes.push('browser_check_failed');
    if (response.status === 429 && ['/signup/request', '/signup/complete', '/email-code/request', '/email-code/password'].includes(path)) codes.push('signup_rate_limited');
    if (response.status === 429 && path === '/email-code/request') codes.push('email_code_limited');
    if (response.status === 429 && ['/signup/complete', '/email-code/password'].includes(path)) codes.push('signup_domain_limited');
    if (response.status === 400 && path.startsWith('/email-code/')) codes.push('email_code_invalid', 'email_code_ended');
    if(exporting&&response.status===400)codes.push('restore_key_unavailable');
    if(download&&response.status===413)codes.push('download_too_large');
    if(businessPath&&response.status===400)codes.push('country_unavailable');
    if(businessPath&&response.status===409)codes.push('business_match_ambiguous');
    if(path.startsWith('/owner-recovery/'))codes.push('recovery_scope_limited','recovery_unavailable','recovery_invalid','password_screening_unavailable');
    if(path.startsWith('/owner-transfers/'))codes.push('transfer_unavailable','transfer_pending','recovery_in_progress');
    if(path==='/security/password'&&response.status===503)codes.push('password_screening_unavailable');
    if(path.startsWith('/operator/actions/')&&response.status===409)codes.push('conflict');
    if(path.startsWith('/billing/')&&response.status===409)codes.push('conflict');
    if(response.status===400&&path.startsWith('/authenticator/'))codes.push('setup_unavailable','factor_not_active');
    if(staffEmail)codes.push('relay_disabled','grant_unavailable','origin_unverified','grant_conflict');
    if(response.status===403&&venueEmail)codes.push('venue_email_connected_required');
    if(response.status===403&&['/remote-access/status','/remote-access/dns','/remote-access/apply','/remote-access/recheck'].includes(path))codes.push('remote_plan_required','remote_setup_required','remote_test_only','revoked');
    if(path.startsWith('/recovery/')){
      if(response.status===400)codes.push('confirmation_required','unverified');
      if(response.status===409)codes.push('approval_required','conflict','target_not_fresh','recovery_active');
      if(response.status===403)codes.push('local_integration_only');
    }
    const code = !response.ok && value && typeof value === 'object' && 'error' in value && typeof value.error === 'string' && codes.includes(value.error)
      ? value.error : 'unexpected_response';
    if (response.status === 403 && code === 'enrollment_required' && !['/session','/session/activity'].includes(path)) globalThis.document?.dispatchEvent?.(new Event(enrollmentRequiredEvent));
    const recoveryExpiresAt=(value as {recoveryExpiresAt?:unknown}|null)?.recoveryExpiresAt;
    const malformedBillingBody=response.status===400&&code==='invalid_input'&&path.startsWith('/billing/')
      &&(value as {reason?:unknown}|null)?.reason==='malformed_json';
    return {ok: false, status: response.ok ? 503 : response.status, code:malformedBillingBody?'malformed_json':code, retryAfterMs: elapsedRetry ? Math.max(0, retryAfterMs - (performance.now() - receivedAt)) : retryAfterMs,
      ...(path==='/recovery/approve'&&code==='recovery_active'&&validRecoveryDate(recoveryExpiresAt)?{recoveryExpiresAt}:{})};
  } catch { return {ok: false, status: 0, code: 'network_error', retryAfterMs: 0}; }
}

function validTranslationConsents(value:unknown):boolean{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const consents=(value as Record<string,unknown>).consents;
 if(!Array.isArray(consents))return false;
 const seen=new Set<string>();
 return consents.every(choice=>{
  if(!choice||typeof choice!=='object'||Array.isArray(choice))return false;
  const c=choice as Record<string,unknown>;
  if(typeof c.venueId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(c.venueId)||seen.has(c.venueId))return false;
  seen.add(c.venueId);
  return typeof c.consented==='boolean'&&(c.consented?typeof c.consentedAt==='string'&&Number.isFinite(Date.parse(c.consentedAt)):c.consentedAt===null);
 });
}

function validCloudActionRequest(value:unknown):boolean{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const row=value as Record<string,any>,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 const outcome=row.outcome;
 return uuid.test(row.id)&&uuid.test(row.effectId)&&Number.isSafeInteger(row.version)&&row.version>0&&row.available===false
  &&Object.hasOwn(translations.en,`cloudAction_${row.actionId}`)&&['ask-first','act-and-report'].includes(row.policy)
  &&['pending','approved','rejected','superseded'].includes(row.state)
  &&(outcome==null||outcome.status==='confirmed'||row.actionId==='release_expand'&&outcome.status==='held'&&
    ['source_changed','access_refused','invalid_patch'].includes(outcome.reason))
  &&['occurrence','cell','target','proposal','evidence'].every(key=>typeof row[key]==='string'&&row[key].length>0&&row[key].length<=1000)
  &&typeof row.createdAt==='string'&&Number.isFinite(Date.parse(row.createdAt))
  &&[row.decidedAt,row.approvalExpiresAt].every(time=>time===null||typeof time==='string'&&Number.isFinite(Date.parse(time)))
  &&Array.isArray(row.events)&&row.events.length<=5&&row.events.every((event:any)=>event&&['proposed','approved','rejected','superseded','notice'].includes(event.kind)&&typeof event.at==='string'&&Number.isFinite(Date.parse(event.at)));
}
