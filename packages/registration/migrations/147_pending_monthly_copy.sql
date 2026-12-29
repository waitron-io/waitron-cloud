ALTER TABLE backup_points
  ADD COLUMN paris_transfer timestamptz,
  ADD COLUMN paris_seen boolean NOT NULL DEFAULT false;
