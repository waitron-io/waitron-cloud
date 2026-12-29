/** Whether an ordered copy's pass still counts under today's checker. backup_point_qualification (q) cannot say: it returns
    every ordered copy to pending. */
const passCountsSql=(alias:string)=>`${alias}.verification='verified' AND EXISTS(SELECT 1 FROM backup_verification_attempts attempt
  JOIN backup_verification_policy policy ON policy.id=1 AND policy.release_ready AND policy.revision=attempt.policy_revision
  WHERE attempt.point_id=${alias}.id AND attempt.id=${alias}.current_evidence_id)`;
/** Deleting a copy must not look like a bad or missing backup, nor hide one: an ordered copy is still monitored, but only while its pass counts. */
export const monitoredCopySql=(alias:string)=>`(NOT ${alias}.deleting AND ${alias}.deleted_at IS NULL OR ${alias}.ordered_at IS NOT NULL AND ${passCountsSql(alias)})`;
export const monitoredResultSql=(alias:string)=>`CASE WHEN ${alias}.ordered_at IS NULL THEN COALESCE(q.current_verification,'pending') WHEN ${passCountsSql(alias)} THEN 'verified' ELSE 'pending' END`;

// A checker upgrade or deletion order alone must not trigger a weekly owner warning.
// Admission keeps a later invalid verdict at failed through inconclusive retries.
export const lastWeeklyPassSql=(venue:string)=>`(SELECT max(p.captured_at) FROM backup_points p
 WHERE p.venue_id=${venue} AND p.kind='snapshot'
 AND (p.verification='verified' OR p.verification='pending' AND
  EXISTS(SELECT 1 FROM backup_verification_attempts a WHERE a.point_id=p.id
   AND a.admitted_at IS NOT NULL AND a.status='passed'))
 AND (p.ordered_at IS NOT NULL OR NOT p.deleting AND p.deleted_at IS NULL))`;
