import {markAccountActionProof} from './account-action-proof.ts';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {createSession,hashSecret,withEnrollmentPolicy,type SessionCredentials} from '@waitron-cloud/identity';
import {transaction} from './transaction.ts';
import {cancelOwnerTransfers} from './owner-transfer.ts';
import {validLocale,validNewPassword,type AccountLocale} from './account-input.ts';
import {screenPassword,type PasswordScreeningProvider} from './compromised-passwords.ts';
import type {EmailOutbox} from './email-outbox.ts';
import {InstallationStore} from './installations.ts';
import {InstallationError,readMachineClaims,verifyMachine,verifyLease,createLeaseTrust,type LeaseIssuer,type MachineAction} from './installation-proof.ts';
export interface OwnerRecoveryBinding {requestId:string;accountId:string;email:string;organisationId:string;legalBusinessId:string;venueId:string;installationId:string;publicKey:string;environment:string;countryCode:string;expiresAt:string}
type Options={origin:string;countryCode:string;issuer:LeaseIssuer;trusted?:ReadonlyMap<string,string>;screening?:PasswordScreeningProvider;operatorAccountId?:string};
type RequestRow={token_hash:string;account_id:string;email:string;password_fingerprint:string;expires_at:Date;consumed_at:Date|null;purpose:string;recovery_id:string|null;mailbox_proven_at:Date|null;recovery_binding:OwnerRecoveryBinding|null;recovery_decision:'approved'|'refused'|null;recovery_decision_digest:string|null;recovery_decision_result:{result:{requestId:string;state:'approved'|'refused'};envelope:unknown;verifiedAt:number}|null};
type EmailRecovery = {state:'available'|'box_required'|'failed'}|{state:'waiting'|'ready';readyAt?:string};
type RecoveryVenue={installationId:string;venueId:string;organisationName:string;businessName:string;recent:boolean};
async function recoveryBoxes(client:PoolClient,accountId:string,countryCode:string,lock=false){
 const {rows}=await client.query<RecoveryVenue>(`SELECT i.id AS "installationId",v.id AS "venueId",
 COALESCE(o.name,'') AS "organisationName",COALESCE(b.name,'') AS "businessName",
 COALESCE(i.last_contact_at>clock_timestamp()-interval '15 minutes',false) AS recent
 FROM organisation_memberships m JOIN organisations o ON o.id=m.organisation_id JOIN legal_businesses b ON b.organisation_id=o.id
 JOIN venues v ON v.organisation_id=o.id AND v.legal_business_id=b.id JOIN installations i ON i.venue_id=v.id
 JOIN cloud_accounts a ON a.id=m.account_id
 WHERE m.account_id=$1 AND m.is_owner AND i.revoked_at IS NULL AND i.superseded_by IS NULL AND b.country_code=$2
 AND (a.recovery_organisation_id IS NULL OR a.recovery_organisation_id=m.organisation_id) ORDER BY o.name,b.name,v.id
 ${lock?'FOR SHARE OF m,v,b,i':''}`,[accountId,countryCode]);
 return {venues:rows.map(({recent,...venue})=>venue),online:rows.some(box=>box.recent)};
}
export class OwnerRecoveryError extends Error {
 readonly code:'recovery_unavailable'|'recovery_scope_limited'|'recovery_invalid'|'password_compromised'|'password_screening_unavailable';
 constructor(code:OwnerRecoveryError['code']='recovery_unavailable'){super(code);this.name='OwnerRecoveryError';this.code=code;}
}
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
const unavailable=():never=>{throw new OwnerRecoveryError();};
const invalid=():never=>{throw new InstallationError('invalid_proof');};
const time=async(client:PoolClient):Promise<number>=>(await client.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
function ordered(r:OwnerRecoveryBinding):OwnerRecoveryBinding {
 return {requestId:r.requestId,accountId:r.accountId,email:r.email,organisationId:r.organisationId,legalBusinessId:r.legalBusinessId,venueId:r.venueId,installationId:r.installationId,publicKey:r.publicKey,environment:r.environment,countryCode:r.countryCode,expiresAt:r.expiresAt};
}
async function scope(client:PoolClient,accountId:string,organisationId:string){
 const row=(await client.query('SELECT recovery_organisation_id FROM cloud_accounts WHERE id=$1',[accountId])).rows[0];
 if(row.recovery_organisation_id&&row.recovery_organisation_id!==organisationId)throw new OwnerRecoveryError('recovery_scope_limited');
}
async function lockRequest(client:PoolClient,selector:'token_hash'|'recovery_id',value:string):Promise<RequestRow>{
 const candidate=(await client.query(`SELECT account_id FROM password_reset_requests WHERE ${selector}=$1`,[value])).rows[0];
 if(!candidate?.account_id)unavailable();
 if(!(await client.query('SELECT id FROM cloud_accounts WHERE id=$1 AND disabled_at IS NULL FOR UPDATE',[candidate.account_id])).rowCount)unavailable();
 const credential=(await client.query('SELECT * FROM cloud_credentials WHERE account_id=$1 FOR UPDATE',[candidate.account_id])).rows[0];
 const row:RequestRow=(await client.query(`SELECT * FROM password_reset_requests WHERE ${selector}=$1 FOR UPDATE`,[value])).rows[0];
 if(!row||row.account_id!==candidate.account_id||row.consumed_at||row.expires_at.getTime()<=await time(client)||!credential?.email_verified_at
   ||credential.email!==row.email||!credential.password_hash||digest(credential.password_hash)!==row.password_fingerprint)unavailable();
 return row;
}
async function binding(client:PoolClient,row:RequestRow,installationId:string,countryCode:string):Promise<OwnerRecoveryBinding>{
 const initial=(await client.query('SELECT v.organisation_id FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1',[installationId])).rows[0];
 if(!initial)unavailable();await scope(client,row.account_id,initial.organisation_id);
 await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[initial.organisation_id]);
 const current=(await client.query(`SELECT v.id AS venue_id,v.organisation_id,v.legal_business_id,v.environment,b.country_code,i.id AS installation_id,i.public_key
  FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id
  JOIN legal_businesses b ON b.id=v.legal_business_id AND b.organisation_id=v.organisation_id JOIN installations i ON i.venue_id=v.id
  WHERE m.account_id=$1 AND m.is_owner AND i.id=$2 AND i.revoked_at IS NULL AND i.superseded_by IS NULL AND b.country_code=$3
  FOR SHARE OF m,v,b,i`,[row.account_id,installationId,countryCode])).rows[0];
 if(!current||current.organisation_id!==initial.organisation_id)unavailable();
 return {requestId:row.recovery_id!,accountId:row.account_id,email:row.email,organisationId:current.organisation_id,legalBusinessId:current.legal_business_id,
  venueId:current.venue_id,installationId:current.installation_id,publicKey:current.public_key,environment:current.environment,countryCode:current.country_code,expiresAt:row.expires_at.toISOString()};
}
function recovery(row:RequestRow){if(row.purpose!=='owner_recovery'||!row.mailbox_proven_at||!row.recovery_id)unavailable();}
async function emailEligible(client:PoolClient,accountId:string,operatorAccountId?:string){
 return accountId!==operatorAccountId&&!(await client.query('SELECT 1 FROM platform_permissions WHERE account_id=$1',[accountId])).rowCount;
}
async function emailAttempt(client:PoolClient,row:RequestRow){
 return (await client.query<{token_hash:string;status:string|null;valid:boolean;ready_at:Date|null;fresh:boolean;expires_at:Date}>(`SELECT r.token_hash,r.expires_at,e.status,
  r.expires_at>clock_timestamp() AND r.email=$2 AND r.password_fingerprint=$3 AS valid,
  CASE WHEN e.status='sent' THEN e.finished_at+interval '72 hours' END AS ready_at,
  COALESCE(n.created_at>e.finished_at+interval '72 hours',false) AS fresh
  FROM password_reset_requests r LEFT JOIN email_outbox e ON e.id=r.recovery_warning_id AND e.token_hash=r.token_hash AND e.kind='email_recovery'
  JOIN password_reset_requests n ON n.token_hash=$4
  WHERE r.account_id=$1 AND r.purpose='email_recovery' AND r.consumed_at IS NULL`,[row.account_id,row.email,row.password_fingerprint,row.token_hash])).rows[0];
}
async function emailState(client:PoolClient,attempt:Awaited<ReturnType<typeof emailAttempt>>):Promise<EmailRecovery>{
 if(!attempt?.valid)return {state:'available'};
 if(attempt.status==='pending'||attempt.status==='processing')return {state:'waiting'};
 if(attempt.status!=='sent'||!attempt.ready_at)return {state:'failed'};
 return {state:attempt.fresh&&attempt.ready_at.getTime()<=await time(client)?'ready':'waiting',readyAt:attempt.ready_at.toISOString()};
}
async function currentBinding(client:PoolClient,row:RequestRow,countryCode:string){
 recovery(row);if(!row.recovery_binding)unavailable();
 const current=await binding(client,row,row.recovery_binding!.installationId,countryCode);
 if(JSON.stringify(current)!==JSON.stringify(ordered(row.recovery_binding!)))unavailable();return current;
}
/** Mailbox proof and a verified current-box decision never replace the sole-owner membership. */
export class OwnerRecoveryStore {
 readonly #pool:Pool;readonly #outbox:EmailOutbox;readonly #options:Options;readonly #trusted:ReadonlyMap<string,string>;
 constructor(pool:Pool,outbox:EmailOutbox,options:Options){this.#pool=pool;this.#outbox=outbox;this.#options=options;this.#trusted=options.trusted??createLeaseTrust(options.issuer);}
 async begin(token:string){
  this.#token(token);
  return transaction(this.#pool,async client=>{
   let row=await lockRequest(client,'token_hash',digest(token));
   if(row.purpose==='password_reset')row=(await client.query("UPDATE password_reset_requests SET purpose='owner_recovery',recovery_id=$2,mailbox_proven_at=clock_timestamp() WHERE token_hash=$1 RETURNING *",[row.token_hash,randomUUID()])).rows[0];
   recovery(row);
   const {venues,online}=await recoveryBoxes(client,row.account_id,this.#options.countryCode);
   const emailRecovery:EmailRecovery|undefined=await emailEligible(client,row.account_id,this.#options.operatorAccountId)
    ? online?{state:'box_required'}:await emailState(client,await emailAttempt(client,row))
    : undefined;
   return {requestId:row.recovery_id!,state:row.recovery_decision??(row.recovery_binding?'pending':'choose'),venues,...(row.recovery_binding?{request:ordered(row.recovery_binding)}:{}),...(emailRecovery?{emailRecovery}:{})};
  });
 }
 async #requireEmailEligible(client:PoolClient,row:RequestRow){
  recovery(row);
  if(row.recovery_binding||!await emailEligible(client,row.account_id,this.#options.operatorAccountId))unavailable();
  // Keep the box's last signed contact fixed while deciding whether email can replace its approval.
  if((await recoveryBoxes(client,row.account_id,this.#options.countryCode,true)).online)unavailable();
 }
 async startEmail(token:string,locale:AccountLocale='en'):Promise<EmailRecovery>{
  this.#token(token);
  if(!validLocale(locale))throw new OwnerRecoveryError('recovery_invalid');
  return transaction(this.#pool,async client=>{
   const row=await lockRequest(client,'token_hash',digest(token));
   await this.#requireEmailEligible(client,row);
   const attempt=await emailAttempt(client,row),state=await emailState(client,attempt);
   if(state.state==='waiting'||state.state==='ready')return state;
   if(attempt)await client.query('UPDATE password_reset_requests SET consumed_at=clock_timestamp() WHERE token_hash=$1',[attempt.token_hash]);
   const cancelToken=randomBytes(32).toString('base64url');
   const now=await time(client),expiresAt=new Date(now+7*24*60*60_000).toISOString();
   const warningId=await this.#outbox.enqueue(client,'email_recovery',{email:row.email,token:cancelToken,expiresAt,locale});
   await client.query(`INSERT INTO password_reset_requests
    (token_hash,account_id,email,password_fingerprint,created_at,expires_at,purpose,mailbox_proven_at,recovery_warning_id)
    VALUES ($1,$2,$3,$4,$5,$6,'email_recovery',$5,$7)`,[digest(cancelToken),row.account_id,row.email,row.password_fingerprint,new Date(now),expiresAt,warningId]);
   if(row.expires_at.getTime()<=await time(client))unavailable();
   await client.query('UPDATE password_reset_requests SET consumed_at=clock_timestamp() WHERE token_hash=$1',[row.token_hash]);
   return {state:'waiting'};
  });
 }
 async cancelEmail(token:string){
  this.#token(token);
  return transaction(this.#pool,async client=>{
   const row=await lockRequest(client,'token_hash',digest(token));
   if(row.purpose!=='email_recovery')unavailable();
   await client.query('UPDATE password_reset_requests SET consumed_at=clock_timestamp() WHERE token_hash=$1',[row.token_hash]);
   return {state:'cancelled' as const};
  });
 }
 async completeEmail(token:string,password:string,locale:AccountLocale='en'):Promise<SessionCredentials>{
  this.#token(token);
  const passwordHash=await this.#screenedPassword(password,locale);
  return transaction(this.#pool,async client=>{
   const row=await lockRequest(client,'token_hash',digest(token));
   const attempt=await emailAttempt(client,row);
   if(!attempt||(await emailState(client,attempt)).state!=='ready')return unavailable();
   await cancelOwnerTransfers(client,row.account_id,this.#outbox);
   await this.#requireEmailEligible(client,row);
   const session=await this.#replaceCredentials(client,row,passwordHash,locale);
   if(Math.min(row.expires_at.getTime(),attempt.expires_at.getTime())<=await time(client))unavailable();
   return session;
  });
 }
 async select(token:string,installationId:string):Promise<OwnerRecoveryBinding>{
  this.#token(token);if(!uuid(installationId))unavailable();
  return transaction(this.#pool,async client=>{
   const row=await lockRequest(client,'token_hash',digest(token));recovery(row);
   const selected=await binding(client,row,installationId,this.#options.countryCode);
   if(row.recovery_binding&&JSON.stringify(ordered(row.recovery_binding))!==JSON.stringify(selected))unavailable();
   if(row.recovery_decision==='refused')unavailable();
   await client.query('UPDATE password_reset_requests SET recovery_binding=$2 WHERE token_hash=$1',[row.token_hash,selected]);
   if(row.expires_at.getTime()<=await time(client))unavailable();return selected;
  });
 }
 async status(token:string){
  this.#token(token);return transaction(this.#pool,async client=>{
   const row=await lockRequest(client,'token_hash',digest(token));recovery(row);
   if(row.recovery_binding)await currentBinding(client,row,this.#options.countryCode);
   return {requestId:row.recovery_id!,state:row.recovery_decision??(row.recovery_binding?'pending':'choose')};
  });
 }
 authenticate(action:MachineAction,envelope:unknown){return new InstallationStore(this.#pool,this.#options.issuer,this.#options.origin,this.#trusted).authenticate(action,envelope);}
 async #machineProof(client:PoolClient,action:MachineAction,envelope:unknown,verifiedAt?:number){
  const routing=readMachineClaims(envelope);
  const row=(await client.query('SELECT i.*,v.environment FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1 AND i.revoked_at IS NULL AND i.superseded_by IS NULL FOR SHARE OF i,v',[routing.installationId])).rows[0];
  if(!row)invalid();const now=await time(client),claims=verifyMachine(envelope,row.public_key,this.#options.origin,action,verifiedAt??now);
  let lease:unknown;try{lease=JSON.parse(claims.lease);}catch{invalid();}
  if(JSON.stringify(lease)!==claims.lease)invalid();
  const l=verifyLease(lease,this.#trusted,this.#options.origin,verifiedAt??now);
  if(l.installationId!==row.id||l.venueId!==row.venue_id||l.publicKey!==row.public_key||l.environment!==row.environment)invalid();
  return claims;
 }
 async machine(action:MachineAction,envelope:unknown):Promise<unknown>{
  if(!['owner-recovery-read','owner-recovery-approve','owner-recovery-refuse'].includes(action))invalid();
  const claims=await this.authenticate(action,envelope);
  return transaction(this.#pool,async client=>{
   if(action==='owner-recovery-read'){
    if(claims.body!=='{}')invalid();
    const candidates=(await client.query(`SELECT account_id,token_hash FROM password_reset_requests WHERE purpose='owner_recovery' AND consumed_at IS NULL
     AND recovery_decision IS NULL AND expires_at>clock_timestamp() AND recovery_binding->>'installationId'=$1 ORDER BY account_id`,[claims.installationId])).rows;
    const requests:OwnerRecoveryBinding[]=[];
    for(const candidate of candidates){
     // An obsolete challenge is simply absent from this box's work list.
     await client.query('SAVEPOINT recovery_read');
     try{const row=await lockRequest(client,'token_hash',candidate.token_hash);requests.push(await currentBinding(client,row,this.#options.countryCode));}
     catch(error){if(!(error instanceof OwnerRecoveryError))throw error;await client.query('ROLLBACK TO SAVEPOINT recovery_read');}
    }
    await this.#machineProof(client,action,envelope);return {requests};
   }
   let body:{request:OwnerRecoveryBinding;approvedBy?:string;refusedBy?:string};try{body=JSON.parse(claims.body);}catch{invalid();}
   const state=action==='owner-recovery-approve'?'approved':'refused',person=state==='approved'?'approvedBy':'refusedBy';
   if(!body!?.request||!uuid(body![person])||!uuid(body!.request.requestId)||claims.operationId!==body!.request.requestId
    ||claims.body!==JSON.stringify({request:ordered(body!.request),[person]:body![person]}))invalid();
   const row=await lockRequest(client,'recovery_id',claims.operationId),request=await currentBinding(client,row,this.#options.countryCode);
   if(request.installationId!==claims.installationId||JSON.stringify(request)!==JSON.stringify(body!.request))invalid();
   await this.#machineProof(client,action,envelope);
   const decisionDigest=digest(JSON.stringify([action,claims.body]));
   if(row.recovery_decision){if(row.recovery_decision_digest!==decisionDigest)throw new InstallationError('conflict');return row.recovery_decision_result!.result;}
   const result={requestId:request.requestId,state};
   await client.query('UPDATE password_reset_requests SET recovery_decision=$2,recovery_decision_digest=$3,recovery_decision_result=$4 WHERE token_hash=$1',
    [row.token_hash,state,decisionDigest,{result,envelope,verifiedAt:await time(client)}]);
   if(row.expires_at.getTime()<=await time(client))unavailable();return result;
  });
 }
 async complete(token:string,password:string,locale:AccountLocale='en'):Promise<SessionCredentials>{
  this.#token(token);
  const passwordHash=await this.#screenedPassword(password,locale);
  return transaction(this.#pool,async client=>{
   const row=await lockRequest(client,'token_hash',digest(token)),request=await currentBinding(client,row,this.#options.countryCode);
   if(row.recovery_decision!=='approved'||!row.recovery_decision_result)unavailable();
   const {envelope,verifiedAt}=row.recovery_decision_result!;
   const claims=await this.#machineProof(client,'owner-recovery-approve',envelope,verifiedAt);
   if(claims.operationId!==request.requestId||digest(JSON.stringify(['owner-recovery-approve',claims.body]))!==row.recovery_decision_digest)unavailable();
   await cancelOwnerTransfers(client,row.account_id,this.#outbox);
   const session=await this.#replaceCredentials(client,row,passwordHash,locale,request.organisationId);
   await this.#machineProof(client,'owner-recovery-approve',envelope,verifiedAt);
   if(row.expires_at.getTime()<=await time(client))unavailable();return session;
  });
 }
 async #screenedPassword(password:string,locale:AccountLocale){
  if(!validNewPassword(password)||!validLocale(locale))throw new OwnerRecoveryError('recovery_invalid');
  const screened=await screenPassword(this.#options.screening,password);
  if(screened==='compromised')throw new OwnerRecoveryError('password_compromised');
  if(screened==='unavailable')throw new OwnerRecoveryError('password_screening_unavailable');
  return hashSecret(password);
 }
 async #replaceCredentials(client:PoolClient,row:RequestRow,passwordHash:string,locale:AccountLocale,organisationId?:string){
  await client.query('UPDATE cloud_credentials SET password_hash=$2 WHERE account_id=$1',[row.account_id,passwordHash]);
  if(organisationId)await client.query('UPDATE cloud_accounts SET recovery_organisation_id=$2 WHERE id=$1',[row.account_id,organisationId]);
  else await client.query('UPDATE cloud_accounts SET recovery_enrollment_required=true WHERE id=$1',[row.account_id]);
  await client.query('DELETE FROM cloud_passkeys WHERE account_id=$1',[row.account_id]);
  await client.query('UPDATE cloud_authenticator_factors SET version=version+1,secret_generation=NULL,secret_envelope=NULL WHERE account_id=$1',[row.account_id]);
  for(const table of ['cloud_factor_enrolments','cloud_factor_login_challenges','cloud_sign_in_checks','cloud_email_changes','cloud_factor_recovery_codes'])
   await client.query(`UPDATE ${table} SET consumed_at=clock_timestamp() WHERE account_id=$1 AND consumed_at IS NULL`,[row.account_id]);
  await client.query(`UPDATE cloud_webauthn_ceremonies SET consumed_at=clock_timestamp() WHERE consumed_at IS NULL AND
   (account_id=$1 OR action_session_token_hash IN(SELECT token_hash FROM cloud_sessions WHERE account_id=$1))`,[row.account_id]);
  await client.query('DELETE FROM cloud_recognised_browsers WHERE account_id=$1',[row.account_id]);
  await client.query('UPDATE cloud_sessions SET ended_at=clock_timestamp() WHERE account_id=$1 AND ended_at IS NULL',[row.account_id]);
  await client.query('UPDATE password_reset_requests SET consumed_at=clock_timestamp() WHERE account_id=$1 AND consumed_at IS NULL',[row.account_id]);
  await this.#outbox.enqueue(client,'password_changed',{email:row.email,locale});
  const session=await createSession(client,row.account_id);
  await withEnrollmentPolicy({required:true,allowEnrollment:true},()=>markAccountActionProof(client,session.token,session.csrfToken,'recovery'));
  return session;
 }
 #token(token:string){if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))unavailable();}
}
