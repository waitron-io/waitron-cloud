import {openAction} from './action-window.ts';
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

function amount(app:PortalApp,cents:number){
 return new Intl.NumberFormat(app.locale==='en'?'en-GB':'es-ES',{style:'currency',currency:'EUR'}).format(cents/100);
}

function monthlyPriceText(app:PortalApp,price:import('./billing-types.ts').BillingVenue['connectedPrice']){
 const c=app.copy;
 let monthlyPrice:string|undefined;
 if(price){
  monthlyPrice=c.billingMonthlyPrice.replace('{net}',amount(app,price.netCents)).replace('{total}',amount(app,price.grossCents));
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
 return controller.loaded&&!controller.planStep?html`<wt-button shape="round" icon="menu-retry" aria-label=${app.copy.refreshSentReports}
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
 const trial=venue.level==='connected'?venue.trial:null;
 const end=trial?new Date(trial.endsOn+'T00:00:00Z'):undefined;
 if(end)end.setUTCDate(end.getUTCDate()-1);
 const trialDay=end?detailRow(c.billingLastDay,html`<time datetime=${end.toISOString().slice(0,10)}>${formatDate(end,app.locale,'UTC')}</time>`):nothing;
 if(controller.planStep&&controller.offersPlan){
  const m=venue.paymentMethods!;
  return keptRead(notice,html`<div class="billing-venue"><strong>${venue.venueName}</strong></div>
   <wt-card class="billing-summary"><div class="billing-head"><h2>${c.billingConnected}</h2><b>${monthlyPriceText(app,venue.connectedPrice)}</b></div>
    ${m.selected?html`<dl class="details">${detailRow(c.billingMethodsTitle,(m.selected==='card'?c.billingMethodCard:c.billingMethodDebit)+(m.lastFour?' ··'+m.lastFour:''))}
     ${controller.planStep==='tax'&&end&&venue.quotedLastDay?html`${trialDay}${detailRow(c.billingPaidUntil,formatDate(venue.quotedLastDay,app.locale,'UTC'))}`:nothing}</dl>`:nothing}
   </wt-card>${controller.planStep==='method'?methodCard(app,disabled||failed):taxCard(app,disabled||failed)}`);
 }
 const choiceLabels=venueChoiceLabels(controller.venues,c.venueTitle);
 const levels={registered:c.billingRegistered,connected:c.billingConnected,hosted:c.billingHosted};
 const price=venue.stoppingOn?undefined:controller.offersPlan||venue.planChosen||!venue.lastTrialWeek&&(venue.canStartTrial||trial)?venue.connectedPrice:undefined;
 const monthlyPrice=monthlyPriceText(app,price);
 const error=controller.errorAction==='keep'&&venue.stoppingOn||['stop','tax','start','verify'].includes(controller.errorAction??'')?undefined:controller.error;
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
 const lastDay=venue.stoppedLastDay??venue.endedTrialLastDay;
 const ended=venue.level==='registered'&&lastDay?html`<p>${(venue.stoppedLastDay?c.billingStopped:c.billingEnded).replace('{day}',formatDate(lastDay,app.locale,'UTC').replaceAll(' ','\u00a0'))}</p>`:nothing;
 const paid=venue.firstPayment;
 const onPaidPlan=venue.level==='connected'&&(venue.lastPaidDay||venue.sharedLastDay||paid?.state==='succeeded');
 const planLabel=onPaidPlan?c.billingOnPaidPlan:trial?c.billingOnTrial:levels[venue.level];
 const pending=paid?.state==='pending'||venue.planChosen&&venue.level==='registered'&&venue.paymentPending;
 const unavailable=paid?.bankStep==='unavailable';
 const bank=paid?.bankStep==='unavailable'?undefined:paid?.bankStep;
 const closeBank=()=>controller.closeBank();
 const submitBank=(event:Event)=>{
  const frame=event.currentTarget as HTMLIFrameElement;
  // Only the initial blank frame submits. The bank's own navigations also fire load.
  if(!bank||!frame.isConnected)return;
  if(frame.dataset.sent){
   frame.dataset.loaded="yes";
   if(frame.contentDocument?.location.pathname==='/account/billing/bank-return')void closeBank();
   return;
  }
  frame.dataset.sent="yes";
  const form=document.createElement('form');
  const embedded=bank.mechanism.includes('iframe');
  if(!embedded)controller.rememberCardReturn();
  form.method=bank.method;form.action=bank.url;form.target=embedded?frame.name:'_self';
  for(const [name,value] of Object.entries(bank.payload)){
   const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;
   form.append(input);
  }
  document.body.append(form);
  HTMLFormElement.prototype.submit.call(form);
  form.remove();
 };
 const success=venue.planChosen&&trial&&!paid&&!controller.offersPlan?c.billingChoiceSaved
  :controller.planSaved&&venue.level==='connected'?(controller.planSaved==='payment'&&paid?.state==='succeeded'&&venue.paymentMethods?.selected==='card'?c.billingTook.replace('{total}',amount(app,paid.grossCents))+' ':'')+c.billingDone:'';
 const last=venue.stoppingOn??venue.debitLastDay??venue.sharedLastDay??venue.lastPaidDay??end;
 const trialOnly=trial&&!venue.stoppingOn&&!venue.lastPaidDay&&!venue.sharedLastDay&&!venue.debitSentOn;
 const stopping=()=>!last?'':(venue.debitSentOn?(trial?app.copy.billingStopTrialDebit:app.copy.billingStopDebit):trialOnly?app.copy.billingStopTrial:app.copy.billingStopping)
  .replace('{day}',formatDate(last,app.locale,'UTC').replaceAll(' ','\u00a0'));
 const stop=(event:Event)=>openAction(app,{
  name:'stop-plan',ask:true,proof:false,danger:true,opener:event.currentTarget as HTMLElement,
  heading:()=>app.copy.billingStopQuestion.replace('{venue}',()=>choiceLabels[controller.venues.findIndex(item=>item.venueId===venue.venueId)]??app.copy.venueTitle),
  body:()=>venue.lastPaidDay&&!venue.sharedLastDay&&!venue.debitSentOn
   ?html`<p>${app.copy.billingStopPaid.replace('{day}',formatDate(venue.lastPaidDay,app.locale,'UTC').replaceAll(' ','\u00a0'))}</p>`
   :html`${venue.debitSentOn?html`<p>${app.copy.billingOnWay.replace('{day}',formatDate(venue.debitSentOn,app.locale,'UTC').replaceAll(' ','\u00a0'))}</p>`:nothing}<p>${stopping()}</p>${trialOnly?nothing:html`<p>${app.copy.billingStopEffect}</p>`}`,
  confirm:()=>app.copy.billingStop,cancel:()=>app.copy.connectAppBack,
  valid:()=>controller.selected===venue.venueId&&!!controller.venue?.planChosen&&!controller.readFailure,
  ready:()=>!controller.busy&&!controller.waiting,after:()=>app.root.querySelector<HTMLElement>('h1'),
  run:async()=>{
   await controller.changeChoice('stop');
   return controller.error?{error:'requestFailed'}:'done';
  }
 });
 const content=html`${pending&&!(venue.debitSentOn&&venue.level==='connected')?html`<p role="status" class="billing-pending billing-done"><dashboard-status-dot tone="warning"></dashboard-status-dot><span>${c.billingPaymentPending}</span></p>`
  :success?html`<p role="status" class="billing-pending billing-done"><dashboard-status-dot tone="success"></dashboard-status-dot><span>${success}</span></p>`:nothing}
 ${bank&&controller.bankPayment===paid?html`
  <wt-modal class="action-window" open fixed-heading .heading=${c.billingConfirmPayment} @wt-close=${closeBank}>
   <div class="billing-bank">
    <iframe name="billing-confirmation" title=${c.billingConfirmPayment} @load=${submitBank}></iframe>
    ${firstReadNotice('waiting',{waiting:c.wait,retry:c.historyRetry})}
   </div>
   <wt-form-actions slot="footer"><wt-button @click=${closeBank}>${c.close}</wt-button></wt-form-actions>
  </wt-modal>`:bank?html`<div class="billing-done"><wt-button variant="primary" .disabled=${disabled||failed} @click=${()=>controller.openBank()}>${c.billingConfirmPayment}</wt-button></div>`:nothing}
 <wt-card><section id="connected-trial" aria-label=${c.billingTitle}>
  <div class="billing-head"><h2>${c.billingTitle}</h2><b>${planLabel}</b></div>
  ${ended}
  <div class=${venue.canStartTrial||controller.offersPlan&&!trial?'billing-offer':''}>
   ${controller.offersPlan&&!trial?html`<p><strong>${c.billingPaidOffer}</strong></p>`:nothing}
   ${venue.canStartTrial?html`<p><strong>${c.billingIntro}</strong></p>`:nothing}
   ${venue.stoppingOn?html`<p>${stopping()}</p>`:venue.canStartTrial||venue.level==='connected'||controller.offersPlan?html`<p>${c.billingIncludes}</p>`:nothing}
   ${end||monthlyPrice||venue.debitSentOn?html`<dl class="details">
    ${venue.debitSentOn?detailRow(c.billingPaymentSent,html`<time datetime=${venue.debitSentOn}>${formatDate(venue.debitSentOn,app.locale,'UTC')}</time>`):nothing}
    ${trialDay}
    ${venue.lastPaidDay&&!venue.stoppingOn&&!venue.sharedLastDay&&!venue.stoppedLastDay?detailRow(c.billingPaidUntil,formatDate(venue.lastPaidDay,app.locale,'UTC')):nothing}
    ${monthlyPrice?detailRow(venue.planChosen||!trial&&controller.offersPlan?c.billingPrice:c.billingAfter,monthlyPrice):nothing}
   </dl>`:nothing}
   ${venue.canStartTrial?html`<p>${c.billingNoCard} ${c.billingNoCharge}</p>`
    :venue.stoppingOn||venue.planChosen&&!controller.offersPlan?nothing:end&&venue.lastTrialWeek?html`<p>${(controller.offersPlan?c.billingWithoutPlan:c.billingLastWeek).replace('{day}',formatDate(end,app.locale,'UTC').replaceAll(' ','\u00a0'))}</p>`
    :trial?html`<p>${c.billingNoCharge}</p>`
    :venue.level==='registered'&&!venue.endedTrialLastDay?html`<p>${c.billingIneligible}</p>`:nothing}</div>
  ${venue.level==='connected'&&!controller.offersPlan&&(!pending||venue.debitSentOn)&&!venue.planChangeUnavailable&&last&&(venue.planChosen||venue.stoppingOn)?html`
   <wt-form-actions class="in-place" .error=${controller.errorAction==='keep'&&controller.error?c.requestFailed:''}>
    ${venue.stoppingOn?html`<wt-button .disabled=${disabled||failed} .loading=${controller.pending} @click=${async()=>{
     await controller.changeChoice('keep');
     if(controller.selected!==venue.venueId||app.accountPage!=='billing')return;
     if(controller.error)focusRedLine(app.root);else app.focusHeading();
    }}>${c.billingKeep}</wt-button>`
     :html`<wt-button .disabled=${disabled||failed} @click=${stop}>${c.billingStop}</wt-button>`}
   </wt-form-actions>`:nothing}
  ${controller.offersPlan?html`<wt-form-actions class="in-place" .error=${paid?.state==='failed'?(venue.planEnded?c.billingPlanEnded:c.billingNotPaid):''}><wt-button variant="primary" .disabled=${disabled||failed} @click=${()=>app.openPlan()}>${c.billingMove}</wt-button></wt-form-actions>`:nothing}
  ${venue.canStartTrial||(!failed&&message)?html`<wt-form-actions class="in-place" .error=${failed?'':message}>
   ${venue?.canStartTrial?html`
    <wt-button id="connected-trial-start" variant="primary" .disabled=${!!controller.waiting||failed} .loading=${controller.pending} @click=${async()=>{
     await controller.start();focusBillingError(app);
     if(app.installations.loaded&&controller.venues.some(v=>v.venueId===venue.venueId&&v.trial))void app.installations.load();
    }}>${c.billingBegin}</wt-button>
   `:nothing}
  </wt-form-actions>`:nothing}
  ${unavailable?html`<wt-form-actions class="in-place" .error=${c.requestFailed}></wt-form-actions>`:nothing}
 </section></wt-card>`;
 return html`${choice}${keptRead(notice,html`${content}${(venue.planChosen||venue.stoppingOn)&&venue.level==='connected'&&!controller.offersPlan&&(!pending||venue.debitSentOn)?html`${methodCard(app,disabled||failed)}${taxCard(app,disabled||failed)}`:nothing}`)}`;
}

function taxCard(app:PortalApp,disabled:boolean){
 const b=app.billing,c=app.copy,draft=b.taxDraft,profile=b.venue?.taxProfile;
 if(!draft||!profile)return nothing;
 const missing=!!b.taxInvalid&&Object.values(draft).some(value=>!value.trim());
 const changed=(Object.keys(draft) as (keyof typeof draft)[]).some(key=>draft[key]!== (profile[key]??''));
 const wrongNumber=b.taxInvalid==='taxNumber'&&(b.error==='billingTaxInvalid'||b.error==='billingDuplicateTax');
 const step=b.planStep==='tax';
 const error=b.errorAction==='plan'?b.error==='billingNotPaid'||b.error==='billingAmountChanged'?c[b.error]:c.requestFailed:b.errorAction==='tax'&&!wrongNumber&&b.error?c[b.error]:'';
 const save=async(form:HTMLFormElement)=>{
  if(step)await b.startPlan();else await b.saveTax();
  if(b.planSaved){app.focusHeading();return;}
  if(b.taxInvalid){
   const field=form.querySelector<LitElement>('wt-input[name="billingTax-'+b.taxInvalid+'"]');
   await field?.updateComplete;field?.focus();
  }else if(b.errorAction==='tax'||b.errorAction==='plan')focusRedLine(form);
 };
 const form=html`  <form id="billing-tax-form" aria-label=${c.billingTaxTitle} @submit=${(event:SubmitEvent)=>{
   event.preventDefault();if((step||changed)&&!disabled&&!missing)void save(event.currentTarget as HTMLFormElement);
  }}>
   ${step?html`<div class="billing-head"><h2>${c.billingTaxTitle}</h2><span class="billing-step">${c.billingStep.replace('{n}','2')}</span></div>`:nothing}
   <p>${c.billingTaxIntro}</p>
   ${([
    ['legalName',c.billingTaxName,200,'organization'],
    ['address',c.billingTaxAddress,600,'billing address-line1'],
    ['taxNumber',c.billingTaxNumber,32,'off']
   ] as const).map(([field,label,limit,autocomplete])=>html`<wt-input name=${'billingTax-'+field} .label=${label}
    .hint=${field==='taxNumber'?c.billingTaxNumberHint:''} .value=${draft[field]} .required=${true}
    .maxlength=${limit} .autocomplete=${autocomplete} .spellcheck=${field!=='taxNumber'} .disabled=${disabled}
    .invalid=${missing&&!draft[field].trim()} .error=${b.taxInvalid===field&&draft[field].trim()?wrongNumber?(b.error==='billingDuplicateTax'?c.billingDuplicateTax:c.billingTaxWrong):c.billingTaxFieldInvalid.replace('{limit}',String(limit)):''}
    @wt-change=${(event:CustomEvent<{value:string}>)=>b.editTax(field,event.detail.value)}
    @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector('#billing-tax-save'))}></wt-input>`)}
   ${!step&&b.taxSaved?html`<p role="status">${c.billingTaxSaved}</p>`:nothing}
   <wt-form-actions class="in-place" .error=${error}>
    ${step?html`<wt-button slot="start" .disabled=${disabled} @click=${()=>{b.planStep='method';b.error=undefined;app.draw();app.focusHeading();}}>${c.connectAppBack}</wt-button>`:nothing}
    <wt-button id="billing-tax-save" variant=${step||changed?'primary':'secondary'} .disabled=${disabled||(!step&&!changed)||missing} .loading=${b.pending}
     @click=${()=>app.root.querySelector<HTMLFormElement>('#billing-tax-form')?.requestSubmit()}>${step?b.venue?.dueNowCents?c.billingPay.replace('{total}',amount(app,b.venue.dueNowCents)):c.billingChoose:c.billingTaxSave}</wt-button>
   </wt-form-actions>
  </form>`;
 if(step)return html`<wt-card class="billing-tax">${form}</wt-card>`;
 return html`<wt-card class="billing-tax"><wt-disclosure heading=${c.billingTaxTitle}
  .summary=${[profile.legalName,profile.taxNumber].filter(Boolean).join(' · ')} .hasError=${!!b.taxInvalid||!!error}>
  ${form}</wt-disclosure></wt-card>`;
}

function methodCard(app:PortalApp,disabled:boolean){
 const b=app.billing,c=app.copy,methods=b.venue?.paymentMethods;
 const step=b.planStep==='method';
 if(!methods||(!step&&!methods.selected)||!b.venue?.connectedPrice)return nothing;
 const verify=async()=>{
  await b.verifyMethod();
  if(step&&b.planStep==='tax')app.focusHeading();
  const panel=app.root.querySelector<HTMLElement>('.billing-methods');
  if(panel&&(b.errorAction==='verify'||b.methodState==='failed'))focusRedLine(panel);
 };
 const close=async(kind:'card'|'debit')=>{
  b.closeMethod();
  const opener=app.root.querySelector<LitElement>(kind==='card'?'.billing-answers wt-button, .billing-ways wt-button':'.billing-answers wt-button:last-child');
  await opener?.updateComplete;opener?.focus();
 };
 const card=methods.selected==='card';
 const label=(card?c.billingMethodCard:c.billingMethodDebit)+(methods.lastFour?' ··'+methods.lastFour:'');
 const unchecked=b.errorAction==='verify'&&b.error==='billingMethodUncertain'&&!b.methodCheckout&&methods.setup?.kind==='direct_debit';
 const retry=unchecked?firstReadNotice({failed:c.billingCheckDebit},{waiting:c.historyWaiting,retry:c.historyRetry,unreachable:c.historyOffline},disabled?undefined:verify,true):nothing;
 const error=unchecked?'':b.error&&(b.errorAction==='start'||b.errorAction==='verify')?b.error==='pairEnrollment'?enrollmentError(app):b.error==='billingMethodUncertain'?c.requestFailed:c[b.error]
  :b.methodState==='failed'?c[b.failedMethod]:'';
 return html`<wt-card class="billing-methods"><section aria-label=${c.billingMethodsTitle}>
  <div class="billing-head"><h2>${c.billingMethodsTitle}</h2>${step?html`<span class="billing-step">${c.billingStep.replace('{n}','1')}</span>`:html`<b>${label}</b>`}</div>
  ${b.methodCheckout&&b.checkedCard&&b.methodState==='pending'&&!error?html`<p role="status" class="billing-pending"><dashboard-status-dot tone="warning"></dashboard-status-dot>
   <span>${c.billingPendingCard}</span></p>`:nothing}
  ${b.pendingDebit&&!unchecked?html`<p role="status" class="billing-pending"><dashboard-status-dot tone="warning"></dashboard-status-dot>
   <span>${c.billingPendingDebit} ${step?c.billingDebitReturn:methods.selected?card?c.billingKeepsCard:c.billingKeepsDebit:''}</span></p>`:nothing}
  ${b.methodCheckout?html`<p>${c.billingMethodCardConsent}</p>
   <billing-card .checkoutId=${b.methodCheckout} .locale=${app.locale}
    @widget-ready=${()=>{b.cardReady=true;app.draw();}}
    @method-result=${verify}
    @widget-unavailable=${()=>{b.closeMethod();b.error='billingMethodUncertain';b.errorAction='start';app.draw();}}></billing-card>
   <wt-form-actions class="in-place" .error=${error}>
    <wt-button slot="start" .disabled=${b.pending} @click=${()=>close('card')}>${step?c.connectAppBack:c.billingBackupCancel}</wt-button>
    <wt-button variant="primary" .disabled=${disabled||!b.cardReady} .loading=${b.pending}
     @click=${()=>b.checkedCard?verify():app.root.querySelector<BillingCard>('billing-card')?.submit()}>
     ${b.checkedCard?c.billingMethodRefresh:c.billingSaveCard}</wt-button>
   </wt-form-actions>`:step&&b.pendingDebit&&!unchecked?html`
    <wt-form-actions class="in-place" .error=${error}>
     <wt-button slot="start" .disabled=${disabled} @click=${()=>close('debit')}>${c.connectAppBack}</wt-button>
     <wt-button variant="primary" .disabled=${disabled} @click=${verify}>${c.billingMethodRefresh}</wt-button>
    </wt-form-actions>`:step?html`
    ${!methods.selected?html`<p>${c.billingHow}</p><p class="help">${c.billingStripe}</p>`:nothing}
    <div class="billing-answers">
     ${(['card','direct_debit'] as const).map(kind=>html`<wt-button .disabled=${disabled} @click=${(event:Event)=>app.startPaymentMethod(kind,event.currentTarget as HTMLElement)}>
      ${kind==='card'?card?c.billingChangeCard:methods.selected?c.billingAddCard:c.billingMethodCard:card?c.billingAddDebit:methods.selected?c.billingChangeDebit:c.billingMethodDebit}</wt-button>`)}
    </div>${retry}
    <wt-form-actions class="in-place" .error=${error}>
     <wt-button slot="start" .disabled=${disabled} @click=${()=>{if(history.state?.fromBilling)history.back();else{app.closePlan();b.closeMethod();app.focusHeading();}}}>${c.connectAppBack}</wt-button>
     ${methods.selected?html`<wt-button variant="primary" .disabled=${disabled} @click=${()=>{b.planStep='tax';b.error=undefined;app.draw();app.focusHeading();}}>${c.continue}</wt-button>`:nothing}
    </wt-form-actions>`:html`${retry}<wt-form-actions class="in-place" .error=${error}>
    <div class="billing-ways"><wt-button .disabled=${disabled} @click=${(event:Event)=>app.startPaymentMethod('card',event.currentTarget as HTMLElement)}>
     ${card?c.billingChangeCard:c.billingAddCard}</wt-button>
    <wt-button .disabled=${disabled} @click=${(event:Event)=>app.startPaymentMethod('direct_debit',event.currentTarget as HTMLElement)}>
     ${card?c.billingAddDebit:c.billingChangeDebit}</wt-button></div>
   </wt-form-actions>`}
 </section></wt-card>`;
}
