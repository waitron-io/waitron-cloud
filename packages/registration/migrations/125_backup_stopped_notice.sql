-- First, so that this waits for a working email worker before it holds any lock the worker needs.
ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_attempts_check,
  ADD CONSTRAINT email_outbox_attempts_check CHECK (attempts BETWEEN 0 AND
    CASE WHEN kind IN ('menu_blocked','contact_message','report_receipt','operator_notice') THEN 100 ELSE 8 END);

-- When the operator was told that this venue's box stopped sending copies; empty again once told a copy arrived.
ALTER TABLE backup_locations ADD COLUMN stopped_told_at timestamptz;
