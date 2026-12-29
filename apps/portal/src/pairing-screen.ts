import {accountActionProofScreen} from './account-action-proof-screen.ts';
import {html,nothing} from 'lit';
import {formatDateTime} from './dates.ts';
import type {PortalApp} from './app.ts';
export function pairingScreen(app:PortalApp,redLine:()=>string){
  const p=app.pairing,c=app.copy;
  if(!p.requestId||app.link.invalid)return html`<p>${c.pairMissing}</p>`;
  if(app.session.state.kind!=='authenticated')return html`<p role="status">${app.session.state.kind==='unavailable'?c.sessionUnavailable:c.checking}</p>
    ${app.session.state.kind==='unavailable'?html`<wt-button .disabled=${!!app.waiting} @click=${()=>{void app.session.check();}}>${c.retry}</wt-button>`:nothing}`;
  const logout=html`<wt-button .disabled=${app.logoutDisabled} @click=${()=>{void app.logout();}}>${c.signout}</wt-button>`;
  const signoutRow=()=>html`<wt-form-actions .error=${redLine()}>${logout}</wt-form-actions>`;
  if(!p.loaded)return html`${p.pending?html`<p role="status">${c.pairLoading}</p>`:nothing}
    <wt-form-actions .error=${redLine()}>${logout}<wt-button .disabled=${p.pending||!!p.waiting} @click=${()=>{void app.loadPairingBusinesses();}}>${c.retry}</wt-button></wt-form-actions>`;
  if (!p.businesses.length) {
    const data = app.businesses.data;
    const canRegister = data?.canStartOrganisation || data?.organisations.some(group => group.canRegister);
    return html`<p>${c.pairNoBusinesses}</p>
      ${canRegister ? html`<p><a href="/account/settings" @click=${(event: MouseEvent) => app.follow(event, '/account/settings')}>${c.businessRegister}</a>. ${c.pairRestart}</p>` : nothing}
      ${signoutRow()}`;
  }
  const view = p.view;
  const approved = view && view.state !== 'awaiting_cloud';
  const replacing = p.replacing;
  const printed = replacing ? replacing.address : approved ? undefined : view?.keptAddress;
  const business = approved ? view : p.businesses.length === 1 ? p.businesses[0] : undefined;
  const details = view ? html`<dl class="pairing-details">
    ${view.venueName ? html`<dt>${c.pairVenueName}</dt><dd>${view.venueName}</dd>` : nothing}
    ${replacing ? html`<dt>${c.pairReplacing}</dt><dd>${replacing.lastContactAt
      ? html`${c.lastContact}: <time datetime=${replacing.lastContactAt}>${formatDateTime(replacing.lastContactAt, app.locale)}</time>` : c.neverContacted}</dd>` : nothing}
    ${printed ? html`<dt>${c.pairReplacingAddress}</dt><dd>${printed}</dd>` : nothing}
    <dt>${c.pairVenue}</dt><dd class="venue-id">${view.venueId || c.pairNewVenue}</dd>
    <dt>${c.pairInstallation}</dt><dd>${view.environment === 'test' ? c.pairTest : c.pairProduction}</dd>
    ${business ? html`<dt>${c.chooseOrganisation}</dt><dd>${business.organisationName}</dd>
      <dt>${c.pairBusiness}</dt><dd>${business.legalBusinessName}</dd>` : nothing}
  </dl>` : nothing;
  if(approved)return html`
    ${p.error?nothing:html`<p role="status">${view.state === 'complete' ? c.pairComplete : c.pairApproved}</p>
    ${details}`}
    <p><a href="/account" @click=${(event:MouseEvent)=>app.follow(event,'/account')}>${c.pairBackToAccount}</a></p>
    ${signoutRow()}`;
  const proofRequested=app.actionProof.loaded||app.actionProof.pending||p.error==='pairEnrollment';
  return html`${replacing?nothing:html`<p>${c.pairIntro}</p>`}
    <wt-input name="pairingCode" .label=${c.pairCode} .value=${p.code} .required=${true} .disabled=${p.pending||!!p.view}
      .error=${p.codeError?c.pairCodeError:''} autocomplete="off"
      @wt-change=${(event:CustomEvent<{value:string}>)=>{p.code=event.detail.value;p.codeError=false;if(p.error==='pairCodeError')p.error=undefined;app.draw();}}></wt-input>
    ${p.view?html`<p>${replacing?c.pairReplaceConfirm:c.pairConfirm}</p>${replacing?html`<p>${c.pairReplacingLoss}${printed?` ${c.pairReplacingCodes}`:nothing}</p>${replacing.recentContact?html`<p role="status"><strong>${c.pairReplacingActive}</strong></p>`:nothing}`:printed?html`<p>${c.pairReplacingCodes}</p>`:nothing}${details}
      ${p.businesses.length===1?nothing:
        html`<label class="business-choice">${c.pairBusiness} *<select name="legalBusinessId" aria-invalid=${p.businessError?'true':'false'} aria-describedby="business-error" ?disabled=${p.pending}
          @change=${(event:Event)=>{p.selected=(event.target as HTMLSelectElement).value;if(p.error==='pairOtherBusiness'||p.selected&&p.error==='pairChoice')p.error=undefined;app.draw();}}>
          <option value="" .selected=${!p.selected}>${c.pairChoice}</option>${p.businesses.map(b=>html`<option value=${b.legalBusinessId} .selected=${b.legalBusinessId===p.selected}>${b.organisationName} · ${b.legalBusinessName} (${b.countryCode})</option>`)}</select></label><p id="business-error">${p.businessError?c[p.businessError]:''}</p>`}`:nothing}
    ${p.view&&proofRequested?html`${p.error==='pairEnrollment'||app.actionProof.status?.methods.every(m=>m==='email')?html`${p.error==='pairEnrollment'?nothing:html`<p>${c.pairEnrollment}</p>`}<a href="/account/settings" @click=${(event:MouseEvent)=>app.follow(event,'/account/settings')}>${c.accountSecurity}</a>`:accountActionProofScreen(app,2)}`:nothing}
    <wt-form-actions .error=${redLine()}>${logout}<wt-button id="submit" variant="primary" .disabled=${p.pending||!!p.waiting} .loading=${p.pending}
      @click=${()=>{void app.submitPairing();}}>${replacing?c.pairReplace:p.view?c.pairApprove:c.pairInspect}</wt-button></wt-form-actions>
    ${p.error==='pairSession'?html`<a href="/login" @click=${(event:MouseEvent)=>app.follow(event,'/login')}>${c.login}</a>`:nothing}`;
}
