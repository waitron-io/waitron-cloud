import {createHash, randomUUID} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import {IdentityError, organisationScopeSql, resolveSession} from '@waitron-cloud/identity';
import {RegistrationError} from './index.ts';
import {requireSignupCountry} from './signup.ts';
import {transaction} from './transaction.ts';

export const normaliseTaxNumber = (value: string) => value.toUpperCase().replace(/[\s-]/g, '');
export function ordinaryOrganisationSql(organisationId: string) {
  // Cleanup retains the labelled venue row so the demo organisation stays reserved.
  return `NOT EXISTS (SELECT 1 FROM venues demo WHERE demo.organisation_id=${organisationId} AND demo.venue_kind='demo')`;
}
export const ownedScope = `m.account_id=$1 AND m.is_owner AND ${organisationScopeSql('m.account_id', 'o.id')}
  AND ${ordinaryOrganisationSql('o.id')}`;

export async function lockOwnedOrganisations(client: PoolClient, accountId: string) {
  // Keep permission stable while filing, in the same lock order as owner transfer.
  return (await client.query<{id: string}>(`SELECT o.id FROM organisation_memberships m
    JOIN organisations o ON o.id=m.organisation_id
    WHERE ${ownedScope} AND m.can_register_venues ORDER BY o.id FOR UPDATE OF o FOR SHARE OF m`, [accountId])).rows;
}

export async function matchingTaxBusinesses(client: PoolClient, organisations: string[], countryCode: string | null, taxNumber: string) {
  const number = normaliseTaxNumber(taxNumber);
  if (!number || !organisations.length) return [];
  const rows = (await client.query<{id: string; organisation_id: string; tax_number: string; name: string | null}>(`SELECT id,organisation_id,tax_number,name
    FROM legal_businesses WHERE organisation_id=ANY($1::uuid[]) AND country_code IS NOT DISTINCT FROM $2 AND tax_number IS NOT NULL
    ORDER BY id FOR SHARE`, [organisations, countryCode])).rows;
  return rows.filter(business => normaliseTaxNumber(business.tax_number) === number);
}

// The caller locks the account before changing ownership or tax details.
export async function taxNumberInUse(client: PoolClient, accountId: string, organisationId: string, country: string | null, number: string) {
  const others = await client.query<{id: string}>(`SELECT o.id FROM organisation_memberships m
    JOIN organisations o ON o.id=m.organisation_id WHERE ${ownedScope} AND o.id<>$2`, [accountId, organisationId]);
  return (await matchingTaxBusinesses(client, others.rows.map(o => o.id), country, number)).length > 0;
}

export async function lockBlankBusiness(client: PoolClient, accountId: string, organisationId: string, countryCode: string) {
  return (await client.query<{id: string; name: string | null}>(`WITH known AS (
    SELECT b.id FROM legal_businesses b JOIN organisation_memberships m USING (organisation_id)
    WHERE m.account_id=$1 AND ${organisationScopeSql('m.account_id','b.organisation_id')}
    AND ${ordinaryOrganisationSql('b.organisation_id')} LIMIT 2
  ) SELECT b.id,b.name FROM legal_businesses b JOIN known k USING (id)
  WHERE (SELECT count(*) FROM known)=1 AND b.organisation_id=$2 AND b.country_code=$3 AND b.tax_number IS NULL
  FOR UPDATE OF b`, [accountId, organisationId, countryCode])).rows[0];
}

export async function fillBlankBusinessTaxNumber(client: PoolClient, businessId: string, taxNumber: string | null) {
  // The held business lock keeps a new venue's foreign-key check waiting until filing commits.
  const result = await client.query(`UPDATE legal_businesses SET tax_number=$2 WHERE id=$1
    AND NOT EXISTS (SELECT 1 FROM venues WHERE legal_business_id=$1)`, [businessId, taxNumber]);
  return !!result.rowCount;
}

async function canStartOrganisation(client: PoolClient, accountId: string) {
  const result = await client.query(`SELECT 1 FROM cloud_accounts a WHERE a.id=$1
    AND to_jsonb(a)->>'recovery_organisation_id' IS NULL
    AND NOT EXISTS (SELECT 1 FROM organisation_memberships m WHERE m.account_id=a.id
      AND ${ordinaryOrganisationSql('m.organisation_id')})`, [accountId]);
  return !!result.rowCount;
}

export async function createFirstOrganisation(client: PoolClient, accountId: string, name: string | null) {
  if (!await canStartOrganisation(client, accountId)) return undefined;
  return insertOwnedOrganisation(client, accountId, name);
}

export async function createAdditionalOrganisation(client: PoolClient, accountId: string, name: string) {
  const account = await client.query('SELECT id FROM cloud_accounts WHERE id=$1 AND recovery_organisation_id IS NULL', [accountId]);
  if (!account.rowCount) return undefined;
  return insertOwnedOrganisation(client, accountId, name);
}

