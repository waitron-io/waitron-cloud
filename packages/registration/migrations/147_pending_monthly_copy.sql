ALTER TABLE backup_points
  ADD COLUMN paris_transfer timestamptz,
  ADD COLUMN paris_seen boolean NOT NULL DEFAULT false,
  ADD COLUMN paris_recheck boolean NOT NULL DEFAULT false;
ALTER TABLE backup_captures ADD COLUMN discard_snapshot boolean NOT NULL DEFAULT false;
