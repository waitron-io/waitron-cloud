ALTER TABLE relay_messages DROP CONSTRAINT relay_messages_reason_check,
 ADD CONSTRAINT relay_messages_reason_check CHECK (reason IN
  ('expired','cancelled','payload_unavailable','refused','recipient_refused','uncertain','paid_mail_paused'));

ALTER TABLE relay_messages DROP CONSTRAINT relay_state_reason,
 ADD CONSTRAINT relay_state_reason CHECK (
  (state IN ('queued','sending','accepted') AND reason IS NULL)
  OR (state='uncertain' AND reason IS NOT DISTINCT FROM 'uncertain')
  OR (state='failed' AND reason IS NOT NULL AND reason IN ('payload_unavailable','refused','recipient_refused'))
  OR (state='expired' AND reason IS NOT DISTINCT FROM 'expired')
  OR (state='cancelled' AND reason IS NOT NULL AND reason IN ('cancelled','paid_mail_paused'))
 );
