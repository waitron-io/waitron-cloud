ALTER TABLE venues ADD COLUMN waitron_mail_paid boolean NOT NULL DEFAULT false;
ALTER TABLE relay_reservations ADD COLUMN paid boolean NOT NULL DEFAULT false;

ALTER TABLE relay_messages
 DROP CONSTRAINT relay_messages_class_check,
 ADD CONSTRAINT relay_messages_class_check CHECK (class IN (
  'invitation', 'password_reset', 'email_change',
  'email_changed', 'security_change', 'role_membership_changed',
  'box_alert', 'certificate_reminder', 'attendance_question', 'monthly_hours_reminder',
  'invoice', 'daily_report'
 ));
