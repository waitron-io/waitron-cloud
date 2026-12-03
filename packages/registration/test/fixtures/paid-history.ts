import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {mailRecipientRefs} from '../../src/mail-attempts.ts';
import {parseSesFeedback} from '../../src/ses-feedback-event.ts';
import {transaction} from '../../src/transaction.ts';
import {config as feedbackConfig, keys} from './mail-attempt.ts';
import {feedbackEnvelope, feedbackEvent} from './ses-feedback.ts';

export async function seedRelayProviderHistory(pool: Pool, ids: {
  accountId: string; organisationId: string; businessId: string; venueId: string; installationId: string;
}, old: string, future: string) {
  const {accountId, organisationId, businessId, venueId, installationId} = ids;
  const grantId = randomUUID();
  await pool.query(`INSERT INTO relay_policies (version,definition) VALUES ('history','{}') ON CONFLICT DO NOTHING;
    INSERT INTO billing_allowance_versions VALUES (1,'2020-01-01',
      10,0,0,0,0,10,0,0,0,0,10,0,0,0,0,0,0) ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO relay_grants
    (id,installation_id,account_id,organisation_id,venue_id,environment,public_key,management_origin,
     consent_version,revision,created_at,expires_at,origin_verified_until)
    VALUES ($1,$2,$3,$4,$5,'test','public','https://manage.example.test','v1',1,$6,$7,$7)`,
  [grantId, installationId, accountId, organisationId, venueId, old, future]);
  const config = feedbackConfig();
  const recipient = 'owner@example.test';
  return async (paid: boolean, admittedAt: string, tag = (paid ? 'A' : 'B').repeat(42) + 'A',
    allowanceMonth = admittedAt.slice(0, 7) + '-01') => {
    const message = randomUUID();
    await pool.query(`INSERT INTO relay_reservations
      (installation_id,message_id,grant_id,grant_revision,account_id,policy_version,period_start,period_end,binding,paid)
      VALUES ($1,$2,$3,1,$4,'history',$5,$6,'binding',$7)`,
    [installationId, message, grantId, accountId, old, future, paid]);
    await pool.query(`INSERT INTO billing_allowance_reservations
      (id,account_id,organisation_id,legal_business_id,venue_id,installation_id,service,operation_id,
       binding,units,month,revision,state,attempted_at)
      VALUES ($1,$2,$3,$4,$5,$6,'transactional_email',$7,'binding',1,$9,1,'spent',$8)`,
    [randomUUID(), accountId, organisationId, businessId, venueId, installationId, message, admittedAt, allowanceMonth]);
    await transaction(pool, async client => {
      const refs = await mailRecipientRefs(client, {config, recipientKeys: keys, recipient});
      await client.query(`INSERT INTO mail_queue_scopes VALUES ('venue-email',$1,$2,'ES','123456789012','eu-north-1')`,
      [installationId, message]);
      await client.query(`INSERT INTO mail_attempts
        (attempt_tag,purpose,installation_id,queue_id,country,provider_account_id,region,policy_revision,
         configuration_revision,configuration_set,claim_id,attempt,admitted_at)
        VALUES ($1,'venue-email',$2,$3,'ES','123456789012','eu-north-1',1,'r1',$4,$5,1,$6)`,
      [tag, installationId, message, config.configurationSet, randomUUID(), admittedAt]);
      await client.query(`INSERT INTO mail_attempt_recipients VALUES ($1,'ES','123456789012','eu-north-1',$2,$3)`,
      [tag, refs[0]!.keyId, refs[0]!.digest]);
      await client.query('UPDATE mail_attempts SET recipient_refs_sealed=true WHERE attempt_tag=$1', [tag]);
    });
    const event = parseSesFeedback(JSON.stringify(feedbackEnvelope(feedbackEvent())), config);
    return {tag, message, feedback: {config, event: {...event, recipient: null, attemptTag: tag, providerMessageId: message}},
      queue: (deadline = future) => pool.query(`INSERT INTO relay_messages
        (installation_id,message_id,grant_id,grant_revision,class,binding,replay_key_id,key_id,state,expires_at)
        VALUES ($1,$2,$3,1,'invoice','binding','replay','payload','accepted',$4)`,
        [installationId, message, grantId, deadline])};
  };
}
