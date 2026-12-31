import {firstReadNotice, listReadShapes} from '@waitron-io/ui-core/first-read-notice';
import {html, nothing} from 'lit';
import {ref} from 'lit/directives/ref.js';
import {detailRow} from '@waitron-io/ui-core';
import type {WtInput} from '@waitron-io/ui-core/components/wt-input';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {transferBusiness, transferOutcome} from './owner-transfer-screen.ts';
import {businessLabels} from './business-labels.ts';
import {factRow, focusControl, focusRedLine} from './page-parts.ts';
import type {PortalApp} from './app.ts';

async function focusRegistration(form?: Element) {
  if (!(form instanceof HTMLElement)) return;
  await form.querySelector('wt-modal')?.updateComplete;
  await focusControl(form, 'select, #business-name');
}

function focusReadError(app: PortalApp) {
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest('.restaurant-title wt-button, .first-read-notice')) return;
  const notice = app.root.querySelector<HTMLElement>('#account-businesses .first-read-notice [role=alert]');
  if (notice) { notice.tabIndex = -1; notice.focus(); }
}

function readBusy(app: PortalApp) {
  return [app.businesses, app.installations, app.transfers].some(source => source.pending || source.waiting);
}

async function refreshBusinesses(app: PortalApp) {
  await Promise.all([app.businesses.request(), app.installations.load(), app.transfers.load()]);
  focusReadError(app);
}

export function businessRefresh(app: PortalApp) {
  return html`<wt-button shape="round" icon="menu-retry" aria-label=${app.copy.refreshSentReports}
    .disabled=${readBusy(app)} @click=${() => refreshBusinesses(app)}></wt-button>`;
}

export function accountBusinessesScreen(app: PortalApp, countryNames: Intl.DisplayNames) {
  const c = app.copy, controller = app.businesses;
  const data = controller.data, busy = controller.pending || !!controller.waiting;
  const selected = app.selectedBusiness, list = app.installations;
  const venues = (id: string) => list.installations.filter(v => !v.portalRemovedAt && v.legalBusinessId === id);
  const empty = list.known && !list.error ? c.businessNoVenues : nothing;
  const names = businessLabels(data?.businesses.map(b => b.legalName || c.unnamedBusiness) ?? []);
  const places = selected ? venues(selected.id) : [];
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
    const group = form.querySelector('select');
    if (pressed) form.dataset.attempted = 'true';
    const blocked = !!form.dataset.attempted && (!!empty.length || group?.value === '');
    if (group) group.ariaInvalid = String(blocked && !group.value);
    for (const field of fields) field.invalid = blocked && empty.includes(field);
    const button = form.querySelector('wt-button')!;
    button.disabled = busy || blocked;
    if (pressed && blocked) (empty[0] ?? group)?.focus();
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
      if (!controller.data) { app.addingBusiness = false; app.draw(); focusReadError(app); }
      else focusError();
      return;
    }
    void app.transfers.load();
    close();
  };

  const registration = () => html`<form ${ref(focusRegistration)} novalidate aria-label=${c.businessRegister}
      @wt-change=${edit} @change=${edit} @keydown=${enter} @submit=${submit}>
    <wt-modal class="action-window" size="compact" open .heading=${c.businessRegister}
      .dismissible=${!controller.pending} @wt-close=${close}>
      <div class="business-choice">
      ${groups.length > 1 ? html`<label class="business-choice"><span>${c.businessJoin}<span class="star">*</span></span>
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
      </div>
      <div slot="footer" class="remote-actions"><wt-form-actions .error=${error}>
        <wt-button variant="primary" ${ref(sync)} @click=${save}>${c.businessRegister}</wt-button>
        <wt-button slot="cancel" .disabled=${controller.pending} @click=${close}>${c.billingBackupCancel}</wt-button>
      </wt-form-actions></div>
    </wt-modal></form>`;

  const businessError = data ? controller.readError : controller.error;
  const failure = businessError ?? list.error ?? (transferOutcome(app) ? undefined : app.transfers.error);
  const source = businessError ? controller : list.error ? list : app.transfers;
  const message = failure === 'unavailable'
    ? businessError ? c.businessReadFailed : list.error ? c.venueReadFailed : c.transferReadFailed
    : failure && c[failure];
  const notice = message ? firstReadNotice(failure === 'unavailable' && source.unreachable ? 'unreachable'
    : {failed: typeof message === 'string' ? message : c.unavailable},
    {waiting: c.historyWaiting, retry: c.historyRetry, unreachable: c.historyOffline},
    !readBusy(app) ? () => refreshBusinesses(app) : undefined, true) : nothing;
  return html`<section id="account-businesses" class="restaurant-cards" aria-label=${app.title()}>
    ${notice}
    ${!data && !failure ? html`<div class="first-content-read">${listReadShapes()}</div>` : nothing}
    ${selected ? html`<wt-card>${factRow(app, undefined, c.businessTaxNumber, false, selected.taxNumber ?? '—')}</wt-card>
      ${list.known ? html`<wt-card><h2>${places.length === 1 ? c.venueTitle : c.venues}</h2>
        ${places.length ? places.map(v => factRow(app, '/account/venues/' + v.venueId, '', false, app.venueTitle(v))) : empty}
      </wt-card>` : nothing}` : data?.businesses.length ? html`<wt-card class="business-list">${data.businesses.map((b, i) =>
        factRow(app, '/account/business/' + b.id, names[i]!, false,
          venues(b.id).map(v => app.venueTitle(v)).join(', ') || empty))}</wt-card>`
      : data ? html`<p>${c.historyNoOrganisations}</p>` : nothing}
    <div class="snapshot-actions">
    ${transferBusiness(app, selected?.organisationId)}
    ${groups.length || data?.canStartOrganisation ? html`
      <wt-button id="add-business" @click=${() => {
        app.addingBusiness = true;
        controller.added = false;
        app.draw();
      }}>${c.businessRegister}</wt-button>
      ${controller.added ? html`<p role="status">${c.businessAdded}</p>` : nothing}
      ${app.addingBusiness ? registration() : nothing}` : nothing}
    </div>
  </section>`;
}
