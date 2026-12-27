import type {ServiceAlert} from './service-alert.ts';
import type {RelaySender,RelayTemplate} from './relay-smtp.ts';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { connect, type TLSSocket } from 'node:tls';
import nodemailer from 'nodemailer';
import { EmailDeliveryError, type EmailDeliveryContext, type EmailDeliveryReceipt } from './email-delivery.ts';
import { normaliseEmail, validBackupDownloadNotice, validBackupsDeletedNotice, validContactMessage, validMenuBlockedNotice, validOperatorWarning, validPaidMailPauseNotice, validReportReceipt, type AccountEmail, type AccountNotification, type AccountSignInCheck, type OwnerTransferMail } from './account-input.ts';
import { accountMail, type AccountMailKind } from './account-mail.ts';
import {sesSmtpHeaders,sesProviderReceipt} from './ses-smtp-metadata.ts';
import {isValidatedSesFeedbackConfig,matchesVenueSesIdentity,type SesFeedbackConfig,type MailPurpose} from './ses-feedback-config.ts';

export interface SmtpAccountMailConfig {
  host: string; port?: number; user: string; password: string; from: string;
  portalOrigin: string; timeoutMs?: number;
}
const hostname = (value: string) => typeof value === 'string' && value.length <= 253
  && value.split('.').every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));

/** Explicit TLS relay configuration. A custom CA never disables certificate validation. */
export function createSmtpDelivery(config:SmtpAccountMailConfig,trust:{ca?:string|Buffer}={},ses?:SesFeedbackConfig,
 purpose:MailPurpose='cloud-account-email',failure:(error:unknown)=>Error=classify){
  let origin: URL;
  const port = config.port ?? 465;
  const timeout = config.timeoutMs ?? 15000;
  try {
    origin = new URL(config.portalOrigin);
    if (!(hostname(config.host) || isIP(config.host)) || !Number.isInteger(port) || port < 1 || port > 65535
      || !Number.isInteger(timeout) || timeout < 1 || timeout > 15000
      || typeof config.user !== 'string' || !config.user || typeof config.password !== 'string' || !config.password
      || typeof config.from !== 'string' || normaliseEmail(config.from) !== config.from
      || origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
      || !hostname(origin.hostname) || !origin.hostname.includes('.') || isIP(origin.hostname)
      || origin.hostname.endsWith('.localhost') || origin.hostname.endsWith('.local')) throw new Error();
    if(ses){
      const identity=ses.identityArn.split('identity/')[1];
      const loopback=trust.ca&&(config.host==='127.0.0.1'||config.host==='::1');
      if(!isValidatedSesFeedbackConfig(ses)||!ses.purposes.includes(purpose)
        ||(!loopback&&(config.host!==ses.smtpHost||port!==465))
        ||(identity!==config.from&&identity!==config.from.split('@')[1]))throw new Error();
    }else if(/(?:^|\.)email-smtp(?:-fips)?\.[a-z0-9-]+\.(?:vpce\.)?(?:amazonaws\.com(?:\.cn)?|api\.aws)$/i.test(config.host))throw new Error();
  } catch { throw new Error('Invalid production mail configuration'); }
  // Capture configuration so a caller cannot change the destination or credential during a send.
  const {host, user, password, from} = config;
  const ca = Buffer.isBuffer(trust.ca) ? Buffer.from(trust.ca) : trust.ca;
  return async (recipient:string,render:()=>RelayTemplate & {replyTo?:string},messageId:string,context?:EmailDeliveryContext,sender?:RelaySender):Promise<EmailDeliveryReceipt>=>{
    if(normaliseEmail(recipient)!==recipient)throw new EmailDeliveryError('delivery_rejected');
    const headers=ses?sesSmtpHeaders(ses,context?.ses):undefined;
    if(!ses&&context?.ses)throw new EmailDeliveryError('delivery_configuration');
    const admittedIdentity=context?.ses?.senderIdentityArn;
    const venueFrom=admittedIdentity?sender?.from:undefined;
    if(admittedIdentity!==undefined&&(purpose!=='venue-email'||!ses||!matchesVenueSesIdentity(ses,admittedIdentity,venueFrom)))
      throw new EmailDeliveryError('delivery_configuration');
    const signal=context?.signal;
    if(signal?.aborted)throw failure(new EmailDeliveryError('delivery_timeout'));
    let socket: TLSSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    let rejectAbort!: (error: EmailDeliveryError) => void;
    const abortPromise = new Promise<never>((_, reject) => {rejectAbort = reject;});
    const abort = () => {cancelled = true; socket?.destroy(); rejectAbort(new EmailDeliveryError('delivery_timeout'));};
    const transport = nodemailer.createTransport({host, port, secure: true, forceAuth:true, auth: {user, pass: password},
      logger: false, debug: false, transactionLog: false, disableFileAccess: true, disableUrlAccess: true,
      connectionTimeout: timeout, greetingTimeout: timeout, socketTimeout: timeout,
      getSocket(_options, callback) {
        if (cancelled) {callback(new EmailDeliveryError('delivery_timeout')); return;}
        let returned = false;
        const done = (error: Error | null) => {
          if (returned) return; returned = true;
          callback(error, error ? undefined : {connection: socket, secured: true});
        };
        socket = connect({host, port, servername: isIP(host) ? undefined : host, ca,
          rejectUnauthorized: true, minVersion: 'TLSv1.2'}, () => done(null));
        socket.on('error', error => done(error));
      },
    });
    try {
      signal?.addEventListener('abort', abort, {once: true});
      timer = setTimeout(abort, timeout);
      const rendered=render();
      const result = await Promise.race([abortPromise, transport.sendMail({from: {name: sender?.name ?? 'Waitron Cloud', address: venueFrom??from},
        replyTo: sender ? {name: '', address: sender.replyTo} : rendered.replyTo,
        attachments: rendered.attachments,
        to: {address: recipient, name: ''}, subject: rendered.subject, text: rendered.text, html: rendered.html, messageId,headers})]);
      if (result.rejected.length || result.accepted.length !== 1) throw new EmailDeliveryError('delivery_rejected');
      const providerReceipt=ses?sesProviderReceipt(result.response):undefined;
      return {transport: 'smtp', messageId,...(providerReceipt?{providerReceipt}:{})};
    } catch (error) {
      throw failure(cancelled?new EmailDeliveryError('delivery_timeout'):error);
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      socket?.destroy(); transport.close();
    }
  };
}

