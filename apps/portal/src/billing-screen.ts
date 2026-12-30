import './billing-card.ts';
import type {BillingCard} from './billing-card.ts';
import {html,nothing,type LitElement} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {firstReadNotice,keptRead,listReadShapes} from '@waitron-io/ui-core/first-read-notice';
import {detailListStyles,detailRow} from '@waitron-io/ui-core';
import type {PortalApp} from './app.ts';
import {venueChoiceLabels} from './venue-choice-labels.ts';
import {permissionActions} from './permission-actions.ts';
import {enrollmentError,focusRedLine} from './page-parts.ts';
import {formatDate} from './dates.ts';

document.adoptedStyleSheets.push(detailListStyles.styleSheet!);

function monthlyPriceText(app:PortalApp,price:import('./billing-types.ts').BillingVenue['connectedPrice']){
 const c=app.copy;
 let monthlyPrice:string|undefined;
 if(price){
  const euros=new Intl.NumberFormat(app.locale==='en'?'en-GB':'es-ES',{style:'currency',currency:price.currency});
  monthlyPrice=c.billingMonthlyPrice.replace('{net}',euros.format(price.netCents/100)).replace('{total}',euros.format(price.grossCents/100));
 }
 return monthlyPrice;
}

function focusBillingError(app:PortalApp){
 const active=document.activeElement;
 if(app.accountPage!=='billing'||active&&active!==document.body&&!active.closest('.restaurant-title,.first-read-notice,#connected-trial-start'))return;
 const notice=app.root.querySelector<HTMLElement>('.first-read-notice [role="alert"],.history-denied');
 if(notice){notice.tabIndex=-1;notice.focus();return;}
 const panel=app.root.querySelector<HTMLElement>('#connected-trial');
 if(panel)focusRedLine(panel);
}

export function billingRefresh(app:PortalApp){
 const controller=app.billing;
 return controller.loaded?html`<wt-button shape="round" icon="menu-retry" aria-label=${app.copy.refreshSentReports}
  .loading=${controller.pending} .disabled=${controller.checkingMethod||!!controller.waiting||app.pending}
  @click=${async()=>{await controller.load();focusBillingError(app);}}></wt-button>`:nothing;
}

