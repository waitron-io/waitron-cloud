import {requireTestPlanVenue,type PlanMode} from './organisation-plans.ts';
import {readVenuePermissions} from './venue-service-permissions.ts';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {normaliseEmail} from './account-input.ts';
import {RelayError,RelayGrantStore,type RelayConfig} from './relay-grants.ts';
import {RelayKeys,messageError,paidRelayMessage,type RelayKeyConfig,type RelayPayloadBinding} from './relay-payload.ts';
import {localRelaySmtp,recipientRefused,relayTemplate,type RelayContent,type RelayDelivery,type RelaySender} from './relay-smtp.ts';
import {transaction,TransactionDrainExpired} from './transaction.ts';
import type {MailWorkerShutdown} from './mail-worker-loop.ts';
import {RelayControl} from './relay-control.ts';
import {validateAllowanceOptions,type AllowanceOptions} from './billing-allowance-rules.ts';
import {admitMailAttempt,mailRecipientRefs,type SesHandoffConfig,type HandoffAdmission} from './mail-attempts.ts';
import {createSesRelaySender,settleSesRelayReceipt,type RelaySesResult} from './relay-ses-smtp.ts';
import type {SmtpAccountMailConfig} from './smtp-mailer.ts';
import {lockMailScope,advanceMailSuppressionRevision,legacySuppressionLock,legacyRecipientDigest,assertLegacySuppressionKeys,legacyRecipientIsSuppressed} from './recipient-suppression.ts';
import {isValidatedSesFeedbackConfig,sesIdentityPrefix} from './ses-feedback-config.ts';
import {readLocalVenueMailSender,savedRelaySender,venueMailSigningJoin} from './venue-mail-sender.ts';
import {lockPaidMailPause,paidMailHandoffCancelled} from './paid-mail-pause.ts';
interface RelaySesTrialScope {venueId:string;installationId:string;recipient:string;from:string}
export interface RelayWorkerConfig {
 mode:'local-proof';grants:RelayConfig;payloadKeys:RelayKeyConfig;suppressionKeys:RelayKeyConfig;smtpPort:number;sendTimeoutMs?:number;ses?:SesHandoffConfig;
 freeAllowanceRequired?:false;
 sesSmtp?:{smtp:SmtpAccountMailConfig;trust?:{ca?:string|Buffer};scope?:RelaySesTrialScope;allowPaid?:true};
}
interface Row extends RelayPayloadBinding {
 binding:string;state:string;claim_id:string;lease_until:Date;expires_at:Date;attempts:number;expired_claims:number;cancel_requested:boolean;
 use_waitron_sender:boolean;
}
const rowFields='installation_id,message_id,grant_id,grant_revision,class,key_id,binding,state,claim_id,lease_until,expires_at,attempts,expired_claims,cancel_requested,use_waitron_sender';
const states=['queued','sending','accepted','uncertain','failed','expired','cancelled'] as const;
type Terminal='accepted'|'uncertain'|'failed'|'expired'|'cancelled';
const key=(row:Row)=>[row.installation_id,row.message_id];
async function lockMessage(client:PoolClient,row:Row){await client.query("SELECT pg_advisory_xact_lock(hashtextextended('relay-message:'||$1||':'||$2,0))",key(row));}

async function releaseUnstarted(c:PoolClient,row:Row){
 // A replacement worker may already own the row when the original worker stops.
 await c.query(`UPDATE relay_messages SET claim_id=NULL,lease_until=NULL
  WHERE installation_id=$1 AND message_id=$2 AND state='queued' AND claim_id=$3`,[...key(row),row.claim_id]);
}

