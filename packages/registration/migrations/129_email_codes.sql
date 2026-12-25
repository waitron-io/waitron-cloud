CREATE TABLE cloud_email_codes (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL,
  sent_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  proved_at timestamptz,
  consumed_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 minutes')
);
CREATE INDEX cloud_email_codes_history_cleanup_idx ON cloud_email_codes (consumed_at, expires_at, token_hash);
ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_kind_check,
  ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN
    ('verification','password_reset','password_changed','service_alert','sign_in_check','email_change',
     'email_changed','operator_notice','owner_transfer','venue_signing_lost','email_recovery','paid_mail_pause','billing_trial_reminder','menu_blocked',
     'contact_message','report_receipt','backup_downloaded','email_code'));
