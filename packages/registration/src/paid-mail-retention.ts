import type {PoolClient} from 'pg';
import type {HistoryCleanupCategoryReport} from './history-cleanup.ts';
import {advanceMailSuppressionRevision, lockMailScope} from './recipient-suppression.ts';
import type {MailScope} from './ses-feedback-config.ts';

const blockingKinds = "('hard_bounce','complaint','provider_suppressed')";
const inFlight = "('queued','sending')";
const visibleFailure = `e.kind IN ${blockingKinds} AND e.event_time>=statement_timestamp()-interval '31 days'`;
const candidates = `WITH paid_attempts AS NOT MATERIALIZED (
    SELECT a.*,r.binding,r.account_id
    FROM mail_attempts a JOIN relay_reservations r ON r.installation_id=a.installation_id AND r.message_id=a.queue_id
    WHERE a.purpose='venue-email' AND r.paid
  ), spent_attempts AS NOT MATERIALIZED (
    SELECT a.*,d.venue_id
    FROM paid_attempts a JOIN billing_allowance_reservations d ON d.service='transactional_email' AND d.state='spent'
      AND d.installation_id=a.installation_id AND d.operation_id=a.queue_id
      AND d.binding=a.binding AND d.account_id=a.account_id
  ), candidates(kind,id,owner_id,country,provider_account_id,region,age,ready) AS (
    SELECT 'block',e.id::text,NULL::uuid,e.country,e.provider_account_id,e.region,e.event_time,true
    FROM mail_feedback_events e JOIN spent_attempts a USING (attempt_tag)
    WHERE a.recipient_refs_sealed AND a.provider_message_id IS NOT NULL AND e.kind IN ${blockingKinds}
      AND ((e.event_time AT TIME ZONE 'UTC')+interval '12 months') AT TIME ZONE 'UTC'<=$1::timestamptz
      AND EXISTS (SELECT 1 FROM mail_suppressions s WHERE s.event_id=e.id AND s.reason=e.kind)
    UNION ALL
    SELECT 'message',m.message_id::text,m.installation_id,s.country,s.provider_account_id,s.region,age.sent,
      NOT EXISTS (SELECT 1 FROM paid_attempts a JOIN mail_feedback_events e USING (attempt_tag)
        WHERE a.installation_id=m.installation_id AND a.queue_id=m.message_id AND ${visibleFailure})
    FROM relay_messages m JOIN relay_reservations r USING (installation_id,message_id)
    LEFT JOIN mail_queue_scopes s ON s.purpose='venue-email' AND s.installation_id=m.installation_id AND s.queue_id=m.message_id
    CROSS JOIN LATERAL (SELECT COALESCE(max(a.admitted_at),m.expires_at) AS sent FROM paid_attempts a
      WHERE a.installation_id=m.installation_id AND a.queue_id=m.message_id) age
    WHERE r.paid AND m.state NOT IN ${inFlight} AND age.sent<=$1::timestamptz-interval '744 hours'
    UNION ALL
    SELECT 'event',e.id::text,NULL::uuid,e.country,e.provider_account_id,e.region,e.recorded_at,
      NOT EXISTS (SELECT 1 FROM mail_suppressions s WHERE s.event_id=e.id)
      AND NOT (${visibleFailure} AND m.message_id IS NOT NULL)
    FROM paid_attempts a JOIN mail_feedback_events e USING (attempt_tag)
    LEFT JOIN relay_messages m ON m.installation_id=a.installation_id AND m.message_id=a.queue_id
    WHERE e.recorded_at<=$1::timestamptz-interval '744 hours'
    UNION ALL
    SELECT 'attempt',a.attempt_tag,NULL::uuid,a.country,a.provider_account_id,a.region,a.admitted_at,
      NOT EXISTS (SELECT 1 FROM mail_feedback_events e WHERE e.attempt_tag=a.attempt_tag)
      AND (m.message_id IS NULL OR (m.state NOT IN ${inFlight} AND EXISTS (SELECT 1 FROM paid_attempts newer
        WHERE newer.installation_id=a.installation_id AND newer.queue_id=a.queue_id
          AND (newer.admitted_at,newer.attempt)>(a.admitted_at,a.attempt))))
    FROM paid_attempts a LEFT JOIN relay_messages m ON m.installation_id=a.installation_id AND m.message_id=a.queue_id
    WHERE a.admitted_at<=$1::timestamptz-interval '744 hours'
    UNION ALL
    SELECT 'scope',s.queue_id::text,s.installation_id,s.country,s.provider_account_id,s.region,r.created_at,true
    FROM mail_queue_scopes s JOIN relay_reservations r ON r.installation_id=s.installation_id AND r.message_id=s.queue_id
    WHERE s.purpose='venue-email' AND r.paid
      AND NOT EXISTS (SELECT 1 FROM relay_messages m WHERE m.installation_id=s.installation_id AND m.message_id=s.queue_id)
      AND NOT EXISTS (SELECT 1 FROM paid_attempts a WHERE a.installation_id=s.installation_id AND a.queue_id=s.queue_id)
    UNION ALL
    SELECT 'lift',l.key_id||':'||l.digest,l.venue_id,l.country,l.provider_account_id,l.region,l.accepted_at,
      NOT EXISTS (SELECT 1 FROM spent_attempts a WHERE a.venue_id=l.venue_id AND a.country=l.country
        AND a.provider_account_id=l.provider_account_id AND a.region=l.region AND a.admitted_at<l.accepted_at)
    FROM paid_mail_retry_lifts l WHERE l.accepted_at<=$1::timestamptz-interval '720 hours'
  )`;

