-- When the operator was told that this venue's box stopped sending copies; empty again once told a copy arrived.
-- First, because application code that uses both tables takes this one first, the running account server's daily
-- alarm for one.
ALTER TABLE backup_locations ADD COLUMN stopped_told_at timestamptz;

ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_attempts_check,
  ADD CONSTRAINT email_outbox_attempts_check CHECK (attempts BETWEEN 0 AND
    CASE WHEN kind IN ('menu_blocked','contact_message','report_receipt','operator_notice') THEN 100 ELSE 8 END);
