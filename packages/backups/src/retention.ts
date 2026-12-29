/** Display and deletion use UTC calendar arithmetic, independent of connection time zones. */
export const retentionExpirySql = "(GREATEST(p.captured_at,(SELECT c.created_at FROM backup_captures c WHERE c.id=p.id)) AT TIME ZONE 'UTC' + CASE WHEN p.retention='daily' AND p.paris_month IS NULL THEN interval '30 days' ELSE interval '12 months' END) AT TIME ZONE 'UTC'";
// A late weekly delivery has its own alarm. Only cleanup needs a recent pass for those files.
// A checker change can move the due date without a pass, so check both dates.
export const passedCheckSql = (alias: string, purpose: 'retention' | 'alarm' = 'retention') => `(${alias}.verification='verified' AND NOT EXISTS(SELECT 1 FROM backup_jobs j
  WHERE j.kind='verify' AND j.target_id=${alias}.id AND j.status<>'completed' AND j.available_at<clock_timestamp()-interval '24 hours')
  AND EXISTS(SELECT 1 FROM backup_verifications c WHERE c.point_id=${alias}.id AND c.outcome='verified' AND (
    ${purpose === 'alarm' ? alias + '.weekly OR ' : ''}c.checked_at>clock_timestamp()-interval '8 days')))`;
/** A checked weekly file p that stands in the owner's list. */
export const checkedWeekSql = `p.weekly AND p.kind='snapshot' AND NOT p.practice
          AND NOT p.deleting AND p.deleted_at IS NULL AND p.verification='verified'`;
/** A checked weekly file p, uploaded as c, whose month has no copy in the second place that counts.
 * A practice copy or one that failed its check does not count; one deleted since does. */
export const monthNotCopiedSql = `${checkedWeekSql}
          AND NOT EXISTS(SELECT 1 FROM backup_points m WHERE m.venue_id=p.venue_id
            AND NOT m.practice AND m.verification<>'failed' AND m.paris_month=date_trunc('month',c.created_at AT TIME ZONE 'UTC')::date)`;
/** The copy to keep comes first. The clean-up and the owner's page must use the same order. */
export const keepOrderSql = (alias: string) => `${passedCheckSql(alias)} DESC,${alias}.captured_at DESC,${alias}.id DESC`;
// Daily service can have nine days due after a week without cleanup.
// Many failed weekly uploads can come due together when the next one passes.
export const maxDueDays = 10;
