import type {Pool, PoolClient} from 'pg';
import {organisationScopeSql} from '@waitron-cloud/identity';
import type {BillingTrialReminder} from './account-input.ts';
import {trialEndsForReminderDay} from './billing-trials.ts';
import type {EmailOutbox} from './email-outbox.ts';
import {transaction} from './transaction.ts';

const utcDay = "(clock_timestamp() AT TIME ZONE 'UTC')::date";
const eligibleTrials = `FROM billing_trials t
  JOIN venues v ON (v.id,v.organisation_id,v.legal_business_id)=(t.venue_id,t.organisation_id,t.legal_business_id)
  JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.is_owner
  JOIN cloud_accounts a ON a.id=m.account_id
  JOIN cloud_credentials c ON c.account_id=a.id
  WHERE v.environment='test' AND t.level='connected' AND t.state='active'
    AND a.disabled_at IS NULL AND c.email_verified_at IS NOT NULL AND ${organisationScopeSql('m.account_id','v.organisation_id')}
    AND NOT EXISTS(SELECT 1 FROM billing_paid_periods p
      JOIN billing_payment_attempts paid ON (paid.organisation_id,paid.legal_business_id,paid.id,paid.charge_id)
        =(p.organisation_id,p.legal_business_id,p.attempt_id,p.charge_id)
      WHERE (p.organisation_id,p.legal_business_id,p.venue_id,p.level)=(t.organisation_id,t.legal_business_id,t.venue_id,t.level)
        AND p.from_date<=t.ends_on AND p.until_date>t.ends_on AND paid.state='succeeded')
    AND NOT EXISTS(SELECT 1 FROM installations i WHERE i.venue_id=v.id AND i.superseded_by IS NULL AND i.portal_removed_at IS NOT NULL)`;

export async function queueBillingTrialReminders(pool: Pool, outbox: EmailOutbox): Promise<number> {
  return transaction(pool, async client => {
    const today: string = (await client.query(`SELECT ${utcDay}::text AS today`)).rows[0].today;
    const {rows} = await client.query<BillingTrialReminder & {id: string}>(`WITH due AS (
      SELECT md5(concat('billing_trial_reminder:',v.id,':',t.ends_on::text,':',$1::text,':',a.id))::uuid AS id,
        a.id AS "accountId",v.organisation_id AS "organisationId",v.id AS "venueId",v.display_name AS "venueName",
        c.email,COALESCE((SELECT locale FROM account_alert_preferences WHERE account_id=a.id),'en') AS locale,
        t.ends_on::text AS "trialEndsOn",$1 AS "dueOn"
      ${eligibleTrials} AND t.started_on<=$1::date AND t.ends_on=ANY($2::date[])
    ) SELECT due.* FROM due WHERE NOT EXISTS(SELECT 1 FROM email_outbox e WHERE e.id=due.id)
      ORDER BY due.id LIMIT 100`, [today,trialEndsForReminderDay(today)]);
    let queued = 0;
    for (const {id,...message} of rows) if (await outbox.enqueueBillingTrialReminder(client,id,message)) ++queued;
    return queued;
  });
}

export async function billingTrialReminderLive(client: PoolClient, message: BillingTrialReminder): Promise<boolean> {
  const {rowCount} = await client.query(`SELECT 1 ${eligibleTrials}
    AND a.id=$1 AND c.email=$2 AND v.organisation_id=$3 AND v.id=$4
    AND t.ends_on=$5::date AND t.started_on<=$6::date AND $6::date=${utcDay}`,
  [message.accountId,message.email,message.organisationId,message.venueId,message.trialEndsOn,message.dueOn]);
  return rowCount === 1;
}
