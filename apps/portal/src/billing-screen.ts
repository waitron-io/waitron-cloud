import {html,nothing} from 'lit';
import {firstReadNotice,keptRead,listReadShapes} from '@waitron-io/ui-core/first-read-notice';
import {detailListStyles,detailRow} from '@waitron-io/ui-core';
import type {PortalApp} from './app.ts';
import {venueChoiceLabels} from './venue-choice-labels.ts';
import {permissionActions} from './permission-actions.ts';
import {focusRedLine} from './page-parts.ts';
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
 const notice=app.root.querySelector<HTMLElement>('.first-read-notice [role="alert"],.history-denied');
 if(notice){notice.tabIndex=-1;notice.focus();return;}
 const panel=app.root.querySelector<HTMLElement>('#connected-trial');
 if(panel)focusRedLine(panel);
}

export function billingRefresh(app:PortalApp){
 const controller=app.billing;
 return controller.loaded?html`<wt-button shape="round" icon="menu-retry" aria-label=${app.copy.refreshSentReports}
  .disabled=${controller.pending||!!controller.waiting||app.pending}
  @click=${async()=>{await controller.load();focusBillingError(app);}}></wt-button>`:nothing;
}

export function billingScreen(app:PortalApp){
 const controller=app.billing,c=app.copy,venue=controller.venue,disabled=controller.pending||!!controller.waiting;
 if(controller.readFailure==='denied'||controller.error==='permissionBusiness')return html`<wt-card>
  <p role="alert" class="history-denied">${c.billingDenied}</p>${permissionActions(app,'permissionBusiness')}</wt-card>`;
 const failed=controller.readFailure!==undefined;
 const copy={waiting:c.historyWaiting,retry:c.historyRetry,unreachable:c.historyOffline};
 const notice=failed?firstReadNotice(controller.readFailure==='offline'?'unreachable':{failed:c.billingReadUnavailable},
  copy,
  disabled||app.pending?undefined:async()=>{await controller.load();focusBillingError(app);},!controller.loaded):nothing;
 if(failed&&!controller.loaded)return notice;
 const retry=controller.loaded?nothing:html`<wt-button .disabled=${disabled} @click=${() => {void controller.load();}}>${c.retry}</wt-button>`;
 if (!controller.loaded && !controller.error) {
  if(controller.pending){
   const stage=controller.firstRead;
   return stage==='quiet'?nothing:html`<div class="first-content-read">${listReadShapes()}${stage==='waiting'?firstReadNotice(stage,copy):nothing}</div>`;
  }
  return html`${controller.loadAttempted ? html`<p role="status">${c.billingReadUnavailable}</p>` : nothing}
     ${retry}`;
 }
 if(controller.loaded&&!venue&&(!controller.error||failed))return keptRead(notice,html`<wt-card><div class="history-empty">
  <p>${c.billingEmpty}</p>
  <a href="/account/venues" @click=${(event:MouseEvent)=>app.follow(event,'/account/venues')}>${c.venues}</a>
 </div></wt-card>`);
 const choiceLabels=venueChoiceLabels(controller.venues,c.venueTitle);
 const levels={registered:c.billingRegistered,connected:c.billingConnected,hosted:c.billingHosted};
 const end=venue?.trial?new Date(venue.trial.endsOn+'T00:00:00Z'):undefined;
 if(end)end.setUTCDate(end.getUTCDate()-1);
 const price=venue&&(venue.canStartTrial||venue.trial)?venue.connectedPrice:undefined;
 const monthlyPrice=monthlyPriceText(app,price);
 const error=controller.error;
 const message=error==='billingChanged'||error==='billingUncertain'?c.requestFailed:error?c[error]:'';
 const content=html`
  <div class="billing-venue">
  ${controller.venues.length>1?html`<div class="business-choice"><label for="billing-venue">${c.billingVenue}</label><select id="billing-venue" ?disabled=${controller.pending||failed} @change=${(event:Event)=>controller.select((event.target as HTMLSelectElement).value)}>${controller.venues.map((item,index)=>html`<option value=${item.venueId} .selected=${item.venueId===controller.selected}>${choiceLabels[index]}</option>`)}</select></div>`
   :venue?.venueName?html`<strong>${venue.venueName}</strong>`:nothing}
  </div>
  <wt-card><section id="connected-trial" aria-label=${c.billingTitle}>
  <div class="billing-head"><h2>${c.billingTitle}</h2>${venue?html`<b>${venue.trial?c.billingOnTrial:levels[venue.level]}</b>`:nothing}</div>
  ${venue?html`<div class=${venue.canStartTrial?'billing-offer':''}>
   ${venue.canStartTrial?html`<p><strong>${c.billingIntro}</strong></p>`:nothing}
   ${venue.canStartTrial||venue.trial?html`<p>${c.billingIncludes}</p>`:nothing}
   ${end||monthlyPrice?html`<dl class="details">
    ${end?detailRow(c.billingLastDay,html`<time datetime=${end.toISOString().slice(0,10)}>${formatDate(end,app.locale,'UTC')}</time>`):nothing}
    ${monthlyPrice?detailRow(c.billingAfter,monthlyPrice):nothing}
   </dl>`:nothing}
   ${venue.canStartTrial?html`<p>${c.billingNoCard} ${c.billingNoCharge}</p>`
    :venue.trial?html`<p>${c.billingNoCharge}</p>`
    :venue.level==='registered'&&venue.endedTrialLastDay?html`<p>${c.billingEnded.replace('{day}',formatDate(venue.endedTrialLastDay,app.locale,'UTC'))}</p>`
    :venue.level==='registered'?html`<p>${c.billingIneligible}</p>`:nothing}</div>`:nothing}
  ${!controller.loaded||venue?.canStartTrial||message?html`<wt-form-actions class="in-place" .error=${failed?'':message}>
   ${retry}
   ${venue?.canStartTrial?html`
    <wt-button id="connected-trial-start" variant="primary" .disabled=${disabled||failed} .loading=${controller.pending} @click=${async()=>{
     await controller.start();focusBillingError(app);
     if(app.installations.loaded&&controller.venues.some(v=>v.venueId===venue.venueId&&v.trial))void app.installations.load();
    }}>${c.billingBegin}</wt-button>
   `:nothing}
  </wt-form-actions>`:nothing}
 </section></wt-card>`;
 return keptRead(notice,content);
}
