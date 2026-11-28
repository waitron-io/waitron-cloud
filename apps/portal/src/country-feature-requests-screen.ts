import {html, nothing, type LitElement} from 'lit';
import type {PortalApp} from './app.ts';
import {permissionActions} from './permission-actions.ts';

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
  ${list.pending ? html`<p>${c.wait}</p>` : nothing}
  ${list.requests?.length ? html`<ul>${list.requests.map(({title, description}) => html`<li>
   <h5 dir="auto">${title}</h5><p dir="auto">${description}</p>
  </li>`)}</ul>` : nothing}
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
