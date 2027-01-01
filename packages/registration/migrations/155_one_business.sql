DO $$
DECLARE shared_groups bigint;
BEGIN
  SELECT count(*) INTO shared_groups FROM (
    SELECT organisation_id FROM legal_businesses GROUP BY organisation_id HAVING count(*) > 1
  ) AS shared;
  IF shared_groups > 0 THEN
    RAISE EXCEPTION '% groups contain more than one business', shared_groups;
  END IF;
END $$;
ALTER TABLE legal_businesses ADD UNIQUE (organisation_id);
