CREATE TABLE paid_mail_retry_lifts (
 event_id uuid PRIMARY KEY,
 venue_id uuid NOT NULL REFERENCES venues(id),
 installation_id uuid NOT NULL,
 message_id uuid NOT NULL,
 country text NOT NULL,
 provider_account_id text NOT NULL,
 region text NOT NULL,
 accepted_at timestamptz NOT NULL,
 FOREIGN KEY(event_id,country,provider_account_id,region)
   REFERENCES mail_feedback_events(id,country,provider_account_id,region),
 FOREIGN KEY(installation_id,message_id) REFERENCES relay_reservations(installation_id,message_id)
);
CREATE INDEX paid_mail_retry_lifts_recent ON paid_mail_retry_lifts(venue_id,country,provider_account_id,region,accepted_at);
