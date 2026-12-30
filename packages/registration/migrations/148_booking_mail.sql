ALTER TABLE relay_messages
 DROP CONSTRAINT relay_messages_class_check,
 ADD CONSTRAINT relay_messages_class_check CHECK (class IN (
  'invitation', 'password_reset', 'email_change',
  'email_changed', 'security_change', 'role_membership_changed',
  'box_alert', 'certificate_reminder', 'attendance_question', 'monthly_hours_reminder',
  'invoice', 'daily_report', 'collection_ready',
  'booking_confirmed', 'booking_changed', 'booking_requested', 'booking_declined',
  'booking_missed', 'booking_cancelled', 'booking_reminder'
 ));
