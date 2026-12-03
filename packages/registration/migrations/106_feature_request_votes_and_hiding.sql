ALTER TABLE country_feature_requests
  ADD COLUMN public_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  ADD COLUMN hidden_at timestamptz;

CREATE TABLE country_feature_request_votes (
  request_id bigint NOT NULL REFERENCES country_feature_requests(id),
  organisation_id uuid NOT NULL REFERENCES organisations(id),
  PRIMARY KEY (request_id, organisation_id)
);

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
    'feature_request.hidden'
  )),
  DROP CONSTRAINT security_audit_events_subject_kind_check,
  ADD CONSTRAINT security_audit_events_subject_kind_check CHECK (subject_kind IN (
    'pairing_request', 'installation', 'recovery', 'replacement', 'support_grant', 'venue', 'feature_request'
  ));
