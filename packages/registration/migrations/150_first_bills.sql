ALTER TABLE billing_charges
 ADD COLUMN first_venue_id uuid,
 ADD FOREIGN KEY (organisation_id,legal_business_id,first_venue_id) REFERENCES billing_venues,
 ADD CHECK (first_venue_id IS NULL OR kind='renewal');

DROP INDEX billing_one_renewal;
CREATE UNIQUE INDEX billing_one_renewal ON billing_charges(organisation_id,legal_business_id,renewal_date)
 WHERE kind='renewal' AND first_venue_id IS NULL;
CREATE UNIQUE INDEX billing_one_first_bill ON billing_charges(organisation_id,legal_business_id,renewal_date,first_venue_id)
 WHERE first_venue_id IS NOT NULL;
