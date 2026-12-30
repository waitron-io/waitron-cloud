import type {PoolClient} from 'pg';
import {AllowanceError} from './billing-allowance-rules.ts';
import {recordMail} from './billing-allowances.ts';
import type {PaidMailPause} from './paid-mail-pause.ts';
import type {RelayClass} from './relay-payload.ts';

export class RelayError extends Error {
 readonly code:'relay_disabled'|'grant_unavailable'|'message_conflict'|'transaction_required';
 constructor(code:RelayError['code']){super(code);this.name='RelayError';this.code=code;}
}

/** A connected box may send. No row means that it may not. */
const connected=`FROM installations i JOIN venues v ON v.id=i.venue_id
 JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.is_owner
 JOIN cloud_accounts a ON a.id=m.account_id AND a.disabled_at IS NULL
 JOIN cloud_credentials k ON k.account_id=a.id AND k.email_verified_at IS NOT NULL
 WHERE i.id=$1 AND i.revoked_at IS NULL AND i.superseded_by IS NULL AND i.lease_expires_at>clock_timestamp()
 AND v.relay_stopped_at IS NULL AND v.venue_kind IS DISTINCT FROM 'demo' AND v.environment IN ('test','production')`;
interface Connection {account_id:string;organisation_id:string;legal_business_id:string;venue_id:string;management_origin:string|null}
/** Both the answer and the refusal of a new email go by this. */
const hasAddress=<T extends Pick<Connection,'management_origin'>>(row:T):row is T&{management_origin:string}=>row.management_origin!==null;

interface RelayGrantHint {id:string;revision:1;expiresAt:string;enabled:boolean;paid?:true;collectionMail?:true;bookingMail?:true;dailyReportStuckOrders?:true;invoiceBranding?:true;remoteLinks?:true;signInCode?:true}
type RelayFailureReason='hard_bounce'|'complaint'|'provider_suppressed';
interface PaidRelayFailures {
 entries:{messageId:string;class:RelayClass;failedAt:string;reason:RelayFailureReason}[];
 olderCount:number;
 typedRetry?:true;
}
export interface RelayConfiguration {version:1;grant:RelayGrantHint|null;paidFailures?:PaidRelayFailures;paidPause?:PaidMailPause}
export interface RelayReservationInput {installationId:string;grantId:string;grantRevision:number;messageId:string;binding:string}
export type RelayIntent='free-submit'|'paid-submit'|'status'|'handoff';
export type RelayReservation={venueId:string;paid:boolean}&({replay:true}|{replay:false;managementOrigin:string});

/** Only a hint for the box, so it takes no locks; every email is judged again by reserveRelay. */
export async function readRelayConfiguration(client:PoolClient,installationId:string,sending:boolean):Promise<RelayConfiguration>{
 const row=sending&&(await client.query<{id:string;management_origin:string|null;stopped:boolean}>(`SELECT i.id,i.management_origin,(SELECT stopped FROM relay_control WHERE singleton) AS stopped ${connected}`,[installationId])).rows[0];
 if(!row)return {version:1,grant:null};
 const enabled=row.stopped===false&&hasAddress(row);
 return {version:1,grant:{id:row.id,revision:1,expiresAt:'9999-12-31T23:59:59.999Z',enabled,
  ...(enabled&&{paid:true,collectionMail:true,bookingMail:true,dailyReportStuckOrders:true,invoiceBranding:true,remoteLinks:true,signInCode:true})}};
}

export async function readPaidRelayFailures(client:PoolClient,venueId:string):Promise<PaidRelayFailures>{
 const {rows}=await client.query<{message_id:string;class:RelayClass;event_time:Date;kind:RelayFailureReason;total:string}>(`
  WITH latest AS (
   SELECT DISTINCT ON (m.message_id) m.message_id,m.class,e.event_time,e.kind
   FROM installations i
   JOIN venues v ON v.id=i.venue_id
   JOIN relay_messages m ON m.installation_id=i.id
   JOIN relay_reservations r USING (installation_id,message_id)
   JOIN mail_attempts a ON a.purpose='venue-email' AND a.installation_id=m.installation_id AND a.queue_id=m.message_id
   JOIN mail_feedback_events e ON e.attempt_tag=a.attempt_tag
   WHERE i.venue_id=$1 AND r.paid AND (v.went_live_at IS NULL OR m.created_at>v.went_live_at)
    AND e.kind IN ('hard_bounce','complaint','provider_suppressed')
    AND e.event_time>=statement_timestamp()-interval '31 days'
   ORDER BY m.message_id,e.event_time DESC,a.attempt DESC,e.id DESC
  )
  SELECT *,count(*) OVER () AS total FROM latest
  ORDER BY event_time DESC,message_id LIMIT 100`,[venueId]);
 return {entries:rows.map(row=>({messageId:row.message_id,class:row.class,failedAt:row.event_time.toISOString(),reason:row.kind})),
  olderCount:rows.length?Number(rows[0]!.total)-rows.length:0};
}

