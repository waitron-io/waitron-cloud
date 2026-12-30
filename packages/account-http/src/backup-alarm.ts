import type {Pool} from 'pg';
import {transaction, type BackupProblemVenue, type EmailOutbox} from '@waitron-cloud/registration';
import {weeklyServiceSql} from '@waitron-cloud/backups/catalogue';
import {keptUncheckedSql, monthNotCopiedSql, passedCheckSql} from '@waitron-cloud/backups/retention';
import type {AccountRateLimiter} from './rate-limit.ts';
import {operatorNoticeRecipient} from './signup-limits.ts';

const passed = (alias: string) => passedCheckSql(alias, 'alarm');
const warnAboveBytes = 256 * 1024 * 1024;
// backup_points_catalogue covers these conditions, so each venue reads only its kept and ordered copies.
const kept = (alias: string) =>
  `${alias}.venue_id=l.venue_id AND ${alias}.kind='snapshot' AND NOT ${alias}.deleting AND ${alias}.deleted_at IS NULL`;
// An ordered copy counts by its stored result: unlike monitoring's rule, a new checker must not alarm at once.
const counted = (alias: string) => `${alias}.venue_id=l.venue_id AND ${alias}.kind='snapshot'
  AND (NOT ${alias}.deleting AND ${alias}.deleted_at IS NULL OR ${alias}.ordered_at IS NOT NULL AND ${alias}.verification='verified')`;
const sent = (alias: string) => `${alias}.venue_id=l.venue_id AND ${alias}.kind='snapshot'
  AND (NOT ${alias}.deleting AND ${alias}.deleted_at IS NULL OR ${alias}.ordered_at IS NOT NULL)`;
const fileTime = (alias: string) => `CASE WHEN ${alias}.weekly THEN
  (SELECT created_at FROM backup_captures WHERE id=${alias}.id) ELSE ${alias}.captured_at END`;
const newestIsLarge = (which: (alias: string) => string) =>
  `(SELECT p.size FROM backup_points p WHERE ${which('p')} ORDER BY p.captured_at DESC,p.id DESC LIMIT 1)>$1`;