export async function insertOwnedOrganisation(client: PoolClient, accountId: string, name: string | null, ownerSince: string | null = null) {
  const id = randomUUID();
  await client.query('INSERT INTO organisations(id,name) VALUES ($1,$2)', [id, name]);
  await client.query(`INSERT INTO organisation_memberships(account_id,organisation_id,can_register_venues,is_owner,owner_since)
    VALUES ($1,$2,true,true,COALESCE($3::timestamptz,clock_timestamp()))`, [accountId, id, ownerSince]);
  return id;
}

async function readBusinesses(client: PoolClient, accountId: string) {
  const organisations = (await client.query<{id: string; name: string | null; canRegister: boolean}>(`SELECT o.id,o.name,
    m.can_register_venues AND a.recovery_organisation_id IS NULL AS "canRegister"
    FROM organisation_memberships m JOIN organisations o ON o.id=m.organisation_id
    JOIN cloud_accounts a ON a.id=m.account_id WHERE ${ownedScope} ORDER BY o.name,o.id`, [accountId])).rows;
  const businesses = (await client.query<{id: string; organisationId: string; legalName: string | null; countryCode: string | null; taxNumber: string | null}>(
    `SELECT id,organisation_id AS "organisationId",name AS "legalName",country_code AS "countryCode",tax_number AS "taxNumber"
    FROM legal_businesses WHERE organisation_id=ANY($1::uuid[]) ORDER BY name,id`, [organisations.map(o => o.id)])).rows;
  return {organisations, businesses, canStartOrganisation: !organisations.length && await canStartOrganisation(client, accountId)};
}

type BusinessDetails = {legalName: string; taxNumber: string; countryCode: string; organisationId?: string};

function field(input: string, max: number) {
  const value = input.trim();
  if (!value || value.length > max || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(input)) throw new RegistrationError('invalid_input');
  return value;
}

export class AccountBusinessStore {
  readonly #pool: Pool;
  readonly #countryCode: string;
  constructor(pool: Pool, countryCode: string) {
    this.#pool = pool;
    this.#countryCode = countryCode;
  }

  async list(token: string) {
    return transaction(this.#pool, async client => {
      const session = await resolveSession(client, token, {touch: false});
      const data = await readBusinesses(client, session.accountId);
      await resolveSession(client, token, {touch: false});
      return {...data, countryCode: this.#countryCode};
    });
  }

  async register(token: string, csrf: string, details: BusinessDetails) {
    return this.#write(token, csrf, async (client, accountId) => {
      const name = field(details.legalName, 200), taxNumber = field(details.taxNumber, 32);
      if (!normaliseTaxNumber(taxNumber)) throw new RegistrationError('invalid_input');
      const country = requireSignupCountry(details.countryCode, this.#countryCode);
      const organisations = await lockOwnedOrganisations(client, accountId);
      const selected = details.organisationId;
      if (selected && !organisations.some(org => org.id === selected)) throw new IdentityError('permission_denied');
      const matches = await matchingTaxBusinesses(client, organisations.map(org => org.id), country, taxNumber);
      const match = matches[0];
      if (match) {
        if (matches.length > 1 || match.name !== name) {
          throw new RegistrationError('business_match_ambiguous');
        }
        return;
      }
      if (organisations.length === 1) {
        const id = organisations[0]!.id;
        const blank = await lockBlankBusiness(client, accountId, id, country);
        if (blank?.name === name && await fillBlankBusinessTaxNumber(client, blank.id, taxNumber)) {
          await client.query('UPDATE organisations SET name=$2 WHERE id=$1 AND name IS NULL', [id, name]);
          return;
        }
      }
      const create = organisations.length ? createAdditionalOrganisation : createFirstOrganisation;
      const organisationId = await create(client, accountId, name);
      if (!organisationId) throw new IdentityError('permission_denied');
      await client.query(`INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number)
        VALUES ($1,$2,$3,$4,$5)`, [randomUUID(), organisationId, name, country, taxNumber]);
    });
  }

  async #write(token: string, csrf: string, change: (client: PoolClient, id: string) => Promise<void>) {
    return transaction(this.#pool, async client => {
      // Take the account before the session, as setup does, to serialize first-group creation.
      const hash = createHash('sha256').update(token).digest('hex');
      await client.query('SELECT a.id FROM cloud_accounts a JOIN cloud_sessions s ON s.account_id=a.id WHERE s.token_hash=$1 FOR UPDATE OF a', [hash]);
      const proof = {csrfToken: csrf, touch: false};
      const session = await resolveSession(client, token, proof);
      await change(client, session.accountId);
      const data = await readBusinesses(client, session.accountId);
      await resolveSession(client, token, proof);
      return {...data, countryCode: this.#countryCode};
    });
  }
}
