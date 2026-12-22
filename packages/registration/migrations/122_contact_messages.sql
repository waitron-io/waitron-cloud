-- First, so that this waits for a working email worker before it holds any lock the worker needs.
ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_kind_check,
  ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN
    ('verification','password_reset','password_changed','service_alert','sign_in_check','email_change',
     'email_changed','operator_notice','owner_transfer','venue_signing_lost','email_recovery','paid_mail_pause','billing_trial_reminder','menu_blocked',
     'contact_message','report_receipt')),
  DROP CONSTRAINT email_outbox_notice_token_check,
  ADD CONSTRAINT email_outbox_notice_token_check CHECK ((kind IN
    ('password_changed','service_alert','email_changed','operator_notice','owner_transfer','venue_signing_lost','paid_mail_pause','billing_trial_reminder','menu_blocked',
     'contact_message','report_receipt'))
    = (token_hash IS NULL)),
  DROP CONSTRAINT email_outbox_attempts_check,
  ADD CONSTRAINT email_outbox_attempts_check CHECK (attempts BETWEEN 0 AND CASE WHEN kind IN ('menu_blocked','contact_message','report_receipt') THEN 100 ELSE 8 END);

-- The queued email holds what was typed; this row only says which form it came from.
CREATE TABLE contact_messages (
  outbox_id uuid PRIMARY KEY REFERENCES email_outbox(id) ON DELETE CASCADE,
  form text NOT NULL CHECK (form IN ('report', 'contact')),
  -- The operator told if this email is never delivered. No foreign key: locking cloud_accounts here
  -- could deadlock with an account change that then queues an email.
  alert_account_id uuid
);
