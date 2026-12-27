-- Sends lock the account first, and dropping the tables below locks it too.
LOCK TABLE cloud_accounts IN ACCESS EXCLUSIVE MODE;
-- The Dashboard address a box last stated, for the links in its email.
ALTER TABLE installations ADD COLUMN management_origin text;
UPDATE installations i SET management_origin=g.management_origin FROM relay_grants g WHERE g.installation_id=i.id;
ALTER TABLE venues
 ADD COLUMN relay_stopped_at timestamptz,
 -- A live restaurant neither sees nor counts what happened to its practice emails.
 ADD COLUMN went_live_at timestamptz;
-- Accepting a transfer also revoked, for the former owner, and does not stop the restaurant.
UPDATE venues v SET relay_stopped_at=g.revoked_at
 FROM relay_grants g JOIN installations i ON i.id=g.installation_id AND i.revoked_at IS NULL AND i.superseded_by IS NULL
 JOIN organisation_memberships m ON m.organisation_id=g.organisation_id AND m.account_id=g.account_id AND m.is_owner
 WHERE v.id=i.venue_id AND g.revoked_at IS NOT NULL;
-- Approvals were for practice only, so every email and pause a live restaurant has so far is practice's.
UPDATE venues SET went_live_at=clock_timestamp()
 WHERE environment='production' AND id IN (SELECT venue_id FROM relay_grants);
DELETE FROM paid_mail_pauses p USING venues v
 WHERE v.id=p.venue_id AND v.environment='production' AND v.id IN (SELECT venue_id FROM relay_grants);
-- The hourly limit now counts the restaurant, across all its boxes.
WITH moved AS (
 DELETE FROM relay_bounds_counters b USING relay_grants g WHERE b.kind='grant' AND b.subject=g.id::text
 RETURNING b.window_start,g.venue_id,b.count
)
INSERT INTO relay_bounds_counters(window_start,kind,subject,count)
 SELECT window_start,'grant',venue_id::text,sum(count) FROM moved GROUP BY window_start,venue_id;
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
