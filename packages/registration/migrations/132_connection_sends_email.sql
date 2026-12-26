-- Sends lock the account first, and dropping the tables below locks it too.
LOCK TABLE cloud_accounts IN ACCESS EXCLUSIVE MODE;
-- The Dashboard address a box last stated, for the links in its email.
ALTER TABLE installations ADD COLUMN management_origin text;
UPDATE installations i SET management_origin=g.management_origin FROM relay_grants g WHERE g.installation_id=i.id;
ALTER TABLE venues ADD COLUMN relay_stopped_at timestamptz;
-- An email keeps the number its box sent, which no longer names a row here.
ALTER TABLE relay_messages DROP CONSTRAINT relay_messages_grant_id_fkey;
ALTER TABLE relay_reservations
 DROP CONSTRAINT relay_reservations_grant_id_fkey,
 DROP COLUMN policy_version,
 DROP COLUMN period_start,
 DROP COLUMN period_end;
DROP TABLE relay_account_policies;
DROP TABLE relay_policies;
DROP TABLE relay_grants;
-- No revision means that no published limit applied to the email.
ALTER TABLE billing_allowance_reservations
 ALTER COLUMN revision DROP NOT NULL,
 ADD CONSTRAINT billing_allowance_reservations_revision_check CHECK (revision IS NOT NULL OR service='transactional_email');
