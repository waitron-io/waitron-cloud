import {focusRedLine} from './page-parts.ts';
import {html,nothing} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {PortalApp} from './app.ts';
import {formatDateTime} from './dates.ts';
/** One half of the transfers: the offers this person can answer, or all the others. */
function transferList(app:PortalApp,incoming:boolean){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 const now=Date.now();
 const offers=t.data.offers.map(offer=>({
   offer,state:offer.state==='pending'&&Date.parse(offer.expiresAt)<=now?'expired':offer.state,
 }));
 const rows=offers.filter(({offer,state})=>(offer.incoming&&state==='pending')===incoming);
 return rows.length?html`<ul>${rows.map(({offer,state})=>{
   return html`<li class="installation">${offer.organisationName?html`<strong>${offer.organisationName}</strong>`:nothing}
    ${offer.businessNames?.length?html`<ul>${offer.businessNames.map(name=>html`<li>${name}</li>`)}</ul>`:nothing}<dl><dt>${c.transferFrom}</dt><dd>${offer.senderEmail}</dd><dt>${c.transferTo}</dt><dd>${offer.recipientEmail}</dd></dl>
    ${state==='expired'?nothing:html`<p>${c[state==='pending'?'transferPending':state==='accepted'?'transferAccepted':'transferCancelled']}</p>`}
    ${state==='pending'||state==='expired'?html`<p>${state==='pending'?c.transferExpiry:c.transferExpired} ${formatDateTime(offer.expiresAt,app.locale)}</p>`:nothing}
    ${state==='pending'?html`<div class="snapshot-actions">${offer.incoming?html`<wt-button .disabled=${busy} @click=${(e:Event)=>app.askTransferDecision(e.currentTarget as HTMLElement,offer,'accept')}>${c.transferAccept}</wt-button>`:nothing}
     <wt-button .disabled=${busy} @click=${(e:Event)=>app.askTransferDecision(e.currentTarget as HTMLElement,offer,'cancel')}>${offer.incoming?c.transferRefuse:c.transferCancel}</wt-button></div>`:nothing}</li>`;
  })}</ul>`:nothing;
}
/** The businesses offered to this person, at the top of the first page. */
export function offeredBusinesses(app:PortalApp){
 const offers=transferList(app,true),c=app.copy;
 return offers===nothing?nothing:html`<wt-card class="offered"><section aria-labelledby="offered-heading"><h2 id="offered-heading">${c.receiveBusinessTitle}</h2>${offers}</section></wt-card>`;
}
export function ownerTransferScreen(app:PortalApp){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 return html`<section id="owner-transfer-section" aria-labelledby="owner-transfer-heading"><h2 id="owner-transfer-heading" tabindex="-1">${c.transferTitle}</h2>
  <p><wt-form-actions class="in-place" .error=${t.error?c[t.error]:''}>
   <wt-button .disabled=${busy} @click=${async(event:Event)=>{
    const section=(event.currentTarget as HTMLElement).closest('section');
    await t.load();
    if(section?.isConnected&&t.error)focusRedLine(section);
   }}>${c.transferRefresh}</wt-button>
  </wt-form-actions></p>
  ${transferList(app,true)}
  ${t.data.organisations.length?html`<p>${c.transferIntro}</p>
   <label class="business-choice">${c.transferBusiness}<select name="ownerTransferOrganisation" aria-label=${c.transferBusiness} .value=${t.organisationId} ?disabled=${busy}
    @change=${(e:Event)=>{t.organisationId=(e.target as HTMLSelectElement).value;app.draw();}}>${t.data.organisations.map(org=>html`<option value=${org.id}>${org.name}</option>`)}</select></label>
   <wt-input name="ownerTransferEmail" .label=${c.transferEmail} .type=${'email'} .autocomplete=${'email'} .error=${t.emailError?c[t.emailError]:''} .value=${t.email} .disabled=${busy}
    @wt-change=${(e:CustomEvent<{value:string}>)=>{t.emailError=undefined;t.email=e.detail.value;app.draw();}}
    @keydown=${(e:KeyboardEvent)=>submitOnEnter(e,app.root.querySelector('#owner-transfer-create'))}></wt-input>
   <wt-button id="owner-transfer-create" .disabled=${busy} @click=${(event:Event)=>app.askTransfer(event.currentTarget as HTMLElement)}>${c.transferSend}</wt-button>`:nothing}
  ${transferList(app,false)}</section>`;
}
