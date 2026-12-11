ALTER TABLE setup_pairing_attempts ADD COLUMN intent text CHECK (intent = 'waitron-cloud-pair-demo-v1');

ALTER TABLE venues
  ADD COLUMN venue_kind text CHECK (venue_kind = 'demo'),
  ADD COLUMN demo_account_id uuid UNIQUE REFERENCES cloud_accounts(id),
  ADD COLUMN demo_expires_at timestamptz,
  ADD CHECK (
    (venue_kind IS NULL AND demo_account_id IS NULL AND demo_expires_at IS NULL) OR
    (venue_kind IS NOT NULL AND environment = 'test' AND demo_account_id IS NOT NULL AND demo_expires_at IS NOT NULL)
  );
