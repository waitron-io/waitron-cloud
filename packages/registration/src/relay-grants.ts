import {organisationScopeSql} from '@waitron-cloud/identity';
import {canonicalOrigin,privateManagementOrigin,testRelayInstallationProof,testRelayOriginProof,type TestRelayOrigin} from './test-relay-origin.ts';
import {readMachineClaims,type MachineClaims,type SignedEnvelope} from './installation-proof.ts';
import {PairingError} from './pairing-proof.ts';
import {readVenuePermissions,requireVenueService} from './venue-service-permissions.ts';
import {requireTestPlanVenue,type PlanMode} from './organisation-plans.ts';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {IdentityError,resolveSession} from '@waitron-cloud/identity';
import {transaction} from './transaction.ts';
import {AllowanceError,allowanceMonth,validateAllowanceOptions,type AllowanceOptions} from './billing-allowance-rules.ts';
import {readAllowanceVersion,recordLiveMail,reserveAllowance,spendAllowance} from './billing-allowances.ts';
import {RelayControl} from './relay-control.ts';
import {localRelaySender,readLocalVenueMailSender,savedRelaySender,type LocalRelaySender} from './venue-mail-sender.ts';
import type {RelayClass} from './relay-payload.ts';
import type {PaidMailPause} from './paid-mail-pause.ts';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const version=/^[a-zA-Z0-9_.:-]{1,100}$/;
// Change this whenever the live words in apps/portal/src/locale.ts change: every live owner must then agree again.
export const liveConsentVersion='live-2026-12-25';
// The columns and the box need a date; a live permission ends only by revocation.
const liveExpiresAt='9999-12-31T23:59:59.999Z';
// How long the box's link to the approval page counts; history cleanup keeps its record at least as long.
export const afterSetupLinkMs=900_000;
export function currentConsentVersion(environment:string,practice:string):string{return environment==='production'?liveConsentVersion:practice;}
export class RelayError extends Error {
 readonly code:'relay_disabled'|'invalid_input'|'grant_unavailable'|'origin_unverified'|'grant_conflict'|'message_conflict'|'allowance_exhausted'|'policy_conflict'|'transaction_required';
 constructor(code:RelayError['code']){super(code);this.name='RelayError';this.code=code;}
}
function fail(code:RelayError['code']):never{throw new RelayError(code);}
function exact(value:unknown,keys:string[]):boolean{return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===keys.sort().join(',');}
function date(value:unknown):value is string{return typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;}
function id(value:unknown):value is string{return typeof value==='string'&&uuid.test(value);}
export interface RelayPolicy {version:string;units:number;periodSeconds:number;epoch:string;excess:'refuse';debit:'retain'}
export interface OriginChallenge {installationId:string;managementOrigin:string;challenge:string}
export interface OriginEvidence extends OriginChallenge {domainControl:true;httpsEndpoint:true;expiresAt:string}
export interface RelayConfig {testOrigin?:TestRelayOrigin;setupExpiresAt?:string;mode:'local-proof';consentVersion:string;policy:RelayPolicy;verifyOrigin:(request:OriginChallenge)=>Promise<OriginEvidence>}
export interface RelayApproval {installationId:string;expectedRevision:number;consent:true;consentVersion:string;managementOrigin:string;expiresAt:string}
export interface RelayGrant {id:string;installationId:string;accountId:string;organisationId:string;venueId:string;environment:string;managementOrigin:string;revision:number;expiresAt:string;enabled:boolean}
export type RelayGrantHint=Pick<RelayGrant,'id'|'revision'|'expiresAt'|'enabled'>&{remoteLinks?:true;paid?:true;collectionMail?:true;dailyReportStuckOrders?:true;invoiceBranding?:true};
type RelayFailureReason='hard_bounce'|'complaint'|'provider_suppressed';
interface PaidRelayFailures {
 entries:{messageId:string;class:RelayClass;failedAt:string;reason:RelayFailureReason}[];
 olderCount:number;
 typedRetry?:true;
}
export interface RelayConfiguration {version:1;grant:RelayGrantHint|null;consent?:boolean;sender?:LocalRelaySender|null;paidFailures?:PaidRelayFailures;paidPause?:PaidMailPause}
export interface RelayAfterSetupConsent {consent:true;consentVersion:string;expectedRevision:number;expectedRevoked:boolean}
interface SetupGrantBinding {requestId:string;accountId:string;installationId:string;venueId:string;managementOrigin:string;expiresAt:Date}

export function setupEmailConsentBody(requestId:string,consentVersion:string) {
 return JSON.stringify({purpose:'waitron-cloud-setup-email-consent-v1',requestId,consent:true,consentVersion});
}

