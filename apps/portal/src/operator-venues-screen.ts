import {html,nothing} from 'lit';
import {live} from 'lit/directives/live.js';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {PortalApp} from './app.ts';
import type {FeatureRequestText} from './api.ts';
import {formatDateTime} from './dates.ts';
import type {Copy} from './locale.ts';
import {featureCommentList,featureCommentsButton,featureRequestItems} from './country-feature-requests-screen.ts';
import {accountActionProofScreen} from './account-action-proof-screen.ts';

function hideFeatureText(app:PortalApp,entry:FeatureRequestText,disabled:boolean,commentId?:string){
 const c=app.copy,controller=app.operatorVenues;
 const key=commentId?`comment-${commentId}`:`feature-${entry.id}`;
 const hideId=`hide-${key}`,cancelId=`cancel-${key}`,confirmId=`confirm-${key}`,helpId=`hide-help-${key}`;
 const name=commentId?c.featureCommentHide:c.featureHide;
 const confirming=commentId?controller.confirmCommentId===commentId:controller.confirmFeatureId===entry.id;
 const select=(id?:string)=>commentId?controller.confirmComment(id):controller.confirmFeature(id);
 const focus=(id:string)=>app.root.querySelector<HTMLElement>('#'+id)?.focus();
 if(confirming)return html`<div role="group" aria-label=${name} aria-describedby=${helpId}>
  <p id=${helpId}>${commentId?c.featureCommentHideHelp:c.featureHideHelp}</p>
  <wt-form-actions>
   <button class="text-button" type="button" id=${cancelId} ?disabled=${disabled}
    @click=${()=>{select();focus(hideId);}}>${c.featureHideCancel}</button>
   <button class="text-button" type="button" id=${confirmId} ?disabled=${disabled}
    @click=${()=>{void app.hideOperatorFeature(entry.id,commentId);}}>${c.featureHideConfirm}</button>
  </wt-form-actions>
 </div>`;
 return html`<button class="text-button" id=${hideId} type="button" ?disabled=${disabled}
  aria-label=${`${name} · ${entry.title}`} aria-describedby=${commentId?`feature-comment-${commentId}`:nothing} @click=${()=>{select(commentId??entry.id);focus(cancelId);}}>${name}</button>`;
}

function venueRefusal(app:PortalApp,error:keyof Copy){
 return app.copy[error==='limited'&&!app.operatorVenues.waiting?'staffHistoryFailed':error];
}

function venueSupport(app:PortalApp,ownerAccountId:string|undefined,disabled:boolean){
 const c=app.copy,{emailError,emailPending,ownerEmail,reports,reportsError}=app.operatorVenues;
 return html`${ownerAccountId?html`<section class="operator-section" aria-labelledby="operator-owner">
  <h2 id="operator-owner">${c.operatorOwnerAccount}</h2>
  <p class="help venue-id">${c.operatorAccountId} ${ownerAccountId}</p>
  ${ownerEmail?html`<p class="venue-id" id="operator-owner-email" tabindex="-1">${ownerEmail}</p>`:
   html`<wt-button variant="secondary" .disabled=${disabled} @click=${()=>{void app.revealOperatorEmail();}}>${c.operatorShowEmail}</wt-button>`}
  ${emailPending?html`<p role="status">${c.wait}</p>`:nothing}
  ${emailError?html`<p id="operator-email-refusal" role="alert" tabindex="-1">${venueRefusal(app,emailError)}</p>`:nothing}
 </section>`:nothing}
 <section class="operator-section sent-reports" aria-labelledby="operator-sent-reports">
  <h2 id="operator-sent-reports">${c.sentReports}</h2>
  ${reportsError?html`<p role="alert">${venueRefusal(app,reportsError)}</p><div class="sent-reports-actions">
   <wt-button .disabled=${disabled} @click=${()=>{void app.operatorVenues.refreshReports();}}>${c.refreshSentReports}</wt-button></div>`:
   !reports?html`<p role="status">${c.wait}</p>`:
   !reports.length?html`<p>${c.noSentReports}</p>`:html`<ul>${reports.map(report=>html`<li>
    <div><time datetime=${report.reportedAt}>${formatDateTime(report.reportedAt,app.locale)}</time> · ${report.version}</div>
    <div class="help venue-id">${c.operatorReportId} ${report.reportId}</div>
    <div class="help venue-id">${c.operatorBoxId} ${report.installationId}</div>
   </li>`)}</ul>`}
 </section>`;
}

