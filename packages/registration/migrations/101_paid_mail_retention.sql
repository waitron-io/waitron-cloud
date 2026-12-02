-- A sealed recipient set is deleted only as a unit with the attempt that owns it.
DO $$
DECLARE old_fk name;
BEGIN
 SELECT conname INTO STRICT old_fk FROM pg_constraint
 WHERE contype='f' AND conrelid='mail_attempt_recipients'::regclass AND confrelid='mail_attempts'::regclass;
 EXECUTE format('ALTER TABLE mail_attempt_recipients DROP CONSTRAINT %I',old_fk);
END $$;
ALTER TABLE mail_attempt_recipients ADD CONSTRAINT mail_attempt_recipients_attempt_fkey
 FOREIGN KEY(attempt_tag,country,provider_account_id,region)
 REFERENCES mail_attempts(attempt_tag,country,provider_account_id,region) ON DELETE CASCADE;

-- Feedback deletion checks references while the provider scope is locked.
CREATE INDEX mail_suppressions_event_idx ON mail_suppressions(event_id,country,provider_account_id,region);

CREATE FUNCTION require_paid_mail_retention_delete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_installation uuid; source_message uuid;
BEGIN
 -- Match lockMailScope. Refuse direct deletes without the lock instead of taking it after a row lock.
 IF current_schema()<>TG_TABLE_SCHEMA OR NOT EXISTS (
   SELECT 1 FROM pg_catalog.pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
    AND granted AND mode='ExclusiveLock' AND objsubid=2 AND classid=hashtext(TG_TABLE_SCHEMA)::oid
    AND objid=hashtext(format('["waitron-mail-scope-v1","%s","%s","%s"]',OLD.country,OLD.provider_account_id,OLD.region))::oid
 ) THEN RAISE EXCEPTION 'mail_binding_immutable'; END IF;

 IF TG_TABLE_NAME='mail_attempt_recipients' THEN
   IF EXISTS (SELECT 1 FROM mail_attempts WHERE attempt_tag=OLD.attempt_tag) THEN RAISE EXCEPTION 'mail_binding_immutable'; END IF;
   RETURN OLD;
 ELSIF TG_TABLE_NAME='mail_feedback_events' THEN
   SELECT installation_id,queue_id INTO source_installation,source_message
   FROM mail_attempts WHERE attempt_tag=OLD.attempt_tag AND purpose='venue-email';
   IF OLD.recorded_at>statement_timestamp()-interval '744 hours'
    OR (OLD.kind IN ('hard_bounce','complaint','provider_suppressed') AND OLD.event_time>=statement_timestamp()-interval '31 days'
      AND EXISTS (SELECT 1 FROM relay_messages WHERE installation_id=source_installation AND message_id=source_message))
   THEN RAISE EXCEPTION 'mail_binding_immutable'; END IF;
 ELSE
   IF OLD.purpose<>'venue-email' THEN RAISE EXCEPTION 'mail_binding_immutable'; END IF;
   source_installation:=OLD.installation_id;
   source_message:=OLD.queue_id;
   IF TG_TABLE_NAME='mail_attempts' THEN
     IF OLD.admitted_at>statement_timestamp()-interval '744 hours' OR EXISTS (
       SELECT 1 FROM relay_messages m WHERE m.installation_id=source_installation AND m.message_id=source_message
       AND (m.state IN ('queued','sending') OR NOT EXISTS (
         SELECT 1 FROM mail_attempts a WHERE a.purpose='venue-email' AND a.installation_id=source_installation
           AND a.queue_id=source_message AND (a.admitted_at,a.attempt)>(OLD.admitted_at,OLD.attempt)))
     ) THEN RAISE EXCEPTION 'mail_binding_immutable'; END IF;
   ELSIF EXISTS (SELECT 1 FROM relay_messages WHERE installation_id=source_installation AND message_id=source_message) THEN
     RAISE EXCEPTION 'mail_binding_immutable';
   END IF;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM relay_reservations WHERE installation_id=source_installation AND message_id=source_message AND paid)
 THEN RAISE EXCEPTION 'mail_binding_immutable'; END IF;
 RETURN OLD;
END $$;

DROP TRIGGER mail_queue_scopes_immutable ON mail_queue_scopes;
DROP TRIGGER mail_attempts_immutable ON mail_attempts;
DROP TRIGGER mail_attempt_recipients_immutable ON mail_attempt_recipients;
DROP TRIGGER mail_events_immutable ON mail_feedback_events;
CREATE TRIGGER mail_queue_scopes_immutable BEFORE UPDATE ON mail_queue_scopes FOR EACH ROW EXECUTE FUNCTION preserve_mail_binding();
CREATE TRIGGER mail_attempts_immutable BEFORE UPDATE ON mail_attempts FOR EACH ROW EXECUTE FUNCTION preserve_mail_binding();
CREATE TRIGGER mail_attempt_recipients_immutable BEFORE UPDATE ON mail_attempt_recipients FOR EACH ROW EXECUTE FUNCTION preserve_mail_binding();
CREATE TRIGGER mail_events_immutable BEFORE UPDATE ON mail_feedback_events FOR EACH ROW EXECUTE FUNCTION preserve_mail_binding();
CREATE TRIGGER mail_queue_scopes_retention BEFORE DELETE ON mail_queue_scopes FOR EACH ROW EXECUTE FUNCTION require_paid_mail_retention_delete();
CREATE TRIGGER mail_attempts_retention BEFORE DELETE ON mail_attempts FOR EACH ROW EXECUTE FUNCTION require_paid_mail_retention_delete();
CREATE TRIGGER mail_attempt_recipients_retention BEFORE DELETE ON mail_attempt_recipients FOR EACH ROW EXECUTE FUNCTION require_paid_mail_retention_delete();
CREATE TRIGGER mail_events_retention BEFORE DELETE ON mail_feedback_events FOR EACH ROW EXECUTE FUNCTION require_paid_mail_retention_delete();
