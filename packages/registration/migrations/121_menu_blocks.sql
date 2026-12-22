CREATE TABLE menu_blocks (
  id uuid PRIMARY KEY,
  venue_id uuid NOT NULL REFERENCES venues(id),
  ground text NOT NULL CHECK (ground IN ('law', 'terms', 'order')),
  rule text NOT NULL CHECK (rule ~ '\S' AND char_length(rule) <= 1000),
  facts text NOT NULL CHECK (facts ~ '\S' AND char_length(facts) <= 4000),
  explanation text NOT NULL CHECK (explanation ~ '\S' AND char_length(explanation) <= 4000),
  report_led boolean NOT NULL,
  scope text CHECK (scope ~ '\S' AND char_length(scope) <= 500),
  challenge text CHECK (challenge ~ '\S' AND char_length(challenge) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lifted_at timestamptz CHECK (lifted_at >= created_at),
  CHECK ((ground = 'order') = (scope IS NOT NULL) AND (ground = 'order') = (challenge IS NOT NULL))
);
CREATE UNIQUE INDEX menu_blocks_current ON menu_blocks(venue_id) WHERE lifted_at IS NULL;