// Configuration holds the installation lock already. This projection takes no
// policy or owner locks and is only a hint; submit rechecks sending authority.
export async function readRelayConfiguration(client:PoolClient,installationId:string,paidRelay=false,paidLevel=false,consentVersion?:string):Promise<RelayConfiguration>{
 const row=(await client.query(`SELECT g.id,g.revision,g.expires_at,g.consent_version,v.environment,
   g.origin_verified_until>clock_timestamp() AS origin_verified,
   (g.enabled AND g.revoked_at IS NULL AND NOT c.stopped AND EXISTS (
    SELECT 1 FROM cloud_accounts a
    JOIN cloud_credentials k ON k.account_id=a.id AND k.email_verified_at IS NOT NULL
    JOIN organisation_memberships m ON m.account_id=a.id AND m.organisation_id=v.organisation_id AND m.is_owner
    WHERE a.id=g.account_id AND a.disabled_at IS NULL)) AS enabled
   ${paidRelay?',CASE WHEN i.superseded_by IS NULL THEN v.waitron_mail_paid END AS consent':''}
   FROM relay_grants g JOIN installations i ON i.id=g.installation_id
   JOIN venues v ON v.id=i.venue_id
   CROSS JOIN relay_control c
   WHERE i.id=$1 AND c.singleton
   AND i.revoked_at IS NULL AND i.lease_expires_at>clock_timestamp()
   AND g.public_key=i.public_key AND g.venue_id=v.id AND g.organisation_id=v.organisation_id AND g.environment=v.environment
   AND g.expires_at>clock_timestamp()`,[installationId])).rows[0];
 if(!row)return {version:1,grant:null};
 const live=row.environment==='production';
 // Without the sending service nothing live leaves, so its permission reads off.
 const agreed=consentVersion===undefined?!live:row.consent_version===currentConsentVersion(row.environment,consentVersion);
 const enabled=row.enabled&&agreed;
 const paid=enabled&&row.origin_verified&&(live||(paidLevel&&row.consent===true&&await hasPaidAllowance(client)));
 const grant:RelayGrantHint={id:row.id,revision:row.revision,expiresAt:row.expires_at.toISOString(),enabled,...(enabled?{remoteLinks:true}:{}),...(paid?{paid:true,collectionMail:true,dailyReportStuckOrders:true,invoiceBranding:true}:{})};
 if(live||typeof row.consent!=='boolean')return {version:1,grant};
 const saved=paid?await readLocalVenueMailSender(client,installationId):undefined;
 return {version:1,grant,consent:row.consent,sender:paid?localRelaySender(saved&&savedRelaySender(saved)):null};
}

