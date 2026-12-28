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
