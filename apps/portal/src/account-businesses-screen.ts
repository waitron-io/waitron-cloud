import {html, nothing} from 'lit';
import {detailRow} from '@waitron-io/ui-core';
import type {WtInput} from '@waitron-io/ui-core/components/wt-input';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {focusRedLine} from './page-parts.ts';
import type {PortalApp} from './app.ts';

export function accountBusinessesScreen(app: PortalApp, countryNames: Intl.DisplayNames) {
  const c = app.copy, controller = app.businesses;
  const data = controller.data, busy = controller.pending || !!controller.waiting;
  if (data && !data.organisations.length && !data.canStartOrganisation) return nothing;
  const groups = data?.organisations.filter(group => group.canRegister) ?? [];
  const error = controller.error ? c[controller.error] : '';
  const focusError = () => {
    const section = app.root.querySelector<HTMLElement>('#account-businesses');
    if (section && controller.error) focusRedLine(section);
  };
  const enter = (event: KeyboardEvent) =>
    submitOnEnter(event, (event.currentTarget as HTMLFormElement).querySelector('wt-button'));
  const save = (event: Event) => {
    const form = (event.currentTarget as HTMLElement).closest('form')!;
    const empty = [...form.querySelectorAll<WtInput>('wt-input')].find(input => !input.value);
    if (empty) {
      empty.error = c.fieldRequired;
      empty.focus();
      return;
    }
    form.requestSubmit();
  };
  const clearInvalid = (event: Event) => { (event.currentTarget as WtInput).error = ''; };
  const submit = (path: '/businesses' | '/organisations/rename') => async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const body = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const inputs = form.querySelectorAll<WtInput>('wt-input');
    for (const input of inputs) body[input.name] = input.value;
    if (!await controller.request(path, body)) {
      focusError();
      return;
    }
    if (path === '/businesses') {
      form.reset();
      for (const input of inputs) input.value = '';
    }
    void app.transfers.load();
  };

  return html`<section id="account-businesses" aria-labelledby="businesses-heading">
    <h2 id="businesses-heading">${c.businessesTitle}</h2>
    ${!data ? html`<wt-form-actions class="in-place" .error=${error}>
      <wt-button .disabled=${busy} @click=${async () => {await controller.request('/businesses'); focusError();}}>${c.retry}</wt-button>
    </wt-form-actions>` : nothing}
    ${data?.organisations.map(group => html`<div class="installation">
      <h3>${group.name || c.unnamedOrganisation}</h3>
      ${data.businesses.filter(b => b.organisationId === group.id).map(b => html`<div>
        <strong>${b.legalName || c.unnamedBusiness}</strong>
        <dl class="details">${detailRow(c.businessTaxNumber, b.taxNumber ?? '—')}
          ${detailRow(c.businessCountry, b.countryCode ? countryNames.of(b.countryCode) : '—')}</dl></div>`)}
      <form class="business-choice" aria-label=${c.orgName + (group.name ? ' · ' + group.name : '')} @keydown=${enter} @submit=${submit('/organisations/rename')}>
        <input type="hidden" name="organisationId" value=${group.id}>
        <wt-input name="name" .label=${c.orgName} .helpText=${c.businessGroupHint} .value=${group.name ?? ''}
          .maxlength=${200} required .disabled=${busy} @wt-change=${clearInvalid}></wt-input>
        <wt-form-actions class="in-place" .error=${controller.refusedRename === group.id ? error : ''}>
          <wt-button .disabled=${busy} @click=${save}>${c.businessSaveName}</wt-button>
        </wt-form-actions>
      </form>
    </div>`)}
    ${groups.length || data?.canStartOrganisation ? html`<form class="business-choice" aria-label=${c.businessRegister} @keydown=${enter} @submit=${submit('/businesses')}>
      <h3>${c.businessRegister}</h3>
      ${groups.length > 1 ? html`<label for="business-group">${c.chooseOrganisation}</label>
        <select id="business-group" name="organisationId" required ?disabled=${busy}>
          <option value="">${c.chooseOrganisation}</option>
          ${groups.map(group => html`<option value=${group.id}>${group.name || c.unnamedOrganisation}</option>`)}
        </select>` : groups[0] ? html`
          ${groups[0].name ? html`<p class="help">${groups[0].name}</p>` : nothing}
          <input type="hidden" name="organisationId" value=${groups[0].id}>` : nothing}
      <wt-input id="business-name" name="legalName" .label=${c.legalName} .maxlength=${200}
        autocomplete="organization" required .disabled=${busy} @wt-change=${clearInvalid}></wt-input>
      <wt-input id="business-tax-number" name="taxNumber" .label=${c.businessTaxNumber} .maxlength=${32}
        required .disabled=${busy} @wt-change=${clearInvalid}></wt-input>
      <dl class="details">${detailRow(c.businessCountry, countryNames.of(data!.countryCode))}</dl>
      <input type="hidden" name="countryCode" value=${data!.countryCode}>
      ${controller.added ? html`<p role="status">${c.businessAdded}</p>` : nothing}
      <wt-form-actions class="in-place" .error=${controller.refusedRename ? '' : error}>
        <wt-button variant="primary" .disabled=${busy} @click=${save}>${c.businessRegister}</wt-button>
      </wt-form-actions>
    </form>` : nothing}
  </section>`;
}
