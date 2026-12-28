ALTER TABLE pairing_requests DROP CONSTRAINT pairing_requests_check;
ALTER TABLE pairing_requests ADD CONSTRAINT pairing_requests_check CHECK (
  (cloud_account_id IS NULL AND organisation_id IS NULL AND legal_business_id IS NULL AND result IS NULL)
  OR (organisation_id IS NOT NULL AND legal_business_id IS NOT NULL AND (
    cloud_account_id IS NOT NULL OR (
      go_live IS NOT NULL AND environment='production' AND requested_venue_id IS NOT NULL
      AND cloud_session_id IS NULL AND cloud_security_revision IS NULL
    )
  ))
);

-- History belongs to the business at the time, even when the venue changes business.
DO $$
DECLARE
  history_table regclass;
  venue_key name;
BEGIN
  FOREACH history_table IN ARRAY ARRAY['billing_allowance_reservations'::regclass,
    'remote_traffic_samples'::regclass, 'remote_traffic_coverage'::regclass]
  LOOP
    SELECT conname INTO STRICT venue_key FROM pg_constraint
      WHERE conrelid=history_table AND confrelid='venues'::regclass AND contype='f' AND cardinality(conkey)=3;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I,
      ADD FOREIGN KEY (venue_id,organisation_id) REFERENCES venues(id,organisation_id),
      ADD FOREIGN KEY (legal_business_id,organisation_id) REFERENCES legal_businesses(id,organisation_id)',
      history_table,venue_key);
  END LOOP;
END $$;
