import {closeAction} from './action-window.ts';
import {serviceProblems} from './alert-screen.ts';
import {enrollmentError,focusControl,focusRedLine} from './page-parts.ts';
import {permissionActions} from './permission-actions.ts';
import {html,nothing,type LitElement} from 'lit';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import type {AccountInstallation} from './installation-types.ts';
import type {PortalApp} from './app.ts';
import {remoteReady,type GuestMenuView,type RemoteKind,type ForwardCause} from './remote-types.ts';
import {venueEmailScreen} from './venue-email-screen.ts';
import {formatDate,formatDateTime} from './dates.ts';
const forwardCopy:Record<ForwardCause,'forwardNon200'|'forwardTimeout'|'forwardLimit'|'forwardTransport'|'forwardInternal'>={upstream_non_200:'forwardNon200',upstream_timeout:'forwardTimeout',upstream_response_limit:'forwardLimit',upstream_transport:'forwardTransport',forward_internal:'forwardInternal'};
/** The stored rule continues the email's sentence, so it may open with an article in either language. */
const ruleAlone=(rule:string)=>{const name=rule.replace(/^(?:the|el|la|los|las) +/i,'');return name.charAt(0).toUpperCase()+name.slice(1);};
function menuBlockNotice(app:PortalApp,block:NonNullable<GuestMenuView['waitronBlock']>){
 const c=app.copy,{contactEmail}=block,[beforeAddress,afterAddress]=c.menuBlockWrite.split('{email}');
 const row=(term:string,detail:unknown)=>html`<dt>${term}</dt><dd>${detail}</dd>`;
 const address=contactEmail?html`<a href=${'mailto:'+encodeURIComponent(contactEmail).replace('%40','@')}>${contactEmail}</a>`:undefined;
 return html`<dl class="pairing-details">
   ${row(c.menuBlockSince,html`<time datetime=${block.since}>${formatDateTime(block.since,app.locale)}</time>`)}
   ${row(c.menuBlockWhat,c.menuBlockEverything)}${row(c.menuBlockHowLong,c.menuBlockUntilLifted)}
   ${row(c.menuBlockReason,{law:c.menuBlockLaw,terms:c.menuBlockTerms,order:c.menuBlockOrder}[block.ground])}
   ${block.ground==='order'?html`${row(c.menuBlockAuthority,block.authority)}
   ${row(c.menuBlockOrderNumber,html`${block.orderReference}, <time datetime=${block.orderDate!}>${formatDate(block.orderDate!,app.locale,'UTC')}</time>`)}
   ${row(c.menuBlockAuthorityReason,block.explanation)}
   ${block.scope===null?nothing:row(c.menuBlockScope,`${block.scope.trim().replace(/\.$/,'')}. ${c.menuBlockNoPlaces}`)}
   ${row(c.menuBlockChallengeOrder,block.challenge)}${address?row(c.menuBlockQuestions,address):nothing}`
   :html`${row(c.menuBlockRule,block.ground==='terms'?`${c.menuBlockSection} ${block.rule}`:ruleAlone(block.rule!))}${row(c.menuBlockFacts,block.facts)}
   ${row(c.menuBlockReport,block.reportLed?c.menuBlockReported:c.menuBlockNotReported)}${row(c.menuBlockWho,c.menuBlockPerson)}
   ${address?row(c.menuBlockChallenge,html`${beforeAddress}${address}${afterAddress}`):nothing}`}
  </dl>${block.ownerBlocked?html`<p>${c.menuBlockOwnerToo}</p>`:nothing}`;
}
function verificationError(app:PortalApp,kind:'address'|'domain'){
 const {failedAction,error,verificationError:failure}=app.remote;
 if(failedAction===kind&&error)return app.copy[error];
 if(failure?.kind!==kind)return '';
 return failure.error==='pairEnrollment'?enrollmentError(app):app.copy[failure.error];
}
function addressChoice(app:PortalApp,disabled:boolean){
 const r=app.remote,c=app.copy,choice=r.view?.venueName,name=r.view?.names?.public;
 if(!choice?.eligible||!name||r.view?.revoked)return nothing;
 if(choice.hostname){
  if(choice.state==='open')return nothing;
  const blocked=choice.state==='blocked',[before,after]=c.menuBlockWrite.split('{email}');
  return html`<p role="status"><dashboard-status-dot tone=${blocked?'danger':'hollow'}></dashboard-status-dot>
    <span>${blocked?c.menuBlockState:c.serviceProvisioning}</span><br><span>${choice.hostname}</span></p>
   ${blocked?html`<p>${c.addressBlocked}</p><dl class="pairing-details">
    <dt>${c.menuBlockSince}</dt><dd><time datetime=${choice.disabledAt!}>${formatDateTime(choice.disabledAt!,app.locale)}</time></dd>
    <dt>${c.menuBlockReason}</dt><dd>${choice.reason}</dd>
    ${choice.contactEmail?html`<dt>${c.menuBlockChallenge}</dt><dd>${before}<a href=${'mailto:'+encodeURIComponent(choice.contactEmail).replace('%40','@')}>${choice.contactEmail}</a>${after}</dd>`:nothing}
   </dl>`:name.current===name.assigned?html`<p>${c.addressSettingUp}</p>`:nothing}`;
 }
 const focusName=()=>focusControl(app.root,'wt-input[name=addressLabel]');
 const cancel=async()=>{
  r.editAddress(r.addressLabel);
  await focusName();
 };
 const stop=html`<wt-button slot="cancel" .disabled=${disabled} @click=${cancel}>${c.billingBackupCancel}</wt-button>`;
 const [before,after]=c.addressQuestion.split('{a}');
 if(r.checkedAddress)return html`<div>
  <h5 tabindex="-1" id="address-question">${before}${r.addressLabel}<wbr>${r.checkedAddress.slice(r.addressLabel.length)}${after}</h5>
  <p>${name.current===name.assigned?c.addressEffect:c.addressKeep.replace('{a}',name.current)}</p>
  <p><strong>${c.addressPermanent}</strong></p>
  ${r.addressUnknown?html`<wt-form-actions class="in-place" .error=${c.addressNoAnswer}>
  <wt-button variant="primary" .loading=${r.pending} .disabled=${disabled} @click=${async()=>{await r.load();app.focusPublicAddress();}}>${c.remoteCheckAgain}</wt-button></wt-form-actions>`
   :html`<wt-form-actions class="in-place" .error=${verificationError(app,'address')}>${stop}
    <wt-button variant="primary" .loading=${r.pending||app.action?.request.name==='remote-address'&&!!app.action.hidden} .disabled=${disabled||app.actionProof.pending} @click=${(e:Event)=>app.saveRemote('address',e.currentTarget as HTMLElement)}>${c.addressChoose}</wt-button>
   </wt-form-actions>`}
 </div>`;
 const preview=r.addressPreview;
 const error=r.addressTried&&r.addressLabel&&!preview?c.addressInvalid:r.addressError==='addressTaken'?c.addressTaken:'';
 return html`<wt-input name="addressLabel" .label=${c.addressLabel} .maxlength=${63} .required=${true}
  .value=${r.addressLabel} .invalid=${r.addressTried&&!r.addressLabel} .disabled=${disabled} .error=${error} autocapitalize="none" .spellcheck=${false}
  @wt-change=${(e:CustomEvent<{value:string}>)=>{
   const field=e.currentTarget as LitElement,input=field.shadowRoot?.querySelector('input'),cursor=input?.selectionStart;
   r.editAddress(e.detail.value);
   if(input&&cursor!=null&&e.detail.value!==r.addressLabel)void field.updateComplete.then(()=>input.setSelectionRange(cursor,cursor));
  }}
  @keydown=${(e:KeyboardEvent)=>submitOnEnter(e,app.root.querySelector('#address-check'))}></wt-input>
  ${preview?html`<p><strong>${r.addressLabel}<wbr>${preview.slice(r.addressLabel.length)}</strong></p>`:nothing}
  <wt-form-actions class="in-place" .error=${r.addressError==='requestFailed'?c.requestFailed:r.failedAction==='check'&&r.error?c[r.error]:''}>
   <wt-button id="address-check" variant="primary" .loading=${r.checkingAddress} .disabled=${disabled||(r.addressTried&&!preview)} @click=${async(event:Event)=>{
    const panel=(event.currentTarget as HTMLElement).closest<HTMLElement>('.remote-setup');
    if(await r.checkAddress())app.root.querySelector<HTMLElement>('#address-question')?.focus();
    else if(panel&&(r.failedAction==='check'||r.addressError==='requestFailed'))focusRedLine(panel);
    else if(r.view?.venueName?.hostname)app.focusPublicAddress();
    else if(!r.addressPreview||r.addressError==='addressTaken')await focusName();
   }}>${c.addressCheck}</wt-button>
  </wt-form-actions>`;
}
export function trialLink(app:PortalApp,venueId:string){
 return html`<p><a href="/account/billing" @click=${async(event:MouseEvent)=>{
   app.follow(event,'/account/billing');
   if(!event.defaultPrevented)return;
   app.billing.select(venueId);
   const start=app.root.querySelector<LitElement>('#connected-trial-start');
   await start?.updateComplete;
   start?.shadowRoot?.querySelector('button')?.focus();
 }}>${app.copy.billingStart}</a></p>`;
}
export function remoteScreen(app:PortalApp,installation:AccountInstallation){
 const {installationId:id,venueId,revokedAt}=installation;
 const c=app.copy,r=app.remote,triggerId='remote-details-'+id;
 const v=r.installationId===id?r.view:undefined;
 const canStart=!revokedAt&&!v?.revoked&&app.billing.venues.some(venue=>
   venue.venueId===venueId&&venue.level==='registered'&&venue.canStartTrial);
 const trial=canStart?trialLink(app,venueId):nothing;
 if(r.installationId!==id){
  const trigger=html`<wt-button id=${triggerId} .disabled=${app.installations.pending} @click=${()=>{void r.open(id,installation.overview?.venueName);}}>${revokedAt?c.guestMenuTitle:c.remoteSetup}</wt-button>`;
  return html`${trial}${installation.menuBlockedByWaitron?html`<div class="remote-closed">${trigger}<span>${c.guestMenuTitle}: <strong>${c.menuBlockState}</strong></span></div>`:trigger}`;
 }
 const savingDomain=app.action?.request.name==='remote-domain'&&!!app.action.hidden;
 const busy=app.installations.pending||r.pending||!!r.waiting,disabled=busy||savingDomain,ready=remoteReady(v);
 const menu=v?.guestMenu,waitronBlock=menu?.waitronBlock,menuStatusId='guest-menu-status-'+id;
 const menuPlanRequired=!!menu&&v?.connectedRequired===true;
 const session=app.session.state;
 const billingLink=session.kind==='authenticated'&&session.billingTrialAvailable
  ?html`<p><a href="/account/billing" @click=${(event:MouseEvent)=>app.follow(event,'/account/billing')}>${c.billing}</a></p>`:nothing;
 const kinds:readonly RemoteKind[]=v?.changeable??['staff','public'],staffFixed=!kinds.includes('staff');
 const trouble=serviceProblems(installation).remote&&!installation.menuBlockedByWaitron;
 const state=!v?undefined:v.revoked?c.remoteRevoked:v.connectedRequired?c.remoteConnectedRequired:ready?c.remoteReady
  :trouble&&!v.names?.public.recordMoved&&!v.names?.staff.recordMoved?c.remoteTrouble
  :!v.names?c.remoteNotPlaced:staffFixed?undefined:c.remotePending;
 const confirmation=()=>html`<div class="remote-confirmation" role="group" aria-label=${c.remoteConfirmTitle}><h5>${c.remoteConfirmTitle}</h5>${kinds.includes(r.confirmation!.kind)?html`<p>${c.remoteInterruption}${staffFixed?nothing:' '+c.remoteInterruptionLan}</p>`:nothing}<p><strong>${r.confirmation!.hostname}</strong></p>
     ${r.confirmation!.records.length?html`<p>${c.remoteDnsHelp}</p>${r.confirmation!.records.map(record=>html`<dl><dt>${c.remoteRecord}</dt><dd>CNAME</dd><dt>${c.remoteRecordName}</dt><dd>${record.name}</dd><dt>${c.remoteRecordValue}</dt><dd>${record.value}</dd></dl>`)}<p class="help">${c.remoteDnsApex}</p>`:html`<p>${c.remoteAssignedHelp}</p>`}
     <wt-form-actions class="in-place" .stacked=${app.phoneLayout.matches} .error=${verificationError(app,'domain')}>
      <wt-button slot="cancel" .disabled=${disabled||app.actionProof.pending} @click=${()=>{
       const kind=r.confirmation!.kind;
       r.edit(r.hostname);
       const trigger=app.root.querySelector<LitElement>(kinds.includes(kind)?'#remote-review':'#remote-assigned-'+kind);
       trigger?.shadowRoot?.querySelector('button')?.focus();
      }}>${c.billingBackupCancel}</wt-button>
      <wt-button variant="primary" .loading=${savingDomain} .disabled=${disabled||app.actionProof.pending} @click=${(e:Event)=>app.saveRemote('domain',e.currentTarget as HTMLElement)}>${kinds.includes(r.confirmation!.kind)?c.remoteConfirm:c.remoteUseAssigned}</wt-button></wt-form-actions></div>`;
 const publicPanel=staffFixed&&v?.venueName?.eligible;
 const pub=v?.names?.public,own=pub&&pub.current!==pub.assigned?pub.current:undefined;
 const addresses=[own,r.openChoice,pub?.assigned].filter((a):a is string=>!!a);
 const publicList=()=>html`<dl class="public-addresses">${addresses.map((address,i)=>html`
  ${i===0?html`<dt>${c.addressPrimary}</dt>`:i===1?html`<dt>${addresses.length===2?c.addressAlso:c.addressOthers}</dt>`:nothing}
  <dd>${v?.openedAddresses?.includes(address)?html`<a href=${'https://'+address} target="_blank" rel="noopener noreferrer">${address}</a>`:address}</dd>`)}
 </dl>`;
 const focusStop=()=>app.root.querySelector<HTMLElement>('#stop-domain')?.focus();
 const review=async(event:Event)=>{
  const row=(event.currentTarget as HTMLElement).closest<HTMLElement>('.snapshot-actions');
  await r.preview();
  if(r.previewFailed&&r.error==='remoteInvalid')await focusControl(app.root,'wt-input[name=remoteHostname]');
  else if(r.previewFailed&&row)focusRedLine(row);
  else focusStop();
 };
 const domainForm=()=>publicPanel&&own&&r.confirmation?.kind==='public'&&!r.confirmation.records.length
  ?html`<h5 id="stop-domain" tabindex="-1">${c.remoteConfirmTitle}</h5><p>${c.remoteInterruption}</p>
   <p><strong>${r.confirmation.hostname}</strong></p><p>${c.addressStopEffect.replace('{a}',own)}</p>
   <wt-form-actions class="in-place" .stacked=${app.phoneLayout.matches} .error=${verificationError(app,'domain')}>
    <wt-button slot="cancel" .disabled=${busy} @click=${async()=>{
     if(savingDomain)closeAction(app);
     r.edit(r.hostname);
     const stop=app.root.querySelector<LitElement>('#stop-domain-button');
     await stop?.updateComplete;
     stop?.shadowRoot?.querySelector('button')?.focus();
    }}>${c.billingBackupCancel}</wt-button>
    <wt-button variant="primary" .loading=${savingDomain} .disabled=${disabled||app.actionProof.pending} @click=${(e:Event)=>app.saveRemote('domain',e.currentTarget as HTMLElement)}>${c.addressStopConfirm}</wt-button>
   </wt-form-actions>`
  :html`
    <wt-input name="remoteHostname" .label=${kinds.length>1?c.remoteHostname:c.remotePublic} .required=${true} .error=${r.previewFailed&&r.error==='remoteInvalid'?c.remoteInvalid:''} .value=${r.hostname} .disabled=${disabled} @wt-change=${(e:CustomEvent<{value:string}>)=>r.edit(e.detail.value)}
      @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector('#remote-review'))}></wt-input>
    <div class="snapshot-actions">
     <wt-form-actions class="in-place" .stacked=${app.phoneLayout.matches} .error=${r.previewFailed&&r.error&&r.error!=='remoteInvalid'?c[r.error]:''}>
      <wt-button id="remote-review" .disabled=${disabled||!r.hostnameChanged} @click=${review}>${c.remoteReview}</wt-button>
     ${publicPanel?own?html`<wt-button slot="cancel" id="stop-domain-button" .disabled=${disabled} @click=${()=>{r.useAssigned('public');focusStop();}}>${c.addressStop.replace('{a}',own)}</wt-button>`:nothing
      :html`<wt-button slot="cancel" .disabled=${disabled} @click=${()=>r.edit(v!.names![r.kind].assigned)}>${c.remoteUseAssigned}</wt-button>`}
     </wt-form-actions>
    </div>
    ${r.confirmation&&kinds.includes(r.confirmation.kind)?confirmation():nothing}`;
 return html`${menuPlanRequired?nothing:trial}<section class="remote-setup" aria-label=${c.remoteSetupTitle}><h4>${c.remoteSetupTitle}</h4>
  ${r.error&&!r.failedAction?html`<p role="alert">${c[r.error]}</p>`:nothing}${permissionActions(app,r.error)}${r.notice?html`<p role="status">${c[r.notice]}</p>`:nothing}
  ${r.error==='pairEnrollment'?html`<a href="/account" @click=${(event: MouseEvent) => app.openAccountSecurity(event)}>${c.accountSecurity}</a>`:nothing}
  ${r.error&&['remotePlanRequired','remoteSetupRequired','remoteTestOnly','remoteRevoked'].includes(r.error)?html`<a href="/account" @click=${(event:MouseEvent)=>app.follow(event,'/account')}>${c.permissionBack}</a>`:nothing}
  ${r.error==='remoteRevoked'?html`<wt-button .disabled=${disabled||!!app.installations.waiting} @click=${()=>{void app.installations.load();}}>${c.remoteRefreshInstallations}</wt-button>`:nothing}
  ${r.pending&&!r.checkingAddress&&!r.checkedAddress?html`<p role="status">${c.wait}</p>`:nothing}
  ${state?html`<p role="status">${state}</p>`:nothing}
  ${menu?html`<section aria-label=${c.guestMenuTitle}><h5>${c.guestMenuTitle}</h5>
   <p role="status" tabindex="-1" id=${menuStatusId}>${waitronBlock?html`<strong>${c.menuBlockState}</strong>`:menu.state==='blocked'?c.guestMenuBlocked:menuPlanRequired?c.guestMenuPlanRequired:c.guestMenuAllowed}</p>
   ${waitronBlock?menuBlockNotice(app,waitronBlock):nothing}
   ${menuPlanRequired?html`${menu.state==='blocked'?html`<p>${c.guestMenuPlanRequired}</p>`:nothing}${canStart?trial:billingLink}`:nothing}
   ${waitronBlock?nothing:html`<wt-form-actions class="in-place" .error=${r.failedAction==='menu'&&r.error?c[r.error]:''}>
    <wt-button .disabled=${disabled} @click=${async(event:Event)=>{
     const row=(event.currentTarget as HTMLElement).closest('section');
     const block=menu.state!=='blocked';
     await r.setGuestMenuBlocked(block);
     const changed=r.installationId===id?r.view?.guestMenu:undefined;
     if(row&&r.failedAction==='menu')focusRedLine(row);
     else if(changed?.waitronBlock||!block&&changed?.state==='off')app.root.querySelector<HTMLElement>('#'+menuStatusId)?.focus();
   }}>${menu.state==='blocked'?c.guestMenuEnable:c.guestMenuBlock}</wt-button></wt-form-actions>`}
  </section>`:nothing}
  ${v?html`<section aria-label=${c.forwardTitle}><h5>${c.forwardTitle}</h5>
   <p>${!v.publicForward?c.forwardUnknown:v.publicForward.category===null?c.forwardSuccess:c[forwardCopy[v.publicForward.category]]}</p>
   ${v.publicForward?html`<dl><dt>${c.forwardObserved}</dt><dd><time datetime=${v.publicForward.observedAt}>${formatDateTime(v.publicForward.observedAt,app.locale)}</time></dd><dt>${c.forwardExpires}</dt><dd><time datetime=${v.publicForward.expiresAt}>${formatDateTime(v.publicForward.expiresAt,app.locale)}</time></dd></dl>${v.publicForward.category!==null?html`<p>${c.forwardCheck}</p>`:nothing}`:nothing}
  </section>`:nothing}
  ${v?.venueEmail&&!v.revoked&&!v.connectedRequired?venueEmailScreen(app,v.venueEmail,disabled):nothing}
  ${v?.names&&!v.connectedRequired?html`<p>${staffFixed?nothing:c.remotePrivacy+' '}${c.remotePrivacyPublic}</p>
   ${(['staff','public'] as const).map(kind=>{
    const name=v.names![kind],heading='remote-name-'+kind;
    const notice=c.remoteRecordMoved.replace('{hostname}',name.current).replace('{target}',name.assigned);
    return html`<h5 id=${heading} tabindex="-1">${kind==='staff'?c.remoteStaff:c.remotePublic}</h5>
     ${kind==='public'&&publicPanel?publicList():html`<dl><dt>${c.remoteCurrent}</dt><dd>${ready?html`<a href=${'https://'+name.current} target="_blank" rel="noopener noreferrer">${name.current}</a>`:name.current}</dd><dt>${c.remoteAssigned}</dt><dd>${name.assigned}</dd></dl>`}
     ${kind==='public'&&staffFixed?addressChoice(app,disabled):nothing}
     ${name.recordMoved&&!v.revoked?html`<p role="status">${notice}</p>
      <div class="snapshot-actions"><wt-form-actions class="in-place" .error=${r.failedAction===kind&&r.error?c[r.error]:''}>
       <wt-button .disabled=${disabled} @click=${async(event:Event)=>{
        const row=(event.currentTarget as HTMLElement).closest<HTMLElement>('.snapshot-actions');
        if(await r.recheck(kind)){app.root.querySelector<HTMLElement>('#'+heading)?.focus();void app.installations.load();}
        else if(row&&r.failedAction===kind)focusRedLine(row);
       }}>${c.remoteCheckAgain}</wt-button>
      </wt-form-actions></div>`:nothing}
     ${!kinds.includes(kind)&&name.current!==name.assigned&&!v.revoked?html`<wt-button id=${'remote-assigned-'+kind} .disabled=${disabled} @click=${()=>r.useAssigned(kind)}>${c.remoteUseAssigned}</wt-button>
      ${r.confirmation?.kind===kind?confirmation():nothing}`:nothing}`;
   })}
   ${staffFixed?nothing:html`<details><summary>${c.remoteLan}</summary><p>${c.remoteLanHelp}</p><p>${c.remoteLanTest}</p></details>`}
   ${v.revoked?nothing:publicPanel?html`<wt-disclosure class="own-domain" .hasError=${r.previewFailed}><span slot="heading">${own?c.addressDomain:c.remoteCustom}</span>
    ${domainForm()}</wt-disclosure>`:html`<h5>${c.remoteCustom}</h5>${kinds.length>1?html`<div class="business-choice"><label for="remote-kind">${c.remoteWhich}</label><select id="remote-kind" .value=${r.kind} ?disabled=${disabled} @change=${(e:Event)=>r.choose((e.target as HTMLSelectElement).value as RemoteKind)}><option value="staff">${c.remoteStaff}</option><option value="public">${c.remotePublic}</option></select></div>`:nothing}
    ${domainForm()}`}`:nothing}
  ${v&&!v.revoked&&!v.connectedRequired?html`<p class="help">${c.remoteBoxSwitch}</p>`:nothing}
  <div class="snapshot-actions">
   <wt-form-actions class="in-place" .error=${r.failedAction==='refresh'&&r.error?c[r.error]:''}>
    <wt-button .disabled=${disabled} @click=${async(event:Event)=>{
     const row=(event.currentTarget as HTMLElement).closest<HTMLElement>('.snapshot-actions');
     if(trouble)void app.installations.load();
     await r.load('refresh');
     if(row&&r.failedAction==='refresh')focusRedLine(row);
    }}>${c.refreshStatus}</wt-button>
    <wt-button slot="cancel" @click=${async()=>{
    r.close();
    app.draw();
    const trigger=app.root.querySelector<LitElement>('#'+triggerId);
    await trigger?.updateComplete;
    trigger?.shadowRoot?.querySelector('button')?.focus();
  }}>${c.remoteClose}</wt-button>
   </wt-form-actions>
  </div>
 </section>`;
}
