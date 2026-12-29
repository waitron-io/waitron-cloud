import type {WtSelectingHeader} from '@waitron-io/ui-core/components/wt-selecting-header';
import {selectionEscape} from '@waitron-io/ui-core/components/wt-selecting-header';
import {tickBox,tickBoxStyles} from '@waitron-io/ui-core/tick-box';
import {html,nothing,type TemplateResult} from 'lit';
import {live} from 'lit/directives/live.js';
import {canTick} from './backup-delete.ts';
import {dropAction} from './action-window.ts';
import {openDeleteWindow} from './backup-delete-window.ts';
import {focusControl} from './page-parts.ts';
import type {PortalApp} from './app.ts';
import type {BackupPointView} from './backup-types.ts';

// The rows are in the page itself, which no shared element's own styles reach.
document.adoptedStyleSheets.push(tickBoxStyles.styleSheet!);

const header=(app:PortalApp)=>app.root.querySelector<WtSelectingHeader>('.backup-list wt-selecting-header');
const preparation=(app:PortalApp)=>app.root.querySelector<HTMLElement&{open:boolean}>('.backup-list .preparation');
let preparationWasOpen=false;

async function start(app:PortalApp){
 preparationWasOpen=!!preparation(app)?.open;
 app.backups.leave=()=>stop(app,!!app.backups.deletion||!!document.activeElement?.closest('wt-selecting-header, .picking'));
 app.backups.startSelecting();
 await header(app)?.updateComplete;
 header(app)?.focusCancel();
}
function stop(app:PortalApp,moveKeyboard=true){
 const b=app.backups,held=document.activeElement;
 const deleting=!!b.deletion;
 b.stopSelecting();
 if(deleting)dropAction(app);
 app.draw();
 const group=preparation(app);
 if(group)group.open=preparationWasOpen;
 if(moveKeyboard||!held?.isConnected)void focusControl(app.root,b.canSelect?'[data-select]':'.backup-list h2');
}
export const escapeStops=(app:PortalApp)=>(event:KeyboardEvent)=>{if(app.backups.selecting)selectionEscape(event,()=>stop(app));};

export function selectButton(app:PortalApp){
 const b=app.backups;
 return b.canSelect&&!b.selecting?html`<wt-button variant="ghost" data-select @click=${()=>void start(app)}>${app.copy.selectFiles}</wt-button>`:nothing;
}

/** Stays on the page while closed, so that a screen reader hears its first count. */
export function selectionBar(app:PortalApp){
 const c=app.copy,b=app.backups,ticked=b.ticked.size;
 if(!b.page?.deletionAvailable)return nothing;
 const words=(count:number)=>(count===1?c.filePicked:c.filesPicked).replace('{count}',String(count));
 return html`<wt-selecting-header layout="dashboard" .open=${b.selecting} .label=${words(ticked)} .countWidthLabel=${words(Math.max(2,ticked))}
   .cancelLabel=${c.billingBackupCancel} .selectAllLabel=${c.selectAllFiles} .selectedCount=${ticked} .selectableCount=${b.tickable.length}
   .actions=${[{id:'delete',label:c.deleteFiles,destructive:true,disabled:!ticked}]}
   @wt-selecting-cancel=${()=>stop(app)} @wt-selecting-all=${()=>b.tickAll()}
   @wt-selecting-action=${()=>{header(app)?.focusAction('delete');openDeleteWindow(app);}}></wt-selecting-header>`;
}

/** `why` is the id of what says that this backup cannot be ticked. */
export function tickRow(app:PortalApp,p:BackupPointView,name:string,why:string,words:TemplateResult){
 const b=app.backups,ticked=b.ticked.has(p.id),off=!canTick(p);
 return html`<label class="file-line picking" @keydown=${escapeStops(app)}>
  <input type="checkbox" aria-label=${name} aria-describedby=${off?why:nothing} .checked=${live(ticked)} .disabled=${off} @change=${()=>b.tick(p.id)}>${tickBox(ticked)}${words}</label>`;
}
