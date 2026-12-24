import type {RelayFailedReason} from '@waitron-io/contract';
import {connect,type Socket} from 'node:net';
import nodemailer from 'nodemailer';
import {mailDayTime} from './mail-dates.ts';
import {relayBody,relayDailyReportLink,relayDetachedContent,relayNoticeLink,relayOrderHost,type RelayContent} from './relay-payload.ts';
import {relayCollectionReady,relayDailyReport,relayInvoice} from './relay-paid-templates.ts';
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
 attachments?:{filename:string;contentType:string;content:Buffer}[];
}

/** Revalidate decrypted content before it can reach any SMTP field. */
export function relayTemplate(content:RelayContent):RelayTemplate{
 const {managementOrigin,detached,...stored}=content;
 const body=relayBody(JSON.stringify(stored),true);
 const parts=relayDetachedContent(body,detached);
 const origin=new URL(managementOrigin);
 if(origin.protocol!=='https:'||origin.origin!==managementOrigin)throw new Error('relay_unavailable');
 const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 if(body.class==='invoice'&&parts?.attachment){
  const {subject,text,linkLabel}=relayInvoice(body),attachments=[parts.attachment],link=body.facts.orderUrl;
  if(typeof link!=='string'||!relayOrderHost(link))return {subject,text,attachments};
  return {subject,text:text+'\n\n'+linkLabel+': '+link,attachments,
   html:'<p style="white-space:pre-wrap">'+escape(text)+'</p><p><a href="'+escape(link)+'">'+linkLabel+'</a></p>'};
 }
 if(body.class==='collection_ready')return relayCollectionReady(body);
 if(body.class==='daily_report'){
  const {subject,text,linkLabel}=relayDailyReport(body);
  const html='<p style="white-space:pre-wrap">'+escape(text)+'</p>';
  const link=relayDailyReportLink(body,origin);
  if(!link)throw new Error('relay_unavailable');
  return {subject,text:text+'\n\n'+linkLabel+' '+link+'\n',
   html:html+'<p><a href="'+escape(link)+'">'+linkLabel+'</a></p>'};
 }
 if(body.version===2&&body.class!=='invoice'){
  const {subject,text}=relayStaffNotice(body);
  const html='<p>'+escape(text.trimEnd()).replaceAll('\n\n','</p><p>')+'</p>';
  const link=relayNoticeLink(body,managementOrigin);
  if(!link)return {subject,text,html};
  const spanish=body.locale.startsWith('es');
  const label=body.class==='box_alert'?(spanish?'Abre Copias de seguridad':'Open Backups'):spanish?'Revisar horas':'Review hours';
  return {subject,text:text+'\n'+label+': '+link+'\n',html:html+'<p><a href="'+escape(link)+'">'+label+'</a></p>'};
 }
 if(body.version!==1)throw new Error('relay_unavailable');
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
 if(body.class!=='email_change'&&'code' in body){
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
 const link=new URL(body.class==='email_change'?'/':'/manage/account',origin);
 if(body.class!=='email_change'){link.search=new URLSearchParams({token:body.token,purpose:body.class}).toString();link.hash=new URLSearchParams({email:body.recipient}).toString();}
 const codeLine=body.class==='email_change'?`${codeLabel}: ${body.code}\n`:'';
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
