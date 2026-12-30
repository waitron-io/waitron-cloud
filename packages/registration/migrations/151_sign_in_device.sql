ALTER TABLE cloud_sessions ADD COLUMN signed_in_on text
  CHECK (signed_in_on ~ '^[a-z]{1,20}/[a-z]{1,20}$');
CREATE INDEX cloud_sessions_signed_in_on_idx ON cloud_sessions (id) WHERE signed_in_on IS NOT NULL;
