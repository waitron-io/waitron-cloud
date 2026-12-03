import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {BillingStore} from '../../src/billing-store.ts';
import type {BillingTrialReminder} from '../../src/account-input.ts';

export async function savedTrial(pool: Pool, daysLeft = 7, environment = 'test'): Promise<BillingTrialReminder> {
  const accountId = randomUUID(), organisationId = randomUUID(), legalBusinessId = randomUUID(), venueId = randomUUID();
  const email = `trial-${accountId}@example.test`;
  const venueName = 'Café Olivo';
  await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [accountId]);
  await pool.query('INSERT INTO cloud_credentials(account_id,email,email_verified_at) VALUES($1,$2,clock_timestamp())', [accountId,email]);
  await pool.query('INSERT INTO organisations(id) VALUES($1)', [organisationId]);
  await pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)', [accountId,organisationId]);
  await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)', [legalBusinessId,organisationId]);
  await pool.query('INSERT INTO venues(id,organisation_id,legal_business_id,environment,display_name) VALUES($1,$2,$3,$4,$5)',
    [venueId,organisationId,legalBusinessId,environment,venueName]);
  const {rows:[dates]} = await pool.query(`SELECT today::text AS due, (today+$1::integer-30)::text AS start, (today+$1::integer)::text AS ends
    FROM (SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date AS today) d`, [daysLeft]);
  const store = new BillingStore(pool);
  const scope = {organisationId,legalBusinessId};
  const event = () => ({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
  await store.execute(scope,event(),{type:'ensure_business'});
  await store.execute(scope,event(),{type:'start_trial',venueId,level:'connected',on:dates.start});
  return {accountId,organisationId,venueId,venueName,email,trialEndsOn:dates.ends,dueOn:dates.due,locale:'en'};
}
