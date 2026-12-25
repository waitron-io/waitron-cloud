import {html,nothing} from 'lit';
import {accountRequest,browserCsrfToken,type StaffEmailPreview} from './api.ts';
import type {PortalApp} from './app.ts';
import {formatDateTime} from './dates.ts';
import type {captureStaffEmailProof} from './links.ts';
import type {Copy} from './locale.ts';

const refusal:Record<string,keyof Copy>={
  relay_disabled:'staffEmailDisabled',grant_unavailable:'staffEmailOwner',forbidden:'staffEmailReopen',
  origin_unverified:'staffEmailReopen',invalid_input:'staffEmailReopen',grant_conflict:'staffEmailReopen',
};

export class StaffEmailConsent {
  #csrf:string|undefined;
  #proof:ReturnType<typeof captureStaffEmailProof>;
  #accountId:string|undefined;
  #request:AbortController|undefined;
  preview:StaffEmailPreview|undefined;
  approved:StaffEmailPreview|undefined;
  refusal:keyof Copy|undefined;
  consent=false;
  readonly #draw:()=>void;
  constructor(draw:()=>void){this.#draw=draw;}
  get pending(){return !!this.#request;}
  get expiry(){
    if(!this.preview)return undefined;
    if(this.preview.pilotEndsAt&&Date.parse(this.preview.pilotEndsAt)<=Date.now())return 'staffEmailDisabled';
    if(Date.parse(this.preview.proofExpiresAt)<=Date.now())return 'staffEmailReopen';
  }
  get canApprove(){return !!this.#proof&&!!this.preview&&this.consent&&!this.pending&&!this.expiry;}
  open(proof?:ReturnType<typeof captureStaffEmailProof>){
    this.#request?.abort();this.#request=undefined;this.#accountId=undefined;
    this.#csrf=undefined;this.#proof=proof;this.preview=this.approved=undefined;this.consent=false;this.refusal=undefined;
  }
  account(accountId:string|undefined) {
    if(this.#accountId===accountId)return;
    if(this.#accountId!==undefined)this.open();
    this.#accountId=accountId;
    if(accountId&&this.#proof){
      // Another tab can change the session cookie between preview and consent.
      this.#csrf=browserCsrfToken();
      void this.#send('preview',this.#proof);
    }
  }
  approve(){
    if(!this.canApprove)return;
    const {consentVersion,revision,revoked}=this.preview!;
    return this.#send('approve',{...this.#proof!,consent:true,consentVersion,expectedRevision:revision,expectedRevoked:revoked});
  }
  async #send(action:'preview'|'approve',body:Record<string,unknown>){
    const request=this.#request=new AbortController();
    this.#draw();
    const reply=await accountRequest<StaffEmailPreview>('/staff-email/'+action,body,request.signal,this.#csrf);
    if(this.#request!==request)return;
    this.#request=undefined;
    if(reply.ok&&action==='preview')this.preview=reply.value;
    else {
      const {preview}=this,accountId=this.#accountId;
      this.open();
      if(reply.ok){
        this.approved=preview;
        // Kept so that another account signing in clears the restaurant's name.
        this.#accountId=accountId;
      }else this.refusal=refusal[reply.code]??(action==='approve'?'pairUncertain':'requestFailed');
    }
    this.#draw();
  }
}

export function staffEmailScreen(app:PortalApp){
  const {staffEmail:consent,copy:c}=app;
  const {preview,approved}=consent,restaurant=preview??approved;
  // Only a practice restaurant's permission has an end date.
  const ends=preview?.pilotEndsAt;
  const refused=consent.refusal??consent.expiry??(!restaurant&&!consent.pending?'staffEmailReopen':undefined);
  const error=refused?c[refused]:'';
  return html`${restaurant?html`<h2>${restaurant.venueName??c.venueTitle}</h2>`:nothing}
    <div role="status">${approved?html`<p>${c.staffEmailEnabled}</p>`:nothing}</div>
    ${preview?html`<p>${ends?c.staffEmailDescription:c.liveEmailDescription}</p>
      ${ends?html`<p>${c.staffEmailPilot} <time datetime=${ends}>${formatDateTime(ends,app.locale)}</time></p>`:nothing}
      <label class="disclosure"><input name="consent" type="checkbox" required
        .checked=${consent.consent} ?disabled=${consent.pending||!!consent.expiry}
        @change=${(event:Event)=>{consent.consent=(event.target as HTMLInputElement).checked;app.draw();}}> ${ends?c.staffEmailConsent:c.liveEmailConsent}</label>
      <wt-form-actions .error=${error}><wt-button id="submit" variant="primary" .disabled=${!consent.canApprove} .loading=${consent.pending}
        @click=${()=>void consent.approve()}>${c.staffEmailApprove}</wt-button></wt-form-actions>`
      :error?html`<wt-form-actions class="in-place" .error=${error}></wt-form-actions>`
      :consent.pending?html`<wt-spinner .label=${c.checking}></wt-spinner>`:nothing}`;
}
