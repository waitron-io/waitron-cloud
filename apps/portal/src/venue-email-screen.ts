import {permissionActions} from './permission-actions.ts';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {dnsFields,focusRedLine} from './page-parts.ts';
import {ref} from 'lit/directives/ref.js';
import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
import {sameVenueDnsRecords,type VenueEmailSettings} from './remote-types.ts';

function emailFailure(app:PortalApp,field:'replyTo'|'address'){
 const r=app.remote;
 if(r.venueEmailField!==field)return '';
 if(r.failedAction==='email'&&r.error)return app.copy[r.error];
 return r.venueEmailResult==='failed'?app.copy[field==='replyTo'?'venueEmailFailed':'venueDomainFailed']:'';
}

function focusAfterSave(app:PortalApp,form:HTMLFormElement,field:'replyTo'|'address'){
 if(form.isConnected){
  if(emailFailure(app,field))focusRedLine(form);
  else if(field==='replyTo'&&document.activeElement===document.body)form.querySelector<HTMLElement>('wt-input')?.focus();
 }else if(app.place?.section==='email'&&document.activeElement===document.body){
  if(app.remote.error==='venueEmailConnectedRequired'||app.remote.error==='remotePlanRequired')app.focusHeading();
  else focusRedLine(app.root);
 }
}

function focusPermission(line?:Element){if(line instanceof HTMLElement)queueMicrotask(()=>line.focus());}
export function venueEmailPage(app:PortalApp,stopped:boolean){
 const c=app.copy,r=app.remote,v=r.view;
 if(stopped||v?.revoked)return html`<p role="status">${c.accessStopped}</p>`;
 if(v?.connectedRequired||r.error==='venueEmailConnectedRequired'||r.error==='remotePlanRequired'){
  const session=app.session.state;
  return html`<p role="status">${c.venueEmailConnectedRequired}</p>
   ${session.kind==='authenticated'&&session.billingTrialAvailable?html`<a class="tap-link" href="/account/billing" @click=${(event:MouseEvent)=>app.follow(event,'/account/billing')}>${c.billing}</a>`:nothing}`;
 }
 if(r.error==='permissionBusiness')return html`<p role="alert" tabindex="-1" ${ref(focusPermission)}>${c[r.error]}</p>${permissionActions(app,r.error)}`;
 if(r.error&&!r.failedAction)return html`<wt-form-actions class="in-place" .error=${c[r.error]}>
  <wt-button .disabled=${r.pending||!!r.waiting} @click=${async()=>{
   const view=await r.load();
   if(app.place?.section==='email'&&r.error&&document.activeElement===document.body)focusRedLine(app.root);
   if(view&&view===r.view&&document.activeElement===document.body)app.root.querySelector<HTMLElement>('#venue-email-reply')?.focus();
  }}>${c.retry}</wt-button></wt-form-actions>`;
 if(!v&&r.pending)return html`<p role="status">${c.wait}</p>`;
 if(!v?.venueEmail)return html`<p role="status">${c.venueEmailUnavailable}</p>`;
 return venueEmailScreen(app,v.venueEmail,app.installations.pending||r.pending||!!r.waiting);
}

function venueEmailScreen(app:PortalApp,settings:VenueEmailSettings,disabled:boolean){
 const c=app.copy,r=app.remote,result=r.venueEmailField==='replyTo'?r.venueEmailResult:undefined;
 const sender=settings.sender;
 const signing=sender?.signing?c.venueSigning[sender.signing]:nothing;
 const defaultReply=!settings.replyTo&&!!settings.domain?.address;
 const persist=async(form:HTMLFormElement,replyTo:string,field:'replyTo'|'reset'='replyTo')=>{
  await app.remote.saveVenueEmail(replyTo,field);
  focusAfterSave(app,form,'replyTo');
 };
 const save=(event:SubmitEvent)=>{
  event.preventDefault();
  void persist(event.currentTarget as HTMLFormElement,r.venueEmailDraft);
 };
 return html`<section aria-label=${c.venueEmailTitle}>
  <div class="venue-email-options">
    <form class="business-choice" method="post" action="/api/account/venue-email/save" aria-labelledby="venue-email-waitron" @submit=${save}>
     <h3 id="venue-email-waitron">${c.venueEmailWaitron}</h3>
     <wt-input id="venue-email-reply" name="replyTo" type="email" autocomplete="email" maxlength="254"
      autocapitalize="none" autocorrect="off" spellcheck="false" .value=${r.venueEmailDraft} .readonly=${disabled}
      .label=${c.venueEmailReply} .invalid=${result==='invalid'} .helpText=${defaultReply?c.venueEmailReplyDefault:''}
      @wt-change=${(e:CustomEvent<{value:string}>)=>r.editVenueEmail(e.detail.value)}
      @keydown=${saveOnEnter}></wt-input>
     <wt-form-actions class="in-place" .error=${result==='invalid'?c.venueEmailInvalid:emailFailure(app,'replyTo')}>
      <wt-button variant="primary" .disabled=${disabled} @click=${(event:MouseEvent)=>(event.currentTarget as HTMLElement).closest('form')?.requestSubmit()}>
      ${c.venueEmailSave}</wt-button>
      ${settings.replyTo||settings.domain?.address?html`<wt-button .disabled=${disabled} @click=${(event:MouseEvent)=>{
       const form=(event.currentTarget as HTMLElement).closest('form');if(form)void persist(form,'','reset');
      }}>${c.venueEmailReset}</wt-button>`:nothing}
     </wt-form-actions>
     ${settings.replyTo||settings.domain?.address?html`<p class="help">${c.venueResetEffect}</p>`:nothing}
     <p role="status">${result==='saved'?c.venueEmailSaved:result==='cleared'?c.venueEmailCleared:nothing}</p>
    </form>
    ${settings.domain?domainForm(app,sender?.signing==='verified',disabled):nothing}
  </div>
  ${sender?html`<div role="status">
   ${signing!==nothing?html`<p><strong>${signing}</strong></p>`:nothing}
   <p>${c.venueTestFrom}<br>${sender.address}</p>
  </div>`:nothing}
  ${settings.domain?.records.length?dnsRecords(app,settings.domain,disabled):nothing}
 </section>`;
}

