ALTER TABLE security_audit_events
  DROP CONSTRAINT security_audit_events_event_type_check,
  ADD CONSTRAINT security_audit_events_event_type_check CHECK (event_type IN (
    'pairing.cloud_approved',
    'pairing.local_approved',
    'installation.credentials_renewed',
    'installation.revoked',
    'recovery.approved',
    'replacement.approved',
    'support.granted',
    'support.revoked',
    'support.accessed',
    'venue.viewed',
    'venue.address_lookup_stopped',
    'venue.address_lookup_allowed',
    'venue.paid_mail_resumed',
    'feature_request.hidden',
    'feature_request_comment.hidden',
    'installation.staff_reports_read',
    'venue.address_lookup_refused',
    'venue.paid_mail_resume_refused',
    'feature_request.hide_refused',
    'feature_request_comment.hide_refused'
  ));
