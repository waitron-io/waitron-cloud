/** Display and deletion use UTC calendar arithmetic, independent of connection time zones. */
export const retentionExpirySql = "(GREATEST(p.captured_at,(SELECT c.created_at FROM backup_captures c WHERE c.id=p.id)) AT TIME ZONE 'UTC' + CASE p.retention WHEN 'daily' THEN interval '30 days' ELSE interval '12 months' END) AT TIME ZONE 'UTC'";
/** A pass stops counting once the copy's next weekly check is a day late. backup_point_qualification is not used: it returns
    every copy to pending as soon as the checker changes, before anybody could recheck them. */
export const passedCheckSql = (alias: string) => `(${alias}.verification='verified' AND NOT EXISTS(SELECT 1 FROM backup_jobs j
  WHERE j.kind='verify' AND j.target_id=${alias}.id AND j.available_at<clock_timestamp()-interval '24 hours'))`;
/** The copy to keep comes first. The clean-up and the owner's page must use the same order. */
export const keepOrderSql = (alias: string) => `${passedCheckSql(alias)} DESC,${alias}.captured_at DESC,${alias}.id DESC`;
/** One a day, 30 days and 12 months: at most 9 after a week without clean-up. */
export const maxDueDays = 10;
