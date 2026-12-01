import type {PoolClient} from 'pg';
import {normaliseEmail} from './account-input.ts';
import {validRelayDisplayName} from './relay-payload.ts';
import type {RelaySender} from './relay-smtp.ts';

export const testInboxFrom='relay@example.test';

// Both the relay and portal match signing to the saved sender's current ownership and selector.
export const venueMailSigningJoin=`LEFT JOIN venue_mail_signing s ON s.venue_id=v.id
 AND s.organisation_id=v.organisation_id AND s.selector=v.waitron_mail_dns_token AND s.domain=split_part(v.waitron_mail_from,'@',2)`;

export interface LocalRelaySender {
 address:string;
 name:string;
 replyTo:string|null;
}

interface SavedVenueMailSender {
 id:string;
 display_name:string|null;
 reply_to:string;
 verified_from:string|null;
}

export async function readLocalVenueMailSender(client:PoolClient,installationId:string):Promise<SavedVenueMailSender|undefined>{
 return (await client.query<SavedVenueMailSender>(`SELECT v.id,v.display_name,
   COALESCE(v.waitron_mail_reply_to,v.waitron_mail_from) AS reply_to,
   CASE WHEN s.verified THEN v.waitron_mail_from END AS verified_from
   FROM installations i JOIN venues v ON v.id=i.venue_id ${venueMailSigningJoin}
   WHERE i.id=$1 AND (v.waitron_mail_reply_to IS NOT NULL OR v.waitron_mail_from IS NOT NULL)`,[installationId])).rows[0];
}

export function localRelaySender(sender?:RelaySender):LocalRelaySender{
 return {address:sender?.from??testInboxFrom,name:sender?.name??'Waitron',replyTo:sender?.replyTo??null};
}

export function savedRelaySender(saved:SavedVenueMailSender,verifiedFrom=saved.verified_from):RelaySender{
 const name=saved.display_name?.trim();
 return {name:name&&validRelayDisplayName(name)?name:undefined,replyTo:saved.reply_to,from:normaliseEmail(verifiedFrom)};
}
