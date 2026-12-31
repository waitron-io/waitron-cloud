import {closeAction,openAction,submitAction} from './action-window.ts';
import {remoteFaults} from './alert-screen.ts';
import {copyText,factRow,dnsFields,enrollmentError,focusControl,focusRedLine,redLineTarget} from './page-parts.ts';
import {permissionActions} from './permission-actions.ts';
import {html,nothing,type LitElement} from 'lit';
import {keyed} from 'lit/directives/keyed.js';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {realVenue,type AccountInstallation} from './installation-types.ts';
import type {PortalApp} from './app.ts';
import type {Copy} from './locale.ts';
import {remoteReady,type GuestMenuView,type RemoteKind,type RemoteView,type ForwardCause} from './remote-types.ts';
import {formatDate,formatDateTime} from './dates.ts';
const forwardReason:Record<ForwardCause,'remoteNoAnswer'|'remoteAnswerError'|undefined>={upstream_timeout:'remoteNoAnswer',upstream_transport:'remoteNoAnswer',upstream_non_200:'remoteAnswerError',upstream_response_limit:'remoteAnswerError',forward_internal:undefined};
/** The first known reason. A moved record is explained beside its own address, so it gets none here. */
function troubleReason(i:AccountInstallation,v:RemoteView,kinds:readonly RemoteKind[]){
 if(kinds.some(kind=>v.names?.[kind].recordMoved))return;
 const forward=v.publicForward?.category&&forwardReason[v.publicForward.category];
 if(forward)return forward;
 const faults=remoteFaults(i);
 if(faults.get('public')==='failed')return 'remotePublicUnreachable';
 if(kinds.includes('staff')&&faults.get('staff')==='failed')return 'remoteStaffUnreachable';
 return i.overview?.remoteTrouble?'remotePublicUnreachable':undefined;
}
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
function addressChoice(app:PortalApp,disabled:boolean,failed=false){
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
 const open=(event:Event)=>{
  const id=r.installationId;
  let checked:string|undefined;
  void openAction(app,{
   name:'remote-address',ask:true,proof:'enrolled',opener:event.currentTarget as HTMLElement,
   heading:()=>app.copy.addressChoose,verifyHeading:()=>app.copy.verifyPublicAddress,confirm:()=>app.copy.addressChoose,
   valid:()=>r.installationId===id&&!!r.view?.venueName?.eligible&&!r.view.revoked&&!r.view.venueName.hostname,
   ready:()=>!!checked&&checked===r.checkedAddress&&!r.pending&&!r.waiting,
   question:{
    render:()=>html`<wt-modal class="action-window" size="compact" open .heading=${r.checkedAddress?app.copy.addressQuestion.replace('{a}',r.checkedAddress):app.copy.addressChoose}
      .dismissible=${!r.pending&&!app.action?.sending} @wt-close=${()=>closeAction(app)}>
      ${addressForm(app,()=>{checked=r.checkedAddress;void submitAction(app);})}</wt-modal>`,
    restoreFocus:()=>!r.view?.venueName?.hostname,
    focusRetry:async()=>{
     if(!r.checkedAddress)await focusControl(app.root,'wt-input[name=addressLabel]');
     else if(r.addressUnknown)await focusControl(app.root,'#address-again');
     else focusRedLine(app.root);
    }
   },
   closed:()=>{if(!r.addressUnknown&&r.installationId===id)r.editAddress(r.addressLabel);},
   after:()=>app.root.querySelector('#remote-name-public'),
   run:async()=>{
    await r.claimAddress(checked);
    if(r.error==='actionProofUnavailable'){r.error=undefined;return 'proof';}
    if(r.view?.venueName?.hostname)void app.installations.load();
    else{
     app.readOlderList();
     if(r.view)return {error:r.error??r.addressError??'requestFailed'};
    }
    return 'done';
   }
  });
 };
 return html`<wt-button variant=${failed?'secondary':'primary'} .disabled=${disabled} @click=${open}>${c.addressChoose}</wt-button>`;
}
function addressForm(app:PortalApp,confirm:()=>void){
 const r=app.remote,c=app.copy,name=r.view?.names?.public;
 if(!name)return nothing;
 const disabled=r.pending||!!r.waiting||!!app.action?.sending;
 const unenrolled=app.action?.error==='pairEnrollment'||app.actionProof.status?.methods.every(m=>m==='email');
 const focusName=()=>focusControl(app.root,'wt-input[name=addressLabel]');
 const cancel=async()=>{
  if(app.action)app.action.error=undefined;
  r.editAddress(r.addressLabel);
  await focusName();
 };
 const stop=html`<wt-button id="address-back" slot="cancel" .disabled=${disabled} @click=${cancel}>${c.connectAppBack}</wt-button>`;
 if(r.checkedAddress)return html`
  <p>${name.current===name.assigned?c.addressEffect:c.addressKeep.replace('{a}',name.current)}</p>
  <p><strong>${c.addressPermanent}</strong></p>
  ${r.addressUnknown?html`<div slot="footer" class="remote-actions"><wt-form-actions .error=${c.addressNoAnswer}>
   <wt-button slot="cancel" .disabled=${r.pending} @click=${()=>closeAction(app)}>${c.billingBackupCancel}</wt-button>
  <wt-button id="address-again" variant="primary" .loading=${r.pending} .disabled=${disabled} @click=${async()=>{await r.load();if(!r.addressUnknown)app.focusPublicAddress();app.readOlderList();}}>${c.remoteCheckAgain}</wt-button></wt-form-actions></div>`
   :html`<div slot="footer" class="remote-actions"><wt-form-actions .error=${unenrolled?enrollmentError(app):app.action?.error?c[app.action.error]:''}>${stop}
    <wt-button variant="primary" .loading=${!!app.action?.sending} .disabled=${disabled||unenrolled} @click=${confirm}>${c.addressChoose}</wt-button>
   </wt-form-actions></div>`}`;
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
  <div slot="footer" class="remote-actions"><wt-form-actions .error=${r.addressError==='requestFailed'?c.requestFailed:r.failedAction==='check'&&r.error?c[r.error]:''}>
   <wt-button slot="cancel" .disabled=${r.pending} @click=${()=>closeAction(app)}>${c.billingBackupCancel}</wt-button>
   <wt-button id="address-check" variant="primary" .loading=${r.checkingAddress} .disabled=${disabled||(r.addressTried&&!preview)} @click=${async(event:Event)=>{
    const button=event.currentTarget as HTMLElement;
    if(app.action)app.action.error=undefined;
    if(await r.checkAddress())await focusControl(app.root,'#address-back');
    else if(r.failedAction==='check'||r.addressError==='requestFailed')focusRedLine(button);
    else if(r.view?.venueName?.hostname){app.focusPublicAddress();app.readOlderList();}
    else if(!r.addressPreview||r.addressError==='addressTaken')await focusName();
   }}>${c.addressCheck}</wt-button>
  </wt-form-actions></div>`;
}
function domainRecords(c:Copy,disabled:boolean,records:NonNullable<PortalApp['remote']['confirmation']>['records']){
 return records.length?html`<p>${c.remoteDnsHelp}</p>${records.map(record=>html`<dl class="dns-record"><dt>${c.remoteRecord}</dt><dd>CNAME</dd>${dnsFields(c,record,disabled)}</dl>`)}<p class="venue-dns-feedback" role="status"></p>`:nothing;
}
function domainInput(app:PortalApp,disabled:boolean){
 const r=app.remote,c=app.copy;
 return html`<wt-input name="remoteHostname" .label=${c.remoteHostname} .helpText=${c.remoteHostnameExample} .required=${true} .error=${r.previewFailed&&r.error==='remoteInvalid'?c.remoteInvalid:''} .value=${r.hostname} .disabled=${disabled} @wt-change=${(e:CustomEvent<{value:string}>)=>r.edit(e.detail.value)}
      @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,app.root.querySelector('#remote-review'))}></wt-input>`;
}
function openDomain(app:PortalApp,opener:HTMLElement){
 const r=app.remote,id=r.installationId;
 if(r.confirmation)r.edit(r.hostname);
 const busy=()=>app.installations.pending||r.pending||!!r.waiting;
 const valid=()=>r.installationId===id&&!!r.view?.names&&!r.view.revoked&&!r.view.connectedRequired&&!r.ownDomain(r.kind);
 let checked:typeof r.confirmation;
 void openAction(app,{
  name:'remote-domain',ask:true,proof:'enrolled',opener,
  heading:()=>app.copy.remoteCustom,verifyHeading:()=>app.copy.verifyDomain,confirm:()=>app.copy.remoteConfirm,
  valid,
  ready:()=>!!checked&&checked===r.confirmation&&!busy(),
  closed:()=>{if(r.installationId===id&&r.view)r.edit(r.hostname);},
  after:()=>app.root.querySelector('#remote-name-'+r.kind),
  question:{
   restoreFocus:()=>true,
   focusRetry:async()=>focusRedLine(app.root),
   render:()=>{
    const c=app.copy,disabled=busy()||!!app.action?.sending;
    const unenrolled=app.action?.error==='pairEnrollment'||app.actionProof.status?.methods.every(m=>m==='email');
    const back=async()=>{
     if(app.action)app.action.error=undefined;
     r.edit(r.hostname);
     await focusControl(app.root,'wt-input[name=remoteHostname]');
    };
    const review=async()=>{
     if(app.action)app.action.error=undefined;
     await r.preview();
     if(r.confirmation)await focusControl(app.root,'#domain-back');
     else if(r.error==='remoteInvalid')await focusControl(app.root,'wt-input[name=remoteHostname]');
     else focusRedLine(app.root);
    };
    const record=r.confirmation??(r.reading?checked:undefined);
    return html`<wt-modal class="action-window" size="compact" open .heading=${record?.records.length?c.remoteDnsTitle:record?c.remoteConfirmTitle:c.remoteCustom}
     .dismissible=${!r.pending&&!app.action?.sending} @wt-close=${()=>closeAction(app)}>
     ${record?html`<div class="remote-confirmation">
      ${record.records.length?nothing:html`<p><strong>${record.hostname}</strong></p>`}
      <p>${c.remoteInterruption}${record.kind==='staff'?' '+c.remoteInterruptionLan:nothing}</p>${domainRecords(c,disabled,record.records)}</div>
      <div slot="footer" class="remote-actions"><wt-form-actions .error=${unenrolled?enrollmentError(app):app.action?.error?c[app.action.error]:''}>
       <wt-button id="domain-back" slot="cancel" .disabled=${disabled} @click=${back}>${c.connectAppBack}</wt-button>
       <wt-button variant="primary" .loading=${!!app.action?.sending} .disabled=${disabled||unenrolled} @click=${()=>{checked=r.confirmation;void submitAction(app);}}>${c.remoteConfirm}</wt-button>
      </wt-form-actions></div>`
     :html`${domainInput(app,disabled)}
      <div slot="footer" class="remote-actions"><wt-form-actions .error=${r.previewFailed&&r.error&&r.error!=='remoteInvalid'?c[r.error]:''}>
       <wt-button slot="cancel" .disabled=${r.pending} @click=${()=>closeAction(app)}>${c.billingBackupCancel}</wt-button>
       <wt-button id="remote-review" variant="primary" .disabled=${disabled||!r.hostnameChanged} @click=${review}>${c.remoteReview}</wt-button>
      </wt-form-actions></div>`}
    </wt-modal>`;
   }
  },
  run:async()=>{
   const action=app.action;
   const result=await app.applyDomain();
   if(action&&app.action===action&&valid()&&r.error==='remoteUncertain'&&checked&&r.kind===checked.kind&&
      r.view?.revision===checked.revision&&r.view.names?.[r.kind].assigned===checked.records[0]?.value){
    r.hostname=checked.hostname;
    r.confirmation=checked;
    return {error:'requestFailed'};
   }
   if(result==='done'&&r.error&&r.view)return {error:r.error};
   return result;
  }
 });
}
/** Opens Billing on this venue, with the keyboard on the button that starts its trial. */
export async function openTrial(app:PortalApp,event:MouseEvent,venueId:string){
 app.follow(event,'/account/billing');
 if(!event.defaultPrevented)return;
 app.billing.select(venueId);
 const start=app.root.querySelector<LitElement>('#connected-trial-start');
 await start?.updateComplete;
 start?.shadowRoot?.querySelector('button')?.focus();
}
export function remoteScreen(app:PortalApp,installation:AccountInstallation,status:keyof Copy&string){
 const {installationId:id,venueId,revokedAt}=installation;
 const c=app.copy,r=app.remote,opened=r.installationId===id;
 const v=opened?r.view:undefined;
 const canStart=!revokedAt&&!v?.revoked&&app.billing.venues.some(venue=>
   venue.venueId===venueId&&venue.level==='registered'&&venue.canStartTrial);
 const trial=canStart?html`<div class="snapshot-actions"><wt-button variant="primary" @click=${(event:MouseEvent)=>openTrial(app,event,venueId)}>${c.billingStart}</wt-button></div>`:nothing;
 const busy=app.installations.pending||r.pending||!!r.waiting,disabled=busy,ready=remoteReady(v);
 const openAgain=()=>{
  const trigger=html`<wt-button .disabled=${busy} @click=${()=>{app.focusHeading();void r.open(id,installation.overview?.venueName,realVenue(installation)).then(()=>app.readOlderList());}}>${revokedAt?c.guestMenuTitle:c.remoteSetup}</wt-button>`;
  return installation.menuBlockedByWaitron?html`<div class="remote-closed">${trigger}<span>${c.guestMenuTitle}: <strong>${c.menuBlockState}</strong></span></div>`:trigger;
 };
 const menu=v?.guestMenu,waitronBlock=menu?.waitronBlock,menuStatusId='guest-menu-status-'+id;
 const menuPlanRequired=!!menu&&v?.connectedRequired===true;
 const session=app.session.state;
 const canOpenBilling=session.kind==='authenticated'&&session.billingTrialAvailable;
 const billingLink=canOpenBilling
  ?html`<p><a class="tap-link" href="/account/billing" @click=${(event:MouseEvent)=>app.follow(event,'/account/billing')}>${c.billing}</a></p>`:nothing;
 // Staff cannot use their address at a real venue from outside yet. An own staff domain shows until it is given up.
 const real=realVenue(installation);
 const shown:readonly RemoteKind[]=real&&!(v&&r.ownDomain('staff'))?['public']:['public','staff'];
 const kinds:readonly RemoteKind[]=(v?.changeable??['staff','public']).filter(kind=>!real||kind==='public'),staffFixed=!kinds.includes('staff');
 const working=!!v&&!revokedAt&&!v.revoked&&!v.connectedRequired,behind=!!v&&installation.revision<v.revision;
 const state=working?behind?undefined:c[status]:!v||revokedAt?undefined:v.revoked?c.remoteRevoked:c.remoteConnectedRequired;
 const reason=state&&working&&status==='healthFailed'?troubleReason(installation,v,shown):undefined;
 const publicPanel=staffFixed&&v?.venueName?.eligible;
 const pub=v?.names?.public,own=v&&r.ownDomain('public');
 const addresses=[own,r.openChoice,pub?.assigned].filter((a):a is string=>!!a);
 const addressRows=(kind:RemoteKind)=>{
  const name=v!.names![kind],guest=kind==='public'&&publicPanel;
  const list=guest?addresses:name.current===name.assigned?[name.current]:[name.current,name.assigned];
  const row=(address:string,label:string|ReturnType<typeof html>)=>{
   const url='https://'+address,linked=guest?v?.openedAddresses?.includes(address):address===name.current&&ready;
   const value=linked?html`<a class="tap-link" href=${url} target="_blank" rel="noopener noreferrer">${address}</a>`:address;
   const copy=async(event:Event)=>{
    const feedback=(event.currentTarget as HTMLElement).nextElementSibling;
    const result=await copyText(url);
    if(feedback?.isConnected)feedback.textContent=c[result];
   };
   return keyed(address,factRow(app,undefined,label,false,value,undefined,html`<div class="address-copy">
    <wt-button aria-label=${c.copyAddress+' '+address} @click=${copy}>${c.copyAddress}</wt-button><span role="status"></span></div>`));
  };
  const heading='remote-name-'+kind;
  const label=html`<span id=${heading} tabindex="-1" role="heading" aria-level="2">${kind==='staff'?c.remoteStaff:c.remotePublic}</span>`;
  const olderLabel=(own||r.openChoice)&&r.ownDomain('staff')?(kind==='staff'?c.remoteStaff:c.remotePublic)+' · '+c.remoteAssigned:c.remoteAssigned;
  return {kind,heading,current:row(list[0]!,label),older:list.slice(1).map(address=>row(address,olderLabel))};
 };
 const rows=v?.names&&!v.connectedRequired?shown.map(addressRows):[];
 const older=rows.flatMap(row=>row.older);
 const stopControl=(kind:RemoteKind)=>{
  const domain=r.ownDomain(kind)!,buttonId=kind==='public'?'stop-domain-button':'remote-assigned-staff';
  const stop=(event:Event)=>{
   r.useAssigned(kind);
   const change=r.confirmation;
   if(!change||change.kind!==kind)return;
   const [before,after]=kind==='public'?app.copy.addressReplacement.split('{a}'):['',''];
   void openAction(app,{
    name:'remote-domain',ask:true,proof:'enrolled',opener:event.currentTarget as HTMLElement,
    heading:()=>app.copy.addressStopQuestion.replace('{a}',domain),
    verifyHeading:()=>app.copy.verifyStopDomain,confirm:()=>app.copy.addressStopConfirm,
    body:()=>html`<p>${before}<strong>${change.hostname}</strong>${after}</p>
     <p>${(kind==='staff'?app.copy.staffStopEffect:app.copy.addressStopEffect).replace('{a}',domain)}</p>
     ${kinds.includes(kind)?html`<p>${app.copy.remoteInterruption}${kind==='staff'?' '+app.copy.remoteInterruptionLan:nothing}</p>`:nothing}`,
    valid:()=>r.installationId===id&&r.confirmation===change&&r.ownDomain(kind)===domain,
    ready:()=>!r.pending&&!r.waiting&&!app.installations.pending,
    dismissible:()=>!app.installations.pending,
    closed:()=>{if(r.confirmation===change)r.edit(r.hostname);},
    run:async()=>{
     const result=await app.applyDomain();
     if(r.error&&r.confirmation===change)return {error:r.error};
     return result;
    },
    after:()=>r.failedAction===`stop-${kind}`?redLineTarget(app.root.querySelector('#'+buttonId)?.closest('wt-form-actions'))??null:null,
   });
  };
  return html`<wt-form-actions stacked class="in-place" .error=${r.failedAction===`stop-${kind}`&&r.error?c[r.error==='remoteUncertain'?'requestFailed':r.error]:''}>
   <wt-button id=${buttonId} .disabled=${disabled} @click=${stop}>${c.addressStop.replace('{a}',domain)}</wt-button>
  </wt-form-actions>`;
 };
 const domainForm=()=>publicPanel&&own?stopControl('public')
  :r.ownDomain(r.kind)?stopControl(r.kind)
  :html`<wt-button .disabled=${disabled} @click=${(e:Event)=>openDomain(app,e.currentTarget as HTMLElement)}>${c.remoteCustom}</wt-button>`;
 const refusalNavigation=r.error&&['remotePlanRequired','remoteSetupRequired','remoteTestOnly','remoteRevoked'].includes(r.error);
 const retry=opened&&!v&&!r.pending&&(!refusalNavigation||r.error==='remoteRevoked');
 return html`<div class="remote-setup">
  ${state?html`<div role="status"><p>${working&&status==='healthFailed'?html`<dashboard-status-dot tone="warning"></dashboard-status-dot>`:nothing}<span><strong>${state}</strong></span>${reason?html` · <span>${c[reason]}</span>`:nothing}</p></div>`:nothing}
  ${r.error&&!r.failedAction&&!(r.error==='remoteRevoked'&&revokedAt)?html`<p id="remote-error" role="alert" tabindex="-1">${c[r.error]}</p>`:nothing}${permissionActions(app,r.error)}${r.notice?html`<p role="status">${c[r.notice]}</p>`:nothing}
  ${r.error==='pairEnrollment'||refusalNavigation||retry?html`<div class="snapshot-actions">
  ${r.error==='pairEnrollment'?html`<a class="tap-link" href="/account/settings" @click=${(event: MouseEvent) => app.openAccountSecurity(event)}>${c.accountSettings}</a>`:nothing}
  ${r.error==='remotePlanRequired'&&canOpenBilling?html`<wt-button @click=${(event:MouseEvent)=>app.follow(event,'/account/billing')}>${c.billing}</wt-button>`
   :refusalNavigation?html`<a class="tap-link" href="/account/settings" @click=${(event:MouseEvent)=>app.follow(event,'/account/settings')}>${c.permissionBack}</a>`:nothing}
  ${r.error==='remoteRevoked'&&!revokedAt?html`<wt-button .disabled=${disabled||!!app.installations.waiting} @click=${()=>{app.focusHeading();void app.installations.load();}}>${c.refreshStatus}</wt-button>`:nothing}
  ${retry?openAgain():nothing}
  </div>`:nothing}
  ${!opened||r.pending&&!r.checkingAddress&&!r.checkedAddress?html`<p role="status">${c.wait}</p>`:nothing}
  ${menuPlanRequired?nothing:trial}
  ${menu?.state==='off'&&!menuPlanRequired?html`<p hidden role="status" tabindex="-1" id=${menuStatusId}>${c.guestMenuAllowed}</p>`
   :menu?html`<wt-card><section aria-label=${c.guestMenuTitle}><h2>${c.guestMenuTitle}</h2>
   <p role="status" tabindex="-1" id=${menuStatusId}>${waitronBlock?html`<strong>${c.menuBlockState}</strong>`:menu.state==='blocked'?c.guestMenuBlocked:c.guestMenuPlanRequired}</p>
   ${waitronBlock?menuBlockNotice(app,waitronBlock):nothing}
   ${menuPlanRequired?html`${menu.state==='blocked'?html`<p>${c.guestMenuPlanRequired}</p>`:nothing}${canStart?trial:billingLink}`:nothing}
   ${waitronBlock||menu.state!=='blocked'?nothing:html`<wt-form-actions stacked class="in-place" .error=${r.failedAction==='menu'&&r.error?c[r.error]:''}>
    <wt-button .disabled=${disabled} @click=${async(event:Event)=>{
     const row=(event.currentTarget as HTMLElement).closest('section');
     await r.shareGuestMenuAgain();
     const changed=r.installationId===id?r.view?.guestMenu:undefined;
     if(row&&r.failedAction==='menu')focusRedLine(row);
     else if(changed?.waitronBlock||changed?.state==='off')app.focusMenuStatus(id);
     app.readOlderList();
   }}>${c.guestMenuEnable}</wt-button></wt-form-actions>`}
  </section></wt-card>`:nothing}
  ${v?.names&&!v.connectedRequired?html`<div class="public-addresses"><wt-card>
   ${rows.map(({kind,heading,current})=>{
    const name=v.names![kind];
    const notice=c.remoteRecordMoved.replace('{hostname}',name.current).replace('{target}',name.assigned);
    return html`${current}
     ${kind==='public'&&publicPanel&&v.venueName?.hostname?addressChoice(app,disabled):nothing}
     ${name.recordMoved&&!v.revoked?html`<p role="status">${notice}</p>
      <div class="snapshot-actions"><wt-form-actions stacked class="in-place" .error=${r.failedAction===kind&&r.error?c[r.error]:''}>
       <wt-button .disabled=${disabled} @click=${async(event:Event)=>{
        const row=(event.currentTarget as HTMLElement).closest<HTMLElement>('.snapshot-actions');
        if(await r.recheck(kind)){app.root.querySelector<HTMLElement>('#'+heading)?.focus();void app.installations.load();}
        else if(row&&r.failedAction===kind)focusRedLine(row);
       }}>${c.remoteCheckAgain}</wt-button>
      </wt-form-actions></div>`:nothing}
     ${!kinds.includes(kind)&&r.ownDomain(kind)&&!v.revoked?stopControl(kind):nothing}`;
   })}
   ${staffFixed?nothing:html`<wt-disclosure class="local-network"><span slot="heading">${c.remoteLan}</span><p>${c.remoteLanHelp}</p><p>${c.remoteLanTest}</p></wt-disclosure>`}
   ${!v.revoked&&kinds.length>1?html`<div class="business-choice"><label for="remote-kind">${c.remoteWhich}</label><select id="remote-kind" .value=${r.kind} ?disabled=${disabled} @change=${(e:Event)=>r.choose((e.target as HTMLSelectElement).value as RemoteKind)}><option value="staff">${c.remoteStaff}</option><option value="public">${c.remotePublic}</option></select></div>`:nothing}
   ${v.revoked?nothing:html`<div class="snapshot-actions">
    ${publicPanel&&!v.venueName?.hostname?addressChoice(app,disabled,status==='healthFailed'):nothing}
    ${domainForm()}
   </div>`}</wt-card>
   ${older.length?html`<div class="restaurant-cards"><wt-card><wt-disclosure><span slot="heading">${c.olderAddresses}</span>${older}</wt-disclosure></wt-card></div>`:nothing}
  </div>`:nothing}
 </div>`;
}