/** Checks again after a wait under reserveRelay's locks, where only the box's pass can have ended. */
export async function relayConnected(client:PoolClient,installationId:string):Promise<boolean>{
 return !!(await client.query('SELECT 1 '+connected,[installationId])).rowCount;
}

async function lockConnection(client:PoolClient,installationId:string):Promise<Connection>{
 const read=async()=>{
  const row=(await client.query<Connection>(`SELECT a.id AS account_id,v.organisation_id,v.legal_business_id,i.venue_id,i.management_origin ${connected}`,[installationId])).rows[0];
  if(!row)throw new RelayError('grant_unavailable');
  return row;
 };
 // A PoolClient also works in autocommit, where transaction locks would immediately disappear.
 try{await client.query('SAVEPOINT relay_connection');}
 catch(error){if((error as {code?:string}).code==='25P01')throw new RelayError('transaction_required');throw error;}
 for(let found=await read();;){
  await client.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR SHARE',[found.account_id]);
  await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 FOR SHARE',[found.account_id]);
  await client.query('SELECT account_id FROM organisation_memberships WHERE account_id=$1 AND organisation_id=$2 FOR SHARE',[found.account_id,found.organisation_id]);
  await client.query('SELECT id FROM venues WHERE id=$1 FOR SHARE',[found.venue_id]);
  await client.query('SELECT id FROM installations WHERE id=$1 FOR SHARE',[installationId]);
  const current=await read();
  if(current.account_id===found.account_id)return current;
  // Accounts are locked before everything else, so give up these locks before taking the new owner's.
  await client.query('ROLLBACK TO SAVEPOINT relay_connection');
  found=current;
 }
}

/** The caller has authenticated the box and holds the message's lock. Its transaction keeps the authority
 * rows locked, and must take no stronger lock on the venue afterwards. */
export async function reserveRelay(client:PoolClient,input:RelayReservationInput,intent:RelayIntent):Promise<RelayReservation>{
 const connection=await lockConnection(client,input.installationId);
 const key=[input.installationId,input.messageId];
 const prior=(await client.query<{grant_id:string;grant_revision:number;account_id:string;binding:string;paid:boolean}>(
  'SELECT grant_id,grant_revision,account_id,binding,paid FROM relay_reservations WHERE installation_id=$1 AND message_id=$2',key)).rows[0];
 const monthly=(await client.query<{account_id:string;venue_id:string;binding:string;state:string}>(`SELECT account_id,venue_id,binding,state FROM billing_allowance_reservations
  WHERE service='transactional_email' AND installation_id=$1 AND operation_id=$2`,key)).rows[0];
 const venueId=connection.venue_id;
 if(prior){
  // An owner may have changed since; the box, the restaurant and the content may not.
  if(prior.grant_id!==input.grantId||prior.grant_revision!==input.grantRevision||prior.binding!==input.binding
   ||(intent==='free-submit'&&prior.paid)||(intent==='paid-submit'&&!prior.paid))throw new RelayError('message_conflict');
  // A staff email from before connected boxes sent carries another number, and may have no monthly record.
  if(!monthly&&(prior.paid||prior.grant_id===input.installationId))throw new AllowanceError('allowance_unavailable');
  if(monthly&&(monthly.account_id!==prior.account_id||monthly.venue_id!==connection.venue_id||monthly.binding!==input.binding||monthly.state!=='spent'))throw new AllowanceError('allowance_conflict');
  return {venueId,paid:prior.paid,replay:true};
 }
 if(intent==='status'||intent==='handoff'||input.grantId!==input.installationId||input.grantRevision!==1||!hasAddress(connection))throw new RelayError('grant_unavailable');
 // A monthly record can outlive its email, whose number then stays used.
 if(monthly)throw new AllowanceError('allowance_conflict');
 const paid=intent==='paid-submit';
 await recordMail(client,{accountId:connection.account_id,venueId,organisationId:connection.organisation_id,legalBusinessId:connection.legal_business_id,
  installationId:input.installationId,operationId:input.messageId,binding:input.binding});
 await client.query(`INSERT INTO relay_reservations(installation_id,message_id,grant_id,grant_revision,account_id,binding,paid)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[...key,input.grantId,input.grantRevision,connection.account_id,input.binding,paid]);
 return {venueId,paid,replay:false,managementOrigin:connection.management_origin};
}
