import {html, nothing} from 'lit';
import {ref} from 'lit/directives/ref.js';
import {detailRow} from '@waitron-io/ui-core';
import type {WtInput} from '@waitron-io/ui-core/components/wt-input';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {transferBusiness} from './owner-transfer-screen.ts';
import {businessLabels} from './business-labels.ts';
import {focusControl, focusRedLine} from './page-parts.ts';
import type {PortalApp} from './app.ts';

export function accountBusinessesScreen(app: PortalApp, countryNames: Intl.DisplayNames) {
  const c = app.copy, controller = app.businesses;
  const data = controller.data, busy = controller.pending || !!controller.waiting;
  if (data && !data.organisations.length && !data.canStartOrganisation) return nothing;
  const place = app.place;
  const onBusiness = place?.page === 'business';
  const selected = place?.businessId ? data?.businesses.find(b => b.id === place.businessId)
    : onBusiness && data?.businesses.length === 1 ? data.businesses[0] : undefined;
  const names = data?.businesses.map(b => b.legalName || c.unnamedBusiness) ?? [];
  const businessNames = businessLabels(names);
  const index = selected ? data!.businesses.indexOf(selected) : -1;
  const choice = businessNames[index] !== names[index] ? businessNames[index] : undefined;
  const link = (path: string, label: string) => html`<a class="tap-link" href=${path}
    @click=${(event: MouseEvent) => app.follow(event, path, true)}>${label}</a>`;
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
  const close = () => {
    app.addingBusiness = false;
    if (!controller.readError) controller.error = undefined;
    app.draw();
    void focusControl(app.root, '#add-business');
  };
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const body = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const inputs = form.querySelectorAll<WtInput>('wt-input');
    for (const input of inputs) body[input.name] = input.value;
    if (!await controller.request(body)) {
      if (!controller.data) app.addingBusiness = false;
      focusError();
      return;
    }
    void app.transfers.load();
    if (onBusiness) {
      close();
      return;
    }
    delete form.dataset.attempted;
    form.reset();
    for (const input of inputs) input.value = '';
    if (form.isConnected) update(form);
  };

  const registration = () => html`<form class="business-choice" aria-label=${c.businessRegister} @wt-change=${edit} @keydown=${enter} @submit=${submit}>
      ${onBusiness ? nothing : html`<h3>${c.businessRegister}</h3>`}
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
      ${!onBusiness && controller.added ? html`<p role="status">${c.businessAdded}</p>` : nothing}
      <wt-form-actions class="in-place" .error=${error}>
        <wt-button variant="primary" ${ref(sync)} @click=${save}>${c.businessRegister}</wt-button>
        ${onBusiness ? html`<wt-button slot="cancel" .disabled=${controller.pending} @click=${close}>${c.close}</wt-button>` : nothing}
      </wt-form-actions>
    </form>`;

  return html`<section id="account-businesses" aria-labelledby="businesses-heading">
    <h2 id="businesses-heading">${c.businessesTitle}</h2>
    ${!data ? html`<wt-form-actions class="in-place" .error=${error}>
      <wt-button .disabled=${busy} @click=${async () => {await controller.request(); focusError();}}>${c.retry}</wt-button>
    </wt-form-actions>` : nothing}
    ${onBusiness && !selected ? data?.businesses.map((b, i) => html`<div>${link('/account/business/' + b.id, businessNames[i]!)}</div>`)
      : (selected ? [selected] : data?.businesses)?.map(b => html`<div class="installation">
        <strong>${choice ?? (b.legalName || c.unnamedBusiness)}</strong>
        <dl class="details">${detailRow(c.businessTaxNumber, b.taxNumber ?? '—')}
          ${onBusiness ? nothing : detailRow(c.businessCountry, b.countryCode ? countryNames.of(b.countryCode) : '—')}</dl>
        ${onBusiness ? app.installations.installations.filter(v => !v.portalRemovedAt && v.legalBusinessId === b.id)
          .map(v => html`<div>${link('/account/venues/' + v.venueId, app.venueTitle(v))}</div>`) : nothing}</div>`)}
    ${selected ? transferBusiness(app, selected.organisationId, choice) : nothing}
    ${groups.length || data?.canStartOrganisation ? onBusiness ? html`
      <wt-button id="add-business" @click=${() => {
        app.addingBusiness = true;
        controller.added = false;
        app.draw();
      }}>${c.businessRegister}</wt-button>
      ${controller.added ? html`<p role="status">${c.businessAdded}</p>` : nothing}
      ${app.addingBusiness ? html`<wt-modal class="action-window" size="compact" open .heading=${c.businessRegister}
        .dismissible=${!controller.pending} @wt-close=${close}>
        ${registration()}
      </wt-modal>` : nothing}` : registration() : nothing}
  </section>`;
}
