ALTER TABLE backup_recovery_requests ADD COLUMN live_requested boolean NOT NULL DEFAULT false
 CHECK (NOT live_requested OR protocol_version IS NOT DISTINCT FROM 2);

ALTER TABLE backup_recoveries ADD COLUMN live_digest text
 CHECK (live_digest ~ '^[0-9a-f]{64}$');
