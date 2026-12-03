import {html, nothing, type LitElement, type TemplateResult} from 'lit';
import {repeat} from 'lit/directives/repeat.js';
import type {FeatureRequestText} from './api.ts';
import type {PortalApp} from './app.ts';
import {permissionActions} from './permission-actions.ts';

export function featureRequestItems<T extends FeatureRequestText>(entries: T[], operator: boolean, actions: (entry: T) => TemplateResult) {
 return html`<ul>${repeat(entries, entry => entry.id, entry => html`<li>
  ${operator ? html`<h3 dir="auto">${entry.title}</h3>` : html`<h5 dir="auto">${entry.title}</h5>`}
  <p dir="auto">${entry.description}</p>${actions(entry)}
 </li>`)}</ul>`;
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
    }}>${c.featureVote}</button>`}`) : nothing}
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
