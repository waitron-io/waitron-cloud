-- Earlier requests have no exact attachment or proof time to show their owner.
ALTER TABLE country_feature_requests
  ADD COLUMN receipt_owner_id uuid,
  ADD COLUMN receipt_body text,
  ADD COLUMN reported_at timestamptz,
  ADD COLUMN received_at timestamptz;