function saveOnEnter(event:KeyboardEvent){
 submitOnEnter(event,(event.currentTarget as HTMLElement).closest('form')?.querySelector('wt-button[variant=primary]')??null);
}

function domainForm(app:PortalApp,verified:boolean,disabled:boolean){
 const c=app.copy,r=app.remote,result=r.venueEmailField==='address'?r.venueEmailResult:undefined;
 return html`<form class="business-choice" method="post" action="/api/account/venue-email/save-domain" aria-labelledby="venue-email-domain" @submit=${async(event:SubmitEvent)=>{
  event.preventDefault();
  const form=event.currentTarget as HTMLFormElement;
  await r.saveVenueEmail(r.venueDomainDraft,'address');
  focusAfterSave(app,form,'address');
 }}>
  <h3 id="venue-email-domain">${c.venueDomain}</h3>
  ${verified?nothing:html`<p class="help">${c.venueDomainHelp}</p>`}
  <wt-input id="venue-email-from" name="address" type="email" autocomplete="off" required maxlength="254"
   autocapitalize="none" autocorrect="off" spellcheck="false" .value=${r.venueDomainDraft} .readonly=${disabled}
   .label=${c.venueDomainAddress} .invalid=${result==='invalid'}
   @wt-change=${(e:CustomEvent<{value:string}>)=>r.editVenueEmail(e.detail.value,'address')}
   @keydown=${saveOnEnter}></wt-input>
  <wt-form-actions class="in-place" .error=${result==='invalid'?c.remoteInvalid:emailFailure(app,'address')}><wt-button variant="primary" .disabled=${disabled} @click=${(event:MouseEvent)=>(event.currentTarget as HTMLElement).closest('form')?.requestSubmit()}>
   ${c.venueDomainSave}</wt-button></wt-form-actions>
  <p role="status">${result==='saved'?c.venueDomainSaved:nothing}</p>
 </form>`;
}

function dnsRecords(app:PortalApp,domain:NonNullable<VenueEmailSettings['domain']>,disabled:boolean){
 const c=app.copy;
 const feedback=(event:Event)=>(event.currentTarget as HTMLElement).closest('section')?.querySelector<HTMLElement>('.venue-dns-feedback');
 const report=(element:HTMLElement|null|undefined,message:string)=>{if(element?.isConnected)element.textContent=message;};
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
  ${domain.records.map(record=>html`<dl class="dns-record">
   <dt>${record===emailAlias?c.venueDnsEmailAlias:c.remoteRecord}</dt><dd>${record.type}</dd>
   ${dnsFields(c,record,disabled)}
   ${record.status?html`<dt>${record===emailAlias?c.venueDnsAliasStatus:c.venueDnsStatus}</dt><dd>${record.status==='verified'?html`<span aria-hidden="true">✓</span> <span>${c.venueDnsVerified}</span>`:record.status==='unverified'?c.venueDnsUnverified:c.venueDnsUnknown}</dd>`:nothing}
  </dl>`)}
  <wt-button .disabled=${disabled} @click=${download}>${c.venueDnsDownload}</wt-button>
  <p class="venue-dns-feedback" role="status"></p>
 </section>`;
}
