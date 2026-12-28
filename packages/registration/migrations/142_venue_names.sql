CREATE TABLE venue_names (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 hostname text NOT NULL UNIQUE CHECK (hostname=lower(hostname)),
 disabled_at timestamptz,
 reason text,
 CHECK ((disabled_at IS NULL) = (reason IS NULL))
);

ALTER TABLE remote_hostnames ADD COLUMN opened_names text[] NOT NULL DEFAULT '{}';
