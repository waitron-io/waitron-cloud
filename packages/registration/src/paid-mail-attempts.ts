export const paidMailAttemptCtes = `paid_attempts AS NOT MATERIALIZED (
    SELECT a.*,r.binding,r.account_id
    FROM mail_attempts a JOIN relay_reservations r ON r.installation_id=a.installation_id AND r.message_id=a.queue_id
    WHERE a.purpose='venue-email' AND r.paid
  ), spent_attempts AS NOT MATERIALIZED (
    SELECT a.*,d.venue_id,d.month AS allowance_month
    FROM paid_attempts a JOIN billing_allowance_reservations d ON d.service='transactional_email' AND d.state='spent'
      AND d.installation_id=a.installation_id AND d.operation_id=a.queue_id
      AND d.binding=a.binding AND d.account_id=a.account_id
  )`;
