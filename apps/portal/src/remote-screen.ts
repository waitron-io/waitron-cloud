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
export function remoteScreen(app:PortalApp,installation:AccountInstallation){
 const {installationId:id,venueId,revokedAt}=installation;
 const c=app.copy,r=app.remote,triggerId='remote-details-'+id;
 const v=r.installationId===id?r.view:undefined;
 const canStart=!revokedAt&&!v?.revoked&&app.billing.venues.some(venue=>
   venue.venueId===venueId&&venue.level==='registered'&&venue.canStartTrial);
 const trial=canStart?html`<p><a href="/account/billing" @click=${async(event:MouseEvent)=>{
   app.follow(event,'/account/billing');
   if(!event.defaultPrevented)return;
   app.billing.select(venueId);
   const start=app.root.querySelector<LitElement>('#connected-trial-start');
   await start?.updateComplete;
   start?.shadowRoot?.querySelector('button')?.focus();
 }}>${c.billingStart}</a></p>`:nothing;
 if(r.installationId!==id){
  const trigger=html`<wt-button id=${triggerId} .disabled=${app.installations.pending} @click=${()=>{void r.open(id);}}>${revokedAt?c.guestMenuTitle:c.remoteSetup}</wt-button>`;
  return html`${trial}${installation.menuBlockedByWaitron?html`<div class="remote-closed">${trigger}<span>${c.guestMenuTitle}: <strong>${c.menuBlockState}</strong></span></div>`:trigger}`;
 }
 const disabled=app.installations.pending||r.pending||!!r.waiting,ready=remoteReady(v);
 const menu=v?.guestMenu,waitronBlock=menu?.waitronBlock,menuStatusId='guest-menu-status-'+id;
 const menuPlanRequired=!!menu&&v?.connectedRequired===true;
 const session=app.session.state;
 const billingLink=session.kind==='authenticated'&&session.billingTrialAvailable
  ?html`<p><a href="/account/billing" @click=${(event:MouseEvent)=>app.follow(event,'/account/billing')}>${c.billing}</a></p>`:nothing;
 const kinds:readonly RemoteKind[]=v?.changeable??['staff','public'],staffFixed=!kinds.includes('staff');
 const state=!v?undefined:v.revoked?c.remoteRevoked:v.connectedRequired?c.remoteConnectedRequired:ready?c.remoteReady:!v.names?c.remoteNotPlaced:staffFixed?undefined:c.remotePending;
 const confirmation=()=>html`<div role="group" aria-label=${c.remoteConfirmTitle}><h5>${c.remoteConfirmTitle}</h5>${kinds.includes(r.confirmation!.kind)?html`<p>${c.remoteInterruption}${staffFixed?nothing:' '+c.remoteInterruptionLan}</p>`:nothing}<p><strong>${r.confirmation!.hostname}</strong></p>
     ${r.confirmation!.records.length?html`<p>${c.remoteDnsHelp}</p>${r.confirmation!.records.map(record=>html`<dl><dt>${c.remoteRecord}</dt><dd>CNAME</dd><dt>${c.remoteRecordName}</dt><dd>${record.name}</dd><dt>${c.remoteRecordValue}</dt><dd>${record.value}</dd></dl>`)}<p class="help">${c.remoteDnsApex}</p>`:html`<p>${c.remoteAssignedHelp}</p>`}
     <wt-button .disabled=${disabled||app.actionProof.pending} @click=${()=>{void app.applyRemote();}}>${kinds.includes(r.confirmation!.kind)?c.remoteConfirm:c.remoteUseAssigned}</wt-button></div>`;
 return html`${menuPlanRequired?nothing:trial}<section class="remote-setup" aria-label=${c.remoteSetupTitle}><h4>${c.remoteSetupTitle}</h4>
  ${r.error?html`<p role=${r.error==='remoteProofRequired'?'status':'alert'}>${c[r.error]}</p>`:nothing}${permissionActions(app,r.error)}${r.notice?html`<p role="status">${c[r.notice]}</p>`:nothing}
  ${r.error==='pairEnrollment'?html`<a href="/account" @click=${(event: MouseEvent) => app.openAccountSecurity(event)}>${c.accountSecurity}</a>`:r.error==='actionProofUnavailable'||r.error==='remoteProofRequired'?html`<a href="#action-proof-heading" @click=${(event:MouseEvent)=>{event.preventDefault();app.root.querySelector<HTMLElement>('#action-proof-heading')?.focus();}}>${c.actionProofTitle}</a>`:nothing}
  ${r.error&&['remotePlanRequired','remoteSetupRequired','remoteTestOnly','remoteRevoked'].includes(r.error)?html`<a href="/account" @click=${(event:MouseEvent)=>app.follow(event,'/account')}>${c.permissionBack}</a>`:nothing}
  ${r.error==='remoteRevoked'?html`<wt-button .disabled=${disabled||!!app.installations.waiting} @click=${()=>{void app.installations.load();}}>${c.remoteRefreshInstallations}</wt-button>`:nothing}
  ${r.pending?html`<p role="status">${c.wait}</p>`:nothing}
  ${state?html`<p role="status">${state}</p>`:nothing}
  ${menu?html`<section aria-label=${c.guestMenuTitle}><h5>${c.guestMenuTitle}</h5>
   <p role="status" tabindex="-1" id=${menuStatusId}>${waitronBlock?html`<strong>${c.menuBlockState}</strong>`:menu.state==='blocked'?c.guestMenuBlocked:menuPlanRequired?c.guestMenuPlanRequired:c.guestMenuAllowed}</p>
   ${waitronBlock?menuBlockNotice(app,waitronBlock):nothing}
   ${menuPlanRequired?html`${menu.state==='blocked'?html`<p>${c.guestMenuPlanRequired}</p>`:nothing}${canStart?trial:billingLink}`:nothing}
   ${waitronBlock?nothing:html`<wt-button .disabled=${disabled} @click=${async()=>{
     const block=menu.state!=='blocked';
     await r.setGuestMenuBlocked(block);
     const changed=r.installationId===id?r.view?.guestMenu:undefined;
     if(changed?.waitronBlock||!block&&changed?.state==='off')app.root.querySelector<HTMLElement>('#'+menuStatusId)?.focus();
   }}>${menu.state==='blocked'?c.guestMenuEnable:c.guestMenuBlock}</wt-button>`}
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
     <dl><dt>${c.remoteCurrent}</dt><dd>${ready?html`<a href=${'https://'+name.current} target="_blank" rel="noopener noreferrer">${name.current}</a>`:name.current}</dd><dt>${c.remoteAssigned}</dt><dd>${name.assigned}</dd></dl>
     ${name.recordMoved&&!v.revoked?html`<p role="status">${notice}</p>
      <wt-button .disabled=${disabled} @click=${async()=>{if(await r.recheck(kind))app.root.querySelector<HTMLElement>('#'+heading)?.focus();}}>${c.remoteCheckAgain}</wt-button>`:nothing}
     ${!kinds.includes(kind)&&name.current!==name.assigned&&!v.revoked?html`<wt-button .disabled=${disabled} @click=${()=>r.useAssigned(kind)}>${c.remoteUseAssigned}</wt-button>
      ${r.confirmation?.kind===kind?confirmation():nothing}`:nothing}`;
   })}
   ${staffFixed?nothing:html`<details><summary>${c.remoteLan}</summary><p>${c.remoteLanHelp}</p><p>${c.remoteLanTest}</p></details>`}
   ${!v.revoked?html`<h5>${c.remoteCustom}</h5>${kinds.length>1?html`<div class="business-choice"><label for="remote-kind">${c.remoteWhich}</label><select id="remote-kind" .value=${r.kind} ?disabled=${disabled} @change=${(e:Event)=>r.choose((e.target as HTMLSelectElement).value as RemoteKind)}><option value="staff">${c.remoteStaff}</option><option value="public">${c.remotePublic}</option></select></div>`:nothing}
    <wt-input name="remoteHostname" .label=${kinds.length>1?c.remoteHostname:c.remotePublic} .required=${true} .error=${r.error==='remoteInvalid'?c.remoteInvalid:''} .value=${r.hostname} .disabled=${disabled} @wt-change=${(e:CustomEvent<{value:string}>)=>r.edit(e.detail.value)}
      @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector('#remote-review'))}></wt-input>
    <div class="snapshot-actions"><wt-button id="remote-review" .disabled=${disabled||!r.hostnameChanged} @click=${()=>{void r.preview();}}>${c.remoteReview}</wt-button><wt-button .disabled=${disabled} @click=${()=>r.edit(v.names![r.kind].assigned)}>${c.remoteUseAssigned}</wt-button></div>
    ${r.confirmation&&kinds.includes(r.confirmation.kind)?confirmation():nothing}`:nothing}`:nothing}
  ${v&&!v.revoked&&!v.connectedRequired?html`<p class="help">${c.remoteBoxSwitch}</p>`:nothing}
  <div class="snapshot-actions"><wt-button .disabled=${disabled} @click=${()=>{void r.load();}}>${c.refreshStatus}</wt-button><wt-button @click=${async()=>{
    r.close();
    app.draw();
    const trigger=app.root.querySelector<LitElement>('#'+triggerId);
    await trigger?.updateComplete;
    trigger?.shadowRoot?.querySelector('button')?.focus();
  }}>${c.remoteClose}</wt-button></div>
 </section>`;
}
