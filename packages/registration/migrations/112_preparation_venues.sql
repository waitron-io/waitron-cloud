ALTER TABLE setup_pairing_attempts
  DROP CONSTRAINT setup_pairing_attempts_intent_check,
  ADD CONSTRAINT setup_pairing_attempts_intent_check
    CHECK (intent IN ('waitron-cloud-pair-demo-v1', 'preparation'));

ALTER TABLE venues
  DROP CONSTRAINT venues_venue_kind_check,
  DROP CONSTRAINT venues_check,
  ADD CONSTRAINT venues_venue_kind_check CHECK (venue_kind IN ('demo', 'preparation')),
  ADD CONSTRAINT venues_setup_kind_check CHECK (
    (venue_kind IS NULL AND demo_account_id IS NULL AND demo_expires_at IS NULL) OR
    (venue_kind IS NOT DISTINCT FROM 'preparation' AND environment = 'test'
      AND demo_account_id IS NULL AND demo_expires_at IS NULL) OR
    (venue_kind IS NOT DISTINCT FROM 'demo' AND environment = 'test'
      AND demo_account_id IS NOT NULL AND demo_expires_at IS NOT NULL)
  ),
  ADD COLUMN promotion_ends_on date,
  ADD CONSTRAINT venues_promotion_kind_check CHECK (
    promotion_ends_on IS NULL OR (isfinite(promotion_ends_on)
      AND (environment = 'production' OR venue_kind IS NOT DISTINCT FROM 'preparation'))
  );
