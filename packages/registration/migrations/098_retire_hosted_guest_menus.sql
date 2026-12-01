UPDATE guest_menus SET state='off', source_installation_id=NULL, body_sha256=NULL,
 default_language=NULL, received_at=NULL, pages=NULL WHERE state='current';

ALTER TABLE guest_menus
 DROP COLUMN source_installation_id,
 DROP COLUMN body_sha256,
 DROP COLUMN default_language,
 DROP COLUMN received_at,
 DROP COLUMN pages,
 DROP CONSTRAINT guest_menus_state_check,
 ADD CONSTRAINT guest_menus_state_check CHECK (state IN ('off','blocked'));