export class RelayWorker {
 readonly #pool:Pool;readonly #grants:RelayGrantStore|undefined;readonly #payload:RelayKeys|undefined;
 readonly #suppression=new Map<string,Buffer>();readonly #active:string|undefined;
 readonly #send:((content:RelayContent,signal:AbortSignal,admission?:HandoffAdmission,sender?:RelaySender)=>Promise<RelaySesResult>)|undefined;readonly #timeout:number;
 readonly #ses:SesHandoffConfig|undefined;readonly #planMode:PlanMode;
 readonly #usesSesSmtp:boolean;readonly #trial:RelaySesTrialScope|undefined;readonly #allowPaidSes:boolean;
 readonly #handoffIntent:'handoff'|'handoff-paid-only';
 constructor(pool:Pool,config?:RelayWorkerConfig,planMode:PlanMode='existing',allowances?:AllowanceOptions){
  allowances=validateAllowanceOptions(allowances,planMode);
  requireTestPlanVenue('test',planMode);
  this.#pool=pool;this.#planMode=planMode;this.#timeout=config?.sendTimeoutMs??20000;this.#usesSesSmtp=!!config?.sesSmtp;
  const paidCapture=planMode==='test-venue-levels'&&!!allowances;
  this.#allowPaidSes=paidCapture&&!!config?.sesSmtp?.scope&&config.sesSmtp.allowPaid===true;
  this.#handoffIntent=config?.freeAllowanceRequired===false?'handoff-paid-only':'handoff';
  if(!config)return;
  this.#trial=config.sesSmtp?.scope&&{...config.sesSmtp.scope};
  this.#ses=config.ses&&{config:config.ses.config,recipientKeys:{activeKeyId:config.ses.recipientKeys.activeKeyId,keys:{...config.ses.recipientKeys.keys}}};
  if(config.mode!=='local-proof'||!Number.isInteger(this.#timeout)||this.#timeout<1||this.#timeout>20000)messageError('relay_unavailable');
  this.#grants=new RelayGrantStore(pool,config.grants,planMode,allowances,paidCapture);this.#payload=new RelayKeys(config.payloadKeys);
  new RelayKeys(config.suppressionKeys);
  for(const [id,value] of Object.entries(config.suppressionKeys.keys))this.#suppression.set(id,Buffer.from(value,'hex'));
  this.#active=config.suppressionKeys.activeKeyId;
  const capture=!config.sesSmtp||this.#trial||paidCapture?localRelaySmtp(config.smtpPort):undefined;
  if(config.sesSmtp){
   if(!this.#ses||!isValidatedSesFeedbackConfig(this.#ses.config)||!this.#ses.config.purposes.includes('venue-email'))messageError('relay_unavailable');
   try{
    const send=createSesRelaySender(this.#ses.config,config.sesSmtp.smtp,config.sesSmtp.trust);
    this.#send=async(content,signal,admission,sender)=>{
     if(!admission&&paidRelayMessage(content))return {outcome:capture?await capture(content,signal,sender):'refused'};
     if(this.#trial&&capture&&!admission)return {outcome:await capture(content,signal,sender)};
     return send(content,admission!,signal,sender);
    };
   }catch{messageError('relay_unavailable');}
  }else this.#send=async(content,signal,_admission,sender)=>({outcome:await capture!(content,signal,sender)});
 }
 /** Trusted local administration only. No unauthenticated provider event endpoint is installed. */
 async suppress(recipient:string):Promise<void>{
  if(!this.#active||normaliseEmail(recipient)!==recipient)messageError('relay_unavailable');
  if(this.#ses&&(!isValidatedSesFeedbackConfig(this.#ses.config)||!this.#ses.config.purposes.includes('venue-email')||this.#ses.config.policyRevision>2147483647))throw Error('mail_configuration_unavailable');
  await transaction(this.#pool,async c=>{
   await c.query(legacySuppressionLock);await assertLegacySuppressionKeys(c,this.#suppression);
   const digest=legacyRecipientDigest(this.#suppression.get(this.#active!)!,recipient);
   await c.query(`INSERT INTO relay_suppressions(key_id,digest,unscoped) VALUES($1,$2,$3) ON CONFLICT(key_id,digest)
    DO UPDATE SET unscoped=relay_suppressions.unscoped OR EXCLUDED.unscoped`,[this.#active,digest,!this.#ses]);
   if(this.#ses){
    await lockMailScope(c,this.#ses.config.scope);
    const refs=await mailRecipientRefs(c,{...this.#ses,recipient});
    const block=(await c.query('SELECT block_id FROM relay_suppressions WHERE key_id=$1 AND digest=$2',[this.#active,digest])).rows[0];
    for(const ref of refs){
     const values=[this.#ses.config.scope.country,this.#ses.config.scope.providerAccountId,this.#ses.config.scope.region,ref.keyId,ref.digest,this.#active,digest];
     await c.query(`INSERT INTO mail_legacy_suppression_scopes(country,provider_account_id,region,key_id,digest,legacy_key_id,legacy_digest)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,values);
     await c.query(`INSERT INTO mail_legacy_suppression_lifetimes(country,provider_account_id,region,key_id,digest,legacy_key_id,legacy_digest,block_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,[...values,block.block_id]);
    }
    await advanceMailSuppressionRevision(c,this.#ses.config.scope);
   }
  });
 }
 async status(){
  const counts=Object.fromEntries(states.map(s=>[s,0])) as Record<typeof states[number],number>;let attempts=0;
  for(const row of (await this.#pool.query('SELECT state,count(*)::integer AS count,COALESCE(sum(attempts),0)::integer AS attempts FROM relay_messages GROUP BY state')).rows){
   counts[row.state as typeof states[number]]=row.count;attempts+=row.attempts;
  }
  return {counts,attempts};
 }
 /** One bounded database claim and at most one configured SMTP handoff. No config means no work. */
 async runOnce(shutdown?:MailWorkerShutdown):Promise<boolean>{
  if(!this.#send||shutdown?.stop.aborted)return false;
  const claimed=await transaction(this.#pool,async c=>{
   const control=await new RelayControl(this.#pool).lock(c);
   // Serialize capacity decisions across instances; row locks alone do not bound distinct messages.
   await c.query("SELECT pg_advisory_xact_lock(hashtextextended(current_schema()||':relay-worker-capacity',0))");
   const dead=(await c.query<Row>(`SELECT ${rowFields} FROM relay_messages WHERE state='sending' AND lease_until<=clock_timestamp() ORDER BY lease_until FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
   if(dead){await this.#terminal(c,dead,'uncertain','uncertain');return null;}
   if(control.stopped)return undefined;
   const live=Number((await c.query("SELECT count(*) FROM relay_messages WHERE claim_id IS NOT NULL AND lease_until>clock_timestamp() AND state IN ('queued','sending')")).rows[0].count);
   if(live>=4)return undefined;
   const row=(await c.query<Row>(`SELECT ${rowFields} FROM relay_messages WHERE state='queued'
    AND (claim_id IS NULL OR lease_until<=clock_timestamp()) AND (available_at<=clock_timestamp() OR expires_at<=clock_timestamp())
    ORDER BY created_at,installation_id,message_id FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
   if(!row)return undefined;
   const claim=(await c.query<Row>(`UPDATE relay_messages SET claim_id=$3,lease_until=clock_timestamp()+interval '60 seconds',
    expired_claims=expired_claims+CASE WHEN claim_id IS NOT NULL AND expires_at>clock_timestamp() THEN 1 ELSE 0 END
    WHERE installation_id=$1 AND message_id=$2 RETURNING ${rowFields}`,[...key(row),randomUUID()])).rows[0]!;
   if(claim.expired_claims>=8){await this.#terminal(c,claim,'failed','payload_unavailable');return null;}
   return claim;
  },{drain:shutdown?.drain}).catch(error=>{
   if(error instanceof TransactionDrainExpired)return undefined;
   throw error;
  });
  if(claimed===undefined)return false;if(claimed===null)return true;
  if(shutdown?.stop.aborted){
   // Releasing an unstarted claim needs only its row, even if admission is blocked.
   await transaction(this.#pool,c=>releaseUnstarted(c,claimed),{drain:shutdown.drain}).catch(error=>{
    if(!(error instanceof TransactionDrainExpired))throw error;
   });
   return true;
  }
  const handoff=await this.#handoff(claimed,shutdown).catch(async error=>{
   if(error instanceof TransactionDrainExpired)return undefined;
   // A worker that caught an error can give up its slot without shortening the retry delay.
   await transaction(this.#pool,async c=>{
    await c.query(`UPDATE relay_messages SET available_at=GREATEST(available_at,lease_until),claim_id=NULL,lease_until=NULL
     WHERE installation_id=$1 AND message_id=$2 AND state='queued' AND claim_id=$3`,[...key(claimed),claimed.claim_id]);
   },{drain:shutdown?.drain}).catch(releaseError=>{
    if(!(releaseError instanceof TransactionDrainExpired))
     throw new AggregateError([error,releaseError],'Relay handoff and claim release failed',{cause:error});
   });
   throw error;
  });
  if(!handoff)return true;
  const {content,admission,sender}=handoff;
  const controller=new AbortController();
  const signal=shutdown?AbortSignal.any([controller.signal,shutdown.drain]):controller.signal;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let result:RelaySesResult;
  try{
   const timeout=new Promise<RelaySesResult>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve({outcome:'uncertain'});},this.#timeout);});
   result=await Promise.race([this.#send(content,signal,admission,sender),timeout]);
  }catch{result={outcome:'uncertain'};}
  finally{clearTimeout(timer);controller.abort();}
  // Database failure leaves durable sending for conservative recovery; never retry SMTP here.
  await this.#settle(claimed,result.outcome,result.outcome==='refused'&&!!admission?.senderIdentityArn,shutdown?.settlement);
  await settleSesRelayReceipt(this.#pool,admission,result);return true;
 }
 async #terminal(c:PoolClient,row:Row,state:Terminal,reason:string|null){
  await c.query(`UPDATE relay_messages SET state=$3,reason=$4,payload=NULL,claim_id=NULL,lease_until=NULL,status_revision=status_revision+1
   WHERE installation_id=$1 AND message_id=$2`,[...key(row),state,reason]);
 }
 async #handoff(claim:Row,shutdown?:MailWorkerShutdown):Promise<{content:RelayContent;admission?:HandoffAdmission;sender?:RelaySender}|undefined>{
  return transaction(this.#pool,async c=>{
   const control=await new RelayControl(this.#pool).lock(c);
   await lockMessage(c,claim);
   if(control.stopped||shutdown?.stop.aborted){await releaseUnstarted(c,claim);return;}
   // Match admission's lock order: message identity, authority, then the queue row.
   // A cancelled row needs no authority and must not mint a reservation.
   const candidate=(await c.query<Row>(`SELECT ${rowFields} FROM relay_messages WHERE installation_id=$1 AND message_id=$2`,key(claim))).rows[0];
   if(!candidate||candidate.state!=='queued'||candidate.claim_id!==claim.claim_id)return;
   let authorised=true,paid=false;
   try{
    const installation=(await c.query('SELECT public_key FROM installations WHERE id=$1',[claim.installation_id])).rows[0];
    if(!installation)throw new RelayError('grant_unavailable');
    const reserved=await this.#grants!.reserve(c,{installationId:claim.installation_id,publicKey:installation.public_key},
     {grantId:claim.grant_id,grantRevision:claim.grant_revision,messageId:claim.message_id,binding:claim.binding},this.#handoffIntent);
    if(!reserved.replay)messageError('relay_unavailable');
    paid=reserved.paid;
   }catch(e){if(e instanceof RelayError&&e.code==='grant_unavailable')authorised=false;else throw e;}
   // The message identity and grant locks cover the sealed recipient used to choose the provider lock.
   const grant=authorised&&(await c.query('SELECT management_origin,venue_id,environment FROM relay_grants WHERE id=$1',[candidate.grant_id])).rows[0];
   let content:RelayContent|undefined;
   const payload=grant&&(await c.query<{payload:Buffer|null}>(`SELECT payload FROM relay_messages
    WHERE installation_id=$1 AND message_id=$2 AND state='queued' AND claim_id=$3
    AND lease_until>clock_timestamp() AND expires_at>clock_timestamp()`,[...key(candidate),candidate.claim_id])).rows[0]?.payload;
   if(payload)try{
    const opened=this.#payload!.open({...candidate,payload});relayTemplate(opened);
    if(opened.managementOrigin===grant.management_origin&&opened.messageId===candidate.message_id&&opened.grantId===candidate.grant_id&&
      opened.grantRevision===candidate.grant_revision&&opened.class===candidate.class&&paidRelayMessage(opened)===paid)content=opened;
   }catch{/* The queue row is checked again before settling unreadable payloads. */}
   const trial=this.#trial;
   const ses=(!paid||this.#allowPaidSes||grant?.environment==='production')&&this.#ses&&(!trial||(grant&&grant.venue_id===trial.venueId&&candidate.installation_id===trial.installationId&&
    content?.recipient===trial.recipient))?this.#ses:undefined;
   const usesSesSmtp=this.#usesSesSmtp&&!!ses;
   await c.query(legacySuppressionLock);
   if(ses)await lockMailScope(c,ses.config.scope);
   if(paid&&grant)await lockPaidMailPause(c,grant.venue_id);
   const row=(await c.query<Row>(`SELECT ${rowFields} FROM relay_messages WHERE installation_id=$1 AND message_id=$2 FOR UPDATE`,key(claim))).rows[0];
   const now=(await c.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
   if(!row||row.state!=='queued'||row.claim_id!==claim.claim_id||row.lease_until.getTime()<=now)return;
   if(row.expires_at.getTime()<=now){await this.#terminal(c,row,'expired','expired');return;}
   // Authority rows stay locked, but their deadlines can pass while another lock is busy.
   const live=authorised&&(await c.query(`SELECT 1 FROM relay_grants g JOIN installations i ON i.id=g.installation_id
    WHERE g.id=$1 AND g.expires_at>clock_timestamp() AND g.origin_verified_until>clock_timestamp()
    AND i.lease_expires_at>clock_timestamp()`,[row.grant_id])).rowCount;
   if(!live){await this.#terminal(c,row,'cancelled','cancelled');return;}
   if(paid&&grant&&await paidMailHandoffCancelled(c,grant.venue_id,row.installation_id,row.message_id)){
    await this.#terminal(c,row,'cancelled','paid_mail_paused');return;
   }
   if(row.attempts>=8){await this.#terminal(c,row,'failed','refused');return;}
   await assertLegacySuppressionKeys(c,this.#suppression);
   if(!content){await this.#terminal(c,row,'failed','payload_unavailable');return;}
   if(await legacyRecipientIsSuppressed(c,content.recipient,this.#suppression)){await this.#terminal(c,row,'failed','refused');return;}
   let sender:RelaySender|undefined;
   let senderIdentityArn:string|undefined;
   if(this.#planMode==='test-venue-levels'){
    const sesSender=usesSesSmtp?(await c.query<{id:string;display_name:string|null;reply_to:string;verified_from:string|null;ses_identity_arn:string|null}>(`SELECT v.id,v.display_name,s.ses_identity_arn,
     COALESCE(v.waitron_mail_reply_to,v.waitron_mail_from) AS reply_to,
     CASE WHEN s.verified AND s.ses_identity_arn=($4 || s.domain)
       AND ($2::text IS NULL OR s.ses_identity_arn=$2)
       AND s.verified_at>clock_timestamp()-interval '1 hour' AND ($3::text IS NULL OR v.waitron_mail_from=$3) THEN v.waitron_mail_from END AS verified_from
     FROM installations i JOIN venues v ON v.id=i.venue_id ${venueMailSigningJoin}
     WHERE i.id=$1 AND (v.waitron_mail_reply_to IS NOT NULL OR v.waitron_mail_from IS NOT NULL)`,
     [row.installation_id,ses.config.venueIdentityArn??null,trial?.from??null,sesIdentityPrefix(ses.config.scope)])).rows[0]:undefined;
    const saved=usesSesSmtp?sesSender:await readLocalVenueMailSender(c,row.installation_id);
    if(saved){
     // Grant reservation already holds venue policy through handoff.
     const {level}=await readVenuePermissions(c,saved.id,this.#planMode);
     if(level==='connected'||level==='hosted')sender=savedRelaySender(saved,row.use_waitron_sender?null:saved.verified_from);
     if(sender?.from)senderIdentityArn=sesSender?.ses_identity_arn??undefined;
    }
   }
   if(shutdown?.stop.aborted){await releaseUnstarted(c,claim);return;}
   // This commit is the handoff boundary. Later revoke/cancel cannot recall SMTP.
   await c.query('SAVEPOINT relay_mail_admission');
   const changed=await c.query(`UPDATE relay_messages SET state='sending',attempts=attempts+1,status_revision=status_revision+1
    WHERE installation_id=$1 AND message_id=$2 AND claim_id=$3 AND lease_until>clock_timestamp() AND expires_at>clock_timestamp()`,[...key(row),claim.claim_id]);
   if(!changed.rowCount)return;
   let admission:HandoffAdmission|undefined;
   if(ses){
    try{admission=await admitMailAttempt(c,{...ses,recipient:content.recipient,
     senderIdentityArn,senderFrom:sender?.from,paidVenueId:paid?grant.venue_id:undefined,
     claim:{purpose:'venue-email',installationId:row.installation_id,messageId:row.message_id,claimId:claim.claim_id,attempt:row.attempts+1}});}
    catch(error){
     if(!(error instanceof Error)||error.message!=='mail_recipient_suppressed')throw error;
     await c.query('ROLLBACK TO SAVEPOINT relay_mail_admission');await this.#terminal(c,row,'failed','refused');return;
    }
    // Retained-key reads can wait after the earlier deadline check; no attempt survives lost authority.
    const stillLive=(await c.query(`SELECT 1 FROM relay_grants g JOIN installations i ON i.id=g.installation_id
     WHERE g.id=$1 AND g.expires_at>clock_timestamp() AND g.origin_verified_until>clock_timestamp()
     AND i.lease_expires_at>clock_timestamp()`,[row.grant_id])).rowCount;
    if(!stillLive){await c.query('ROLLBACK TO SAVEPOINT relay_mail_admission');await this.#terminal(c,row,'cancelled','cancelled');return;}
   }
   return {content,admission,sender};
  },{drain:shutdown?.drain});
 }
 async #settle(claim:Row,result:RelayDelivery,fallback:boolean,settlement?:AbortSignal){
  await transaction(this.#pool,async c=>{
   const row=(await c.query<Row>(`SELECT ${rowFields} FROM relay_messages WHERE installation_id=$1 AND message_id=$2 AND claim_id=$3 AND state='sending' FOR UPDATE`,[...key(claim),claim.claim_id])).rows[0];
   if(!row)return;
   const now=(await c.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
   if(row.lease_until.getTime()<=now||result==='uncertain'){await this.#terminal(c,row,'uncertain','uncertain');return;}
   if(result==='accepted'){await this.#terminal(c,row,'accepted',null);return;}
   if(result===recipientRefused||(result==='refused'&&!fallback)){await this.#terminal(c,row,'failed',result);return;}
   const seconds=Math.min(900,30*2**(row.attempts-1));
   if(row.expires_at.getTime()<=now+seconds*1000){await this.#terminal(c,row,'expired','expired');return;}
   if(row.attempts>=8){await this.#terminal(c,row,'failed','refused');return;}
   if(row.cancel_requested){await this.#terminal(c,row,'cancelled','cancelled');return;}
   await c.query(`UPDATE relay_messages SET state='queued',reason=NULL,claim_id=NULL,lease_until=NULL,
    available_at=$3::timestamptz+$4*interval '1 second',use_waitron_sender=use_waitron_sender OR $5,
    status_revision=status_revision+1 WHERE installation_id=$1 AND message_id=$2`,[...key(row),new Date(now),seconds,fallback]);
  },{drain:settlement});
 }
}
