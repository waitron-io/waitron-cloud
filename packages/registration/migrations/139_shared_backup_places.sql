-- Several venues may keep their copies in one storage place; each file has its own id in its name.
ALTER TABLE backup_locations DROP CONSTRAINT backup_locations_endpoint_bucket_key;
