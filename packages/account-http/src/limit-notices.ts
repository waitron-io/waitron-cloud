import type {Pool} from 'pg';
import {publicNamesSql,transaction,type EmailOutbox} from '@waitron-cloud/registration';
import {AccountRateLimiter} from './rate-limit.ts';
import {operatorNoticeRecipient} from './signup-limits.ts';

export function gatewayFull(pool:Pool,key:string,outbox:EmailOutbox,operator:string|undefined,
 placement:{venueId:string;installationId:string;cell:string;host:string;limit?:string},at:string){
 return transaction(pool,async client=>{
  const {venueId,installationId,cell,host,limit}=placement;
  const placed=await client.query(`SELECT v.display_name FROM remote_placements p
   JOIN venues v ON v.id=p.venue_id
   JOIN remote_hostnames h ON h.venue_id=p.venue_id
   JOIN installations i ON i.id=p.installation_id AND i.venue_id=p.venue_id
   WHERE p.venue_id=$1 AND p.installation_id=$2 AND p.cell_id=$3 AND $4 = ANY(${publicNamesSql('h')})
    AND h.kind='public' AND i.revoked_at IS NULL`,[venueId,installationId,cell,host]);
  if(!placed.rowCount)return 404;
  const recipient=operator&&await operatorNoticeRecipient(client,operator);
  const claim=await new AccountRateLimiter(pool,key).consume([{scope:'gateway-full',subject:cell+'/'+at.slice(0,10)+(limit?'/'+limit.split('-')[0]:''),limit:1,windowSeconds:2*86400}],client);
  if(!claim.allowed)return 204;
  const connection=limit&&/^(open|burst|early)-/.test(limit);
  if(!operator||!recipient){
   console.warn('Gateway limit without a verified operator',limit??'connections',cell,...(connection?[]:[venueId]),at);
   return 204;
  }
  await outbox.enqueue(client,'operator_notice',{email:recipient.email,locale:recipient.locale??'en',
   event:'gateway_full',limit,accountId:operator,at,...(connection?{cell}:{venueId,venueName:placed.rows[0].display_name})});
  return 204;
 });
}
