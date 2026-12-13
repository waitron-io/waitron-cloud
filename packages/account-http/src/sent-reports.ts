import {organisationScopeSql, resolveSession} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readAccountBody} from './request.ts';

const listPath = '/api/account/sent-reports/list';
const readPath = '/api/account/sent-reports/read';
const pageSize = 50;
const uuid = (value: unknown): value is string =>
 typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const invalidInput = () => new AccountHttpError(400, 'invalid_input');
const denied = () => new AccountHttpError(403, 'permission_denied');

function decodeCursor(value: string|undefined, venueId: string): [string, string]|null {
 if (value === undefined) return null;
 if (!/^[A-Za-z0-9_-]{1,256}$/.test(value)) throw invalidInput();
 const bytes = Buffer.from(value, 'base64url');
 if (bytes.toString('base64url') !== value) throw invalidInput();
 let parts: unknown;
 try { parts = JSON.parse(bytes.toString('utf8')); } catch { throw invalidInput(); }
 if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== venueId || !uuid(parts[1]) || !uuid(parts[2])) throw invalidInput();
 return [parts[1], parts[2]];
}

export const staffReportReceiptScope=(owner:string,ownerSince:string)=>
 `r.kind='staff' AND r.staff_receipt_owner_id=${owner}
  AND r.reported_at>=${ownerSince} AND r.staff_report_body IS NOT NULL`;

// The list, cursor and exact read must all apply the same scope.
const visibleReports = `
 SELECT r.installation_id,r.operation_id,r.reported_at,r.received_at,'staff'::text AS kind,
  r.version_major,r.version_minor,r.version_patch,
  CASE WHEN r.environment='test' AND v.environment='test' THEN COALESCE(r.bug_status,'open') END AS bug_status,
  CASE WHEN r.environment='test' AND v.environment='test' THEN r.fixed_version END AS fixed_version,
  r.staff_report_body AS report_body,
  CASE WHEN r.staff_description_at >= $3::timestamptz THEN r.staff_description_body END AS description_body
 FROM installation_error_reports r JOIN installations i ON i.id=r.installation_id JOIN venues v ON v.id=i.venue_id
 WHERE v.id=$1 AND ${staffReportReceiptScope('$2','$3::timestamptz')}
 UNION ALL
 SELECT r.installation_id,r.operation_id,r.reported_at,r.received_at,'automatic',
  r.version_major,r.version_minor,r.version_patch,NULL,NULL,r.automatic_report_body,NULL
 FROM installation_error_reports r JOIN installations i ON i.id=r.installation_id JOIN venues v ON v.id=i.venue_id
 WHERE v.id=$1 AND r.kind='automatic' AND r.environment='test' AND v.environment='test'
  AND r.automatic_receipt_owner_id=$2 AND r.reported_at >= $3::timestamptz AND r.automatic_report_body IS NOT NULL
 UNION ALL
 SELECT f.installation_id,f.operation_id,f.reported_at,f.received_at,'feature-request',
  NULL,NULL,NULL,NULL,NULL,f.receipt_body,NULL
 FROM country_feature_requests f
 JOIN installations i ON i.id=f.installation_id AND i.venue_id=f.venue_id
 JOIN venues v ON v.id=f.venue_id JOIN legal_businesses b ON b.id=v.legal_business_id
 WHERE v.id=$1 AND v.environment='test' AND f.country_code=$4 AND b.country_code=$4
  AND f.receipt_owner_id=$2 AND f.reported_at >= $3::timestamptz AND f.receipt_body IS NOT NULL`;

type SummaryRow = {
 installation_id: string;
 operation_id: string;
 reported_at: Date;
} & ({kind: 'feature-request'} | {
 kind: 'staff'|'automatic';
 version_major: number;
 version_minor: number;
 version_patch: number;
 bug_status: 'open'|'in_progress'|'fixed'|null;
 fixed_version: string|null;
});

