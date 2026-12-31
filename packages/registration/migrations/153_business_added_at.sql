-- Existing businesses have no recorded start time. Only new rows get a timestamp.
ALTER TABLE legal_businesses ADD COLUMN added_at timestamptz;
ALTER TABLE legal_businesses ALTER COLUMN added_at SET DEFAULT clock_timestamp();
