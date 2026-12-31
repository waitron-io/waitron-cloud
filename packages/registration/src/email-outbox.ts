import {lastWeeklyPassSql,monitoredCopySql,monitoredResultSql} from './deleted-copies.ts';
import {setTimeout as delay} from 'node:timers/promises';
import {ownerTransferMailLive} from './owner-transfer.ts';
import {IDLE_TIMEOUT_MS} from '@waitron-cloud/identity';
import type {EmailChangeMailer} from './account-security.ts';
import type {SignInCheckMailer} from './sign-in-check.ts';
import {emailCodeLive,type EmailCodeMailer} from './email-code.ts';
import {validServiceAlert,type ServiceAlert,type ServiceAlertMailer} from './service-alert.ts';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { SignupMailer } from './signup.ts';
import type { PasswordRecoveryMailer } from './password-recovery.ts';
import { type OperatorWarning,type AutomaticCode,validAutomaticNotice, validBackupDownloadNotice, validBackupsDeletedNotice, type BackupDownloadNotice, type BackupsDeletedNotice, validContactMessage, validReportReceipt, type ContactMessage, type ContactMessageFailedNotice, type ReportReceipt, validMenuBlockedNotice, type MenuBlockedNotice, type BackupTransferNotice,type BackupAlarmNotice,type MenuBlockMailFailedNotice, validBillingTrialReminder, type BillingTrialReminder, validPaidMailPauseNotice, type PaidMailPauseNotice, validOwnerTransferMail, validOperatorWarning, validVenueSigningNotice, type VenueSigningNotice, type AddressCapNotice, type SignupVolumeNotice,type OwnerTransferMail, normaliseEmail, validLocale, type AccountEmail, type AccountNotification, type EmailChangedNotice, type AccountSignInCheck } from './account-input.ts';
import { EmailDeliveryError, type EmailDeliveryFailure, type EmailDeliveryReceipt, type EmailDeliveryContext } from './email-delivery.ts';
import {transaction,TransactionDrainExpired,type TransactionOptions} from './transaction.ts';
import type {MailWorkerShutdown} from './mail-worker-loop.ts';
import {admitMailAttempt,type SesHandoffConfig,type HandoffAdmission} from './mail-attempts.ts';
import {bindSesProviderReceipt} from './ses-smtp-receipt.ts';
import {lockMailScope} from './recipient-suppression.ts';
import {addDays} from './billing-calendar.ts';
import {billingTrialReminderLive} from './billing-trial-reminders.ts';