interface Candidate {
  kind: 'attempt' | 'block' | 'event' | 'lift' | 'message' | 'scope';
  id: string;
  ownerId: string | null;
  country: string | null;
  providerAccountId: string | null;
  region: MailScope['region'] | null;
}

async function counts(client: PoolClient, cutoff: string) {
  const {rows} = await client.query<{eligible: number; blocked: number}>(`${candidates}
    SELECT count(*) FILTER (WHERE ready)::int AS eligible,count(*) FILTER (WHERE NOT ready)::int AS blocked
    FROM candidates`, [cutoff]);
  return rows[0]!;
}

function scopeFor(row: Candidate): MailScope | undefined {
  if (row.country && row.providerAccountId && row.region) {
    return {country: row.country, providerAccountId: row.providerAccountId, region: row.region};
  }
}

const candidateColumns = `c.kind,c.id,c.owner_id AS "ownerId",c.country,c.provider_account_id AS "providerAccountId",c.region`;
const oldestFirst = 'ORDER BY c.age,c.kind,c.id,c.owner_id,c.country,c.provider_account_id,c.region';

const deletion: Readonly<Record<Candidate['kind'], string>> = {
  block: `DELETE FROM mail_suppressions s USING mail_feedback_events e
    WHERE s.event_id=e.id AND s.reason=e.kind AND e.id=$1`,
  event: 'DELETE FROM mail_feedback_events WHERE id=$1',
  attempt: 'DELETE FROM mail_attempts WHERE attempt_tag=$1',
  scope: "DELETE FROM mail_queue_scopes WHERE queue_id=$1 AND installation_id=$2 AND purpose='venue-email'",
  lift: `DELETE FROM paid_mail_retry_lifts
    WHERE key_id||':'||digest=$1 AND venue_id=$2 AND country=$3 AND provider_account_id=$4 AND region=$5`,
  message: `WITH target AS (SELECT installation_id,message_id FROM relay_messages
    WHERE message_id=$1 AND installation_id=$2 AND state NOT IN ${inFlight} FOR UPDATE SKIP LOCKED)
    DELETE FROM relay_messages m USING target t WHERE m.installation_id=t.installation_id AND m.message_id=t.message_id`,
};

export async function cleanupPaidMail(client: PoolClient, cutoff: string, limit: number,
  apply: boolean): Promise<HistoryCleanupCategoryReport> {
  const before = await counts(client, cutoff);
  let deleted = 0;
  if (apply && before.eligible > 0) {
    const {rows} = await client.query<Candidate>(`${candidates}
      SELECT ${candidateColumns} FROM candidates c WHERE c.ready ${oldestFirst} LIMIT $2`, [cutoff, limit]);
    // Take all needed provider locks in one order before rechecking late feedback and removals.
    const scopes = new Map<string, MailScope>();
    for (const row of rows) {
      const scope = scopeFor(row);
      if (scope) scopes.set(JSON.stringify(scope), scope);
    }
    for (const key of [...scopes.keys()].sort()) await lockMailScope(client, scopes.get(key)!);
    const {rows: ready} = await client.query<Candidate>(`${candidates}
      SELECT ${candidateColumns} FROM candidates c JOIN jsonb_to_recordset($2::jsonb)
        AS selected(kind text,id text,"ownerId" uuid,country text,"providerAccountId" text,region text)
        ON c.kind=selected.kind AND c.id=selected.id AND c.owner_id IS NOT DISTINCT FROM selected."ownerId"
        AND c.country IS NOT DISTINCT FROM selected.country AND c.provider_account_id IS NOT DISTINCT FROM selected."providerAccountId"
        AND c.region IS NOT DISTINCT FROM selected.region
      WHERE c.ready ${oldestFirst}`, [cutoff, JSON.stringify(rows)]);
    for (const row of ready) {
      const values = [row.id];
      if (row.ownerId) values.push(row.ownerId);
      if (row.kind==='lift') values.push(row.country!,row.providerAccountId!,row.region!);
      const result = await client.query(deletion[row.kind], values);
      if (!result.rowCount) continue;
      if (row.kind==='block') await advanceMailSuppressionRevision(client, scopeFor(row)!);
      deleted++;
    }
  }
  const remaining = apply ? await counts(client, cutoff) : before;
  return {cutoff, ...before, deleted, hasMore: remaining.eligible > 0};
}
