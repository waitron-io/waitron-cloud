import type {Pool} from 'pg';
import {transaction,type EmailOutbox} from '@waitron-cloud/registration';
import {AccountRateLimiter} from './rate-limit.ts';
import {operatorNoticeRecipient} from './signup-limits.ts';

export function gatewayFull(pool:Pool,key:string,outbox:EmailOutbox,operator:string|undefined,
 placement:{venueId:string;installationId:string;cell:string;host:string},at:string){
 return transaction(pool,async client=>{
  const {venueId,installationId,cell,host}=placement;
  const placed=await client.query(`SELECT 1 FROM remote_placements p
   JOIN remote_hostnames h ON h.venue_id=p.venue_id
   JOIN installations i ON i.id=p.installation_id AND i.venue_id=p.venue_id
   WHERE p.venue_id=$1 AND p.installation_id=$2 AND p.cell_id=$3 AND h.hostname=$4
    AND h.kind='public' AND i.revoked_at IS NULL`,[venueId,installationId,cell,host]);
  if(!placed.rowCount)return 404;
  const recipient=operator&&await operatorNoticeRecipient(client,operator);
  if(!operator||!recipient)return 503;
  const claim=await new AccountRateLimiter(pool,key).consume([{scope:'gateway-full',subject:cell+'/'+at.slice(0,10),limit:1,windowSeconds:2*86400}],client);
  if(claim.allowed)await outbox.enqueue(client,'operator_notice',{email:recipient.email,locale:recipient.locale??'en',
   event:'gateway_full',accountId:operator,venueId,at});
  return 204;
 });
}
