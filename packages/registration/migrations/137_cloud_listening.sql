CREATE TABLE cloud_listening (
  id boolean PRIMARY KEY CHECK (id),
  listening_since timestamptz,
  checked_at timestamptz NOT NULL
);
