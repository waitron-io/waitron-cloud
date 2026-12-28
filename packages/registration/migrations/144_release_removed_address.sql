ALTER TABLE remote_placements ALTER COLUMN address DROP NOT NULL;
UPDATE remote_placements p SET address=NULL FROM installations i
 WHERE p.installation_id=i.id AND i.portal_removed_at IS NOT NULL;
UPDATE remote_cell_moves m SET state='cancelled',cancelled_at=clock_timestamp()
 FROM installations i WHERE i.id=m.installation_id AND i.portal_removed_at IS NOT NULL
 AND m.state IN ('staged','ready');
