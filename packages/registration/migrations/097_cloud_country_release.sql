CREATE TABLE cloud_country_release (
 country text PRIMARY KEY CHECK (country ~ '^[a-z]{2}$'),
 release_commit text CHECK (release_commit ~ '^[a-f0-9]{40}$'),
 cell text,
 request_id uuid REFERENCES cloud_action_requests(id),
 hold text CHECK (hold IN ('effect_pending','patch_refused','awaiting_health','unhealthy','stale')),
 healthy_since timestamptz,
 last_sample_at timestamptz,
 CHECK ((release_commit IS NULL) = (cell IS NULL) AND (cell IS NULL) = (request_id IS NULL)),
 CHECK (healthy_since IS NULL OR (hold IS NULL AND last_sample_at IS NOT NULL AND healthy_since <= last_sample_at))
);
