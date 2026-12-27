CREATE TABLE cloud_listening (
  id boolean PRIMARY KEY CHECK (id),
  listening_since timestamptz NOT NULL,
  checked_at timestamptz NOT NULL
);
