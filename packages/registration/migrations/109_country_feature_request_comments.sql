CREATE TABLE country_feature_request_comments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id bigint NOT NULL REFERENCES country_feature_requests(id),
  public_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  hidden_at timestamptz,
  CHECK (CASE WHEN hidden_at IS NULL THEN char_length(text) BETWEEN 1 AND 2000
    AND octet_length(text) <= 8192 ELSE text = '' END)
);
CREATE INDEX country_feature_request_comments_visible_latest
  ON country_feature_request_comments (request_id, id DESC) WHERE hidden_at IS NULL;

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
    'feature_request_comment.hidden'
  )),
  DROP CONSTRAINT security_audit_events_subject_kind_check,
  ADD CONSTRAINT security_audit_events_subject_kind_check CHECK (subject_kind IN (
    'pairing_request', 'installation', 'recovery', 'replacement', 'support_grant', 'venue', 'feature_request', 'feature_request_comment'
  ));
