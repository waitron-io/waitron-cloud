CREATE TABLE paid_mail_retry_lifts (
 venue_id uuid NOT NULL REFERENCES venues(id),
 country text NOT NULL,
 provider_account_id text NOT NULL,
 region text NOT NULL,
 key_id text NOT NULL,
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 installation_id uuid NOT NULL,
 message_id uuid NOT NULL,
 accepted_at timestamptz NOT NULL,
 PRIMARY KEY(venue_id,country,provider_account_id,region,key_id,digest),
 FOREIGN KEY(country,provider_account_id,region,key_id) REFERENCES mail_recipient_key_versions(country,provider_account_id,region,key_id),
 FOREIGN KEY(installation_id,message_id) REFERENCES relay_reservations(installation_id,message_id)
);
