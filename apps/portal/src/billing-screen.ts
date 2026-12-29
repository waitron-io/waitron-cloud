import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
import {venueChoiceLabels} from './venue-choice-labels.ts';
import {permissionActions} from './permission-actions.ts';
import './billing-card.ts';
import {enrollmentError,focusRedLine} from './page-parts.ts';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {LitElement} from 'lit';
import {formatDate, formatDateTime} from './dates.ts';

export function monthlyPriceText(app:PortalApp,price:import('./billing-types.ts').BillingVenue['connectedPrice']){
 const c=app.copy;
 let monthlyPrice:string|undefined;
 if(price){
  const euros=new Intl.NumberFormat(app.locale==='en'?'en-GB':'es-ES',{style:'currency',currency:price.currency});
  monthlyPrice=c.billingMonthlyPrice.replace('{net}',euros.format(price.netCents/100)).replace('{total}',euros.format(price.grossCents/100));
 }
 return monthlyPrice;
}

export function billingScreen(app:PortalApp){
 const controller=app.billing,c=app.copy,venue=controller.venue,disabled=controller.pending||!!controller.waiting;
 if (!controller.loaded && !controller.error) {
  return controller.pending
   ? html`<wt-spinner .label=${c.wait}></wt-spinner>`
   : html`${controller.loadAttempted ? html`<p role="status">${c.billingReadUnavailable}</p>` : nothing}
     <wt-button .disabled=${disabled} @click=${() => {void controller.load();}}>${c.retry}</wt-button>`;
 }
 const methodError=controller.error&&(controller.errorAction==='start'||controller.errorAction==='verify'||controller.error==='billingMethodUncertain'||['pairEnrollment','actionProofUnavailable','billingProofRequired'].includes(controller.error));
 const methodFailure=methodError&&controller.error&&controller.error!=='billingProofRequired'?c[controller.error]:'';
 const runAction=async(action:Promise<void>)=>{
  await action;
  const panel=app.root.querySelector<HTMLElement>('#connected-trial');
  if(panel&&controller.error==='billingBackupProof'&&document.activeElement===document.body)
   app.root.querySelector<HTMLElement>('#action-proof-heading')?.focus();
  else if(panel)focusRedLine(panel);
 };
 const trialError=venue?.canStartTrial&&controller.errorAction==='trial'&&controller.error?c[controller.error]:'';
 const draft=controller.taxDraft;
 const taxError=draft&&controller.errorAction==='tax'&&controller.error?c[controller.error]:'';
 const saveTax=async(form:HTMLFormElement)=>{
  await controller.saveTax();
  if(controller.taxInvalid){
   const field=app.root.querySelector<LitElement>('wt-input[name="billingTax-'+controller.taxInvalid+'"]');
   await field?.updateComplete;field?.shadowRoot?.querySelector<HTMLInputElement>('input')?.focus();
  }else if(controller.errorAction==='tax')focusRedLine(form);
 };
 const choiceLabels=venueChoiceLabels(controller.venues,c.venueTitle);
 const levels={registered:c.billingRegistered,connected:c.billingConnected,hosted:c.billingHosted};
 const backupEnd=venue?.backupEnd,confirming=!!venue&&controller.backupEndConfirmation===venue;
 const backupError=backupEnd&&!backupEnd.scheduled&&!confirming&&controller.errorAction==='backup'&&controller.error&&controller.error!=='billingBackupProof'?c[controller.error]:'';
 const timestamp=(value:string)=>html`<time datetime=${value}>${formatDateTime(value,app.locale,'UTC')} UTC</time>`;
 const end=venue?.trial?new Date(venue.trial.endsOn+'T00:00:00Z'):undefined;
 if(end)end.setUTCDate(end.getUTCDate()-1);
 const price=venue&&(venue.canStartTrial||venue.trial)?venue.connectedPrice:undefined;
 const monthlyPrice=monthlyPriceText(app,price);
 return html`<section id="connected-trial" aria-label=${c.billingTitle}><h2>${c.billingTitle}</h2><p>${c.billingIntro}</p>
  ${controller.error==='billingBackupProof'?html`<p role="status">${c.billingBackupProof}</p>`:nothing}${permissionActions(app,controller.error)}
  ${controller.venues.length>1?html`<div class="business-choice"><label for="billing-venue">${c.billingVenue}</label><select id="billing-venue" ?disabled=${controller.pending} @change=${(event:Event)=>controller.select((event.target as HTMLSelectElement).value)}>${controller.venues.map((item,index)=>html`<option value=${item.venueId} .selected=${item.venueId===controller.selected}>${choiceLabels[index]}</option>`)}</select></div>`:nothing}
  ${venue?html`<dl><dt>${c.billingVenue}</dt><dd class="venue-id">${venue.venueName??venue.venueId}</dd><dt>${c.billingLevel}</dt><dd>${levels[venue.level]}</dd>
    ${end?html`<dt>${c.billingLastDay}</dt><dd><time datetime=${end.toISOString().slice(0,10)}>${formatDate(end,app.locale,'UTC')}</time></dd>`:nothing}</dl>
   ${monthlyPrice?html`<p>${monthlyPrice}</p>`:nothing}
   ${price&&price.netCents>0?html`<p>${c.billingFirstCharge}</p>`:nothing}
   ${!venue.canStartTrial&&!venue.trial?html`<p>${c.billingIneligible}</p>`:nothing}`:controller.loaded?html`<p>${c.billingEmpty}</p>`:nothing}
  <wt-form-actions class="in-place" .stacked=${app.phoneLayout.matches&&!!venue?.canStartTrial} .error=${trialError||(controller.error&&!methodError&&!taxError&&!backupError&&controller.error!=='billingBackupProof'?c[controller.error]:'')}>
   <wt-button slot="start" .disabled=${disabled} @click=${()=>runAction(controller.load())}>${c.billingRefresh}</wt-button>
   ${venue?.canStartTrial?html`
    <wt-button id="connected-trial-start" .disabled=${disabled} .loading=${controller.pending} @click=${async()=>{
     await runAction(controller.start());
     if(app.installations.loaded&&controller.venues.some(v=>v.venueId===venue.venueId&&v.trial))void app.installations.load();
    }}>${c.billingStart}</wt-button>
   `:nothing}
  </wt-form-actions>
  ${venue&&backupEnd?(backupEnd.scheduled||confirming?html`<section aria-labelledby="billing-backup-confirm">
   <h3 id="billing-backup-confirm" tabindex="-1">${backupEnd.scheduled?c.billingBackupScheduled:c.billingBackupSchedule}</h3>
   <dl><dt>${c.billingBackupCutoff}</dt><dd>${timestamp(backupEnd.effectiveEndAt)}</dd>
    <dt>${c.billingBackupDeadline}</dt><dd>${timestamp(backupEnd.deadlineAt)}</dd></dl>
   ${confirming?html`<p>${c.billingBackupFixed}</p><div class="factor-actions">
    <wt-button .disabled=${disabled} @click=${()=>runAction(controller.confirmBackupEnd(venue,()=>app.actionProof.load()))}>${c.billingBackupConfirm}</wt-button>
    <wt-button @click=${()=>{controller.cancelBackupEnd();app.root.querySelector<HTMLElement>('#billing-backup-open')?.shadowRoot?.querySelector('button')?.focus();}}>${c.billingBackupCancel}</wt-button>
   </div>`:nothing}
  </section>`:html`<wt-form-actions class="in-place" .error=${controller.error==='billingBackupEnrollment'?enrollmentError(app):backupError}>
    <wt-button id="billing-backup-open" .disabled=${disabled||app.actionProof.pending} @click=${()=>runAction(app.prepareBackupEnd())}>${c.billingBackupSchedule}</wt-button>
   </wt-form-actions>`):nothing}
  ${draft?html`<form id="billing-tax-form" method="post" action="/api/account/billing/tax/save" aria-labelledby="billing-tax-title"
    @submit=${(event:SubmitEvent)=>{event.preventDefault();void saveTax(event.currentTarget as HTMLFormElement);}}>
   <h3 id="billing-tax-title">${c.billingTaxTitle}</h3><p>${c.billingTaxIntro}</p><p class="help">${c.billingTaxLimits}</p>
   ${([
    ['legalName',c.billingTaxName,c.billingTaxNameHint,200,'organization'],
    ['address',c.billingTaxAddress,c.billingTaxAddressHint,600,'billing address-line1'],
    ['taxNumber',c.billingTaxNumber,c.billingTaxNumberHint,32,'off']
   ] as const).map(([field,label,hint,limit,autocomplete])=>html`<wt-input name=${'billingTax-'+field} .label=${label} .hint=${hint} .value=${draft[field]}
     .required=${true} .maxlength=${limit} .autocomplete=${autocomplete} .spellcheck=${field!=='taxNumber'} .autocorrect=${field!=='taxNumber'} .autocapitalize=${field==='taxNumber'?'none':''} .disabled=${disabled}
     .error=${controller.taxInvalid===field?c.billingTaxFieldInvalid.replace('{limit}',String(limit)):''}
     @wt-change=${(event:CustomEvent<{value:string}>)=>controller.editTax(field,event.detail.value)}
     @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector('#billing-tax-save'))}></wt-input>`)}
   <wt-form-actions class="in-place" .error=${taxError}>
    <wt-button id="billing-tax-save" .disabled=${disabled} .loading=${controller.pending}
      @click=${()=>app.root.querySelector<HTMLFormElement>('#billing-tax-form')?.requestSubmit()}>${c.billingTaxSave}</wt-button>
   </wt-form-actions>
   ${controller.taxSaved?html`<p role="status">${c.billingTaxSaved}</p>`:nothing}
  </form>`:nothing}
  ${venue?.paymentMethods?html`<section class="billing-methods" aria-label=${c.billingMethodsTitle}><h3>${c.billingMethodsTitle}</h3>
   <p>${c.billingMethodsIntro}</p><p>${c.billingSelectedMethod} ${venue.paymentMethods.selected==='card'?c.billingMethodCard:venue.paymentMethods.selected==='direct_debit'?c.billingMethodDebit:c.billingMethodNone}</p>
   <wt-form-actions class="in-place" .error=${controller.errorAction==='verify'?'':controller.error==='pairEnrollment'?enrollmentError(app):methodFailure}>
   <div class="factor-actions">${(['card','direct_debit'] as const).map(kind=>html`
    <wt-button .disabled=${disabled} .loading=${app.action?.request.name==='payment-'+kind&&app.action.hidden}
     @click=${(event:Event)=>app.startPaymentMethod(kind,event.currentTarget as HTMLElement)}>${kind==='card'?c.billingAddCard:c.billingAddDebit}</wt-button>`)}</div>
   </wt-form-actions>
   ${(controller.methodState??venue.paymentMethods.setup?.state)==='pending'?html`<p role="status">${c.billingMethodPending}</p>`:nothing}
   ${(controller.methodState??venue.paymentMethods.setup?.state)==='failed'?html`<p role="status">${c.billingMethodFailed}</p>`:nothing}
   ${(controller.methodState??venue.paymentMethods.setup?.state)==='verified'?html`<p role="status">${c.billingMethodVerified}</p>`:nothing}
   ${controller.methodCheckout?html`
    <p>${c.billingMethodCardConsent}</p>
    <billing-card .checkoutId=${controller.methodCheckout} .locale=${app.locale} @method-result=${()=>{void controller.verifyMethod();}} @widget-unavailable=${()=>{controller.error='billingMethodUncertain';app.draw();}}></billing-card>`:nothing}
   <wt-form-actions class="in-place" .error=${controller.errorAction==='verify'?methodFailure:''}>
    <wt-button .disabled=${disabled} @click=${()=>runAction(controller.verifyMethod())}>${c.billingMethodRefresh}</wt-button>
   </wt-form-actions>
  </section>`:nothing}
 </section>`;
}
