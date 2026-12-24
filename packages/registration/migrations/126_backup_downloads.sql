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

ALTER TABLE security_audit_events DROP CONSTRAINT security_audit_events_event_type_check,ADD CONSTRAINT security_audit_events_event_type_check CHECK (event_type IN ( 'backup.downloaded','pairing.cloud_approved', 'pairing.local_approved', 'installation.credentials_renewed', 'installation.revoked', 'recovery.approved', 'replacement.approved', 'support.granted', 'support.revoked', 'support.accessed', 'venue.viewed', 'venue.view_refused', 'venue.address_lookup_stopped', 'venue.address_lookup_allowed', 'venue.paid_mail_resumed', 'feature_request.hidden', 'feature_request_comment.hidden', 'installation.staff_reports_read', 'installation.staff_reports_listed', 'installation.bug_status_changed', 'installation.bug_status_change_refused', 'account.email_displayed', 'venue.address_lookup_refused', 'venue.paid_mail_resume_refused', 'feature_request.hide_refused', 'feature_request_comment.hide_refused' ));