// Age uses Cloud's own clock: captured_at comes from the box.
const problems = `SELECT * FROM (
  SELECT l.venue_id AS "venueId",l.cleanup_due AS "dueDays",ARRAY(SELECT c.id FROM backup_captures c
      WHERE c.venue_id=l.venue_id AND c.cleaned_at IS NULL AND c.unrecorded_at IS NOT NULL ORDER BY c.created_at,c.id LIMIT 5) AS files,
    array_remove(CASE WHEN EXISTS(SELECT 1 FROM installations i WHERE i.venue_id=l.venue_id AND i.revoked_at IS NULL) THEN ARRAY[
    CASE WHEN (SELECT p.verification FROM backup_points p WHERE ${counted('p')} AND p.verification<>'pending'
      ORDER BY ${fileTime('p')} DESC,p.id DESC LIMIT 1)='failed' THEN 'refused' END,
    CASE WHEN EXISTS(SELECT 1 FROM backup_points p JOIN backup_captures c ON c.id=p.id
      WHERE ${kept('p')} AND p.verification<>'failed' AND c.created_at<clock_timestamp()-interval '24 hours'
        AND (NOT EXISTS(SELECT 1 FROM backup_verification_policy WHERE id=1 AND release_ready)
          OR NOT (${passed('p')}) AND NOT EXISTS(SELECT 1 FROM backup_points n WHERE ${counted('n')} AND ${passed('n')}
            AND (${fileTime('n')},n.id)>(${fileTime('p')},p.id)))) THEN 'unchecked' END,
    -- A small newest copy that its owner deleted must not bring back an older large one.
    CASE WHEN ${newestIsLarge(kept)} AND ${newestIsLarge(sent)} THEN 'large' END] ELSE '{}' END
    -- A venue whose box was removed still has copies to clean up.
    -- At 24 hours the clean-up's own reason could come first and use up the day's email.
    || CASE WHEN EXISTS(SELECT 1 FROM backup_points p JOIN backup_captures c ON c.id=p.id WHERE p.venue_id=l.venue_id AND ${monthNotCopiedSql}
      AND EXISTS(SELECT 1 FROM backup_verifications v WHERE v.point_id=p.id AND v.outcome='verified'
        AND v.checked_at<clock_timestamp()-interval '23 hours')) THEN 'month_not_copied' END
    || CASE WHEN EXISTS(SELECT 1 FROM backup_points p JOIN backup_jobs j ON j.kind='verify' AND j.target_id=p.id AND j.status='failed'
      WHERE ${kept('p')} AND ${keptUncheckedSql(weeklyServiceSql('l.installation_id'), 'clock_timestamp()')}) THEN 'check_gave_up' END
    || CASE WHEN l.cleanup_due IS NOT NULL THEN 'too_many_due' END
    || ARRAY(SELECT DISTINCT CASE COALESCE(j.last_error,'') WHEN '' THEN 'cleanup_not_run' WHEN 'attempts_exhausted' THEN 'operation_failed' ELSE j.last_error END
      -- A job counts, even a missing one, only while it has something to look after.
      FROM (SELECT 'retention' AS kind WHERE EXISTS(SELECT 1 FROM backup_points p WHERE p.venue_id=l.venue_id AND p.kind='snapshot' AND p.deleted_at IS NULL)
        UNION ALL SELECT 'incoming' WHERE EXISTS(SELECT 1 FROM backup_captures c WHERE c.venue_id=l.venue_id AND c.cleaned_at IS NULL)) work
      LEFT JOIN backup_jobs j ON j.venue_id=l.venue_id AND j.kind=work.kind WHERE j.last_error IS DISTINCT FROM 'too_many_due'
        AND COALESCE(j.last_success_at,(SELECT min(k.created_at) FROM backup_key_versions k WHERE k.venue_id=l.venue_id))<clock_timestamp()-interval '24 hours' ORDER BY 1)
    || CASE WHEN EXISTS(SELECT 1 FROM backup_captures c WHERE c.venue_id=l.venue_id AND c.cleaned_at IS NULL AND c.unrecorded_at IS NOT NULL) THEN 'unrecorded' END,NULL) AS reasons
  FROM backup_locations l
) venue WHERE reasons<>'{}' ORDER BY "venueId"`;

const logVenues = (venues: {venueId: string; reasons: string[]}[]) =>
  console.warn('Cloud backup problems', venues.map(({venueId, reasons}) => `${venueId} ${reasons.join('+')}`).join(', '));

/** Tells the operator at most once a day about every venue whose Cloud backups need attention. */
export async function warnAboutBackups(pool: Pool, limiter: AccountRateLimiter, outbox: EmailOutbox, operator: string | undefined) {
  const warned = await transaction(pool, async client => {
    const {rows} = await client.query<BackupProblemVenue & {dueDays: number | null; files: string[]}>(problems, [warnAboveBytes]);
    if (!rows.length) return;
    const venues: BackupProblemVenue[] = rows.map(({venueId, reasons, dueDays, files}) =>
      ({venueId, reasons, ...(dueDays ? {dueDays} : {}), ...(files.length ? {files} : {})}));
    const recipient = operator ? await operatorNoticeRecipient(client, operator) : undefined;
    // A day spent only logging must not delay the first email once an operator can be reached.
    const subject = recipient ? 'email' : 'log';
    if (!(await limiter.consume([{scope: 'backup-alarm', subject, limit: 1, windowSeconds: 86400}], client)).allowed) return;
    if (operator && recipient) await outbox.enqueue(client, 'operator_notice', {
      email: recipient.email, locale: recipient.locale ?? 'en', event: 'backup_alarm', accountId: operator, venues,
    });
    return venues;
  });
  if (warned) logVenues(warned);
}

