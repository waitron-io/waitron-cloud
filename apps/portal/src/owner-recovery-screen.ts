import {html,nothing} from 'lit';
import type {PortalApp} from './app.ts';
import {formatDateTime} from './dates.ts';
export function ownerRecoveryScreen(app:PortalApp,redLine:()=>string){
 const r=app.ownerRecovery,c=app.copy,busy=r.pending||!!r.waiting;
 const emailRefused=r.action==='email-start';
 const button=(label:string)=>html`<wt-form-actions class="in-place" .error=${emailRefused?'':redLine()}><wt-button id="submit" variant="primary" .disabled=${busy} .loading=${r.pending} @click=${()=>{void app.submit();}}>${label}</wt-button></wt-form-actions>`;
 const requestLink=html`<a href="/forgot-password" @click=${(e:MouseEvent)=>app.follow(e,'/forgot-password')}>${c.requestLink}</a>`;
 const email=r.emailRecovery;
 const cancelUnavailable=r.error==='emailRecoveryCancelUnavailable';
 const waiting=html`<p role="status">${email?.readyAt
  ? `${c.emailRecoveryWaitUntil} ${formatDateTime(email.readyAt,app.locale)}`
  : c.emailRecoveryWaiting}</p><p>${c.emailRecoveryNext}</p><p>${requestLink}</p>`;
 return html`<section>
  ${r.stage==='choose'?html`${r.venues.length?html`<p>${c.ownerRecoveryChoose}</p>
   <div class="business-choice"><label for="owner-recovery-venue">${c.ownerRecoveryBox}</label><select id="owner-recovery-venue" name="ownerRecoveryVenue" .value=${r.installationId} ?disabled=${busy}
    @change=${(e:Event)=>{r.installationId=(e.target as HTMLSelectElement).value;app.draw();}}>${r.venues.map(v=>html`<option value=${v.installationId}>${v.organisationName || c.unnamedOrganisation} · ${v.businessName || c.unnamedBusiness} · ${v.venueId}</option>`)}</select></div>${button(c.ownerRecoverySelect)}`:(!email||email.state==='box_required')&&!r.error&&!r.pending?html`<p>${c.ownerRecoveryUnavailable}</p><p>${requestLink}</p>`:nothing}
   ${email?.state==='waiting'?waiting:nothing}
   ${email?.state==='available'||email?.state==='failed'?html`
    <p>${email.state==='failed'?c.emailRecoveryFailed:c.emailRecoveryIntro}</p>
    <wt-form-actions class="in-place" .error=${emailRefused?redLine():''}><wt-button variant=${r.venues.length?'secondary':'primary'} .disabled=${busy} .loading=${r.pending}
     @click=${()=>{void app.startEmailRecovery();}}>${c.emailRecoveryStart}</wt-button></wt-form-actions>`:nothing}`:nothing}
  ${r.stage==='email-waiting'?waiting:nothing}
  ${r.stage==='cancel'&&!cancelUnavailable?html`<p>${c.emailRecoveryCancelHelp}</p>${button(c.emailRecoveryCancel)}`:nothing}
  ${r.stage==='cancelled'?html`<p role="status">${c.emailRecoveryCancelled}</p>`:nothing}
  ${r.stage==='pending'?html`<p role="status">${c.ownerRecoveryPending}</p>${button(c.ownerRecoveryCheck)}`:nothing}
  ${r.stage==='refused'?html`<p role="status">${c.ownerRecoveryRefused}</p>`:nothing}
  ${r.stage==='approved'||r.stage==='email-ready'?html`<p>${r.stage==='email-ready'?c.emailRecoveryReady:c.ownerRecoveryApproved}</p><p id="owner-recovery-password-help">${c.passwordHelp}</p>
   <wt-input name="ownerRecoveryPassword" .label=${c.newPassword} .type=${app.reveal?'text':'password'} .autocomplete=${'new-password'} .value=${r.password} .disabled=${busy} .required=${true} .error=${r.passwordError?c[r.passwordError]:''}
    aria-describedby="owner-recovery-password-help" @wt-change=${(e:CustomEvent<{value:string}>)=>{r.password=e.detail.value;if(r.passwordError)r.error=undefined;app.draw();}}>
    <button type="button" slot="end" class="reveal" aria-label=${app.reveal?c.hide:c.show} aria-pressed=${String(app.reveal)} @click=${()=>{app.readFields();app.reveal=!app.reveal;app.draw();}}>${app.reveal?c.hide:c.show}</button></wt-input>${button(c.ownerRecoveryComplete)}`:nothing}
  ${(r.error&&r.stage!=='cancel')||r.stage==='refused'||cancelUnavailable?html`<p>${requestLink}</p>`:nothing}
 </section>`;
}
