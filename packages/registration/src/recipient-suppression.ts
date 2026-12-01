import {createHmac} from 'node:crypto';
import {RelayMessageError,messageError} from './relay-payload.ts';
import type {PoolClient} from 'pg';
import type {MailScope} from './ses-feedback-config.ts';
export interface RecipientRef {keyId:string;digest:string}
export const legacySuppressionLock="SELECT pg_advisory_xact_lock(hashtextextended(current_schema()||':relay-suppression',0))";
export const legacyRecipientDigest=(key:Buffer,recipient:string)=>
 createHmac('sha256',key).update(JSON.stringify(['relay-suppression-v1',recipient])).digest('hex');

export async function assertLegacySuppressionKeys(client:PoolClient,keys:ReadonlyMap<string,Buffer>){
 const ids=(await client.query('SELECT DISTINCT key_id FROM relay_suppressions')).rows;
 if(ids.some(row=>!keys.has(row.key_id)))messageError('relay_unavailable');
}
export async function legacyRecipientIsSuppressed(client:PoolClient,recipient:string,keys:ReadonlyMap<string,Buffer>){
 for(const [id,key] of keys){
  if((await client.query('SELECT 1 FROM relay_suppressions WHERE key_id=$1 AND digest=$2',[id,legacyRecipientDigest(key,recipient)])).rowCount)return true;
 }
 return false;
}

export async function mailSuppressionRevision(client:PoolClient,scope:MailScope):Promise<number>{
 const row=(await client.query('SELECT revision FROM mail_suppression_revisions WHERE country=$1 AND provider_account_id=$2 AND region=$3',
  [scope.country,scope.providerAccountId,scope.region])).rows[0];
 return row?.revision??0;
}
export async function advanceMailSuppressionRevision(client:PoolClient,scope:MailScope):Promise<void>{
 await lockMailScope(client,scope);
 await client.query(`INSERT INTO mail_suppression_revisions(country,provider_account_id,region,revision) VALUES($1,$2,$3,1)
  ON CONFLICT(country,provider_account_id,region) DO UPDATE SET revision=mail_suppression_revisions.revision+1`,[scope.country,scope.providerAccountId,scope.region]);
}

/** Include the schema so disposable databases and separate deployments do not share locks. */
export async function lockMailScope(client:PoolClient,scope:MailScope):Promise<void> {
 try{await client.query('SAVEPOINT mail_scope_transaction');}
 catch(error){if((error as {code?:string}).code==='25P01')throw Error('mail_transaction_required');throw error;}
 await client.query('RELEASE SAVEPOINT mail_scope_transaction');
 if(!scope||!/^[A-Z]{2}$/.test(scope.country)||!/^\d{12}$/.test(scope.providerAccountId)
  ||!['eu-north-1','eu-west-3'].includes(scope.region))throw Error('mail_scope_unavailable');
 // One scope lock covers both purposes and every retained key, including during rotation.
 await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext($1))",
  [JSON.stringify(['waitron-mail-scope-v1',scope.country,scope.providerAccountId,scope.region])]);
}

function scopeValues(scope:MailScope){return [scope.country,scope.providerAccountId,scope.region] as const;}

function recipientValues(scope:MailScope,refs:readonly RecipientRef[]){
 if(!Array.isArray(refs)||refs.length===0||refs.some(ref=>!ref||!/^[A-Za-z0-9_-]{1,64}$/.test(ref.keyId)||!/^[a-f0-9]{64}$/.test(ref.digest)))throw Error('mail_keys_unavailable');
 return [...scopeValues(scope),refs.map(r=>r.keyId),refs.map(r=>r.digest)] as const;
}

async function mappedLegacyBlock(client:PoolClient,scope:MailScope,refs:readonly RecipientRef[]){
 return (await client.query(`SELECT 1 FROM mail_legacy_suppression_lifetimes s
  JOIN relay_suppressions legacy ON legacy.block_id=s.block_id AND legacy.key_id=s.legacy_key_id AND legacy.digest=s.legacy_digest
  JOIN unnest($4::text[],$5::text[]) AS r(key_id,digest) ON s.key_id=r.key_id AND s.digest=r.digest
  WHERE s.country=$1 AND s.provider_account_id=$2 AND s.region=$3 LIMIT 1`,[...recipientValues(scope,refs)])).rowCount!==0;
}

