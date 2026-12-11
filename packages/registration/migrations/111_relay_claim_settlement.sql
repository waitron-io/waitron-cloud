ALTER TABLE relay_messages
  ADD COLUMN expired_claims smallint NOT NULL DEFAULT 0,
  ADD COLUMN cancel_requested boolean NOT NULL DEFAULT false;
