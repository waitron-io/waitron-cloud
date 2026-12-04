ALTER TABLE installation_error_reports
  ADD COLUMN automatic_receipt_owner_id uuid,
  ADD COLUMN automatic_report_body text,
  ADD CONSTRAINT installation_error_reports_automatic_receipt CHECK (
    (automatic_receipt_owner_id IS NULL) = (automatic_report_body IS NULL)
    AND (automatic_report_body IS NULL OR (kind = 'automatic' AND environment = 'test'))
  );