export async function sentReportsResponse(c: Context, {pool, origin, featureCountry, consume}: {
 pool: Pool; origin: string; featureCountry: string|undefined; consume: (rules: RateRule[]) => Promise<void>;
}): Promise<Response> {
 const list = c.req.path === listPath;
 if (!list && c.req.path !== readPath) throw new AccountHttpError(404, 'not_found');
 if (c.req.method !== 'POST') throw new AccountHttpError(405, 'method_not_allowed');
 if (c.req.header('origin') !== origin) throw new AccountHttpError(403, 'forbidden');
 const body = await readAccountBody(c.req.raw, list ? ['venueId'] : ['venueId', 'installationId', 'reportId'], list ? ['cursor'] : []);
 const {venueId, installationId, reportId} = body;
 if (!uuid(venueId) || (!list && (!uuid(installationId) || !uuid(reportId)))) throw invalidInput();
 const after = decodeCursor(body.cursor, venueId);
 const token = readSessionCookie(c, new URL(origin).protocol === 'https:') ?? '';
 const proof = {csrfToken: c.req.header('x-csrf-token') ?? '', touch: false as const};
 const identity = await transaction(pool, client => resolveSession(client, token, proof));
 await consume([{scope: 'sent-reports-account', subject: identity.accountId, limit: 30, windowSeconds: 60}]);

 return c.json(await transaction(pool, async client => {
  const {accountId} = await resolveSession(client, token, proof);
  // Keep the membership through the read and compare the cutoff at database precision.
  const membership = (await client.query<{owner_since: string}>(`
   SELECT m.owner_since::text FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id
   WHERE v.id=$1 AND m.account_id=$2 AND m.is_owner AND m.owner_since IS NOT NULL
    AND ${organisationScopeSql('m.account_id', 'm.organisation_id')}
   FOR SHARE OF m`, [venueId, accountId])).rows[0];
  if (!membership) throw denied();
  const scope = [venueId, accountId, membership.owner_since, featureCountry ?? null];
  if (!list) {
   const row = (await client.query<{kind: SummaryRow['kind']; report_body: string; description_body: string|null}>(`
    SELECT kind,report_body,description_body FROM (${visibleReports}) r
    WHERE installation_id=$5 AND operation_id=$6`, [...scope, installationId, reportId])).rows[0];
   if (!row) throw denied();
   await resolveSession(client, token, proof);
   const detail = {venueId, installationId, reportId, reportBody: row.report_body};
   return row.kind === 'staff' ? {...detail, descriptionBody: row.description_body} : {...detail, kind: row.kind};
  }

  let cursorTime: string|null = null;
  if (after) {
   const anchor = (await client.query<{received_at: string}>(`SELECT received_at::text FROM (${visibleReports}) r
    WHERE installation_id=$5 AND operation_id=$6`, [...scope, ...after])).rows[0];
   if (!anchor) throw invalidInput();
   cursorTime = anchor.received_at;
  }
  const {rows} = await client.query<SummaryRow>(`
   SELECT installation_id,operation_id,reported_at,kind,version_major,version_minor,version_patch,bug_status,fixed_version
   FROM (${visibleReports}) r
   WHERE ($5::timestamptz IS NULL OR (received_at,installation_id,operation_id)<($5::timestamptz,$6::uuid,$7::uuid))
   ORDER BY received_at DESC,installation_id DESC,operation_id DESC LIMIT $8`, [...scope, cursorTime, after?.[0], after?.[1], pageSize + 1]);
  const reports = rows.slice(0, pageSize).map(row => {
   const summary = {installationId: row.installation_id, reportId: row.operation_id, reportedAt: row.reported_at.toISOString()};
   if (row.kind === 'feature-request') return {...summary, kind: row.kind};
   const version = `${row.version_major}.${row.version_minor}.${row.version_patch}`;
   return row.kind === 'automatic' ? {...summary, version, kind: row.kind}
    : {...summary, version, bugStatus: row.bug_status, fixedVersion: row.fixed_version};
  });
  const last = reports.at(-1);
  const nextCursor = rows.length > pageSize && last
   ? Buffer.from(JSON.stringify([venueId, last.installationId, last.reportId])).toString('base64url')
   : null;
  await resolveSession(client, token, proof);
  return {venueId, reports, nextCursor};
 }));
}
