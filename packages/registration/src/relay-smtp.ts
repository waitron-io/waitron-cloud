import type {RelayFailedReason} from '@waitron-io/contract';
import {connect,type Socket} from 'node:net';
import nodemailer from 'nodemailer';
import {ACCOUNT_EMAIL_WORDS,accountEmail,certificateReminderEmail,mailLanguage,mailWords,renderEmail,renderNotice} from '@waitron-io/ui-core/email';
import {WAITRON_DEFAULTS} from '@waitron-io/ui-core/theme/waitron';
import {mailDayTime} from './mail-dates.ts';
import {relayBody,relayDailyReportLink,relayDetachedContent,relayNoticeLink,relayOrderHost,type RelayContent} from './relay-payload.ts';
import {relayCollectionReady,relayDailyReport,relayHours,relayInvoice} from './relay-paid-templates.ts';
import {relayStaffNotice} from './relay-staff-notices.ts';
import {localRelaySender} from './venue-mail-sender.ts';
export const recipientRefused='recipient_refused' satisfies RelayFailedReason;
export type RelayDelivery='accepted'|'temporary'|'refused'|typeof recipientRefused|'uncertain';
export type {RelayContent} from './relay-payload.ts';
export type RelaySender={name?:string;replyTo:string;from?:string};
export interface RelayTemplate {
 subject:string;
 text:string;
 html?:string;
 attachments?:{filename:string;contentType:string;content:Buffer;cid?:string}[];
}

/** Revalidate decrypted content before it can reach any SMTP field. */
export function relayTemplate(content:RelayContent):RelayTemplate{
 const {managementOrigin,linkOrigin=managementOrigin,detached,...stored}=content;
 const body=relayBody(JSON.stringify(stored),true);
 const parts=relayDetachedContent(body,detached);
 const origin=new URL(linkOrigin);
 if(origin.protocol!=='https:'||origin.origin!==linkOrigin)throw new Error('relay_unavailable');
 if(body.class==='invoice'&&parts?.attachment){
  const link=body.facts.orderUrl;
  const orderUrl=typeof link==='string'&&relayOrderHost(link)?link:undefined;
  const attachments=parts.logo?[parts.attachment,parts.logo.inline]:[parts.attachment];
  return {...relayInvoice(body,orderUrl,parts.logo?.size),attachments};
 }
 if(body.class==='collection_ready')return relayCollectionReady(body);
 if(body.class==='daily_report'){
  const link=relayDailyReportLink(body,origin);
  if(!link)throw new Error('relay_unavailable');
  return relayDailyReport(body,link);
 }
 if(body.version===2&&body.class!=='invoice'){
  relayNoticeLink(body,linkOrigin);
  if(body.class==='attendance_question'||body.class==='monthly_hours_reminder')return relayHours(body);
  if(body.class==='certificate_reminder'){
   const language=body.locale;
   const reminder=certificateReminderEmail(mailLanguage(language==='es'?'es-ES':language),body.facts);
   const sender=body.displayName;
   const {html}=renderNotice(WAITRON_DEFAULTS,{sender,language,...reminder});
   return {subject:reminder.subject,html,text:sender+'\n\n'+reminder.text};
  }
  return relayStaffNotice(body);
 }
 if(body.version!==1)throw new Error('relay_unavailable');
 if('token' in body){
  const {locale:language,timeZone,displayName:sender}=body;
  const copy=mailWords(ACCOUNT_EMAIL_WORDS,mailLanguage(language==='es'?'es-ES':language));
  const invitation=body.class==='invitation';
  const subject=invitation?copy.invitationSubject:copy.resetSubject;
  const link=new URL('/manage/account',origin);
  link.search=new URLSearchParams({token:body.token,purpose:body.class}).toString();
  link.hash=new URLSearchParams({email:body.recipient}).toString();
  const date=new Intl.DateTimeFormat(language,{
   timeZone,day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short',
  }).formatToParts(new Date(body.expiresAt)).map(part=>part.type==='timeZoneName'?'('+part.value+')':part.value).join('').replaceAll(',', '');
  return {subject,...renderEmail(WAITRON_DEFAULTS,{sender,language,title:subject,body:copy.codeExpiry(date),
   action:{label:subject,url:link.href},...(invitation?{notice:[copy.ignore]}:{})})};
 }
 if(body.class==='password_reset'&&'dashboardOrigin' in body){
  if(body.dashboardOrigin!==managementOrigin)throw new Error('relay_unavailable');
  return accountEmail(WAITRON_DEFAULTS,{purpose:body.class,locale:body.locale,displayName:body.displayName,
   code:body.code,codeExpiresAt:body.expiresAt,actionUrl:managementOrigin},{timeZone:body.timeZone});
 }
 const spanish=body.locale.startsWith('es');
 const pinRecovery='purpose' in body && body.purpose==='pin_recovery';
 const subject=pinRecovery?(spanish?'Restablece tu PIN de Waitron':'Reset your Waitron PIN')
  :body.class==='invitation'?(spanish?'Invitación a Waitron':'Your Waitron invitation')
  :body.class==='password_reset'?(spanish?'Restablece tu contraseña de Waitron':'Reset your Waitron password')
  :(spanish?'Confirma tu correo en Waitron':'Confirm your Waitron email');
 const expiryDate=body.class==='email_change'?body.codeExpiresAt:body.expiresAt;
 const expiry=mailDayTime(expiryDate,body.locale,body.timeZone);
 const zone=new Intl.DateTimeFormat(spanish?'es-ES':'en-GB',{timeZone:body.timeZone,timeZoneName:'short'})
  .formatToParts(new Date(expiryDate)).find(part=>part.type==='timeZoneName')!.value;
 const expiryLine=`${spanish?'Caduca':'Expires'}: ${expiry} (${zone})\n`;
 const codeLabel=spanish?'Código':'Code';
 const invitationNote=body.class==='invitation'
  ?(spanish?'\nSi no esperabas esta invitación, puedes ignorarla.\n':'\nIf you weren’t expecting this invitation, you can ignore it.\n'):'';
 const heading=`${body.displayName}\n\n${subject}\n`;
 if(body.class!=='email_change'){
  const label=pinRecovery?(spanish?'Código de recuperación del PIN':'PIN recovery code')
   :(spanish?'Contraseña temporal':'Temporary password');
  const text=`${heading}${label}: ${body.code}\n${expiryLine}`;
  if(body.class==='password_reset'){
   const directions=pinRecovery
    ?(spanish?'Usa estos seis dígitos en «¿Has olvidado el PIN?» en tu caja.'
     :"Use these six digits in 'Forgot PIN?' on your till.")
    :(spanish?'En el Panel, introduce estos seis dígitos en el campo «Contraseña».'
     :'On the Dashboard, enter these six digits in the “Password” field.');
   return {subject,text:`${text}\n${directions}\n`};
  }
  const directions=spanish
   ?'Introduce estos seis dígitos en tu caja.\n\n'+
    `Panel: ${origin.origin}\nInicia sesión con tu correo electrónico y escribe la contraseña temporal en el campo «Contraseña». Después elegirás tu propia contraseña.`
   :'Enter these six digits on your till.\n\n'+
    `Dashboard: ${origin.origin}\nSign in with your email and enter the temporary password in the “Password” field. You’ll choose your own password next.`;
  return {subject,text:`${text}\n${directions}\n${invitationNote}`};
 }
 const link=new URL('/',origin);
 const codeLine=`${codeLabel}: ${body.code}\n`;
 return {subject,text:`${heading}${link.href}\n${codeLine}${expiryLine}${invitationNote}`};
}

