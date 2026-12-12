CREATE INDEX translation_jobs_expiry_idx ON translation_jobs
  ((CASE WHEN state IN ('queued','running') THEN created_at ELSE finished_at END), id)
  WHERE state IN ('queued','running','done','partly_done','failed');

CREATE INDEX venues_organisation_id_idx ON venues (organisation_id, id);
