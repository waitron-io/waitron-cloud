CREATE TABLE country_feature_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  environment text NOT NULL CHECK (environment = 'test'),
  venue_id uuid NOT NULL REFERENCES venues(id),
  installation_id uuid NOT NULL REFERENCES installations(id),
  operation_id uuid NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 2000 AND octet_length(description) <= 8192),
  UNIQUE (installation_id, operation_id)
);
CREATE INDEX country_feature_requests_country_latest ON country_feature_requests (country_code, id DESC);
