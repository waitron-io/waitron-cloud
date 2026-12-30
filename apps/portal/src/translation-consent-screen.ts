import {permissionActions} from './permission-actions.ts';
import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
export function translationConsentScreen(app:PortalApp,venueId:string){
 const t=app.translationConsent,c=app.copy,on=t.consented(venueId),disabled=app.installations.pending||t.pending||!!t.waiting||!t.loaded;
 return html`<section role="group" aria-label=${c.translationConsent}>
  <p class="help"><strong>${c.translationConsentSent}</strong> ${c.translationConsentSentWhat}</p>
  <p class="help"><strong>${c.translationConsentTo}</strong> ${c.translationConsentToWhom}</p>
  <p class="help"><strong>${c.translationConsentDeleted}</strong> ${c.translationConsentDeletedWhen}</p>
  <p class="help">${c.translationConsentPersonal}</p>
  ${t.error&&t.errorVenueId===venueId?html`<p role="alert">${c[t.error]}</p>${permissionActions(app,t.error)}`:nothing}
  ${(!t.loaded||(t.errorVenueId===venueId&&(t.error==='translationConsentRequestInterrupted'||t.error==='translationConsentRequestSize'||t.error==='translationConsentRequestFormat')))?html`<wt-button aria-label=${`${c.refreshStatus} · ${c.translationConsent}`} .disabled=${app.installations.pending||t.pending||!!t.waiting} @click=${()=>{void t.load();}}>${c.refreshStatus}</wt-button>`:nothing}
  ${on?html`<p role="status">${c.translationConsentOn}</p>`:nothing}
  <wt-button .disabled=${disabled} @click=${()=>{void (on?t.withdraw(venueId):t.agree(venueId));}}>${on?c.translationConsentWithdraw:c.translationConsentAgree}</wt-button></section>`;
}
