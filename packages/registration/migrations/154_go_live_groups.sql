-- Usage belongs to the original business. Venue permissions follow the venue.
DO $$
DECLARE
  target regclass;
  venue_key name;
BEGIN
  FOREACH target IN ARRAY ARRAY['billing_allowance_reservations'::regclass,
    'remote_traffic_samples'::regclass, 'remote_traffic_coverage'::regclass,
    'support_grants'::regclass, 'translation_consents'::regclass]
  LOOP
    SELECT conname INTO STRICT venue_key FROM pg_constraint
      WHERE conrelid=target AND confrelid='venues'::regclass AND contype='f' AND cardinality(conkey)=2;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',target,venue_key);
    IF target IN ('support_grants'::regclass,'translation_consents'::regclass) THEN
      EXECUTE format('ALTER TABLE %s ADD FOREIGN KEY (venue_id,organisation_id)
        REFERENCES venues(id,organisation_id) ON UPDATE CASCADE',target);
    ELSE
      EXECUTE format('ALTER TABLE %s ADD FOREIGN KEY (venue_id) REFERENCES venues(id)',target);
    END IF;
  END LOOP;
END $$;
