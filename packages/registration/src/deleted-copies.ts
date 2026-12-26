/** Deleting a copy must not look like a bad or missing backup, nor hide one: an ordered copy still counts for its check, but only if it had passed. */
export const countsForChecksSql=(alias:string)=>`(NOT ${alias}.deleting AND ${alias}.deleted_at IS NULL OR ${alias}.ordered_at IS NOT NULL AND ${alias}.verification='verified')`;
/** backup_point_qualification (q) returns a copy to pending once it is ordered. */
export const checkResultSql=(alias:string)=>`CASE WHEN ${alias}.ordered_at IS NOT NULL THEN ${alias}.verification ELSE COALESCE(q.current_verification,'pending') END`;