export function billingScreen(app:PortalApp){
 const controller=app.billing,c=app.copy,venue=controller.venue,disabled=controller.busy||!!controller.waiting;
 if(controller.readFailure==='denied')return html`<wt-card>
  <p role="alert" class="history-denied">${c.billingDenied}</p>${permissionActions(app,'permissionBusiness')}</wt-card>`;
 const failed=!!controller.readFailure||!controller.loaded&&!controller.pending&&(controller.loadAttempted||!app.routeEntrySessionPending);
 const copy={waiting:c.historyWaiting,retry:c.historyRetry,unreachable:c.historyOffline};
 const failure=controller.error==='limited'?c.limited
  :controller.error&&controller.error!=='unavailable'?c[controller.error]:c.billingReadUnavailable;
 const notice=failed?firstReadNotice(controller.readFailure==='offline'?'unreachable':{failed:typeof failure==='string'?failure:c.billingReadUnavailable},
  copy,disabled||app.pending?undefined:async()=>{await controller.load();focusBillingError(app);},!controller.loaded):nothing;
 if(!controller.loaded){
  if(failed)return notice;
  const stage=controller.firstRead;
  return stage==='quiet'?nothing:html`<div class="first-content-read">${listReadShapes()}${stage==='waiting'?firstReadNotice(stage,copy):nothing}</div>`;
 }
 if(!venue)return keptRead(notice,html`<wt-card><div class="history-empty billing-empty">
  <p>${c.billingEmpty}</p>
  <a href="/account/venues" @click=${(event:MouseEvent)=>app.follow(event,'/account/venues')}>${c.venues}</a>
 </div></wt-card>`);
 const choiceLabels=venueChoiceLabels(controller.venues,c.venueTitle);
 const levels={registered:c.billingRegistered,connected:c.billingConnected,hosted:c.billingHosted};
 const trial=venue.level==='connected'?venue.trial:null;
 const end=trial?new Date(trial.endsOn+'T00:00:00Z'):undefined;
 if(end)end.setUTCDate(end.getUTCDate()-1);
 const price=!venue.lastTrialWeek&&(venue.canStartTrial||trial)?venue.connectedPrice:undefined;
 const monthlyPrice=monthlyPriceText(app,price);
 const error=['tax','start','verify'].includes(controller.errorAction??'')?undefined:controller.error;
 const message=error==='billingChanged'||error==='billingUncertain'?c.requestFailed:error?c[error]:'';
 const choice=html`
  <div class="billing-venue">
  ${controller.venues.length>1?html`<div class="business-choice"><label for="billing-venue">${c.billingVenue}</label><select id="billing-venue" ?disabled=${controller.pending} @change=${async(event:Event)=>{
   const chooser=event.target as HTMLSelectElement,focused=chooser===document.activeElement;
   controller.select(chooser.value);
   if(failed){
    await controller.load();
    if(focused&&document.activeElement===document.body)chooser.focus();
   }
  }}>${controller.venues.map((item,index)=>html`<option value=${item.venueId} .selected=${item.venueId===controller.selected}>${choiceLabels[index]}</option>`)}</select></div>`
   :venue?.venueName?html`<strong>${venue.venueName}</strong>`:nothing}
  </div>`;
 const content=html`<wt-card><section id="connected-trial" aria-label=${c.billingTitle}>
  <div class="billing-head"><h2>${c.billingTitle}</h2><b>${trial?c.billingOnTrial:levels[venue.level]}</b></div>
  <div class=${venue.canStartTrial?'billing-offer':''}>
   ${venue.canStartTrial?html`<p><strong>${c.billingIntro}</strong></p>`:nothing}
   ${venue.canStartTrial||venue.level==='connected'?html`<p>${c.billingIncludes}</p>`:nothing}
   ${end||monthlyPrice?html`<dl class="details">
    ${end?detailRow(c.billingLastDay,html`<time datetime=${end.toISOString().slice(0,10)}>${formatDate(end,app.locale,'UTC')}</time>`):nothing}
    ${monthlyPrice?detailRow(c.billingAfter,monthlyPrice):nothing}
   </dl>`:nothing}
   ${venue.canStartTrial?html`<p>${c.billingNoCard} ${c.billingNoCharge}</p>`
    :end&&venue.lastTrialWeek?html`<p>${c.billingLastWeek.replace('{day}',formatDate(end,app.locale,'UTC').replaceAll(' ','\u00a0'))}</p>`
    :trial?html`<p>${c.billingNoCharge}</p>`
    :venue.level==='registered'&&venue.endedTrialLastDay?html`<p>${c.billingEnded.replace('{day}',formatDate(venue.endedTrialLastDay,app.locale,'UTC').replaceAll(' ','\u00a0'))}</p>`
    :venue.level==='registered'?html`<p>${c.billingIneligible}</p>`:nothing}</div>
  ${venue.canStartTrial||(!failed&&message)?html`<wt-form-actions class="in-place" .error=${failed?'':message}>
   ${venue?.canStartTrial?html`
    <wt-button id="connected-trial-start" variant="primary" .disabled=${!!controller.waiting||failed} .loading=${controller.pending} @click=${async()=>{
     await controller.start();focusBillingError(app);
     if(app.installations.loaded&&controller.venues.some(v=>v.venueId===venue.venueId&&v.trial))void app.installations.load();
    }}>${c.billingBegin}</wt-button>
   `:nothing}
  </wt-form-actions>`:nothing}
 </section></wt-card>`;
 return html`${choice}${keptRead(notice,html`${content}${venue.planChosen&&venue.level==='connected'?html`${methodCard(app,disabled||failed)}${taxCard(app,disabled||failed)}`:nothing}`)}`;
}