export async function readPaidRelayFailures(client:PoolClient,venueId:string):Promise<PaidRelayFailures>{
 const {rows}=await client.query<{message_id:string;class:RelayClass;event_time:Date;kind:RelayFailureReason;total:string}>(`
  WITH latest AS (
   SELECT DISTINCT ON (m.message_id) m.message_id,m.class,e.event_time,e.kind
   FROM installations i
   JOIN relay_messages m ON m.installation_id=i.id
   JOIN relay_reservations r USING (installation_id,message_id)
   JOIN mail_attempts a ON a.purpose='venue-email' AND a.installation_id=m.installation_id AND a.queue_id=m.message_id
   JOIN mail_feedback_events e ON e.attempt_tag=a.attempt_tag
   WHERE i.venue_id=$1 AND r.paid
    AND e.kind IN ('hard_bounce','complaint','provider_suppressed')
    AND e.event_time>=statement_timestamp()-interval '31 days'
   ORDER BY m.message_id,e.event_time DESC,a.attempt DESC,e.id DESC
  )
  SELECT *,count(*) OVER () AS total FROM latest
  ORDER BY event_time DESC,message_id LIMIT 100`,[venueId]);
 return {entries:rows.map(row=>({messageId:row.message_id,class:row.class,failedAt:row.event_time.toISOString(),reason:row.kind})),
  olderCount:rows.length?Number(rows[0]!.total)-rows.length:0};
}
interface GrantRow {
 id:string;installation_id:string;account_id:string;organisation_id:string;venue_id:string;environment:string;public_key:string;
 management_origin:string;consent_version:string;revision:number;expires_at:Date;origin_verified_until:Date;enabled:boolean;revoked_at:Date|null;
}
interface InstallationRow {id:string;venue_id:string;organisation_id:string;legal_business_id:string;environment:string;public_key:string;revoked_at:Date|null;superseded_by:string|null;lease_expires_at:Date|null;setup_pairing_account_id:string|null;paidMail?:boolean}
function view(g:GrantRow):RelayGrant{return {id:g.id,installationId:g.installation_id,accountId:g.account_id,organisationId:g.organisation_id,venueId:g.venue_id,environment:g.environment,managementOrigin:g.management_origin,revision:g.revision,expiresAt:g.expires_at.toISOString(),enabled:g.enabled&&g.revoked_at===null};}
async function now(client:PoolClient):Promise<number>{return (await client.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();}
async function session(client:PoolClient,token:string,csrfToken:string){
 try{return await resolveSession(client,token,{csrfToken,touch:false});}catch(e){if(e instanceof IdentityError)fail('grant_unavailable');throw e;}
}
async function account(client:PoolClient,accountId:string){
 if(!(await client.query('SELECT id FROM cloud_accounts WHERE id=$1 AND disabled_at IS NULL FOR SHARE',[accountId])).rowCount)fail('grant_unavailable');
 if(!(await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 AND email_verified_at IS NOT NULL FOR SHARE',[accountId])).rowCount)fail('grant_unavailable');
}
async function authority(client:PoolClient,accountId:string,installationId:string,planMode:PlanMode,allowances?:AllowanceOptions,sessionAuthority=false,paidCapture=false):Promise<InstallationRow>{
 const candidate=(await client.query('SELECT v.organisation_id,v.legal_business_id,v.environment,i.venue_id FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1',[installationId])).rows[0];
 if(!candidate)fail('grant_unavailable');
 if(!(await client.query(`SELECT account_id FROM organisation_memberships WHERE account_id=$1 AND organisation_id=$2 AND is_owner AND ${sessionAuthority?organisationScopeSql('account_id','organisation_id'):'true'} FOR SHARE`,[accountId,candidate.organisation_id])).rowCount)fail('grant_unavailable');
 const live=candidate.environment==='production';
 if(allowances){
  // Billing writers take business parents before venue and installation locks.
  await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[candidate.organisation_id]);
  await client.query('SELECT id FROM legal_businesses WHERE id=$1 AND organisation_id=$2 FOR SHARE',[candidate.legal_business_id,candidate.organisation_id]);
  await client.query('SELECT legal_business_id FROM billing_businesses WHERE legal_business_id=$1 AND organisation_id=$2 FOR SHARE',[candidate.legal_business_id,candidate.organisation_id]);
 }
 // Policy can synchronise expired setup, so it precedes every installation lock.
 let paidLevel=false;
 try{
  if(paidCapture&&planMode==='test-venue-levels'){
   const {level}=await readVenuePermissions(client,candidate.venue_id,planMode);
   paidLevel=level==='connected'||level==='hosted';
  }else await requireVenueService(client,candidate.venue_id,'transactional_email',planMode);
 }
 catch(error){if(error instanceof Error&&error.message==='permission_denied')fail('grant_unavailable');throw error;}
 const venue=(await client.query(`SELECT organisation_id,legal_business_id,environment${paidLevel?',waitron_mail_paid':''}
  FROM venues WHERE id=$1 AND venue_kind IS DISTINCT FROM 'demo' FOR SHARE`,[candidate.venue_id])).rows[0];
 if(!venue||venue.organisation_id!==candidate.organisation_id||venue.environment!==candidate.environment||!['test','production'].includes(venue.environment))fail('grant_unavailable');
 if((allowances||live)&&venue.legal_business_id!==candidate.legal_business_id)fail('grant_unavailable');
 const row=(await client.query('SELECT * FROM installations WHERE id=$1 FOR SHARE',[installationId])).rows[0];
 if(!row||row.venue_id!==candidate.venue_id||row.revoked_at||row.superseded_by)fail('grant_unavailable');
 return {...row,...venue,paidMail:live||(paidLevel&&venue.waitron_mail_paid===true)};
}
async function practiceAuthority(client:PoolClient,accountId:string,installationId:string,planMode:PlanMode):Promise<InstallationRow>{
 const installation=await authority(client,accountId,installationId,planMode,undefined,true);
 if(installation.environment!=='test')fail('grant_unavailable');
 return installation;
}
async function hasPaidAllowance(client:PoolClient):Promise<boolean>{
 const day=(await client.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day;
 try{await readAllowanceVersion(client,allowanceMonth(day).from);return true;}
 catch(error){if(error instanceof AllowanceError&&error.code==='allowance_unavailable')return false;throw error;}
}
function liveInstallation(row:InstallationRow,time:number){if(!row.lease_expires_at||row.lease_expires_at.getTime()<=time)fail('grant_unavailable');}
async function lockGrant(client:PoolClient,installationId:string){
 // Serialize first approval too; there is no grant row to lock until it is created.
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended('relay-grant:'||$1,0))",[installationId]);
 return (await client.query<GrantRow>('SELECT * FROM relay_grants WHERE installation_id=$1 FOR UPDATE',[installationId])).rows[0];
}

async function writeGrant(client:PoolClient,installation:InstallationRow,accountId:string,
 input:Pick<RelayApproval,'managementOrigin'|'consentVersion'|'expiresAt'>,verifiedUntil:string):Promise<GrantRow>{
 return (await client.query<GrantRow>(`INSERT INTO relay_grants
 (id,installation_id,account_id,organisation_id,venue_id,environment,public_key,management_origin,consent_version,revision,expires_at,origin_verified_until,enabled)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$11,true)
 ON CONFLICT(installation_id) DO UPDATE SET account_id=excluded.account_id,organisation_id=excluded.organisation_id,
 venue_id=excluded.venue_id,environment=excluded.environment,public_key=excluded.public_key,management_origin=excluded.management_origin,
 consent_version=excluded.consent_version,revision=relay_grants.revision+1,expires_at=excluded.expires_at,origin_verified_until=excluded.origin_verified_until,enabled=true,revoked_at=NULL
 RETURNING *`,[randomUUID(),installation.id,accountId,installation.organisation_id,installation.venue_id,installation.environment,installation.public_key,input.managementOrigin,input.consentVersion,input.expiresAt,verifiedUntil])).rows[0]!;
}

/** A relay grant binds an owner to one installed box. */
export class RelayGrantStore {
 readonly #pool:Pool;readonly #config:RelayConfig|undefined;readonly #planMode:PlanMode;readonly #allowances:AllowanceOptions|undefined;
 readonly #paidCapture:boolean;
 constructor(pool:Pool,config?:RelayConfig,planMode:PlanMode='existing',allowances?:AllowanceOptions,paidCapture=false){
  this.#allowances=validateAllowanceOptions(allowances,planMode);
  requireTestPlanVenue('test',planMode);
  this.#pool=pool;this.#planMode=planMode;this.#paidCapture=paidCapture&&!!this.#allowances;
  if(config!==undefined){
   const p=config?.policy;
   if(config?.mode!=='local-proof'||typeof config.consentVersion!=='string'||!version.test(config.consentVersion)||typeof config.verifyOrigin!=='function'
    ||!p||typeof p.version!=='string'||!version.test(p.version)||!Number.isSafeInteger(p.units)||p.units<1||p.units>1_000_000
    ||!Number.isSafeInteger(p.periodSeconds)||p.periodSeconds<1||p.periodSeconds>366*86400||!date(p.epoch)||p.excess!=='refuse'||p.debit!=='retain')fail('invalid_input');
   if(config.testOrigin&&(config.testOrigin.environment!=='test'||!canonicalOrigin(config.testOrigin.origin)||!(config.testOrigin.trusted instanceof Map)))fail('invalid_input');
   if(config.setupExpiresAt!==undefined&&!date(config.setupExpiresAt))fail('invalid_input');
   this.#config={...config,policy:{...p},...(config.testOrigin?{testOrigin:{...config.testOrigin,trusted:new Map(config.testOrigin.trusted)}}:{})};
  }
 }
 #configured():RelayConfig{if(!this.#config)fail('relay_disabled');return this.#config;}
 async approve(token:string,csrfToken:string,input:RelayApproval,proof?:SignedEnvelope):Promise<RelayGrant>{
  const config=this.#configured();
  if(!exact(input,['installationId','expectedRevision','consent','consentVersion','managementOrigin','expiresAt'])||!id(input.installationId)
   ||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||input.expectedRevision>=2147483647||input.consent!==true
   ||input.consentVersion!==config.consentVersion||!canonicalOrigin(input.managementOrigin)||!date(input.expiresAt))fail('invalid_input');
  const verifyTest=async(client:PoolClient,installation:InstallationRow)=>{
   if(!config.testOrigin)fail('origin_unverified');
   let claims:MachineClaims;try{claims=readMachineClaims(proof);}catch{fail('origin_unverified');}
   const operation=(await client.query('SELECT digest FROM installation_operations WHERE installation_id=$1 AND operation_id=$2',[installation.id,claims.operationId])).rows[0];
   const digest=createHash('sha256').update(JSON.stringify(['configuration',claims.body])).digest('hex');
   if(operation?.digest!==digest)fail('origin_unverified');
   const time=await now(client);liveInstallation(installation,time);
   try{testRelayOriginProof(config.testOrigin,installation,input.managementOrigin,proof!,time);}catch{fail('origin_unverified');}
  };
  // Authenticate before network proof; the test exception is checked again under the grant's locks.
  await transaction(this.#pool,async client=>{const actor=await session(client,token,csrfToken);await account(client,actor.accountId);
   const installation=await practiceAuthority(client,actor.accountId,input.installationId,this.#planMode);
   if(proof)await verifyTest(client,installation);
  });
  let verifiedUntil=input.expiresAt;
  if(!proof){
   const challenge={installationId:input.installationId,managementOrigin:input.managementOrigin,challenge:randomUUID()};
   let evidence:OriginEvidence;
   try{evidence=await config.verifyOrigin({...challenge});}catch{return fail('origin_unverified');}
   if(!evidence||evidence.installationId!==challenge.installationId||evidence.managementOrigin!==challenge.managementOrigin||evidence.challenge!==challenge.challenge
    ||evidence.domainControl!==true||evidence.httpsEndpoint!==true||!date(evidence.expiresAt))fail('origin_unverified');
   verifiedUntil=evidence.expiresAt;
  }
  return transaction(this.#pool,async client=>{
   const actor=await session(client,token,csrfToken);await account(client,actor.accountId);const installation=await practiceAuthority(client,actor.accountId,input.installationId,this.#planMode);
   const prior=await lockGrant(client,installation.id);
   if((prior?.revision??0)!==input.expectedRevision)fail('grant_conflict');
   const time=await now(client);liveInstallation(installation,time);
   if(Date.parse(verifiedUntil)<=time||Date.parse(verifiedUntil)<Date.parse(input.expiresAt))fail('origin_unverified');
   if(Date.parse(input.expiresAt)<=time)fail('invalid_input');
   const g=await writeGrant(client,installation,actor.accountId,input,verifiedUntil);
   await session(client,token,csrfToken);
   if(proof)await verifyTest(client,installation);
   return view(g);
  });
 }
 async #afterSetupAuthority(client:PoolClient,token:string,csrfToken:string,proof:SignedEnvelope,approving:boolean){
  const {testOrigin,setupExpiresAt,consentVersion}=this.#configured();
  if(!testOrigin)fail('relay_disabled');
  if((await new RelayControl(this.#pool).lock(client)).stopped)fail('relay_disabled');
  const actor=await session(client,token,csrfToken);
  await account(client,actor.accountId);
  let claims:MachineClaims;
  try{claims=readMachineClaims(proof);}catch{fail('origin_unverified');}
  const installation=await authority(client,actor.accountId,claims.installationId,this.#planMode,undefined,true);
  if(installation.setup_pairing_account_id!==null)fail('grant_unavailable');
  const prior=approving?await lockGrant(client,installation.id):
   (await client.query<GrantRow>('SELECT * FROM relay_grants WHERE installation_id=$1',[installation.id])).rows[0];
  const operation=(await client.query(`SELECT o.digest,o.created_at,EXISTS(SELECT 1 FROM installation_operations later
    WHERE later.installation_id=o.installation_id AND later.digest='approved' AND later.created_at>=o.created_at) AS overtaken
   FROM installation_operations o WHERE o.installation_id=$1 AND o.operation_id=$2${approving?' FOR UPDATE OF o':''}`,[installation.id,claims.operationId])).rows[0];
  const digest=createHash('sha256').update(JSON.stringify(['configuration',claims.body])).digest('hex');
  await session(client,token,csrfToken);
  const time=await now(client);
  const live=installation.environment==='production',expiresAt=live?liveExpiresAt:setupExpiresAt;
  if(!expiresAt||Date.parse(expiresAt)<=time)fail('relay_disabled');
  liveInstallation(installation,time);
  // The link counts from Cloud's own record of the box asking, not while a later withdrawal stands, and never after a later link agreed.
  const asked:number=operation?.created_at.getTime();
  if(operation?.digest!==digest||operation.overtaken||time-asked>afterSetupLinkMs||(prior?.revoked_at&&asked<=prior.revoked_at.getTime()))fail('origin_unverified');
  let managementOrigin:string;
  try{
   managementOrigin=JSON.parse(claims.body).managementOrigin;
   testRelayOriginProof(testOrigin,installation,managementOrigin,proof,asked);
  }catch{fail('origin_unverified');}
  return {actor,installation,prior,time,live,expiresAt,consentVersion:currentConsentVersion(installation.environment,consentVersion),managementOrigin,asked,operationId:claims.operationId,digest};
 }
 async previewAfterSetup(token:string,csrfToken:string,proof:SignedEnvelope){
  return transaction(this.#pool,async client=>{
   const {installation,prior,live,expiresAt,consentVersion,asked}=await this.#afterSetupAuthority(client,token,csrfToken,proof,false);
   // Read the name only here so grant authority also works against older upgrade schemas.
   const venue=(await client.query<{display_name:string|null}>('SELECT display_name FROM venues WHERE id=$1',[installation.venue_id])).rows[0]!;
   return {venueName:venue.display_name,...(live?{}:{pilotEndsAt:expiresAt}),proofExpiresAt:new Date(asked+afterSetupLinkMs).toISOString(),
    consentVersion,revision:prior?.revision??0,revoked:!!prior?.revoked_at};
  });
 }
 async approveAfterSetup(token:string,csrfToken:string,proof:SignedEnvelope,consent:RelayAfterSetupConsent):Promise<RelayGrantHint>{
  const config=this.#configured();
  if(!exact(consent,['consent','consentVersion','expectedRevision','expectedRevoked'])||consent.consent!==true||![config.consentVersion,liveConsentVersion].includes(consent.consentVersion)
   ||!Number.isSafeInteger(consent.expectedRevision)||consent.expectedRevision<0||consent.expectedRevision>=2147483647||typeof consent.expectedRevoked!=='boolean')fail('invalid_input');
  return transaction(this.#pool,async client=>{
   const {actor,installation,prior,time,live,expiresAt,consentVersion,managementOrigin,operationId,digest}=await this.#afterSetupAuthority(client,token,csrfToken,proof,true);
   if(consent.consentVersion!==consentVersion)fail('invalid_input');
   // Revocation leaves the revision unchanged, so consent binds both fields.
   if((prior?.revision??0)!==consent.expectedRevision||!!prior?.revoked_at!==consent.expectedRevoked)fail('grant_conflict');
   // No message has this digest, so the link is used and its message cannot be recorded again.
   if(!(await client.query("UPDATE installation_operations SET digest='approved' WHERE installation_id=$1 AND operation_id=$2 AND digest=$3",[installation.id,operationId,digest])).rowCount)fail('origin_unverified');
   if(prior?.enabled&&!prior.revoked_at&&prior.expires_at.getTime()>time){
    // One owner per organisation: a live permission from another account is a former owner's, which the current owner replaces.
    const sameAccount=prior.account_id===actor.accountId;
    if((!live&&!sameAccount)||prior.public_key!==installation.public_key
     ||prior.venue_id!==installation.venue_id||prior.organisation_id!==installation.organisation_id)fail('grant_conflict');
    if(sameAccount&&prior.management_origin===managementOrigin&&prior.consent_version===consentVersion)
     return {id:prior.id,revision:prior.revision,expiresAt:prior.expires_at.toISOString(),enabled:true};
   }
   const grant=await writeGrant(client,installation,actor.accountId,{managementOrigin,consentVersion,expiresAt},expiresAt);
   return {id:grant.id,revision:grant.revision,expiresAt:grant.expires_at.toISOString(),enabled:true};
  });
 }
 /** The setup transaction holds the relay switch and the verified owner's setup binding. */
 async issueSetup(client:PoolClient,binding:SetupGrantBinding,proof:SignedEnvelope):Promise<RelayGrantHint>{
  const {testOrigin,setupExpiresAt,consentVersion}=this.#configured();
  if(!testOrigin||!setupExpiresAt||!privateManagementOrigin(binding.managementOrigin))fail('grant_unavailable');
  await account(client,binding.accountId);
  const installation=await practiceAuthority(client,binding.accountId,binding.installationId,this.#planMode);
  if(installation.venue_id!==binding.venueId||installation.setup_pairing_account_id!==binding.accountId)fail('grant_unavailable');
  const prior=await lockGrant(client,installation.id);
  const time=await now(client);
  if(binding.expiresAt.getTime()<=time)throw new PairingError('pairing_unavailable');
  if(Date.parse(setupExpiresAt)<=time)fail('grant_unavailable');
  liveInstallation(installation,time);
  try{
   const claims=testRelayInstallationProof(testOrigin,installation,proof,time);
   if(claims.body!==setupEmailConsentBody(binding.requestId,consentVersion))throw Error('invalid_proof');
  }catch{throw new PairingError('invalid_proof');}

  if(prior){
   if(!prior.enabled||prior.revoked_at||prior.expires_at.getTime()<=time||prior.origin_verified_until.getTime()<=time)fail('grant_unavailable');
   if(prior.account_id!==binding.accountId||prior.public_key!==installation.public_key||prior.management_origin!==binding.managementOrigin
    ||prior.consent_version!==consentVersion||prior.venue_id!==installation.venue_id||prior.organisation_id!==installation.organisation_id)fail('grant_conflict');
   return {id:prior.id,revision:prior.revision,expiresAt:prior.expires_at.toISOString(),enabled:true};
  }
  const grantId=randomUUID();
  const inserted=await client.query(`INSERT INTO relay_grants
   (id,installation_id,account_id,organisation_id,venue_id,environment,public_key,management_origin,consent_version,revision,expires_at,origin_verified_until,enabled,created_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$10,true,$11)`,
  [grantId,installation.id,binding.accountId,installation.organisation_id,installation.venue_id,installation.environment,
   installation.public_key,binding.managementOrigin,consentVersion,setupExpiresAt,new Date(time)]);
  if(!inserted.rowCount)fail('grant_unavailable');
  return {id:grantId,revision:1,expiresAt:setupExpiresAt,enabled:true};
 }
 async revoke(token:string,csrfToken:string,grantId:string):Promise<void>{
  if(!id(grantId))fail('invalid_input');
  await transaction(this.#pool,async client=>{
   const actor=await session(client,token,csrfToken);
   const candidate=(await client.query<GrantRow>('SELECT * FROM relay_grants WHERE id=$1',[grantId])).rows[0];
   if(!candidate)fail('grant_unavailable');
   // Current owners can revoke even after the consenting owner or installation is disabled.
   if(!(await client.query(`SELECT account_id FROM organisation_memberships WHERE account_id=$1 AND organisation_id=$2 AND is_owner AND ${organisationScopeSql('account_id','organisation_id')} FOR SHARE`,[actor.accountId,candidate.organisation_id])).rowCount)fail('grant_unavailable');
   await client.query('UPDATE relay_grants SET enabled=false,revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1',[grantId]);
   await session(client,token,csrfToken);
  });
 }

 /** Call inside a transaction; the caller authenticates this installation, never the message body. */
 async reserve(client:PoolClient,authenticated:RelayInstallation,input:RelayReservationInput,
  intent:'free-submit'|'paid-submit'|'status'|'handoff'|'handoff-paid-only'='free-submit'):Promise<RelayReservation>{
  const config=this.#configured();
  if(!exact(authenticated,['installationId','publicKey'])||!id(authenticated.installationId)||typeof authenticated.publicKey!=='string'
   ||!exact(input,['grantId','grantRevision','messageId','binding'])||!id(input.grantId)||!id(input.messageId)
   ||!Number.isSafeInteger(input.grantRevision)||input.grantRevision<1||typeof input.binding!=='string'||!input.binding.length||input.binding.length>256)fail('invalid_input');
  // A PoolClient also works in autocommit, where transaction locks would immediately disappear.
  try{await client.query('SAVEPOINT relay_reservation_transaction');}
  catch(error){if((error as {code?:string})?.code==='25P01')fail('transaction_required');throw error;}
  await client.query('RELEASE SAVEPOINT relay_reservation_transaction');
  const candidate=(await client.query<GrantRow>('SELECT * FROM relay_grants WHERE id=$1 AND installation_id=$2',[input.grantId,authenticated.installationId])).rows[0];
  if(!candidate)fail('grant_unavailable');
  await account(client,candidate.account_id);
  const handoff=intent==='handoff'||intent==='handoff-paid-only';
  const installation=await authority(client,candidate.account_id,authenticated.installationId,this.#planMode,this.#allowances,false,
   this.#paidCapture&&(intent==='paid-submit'||handoff));
  const grant=(await client.query<GrantRow>('SELECT * FROM relay_grants WHERE id=$1 FOR SHARE',[candidate.id])).rows[0];
  if(!grant||grant.account_id!==candidate.account_id||grant.installation_id!==installation.id||grant.venue_id!==installation.venue_id
   ||grant.organisation_id!==installation.organisation_id||grant.environment!==installation.environment||grant.public_key!==installation.public_key
   ||authenticated.publicKey!==installation.public_key||grant.revision!==input.grantRevision||!grant.enabled||grant.revoked_at
   ||grant.consent_version!==currentConsentVersion(installation.environment,config.consentVersion))fail('grant_unavailable');
  const live=installation.environment==='production',recorded=!!this.#allowances||live;
  // An account-wide turn covers every installation and the empty first period as well as retries.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('relay-account:'||$1,0))",[grant.account_id]);
  const policy=config.policy;
  await client.query('INSERT INTO relay_policies(version,definition) VALUES($1,$2) ON CONFLICT DO NOTHING',[policy.version,policy]);
  const matches=(await client.query('SELECT version FROM relay_policies WHERE version=$1 AND definition=$2::jsonb FOR SHARE',[policy.version,policy])).rowCount;
  if(!matches)fail('policy_conflict');
  await client.query('INSERT INTO relay_account_policies(account_id,policy_version) VALUES($1,$2) ON CONFLICT DO NOTHING',[grant.account_id,policy.version]);
  if(!(await client.query('SELECT account_id FROM relay_account_policies WHERE account_id=$1 AND policy_version=$2 FOR SHARE',[grant.account_id,policy.version])).rowCount)fail('policy_conflict');
  // Policy rows can wait on another account; deadlines and periods use time after every lock.
  let time=await now(client);liveInstallation(installation,time);
  if(grant.expires_at.getTime()<=time||grant.origin_verified_until.getTime()<=time)fail('grant_unavailable');
  const prior=(await client.query<ReservationRow>('SELECT * FROM relay_reservations WHERE installation_id=$1 AND message_id=$2',[installation.id,input.messageId])).rows[0];
  const paid=intent==='paid-submit'||((handoff||intent==='status')&&prior?.paid===true);
  if(paid&&intent!=='status'&&(!installation.paidMail||(!live&&!await hasPaidAllowance(client))))fail('grant_unavailable');
  if(!prior&&(intent==='status'||handoff))fail('grant_unavailable');
  if(prior){
   if(prior.binding!==input.binding||prior.grant_id!==grant.id||prior.grant_revision!==grant.revision||prior.account_id!==grant.account_id
    ||(prior.paid===true)!==paid)fail('message_conflict');
   if(paid||recorded){
    const saved=(await client.query(`SELECT account_id,venue_id,binding,units::text,state FROM billing_allowance_reservations
     WHERE service='transactional_email' AND installation_id=$1 AND operation_id=$2 FOR SHARE`,[installation.id,input.messageId])).rows[0];
    if(!saved&&(paid||intent!=='handoff-paid-only'))throw new AllowanceError('allowance_unavailable');
    if(saved&&(saved.account_id!==grant.account_id||saved.venue_id!==installation.venue_id||saved.binding!==input.binding||saved.units!=='1'||saved.state!=='spent'))throw new AllowanceError('allowance_conflict');
    const replayedAt=await now(client);liveInstallation(installation,replayedAt);
    if(grant.expires_at.getTime()<=replayedAt||grant.origin_verified_until.getTime()<=replayedAt)fail('grant_unavailable');
   }
   return reservationView(prior,true);
  }
  if(recorded){
   try{
    // An orphaned debit cannot license replacement service work after its row disappears.
    if((await client.query("SELECT id FROM billing_allowance_reservations WHERE service='transactional_email' AND installation_id=$1 AND operation_id=$2",[installation.id,input.messageId])).rowCount)throw new AllowanceError('allowance_conflict');
    const email={accountId:grant.account_id,venueId:installation.venue_id,installationId:installation.id,operationId:input.messageId,binding:input.binding};
    if(live)await recordLiveMail(client,{...email,organisationId:installation.organisation_id,legalBusinessId:installation.legal_business_id});
    else await spendAllowance(client,(await reserveAllowance(client,{...email,service:'transactional_email',units:1n})).id);
    const admittedAt=await now(client);liveInstallation(installation,admittedAt);time=admittedAt;
    if(grant.expires_at.getTime()<=admittedAt||grant.origin_verified_until.getTime()<=admittedAt)fail('grant_unavailable');
   }catch(error){if(error instanceof AllowanceError&&error.code==='allowance_exhausted')fail('allowance_exhausted');throw error;}
  }
  const epoch=Date.parse(policy.epoch),duration=policy.periodSeconds*1000;
  if(time<epoch)fail('policy_conflict');
  const start=epoch+Math.floor((time-epoch)/duration)*duration;
  if(!paid&&!live){
   // Historical schemas have no paid field and every reservation on them is free.
   const used=Number((await client.query(`SELECT count(*) FROM relay_reservations r WHERE account_id=$1 AND period_start=$2
    AND NOT (to_jsonb(r) @> '{"paid":true}') AND EXISTS (SELECT 1 FROM relay_grants g WHERE g.id=r.grant_id AND g.environment='test')`,[grant.account_id,new Date(start)])).rows[0].count);
   if(used>=policy.units)fail('allowance_exhausted');
  }
  // Persist the checked admission instant so a later insert cannot move it outside its period.
  const saved=(await client.query<ReservationRow>(`INSERT INTO relay_reservations
   (installation_id,message_id,grant_id,grant_revision,account_id,policy_version,period_start,period_end,binding,created_at${paid?',paid':''})
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10${paid?',true':''}) RETURNING *`,
   [installation.id,input.messageId,grant.id,grant.revision,grant.account_id,policy.version,new Date(start),new Date(start+duration),input.binding,new Date(time)])).rows[0]!;
  return reservationView(saved,false);
 }

}


export interface RelayInstallation {installationId:string;publicKey:string}
export interface RelayReservationInput {grantId:string;grantRevision:number;messageId:string;binding:string}
export interface RelayReservation {accountId:string;messageId:string;policyVersion:string;periodStart:string;periodEnd:string;replay:boolean;paid:boolean}
interface ReservationRow {account_id:string;message_id:string;policy_version:string;period_start:Date;period_end:Date;binding:string;grant_id:string;grant_revision:number;paid?:boolean}
function reservationView(r:ReservationRow,replay:boolean):RelayReservation{return {accountId:r.account_id,messageId:r.message_id,policyVersion:r.policy_version,periodStart:r.period_start.toISOString(),periodEnd:r.period_end.toISOString(),replay,paid:r.paid===true};}