/** The disposable loopback capture uses the sender supplied by the relay worker. */
export function localRelaySmtp(port:number){
 if(!Number.isInteger(port)||port<1||port>65535)throw new Error('relay_unavailable');
 return async (content:RelayContent,signal:AbortSignal,sender?:RelaySender):Promise<RelayDelivery>=>{
  if(signal.aborted)return 'uncertain';
  const rendered=relayTemplate(content);
  let socket:Socket|undefined,cancelled=false,timer:ReturnType<typeof setTimeout>|undefined;
  let abortResult!:(result:RelayDelivery)=>void;
  const stopped=new Promise<RelayDelivery>(resolve=>{abortResult=resolve;});
  const abort=()=>{cancelled=true;socket?.destroy();abortResult('uncertain');};
  const transport=nodemailer.createTransport({host:'127.0.0.1',port,secure:false,ignoreTLS:true,
   logger:false,debug:false,transactionLog:false,disableFileAccess:true,disableUrlAccess:true,
   connectionTimeout:15000,greetingTimeout:15000,socketTimeout:15000,
   getSocket(_options,callback){
    if(cancelled||signal.aborted){callback(new Error('relay_unavailable'));return;}
    let returned=false;
    const done=(error:Error|null)=>{if(returned)return;returned=true;callback(error,error?undefined:{connection:socket!});};
    socket=connect({host:'127.0.0.1',port},()=>done(null));socket.on('error',done);
   }});
  try{
   signal.addEventListener('abort',abort,{once:true});timer=setTimeout(abort,15000);
   const {address,name,replyTo}=localRelaySender(sender);
   const sent=transport.sendMail({from:{name,address},to:{name:'',address:content.recipient},
    replyTo:replyTo===null?undefined:{name:'',address:replyTo},
    ...rendered,messageId:`<${content.messageId}@relay.example.test>`}).then((result):RelayDelivery=>
     result.accepted.length===1&&result.rejected.length===0?'accepted':'uncertain',classifyRelaySmtpFailure);
   return await Promise.race([sent,stopped]);
  }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);socket?.destroy();transport.close();}
 };
}
export function classifyRelaySmtpFailure(error:unknown):RelayDelivery{
 const e=error&&typeof error==='object'?error as {responseCode?:number;response?:string;command?:string;code?:string}:{};
 // An explicit negative reply confirms non-acceptance, including after DATA.
 if(e.responseCode&&e.responseCode>=500&&e.responseCode<600){
  if(e.command!=='RCPT TO')return 'refused';
  // The recipient command can also fail for policy reasons, including with a bare 550.
  const enhanced=typeof e.response==='string'?/^5\d{2}[ -]([245]\.\d{1,3}\.\d{1,3})(?:\s|$)/.exec(e.response)?.[1]:undefined;
  const addressRefused=enhanced?/^5\.1\.(?:[1-4]|6|10)$/.test(enhanced):[551,553,556].includes(e.responseCode);
  return addressRefused?recipientRefused:'refused';
 }
 if(e.responseCode&&e.responseCode>=400&&e.responseCode<500)return 'temporary';
 // Only commands demonstrably before DATA permit replay after a connection failure.
 if(e.code==='ECONNREFUSED'||['EHLO','HELO','MAIL FROM','RCPT TO'].includes(e.command??''))return 'temporary';
 return 'uncertain';
}
