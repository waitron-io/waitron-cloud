ALTER TABLE cloud_accounts ADD COLUMN recovery_enrollment_required boolean NOT NULL DEFAULT false;

ALTER TABLE password_reset_requests
  ADD COLUMN recovery_warning_id uuid REFERENCES email_outbox(id) ON DELETE SET NULL,
  DROP CONSTRAINT password_reset_requests_purpose_check,
  DROP CONSTRAINT owner_recovery_mailbox,
  ADD CONSTRAINT password_reset_requests_purpose_check CHECK (purpose IN ('password_reset','owner_recovery','email_recovery')),
  ADD CONSTRAINT owner_recovery_mailbox CHECK (
    (purpose='password_reset' AND recovery_id IS NULL AND mailbox_proven_at IS NULL)
    OR (purpose='owner_recovery' AND recovery_id IS NOT NULL AND mailbox_proven_at IS NOT NULL)
    OR (purpose='email_recovery' AND account_id IS NOT NULL AND recovery_id IS NULL AND mailbox_proven_at IS NOT NULL)),
  ADD CONSTRAINT recovery_warning_purpose CHECK (recovery_warning_id IS NULL OR purpose='email_recovery');

CREATE UNIQUE INDEX password_reset_requests_live_email_recovery_idx ON password_reset_requests(account_id)
  WHERE purpose='email_recovery' AND consumed_at IS NULL;

ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_kind_check CHECK(kind IN
 ('verification','password_reset','password_changed','service_alert','sign_in_check','email_change','email_changed','operator_notice','owner_transfer','venue_signing_lost','email_recovery'));
