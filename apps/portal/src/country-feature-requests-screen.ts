import '@waitron-io/ui-core/components/wt-textarea';
import {html, nothing, type LitElement, type TemplateResult} from 'lit';
import {ref} from 'lit/directives/ref.js';
import {repeat} from 'lit/directives/repeat.js';
import type {FeatureComment, FeatureRequestText} from './api.ts';
import type {PortalApp} from './app.ts';
import {permissionActions} from './permission-actions.ts';

export function featureRequestItems<T extends FeatureRequestText>(entries: T[], operator: boolean, actions: (entry: T) => TemplateResult) {
 return html`<ul>${repeat(entries, entry => entry.id, entry => html`<li>
  ${operator ? html`<h3 dir="auto">${entry.title}</h3>` : html`<h5 dir="auto">${entry.title}</h5>`}
  <p dir="auto">${entry.description}</p>${actions(entry)}
 </li>`)}</ul>`;
}

export function featureCommentsButton(app: PortalApp, entry: FeatureRequestText, open: boolean, disabled: boolean, toggle: () => void) {
 return html`<button class="text-button feature-comments-toggle" type="button" id=${`show-comments-${entry.id}`} ?disabled=${disabled}
  aria-label=${`${app.copy.featureComments} · ${entry.title}`} aria-expanded=${String(open)} aria-controls=${`comments-${entry.id}`}
  @click=${toggle}>${app.copy.featureComments}</button>`;
}

export function featureCommentList(app: PortalApp, comments: FeatureComment[] | undefined, pending: boolean,
 actions: (comment: FeatureComment) => TemplateResult | typeof nothing = () => nothing) {
 if (!comments) return pending ? html`<p role="status">${app.copy.wait}</p>` : nothing;
 return comments.length ? html`<ul>${repeat(comments, comment => comment.id, comment => html`
  <li><p id=${`feature-comment-${comment.id}`} dir="auto">${comment.text}</p>${actions(comment)}</li>`)}</ul>`
  : html`<p role="status">${app.copy.featureNoComments}</p>`;
}

function setCommentDirection(element: Element | undefined) {
 const field = element as HTMLElementTagNameMap['wt-textarea'] | undefined;
 void field?.updateComplete.then(() => field.shadowRoot?.querySelector('textarea')?.setAttribute('dir', 'auto'));
}

function ownerComments(app: PortalApp, entry: FeatureRequestText, disabled: boolean) {
 const c = app.copy, list = app.countryFeatureRequests;
 const panel = list.comments?.requestId === entry.id ? list.comments : undefined;
 const submit = async (event: SubmitEvent) => {
  event.preventDefault();
  const field = (event.currentTarget as HTMLFormElement).querySelector('wt-textarea');
  if (!field) return;
  const submitted = field.value, text = submitted.trim();
  if (!text || [...text].length > 2000) {
   field.error = c.featureCommentInvalid;
   await field.updateComplete;
   field.focus();
   return;
  }
  field.focus();
  if (await list.postComment(entry.id, text) && field.value === submitted) field.value = '';
 };
 return html`${featureCommentsButton(app, entry, !!panel, disabled, () => { void list.openComments(entry.id); })}
  <div id=${`comments-${entry.id}`} ?hidden=${!panel}>
   ${panel ? featureCommentList(app, panel.items, list.pending) : nothing}
   ${panel?.items ? html`<form class="feature-comment-form" method="post" action="/api/account/country-feature-requests/comments/post" @submit=${submit}>
    <wt-textarea ${ref(setCommentDirection)} name="text" .label=${c.featureComment} .hint=${c.featureCommentHelp} .required=${true}
     .maxlength=${4000} .rows=${3}
     @wt-change=${(event: Event) => { (event.currentTarget as HTMLElementTagNameMap['wt-textarea']).error = ''; }}></wt-textarea>
    <button class="text-button" type="submit" ?disabled=${disabled}>${c.featureCommentPost}</button>
   </form>` : nothing}
  </div>`;
}

export function countryFeatureRequestsScreen(app: PortalApp, venueId: string) {
 const c = app.copy, list = app.countryFeatureRequests;
 const titleId = `country-feature-requests-${venueId}`, triggerId = `open-${titleId}`;
 const unavailable = app.pending || app.installations.pending || !!list.waiting;
 if (list.venueId !== venueId) return html`<wt-button id=${triggerId} .disabled=${unavailable} @click=${() => {
  list.open(venueId);
  app.root.querySelector<HTMLElement>('#' + titleId)?.focus();
 }}>${c.countryFeatureRequests}</wt-button>`;

 return html`<section class="country-feature-requests">
  <h4 id=${titleId} tabindex="-1">${c.countryFeatureRequestsTitle}</h4>
  ${list.error ? html`<p role="alert">${c[list.error]}</p>${permissionActions(app, list.error)}` : nothing}
  ${list.pending && !list.requests ? html`<p role="status">${c.wait}</p>` : nothing}
  ${list.requests?.length ? featureRequestItems(list.requests, false, entry => html`
   <div role="status" id=${`votes-${entry.id}`} tabindex="-1"><span>${entry.voteCount === 1 ? c.featureOneVote : c.featureVotes.replace('{count}', String(entry.voteCount))}</span>
    ${entry.voted ? html` · <span>${c.featureVoted}</span>` : nothing}</div>
   ${entry.voted ? nothing : html`<button class="text-button" type="button" ?disabled=${unavailable}
    aria-label=${`${c.featureVote} · ${entry.title}`} @click=${async () => {
     await list.vote(entry.id);
     if (list.venueId === venueId) {
      const target = list.requests?.some(r => r.id === entry.id && r.voted) ? `votes-${entry.id}` : titleId;
      app.root.querySelector<HTMLElement>('#' + target)?.focus();
     }
    }}>${c.featureVote}</button>`}
   ${ownerComments(app, entry, unavailable || list.pending)}`) : nothing}
  ${list.requests?.length === 0 ? html`<p role="status">${c.noCountryFeatureRequests}</p>` : nothing}
  <wt-form-actions>
   ${list.error ? html`<wt-button .disabled=${unavailable} @click=${() => { void list.load(); }}>${c.retry}</wt-button>` : nothing}
   <wt-button @click=${async () => {
    list.close();
    app.draw();
    const trigger = app.root.querySelector<LitElement>('#' + triggerId);
    await trigger?.updateComplete;
    trigger?.shadowRoot?.querySelector('button')?.focus();
   }}>${c.close}</wt-button>
  </wt-form-actions>
 </section>`;
}
