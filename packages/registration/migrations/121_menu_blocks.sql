CREATE TABLE menu_blocks (
  id uuid PRIMARY KEY,
  venue_id uuid NOT NULL REFERENCES venues(id),
  ground text NOT NULL CHECK (ground IN ('law', 'terms', 'order')),
  rule text CHECK (rule ~ '\S' AND char_length(rule) <= 1000),
  facts text CHECK (facts ~ '\S' AND char_length(facts) <= 4000),
  explanation text NOT NULL CHECK (explanation ~ '\S' AND char_length(explanation) <= 4000),
  report_led boolean NOT NULL,
  authority text CHECK (authority ~ '\S' AND char_length(authority) <= 500),
  order_reference text CHECK (order_reference ~ '\S' AND char_length(order_reference) <= 200),
  order_date date,
  scope text CHECK (scope ~ '\S' AND char_length(scope) <= 500),
  challenge text CHECK (challenge ~ '\S' AND char_length(challenge) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lifted_at timestamptz CHECK (lifted_at >= created_at),
  CHECK (CASE WHEN ground = 'order'
    THEN num_nonnulls(rule, facts) = 0 AND num_nulls(authority, order_reference, order_date, scope, challenge) = 0
    ELSE num_nulls(rule, facts) = 0 AND num_nonnulls(authority, order_reference, order_date, scope, challenge) = 0 END)
);
CREATE UNIQUE INDEX menu_blocks_current ON menu_blocks(venue_id) WHERE lifted_at IS NULL;

CREATE TABLE menu_block_emails (
  outbox_id uuid PRIMARY KEY REFERENCES email_outbox(id),
  block_id uuid NOT NULL REFERENCES menu_blocks(id) ON DELETE CASCADE,
  -- The operator told if this email is never delivered.
  alert_account_id uuid REFERENCES cloud_accounts(id)
);
CREATE INDEX menu_block_emails_block ON menu_block_emails(block_id);

ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_kind_check,
  ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN
    ('verification','password_reset','password_changed','service_alert','sign_in_check','email_change',
     'email_changed','operator_notice','owner_transfer','venue_signing_lost','email_recovery','paid_mail_pause','billing_trial_reminder','menu_blocked')),
  DROP CONSTRAINT email_outbox_notice_token_check,
  ADD CONSTRAINT email_outbox_notice_token_check CHECK ((kind IN
    ('password_changed','service_alert','email_changed','operator_notice','owner_transfer','venue_signing_lost','paid_mail_pause','billing_trial_reminder','menu_blocked'))
    = (token_hash IS NULL)),
  DROP CONSTRAINT email_outbox_attempts_check,
  ADD CONSTRAINT email_outbox_attempts_check CHECK (attempts BETWEEN 0 AND CASE WHEN kind = 'menu_blocked' THEN 100 ELSE 8 END);
ALTER TABLE mail_attempts
  DROP CONSTRAINT mail_attempts_attempt_check,
  ADD CONSTRAINT mail_attempts_attempt_check CHECK (attempt BETWEEN 1 AND CASE WHEN purpose = 'cloud-account-email' THEN 100 ELSE 8 END);
