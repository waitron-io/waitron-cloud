import {organisationScopeSql, resolveSession} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import type {Context} from 'hono';
import type {Pool, PoolClient} from 'pg';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readAccountBody} from './request.ts';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const featureRequestCountry = "f.country_code=$1 AND f.environment='test'";
const visibleRequests = `${featureRequestCountry} AND f.hidden_at IS NULL`;

export function listCountryFeatureRequests(client: PoolClient, country: string, organisationId?: string) {
 const voteFields = organisationId ? `,
  (SELECT count(*)::int FROM country_feature_request_votes v WHERE v.request_id=f.id) AS "voteCount",
  EXISTS(SELECT 1 FROM country_feature_request_votes v WHERE v.request_id=f.id AND v.organisation_id=$2) AS voted` : '';
 return client.query(`SELECT f.public_id AS id,f.title,f.description${voteFields}
  FROM country_feature_requests f WHERE ${visibleRequests} ORDER BY f.id DESC LIMIT 50`,
 [country, ...(organisationId ? [organisationId] : [])]);
}

export async function countryFeatureRequestsResponse(c: Context, {pool, origin, country, vote, consume}: {
 pool: Pool; origin: string; country: string; vote: boolean; consume: (rules: RateRule[]) => Promise<void>;
}): Promise<Response> {
 if (c.req.method !== 'POST') throw new AccountHttpError(405, 'method_not_allowed');
 if (c.req.header('origin') !== origin) throw new AccountHttpError(403, 'forbidden');
 const {venueId, requestId} = await readAccountBody(c.req.raw, vote ? ['venueId', 'requestId'] : ['venueId']);
 if (!venueId || !uuid.test(venueId) || (vote && (!requestId || !uuid.test(requestId)))) throw new AccountHttpError(400, 'invalid_input');
 const token = readSessionCookie(c, new URL(origin).protocol === 'https:') ?? '';
 const proof = {csrfToken: c.req.header('x-csrf-token') ?? '', touch: false as const};
 const {accountId} = await transaction(pool, client => resolveSession(client, token, proof));
 await consume([{scope: 'country-feature-requests-account', subject: accountId, limit: 30, windowSeconds: 60}]);

 return c.json(await transaction(pool, async client => {
  const session = await resolveSession(client, token, proof);
  // Keep the owner, venue and current box eligible through the request.
  const venue = (await client.query<{legal_business_id: string; organisation_id: string}>(`
   SELECT v.legal_business_id,v.organisation_id FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id
   WHERE v.id=$1 AND m.account_id=$2 AND m.is_owner AND v.environment='test'
    AND ${organisationScopeSql('m.account_id', 'm.organisation_id')}
   FOR SHARE OF m,v`, [venueId, session.accountId])).rows[0];
  if (!venue) throw new AccountHttpError(403, 'permission_denied');
  const eligible = await client.query(`SELECT 1 FROM legal_businesses b JOIN installations i ON i.venue_id=$1
   WHERE b.id=$2 AND b.country_code=$3 AND i.revoked_at IS NULL AND i.portal_removed_at IS NULL
   FOR SHARE OF i`, [venueId, venue.legal_business_id, country]);
  if (!eligible.rowCount) throw new AccountHttpError(403, 'permission_denied');
  if (vote) {
   // A hide takes the write lock on this row before it can commit.
   const {rows: [request]} = await client.query<{id: string}>(`SELECT f.id FROM country_feature_requests f
    WHERE ${visibleRequests} AND f.public_id=$2 FOR SHARE OF f`, [country, requestId]);
   if (!request) throw new AccountHttpError(404, 'not_found');
   await client.query(`INSERT INTO country_feature_request_votes(request_id,organisation_id)
    VALUES($1,$2) ON CONFLICT DO NOTHING`, [request.id, venue.organisation_id]);
   const {rows: [count]} = await client.query<{count: number}>(
    'SELECT count(*)::int FROM country_feature_request_votes WHERE request_id=$1', [request.id]);
   await resolveSession(client, token, proof);
   return {id: requestId, voteCount: count!.count, voted: true};
  }
  const {rows} = await listCountryFeatureRequests(client, country, venue.organisation_id);
  await resolveSession(client, token, proof);
  return {requests: rows};
 }));
}
