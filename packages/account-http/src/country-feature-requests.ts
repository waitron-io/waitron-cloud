import {organisationScopeSql, resolveSession} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readAccountBody} from './request.ts';

export async function countryFeatureRequestsResponse(c: Context, {pool, origin, country, consume}: {
 pool: Pool; origin: string; country: string; consume: (rules: RateRule[]) => Promise<void>;
}): Promise<Response> {
 if (c.req.method !== 'POST') throw new AccountHttpError(405, 'method_not_allowed');
 if (c.req.header('origin') !== origin) throw new AccountHttpError(403, 'forbidden');
 const {venueId} = await readAccountBody(c.req.raw, ['venueId']);
 if (!venueId || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(venueId)) throw new AccountHttpError(400, 'invalid_input');
 const token = readSessionCookie(c, new URL(origin).protocol === 'https:') ?? '';
 const proof = {csrfToken: c.req.header('x-csrf-token') ?? '', touch: false as const};
 const {accountId} = await transaction(pool, client => resolveSession(client, token, proof));
 await consume([{scope: 'country-feature-requests-account', subject: accountId, limit: 30, windowSeconds: 60}]);

 return c.json(await transaction(pool, async client => {
  const session = await resolveSession(client, token, proof);
  // Keep the owner, venue and current box eligible through the list read.
  const venue = (await client.query<{legal_business_id: string}>(`
   SELECT v.legal_business_id FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id
   WHERE v.id=$1 AND m.account_id=$2 AND m.is_owner AND v.environment='test'
    AND ${organisationScopeSql('m.account_id', 'm.organisation_id')}
   FOR SHARE OF m,v`, [venueId, session.accountId])).rows[0];
  if (!venue) throw new AccountHttpError(403, 'permission_denied');
  const eligible = await client.query(`SELECT 1 FROM legal_businesses b JOIN installations i ON i.venue_id=$1
   WHERE b.id=$2 AND b.country_code=$3 AND i.revoked_at IS NULL AND i.superseded_by IS NULL AND i.portal_removed_at IS NULL
   FOR SHARE OF b,i`, [venueId, venue.legal_business_id, country]);
  if (!eligible.rowCount) throw new AccountHttpError(403, 'permission_denied');
  const {rows} = await client.query<{title: string; description: string}>(`
   SELECT title,description FROM country_feature_requests WHERE country_code=$1 AND environment='test'
   ORDER BY id DESC LIMIT 50`, [country]);
  await resolveSession(client, token, proof);
  return {requests: rows};
 }));
}
