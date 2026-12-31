import {focusRedLine} from './page-parts.ts';
import {html,nothing} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {PortalApp} from './app.ts';
import {formatDateTime,formatSentenceDate,formatSentenceMinute} from './dates.ts';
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
 return rows.length?html`<ul>${rows.map(({offer,state})=>{
   return html`<li class="installation">
    ${offer.businessNames?.length?html`<ul>${offer.businessNames.map(name=>html`<li>${name}</li>`)}</ul>`:nothing}<dl><dt>${c.transferFrom}</dt><dd>${offer.senderEmail}</dd><dt>${c.transferTo}</dt><dd>${offer.recipientEmail}</dd></dl>
    ${state==='expired'?nothing:html`<p>${c[state==='pending'?'transferPending':state==='accepted'?'transferAccepted':'transferCancelled']}</p>`}
    ${state==='pending'||state==='expired'?html`<p>${state==='pending'?c.transferExpiry:c.transferExpired} ${formatDateTime(offer.expiresAt,app.locale)}</p>`:nothing}
    ${state==='pending'?html`<div class="snapshot-actions">${offer.incoming?html`<wt-button .disabled=${busy} @click=${(e:Event)=>app.askTransferDecision(e.currentTarget as HTMLElement,offer,'accept')}>${c.transferAccept}</wt-button>`:nothing}
     <wt-button .disabled=${busy} @click=${(e:Event)=>app.askTransferDecision(e.currentTarget as HTMLElement,offer,'cancel')}>${offer.incoming?c.transferRefuse:c.transferCancel}</wt-button></div>`:nothing}</li>`;
  })}</ul>`:nothing;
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
   <p>${c.transferOffer.replace(/\{businesses\}|\{email\}/g,key=>key==='{email}'?offer.senderEmail:offeredNames(offer,app.locale)||c.unnamedBusiness)}</p>
   <p>${acceptBy(app,offer.expiresAt)}</p>
   <div class="snapshot-actions"><wt-button variant="primary" .disabled=${busy} @click=${decide('accept')}>${c.transferAccept}</wt-button>
    <wt-button .disabled=${busy} @click=${decide('cancel')}>${c.transferRefuse}</wt-button></div></wt-card>`;
 })}</section>`:nothing}`;
}
export function ownerTransferScreen(app:PortalApp){
 const t=app.transfers,c=app.copy,busy=t.pending||!!t.waiting;
 const names=(id:string)=>app.businesses.names(id,app.locale,c.unnamedBusiness);
 return html`<section id="owner-transfer-section" aria-labelledby="owner-transfer-heading"><h2 id="owner-transfer-heading" tabindex="-1">${c.transferTitle}</h2>
  <p><wt-form-actions class="in-place" .error=${t.error?c[t.error]:''}>
   <wt-button .disabled=${busy} @click=${async(event:Event)=>{
    const section=(event.currentTarget as HTMLElement).closest('section');
    await t.load();
    if(section?.isConnected&&t.error)focusRedLine(section);
   }}>${c.transferRefresh}</wt-button>
  </wt-form-actions></p>
  ${transferList(app,true)}
  ${t.data.organisations.length?html`<p>${c.transferIntro.replace('{businesses}',()=>names(t.organisationId))}</p>
   <label class="business-choice">${c.transferBusiness}<select name="ownerTransferOrganisation" aria-label=${c.transferBusiness} .value=${t.organisationId} ?disabled=${busy}
    @change=${(e:Event)=>{t.organisationId=(e.target as HTMLSelectElement).value;app.draw();}}>${t.data.organisations.map(org=>html`<option value=${org.id}>${names(org.id)}</option>`)}</select></label>
   <wt-input name="ownerTransferEmail" .label=${c.transferEmail} .type=${'email'} .autocomplete=${'email'} .error=${t.emailError?c[t.emailError]:''} .value=${t.email} .disabled=${busy}
    @wt-change=${(e:CustomEvent<{value:string}>)=>{t.emailError=undefined;t.email=e.detail.value;app.draw();}}
    @keydown=${(e:KeyboardEvent)=>submitOnEnter(e,app.root.querySelector('#owner-transfer-create'))}></wt-input>
   <wt-form-actions class="in-place"><wt-button id="owner-transfer-create" .disabled=${busy} @click=${(event:Event)=>app.askTransfer(event.currentTarget as HTMLElement)}>${c.transferSend}</wt-button></wt-form-actions>`:nothing}
  ${transferList(app,false)}</section>`;
}
