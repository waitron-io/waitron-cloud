CREATE TABLE paid_mail_pauses (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 pause_id uuid NOT NULL UNIQUE,
 paused_at timestamptz NOT NULL,
 reason text NOT NULL CHECK (reason IN ('hard_bounce','complaint')),
 operator_required boolean NOT NULL,
 resumed_at timestamptz CHECK (resumed_at >= paused_at)
);

ALTER TABLE relay_messages DROP CONSTRAINT relay_messages_reason_check,
 ADD CONSTRAINT relay_messages_reason_check CHECK (reason IN
  ('expired','cancelled','payload_unavailable','refused','uncertain','paid_mail_paused'));

ALTER TABLE relay_messages DROP CONSTRAINT relay_state_reason,
 ADD CONSTRAINT relay_state_reason CHECK (
  (state IN ('queued','sending','accepted') AND reason IS NULL)
  OR (state='uncertain' AND reason IS NOT DISTINCT FROM 'uncertain')
  OR (state='failed' AND reason IS NOT NULL AND reason IN ('payload_unavailable','refused'))
  OR (state='expired' AND reason IS NOT DISTINCT FROM 'expired')
  OR (state='cancelled' AND reason IS NOT NULL AND reason IN ('cancelled','paid_mail_paused'))
 );