/** Fixed account templates and stable original IDs share the bounded TLS transport. */
export function createSmtpAccountMailer(config:SmtpAccountMailConfig,trust:{ca?:string|Buffer}={},ses?:SesFeedbackConfig){
 const deliver=createSmtpDelivery(config,trust,ses);
 const origin=new URL(config.portalOrigin),domain=config.from.split('@')[1]!;
 const send=async(kind:AccountMailKind,message:AccountEmail|AccountNotification|AccountSignInCheck|ServiceAlert|OwnerTransferMail,context?:EmailDeliveryContext)=>{
  if(!message||typeof message.email!=='string'||normaliseEmail(message.email)!==message.email
   ||(kind==='operator_notice'&&!validOperatorWarning(message))
   ||(kind==='menu_blocked'&&!validMenuBlockedNotice(message))
   ||(kind==='contact_message'&&!validContactMessage(message))||(kind==='report_receipt'&&!validReportReceipt(message))
   ||(kind==='backup_downloaded'&&!validBackupDownloadNotice(message))
   ||(kind==='paid_mail_pause'&&!validPaidMailPauseNotice(message))
   ||(kind==='backups_deleted'&&!validBackupsDeletedNotice(message))
   ||(kind!=='paid_mail_pause'&&kind!=='backups_deleted'&&kind!=='backup_downloaded'&&kind!=='contact_message'&&kind!=='report_receipt'&&kind!=='menu_blocked'&&kind!=='operator_notice'&&kind!=='owner_transfer'&&kind!=='password_changed'&&kind!=='email_changed'&&kind!=='service_alert'&&(!('token' in message)||!/^[A-Za-z0-9_-]{43}$/.test(message.token)||!Number.isFinite(Date.parse(message.expiresAt)))))throw new EmailDeliveryError('delivery_rejected');
  const deliveryId=context?.deliveryId??randomUUID();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(deliveryId))throw new EmailDeliveryError('delivery_rejected');
  return deliver(message.email,()=>accountMail(origin,kind,message),`<${deliveryId}@${domain}>`,context);
 };
  return {
    sendBackupsDeleted: (message: AccountNotification, context?: EmailDeliveryContext) => send('backups_deleted', message, context),
    sendBackupDownloaded: (message: AccountNotification, context?: EmailDeliveryContext) => send('backup_downloaded', message, context),
    sendContactMessage: (message: AccountNotification, context?: EmailDeliveryContext) => send('contact_message', message, context),
    sendReportReceipt: (message: AccountNotification, context?: EmailDeliveryContext) => send('report_receipt', message, context),
    sendMenuBlocked: (message: AccountNotification, context?: EmailDeliveryContext) => send('menu_blocked', message, context),
    sendPaidMailPause: (message: AccountNotification, context?: EmailDeliveryContext) => send('paid_mail_pause', message, context),
    sendOperatorNotice: (message: AccountNotification, context?: EmailDeliveryContext) => send('operator_notice', message, context),
    sendOwnerTransfer: (message:OwnerTransferMail,context?:import('./email-delivery.ts').EmailDeliveryContext) => send('owner_transfer',message,context),
    sendEmailChange: (message: AccountEmail, context?: EmailDeliveryContext) => send('email_change', message, context),
    sendEmailChanged: (message: AccountNotification, context?: EmailDeliveryContext) => send('email_changed', message, context),
    sendSignInCheck: (message: AccountSignInCheck, context?: EmailDeliveryContext) => send('sign_in_check', message, context),
    sendEmailCode: (message: AccountSignInCheck, context?: EmailDeliveryContext) => send('email_code', message, context),
    sendVerification: (message: AccountEmail, context?: EmailDeliveryContext) => send('verification', message, context),
    sendPasswordReset: (message: AccountEmail, context?: EmailDeliveryContext) => send('password_reset', message, context),
    sendEmailRecovery: (message: AccountEmail, context?: EmailDeliveryContext) => send('email_recovery', message, context),
    sendPasswordChanged: (message: AccountNotification, context?: EmailDeliveryContext) => send('password_changed', message, context),
    sendServiceAlert: (message: ServiceAlert, context?: EmailDeliveryContext) => send('service_alert', message, context),
  };
}

function classify(error: unknown): EmailDeliveryError {
  if (error instanceof EmailDeliveryError) return error;
  const info = error && typeof error === 'object' ? error as {code?: string; responseCode?: number} : {};
  if (info.code === 'EAUTH' || (info.code && /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE/.test(info.code))
    || [530, 534, 535].includes(info.responseCode ?? 0)) return new EmailDeliveryError('delivery_configuration');
  if (info.code === 'ETIMEDOUT') return new EmailDeliveryError('delivery_timeout');
  if (info.responseCode && info.responseCode >= 500 && info.responseCode < 600) return new EmailDeliveryError('delivery_rejected');
  if (info.responseCode && info.responseCode >= 400 && info.responseCode < 500) return new EmailDeliveryError('delivery_deferred');
  return new EmailDeliveryError('delivery_failed');
}