export interface OperatorNoticeMailer {sendOperatorNotice?(message:AccountNotification,context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;}
export interface OwnerTransferMailer {sendOwnerTransfer?(message:OwnerTransferMail,context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;}
export interface EmailRecoveryMailer {sendEmailRecovery?(message:AccountEmail,context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;}
export interface PaidMailPauseMailer {
  sendPaidMailPause?(message:AccountNotification,context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;
}
export interface MenuBlockedMailer {
  sendMenuBlocked?(message:AccountNotification,context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;
}
export interface ContactMailer {
  sendContactMessage?(message:AccountNotification,context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;
  sendReportReceipt?(message:AccountNotification,context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;
}
export type EmailKind = 'backups_deleted' | 'backup_downloaded' | 'contact_message' | 'report_receipt' | 'menu_blocked' | 'billing_trial_reminder' | 'paid_mail_pause' | 'email_recovery' | 'venue_signing_lost' | 'owner_transfer' | 'operator_notice' | 'verification' | 'password_reset' | 'password_changed' | 'service_alert' | 'sign_in_check' | 'email_change' | 'email_changed' | 'email_code';
type Status = 'pending' | 'processing' | 'sent' | 'expired' | 'cancelled' | 'failed';
type Failure = EmailDeliveryFailure | 'payload_unavailable' | 'attempts_exhausted';
interface MessageRow {
  id: string; kind: EmailKind; token_hash: string | null; key_id: string; payload: Buffer;
  expires_at: Date; attempts: number; claim_id: string;
}
export interface EmailDeliveryStatus {
  counts: Record<Status, number>;
  attempts: number;
  failures: number;
  oldestPendingAt: string | null;
}
interface RetrySchedule {attempts:number;longestWaitSeconds:number;}
const usualRetries:RetrySchedule={attempts:8,longestWaitSeconds:900};
/** Mail that must not be lost is tried until it expires. The attempt limit, also set in the
 * database, only bounds duplicates if workers keep dying after a send. */
const persistent:RetrySchedule={attempts:100,longestWaitSeconds:4*60*60};
const persistentRetries:Partial<Record<EmailKind,RetrySchedule>>={menu_blocked:persistent,contact_message:persistent,report_receipt:persistent,operator_notice:persistent};
const retriesFor=(kind:EmailKind)=>persistentRetries[kind]??usualRetries;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const aad = (id: string, kind: EmailKind, keyId: string) => Buffer.from(JSON.stringify([id, kind, keyId]));

/** Keys belong in separately managed application secrets, never alongside database backups. */
export class EmailOutbox {
  readonly #active: string;
  readonly #keys = new Map<string, Buffer>();
  constructor(config: {activeKeyId: string; keys: Record<string, string>}) {
    if (!config || !config.keys || typeof config.keys !== 'object') throw new Error('Invalid email key configuration');
    for (const [id, value] of Object.entries(config.keys)) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof value !== 'string' || !/^[a-fA-F0-9]{64}$/.test(value)) throw new Error('Invalid email key configuration');
      this.#keys.set(id, Buffer.from(value, 'hex'));
    }
    if (!this.#keys.has(config.activeKeyId)) throw new Error('Invalid email key configuration');
    this.#active = config.activeKeyId;
  }

  async enqueueServiceAlerts(client:PoolClient,messages:readonly ServiceAlert[]):Promise<string[]>{
    if(!Array.isArray(messages)||messages.length<1||messages.length>100)throw new Error('Invalid queued email');
    const expiresAt:Date=(await client.query("SELECT clock_timestamp()+interval '1 day' AS expiry")).rows[0].expiry;
    const rows=messages.map(message=>{
      if(normaliseEmail(message?.email)!==message?.email||(message.locale!==undefined&&!validLocale(message.locale))||!validServiceAlert(message))throw new Error('Invalid queued email');
      const id=randomUUID(),nonce=randomBytes(12),content:ServiceAlert={email:message.email,locale:message.locale,incidentId:message.incidentId,revision:message.revision,venueId:message.venueId,issue:message.issue,state:message.state,...(message.checkedAt?{checkedAt:message.checkedAt}:{}),
       ...(message.weekly?{weekly:true,venueName:message.venueName}:{}),
       ...(message.lastContactAt?{lastContactAt:message.lastContactAt,venueName:message.venueName}:{}),
       ...(message.hostname?{hostname:message.hostname,target:message.target}:{}),
       ...(message.notification?{notification:message.notification}:{})};
      if(content.locale===undefined)delete content.locale;
      const cipher=createCipheriv('aes-256-gcm',this.#keys.get(this.#active)!,nonce);cipher.setAAD(aad(id,'service_alert',this.#active));
      const encrypted=Buffer.concat([cipher.update(JSON.stringify(content),'utf8'),cipher.final()]);
      return{id,payload:Buffer.concat([nonce,cipher.getAuthTag(),encrypted])};
    });
    const parameters:unknown[]=[];
    const values=rows.map((row,index)=>{
      const offset=index*4;parameters.push(row.id,this.#active,row.payload,expiresAt);
      return`($${offset+1},'service_alert',NULL,$${offset+2},$${offset+3},$${offset+4})`;
    });
    await client.query(`INSERT INTO email_outbox(id,kind,token_hash,key_id,payload,expires_at) VALUES ${values.join(',')}`,parameters);
    return rows.map(row=>row.id);
  }

  async #venueOwners(client:PoolClient,organisationId:string){
    const {rows}=await client.query<{accountId:string;email:string;locale:'en'|'es'}>(`SELECT a.id AS "accountId",c.email,COALESCE(p.locale,'en') AS locale
      FROM organisation_memberships m JOIN cloud_accounts a ON a.id=m.account_id JOIN cloud_credentials c ON c.account_id=a.id
      LEFT JOIN account_alert_preferences p ON p.account_id=a.id
      WHERE m.organisation_id=$1 AND m.is_owner AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL`,[organisationId]);
    return rows;
  }

  async #venueOwner(client:PoolClient,organisationId:string,accountId:string){
    const owner=(await this.#venueOwners(client,organisationId)).find(o=>o.accountId===accountId);
    if(!owner)throw Error('backup.unavailable');
    return {email:owner.email,locale:owner.locale};
  }

  async enqueueBackupDownload(client:PoolClient,organisationId:string,accountId:string,venueId:string,venueName:string|null){
    const owner=await this.#venueOwner(client,organisationId,accountId);
    return this.enqueue(client,'backup_downloaded',{...owner,venueId,venueName,downloadedAt:new Date().toISOString()});
  }

  async enqueueBackupsDeleted(client:PoolClient,organisationId:string,accountId:string,notice:{venueId:string;venueName:string|null;count:number;noneLeft:boolean}){
    const owner=await this.#venueOwner(client,organisationId,accountId);
    return this.enqueue(client,'backups_deleted',{...notice,...owner,deletedAt:new Date().toISOString()});
  }

  async enqueueVenueSigningLoss(client:PoolClient,venueId:string,organisationId:string,domain:string){
    for(const owner of await this.#venueOwners(client,organisationId))
      await this.enqueue(client,'venue_signing_lost',{...owner,venueId,organisationId,domain});
  }

  async enqueuePaidMailPause(client:PoolClient,notice:Omit<PaidMailPauseNotice,'accountId'|'email'|'locale'|'operator'>,operatorAccountId:string){
    for(const owner of await this.#venueOwners(client,notice.organisationId))
      await this.enqueue(client,'paid_mail_pause',{...notice,...owner,operator:false});
    const {rows:[operator]}=await client.query<{email:string;locale:'en'|'es'}>(`SELECT c.email,COALESCE(p.locale,'en') AS locale
      FROM cloud_accounts a JOIN cloud_credentials c ON c.account_id=a.id
      LEFT JOIN account_alert_preferences p ON p.account_id=a.id
      WHERE a.id=$1 AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL`,[operatorAccountId]);
    if(operator)await this.enqueue(client,'paid_mail_pause',{...notice,...operator,accountId:operatorAccountId,operator:true});
  }

  async enqueueMenuBlocked(client:PoolClient,notice:Omit<MenuBlockedNotice,'accountId'|'email'|'locale'>,operatorAccountId?:string){
    for(const owner of await this.#venueOwners(client,notice.organisationId)){
      const id=await this.enqueue(client,'menu_blocked',{...notice,...owner});
      await client.query('INSERT INTO menu_block_emails(outbox_id,block_id,alert_account_id) VALUES($1,$2,(SELECT id FROM cloud_accounts WHERE id=$3))',
        [id,notice.blockId,operatorAccountId??null]);
    }
  }

  async enqueueContactMessage(client:PoolClient,message:ContactMessage,operatorAccountId?:string){
    const id=await this.enqueue(client,'contact_message',message);
    await client.query('INSERT INTO contact_messages(outbox_id,form,alert_account_id) VALUES($1,$2,(SELECT id FROM cloud_accounts WHERE id=$3))',
      [id,message.form,operatorAccountId??null]);
  }

  /** Call in the transaction that gives up on an email. The alert is another kind, so its own failure ends there. */
  async enqueueFailureAlert(client:PoolClient,{id,kind}:Pick<MessageRow,'id'|'kind'>){
    if(kind!=='menu_blocked'&&kind!=='contact_message')return;
    const [details,source]=kind==='menu_blocked'?['b.venue_id AS "venueId"','menu_block_emails m JOIN menu_blocks b ON b.id=m.block_id']
      :['m.form,e.created_at AS "sentAt"','contact_messages m JOIN email_outbox e ON e.id=m.outbox_id'];
    const {rows:[alert]}=await client.query(`SELECT a.id AS "accountId",c.email,COALESCE(p.locale,'en') AS locale,${details}
      FROM ${source} JOIN cloud_accounts a ON a.id=m.alert_account_id JOIN cloud_credentials c ON c.account_id=a.id
      LEFT JOIN account_alert_preferences p ON p.account_id=a.id
      WHERE m.outbox_id=$1 AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL`,[id]);
    if(alert)await this.enqueue(client,'operator_notice',kind==='menu_blocked'?{...alert,event:'menu_block_mail_failed'}
      :{...alert,event:'contact_message_failed',sentAt:alert.sentAt.toISOString()});
  }

  async enqueue(client: PoolClient, kind: Exclude<EmailKind, 'billing_trial_reminder'>, message: OperatorWarning | AccountEmail | AccountNotification | AccountSignInCheck | ServiceAlert | OwnerTransferMail | SignupVolumeNotice | AddressCapNotice | VenueSigningNotice | PaidMailPauseNotice | MenuBlockedNotice | BackupTransferNotice | BackupAlarmNotice | MenuBlockMailFailedNotice | ContactMessage | ContactMessageFailedNotice | BackupDownloadNotice | BackupsDeletedNotice | EmailChangedNotice | ReportReceipt): Promise<string> {
    if (!['backups_deleted', 'backup_downloaded', 'verification', 'password_reset', 'password_changed', 'service_alert', 'sign_in_check', 'email_change', 'email_changed', 'operator_notice','owner_transfer','venue_signing_lost','email_recovery','paid_mail_pause','menu_blocked','contact_message','report_receipt','email_code'].includes(kind) || normaliseEmail(message.email) !== message.email || (message.locale !== undefined && !validLocale(message.locale))) throw new Error('Invalid queued email');
    if(kind==='service_alert')return (await this.enqueueServiceAlerts(client,[message as ServiceAlert]))[0]!;
    let tokenHash: string | null = null;
    let expiresAt: Date;
    let content: OperatorWarning | AccountEmail | AccountNotification | AccountSignInCheck | ServiceAlert | OwnerTransferMail | SignupVolumeNotice | AddressCapNotice | VenueSigningNotice | PaidMailPauseNotice | MenuBlockedNotice | BackupTransferNotice | BackupAlarmNotice | MenuBlockMailFailedNotice | ContactMessage | ContactMessageFailedNotice | BackupDownloadNotice | BackupsDeletedNotice | EmailChangedNotice | ReportReceipt = {email: message.email};
    if(kind==='menu_blocked'){
      if(!validMenuBlockedNotice(message))throw new Error('Invalid queued email');
      const {email,accountId,organisationId,venueId,blockId,venueName,ground,rule,facts,explanation,reportLed,authority,orderReference,orderDate,scope,challenge,blockedAt,contactEmail}=message;
      content={email,accountId,organisationId,venueId,blockId,venueName,ground,rule,facts,explanation,reportLed,authority,orderReference,orderDate,scope,challenge,blockedAt,contactEmail};
      expiresAt=(await client.query("SELECT clock_timestamp()+interval '7 days' AS expiry")).rows[0].expiry;
    } else if(kind==='contact_message'||kind==='report_receipt'){
      if(kind==='contact_message'){
        if(!validContactMessage(message))throw new Error('Invalid queued email');
        const {email,form,text,from,name,address,childAbuse,sentAt}=message;
        content={email,form,text,from,name,address,childAbuse,sentAt};
      }else{
        if(!validReportReceipt(message))throw new Error('Invalid queued email');
        content={email:message.email,sentAt:message.sentAt};
      }
      expiresAt=(await client.query("SELECT clock_timestamp()+interval '7 days' AS expiry")).rows[0].expiry;
    } else if(kind==='paid_mail_pause'){
      if(!validPaidMailPauseNotice(message))throw new Error('Invalid queued email');
      const {email,accountId,organisationId,venueId,pauseId,operator,operatorRequired,venueName}=message;
      content={email,accountId,organisationId,venueId,pauseId,operator,operatorRequired,venueName};
      expiresAt=(await client.query("SELECT clock_timestamp()+interval '24 hours' AS expiry")).rows[0].expiry;
    } else if(kind==='venue_signing_lost'){
      if(!validVenueSigningNotice(message))throw new Error('Invalid queued email');
      const {email,accountId,organisationId,venueId,domain}=message;
      content={email,accountId,organisationId,venueId,domain};
      expiresAt=(await client.query("SELECT clock_timestamp()+interval '24 hours' AS expiry")).rows[0].expiry;
    } else if(kind==='owner_transfer'){
      if(!validOwnerTransferMail(message))throw new Error('Invalid queued email');
      content={email:message.email,offerId:message.offerId,event:message.event,businessNames:message.businessNames};
      expiresAt=(await client.query("SELECT clock_timestamp()+interval '24 hours' AS expiry")).rows[0].expiry;
    } else if (kind === 'backups_deleted' || kind === 'backup_downloaded' || kind === 'password_changed' || kind === 'email_changed' || kind === 'operator_notice') {
      if(kind==='email_changed' && 'contactEmail' in message){
        content={email:message.email,contactEmail:message.contactEmail};
      }
      if (kind === 'backup_downloaded') {
        if (!validBackupDownloadNotice(message)) throw new Error('Invalid queued email');
        content = {email:message.email, venueId:message.venueId, venueName:message.venueName,downloadedAt:message.downloadedAt};
      }
      if (kind === 'backups_deleted') {
        if (!validBackupsDeletedNotice(message)) throw new Error('Invalid queued email');
        const {email,venueId,venueName,deletedAt,count,noneLeft} = message;
        content = {email,venueId,venueName,deletedAt,count,noneLeft};
      }
      if (kind === 'operator_notice' && 'event' in message) {
        if (!validOperatorWarning(message)) throw new Error('Invalid queued email');
        const {email, accountId} = message;
        content = message.event==='gateway_full'&&'cell' in message
          ? {email,accountId,limit:message.limit,event:message.event,cell:message.cell,at:message.at}
          : message.event==='gateway_full'?{email,accountId,limit:message.limit,event:message.event,venueId:message.venueId,venueName:message.venueName,at:message.at}
          : message.event==='automatic_codes'
          ? {email,accountId,event:message.event,codes:message.codes.map(({country,environment,code})=>({country,environment,code}))}
          : message.event==='signup_volume'
          ? {email, accountId, event:message.event, day:message.day, threshold:message.threshold}
          : message.event==='menu_block_mail_failed'||message.event==='backup_transfer_failed' ? {email, accountId, event:message.event, venueId:message.venueId}
          : message.event==='backup_alarm' ? {email, accountId, event:message.event, venues:message.venues}
          : message.event==='contact_message_failed' ? {email, accountId, event:message.event, form:message.form, sentAt:message.sentAt}
          : {email, accountId, event:message.event, bucket:message.bucket, period:message.period,
            ...(message.venueId?{venueId:message.venueId}:{}),...(message.operatorVenueLink?{operatorVenueLink:true}:{})};
      }
      expiresAt = (await client.query("SELECT clock_timestamp() + interval '7 days' AS expiry")).rows[0].expiry;
    } else {
      if (!('token' in message) || !/^[A-Za-z0-9_-]{43}$/.test(message.token) || !Number.isFinite(Date.parse(message.expiresAt))) throw new Error('Invalid queued email');
      expiresAt = new Date(message.expiresAt);
      content = {email: message.email, token: message.token, expiresAt: expiresAt.toISOString()};
      if (kind === 'sign_in_check' || kind === 'email_code') {
        if (!('code' in message) || !/^[0-9]{6}$/.test(message.code)) throw new Error('Invalid queued email');
        content = {...content,code:message.code};
      }
      tokenHash = digest(message.token);
    }
    if (message.locale !== undefined) content.locale = message.locale;
    const id = randomUUID();
    await client.query(`INSERT INTO email_outbox (id, kind, token_hash, key_id, payload, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6)`, [id, kind, tokenHash, this.#active, this.#seal(id,kind,content), expiresAt]);
    return id;
  }

  async enqueueAutomaticCode(client:PoolClient,recipient:AccountNotification & {accountId:string},item:AutomaticCode){
    await client.query("SELECT pg_advisory_xact_lock(hashtext('automatic code email'))");
    const {rows:[last]}=await client.query<MessageRow & {future:boolean}>(`SELECT *,operator_alert_at>clock_timestamp() AS future
      FROM email_outbox WHERE operator_alert_at IS NOT NULL ORDER BY operator_alert_at DESC LIMIT 1 FOR UPDATE`);
    if(last?.future){
      const message=this.open(last);
      if(!validAutomaticNotice(message)||normaliseEmail(recipient.email)!==recipient.email||
        (recipient.locale!==undefined&&!validLocale(recipient.locale)))throw Error('Invalid automatic notice');
      message.email=recipient.email;
      message.accountId=recipient.accountId;
      message.locale=recipient.locale??'en';
      message.codes.push(item);
      if(!validAutomaticNotice(message))throw Error('Invalid automatic code');
      await client.query('UPDATE email_outbox SET key_id=$2,payload=$3 WHERE id=$1',
        [last.id,this.#active,this.#seal(last.id,last.kind,message)]);
      return;
    }
    const id=await this.enqueue(client,'operator_notice',{...recipient,event:'automatic_codes',codes:[item]});
    await client.query(`UPDATE email_outbox SET operator_alert_at=greatest(available_at,previous.due),
      available_at=greatest(available_at,previous.due)
      FROM (SELECT max(operator_alert_at)+interval '1 hour' AS due FROM email_outbox) previous WHERE id=$1`,[id]);
  }

  async enqueueBillingTrialReminder(client: PoolClient, id: string, message: BillingTrialReminder): Promise<boolean> {
    if (!validBillingTrialReminder(message) || normaliseEmail(message.email)!==message.email
      || (message.locale!==undefined && !validLocale(message.locale))) throw new Error('Invalid queued email');
    const expiresAt = new Date(`${addDays(message.dueOn,1)}T00:00:00Z`);
    const result = await client.query(`INSERT INTO email_outbox(id,kind,key_id,payload,expires_at)
      VALUES ($1,'billing_trial_reminder',$2,$3,$4) ON CONFLICT(id) DO NOTHING`,
    [id,this.#active,this.#seal(id,'billing_trial_reminder',message),expiresAt]);
    return result.rowCount === 1;
  }

  #seal(id: string, kind: EmailKind, content: AccountNotification): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#keys.get(this.#active)!, nonce);
    cipher.setAAD(aad(id, kind, this.#active));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(content), 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
  }

  /** Only the delivery worker and the pending alert batch should recover plaintext; it must never log this return value. */
  open(row: MessageRow): AccountEmail | AccountNotification | AccountSignInCheck | ServiceAlert | OwnerTransferMail | SignupVolumeNotice | AddressCapNotice | BillingTrialReminder {
    try {
      const key = this.#keys.get(row.key_id);
      if (!key || row.payload.length < 29) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm', key, row.payload.subarray(0, 12));
      decipher.setAAD(aad(row.id, row.kind, row.key_id));
      decipher.setAuthTag(row.payload.subarray(12, 28));
      const message = JSON.parse(Buffer.concat([decipher.update(row.payload.subarray(28)), decipher.final()]).toString('utf8'));
      if (!message || typeof message.email !== 'string' || normaliseEmail(message.email) !== message.email || (message.locale !== undefined && !validLocale(message.locale))) throw new Error();
      if (row.kind === 'billing_trial_reminder') {
        if (!validBillingTrialReminder(message)) throw new Error();
        return message;
      }
      if (row.kind === 'service_alert' && !validServiceAlert(message))throw new Error();
      if(row.kind==='owner_transfer'&&!validOwnerTransferMail(message))throw new Error();
      if(row.kind==='venue_signing_lost'&&!validVenueSigningNotice(message))throw new Error();
      if(row.kind==='backup_downloaded'&&!validBackupDownloadNotice(message))throw new Error();
      if(row.kind==='backups_deleted'&&!validBackupsDeletedNotice(message))throw new Error();
      if(row.kind==='menu_blocked'&&!validMenuBlockedNotice(message))throw new Error();
      if(row.kind==='contact_message'&&!validContactMessage(message))throw new Error();
      if(row.kind==='report_receipt'&&!validReportReceipt(message))throw new Error();
      if(row.kind==='paid_mail_pause'&&!validPaidMailPauseNotice(message))throw new Error();
      if(row.kind==='operator_notice'&&'event' in message&&!validOperatorWarning(message))throw new Error();
      if (row.kind !== 'backups_deleted' && row.kind !== 'backup_downloaded' && row.kind !== 'contact_message' && row.kind !== 'report_receipt' && row.kind !== 'menu_blocked' && row.kind !== 'paid_mail_pause' && row.kind !== 'venue_signing_lost' && row.kind !== 'owner_transfer' && row.kind !== 'operator_notice' && row.kind !== 'password_changed' && row.kind !== 'email_changed' && row.kind !== 'service_alert' && (typeof message.token !== 'string' || digest(message.token) !== row.token_hash
        || Date.parse(message.expiresAt) !== row.expires_at.getTime())) throw new Error();
      if ((row.kind === 'sign_in_check' || row.kind === 'email_code') && (typeof message.code !== 'string' || !/^[0-9]{6}$/.test(message.code))) throw new Error();
      return message;
    } catch { throw new Error('Queued email payload unavailable'); }
  }
}

type AccountMailer = SignupMailer & PasswordRecoveryMailer & ServiceAlertMailer & Partial<SignInCheckMailer & EmailCodeMailer & EmailChangeMailer & OperatorNoticeMailer & OwnerTransferMailer & EmailRecoveryMailer & PaidMailPauseMailer & MenuBlockedMailer & ContactMailer> & {
  sendBackupsDeleted?(message:AccountNotification, context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;
  sendBackupDownloaded?(message:AccountNotification, context:EmailDeliveryContext):Promise<void|EmailDeliveryReceipt>;
  sendBillingTrialReminder?(message: AccountNotification, context: EmailDeliveryContext): Promise<void>;
  sendVenueSigningLost?(message:AccountNotification,context:EmailDeliveryContext):Promise<void>;
};

export class EmailWorker {
  readonly #silentBoxAlerts:boolean;
  readonly #weeklyBackupAlerts:boolean;
  readonly #skipTestAlerts:boolean;
  readonly #pool: Pool;
  readonly #outbox: EmailOutbox;
  readonly #mailer: AccountMailer;
  readonly #timeout: number;
  readonly #ses:SesHandoffConfig|undefined;
  readonly #sesRecipient: {email:string;captureMailer:AccountMailer}|undefined;
  readonly #paidMailPauseOperatorId:string|undefined;
  readonly #checkClaimConnection: ((client:PoolClient)=>Promise<void>)|undefined;
  readonly #transactionOptions: TransactionOptions;
  constructor(pool: Pool, outbox: EmailOutbox, mailer: AccountMailer, options: {silentBoxAlerts?:boolean;weeklyBackupAlerts?:boolean;skipTestAlerts?:boolean;sendTimeoutMs?: number;paidMailPauseOperatorId?:string;ses?:SesHandoffConfig;sesRecipient?:{email:string;captureMailer:AccountMailer};checkClaimConnection?:(client:PoolClient)=>Promise<void>} & Pick<TransactionOptions,'discardOnReadOnly'> = {}) {
    this.#pool = pool; this.#outbox = outbox; this.#mailer = mailer;
    this.#silentBoxAlerts=options.silentBoxAlerts===true;
    this.#weeklyBackupAlerts=this.#silentBoxAlerts&&options.weeklyBackupAlerts===true;
    this.#skipTestAlerts=options.skipTestAlerts===true;
    this.#timeout = options.sendTimeoutMs ?? 20_000;
    this.#checkClaimConnection = options.checkClaimConnection;
    this.#paidMailPauseOperatorId=options.paidMailPauseOperatorId;
    this.#transactionOptions = {discardOnReadOnly:options.discardOnReadOnly};
    this.#ses=options.ses&&{config:options.ses.config,recipientKeys:{activeKeyId:options.ses.recipientKeys.activeKeyId,keys:{...options.ses.recipientKeys.keys}}};
    if (options.sesRecipient) {
      const email=normaliseEmail(options.sesRecipient.email);
      if(!email||!this.#ses)throw new Error('Invalid SES pilot recipient');
      this.#sesRecipient={email,captureMailer:options.sesRecipient.captureMailer};
    }
    if (!Number.isInteger(this.#timeout) || this.#timeout < 1 || this.#timeout > 30_000) throw new Error('Invalid email worker timeout');
  }

  /** True means one row was handled; false means no claimable work exists right now. */
  async runOnce(shutdown?:MailWorkerShutdown): Promise<boolean> {
    if(shutdown?.stop.aborted)return false;
    const claim = await transaction(this.#pool,async client=>{
      // Finish an existing send even when a new connection cannot take another claim.
      if(this.#checkClaimConnection)await this.#checkClaimConnection(client);
      const row: MessageRow | undefined = (await client.query(`SELECT * FROM email_outbox
        WHERE (status = 'pending' AND (available_at <= clock_timestamp() OR expires_at <= clock_timestamp()))
          OR (status = 'processing' AND lease_until <= clock_timestamp())
        ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
      if (!row) return undefined;
      const now: Date = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
      if(shutdown?.stop.aborted)return undefined;
      if (row.expires_at <= now || row.attempts >= retriesFor(row.kind).attempts) {
        await client.query(`UPDATE email_outbox SET status = $2, payload = NULL, key_id = NULL,
          claim_id = NULL, lease_until = NULL, finished_at = clock_timestamp(), last_error = $3 WHERE id = $1`,
        [row.id, row.expires_at <= now ? 'expired' : 'failed', row.expires_at <= now ? null : 'attempts_exhausted']);
        await this.#outbox.enqueueFailureAlert(client,row);
        return null;
      }
      const claimed = await client.query(`UPDATE email_outbox SET status = 'processing', attempts = attempts + 1,
        claim_id = $2, lease_until = clock_timestamp() + interval '60 seconds' WHERE id = $1 RETURNING *`, [row.id, randomUUID()]);
      return claimed.rows[0] as MessageRow;
    },{...this.#transactionOptions,drain:shutdown?.drain}).catch(error=>{
      if(error instanceof TransactionDrainExpired)return undefined;
      throw error;
    });
    if (claim === undefined) return false;
    if (claim === null || shutdown?.stop.aborted) return true;
    let message: AccountEmail | AccountNotification | AccountSignInCheck | ServiceAlert | OwnerTransferMail;
    try { message = this.#outbox.open(claim); }
    catch { await this.#fail(claim, 'payload_unavailable'); return true; }
    // Captured messages never acquire provider locks or create an SES attempt.
    const pilot=this.#sesRecipient;
    const signingNotice=claim.kind==='venue_signing_lost',pauseNotice=claim.kind==='paid_mail_pause';
    const trialReminder=claim.kind==='billing_trial_reminder';
    // The one-mailbox trial sends no pause notice. The trial reminder never leaves through Amazon.
    if((pauseNotice&&(pilot||!this.#mailer.sendPaidMailPause))
      ||(trialReminder&&(this.#ses||!this.#mailer.sendBillingTrialReminder))){
      await this.#fail(claim,'delivery_configuration',false);
      return true;
    }
    const ses=signingNotice||pilot&&(claim.kind==='operator_notice'||message.email!==pilot.email)?undefined:this.#ses;
    const mailer=pilot&&!ses?pilot.captureMailer:this.#mailer;
    if ((claim.kind==='email_code'&&!mailer.sendEmailCode) || (claim.kind==='backups_deleted'&&!mailer.sendBackupsDeleted) || (claim.kind==='backup_downloaded'&&!mailer.sendBackupDownloaded) || (claim.kind==='menu_blocked'&&!mailer.sendMenuBlocked) || (claim.kind==='contact_message'&&!mailer.sendContactMessage) || (claim.kind==='report_receipt'&&!mailer.sendReportReceipt) || (signingNotice&&!mailer.sendVenueSigningLost) || (claim.kind==='email_recovery'&&!mailer.sendEmailRecovery) || (claim.kind === 'operator_notice' && (!mailer.sendOperatorNotice || (ses && !validOperatorWarning(message))))) {
      await this.#fail(claim, 'delivery_configuration', false);
      return true;
    }
    if(shutdown?.stop.aborted)return true;
    let handoff:boolean|HandoffAdmission;
    try{handoff=await this.#handoff(claim,message,ses,shutdown?.drain);if(!handoff)return true;}
    catch(error){
      if(error instanceof TransactionDrainExpired)return true;
      const reason=error instanceof Error?error.message:'';
      if(reason==='mail_claim_unavailable')return true;
      if(reason==='mail_authority_unavailable'){await this.#finish(claim,'cancelled');return true;}
      if(reason.startsWith('mail_')){await this.#fail(claim,reason==='mail_recipient_suppressed'?'delivery_rejected':'delivery_configuration',reason!=='mail_recipient_suppressed');return true;}
      throw error;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const admission=typeof handoff==='object'?handoff:undefined;
    const signal=shutdown?AbortSignal.any([controller.signal,shutdown.drain]):controller.signal;
    const context = {deliveryId: claim.id, signal,...(admission?{ses:admission}:{})};
    let receipt: void | EmailDeliveryReceipt;
    let onTimeout:(()=>void)|undefined;
    try {
      if(signal.aborted)throw new EmailDeliveryError('delivery_timeout');
      const send = () => claim.kind==='email_code' ? mailer.sendEmailCode!(message as AccountSignInCheck,context) : claim.kind==='backups_deleted' ? mailer.sendBackupsDeleted!(message,context) : claim.kind==='backup_downloaded' ? mailer.sendBackupDownloaded!(message,context)
        : claim.kind==='menu_blocked' ? mailer.sendMenuBlocked!(message,context) : claim.kind==='contact_message' ? mailer.sendContactMessage!(message,context) : claim.kind==='report_receipt' ? mailer.sendReportReceipt!(message,context) : trialReminder ? this.#mailer.sendBillingTrialReminder!(message,context)
        : pauseNotice ? this.#mailer.sendPaidMailPause!(message,context) : signingNotice ? mailer.sendVenueSigningLost!(message,context) : claim.kind === 'owner_transfer' ? this.#sendOwnerTransfer(mailer,message as OwnerTransferMail,context) : claim.kind === 'operator_notice' ? mailer.sendOperatorNotice!(message,context) : claim.kind === 'email_change' || claim.kind === 'email_changed' ? this.#sendEmailChange(mailer,claim.kind,message,context) : claim.kind === 'sign_in_check' ? this.#sendCheck(mailer,message as AccountSignInCheck,context) : claim.kind === 'service_alert' ? this.#sendAlert(mailer,message as ServiceAlert,context) : claim.kind === 'verification' ? mailer.sendVerification(message as AccountEmail, context)
        : claim.kind === 'password_reset' ? mailer.sendPasswordReset(message as AccountEmail, context)
        : claim.kind === 'email_recovery' ? mailer.sendEmailRecovery!(message as AccountEmail, context)
        : mailer.sendPasswordChanged(message, context);
      // A timeout cannot retract a message already accepted by a provider. Retried sends may duplicate it.
      receipt = await Promise.race([Promise.resolve().then(send), new Promise<never>((_, reject) => {
        onTimeout=()=>reject(new EmailDeliveryError('delivery_timeout'));
        signal.addEventListener('abort',onTimeout,{once:true});
        timer=setTimeout(()=>controller.abort(),this.#timeout);
      })]);
      // Delivery succeeded; discard invalid optional metadata without sending the message again.
      if (receipt && (receipt.transport !== 'smtp' || typeof receipt.messageId !== 'string' || !/^<[A-Za-z0-9._-]+@[A-Za-z0-9.-]+>$/.test(receipt.messageId) || receipt.messageId.length > 512)) receipt = undefined;
    } catch (error) {
      await this.#fail(claim, error instanceof EmailDeliveryError ? error.code : 'delivery_failed',
        !(error instanceof EmailDeliveryError) || error.retryable, shutdown?.settlement);
      return true;
    }
    finally {
      clearTimeout(timer);
      if(onTimeout)signal.removeEventListener('abort',onTimeout);
    }
    if(shutdown?.settlement){
      const recordSent=()=>transaction(this.#pool,client=>this.#finish(claim,'sent',receipt,client),
        {...this.#transactionOptions,drain:shutdown.settlement});
      // A lost COMMIT reply can hide success. Repeat only the claim-guarded update.
      const deadline=performance.now()+5000;
      for(let wait=50;;wait*=2){
        try{await recordSent();break;}
        catch(error){
          if(shutdown.stop.aborted||shutdown.settlement.aborted||performance.now()+wait>=deadline)throw error;
          await delay(wait,undefined,{signal:shutdown.stop});
          if(shutdown.stop.aborted||shutdown.settlement.aborted||performance.now()>=deadline)throw error;
        }
      }
    }else await this.#finish(claim,'sent',receipt);
    await bindSesProviderReceipt(this.#pool,admission,receipt?.providerReceipt,this.#transactionOptions);
    return true;
  }

  async #sendOwnerTransfer(mailer:AccountMailer,message:OwnerTransferMail,context:EmailDeliveryContext){
    if(!mailer.sendOwnerTransfer)throw new EmailDeliveryError('delivery_configuration');
    return mailer.sendOwnerTransfer(message,context);
  }
  async #sendCheck(mailer:AccountMailer,message:AccountSignInCheck,context:{deliveryId:string;signal:AbortSignal}) {
    if (!mailer.sendSignInCheck) throw new EmailDeliveryError('delivery_configuration');
    return mailer.sendSignInCheck(message,context);
  }

  async #sendAlert(mailer:AccountMailer,message:ServiceAlert,context:{deliveryId:string;signal:AbortSignal}){
    if(!mailer.sendServiceAlert)throw new EmailDeliveryError('delivery_configuration');
    return mailer.sendServiceAlert(message,context);
  }

  async #handoff(row:MessageRow,message:AccountEmail|AccountNotification|ServiceAlert|OwnerTransferMail,ses:SesHandoffConfig|undefined,drain?:AbortSignal):Promise<boolean|HandoffAdmission>{
    return transaction(this.#pool,async client=>{
      if(!await this.#live(client,row,message)){await this.#finish(row,'cancelled',undefined,client);return false;}
      if(row.kind==='verification')await client.query('SELECT token_hash FROM signup_requests WHERE token_hash=$1 FOR SHARE',[row.token_hash]);
      if(row.kind==='email_code')await client.query('SELECT token_hash FROM cloud_email_codes WHERE token_hash=$1 FOR SHARE',[row.token_hash]);
      if(row.kind==='email_change'){
        const pending=(await client.query('SELECT account_id FROM cloud_email_changes WHERE token_hash=$1',[row.token_hash])).rows[0];
        if(pending)await client.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR SHARE',[pending.account_id]);
      }
      if(row.kind==='sign_in_check') {
        const check=(await client.query('SELECT account_id FROM cloud_sign_in_checks WHERE token_hash=$1',[row.token_hash])).rows[0];
        if (check) {
          await client.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR SHARE',[check.account_id]);
          await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 FOR SHARE',[check.account_id]);
          await client.query('SELECT account_id FROM cloud_authenticator_factors WHERE account_id=$1 FOR SHARE',[check.account_id]);
          await client.query('SELECT token_hash FROM cloud_sign_in_checks WHERE token_hash=$1 FOR SHARE',[row.token_hash]);
        }
      }
      if(row.kind==='password_reset'||row.kind==='email_recovery'){
        const request=(await client.query('SELECT account_id FROM password_reset_requests WHERE token_hash=$1',[row.token_hash])).rows[0];
        if(request?.account_id){
          // Match reset completion: account, credential, request, then suppression and queue.
          await client.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR SHARE',[request.account_id]);
          await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 FOR SHARE',[request.account_id]);
          await client.query('SELECT token_hash FROM password_reset_requests WHERE token_hash=$1 FOR SHARE',[row.token_hash]);
        }
      }
      if(row.kind==='service_alert'){
        const authority=(await client.query(`SELECT d.account_id,d.episode_id,i.id AS incident_id,i.venue_id,v.organisation_id
          FROM service_alert_deliveries d JOIN venue_incidents i ON i.id=d.incident_id JOIN venues v ON v.id=i.venue_id
          WHERE d.outbox_id=$1`,[row.id])).rows[0];
        if(authority){
          await client.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR SHARE',[authority.account_id]);
          await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 FOR SHARE',[authority.account_id]);
          await client.query('SELECT account_id FROM organisation_memberships WHERE account_id=$1 AND organisation_id=$2 FOR SHARE',[authority.account_id,authority.organisation_id]);
          await client.query('SELECT account_id FROM account_alert_preferences WHERE account_id=$1 FOR SHARE',[authority.account_id]);
          await client.query('SELECT id FROM venues WHERE id=$1 FOR SHARE',[authority.venue_id]);
          // Monitoring and service writers take installations before incident and episode rows.
          await client.query('SELECT id FROM installations WHERE venue_id=$1 ORDER BY id FOR SHARE',[authority.venue_id]);
          await client.query(`SELECT s.installation_id FROM installation_services s JOIN installations n ON n.id=s.installation_id
            WHERE n.venue_id=$1 ORDER BY s.installation_id,s.service FOR SHARE OF s`,[authority.venue_id]);
          await client.query('SELECT id FROM venue_incidents WHERE id=$1 FOR SHARE',[authority.incident_id]);
          if(authority.episode_id){
            await client.query('SELECT id FROM venue_alert_episodes WHERE id=$1 FOR SHARE',[authority.episode_id]);
            await client.query('SELECT account_id FROM venue_alert_recipients WHERE episode_id=$1 AND account_id=$2 FOR SHARE',[authority.episode_id,authority.account_id]);
          }
        }
      }
      if(row.kind==='operator_notice'){
        const accountId = validOperatorWarning(message) ? message.accountId
          : (await client.query("SELECT actor_account_id FROM cloud_action_events WHERE notice_id=$1 AND kind='notice'",[row.id])).rows[0]?.actor_account_id;
        if (accountId) {
          await client.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR SHARE',[accountId]);
          await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 FOR SHARE',[accountId]);
        }
      }
      if(row.kind==='owner_transfer'&&!await ownerTransferMailLive(client,message as OwnerTransferMail,true)){await this.#finish(row,'cancelled',undefined,client);return false;}
      if(ses)await lockMailScope(client,ses.config.scope);
      const current=(await client.query(`SELECT * FROM email_outbox WHERE id=$1 AND claim_id=$2 AND status='processing' FOR UPDATE`,[row.id,row.claim_id])).rows[0];
      if(!current)return false;
      if(row.kind==='service_alert'&&!await this.#live(client,row,message)){await this.#finish(row,'cancelled',undefined,client);return false;}
      const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
      if(current.lease_until<=now)return false;
      if(current.expires_at<=now){
        await this.#finish(row,'expired',undefined,client);
        await this.#outbox.enqueueFailureAlert(client,row);
        return false;
      }
      if(row.kind!=='service_alert'&&!await this.#live(client,row,message)){await this.#finish(row,'cancelled',undefined,client);return false;}
      if(ses){
        const admission=await admitMailAttempt(client,{...ses,recipient:message.email,claim:{purpose:'cloud-account-email',outboxId:row.id,claimId:row.claim_id,attempt:row.attempts}});
        // Retained-key locks can wait after the earlier authority check. Roll admission back if time ran out.
        if(!await this.#live(client,row,message))throw Error('mail_authority_unavailable');
        return admission;
      }
      return true;
    },{...this.#transactionOptions,drain});
  }

  async #live(client:PoolClient,row: MessageRow, message: AccountEmail | AccountNotification | AccountSignInCheck | ServiceAlert | OwnerTransferMail): Promise<boolean> {
    if (row.kind === 'billing_trial_reminder') return validBillingTrialReminder(message) && billingTrialReminderLive(client,message);
    if(row.kind==='paid_mail_pause'){
      if(!validPaidMailPauseNotice(message)||message.operator&&message.accountId!==this.#paidMailPauseOperatorId)return false;
      return !!(await client.query(`SELECT 1 FROM cloud_accounts a JOIN cloud_credentials c ON c.account_id=a.id
        JOIN venues v ON v.id=$4 JOIN paid_mail_pauses p ON p.venue_id=v.id AND p.pause_id=$5
        WHERE a.id=$1 AND c.email=$2 AND v.organisation_id=$3
          AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL
          AND ($6 OR EXISTS(SELECT 1 FROM organisation_memberships m WHERE m.account_id=a.id AND m.organisation_id=$3 AND m.is_owner))`,
      [message.accountId,message.email,message.organisationId,message.venueId,message.pauseId,message.operator])).rowCount;
    }
    // No account stands behind these two: whatever was sent is owed to us, and its receipt to the sender.
    if(row.kind==='contact_message'||row.kind==='report_receipt')return true;
    if(row.kind==='menu_blocked'){
      if(!validMenuBlockedNotice(message))return false;
      // A lifted block still counts: the owner is owed the reasons.
      return !!(await client.query(`SELECT 1 FROM cloud_accounts a JOIN cloud_credentials c ON c.account_id=a.id
        JOIN organisation_memberships m ON m.account_id=a.id JOIN venues v ON v.organisation_id=m.organisation_id
        JOIN menu_blocks b ON b.venue_id=v.id
        WHERE a.id=$1 AND c.email=$2 AND m.organisation_id=$3 AND v.id=$4 AND b.id=$5
          AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL AND m.is_owner`,
      [message.accountId,message.email,message.organisationId,message.venueId,message.blockId])).rowCount;
    }
    if(row.kind==='venue_signing_lost'){
      if(!validVenueSigningNotice(message))return false;
      return !!(await client.query(`SELECT 1 FROM cloud_accounts a JOIN cloud_credentials c ON c.account_id=a.id
        JOIN organisation_memberships m ON m.account_id=a.id JOIN venues v ON v.organisation_id=m.organisation_id
        WHERE a.id=$1 AND c.email=$2 AND m.organisation_id=$3 AND v.id=$4 AND v.environment='test'
          AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL AND m.is_owner`,[message.accountId,message.email,message.organisationId,message.venueId])).rowCount;
    }
    if(row.kind==='owner_transfer')return ownerTransferMailLive(client,message as OwnerTransferMail);
    if(row.kind==='operator_notice'&&validOperatorWarning(message))return !!(await client.query(`SELECT 1 FROM cloud_accounts account
      JOIN cloud_credentials credential ON credential.account_id=account.id
      WHERE account.id=$1 AND account.disabled_at IS NULL AND credential.email_verified_at IS NOT NULL
        AND credential.email=$2`,[message.accountId,message.email])).rowCount;
    if(row.kind==='operator_notice')return !!(await client.query(`SELECT 1 FROM cloud_action_events event
      JOIN cloud_action_requests request ON request.id=event.request_id JOIN cloud_accounts account ON account.id=event.actor_account_id
      JOIN cloud_credentials credential ON credential.account_id=account.id
      WHERE event.notice_id=$1 AND event.kind='notice' AND request.state='pending' AND account.disabled_at IS NULL
        AND credential.email_verified_at IS NOT NULL AND credential.email=$2`,[row.id,message.email])).rowCount;
    if(row.kind==='service_alert'){
      if(!validServiceAlert(message))return false;
      const live=(await client.query(`SELECT p.locale FROM service_alert_deliveries d JOIN email_outbox e ON e.id=d.outbox_id JOIN venue_incidents i ON i.id=d.incident_id
        LEFT JOIN venue_alert_episodes episode ON episode.id=d.episode_id
        JOIN venues v ON v.id=i.venue_id JOIN installations n ON n.venue_id=v.id
        LEFT JOIN installation_services snap ON snap.installation_id=n.id AND snap.service='retained_snapshots'
        JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.account_id=d.account_id
        JOIN cloud_accounts a ON a.id=d.account_id JOIN cloud_credentials c ON c.account_id=a.id
        LEFT JOIN account_alert_preferences p ON p.account_id=a.id
        WHERE d.outbox_id=$1 AND e.claim_id=$8 AND e.status='processing' AND e.lease_until>clock_timestamp() AND e.expires_at>clock_timestamp() AND i.id=$2 AND i.revision=$3 AND d.revision=i.revision AND i.venue_id=$4 AND i.kind=$5 AND i.status=$6 AND d.state=i.status
          AND d.notification=$9
          AND (d.episode_id IS NULL OR (episode.incident_id=i.id AND episode.installation_id=n.id AND episode.status=i.status
           AND CASE WHEN i.status='open' THEN episode.opening_revision=i.revision ELSE episode.recovery_revision=i.revision END
           AND EXISTS(SELECT 1 FROM venue_alert_recipients r WHERE r.episode_id=episode.id AND r.account_id=d.account_id)))
          AND (($9<>'reminder' AND i.status<>'recovered') OR EXISTS(SELECT 1 FROM service_alert_deliveries opening JOIN email_outbox sent ON sent.id=opening.outbox_id
           WHERE ((d.episode_id IS NOT NULL AND opening.episode_id=d.episode_id) OR (d.episode_id IS NULL AND opening.incident_id=d.incident_id AND opening.revision=d.revision-1)) AND opening.account_id=d.account_id AND opening.state='open' AND opening.notification='transition' AND sent.status='sent'))
          AND m.is_owner AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL AND c.email=$7 AND p.enabled IS NOT FALSE
          AND n.revoked_at IS NULL AND n.superseded_by IS NULL
          AND ((v.environment='production' AND $11 AND i.kind='disconnected' AND d.episode_id IS NOT NULL
            AND date_trunc('milliseconds',n.last_contact_at)=$12::timestamptz)
           OR (v.environment='production' AND $13 AND i.kind='snapshot_stale' AND d.episode_id IS NOT NULL
            AND snap.state<>'unconfigured' AND snap.configuration->>'schedule'='weekly'
            AND COALESCE(${lastWeeklyPassSql('v.id')}>clock_timestamp()-interval '8 days',false)=(i.status='recovered'))
           OR (NOT $14 AND v.environment='test' AND $12::timestamptz IS NULL
          AND (i.kind<>'verification_failed' OR COALESCE((
            SELECT ${monitoredResultSql('point')}=CASE WHEN i.status='open' THEN 'failed' ELSE 'verified' END
              AND (i.status<>'open' OR EXISTS(SELECT 1 FROM venue_monitors monitor WHERE monitor.venue_id=v.id
                AND (monitor.failure_point_id=point.id OR EXISTS(SELECT 1 FROM backup_points f WHERE f.id=monitor.failure_point_id AND f.ordered_at IS NOT NULL)) AND monitor.failure_since<=clock_timestamp()-interval '300 seconds'))
            FROM backup_points point LEFT JOIN backup_point_qualification q ON q.point_id=point.id
            WHERE point.venue_id=v.id AND point.kind='snapshot' AND ${monitoredCopySql('point')}
            ORDER BY point.captured_at DESC,point.id DESC LIMIT 1),false))
          AND (i.kind<>'snapshot_stale' OR (EXISTS(SELECT 1 FROM backup_points point
            JOIN backup_point_qualification q ON q.point_id=point.id WHERE point.venue_id=v.id
            AND ${monitoredResultSql('point')}='verified' AND point.captured_at>clock_timestamp()-CASE WHEN snap.configuration->>'schedule'='weekly' THEN interval '192 hours' ELSE interval '48 hours' END))=(i.status='recovered'))
          AND EXISTS(SELECT 1 FROM installation_services s WHERE s.installation_id=n.id AND s.state<>'unconfigured' AND s.service<>'content_translation'
            AND (i.kind='disconnected' OR (i.kind IN ('snapshot_stale','verification_failed') AND s.service='retained_snapshots')
             OR (i.kind IN ('public_route_failed','staff_route_failed','public_probe_stale','staff_probe_stale','public_record_moved','staff_record_moved') AND s.service='remote_access'
              AND EXISTS(SELECT 1 FROM remote_placements rp JOIN remote_hostnames h ON h.venue_id=rp.venue_id WHERE rp.installation_id=n.id AND rp.venue_id=v.id
               AND h.kind=CASE WHEN i.kind LIKE 'public_%' THEN 'public' ELSE 'staff' END
               AND (i.kind NOT IN ('public_record_moved','staff_record_moved') OR i.status<>'open'
                OR (h.hostname=$10 AND h.record_moved_at IS NOT NULL))))))))`,
        [row.id,message.incidentId,message.revision,message.venueId,message.issue,message.state,message.email,row.claim_id,message.notification??'transition',message.hostname??null,this.#silentBoxAlerts,message.lastContactAt??null,this.#weeklyBackupAlerts,this.#skipTestAlerts])).rows[0];
      if(!live)return false;
      message.locale=live.locale??'es';return true;
    }
    if(row.kind==='email_change'){
      const pending=(await client.query(`SELECT p.*,c.password_hash,c.email AS current_email,s.ended_at,s.absolute_expires_at AS session_expires,
        s.last_seen_at,s.action_security_revision,s.action_credential_fingerprint,a.disabled_at
        FROM cloud_email_changes p JOIN cloud_accounts a ON a.id=p.account_id JOIN cloud_credentials c ON c.account_id=p.account_id
        JOIN cloud_sessions s ON s.token_hash=p.session_token_hash
        WHERE p.token_hash=$1 AND p.email=$2 AND p.consumed_at IS NULL AND p.expires_at>clock_timestamp()
        AND s.ended_at IS NULL AND s.absolute_expires_at>clock_timestamp() AND s.last_seen_at>clock_timestamp()-($3::double precision*interval '1 millisecond')
        AND a.disabled_at IS NULL`,[row.token_hash,message.email,IDLE_TIMEOUT_MS])).rows[0];
      return !!pending&&pending.security_revision===pending.action_security_revision&&pending.previous_email===pending.current_email
        &&digest(pending.password_hash)===pending.password_fingerprint&&pending.action_credential_fingerprint===pending.password_fingerprint;
    }
    if (row.kind === 'sign_in_check') {
      const live=(await client.query(`SELECT c.password_hash,s.password_fingerprint FROM cloud_sign_in_checks s
        JOIN cloud_accounts a ON a.id=s.account_id JOIN cloud_credentials c ON c.account_id=a.id
        WHERE s.token_hash=$1 AND c.email=$2 AND a.disabled_at IS NULL
          AND c.password_hash IS NOT NULL AND s.consumed_at IS NULL AND s.attempts<s.attempt_limit
          AND s.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM cloud_authenticator_factors f WHERE f.account_id=a.id AND f.secret_envelope IS NOT NULL)`,[row.token_hash,message.email])).rows[0];
      return !!live && digest(live.password_hash)===live.password_fingerprint;
    }
    if (row.kind === 'backups_deleted' || row.kind === 'backup_downloaded' || row.kind === 'password_changed' || row.kind === 'email_changed') return true;
    if (row.kind === 'email_code') return !!(await client.query(`SELECT 1 FROM cloud_email_codes WHERE token_hash=$1 AND email=$2 AND ${emailCodeLive}`,
      [row.token_hash, message.email])).rowCount;
    if (row.kind === 'verification') {
      return !!(await client.query(`SELECT 1 FROM signup_requests WHERE token_hash = $1 AND email = $2
        AND consumed_at IS NULL AND expires_at > clock_timestamp()`, [row.token_hash, message.email])).rowCount;
    }
    const credential = (await client.query(`SELECT c.password_hash, r.password_fingerprint FROM password_reset_requests r
      JOIN cloud_accounts a ON a.id = r.account_id JOIN cloud_credentials c ON c.account_id = a.id
      WHERE r.token_hash = $1 AND r.email = $2 AND c.email = r.email AND a.disabled_at IS NULL
        AND c.email_verified_at IS NOT NULL AND c.password_hash IS NOT NULL
        AND r.consumed_at IS NULL AND r.expires_at > clock_timestamp()`, [row.token_hash, message.email])).rows[0];
    return !!credential && digest(credential.password_hash) === credential.password_fingerprint;
  }

  async #sendEmailChange(mailer:AccountMailer,kind:'email_change'|'email_changed',message:AccountEmail|AccountNotification,context:Parameters<EmailChangeMailer['sendEmailChange']>[1]){
    const send=kind==='email_change'?mailer.sendEmailChange:mailer.sendEmailChanged;
    if(!send)throw new EmailDeliveryError('delivery_configuration');
    return send.call(mailer,message as AccountEmail,context);
  }

  async #finish(row: MessageRow, status: 'sent' | 'expired' | 'cancelled', receipt?: void | EmailDeliveryReceipt,client:Pool|PoolClient=this.#pool) {
    await client.query(`UPDATE email_outbox SET status = $3, payload = NULL, key_id = NULL,
      claim_id = NULL, lease_until = NULL, finished_at = clock_timestamp(), transport = $4, message_id = $5
      WHERE id = $1 AND claim_id = $2 AND status = 'processing'`, [row.id, row.claim_id, status, receipt?.transport ?? null, receipt?.messageId ?? null]);
  }

  async #fail(row: MessageRow, failure: Failure, retryable = true, settlement?:AbortSignal) {
    await transaction(this.#pool, async client => {
      const current = (await client.query(`SELECT attempts, expires_at FROM email_outbox
        WHERE id = $1 AND claim_id = $2 AND status = 'processing' FOR UPDATE`, [row.id, row.claim_id])).rows[0];
      if (!current) return;
      const now: Date = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
      // Choose one outcome under the claim lock so state and payload removal agree at expiry.
      const {attempts,longestWaitSeconds}=retriesFor(row.kind);
      // Wrong settings, or a refusal by our own contact mailbox, can be corrected within the days a persistent email has.
      // Some workers refuse operator emails on purpose, so those fail at once.
      const again=retryable||failure==='delivery_configuration'&&row.kind in persistentRetries&&row.kind!=='operator_notice'||failure==='delivery_rejected'&&row.kind==='contact_message';
      const status = current.expires_at <= now ? 'expired' : !again || current.attempts >= attempts ? 'failed' : 'pending';
      const seconds = Math.min(longestWaitSeconds, 30 * 2 ** (current.attempts - 1));
      await client.query(`UPDATE email_outbox SET failures = failures + 1, last_error = $4, status = $3,
        payload = CASE WHEN $3 = 'pending' THEN payload ELSE NULL END,
        key_id = CASE WHEN $3 = 'pending' THEN key_id ELSE NULL END,
        finished_at = CASE WHEN $3 = 'pending' THEN NULL ELSE $6::timestamptz END,
        claim_id = NULL, lease_until = NULL, available_at = $6::timestamptz + $5 * interval '1 second'
        WHERE id = $1 AND claim_id = $2 AND status = 'processing'`, [row.id, row.claim_id, status, failure, seconds, now]);
      if(status!=='pending')await this.#outbox.enqueueFailureAlert(client,row);
    },{...this.#transactionOptions,drain:settlement});
  }

  async status(): Promise<EmailDeliveryStatus> { return emailDeliveryStatus(this.#pool); }
}

export async function emailDeliveryStatus(pool: Pool): Promise<EmailDeliveryStatus> {
  const rows = (await pool.query(`SELECT status, count(*)::integer AS count, sum(attempts)::integer AS attempts,
    sum(failures)::integer AS failures, min(created_at) AS oldest FROM email_outbox GROUP BY status`)).rows;
  const result: EmailDeliveryStatus = { counts: {pending: 0, processing: 0, sent: 0, expired: 0, cancelled: 0, failed: 0}, attempts: 0, failures: 0, oldestPendingAt: null };
  for (const row of rows) {
    result.counts[row.status as Status] = row.count;
    result.attempts += row.attempts; result.failures += row.failures;
    if (['pending', 'processing'].includes(row.status) && (!result.oldestPendingAt || row.oldest.toISOString() < result.oldestPendingAt)) result.oldestPendingAt = row.oldest.toISOString();
  }
  return result;
}
