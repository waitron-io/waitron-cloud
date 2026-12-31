import {html, nothing} from 'lit';
import {ref} from 'lit/directives/ref.js';
import {detailRow} from '@waitron-io/ui-core';
import type {WtInput} from '@waitron-io/ui-core/components/wt-input';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {businessLabels} from './business-labels.ts';
import {focusRedLine} from './page-parts.ts';
import type {PortalApp} from './app.ts';

export function accountBusinessesScreen(app: PortalApp, countryNames: Intl.DisplayNames) {
  const c = app.copy, controller = app.businesses;
  const data = controller.data, busy = controller.pending || !!controller.waiting;
  if (data && !data.organisations.length && !data.canStartOrganisation) return nothing;
  const groups = data?.organisations.filter(group => group.canRegister) ?? [];
  const labels = businessLabels(groups.map(group => data!.businesses.some(b => b.organisationId === group.id)
    ? controller.names(group.id, app.locale, c.unnamedBusiness) : c.businessEmpty));
  const error = controller.error && (!data || !controller.readError) ? c[controller.error] : '';
  const focusError = () => {
    const section = app.root.querySelector<HTMLElement>('#account-businesses');
    if (section && controller.error) focusRedLine(section);
  };
  const update = (form: HTMLFormElement, pressed = false) => {
    const fields = [...form.querySelectorAll<WtInput>('wt-input')];
    const empty = fields.filter(field => !field.value.trim());
    if (pressed && empty.length) form.dataset.attempted = 'true';
    const blocked = !!form.dataset.attempted && !!empty.length;
    for (const field of fields) field.invalid = blocked && empty.includes(field);
    const button = form.querySelector('wt-button')!;
    button.disabled = busy || blocked;
    if (pressed) empty[0]?.focus();
    return button;
  };
  const sync = (button?: Element) => {
    if (button) update(button.closest('form')!);
  };
  const edit = (event: Event) => {
    const form = event.currentTarget as HTMLFormElement;
    update(form);
    if (!controller.error || controller.readError) return;
    controller.error = undefined;
    app.draw();
  };
  const enter = (event: KeyboardEvent) => {
    const form = event.currentTarget as HTMLFormElement;
    const button = form.querySelector('wt-button')!;
    if (event.key === 'Enter' && button.disabled && form.dataset.attempted && !event.isComposing)
      update(form, true);
    else submitOnEnter(event, button);
  };
  const save = (event: Event) => {
    const form = (event.currentTarget as HTMLElement).closest('form')!;
    if (!update(form, true).disabled) form.requestSubmit();
  };
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const body = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const inputs = form.querySelectorAll<WtInput>('wt-input');
    for (const input of inputs) body[input.name] = input.value;
    if (!await controller.request(body)) {
      focusError();
      return;
    }
    delete form.dataset.attempted;
    form.reset();
    for (const input of inputs) input.value = '';
    if (form.isConnected) update(form);
    void app.transfers.load();
  };

  return html`<section id="account-businesses" aria-labelledby="businesses-heading">
    <h2 id="businesses-heading">${c.businessesTitle}</h2>
    ${!data ? html`<wt-form-actions class="in-place" .error=${error}>
      <wt-button .disabled=${busy} @click=${async () => {await controller.request(); focusError();}}>${c.retry}</wt-button>
    </wt-form-actions>` : nothing}
    ${data?.businesses.map(b => html`<div class="installation">
        <strong>${b.legalName || c.unnamedBusiness}</strong>
        <dl class="details">${detailRow(c.businessTaxNumber, b.taxNumber ?? '—')}
          ${detailRow(c.businessCountry, b.countryCode ? countryNames.of(b.countryCode) : '—')}</dl></div>`)}
    ${groups.length || data?.canStartOrganisation ? html`<form class="business-choice" aria-label=${c.businessRegister} @wt-change=${edit} @keydown=${enter} @submit=${submit}>
      <h3>${c.businessRegister}</h3>
      ${groups.length > 1 ? html`<label class="business-choice">${c.businessJoin}
        <select name="organisationId" required ?disabled=${busy}>
          <option value="" disabled selected>${c.businessChoose}</option>
          ${groups.map((group, i) => html`<option value=${group.id}>${labels[i]}</option>`)}
        </select></label>` : groups[0] ? html`
          <input type="hidden" name="organisationId" value=${groups[0].id}>` : nothing}
      <wt-input id="business-name" name="legalName" .label=${c.legalName} .maxlength=${200}
        autocomplete="organization" required .disabled=${busy}></wt-input>
      <wt-input id="business-tax-number" name="taxNumber" .label=${c.businessTaxNumber} .maxlength=${32}
        required .disabled=${busy}></wt-input>
      <dl class="details">${detailRow(c.businessCountry, countryNames.of(data!.countryCode))}</dl>
      <input type="hidden" name="countryCode" value=${data!.countryCode}>
      ${controller.added ? html`<p role="status">${c.businessAdded}</p>` : nothing}
      <wt-form-actions class="in-place" .error=${error}>
        <wt-button variant="primary" ${ref(sync)} @click=${save}>${c.businessRegister}</wt-button>
      </wt-form-actions>
    </form>` : nothing}
  </section>`;
}
