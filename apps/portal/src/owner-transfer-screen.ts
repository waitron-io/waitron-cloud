import {detailRow} from '@waitron-io/ui-core';
import {focusControl,focusRedLine} from './page-parts.ts';
import {html,nothing} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {PortalApp} from './app.ts';
import {formatDate,formatSentenceDate,formatSentenceMinute} from './dates.ts';
import {offeredNames} from './owner-transfer-types.ts';
import {translationReadError} from './installation-screen.ts';
function sentAndPastTransfers(app:PortalApp,organisationId?:string){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 const now=Date.now();
 const offers=t.data.offers.map(offer=>({
   offer,state:offer.state==='pending'&&Date.parse(offer.expiresAt)<=now?'expired':offer.state,
 }));
 const rows=offers.filter(({offer,state})=>organisationId
   ? !offer.incoming&&offer.organisationId===organisationId&&state==='pending'
   : !offer.incoming||state!=='pending');
 if(!rows.length)return nothing;
 const pending=rows.filter(row=>row.state==='pending'),past=rows.filter(row=>row.state!=='pending');
 const history=html`<ul class="past-transfers">${past.map(({offer,state})=>html`<li class="installation">
    <div>${offer.incoming?c.transferFrom:c.transferTo} ${offer.incoming?offer.senderEmail:offer.recipientEmail}${offer.createdAt?html` · <time datetime=${offer.createdAt}>${formatDate(offer.createdAt,app.locale)}</time>`:nothing}</div>
    <span>${state==='expired'?c.transferExpired:state==='accepted'?c.transferAccepted:c.transferCancelled}</span>
   </li>`)}</ul>`;
 return html`${pending.length?html`<ul>${pending.map(({offer})=>html`<li class="installation">
    ${offer.businessNames?.map(name=>html`<strong>${name||c.unnamedBusiness}</strong>`)}
    <dl class="details">
     ${detailRow(c.transferTo,offer.recipientEmail)}
     ${detailRow(c.transferStatus,c.transferPending)}
     ${detailRow(c.transferExpiry,formatSentenceMinute(offer.expiresAt,app.locale))}
    </dl>
    <div class="snapshot-actions">
     <wt-button aria-label=${pending.length>1?c.transferCancel+' · '+offer.recipientEmail:nothing} .disabled=${busy} @click=${(e:Event)=>app.askTransferDecision(e.currentTarget as HTMLElement,offer,'cancel')}>${c.transferCancel}</wt-button></div></li>`)}</ul>`:nothing}
  ${past.length?html`<wt-disclosure heading=${c.transferHistory}>${history}</wt-disclosure>`:nothing}`;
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

export function transferBusiness(app:PortalApp,selectedId?:string){
 const t=app.transfers,c=app.copy;
 const id=selectedId??(app.enteringRecipient?t.organisationId:undefined);
 if(!id||!app.businesses.data||!t.data.organisations.some(o=>o.id===id))return nothing;
 const businesses=app.businesses.data.businesses;
 const count=businesses.filter(b=>b.organisationId===id).length;
 const heading=count===1?c.transferOne:count===businesses.length?c.transferAll:c.transferSeveral.replace('{count}',String(count));
 const sent=t.data.offers.some(o=>!o.incoming&&o.organisationId===id&&o.state==='pending'&&Date.parse(o.expiresAt)>Date.now());
 const busy=t.pending||!!t.waiting;
 const close=()=>{
  app.enteringRecipient=false;
  t.email='';t.emailError=undefined;
  app.draw();
  void focusControl(app.root,'#transfer-business');
 };
 return html`${!selectedId?nothing:html`<wt-button id="transfer-business" .disabled=${busy||sent} @click=${()=>{
  t.organisationId=id;t.email='';t.emailError=undefined;
  app.enteringRecipient=true;
  app.draw();
  void focusControl(app.root,'wt-input[name=ownerTransferEmail]');
 }}>${heading}</wt-button>`}
 ${app.enteringRecipient&&t.organisationId===id?html`
  <wt-modal class="action-window" size="compact" open .heading=${heading} @wt-close=${close}>
   ${recipient(app)}
   <wt-form-actions slot="footer">
    <wt-button slot="cancel" @click=${close}>${c.billingBackupCancel}</wt-button>
    <wt-button id="owner-transfer-create" variant="primary" .disabled=${busy}
     @click=${()=>app.askTransfer(app.root.querySelector<HTMLElement>('#transfer-business'))}>${c.continue}</wt-button>
   </wt-form-actions>
  </wt-modal>`:nothing}`;
}

export function ownerTransferScreen(app:PortalApp){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 const selected=app.businesses.data?.businesses.find(b=>b.id===app.place?.businessId);
 const error=t.error??(app.businesses.data?app.businesses.readError:undefined);
 const sentAndPast=sentAndPastTransfers(app,selected?.organisationId);
 if(!error&&sentAndPast===nothing)return nothing;
 return html`<section id="owner-transfer-section" aria-labelledby="owner-transfer-heading"><div class="transfer-heading"><h2 id="owner-transfer-heading" tabindex="-1">${c.transferTitle}</h2>
  <wt-form-actions class="in-place" .error=${error?c[error]:''}>
   <wt-button shape="round" icon="menu-retry" aria-label=${c.transferRefresh} .disabled=${busy||!!app.businesses.waiting} @click=${async(event:Event)=>{
    const section=(event.currentTarget as HTMLElement).closest('section');
    await Promise.all([t.load(),app.businesses.request()]);
    if(section?.isConnected&&(t.error||app.businesses.readError))focusRedLine(section);
   }}></wt-button>
  </wt-form-actions></div>
  ${sentAndPast}</section>`;
}
