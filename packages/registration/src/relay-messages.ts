import {requireTestPlanVenue,type PlanMode} from './organisation-plans.ts';
import {RelayBounds,RelayBoundsError,type RelayBoundsConfig} from './relay-bounds.ts';
import type {Pool} from 'pg';
import {InstallationStore} from './installations.ts';
import {createLeaseTrust,InstallationError,verifyLease,verifyMachine,type LeaseIssuer} from './installation-proof.ts';
import {RelayError,RelayGrantStore,type RelayConfig} from './relay-grants.ts';
import {RelayKeys,relayBody,relayLinkOrigin,relayNoticeLink,relayDailyReportLink,relayOrderHost,relayDetachedContent,paidRelayMessage,messageError,type RelayBody,type RelayDetached,type RelayKeyConfig,type RelayPayloadBinding} from './relay-payload.ts';
import {transaction} from './transaction.ts';
import {RelayControl} from './relay-control.ts';
import {validateAllowanceOptions,type AllowanceOptions} from './billing-allowance-rules.ts';
import {type MailScope} from './ses-feedback-config.ts';
import {acceptPaidTypedRetry,assertLegacySuppressionKeys,legacyRecipientIsSuppressed,legacySuppressionLock,lockMailScope} from './recipient-suppression.ts';
import {mailRecipientRefs} from './mail-attempts.ts';
import {lockPaidMailPause,readPaidMailPause} from './paid-mail-pause.ts';
interface TypedRetryConfig {scope:MailScope;recipientKeys:RelayKeyConfig;legacyKeys:RelayKeyConfig}
export type RelayAction='email-submit'|'email-status'|'email-cancel';
export interface RelayAdmissionConfig {mode:'local-proof';testInbox?:true;grants:RelayConfig;payloadKeys:RelayKeyConfig;replayKeys:RelayKeyConfig;bounds:RelayBoundsConfig;typedRetry?:TypedRetryConfig}
interface MessageRow extends RelayPayloadBinding {binding:string;replay_key_id:string;payload:Buffer|null;state:string;status_revision:number;reason:string|null;expires_at:Date}
function view(row:MessageRow){return {version:1,messageId:row.message_id,state:row.state,statusRevision:row.status_revision,expiresAt:row.expires_at.toISOString(),reason:row.reason};}
/** Admission stays separately configured from the local capture worker. */
export class RelayMessages {
 readonly #pool:Pool;readonly #origin:string;readonly #trusted:ReadonlyMap<string,string>;readonly #installations:InstallationStore;
 readonly #typedRetry?:{scope:MailScope;recipientKeys:RelayKeyConfig;legacyKeys:ReadonlyMap<string,Buffer>};
 readonly #bounds:RelayBounds;readonly #grants:RelayGrantStore;readonly #payload:RelayKeys;readonly #replay:RelayKeys;
 constructor(pool:Pool,issuer:LeaseIssuer,origin:string,config:RelayAdmissionConfig,trusted=createLeaseTrust(issuer),planMode:PlanMode='existing',allowances?:AllowanceOptions,paidCapture=config?.testInbox===true){
  allowances=validateAllowanceOptions(allowances,planMode);
  requireTestPlanVenue('test',planMode);
  if(config?.mode!=='local-proof')messageError('relay_unavailable');
  this.#pool=pool;this.#origin=origin;this.#trusted=trusted;this.#installations=new InstallationStore(pool,issuer,origin,trusted,planMode);
  if(paidCapture&&planMode==='test-venue-levels'&&allowances&&config.typedRetry){
   const {scope,recipientKeys,legacyKeys}=config.typedRetry;
   new RelayKeys(legacyKeys);
   this.#typedRetry={scope,recipientKeys,legacyKeys:new Map(Object.entries(legacyKeys.keys).map(([id,key])=>[id,Buffer.from(key,'hex')]))};
  }
  this.#bounds=new RelayBounds(pool,config.bounds);this.#grants=new RelayGrantStore(pool,config.grants,planMode,allowances,paidCapture);this.#payload=new RelayKeys(config.payloadKeys);this.#replay=new RelayKeys(config.replayKeys);
 }
 authenticate(action:RelayAction,envelope:unknown){return this.#installations.authenticate(action,envelope);}
 async execute(action:RelayAction,envelope:unknown,detached?:RelayDetached){
  if(!['email-submit','email-status','email-cancel'].includes(action))throw new InstallationError('invalid_proof');
  const claims=await this.authenticate(action,envelope),body=relayBody(claims.body,action==='email-submit');
  const submitted=body as RelayBody;
  if(action==='email-submit'){
   if(claims.operationId!==body.messageId||submitted.typedRetry&&!this.#typedRetry)messageError('invalid_message');
   relayDetachedContent(submitted,detached);
  }else if(detached!==undefined)messageError('invalid_message');
  return transaction(this.#pool,async client=>{
   const control=action==='email-submit'?await new RelayControl(this.#pool).lock(client):undefined;
   // Serialize the missing row as well as replays before taking authority/allowance locks.
   await client.query("SELECT pg_advisory_xact_lock(hashtextextended('relay-message:'||$1||':'||$2,0))",[claims.installationId,body.messageId]);
   let row=(await client.query<MessageRow>('SELECT * FROM relay_messages WHERE installation_id=$1 AND message_id=$2',[claims.installationId,body.messageId])).rows[0];
   if(control?.stopped&&!row)throw new RelayError('relay_disabled');
   if(action!=='email-submit'&&!row)messageError('grant_unavailable');
   const grantId=action==='email-submit'?submitted.grantId:row!.grant_id,revision=action==='email-submit'?submitted.grantRevision:row!.grant_revision;
   const current=(await client.query('SELECT public_key FROM installations WHERE id=$1',[claims.installationId])).rows[0];
   if(!current)throw new InstallationError('invalid_proof');
   // Status/cancel reuse the stored reservation and never mint an allowance unit.
   const replayKey=row?.replay_key_id??this.#replay.active;
   const binding=action==='email-submit'?this.#replay.fingerprint(replayKey,claims.installationId,body.messageId,claims.body):row!.binding;
   const intent=action!=='email-submit'?'status':paidRelayMessage(submitted)?'paid-submit':'free-submit';
   const reservation=await this.#grants.reserve(client,{installationId:claims.installationId,publicKey:current.public_key},
    {grantId,grantRevision:revision,messageId:body.messageId,binding},intent);
   // reserve holds account, membership, venue, installation and grant locks through this commit.
   const installation=(await client.query('SELECT i.*,v.environment FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1',[claims.installationId])).rows[0];
   let now=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
   verifyMachine(envelope,installation.public_key,this.#origin,action,now);
   let encoded:unknown;try{encoded=JSON.parse(claims.lease);}catch{throw new InstallationError('invalid_proof');}
   if(JSON.stringify(encoded)!==claims.lease)throw new InstallationError('invalid_proof');
   const lease=verifyLease(encoded,this.#trusted,this.#origin,now);
   if(lease.installationId!==installation.id||lease.venueId!==installation.venue_id||lease.environment!==installation.environment||lease.publicKey!==installation.public_key)throw new InstallationError('invalid_proof');
   const recheck=async()=>{
    now=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
    verifyMachine(envelope,installation.public_key,this.#origin,action,now);
    verifyLease(encoded,this.#trusted,this.#origin,now);
    // reserve already holds these authority rows; a deadline can pass without a writer.
    const live=(await client.query(`SELECT 1 FROM installations i JOIN relay_grants g ON g.installation_id=i.id
     WHERE i.id=$1 AND g.id=$2 AND i.lease_expires_at>$3 AND g.expires_at>$3 AND g.origin_verified_until>$3`,[installation.id,grantId,new Date(now)])).rowCount;
    if(!live)throw new RelayError('grant_unavailable');
   };
   await this.#bounds.check(client);await recheck();
   let created=false;
   if(!row){
    if(reservation.replay)messageError('relay_unavailable');
    if(installation.environment==='production'&&Object.hasOwn(submitted,'token'))messageError('invalid_message');
    // Signed time already passed the 60-second proof window; keep the queue's own
    // deadline within 24 Cloud hours without rejecting a slightly fast venue clock.
    const deadline=Date.parse(submitted.expiresAt);
    const codeExpiresAt=submitted.version===1&&submitted.class==='email_change'?submitted.codeExpiresAt:undefined;
    const codeDeadline=codeExpiresAt?Date.parse(codeExpiresAt):undefined;
    const expiry=Math.min(deadline,codeDeadline??Infinity,now+86400000);
    if(expiry<=now||deadline>claims.issuedAt+86400000||(codeDeadline!==undefined&&codeDeadline>claims.issuedAt+86400000))messageError('invalid_message');
    const counterEnd=await this.#bounds.reserve(client,{grantId,recipient:submitted.recipient,halfLimit:submitted.class==='collection_ready'});
    const typedRetry=submitted.typedRetry?this.#typedRetry:undefined;
    if(typedRetry){
     await client.query(legacySuppressionLock);
     await assertLegacySuppressionKeys(client,typedRetry.legacyKeys);
     await lockMailScope(client,typedRetry.scope);
    }
    if(reservation.paid){
     await lockPaidMailPause(client,installation.venue_id);
     if(await readPaidMailPause(client,installation.venue_id))messageError('paid_mail_paused');
    }
    if(typedRetry){
     const {scope,recipientKeys,legacyKeys}=typedRetry;
     if(await legacyRecipientIsSuppressed(client,submitted.recipient,legacyKeys))messageError('retry_blocked');
     const refs=await mailRecipientRefs(client,{config:{scope},recipientKeys,recipient:submitted.recipient});
     await acceptPaidTypedRetry(client,scope,refs,{venueId:installation.venue_id,installationId:installation.id,messageId:body.messageId});
    }
    await recheck();
    if(expiry<=now)messageError('invalid_message');
    const grant=(await client.query('SELECT management_origin FROM relay_grants WHERE id=$1',[grantId])).rows[0];
    const linkOrigin=relayLinkOrigin(submitted)??grant.management_origin,remote=linkOrigin!==grant.management_origin;
    if(remote){
     // The name this box was given, which can differ from the venue's current one.
     const name=(await client.query(`SELECT configuration->>'staffHostname' AS hostname FROM installation_services
      WHERE installation_id=$1 AND service='remote_access' AND state<>'unconfigured'`,[installation.id])).rows[0]?.hostname;
     if(!name||linkOrigin!=='https://'+name)messageError('invalid_message');
    }
    relayNoticeLink(submitted,linkOrigin);
    if(submitted.class==='daily_report'&&!relayDailyReportLink(submitted,linkOrigin))
     messageError('invalid_message');
    if(submitted.class==='invoice'&&!(await client.query("SELECT 1 FROM remote_hostnames WHERE venue_id=$1 AND kind='public' AND hostname=$2",
     [installation.venue_id,relayOrderHost(submitted.facts.orderUrl)])).rowCount)delete submitted.facts.orderUrl;
    const metadata={installation_id:claims.installationId,message_id:body.messageId,grant_id:grantId,grant_revision:revision,class:submitted.class,key_id:this.#payload.active};
    const encrypted=this.#payload.seal(metadata,{...submitted,managementOrigin:grant.management_origin,...(remote&&{linkOrigin}),
     ...(detached&&{detached})});
    row=(await client.query<MessageRow>(`INSERT INTO relay_messages(installation_id,message_id,grant_id,grant_revision,class,binding,replay_key_id,key_id,payload,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[metadata.installation_id,metadata.message_id,grantId,revision,submitted.class,binding,replayKey,metadata.key_id,encrypted,new Date(expiry)])).rows[0]!;
    // The INSERT's byte trigger may wait after every earlier check; acquire no new locks.
    await recheck();
    if(expiry<=now)messageError('invalid_message');
    if(counterEnd.getTime()<=now)throw new RelayBoundsError('relay_unavailable',{cause:{kind:'relay_counter_expired',counterEndsAt:counterEnd.getTime(),observedAt:now}});
    created=true;
   }else if(!reservation.replay)messageError('relay_unavailable');
   if(action==='email-cancel'&&(row.state==='queued'||row.state==='sending')){
    // Settlement can change sending to queued while authority is checked.
    row=(await client.query<MessageRow>('SELECT * FROM relay_messages WHERE installation_id=$1 AND message_id=$2 FOR UPDATE',[claims.installationId,body.messageId])).rows[0]??row;
    if(row.state==='sending')await client.query('UPDATE relay_messages SET cancel_requested=true WHERE installation_id=$1 AND message_id=$2 AND NOT cancel_requested',[claims.installationId,body.messageId]);
   }
   if(row.state==='queued'&&(row.expires_at.getTime()<=now||action==='email-cancel')){
    const state=row.expires_at.getTime()<=now?'expired':'cancelled';
    // Handoff may acquire the row after our read; only queued content can be cleared.
    const changed=(await client.query<MessageRow>(`UPDATE relay_messages SET state=$3,reason=$3,payload=NULL,claim_id=NULL,lease_until=NULL,status_revision=status_revision+1 WHERE installation_id=$1 AND message_id=$2 AND state='queued' RETURNING *`,[claims.installationId,body.messageId,state])).rows[0];
    row=changed??(await client.query<MessageRow>('SELECT * FROM relay_messages WHERE installation_id=$1 AND message_id=$2',[claims.installationId,body.messageId])).rows[0]!;
   }
   if(row.payload)this.#payload.open({...row,payload:row.payload});
   return {created,status:view(row)};
  }).catch(error=>{
   if(error?.code==='P0001'&&error.message==='relay_bytes_exhausted')throw new RelayBoundsError('rate_limited');
   if(error?.code==='P0001'&&error.message==='relay_bytes_unavailable')throw new RelayBoundsError('relay_unavailable');
   throw error;
  });
 }
}
