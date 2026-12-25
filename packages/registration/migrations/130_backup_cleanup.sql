-- The number of different days whose copies were due when the clean-up refused, and the number the operator allowed.
ALTER TABLE backup_locations ADD COLUMN cleanup_due integer CHECK (cleanup_due > 0), ADD COLUMN cleanup_allowed integer CHECK (cleanup_allowed > 0);
-- A stored copy without a record: when it was last seen.
ALTER TABLE backup_captures ADD COLUMN unrecorded_at timestamptz;
-- Set at go-live. Only such a copy may go on its date alone.
ALTER TABLE backup_points ADD COLUMN practice boolean NOT NULL DEFAULT false;
UPDATE backup_points SET practice = true WHERE keep_until IS NOT NULL;
ALTER TABLE backup_jobs DROP CONSTRAINT backup_jobs_last_error_check,
  ADD CONSTRAINT backup_jobs_last_error_check CHECK (last_error IN
    ('operation_failed','verification_failed','verification_unavailable','key_unavailable','attempts_exhausted',
     'no_checked_copy','too_many_due','clock_wrong','second_place_unknown','copy_on_its_way','copy_state_unknown','copy_still_stored','storage_refused'));