// Any arrival counts, even a refused or deleted copy. At either warning the last arrival was
// at least three days old. Keep this recovery boundary stable across a change of schedule.
// A recent connection alone can be the first after a closure, so require a day since a late renewal.
// stopped_told_at is compared outside the subqueries: after another server saves, PostgreSQL rereads only the
// locked row.
const arrived = "newest.at>l.stopped_told_at-interval '3 days'";
const stoppedOrArrived = `SELECT l.venue_id AS "venueId",(${arrived}) IS NOT TRUE AS stopped,service.weekly FROM backup_locations l
  CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM installation_services s JOIN installations i ON i.id=s.installation_id
    WHERE i.venue_id=l.venue_id AND i.revoked_at IS NULL AND s.service='retained_snapshots'
      AND s.state<>'unconfigured' AND s.configuration->>'schedule'='weekly') AS weekly) service
  CROSS JOIN LATERAL (SELECT max(c.created_at) AS at FROM backup_points p JOIN backup_captures c ON c.id=p.id WHERE ${sent('p')}) newest
  CROSS JOIN LATERAL (SELECT GREATEST(newest.at,k.created_at) AS at,k.created_at AS placed FROM backup_key_versions k
    WHERE k.venue_id=l.venue_id AND k.version=l.active_key_version OFFSET 0) since
  WHERE ${arrived} OR (l.stopped_told_at IS NULL OR l.stopped_told_at<since.placed) AND EXISTS(SELECT 1 FROM installations i
    JOIN installation_services s ON s.installation_id=i.id AND s.service='retained_snapshots' AND s.state<>'unconfigured'
    WHERE i.venue_id=l.venue_id AND i.revoked_at IS NULL AND i.last_contact_at>clock_timestamp()-interval '15 minutes'
      AND EXISTS(SELECT 1 FROM security_audit_events e JOIN venues v ON v.id=e.venue_id AND v.organisation_id=e.organisation_id
        WHERE v.id=l.venue_id AND e.event_type='installation.credentials_renewed' AND e.subject_id=i.id
          AND e.occurred_at>since.at+CASE WHEN service.weekly THEN interval '8 days' ELSE interval '2 days' END AND e.occurred_at<clock_timestamp()-interval '1 day'))
  ORDER BY 1 FOR NO KEY UPDATE OF l SKIP LOCKED`;

/** Only stopped warnings require a connected box with scheduled backups configured. Arrival notices follow the earlier warning. */
export async function warnAboutStoppedBackups(pool: Pool, limiter: AccountRateLimiter, outbox: EmailOutbox, operator: string | undefined) {
  const warned = await transaction(pool, async client => {
    // Compiling this query takes far longer than running it.
    await client.query('SET LOCAL jit=off');
    const {rows} = await client.query<{venueId: string; stopped: boolean; weekly: boolean}>(stoppedOrArrived);
    if (!rows.length) return;
    const venues = rows.map(({venueId, stopped, weekly}): BackupProblemVenue =>
      ({venueId, reasons: [!stopped ? 'arrived' : weekly ? 'weekly_stopped' : 'stopped']}));
    const recipient = operator ? await operatorNoticeRecipient(client, operator) : undefined;
    // With nobody to tell, nothing is saved, so the email goes once an operator can be reached.
    if (!operator || !recipient) return (await limiter.consume([{scope: 'backup-stopped', subject: 'log', limit: 1, windowSeconds: 86400}], client)).allowed
      ? venues : undefined;
    await outbox.enqueue(client, 'operator_notice', {
      email: recipient.email, locale: recipient.locale ?? 'en', event: 'backup_alarm', accountId: operator, venues,
    });
    await client.query(`UPDATE backup_locations l SET stopped_told_at=CASE WHEN told.stopped THEN clock_timestamp() END
      FROM unnest($1::uuid[],$2::boolean[]) told(venue_id,stopped) WHERE l.venue_id=told.venue_id`,
    [rows.map(row => row.venueId), rows.map(row => row.stopped)]);
    return venues;
  });
  if (warned) logVenues(warned);
}