function taxCard(app:PortalApp,disabled:boolean){
 const b=app.billing,c=app.copy,draft=b.taxDraft,profile=b.venue?.taxProfile;
 if(!draft||!profile)return nothing;
 const missing=!!b.taxInvalid&&Object.values(draft).some(value=>!value.trim());
 const changed=(Object.keys(draft) as (keyof typeof draft)[]).some(key=>draft[key]!== (profile[key]??''));
 const wrongNumber=b.taxInvalid==='taxNumber'&&b.error==='billingTaxInvalid';
 const error=b.errorAction==='tax'&&!wrongNumber&&b.error?c[b.error]:'';
 const save=async(form:HTMLFormElement)=>{
  await b.saveTax();
  if(b.taxInvalid){
   const field=form.querySelector<LitElement>('wt-input[name="billingTax-'+b.taxInvalid+'"]');
   await field?.updateComplete;field?.focus();
  }else if(b.errorAction==='tax')focusRedLine(form);
 };
 return html`<wt-card class="billing-tax"><wt-disclosure heading=${c.billingTaxTitle}
  .summary=${[profile.legalName,profile.taxNumber].filter(Boolean).join(' · ')} .hasError=${!!b.taxInvalid||!!error}>
  <form id="billing-tax-form" aria-label=${c.billingTaxTitle} @submit=${(event:SubmitEvent)=>{
   event.preventDefault();if(changed&&!disabled&&!missing)void save(event.currentTarget as HTMLFormElement);
  }}>
   <p>${c.billingTaxIntro}</p>
   ${([
    ['legalName',c.billingTaxName,200,'organization'],
    ['address',c.billingTaxAddress,600,'billing address-line1'],
    ['taxNumber',c.billingTaxNumber,32,'off']
   ] as const).map(([field,label,limit,autocomplete])=>html`<wt-input name=${'billingTax-'+field} .label=${label}
    .hint=${field==='taxNumber'?c.billingTaxNumberHint:''} .value=${draft[field]} .required=${true}
    .maxlength=${limit} .autocomplete=${autocomplete} .spellcheck=${field!=='taxNumber'} .disabled=${disabled}
    .invalid=${missing&&!draft[field].trim()} .error=${b.taxInvalid===field?wrongNumber?c.billingTaxWrong:c.billingTaxFieldInvalid.replace('{limit}',String(limit)):''}
    @wt-change=${(event:CustomEvent<{value:string}>)=>b.editTax(field,event.detail.value)}
    @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector('#billing-tax-save'))}></wt-input>`)}
   ${b.taxSaved?html`<p role="status">${c.billingTaxSaved}</p>`:nothing}
   <wt-form-actions class="in-place" .error=${error}>
    <wt-button id="billing-tax-save" variant=${changed?'primary':'secondary'} .disabled=${disabled||!changed||missing} .loading=${b.pending}
     @click=${()=>app.root.querySelector<HTMLFormElement>('#billing-tax-form')?.requestSubmit()}>${c.billingTaxSave}</wt-button>
   </wt-form-actions>
  </form></wt-disclosure></wt-card>`;
}

function methodCard(app:PortalApp,disabled:boolean){
 const b=app.billing,c=app.copy,methods=b.venue?.paymentMethods;
 if(!methods?.selected||!b.venue?.connectedPrice)return nothing;
 const verify=async()=>{
  await b.verifyMethod();
  const panel=app.root.querySelector<HTMLElement>('.billing-methods');
  if(panel&&(b.errorAction==='verify'||b.methodState==='failed'))focusRedLine(panel);
 };
 const card=methods.selected==='card';
 const label=(card?c.billingMethodCard:c.billingMethodDebit)+(methods.lastFour?' ··'+methods.lastFour:'');
 const error=b.error&&(b.errorAction==='start'||b.errorAction==='verify')?b.error==='pairEnrollment'?enrollmentError(app):b.error==='billingMethodUncertain'?c.requestFailed:c[b.error]
  :b.methodState==='failed'?!b.checkedCard&&methods.setup?.kind==='direct_debit'?c.billingFailedDebit:card?c.billingFailedNewCard:c.billingFailedCard:'';
 return html`<wt-card class="billing-methods"><section aria-label=${c.billingMethodsTitle}>
  <div class="billing-head"><h2>${c.billingMethodsTitle}</h2><b>${label}</b></div>
  ${b.pendingDebit?html`<p role="status" class="billing-pending"><dashboard-status-dot tone="warning"></dashboard-status-dot>
   <span>${c.billingPendingDebit} ${card?c.billingKeepsCard:c.billingKeepsDebit}</span></p>`:nothing}
  ${b.methodCheckout?html`<p>${c.billingMethodCardConsent}</p>
   <billing-card .checkoutId=${b.methodCheckout} .locale=${app.locale}
    @widget-ready=${()=>{b.cardReady=true;app.draw();}}
    @method-result=${verify}
    @widget-unavailable=${()=>{b.closeMethod();b.error='billingMethodUncertain';b.errorAction='start';app.draw();}}></billing-card>
   <wt-form-actions class="in-place" .error=${error}>
    <wt-button slot="start" .disabled=${b.pending} @click=${()=>b.closeMethod()}>${c.billingBackupCancel}</wt-button>
    <wt-button variant="primary" .disabled=${disabled||!b.cardReady} .loading=${b.pending}
     @click=${()=>b.checkedCard?verify():app.root.querySelector<BillingCard>('billing-card')?.submit()}>
     ${b.checkedCard?c.billingMethodRefresh:c.billingSaveCard}</wt-button>
   </wt-form-actions>`:html`<wt-form-actions class="in-place" .error=${error}>
    <div class="billing-ways"><wt-button .disabled=${disabled} @click=${(event:Event)=>app.startPaymentMethod('card',event.currentTarget as HTMLElement)}>
     ${card?c.billingChangeCard:c.billingAddCard}</wt-button>
    <wt-button .disabled=${disabled} @click=${(event:Event)=>app.startPaymentMethod('direct_debit',event.currentTarget as HTMLElement)}>
     ${card?c.billingAddDebit:c.billingChangeDebit}</wt-button></div>
   </wt-form-actions>`}
 </section></wt-card>`;
}
