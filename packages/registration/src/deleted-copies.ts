/** Whether an ordered copy's pass still counts under today's checker. backup_point_qualification (q) cannot say: it returns
    every ordered copy to pending. */
const passCountsSql=(alias:string)=>`${alias}.verification='verified' AND EXISTS(SELECT 1 FROM backup_verification_attempts attempt
  JOIN backup_verification_policy policy ON policy.id=1 AND policy.release_ready AND policy.revision=attempt.policy_revision
  WHERE attempt.point_id=${alias}.id AND attempt.id=${alias}.current_evidence_id)`;
/** Deleting a copy must not look like a bad or missing backup, nor hide one: an ordered copy is still monitored, but only while its pass counts. */
export const monitoredCopySql=(alias:string)=>`(NOT ${alias}.deleting AND ${alias}.deleted_at IS NULL OR ${alias}.ordered_at IS NOT NULL AND ${passCountsSql(alias)})`;
export const monitoredResultSql=(alias:string)=>`CASE WHEN ${alias}.ordered_at IS NULL THEN COALESCE(q.current_verification,'pending') WHEN ${passCountsSql(alias)} THEN 'verified' ELSE 'pending' END`;

// Keep the failed capture as the dividing line even if it is deleted or rechecked.
export const liveFailureSql=(installation:string,remembered:string,unsent:string)=>`
 SELECT f.id,EXISTS(SELECT 1 FROM backup_points p JOIN backup_point_qualification q ON q.point_id=p.id
  WHERE p.installation_id=f.installation_id AND p.kind='snapshot' AND (p.captured_at>f.captured_at OR p.id=f.id AND ${unsent})
   AND ${monitoredResultSql('p')}='verified') AS recovered
 FROM backup_points f LEFT JOIN backup_point_qualification q ON q.point_id=f.id
 WHERE f.installation_id=${installation} AND f.kind='snapshot' AND (f.id=${remembered} OR q.current_verification='failed')
 ORDER BY f.captured_at DESC,f.id DESC LIMIT 1`;
