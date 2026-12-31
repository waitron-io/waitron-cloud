import {focusRedLine} from './page-parts.ts';
import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
import {sameVenueDnsRecords,type VenueEmailSettings} from './remote-types.ts';

function emailFailure(app:PortalApp,field:'replyTo'|'address'){
 const r=app.remote;
 if(r.venueEmailField!==field)return '';
 if(r.failedAction==='email'&&r.error)return app.copy[r.error];
 return r.venueEmailResult==='failed'?app.copy[field==='replyTo'?'venueEmailFailed':'venueDomainFailed']:'';
}

export function venueEmailPage(app:PortalApp,stopped:boolean){
 const c=app.copy,r=app.remote,v=r.view;
 if(stopped||v?.revoked)return html`<p role="status">${c.accessStopped}</p>`;
 if(v?.connectedRequired||r.error==='venueEmailConnectedRequired'||r.error==='remotePlanRequired'){
  const session=app.session.state;
  return html`<p role="status">${c.venueEmailConnectedRequired}</p>
   ${session.kind==='authenticated'&&session.billingTrialAvailable?html`<a class="tap-link" href="/account/billing" @click=${(event:MouseEvent)=>app.follow(event,'/account/billing')}>${c.billing}</a>`:nothing}`;
 }
 if(r.error&&!r.failedAction)return html`<p id="remote-error" role="alert" tabindex="-1">${c[r.error]}</p>
  <wt-button .disabled=${r.pending||!!r.waiting} @click=${()=>void r.load()}>${c.retry}</wt-button>`;
 if(!v&&r.pending)return html`<p role="status">${c.wait}</p>`;
 if(!v?.venueEmail)return html`<p role="status">${c.venueEmailUnavailable}</p>`;
 return venueEmailScreen(app,v.venueEmail,app.installations.pending||r.pending||!!r.waiting);
}

export function venueEmailScreen(app:PortalApp,settings:VenueEmailSettings,disabled:boolean){
 const c=app.copy,r=app.remote,result=r.venueEmailField==='replyTo'?r.venueEmailResult:undefined;
 const sender=settings.sender;
 const signing=sender?.signing?c.venueSigning[sender.signing]:nothing;
 const defaultReply=!settings.replyTo&&!!settings.domain?.address;
 const replyDescription=result==='invalid'?'venue-email-refusal':defaultReply?'venue-email-reply-default':nothing;
 const persist=async(form:HTMLFormElement,replyTo:string,field:'replyTo'|'reset'='replyTo')=>{
  await app.remote.saveVenueEmail(replyTo,field);
  if(emailFailure(app,'replyTo'))focusRedLine(form);
  else if(form.isConnected&&document.activeElement===document.body)form.querySelector('input')?.focus();
 };
 const save=(event:SubmitEvent)=>{
  event.preventDefault();
  const form=event.currentTarget as HTMLFormElement,replyTo=new FormData(form).get('replyTo');
  if(typeof replyTo==='string')void persist(form,replyTo);
 };
 return html`<section aria-labelledby="venue-email-title">
  <h2 id="venue-email-title">${c.venueEmailTitle}</h2>
  <div class="venue-email-options">
   <div><h3>${c.venueEmailOwn}</h3><p class="help">${c.venueEmailOwnHelp}</p></div>
   <div>
    <form class="business-choice" method="post" action="/api/account/venue-email/save" aria-labelledby="venue-email-waitron" @submit=${save}>
     <h3 id="venue-email-waitron">${c.venueEmailWaitron}</h3><p class="help">${c.venueEmailWaitronHelp}</p>
     <label for="venue-email-reply">${c.venueEmailReply}</label>
     ${defaultReply?html`<p class="help" id="venue-email-reply-default">${c.venueEmailReplyDefault}</p>`:nothing}
     <input id="venue-email-reply" name="replyTo" type="email" autocomplete="email" maxlength="254"
      autocapitalize="none" autocorrect="off" spellcheck="false" .value=${app.remote.venueEmailDraft} ?readonly=${disabled}
      aria-invalid=${result==='invalid'?'true':nothing} aria-describedby=${replyDescription}
      @input=${(event:Event)=>app.remote.editVenueEmail((event.currentTarget as HTMLInputElement).value)}>
     <wt-form-actions class="in-place" .error=${emailFailure(app,'replyTo')}>
      <wt-button .disabled=${disabled} @click=${(event:MouseEvent)=>(event.currentTarget as HTMLElement).closest('form')?.requestSubmit()}>
       ${c.venueEmailSave}</wt-button>
      ${settings.replyTo||settings.domain?.address?html`<wt-button .disabled=${disabled} @click=${(event:MouseEvent)=>{
       const form=(event.currentTarget as HTMLElement).closest('form');if(form)void persist(form,'','reset');
      }}>${c.venueEmailReset}</wt-button>`:nothing}
     </wt-form-actions>
     <p role="status">${result==='saved'?c.venueEmailSaved:result==='cleared'?c.venueEmailCleared:nothing}</p>
     ${result==='invalid'?html`<p id="venue-email-refusal" role="alert">${c.venueEmailInvalid}</p>`:nothing}
    </form>
    ${settings.domain?domainForm(app,sender?.signing==='verified',disabled):nothing}
   </div>
  </div>
  ${sender?html`<div role="status">
   ${signing!==nothing?html`<p><strong>${signing}</strong></p>`:nothing}
   <p>${c.venueTestFrom}<br>${sender.address}</p>
  </div>`:nothing}
  ${sender?.signing==='failed'?html`<p class="help">${c.venueSigningRetry}</p>`:nothing}
  ${settings.domain?.records.length?dnsRecords(app,settings.domain,disabled):nothing}
 </section>`;
}

