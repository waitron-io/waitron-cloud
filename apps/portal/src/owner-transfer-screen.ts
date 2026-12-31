import {detailRow} from '@waitron-io/ui-core';
import {businessLabels} from './business-labels.ts';
import {focusControl,focusRedLine} from './page-parts.ts';
import {html,nothing} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {PortalApp} from './app.ts';
import {formatDate,formatDateTime,formatSentenceDate,formatSentenceMinute} from './dates.ts';
import {offeredNames} from './owner-transfer-types.ts';
import {translationReadError} from './installation-screen.ts';
/** One half of the transfers: the offers this person can answer, or all the others. */
function transferList(app:PortalApp,incoming:boolean){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 const now=Date.now();
 const offers=t.data.offers.map(offer=>({
   offer,state:offer.state==='pending'&&Date.parse(offer.expiresAt)<=now?'expired':offer.state,
 }));
 const rows=offers.filter(({offer,state})=>(offer.incoming&&state==='pending')===incoming);
 if(!rows.length)return nothing;
 const pending=rows.filter(row=>row.state==='pending'),past=rows.filter(row=>row.state!=='pending');
 const history=html`<ul class="past-transfers">${past.map(({offer,state})=>html`<li class="installation">
    <div>${offer.incoming?c.transferFrom:c.transferTo} ${offer.incoming?offer.senderEmail:offer.recipientEmail}${offer.createdAt?html` · <time datetime=${offer.createdAt}>${formatDate(offer.createdAt,app.locale)}</time>`:nothing}</div>
    <span>${state==='expired'?c.transferExpired:state==='accepted'?c.transferAccepted:c.transferCancelled}</span>
   </li>`)}</ul>`;
 return html`${pending.length?html`<ul>${pending.map(({offer})=>html`<li class="installation">
    ${offer.businessNames?.map(name=>html`<strong>${name||c.unnamedBusiness}</strong>`)}
    <dl class="details">
     ${offer.incoming?detailRow(c.transferFrom,offer.senderEmail):detailRow(c.transferTo,offer.recipientEmail)}
     ${detailRow(c.transferStatus,c.transferPending)}
     ${detailRow(c.transferExpiry,formatDateTime(offer.expiresAt,app.locale))}
    </dl>
    <div class="snapshot-actions">${offer.incoming?html`<wt-button .disabled=${busy} @click=${(e:Event)=>app.askTransferDecision(e.currentTarget as HTMLElement,offer,'accept')}>${c.transferAccept}</wt-button>`:nothing}
     <wt-button .disabled=${busy} @click=${(e:Event)=>app.askTransferDecision(e.currentTarget as HTMLElement,offer,'cancel')}>${offer.incoming?c.transferRefuse:c.transferCancel}</wt-button></div></li>`)}</ul>`:nothing}
  ${!past.length?nothing:app.accountPage==='business'
    ?html`<details><summary>${c.transferHistory}</summary>${history}</details>`
    :html`<h3>${c.transferHistory}</h3>${history}`}`;
}
/** Until when an offer can be accepted, which is never more than a day away. */
function acceptBy(app:PortalApp,time:string){
 const c=app.copy,minute=formatSentenceMinute(time,app.locale),day=formatSentenceDate(time,app.locale),clock=minute.slice(day.length+1);
 const today=new Date(),tomorrow=new Date(today);tomorrow.setDate(today.getDate()+1);
 if(day===formatSentenceDate(today,app.locale))return c.transferByToday.replace('{time}',clock);
 return day===formatSentenceDate(tomorrow,app.locale)?c.transferByTomorrow.replace('{time}',clock):c.transferBy.replace('{time}',minute);
}
/** The businesses offered to this person, or why they could not be read, at the top of the first page. */
export function offeredBusinesses(app:PortalApp){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 const offers=t.data.offers.filter(offer=>offer.incoming&&offer.state==='pending'&&Date.parse(offer.expiresAt)>Date.now());
 const error=app.action?undefined:t.error,list=app.installations;
 const said=[list.error,translationReadError(app,list.installations.filter(i=>!i.portalRemovedAt))].some(key=>key&&error&&c[key]===c[error]);
 return html`${error&&!said?html`<p role="alert">${c[error]}</p>`:nothing}${offers.length?html`<section aria-label=${c.receiveBusinessTitle}>${offers.map(offer=>{
  const decide=(action:'accept'|'cancel')=>(event:Event)=>app.askTransferDecision(event.currentTarget as HTMLElement,offer,action);
  return html`<wt-card class="venue-step">
   <p>${c.transferOffer.replace(/\{businesses\}|\{email\}/g,key=>key==='{email}'?offer.senderEmail:offeredNames(offer,app.locale,c.unnamedBusiness)||c.unnamedBusiness)}</p>
   <p>${acceptBy(app,offer.expiresAt)}</p>
   <div class="snapshot-actions"><wt-button variant="primary" .disabled=${busy} @click=${decide('accept')}>${c.transferAccept}</wt-button>
    <wt-button .disabled=${busy} @click=${decide('cancel')}>${c.transferRefuse}</wt-button></div></wt-card>`;
 })}</section>`:nothing}`;
}
function recipient(app:PortalApp){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 return html`<wt-input required name="ownerTransferEmail" .label=${c.transferEmail} .type=${'email'} .autocomplete=${'email'} .error=${t.emailError?c[t.emailError]:''} .value=${t.email} .disabled=${busy}
    @wt-change=${(e:CustomEvent<{value:string}>)=>{t.emailError=undefined;t.email=e.detail.value;app.draw();}}
    @keydown=${(e:KeyboardEvent)=>submitOnEnter(e,app.root.querySelector('#owner-transfer-create'))}></wt-input>`;
}