export function operatorVenuesScreen(app:PortalApp,countryNames:Intl.DisplayNames){
 const c=app.copy,controller=app.operatorVenues,{venue,results,error}=controller;
 const actions=app.cloudActions,disabled=controller.pending||!!controller.waiting;
 const path='/operator/venues';
 const find=html`<a href=${path} @click=${(event:MouseEvent)=>app.follow(event,path)}>${c.operatorFindVenue}</a>`;
 const back=html`<nav><a href="/operator/actions" @click=${(event:MouseEvent)=>app.follow(event,'/operator/actions')}>${c.cloudActionsTitle}</a></nav>`;
 if(app.session.state.kind==='unavailable')return html`<p>${c.sessionUnavailable}</p>
  <wt-button .disabled=${!!app.session.waiting} @click=${()=>{void app.session.check();}}>${c.retry}</wt-button>`;
 if(!actions.view?.operatorVenues)return html`
  ${actions.error?html`<p role="alert">${c[actions.error]}</p>
   <wt-button .disabled=${!!actions.waiting} @click=${()=>{void app.loadOperatorVenues();}}>${c.retry}</wt-button>`:
   html`<p>${actions.view?c.operatorVenueDemoOnly:c.checking}</p>`}${back}`;
 if(app.link.invalid)return html`<p role="alert">${c.linkUnavailable}</p>${find}`;
 const country=actions.view.operatorCountry;
 const context=country?html`<p class="help operator-country">${countryNames.of(country)}</p>`:nothing;
 const notice=error?html`<p role="alert">${app.link.operatorVenueId?venueRefusal(app,error):c[error]}</p>`:nothing;
 if(app.link.operatorVenueId){
  const id=app.link.operatorVenueId;
  return html`${context}${notice}${venue?html`
    <p class="help venue-id">${c.operatorVenueId} ${venue.id}</p>
    <p role="status">${venue.stopped?c.operatorSuggestionsStopped:c.operatorSuggestionsAllowed}</p>
    <wt-button id="operator-venue-switch" .disabled=${disabled||app.actionProof.pending} @click=${()=>{void app.setOperatorVenue(venue);}}>
     ${venue.stopped?c.operatorAllowSuggestions:c.operatorStopSuggestions}</wt-button>
    ${venue.paidPause?html`
      <p>${venue.paidPause.operatorRequired?c.operatorPaidMailRepeat:c.operatorPaidMailPaused}</p>
      <wt-button id="operator-paid-mail-resume" .disabled=${disabled||app.actionProof.pending}
        @click=${()=>{void app.resumeOperatorPaidMail(venue);}}>${c.operatorResumePaidMail}</wt-button>`:nothing}
    <p role="status" id="operator-paid-mail-status" tabindex="-1">${controller.resumedPaidMail?c.operatorPaidMailResumed:''}</p>
    ${app.actionProof.loaded&&!app.actionProof.status?.freshUntil?accountActionProofScreen(app,2):nothing}
    ${venueSupport(app,venue.ownerAccountId,disabled)}`:
   controller.pending||!error?html`<wt-spinner .label=${c.checking}></wt-spinner>`:
    html`<wt-button .disabled=${disabled} @click=${()=>{void controller.read(id);}}>${c.retry}</wt-button>`}
   <nav>${find}</nav>`;
 }
 const search=(event:SubmitEvent)=>{
  event.preventDefault();event.stopPropagation();
  void controller.search(controller.query);
 };
 const count=results?.venues.length??0;
 return html`${context}<search><form id="operator-venue-search" class="business-choice" method="post" action="/api/account/operator/venues/read" @submit=${search}
  @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector('#operator-venue-submit'))}>
  <wt-input type="search" variant="outlined" name="query" .label=${c.operatorVenueName} .placeholder=${c.operatorVenueName}
   .value=${live(controller.query)} .autocomplete=${'off'} .clearLabel=${c.operatorClearSearch} .helpText=${c.operatorVenueSearchHint}
   @wt-change=${(event:CustomEvent<{value:string}>)=>{controller.query=event.detail.value;}}></wt-input>
  <wt-button id="operator-venue-submit" .disabled=${disabled} @click=${(event:MouseEvent)=>(event.currentTarget as HTMLElement).closest('form')?.requestSubmit()}>
   ${c.operatorVenueSearch}</wt-button>
 </form></search>
 ${notice}<p role="status">${!results?'':results.tooMany?c.operatorVenueNarrow:count?
  c.operatorVenuesFound.replace('{count}',String(count)):c.operatorVenuesEmpty}</p>
 ${count?html`<ul>${results!.venues.map(row=>html`<li class="venue-id"><a href=${`${path}#venue=${row.id}&lang=${app.locale}`}
  @click=${(event:MouseEvent)=>{void app.openOperatorVenue(event,row);}}>${row.name}
  ${results!.venues.filter(other=>other.name===row.name).length>1?html`<small>${row.id}</small>`:nothing}</a></li>`)}</ul>`:nothing}
 ${actions.view.operatorFeatureRequests?(controller.featureRequests===undefined?html`<wt-button .disabled=${disabled}
  @click=${async()=>{
   await controller.loadFeatures();
   app.root.querySelector<HTMLElement>('#operator-feature-requests')?.focus();
  }}>${c.countryFeatureRequests}</wt-button>`:html`<section class="country-feature-requests" aria-labelledby="operator-feature-requests">
  <h2 id="operator-feature-requests" tabindex="-1">${c.countryFeatureRequests}</h2>
  ${controller.featureRequests.length?featureRequestItems(controller.featureRequests,true,entry=>{
   const panel=controller.comments?.requestId===entry.id?controller.comments:undefined;
   const busy=disabled||app.actionProof.pending;
   return html`${hideFeatureText(app,entry,busy)}
    ${featureCommentsButton(app,entry,!!panel,busy,()=>{void controller.openComments(entry.id);})}
    <div id=${`comments-${entry.id}`} ?hidden=${!panel}>
     ${panel?featureCommentList(app,panel.items,controller.pending,comment=>hideFeatureText(app,entry,busy,comment.id)):nothing}
    </div>`;
  }):html`<p role="status">${c.noCountryFeatureRequests}</p>`}
  ${(controller.confirmFeatureId||controller.confirmCommentId)&&app.actionProof.loaded&&!app.actionProof.status?.freshUntil?accountActionProofScreen(app,2):nothing}
 </section>`):nothing}
 ${back}`;
}