async function paidRecipientBlocks(client:PoolClient,scope:MailScope,refs:readonly RecipientRef[],venueId:string){
 // The spent debit identifies the venue even after replacement of the box and removal of the delivery row.
 return (await client.query<{event_id:string;reason:string;own_bounce:boolean;lifted:boolean}>(`
  SELECT DISTINCT s.event_id,s.reason,
   (s.reason='hard_bounce' AND e.kind='hard_bounce' AND d.venue_id IS NOT DISTINCT FROM $6::uuid) AS own_bounce,
   l.event_id IS NOT NULL AS lifted
  FROM mail_suppressions s JOIN unnest($4::text[],$5::text[]) AS ref(key_id,digest) USING (key_id,digest)
  JOIN mail_feedback_events e ON e.id=s.event_id
  JOIN mail_attempts a ON a.attempt_tag=e.attempt_tag
  LEFT JOIN relay_reservations r ON a.purpose='venue-email' AND a.recipient_refs_sealed AND a.provider_message_id IS NOT NULL
   AND r.installation_id=a.installation_id AND r.message_id=a.queue_id AND r.paid
  LEFT JOIN billing_allowance_reservations d ON d.service='transactional_email' AND d.state='spent'
   AND d.installation_id=r.installation_id AND d.operation_id=r.message_id AND d.binding=r.binding AND d.account_id=r.account_id
  LEFT JOIN paid_mail_retry_lifts l ON l.event_id=s.event_id AND l.venue_id=$6
  WHERE s.country=$1 AND s.provider_account_id=$2 AND s.region=$3`,[...recipientValues(scope,refs),venueId])).rows;
}

export async function recipientIsSuppressed(client:PoolClient,scope:MailScope,refs:readonly RecipientRef[],paidVenueId?:string):Promise<boolean> {
 await lockMailScope(client,scope);
 if(paidVenueId){
  const blocks=await paidRecipientBlocks(client,scope,refs,paidVenueId);
  if(blocks.some(block=>!(block.own_bounce&&block.lifted)))return true;
 }else if((await client.query(`SELECT 1 FROM mail_suppressions s JOIN unnest($4::text[],$5::text[]) AS r(key_id,digest)
  ON s.key_id=r.key_id AND s.digest=r.digest WHERE s.country=$1 AND s.provider_account_id=$2 AND s.region=$3 LIMIT 1`,
  [...recipientValues(scope,refs)])).rowCount!==0)return true;
 return mappedLegacyBlock(client,scope,refs);
}

export async function acceptPaidTypedRetry(client:PoolClient,scope:MailScope,refs:readonly RecipientRef[],
 target:{venueId:string;installationId:string;messageId:string}):Promise<void>{
 await lockMailScope(client,scope);
 const blocks=await paidRecipientBlocks(client,scope,refs,target.venueId);
 if(blocks.some(block=>block.reason==='provider_suppressed'))messageError('provider_suppressed');
 if(blocks.some(block=>!block.own_bounce)||await mappedLegacyBlock(client,scope,refs))messageError('retry_blocked');
 if(!blocks.length)return;
 const {now,retry_after}=(await client.query(`
  SELECT clock_timestamp() AS now,(
   SELECT ceil(extract(epoch FROM max(l.accepted_at)+interval '720 hours'-statement_timestamp()))::int
   FROM paid_mail_retry_lifts l JOIN mail_feedback_events e ON e.id=l.event_id
   JOIN mail_attempt_recipients a ON a.attempt_tag=e.attempt_tag
   JOIN unnest($4::text[],$5::text[]) AS ref(key_id,digest) ON a.key_id=ref.key_id AND a.digest=ref.digest
   WHERE l.country=$1 AND l.provider_account_id=$2 AND l.region=$3 AND l.venue_id=$6
    AND l.accepted_at>statement_timestamp()-interval '720 hours'
  ) AS retry_after`,[...recipientValues(scope,refs),target.venueId])).rows[0];
 if(retry_after>0)throw new RelayMessageError('retry_cooldown',retry_after);
 const eventIds=blocks.filter(block=>!block.lifted).map(block=>block.event_id);
 if(!eventIds.length)return;
 await client.query(`INSERT INTO paid_mail_retry_lifts(event_id,venue_id,installation_id,message_id,country,provider_account_id,region,accepted_at)
  SELECT event_id,$4,$5,$6,$1,$2,$3,$7 FROM unnest($8::uuid[]) AS lifted(event_id)`,
  [...scopeValues(scope),target.venueId,target.installationId,target.messageId,now,eventIds]);
}
