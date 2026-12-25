ALTER TABLE relay_grants
 DROP CONSTRAINT relay_grants_environment_check,
 ADD CONSTRAINT relay_grants_environment_check CHECK (environment IN ('test','production'));
