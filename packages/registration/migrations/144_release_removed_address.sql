ALTER TABLE remote_placements ALTER COLUMN address DROP NOT NULL;
UPDATE remote_placements p SET address=NULL FROM installations i
 WHERE p.installation_id=i.id AND i.portal_removed_at IS NOT NULL;
