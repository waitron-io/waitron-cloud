ALTER TABLE installation_error_reports
  DROP CONSTRAINT installation_error_reports_bug_status_check,
  ADD CONSTRAINT installation_error_reports_bug_status_check CHECK (
    (bug_issue_repository IS NULL AND bug_issue_number IS NULL AND bug_status IS NULL AND fixed_version IS NULL)
    OR (
      kind = 'staff' AND environment = 'test'
      AND bug_status IS NOT NULL AND bug_status IN ('open', 'in_progress', 'fixed')
      AND (bug_status = 'fixed') = (fixed_version IS NOT NULL)
      AND (
        (bug_issue_repository IS NULL AND bug_issue_number IS NULL)
        OR (
          bug_issue_repository IS NOT NULL AND bug_issue_repository IN ('clintongormley/waitron', 'waitron-io/waitron-cloud')
          AND bug_issue_number IS NOT NULL AND bug_issue_number > 0
        )
      )
    )
  );

ALTER TABLE security_audit_events
  ADD COLUMN bug_report_version text,
  ADD COLUMN bug_status text,
  ADD COLUMN bug_fixed_version text,
  ADD CONSTRAINT security_audit_events_bug_status_check CHECK (
    CASE WHEN event_type = 'installation.bug_status_changed' THEN
      bug_report_version IS NOT NULL AND bug_report_version ~ '^(0|[1-9][0-9]{0,9})(\.(0|[1-9][0-9]{0,9})){2}$'
      AND bug_status IS NOT NULL AND bug_status IN ('open', 'in_progress', 'fixed')
      AND (bug_status = 'fixed') = (bug_fixed_version IS NOT NULL)
      AND (bug_fixed_version IS NULL OR bug_fixed_version ~ '^(0|[1-9][0-9]{0,9})(\.(0|[1-9][0-9]{0,9})){2}$')
    ELSE bug_report_version IS NULL AND bug_status IS NULL AND bug_fixed_version IS NULL END
  ),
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
    'venue.view_refused',
    'venue.address_lookup_stopped',
    'venue.address_lookup_allowed',
    'venue.paid_mail_resumed',
    'feature_request.hidden',
    'feature_request_comment.hidden',
    'installation.staff_reports_read',
    'installation.staff_reports_listed',
    'installation.bug_status_changed',
    'installation.bug_status_change_refused',
    'account.email_displayed',
    'venue.address_lookup_refused',
    'venue.paid_mail_resume_refused',
    'feature_request.hide_refused',
    'feature_request_comment.hide_refused'
  ));
