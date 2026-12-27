import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {EmailOutbox} from './email-outbox.ts';
import {recordSecurityAuditEvent} from './security-audit.ts';
import {paidMailAttemptCtes} from './paid-mail-attempts.ts';

export interface PaidMailPausePolicy {
  paidMailComplaintMinimum: number;
  paidMailNotices?: {outbox: EmailOutbox; operatorAccountId: string};
}
export interface PaidMailPause {pauseId: string; operatorRequired: boolean}

export async function lockPaidMailPause(client: PoolClient, venueId: string) {
  // The first pause has no row to lock. Feedback and relay transactions take this after suppression locks.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('paid-mail-pause:'||$1,0))", [venueId]);
}

export async function readPaidMailPause(client: PoolClient, venueId: string): Promise<PaidMailPause | undefined> {
  const {rows} = await client.query<PaidMailPause>(`SELECT pause_id AS "pauseId",operator_required AS "operatorRequired"
    FROM paid_mail_pauses WHERE venue_id=$1 AND resumed_at IS NULL`, [venueId]);
  return rows[0];
}

export async function paidMailHandoffCancelled(client: PoolClient, venueId: string, installationId: string, messageId: string) {
  const {rowCount} = await client.query(`SELECT 1 FROM paid_mail_pauses p
    JOIN relay_messages m ON m.installation_id=$2 AND m.message_id=$3
    WHERE p.venue_id=$1 AND (p.resumed_at IS NULL OR m.created_at<=p.paused_at)`, [venueId, installationId, messageId]);
  return rowCount === 1;
}

// The caller holds the venue pause lock and has checked the actor's current authority.
export async function resumePaidMail(client: PoolClient, venueId: string, pauseId: string,
  actor: {organisationId: string; kind: 'installation' | 'platform_account'; id: string}) {
  const {rowCount} = await client.query(`UPDATE paid_mail_pauses SET resumed_at=clock_timestamp()
    WHERE venue_id=$1 AND pause_id=$2 AND resumed_at IS NULL AND ($3 OR NOT operator_required)`,
  [venueId, pauseId, actor.kind === 'platform_account']);
  if (!rowCount) return false;
  await recordSecurityAuditEvent(client, {
    organisationId: actor.organisationId, venueId, type: 'venue.paid_mail_resumed',
    actorKind: actor.kind, actorId: actor.id, subjectKind: 'venue', subjectId: venueId, sourceId: pauseId,
  });
  return true;
}

export async function considerPaidMailPause(client: PoolClient, attemptTag: string, policy: PaidMailPausePolicy) {
  const {rows:[attempt]} = await client.query<{venue_id: string; organisation_id: string; display_name: string|null}>(`WITH ${paidMailAttemptCtes}
    SELECT a.venue_id,v.organisation_id,left(v.display_name,160) AS display_name FROM spent_attempts a JOIN venues v ON v.id=a.venue_id
    WHERE a.attempt_tag=$1 AND v.environment='test' AND a.recipient_refs_sealed AND a.provider_message_id IS NOT NULL
      AND a.admitted_at>statement_timestamp()-interval '168 hours'`, [attemptTag]);
  if (!attempt) return;
  await lockPaidMailPause(client, attempt.venue_id);
  if (await readPaidMailPause(client, attempt.venue_id)) return;

  // The debit can be from the previous UTC month: a send may queue for a day before its seven-day window.
  // Bound that ledger scan while counting each provider send at most once per reason.
  const {rows:[limit]} = await client.query<{reason: 'complaint' | 'hard_bounce' | null}>(`WITH ${paidMailAttemptCtes}, recent AS (
    SELECT count(*) AS sent,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM mail_feedback_events e
        WHERE e.attempt_tag=a.attempt_tag AND e.kind='hard_bounce')) AS bounces,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM mail_feedback_events e
        WHERE e.attempt_tag=a.attempt_tag AND e.kind='complaint')) AS complaints
    FROM spent_attempts a JOIN venues v ON v.id=a.venue_id LEFT JOIN paid_mail_pauses p ON p.venue_id=a.venue_id
    WHERE a.venue_id=$1 AND a.recipient_refs_sealed AND a.provider_message_id IS NOT NULL
      AND a.allowance_month>=date_trunc('month',(statement_timestamp() AT TIME ZONE 'UTC')-interval '9 days')::date
      AND a.admitted_at>GREATEST(statement_timestamp()-interval '168 hours',p.resumed_at,v.went_live_at)
  )
  SELECT CASE WHEN complaints >= GREATEST(2,$2::bigint) AND complaints*2000 >= sent THEN 'complaint'
    WHEN bounces >= 2 AND bounces*50 >= sent THEN 'hard_bounce' END AS reason FROM recent`,
  [attempt.venue_id, policy.paidMailComplaintMinimum]);
  if (!limit?.reason) return;

  const pauseId = randomUUID();
  const {rows:[pause]} = await client.query<{operator_required:boolean}>(`INSERT INTO paid_mail_pauses(venue_id,pause_id,paused_at,reason,operator_required)
    VALUES($1,$2,clock_timestamp(),$3,false)
    ON CONFLICT(venue_id) DO UPDATE SET pause_id=EXCLUDED.pause_id,paused_at=EXCLUDED.paused_at,
      reason=EXCLUDED.reason,resumed_at=NULL,
      operator_required=EXCLUDED.paused_at<paid_mail_pauses.paused_at+interval '720 hours'
    RETURNING operator_required`,
  [attempt.venue_id, pauseId, limit.reason]);
  if (policy.paidMailNotices) {
    await policy.paidMailNotices.outbox.enqueuePaidMailPause(client, {
      venueId: attempt.venue_id, organisationId: attempt.organisation_id, venueName: attempt.display_name,
      pauseId, operatorRequired: pause!.operator_required,
    }, policy.paidMailNotices.operatorAccountId);
  }
}