function domainForm(app:PortalApp,verified:boolean,disabled:boolean){
 const c=app.copy,r=app.remote,result=r.venueEmailField==='address'?r.venueEmailResult:undefined;
 return html`<form class="business-choice" method="post" action="/api/account/venue-email/save-domain" aria-labelledby="venue-email-domain" @submit=${async(event:SubmitEvent)=>{
  event.preventDefault();
  const form=event.currentTarget as HTMLFormElement;
  const address=new FormData(form).get('address');
  if(typeof address==='string')await r.saveVenueEmail(address,'address');
  if(emailFailure(app,'address'))focusRedLine(form);
 }}>
  <h3 id="venue-email-domain">${c.venueDomain}</h3>
  ${verified?nothing:html`<p class="help">${c.venueDomainHelp}</p>`}
  <label for="venue-email-from">${c.venueDomainAddress}</label>
  <input id="venue-email-from" name="address" type="email" autocomplete="off" required maxlength="254"
   autocapitalize="none" autocorrect="off" spellcheck="false" .value=${r.venueDomainDraft} ?readonly=${disabled}
   aria-invalid=${result==='invalid'?'true':nothing} aria-describedby=${result==='invalid'?'venue-domain-refusal':nothing}
   @input=${(event:Event)=>r.editVenueEmail((event.currentTarget as HTMLInputElement).value,'address')}>
  <wt-form-actions class="in-place" .error=${emailFailure(app,'address')}><wt-button .disabled=${disabled} @click=${(event:MouseEvent)=>(event.currentTarget as HTMLElement).closest('form')?.requestSubmit()}>
   ${c.venueDomainSave}</wt-button></wt-form-actions>
  <p role="status">${result==='saved'?c.venueDomainSaved:nothing}</p>
  ${result==='invalid'?html`<p id="venue-domain-refusal" role="alert">${c.venueDomainInvalid}</p>`:nothing}
 </form>`;
}

function dnsRecords(app:PortalApp,domain:NonNullable<VenueEmailSettings['domain']>,disabled:boolean){
 const c=app.copy;
 const feedback=(event:Event)=>(event.currentTarget as HTMLElement).closest('section')?.querySelector<HTMLElement>('.venue-dns-feedback');
 const report=(element:HTMLElement|null|undefined,message:string)=>{if(element?.isConnected)element.textContent=message;};
 const copy=async(event:Event,value:string)=>{
  const status=feedback(event);
  try{await navigator.clipboard.writeText(value);report(status,c.venueDnsCopied);}
  catch{report(status,c.venueDnsCopyFailed);}
 };
 const download=async(event:Event)=>{
  const status=feedback(event),id=app.remote.installationId;
  try{
   const asset='/venue-dns-pdf.js';
   const {makeDnsPdf}=await import(asset) as typeof import('./venue-dns-pdf.ts');
   const bytes=Uint8Array.from(await makeDnsPdf(domain.records,c));
   if(app.remote.installationId!==id||!sameVenueDnsRecords(domain.records,app.remote.view?.venueEmail?.domain?.records))return;
   const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),link=document.createElement('a');
   try{link.href=url;link.download='waitron-dns.pdf';link.click();}finally{URL.revokeObjectURL(url);}
  }catch{report(status,c.venueDnsPdfFailed);}
 };
 const emailAlias=domain.records.find(record=>record.name.includes('._domainkey.'));
 return html`<section aria-labelledby="venue-dns-title">
  <h3 id="venue-dns-title">${c.venueDnsRecords}</h3>
  ${domain.records.map(record=>html`<dl>
   <dt>${record===emailAlias?c.venueDnsEmailAlias:c.remoteRecord}</dt><dd>${record.type}</dd>
   <dt>${c.remoteRecordName}</dt><dd><span>${record.name}</span> <wt-button .disabled=${disabled} @click=${(event:Event)=>void copy(event,record.name)}>${c.venueDnsCopyName}</wt-button></dd>
   <dt>${c.remoteRecordValue}</dt><dd><span>${record.value}</span> <wt-button .disabled=${disabled} @click=${(event:Event)=>void copy(event,record.value)}>${c.venueDnsCopyTarget}</wt-button></dd>
   ${record.status?html`<dt>${record===emailAlias?c.venueDnsAliasStatus:c.venueDnsStatus}</dt><dd>${record.status==='verified'?html`<span aria-hidden="true">✓</span> <span>${c.venueDnsVerified}</span>`:record.status==='unverified'?c.venueDnsUnverified:c.venueDnsUnknown}</dd>`:nothing}
  </dl>`)}
  <wt-button .disabled=${disabled} @click=${download}>${c.venueDnsDownload}</wt-button>
  <p class="venue-dns-feedback" role="status"></p>
 </section>`;
}
