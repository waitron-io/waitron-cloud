ALTER TABLE backup_captures ADD COLUMN weekly boolean;
ALTER TABLE backup_points ADD COLUMN paris_month date, ADD COLUMN paris_only boolean NOT NULL DEFAULT false;
