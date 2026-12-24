ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_kind_check,
  ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN
    ('verification','password_reset','password_changed','service_alert','sign_in_check','email_change',
     'email_changed','operator_notice','owner_transfer','venue_signing_lost','email_recovery','paid_mail_pause','billing_trial_reminder','menu_blocked',
     'contact_message','report_receipt','backup_downloaded')),
  DROP CONSTRAINT email_outbox_notice_token_check,
  ADD CONSTRAINT email_outbox_notice_token_check CHECK ((kind IN
    ('password_changed','service_alert','email_changed','operator_notice','owner_transfer','venue_signing_lost','paid_mail_pause','billing_trial_reminder','menu_blocked',
     'contact_message','report_receipt','backup_downloaded'))
    = (token_hash IS NULL));
