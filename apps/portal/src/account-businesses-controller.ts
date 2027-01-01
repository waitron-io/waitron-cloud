import {normaliseTaxNumber} from '../../../packages/registration/src/tax-number.ts';
import {accountRequest} from './api.ts';
import type {Copy} from './locale.ts';

type BusinessData = {
  organisations: {id: string; name: string | null; canRegister: boolean}[];
  businesses: {id: string; organisationId: string; legalName: string | null; taxNumber: string | null; countryCode: string | null}[];
  canStartOrganisation: boolean;
  /** The country this Cloud serves. */
  countryCode: string;
};

const country = (value: unknown) => typeof value === 'string' && /^[A-Z]{2}$/.test(value);
const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const textOrNull = (value: unknown) => value === null || typeof value === 'string';

export function validAccountBusinesses(value: unknown): value is BusinessData {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  return typeof data.canStartOrganisation === 'boolean' && country(data.countryCode)
    && Array.isArray(data.organisations) && data.organisations.every(o =>
      o && uuid(o.id) && textOrNull(o.name) && typeof o.canRegister === 'boolean')
    && Array.isArray(data.businesses) && data.businesses.every(b =>
      b && uuid(b.id) && uuid(b.organisationId) && textOrNull(b.legalName) && textOrNull(b.taxNumber)
      && (b.countryCode === null || country(b.countryCode)));
}

export class AccountBusinessesController {
  data: BusinessData | undefined;
  names(id: string, locale: string, unnamed: string) {
    const names = this.data?.businesses.filter(b => b.organisationId === id).map(b => b.legalName || unnamed);
    return names?.length ? new Intl.ListFormat(locale).format(names) : unnamed;
  }
  attempted = false;
  unreachable = false;
  pending = false;
  error: keyof Copy | undefined;
  #submitting = false;
  get readError() { return this.#submitting ? undefined : this.error; }
  added = false;
  #account: string | undefined;
  #generation = 0;
  #retryUntil = 0;

  readonly #changed: () => void;
  constructor(changed: () => void) { this.#changed = changed; }

  get waiting() { return Math.max(0, Math.ceil((this.#retryUntil - performance.now()) / 1000)); }

  account(id: string | undefined) {
    if (id === this.#account) return;
    this.#account = id;
    this.#generation++;
    this.data = undefined;
    this.attempted = this.pending = this.added = false;
    this.error = undefined;
  }

  async request(body?: Record<string, string>) {
    if (!this.#account || this.pending || this.waiting) return false;
    const generation = this.#generation;
    this.#submitting = !!body;
    this.pending = this.attempted = true;
    this.added = false;
    this.error = undefined;
    this.#changed();
    const result = await accountRequest<BusinessData>('/businesses', body);
    if (generation !== this.#generation) return false;
    this.pending = false;
  this.unreachable = !result.ok && result.status === 0;
    if (result.ok) {
      const prior = this.data;
      this.data = result.value;
      if (body?.taxNumber && prior?.businesses.some(b => b.countryCode === body.countryCode &&
          b.taxNumber && normaliseTaxNumber(b.taxNumber) === normaliseTaxNumber(body.taxNumber!))) {
        this.error = 'billingDuplicateTax';
        this.#changed();
        return false;
      }
      this.added = !!body;
    } else {
      this.#retryUntil = Math.max(this.#retryUntil, performance.now() + result.retryAfterMs);
      if (result.status === 401 || result.status === 403) this.data = undefined;
      this.error = result.code === 'country_unavailable' ? 'countryUnavailable'
        : result.code === 'business_match_ambiguous' ? 'billingDuplicateTax'
        : result.status === 400 ? 'businessInvalid'
        : result.status === 403 ? 'forbidden' : result.status === 429 ? 'limited' : 'unavailable';
    }
    this.#changed();
    return result.ok;
  }
}
