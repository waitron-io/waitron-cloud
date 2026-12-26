ALTER TABLE relay_grants
 DROP CONSTRAINT relay_grants_environment_check,
 ADD CONSTRAINT relay_grants_environment_check CHECK (environment IN ('test','production'));
-- No revision means that no published limit applied to the email.
ALTER TABLE billing_allowance_reservations
 ALTER COLUMN revision DROP NOT NULL,
 ADD CONSTRAINT billing_allowance_reservations_revision_check CHECK (revision IS NOT NULL OR service='transactional_email');
