import type {Pool} from 'pg';
import {transaction, type EmailOutbox} from '@waitron-cloud/registration';
import type {AccountRateLimiter} from './rate-limit.ts';
import {operatorNoticeRecipient} from './signup-limits.ts';

const warnAboveBytes = 256 * 1024 * 1024;
// backup_points_catalogue covers these conditions, so each venue reads only its kept copies.
const kept = (alias: string) =>
  `${alias}.venue_id=l.venue_id AND ${alias}.kind='snapshot' AND NOT ${alias}.deleting AND ${alias}.deleted_at IS NULL`;
// p.verification keeps the last checker's answer. backup_point_qualification returns every copy to
// pending when the checker changes, which would warn about every venue until the recheck ends.
// Age uses Cloud's own clock: captured_at comes from the box.
const problems = `SELECT * FROM (
  SELECT l.venue_id AS "venueId",array_remove(ARRAY[
    CASE WHEN (SELECT p.verification FROM backup_points p WHERE ${kept('p')} AND p.verification<>'pending'
      ORDER BY p.captured_at DESC,p.id DESC LIMIT 1)='failed' THEN 'refused' END,
    CASE WHEN EXISTS(SELECT 1 FROM backup_points p JOIN backup_captures c ON c.id=p.id
      WHERE ${kept('p')} AND p.verification='pending' AND c.created_at<clock_timestamp()-interval '24 hours'
        AND NOT EXISTS(SELECT 1 FROM backup_points n WHERE ${kept('n')} AND n.verification='verified'
          AND (n.captured_at,n.id)>(p.captured_at,p.id))) THEN 'unchecked' END,
    CASE WHEN (SELECT p.size FROM backup_points p WHERE ${kept('p')}
      ORDER BY p.captured_at DESC,p.id DESC LIMIT 1)>$1 THEN 'large' END],NULL) AS reasons
  FROM backup_locations l
  WHERE EXISTS(SELECT 1 FROM installations i WHERE i.venue_id=l.venue_id AND i.revoked_at IS NULL)
) venue WHERE reasons<>'{}' ORDER BY "venueId"`;

/** Tells the operator at most once a day about every venue whose Cloud backups need attention. */
export async function warnAboutBackups(pool: Pool, limiter: AccountRateLimiter, outbox: EmailOutbox, operator: string | undefined) {
  const warned = await transaction(pool, async client => {
    const {rows: venues} = await client.query<{venueId: string; reasons: ('refused' | 'unchecked' | 'large')[]}>(problems, [warnAboveBytes]);
    if (!venues.length) return;
    const recipient = operator ? await operatorNoticeRecipient(client, operator) : undefined;
    // A day spent only logging must not delay the first email once an operator can be reached.
    const subject = recipient ? 'email' : 'log';
    if (!(await limiter.consume([{scope: 'backup-alarm', subject, limit: 1, windowSeconds: 86400}], client)).allowed) return;
    if (operator && recipient) await outbox.enqueue(client, 'operator_notice', {
      email: recipient.email, locale: recipient.locale ?? 'en', event: 'backup_alarm', accountId: operator, venues,
    });
    return venues;
  });
  if (warned) console.warn('Cloud backup problems', warned.map(({venueId, reasons}) => `${venueId} ${reasons.join('+')}`).join(', '));
}