export function transferBusiness(app:PortalApp,id:string){
 const t=app.transfers,c=app.copy;
 if(!t.data.organisations.some(o=>o.id===id))return nothing;
 const group=app.businesses.data!.businesses.filter(b=>b.organisationId===id);
 const heading=group.length>1?c.transferAll:c.transferOne;
 const busy=t.pending||!!t.waiting;
 const close=()=>{
  app.enteringRecipient=false;
  t.email='';t.emailError=undefined;
  app.draw();
  void focusControl(app.root,'#transfer-business');
 };
 return html`<wt-button id="transfer-business" .disabled=${busy} @click=${()=>{
  t.organisationId=id;t.email='';t.emailError=undefined;
  app.enteringRecipient=true;
  app.draw();
  void focusControl(app.root,'wt-input[name=ownerTransferEmail]');
 }}>${heading}</wt-button>
 ${app.enteringRecipient&&t.organisationId===id?html`
  <wt-modal class="action-window" size="compact" open .heading=${heading} @wt-close=${close}>
   ${recipient(app)}
   <wt-form-actions slot="footer">
    <wt-button slot="cancel" @click=${close}>${c.close}</wt-button>
    <wt-button id="owner-transfer-create" variant="primary" .disabled=${busy}
     @click=${()=>app.askTransfer(app.root.querySelector<HTMLElement>('#transfer-business')!)}>${c.continue}</wt-button>
   </wt-form-actions>
  </wt-modal>`:nothing}`;
}

export function ownerTransferScreen(app:PortalApp){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 const business=app.accountPage==='business';
 if(business&&app.place?.businessId)return nothing;
 const error=business?t.error:t.error??app.businesses.readError;
 const sentAndPast=transferList(app,false);
 if(business&&!error&&sentAndPast===nothing)return nothing;
 const groups=t.data.organisations.filter(o=>app.businesses.data?.businesses.some(b=>b.organisationId===o.id));
 const names=groups.map(o=>app.businesses.names(o.id,app.locale,c.unnamedBusiness));
 const labels=businessLabels(names);
 const index=Math.max(0,groups.findIndex(o=>o.id===t.organisationId));
 const selected=groups[index];
 return html`<section id="owner-transfer-section" aria-labelledby="owner-transfer-heading"><div class="transfer-heading"><h2 id="owner-transfer-heading" tabindex="-1">${c.transferTitle}</h2>
  <wt-form-actions class="in-place" .error=${error?c[error]:''}>
   <wt-button shape="round" icon="menu-retry" aria-label=${c.transferRefresh} .disabled=${busy||!!app.businesses.waiting} @click=${async(event:Event)=>{
    const section=(event.currentTarget as HTMLElement).closest('section');
    await Promise.all([t.load(),app.businesses.request()]);
    if(section?.isConnected&&(t.error||app.businesses.readError))focusRedLine(section);
   }}></wt-button>
  </wt-form-actions></div>
  ${business?nothing:transferList(app,true)}
  ${!business&&selected?html`<p>${c.transferIntro.replace('{businesses}',()=>labels[index]!)}</p>
   ${groups.length>1?html`<label class="business-choice">${c.transferBusiness}<select name="ownerTransferOrganisation" aria-label=${c.transferBusiness} ?disabled=${busy}
    @change=${(e:Event)=>{t.organisationId=(e.target as HTMLSelectElement).value;app.draw();}}>${groups.map((org,i)=>html`<option value=${org.id} .selected=${i===index}>${labels[i]}</option>`)}</select></label>`:nothing}
   ${recipient(app)}
   <wt-form-actions class="in-place"><wt-button id="owner-transfer-create" .disabled=${busy} @click=${(event:Event)=>{t.organisationId=selected.id;app.askTransfer(event.currentTarget as HTMLElement,labels[index]!==names[index]?labels[index]:undefined);}}>${c.transferSend}</wt-button></wt-form-actions>`:nothing}
  ${sentAndPast}</section>`;
}
