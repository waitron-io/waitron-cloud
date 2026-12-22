import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {validCalendarDay,type EmailOutbox,type MenuBlockReasons} from '@waitron-cloud/registration';
import {isUuid} from './manifest.ts';

export interface MenuBlockView extends MenuBlockReasons {
 since:string;
 /** The owner's own block, which stays when Waitron lifts this one. */
 ownerBlocked:boolean;
 /** Where the owner can write. Absent when the service has no public address. */
 contactEmail?:string;
}
export interface MenuBlock extends MenuBlockReasons {id:string;venueId:string;createdAt:string;liftedAt:string|null}

const grounds:readonly unknown[]=['law','terms','order'];
const limits={rule:1000,facts:4000,explanation:4000,authority:500,orderReference:200,scope:500,challenge:1000};

/** Expects the venues row as `v`. */
export const waitronBlockedSql='EXISTS (SELECT 1 FROM menu_blocks w WHERE w.venue_id=v.id AND w.lifted_at IS NULL)';

const columns=`id,venue_id AS "venueId",ground,rule,facts,explanation,report_led AS "reportLed",authority,order_reference AS "orderReference",order_date::text AS "orderDate",scope,challenge,created_at AS "createdAt",lifted_at AS "liftedAt"`;
interface MenuBlockRow extends Omit<MenuBlock,'createdAt'|'liftedAt'> {createdAt:Date;liftedAt:Date|null}
const fromRow=(row:MenuBlockRow):MenuBlock=>({...row,createdAt:row.createdAt.toISOString(),liftedAt:row.liftedAt?.toISOString()??null});

export function parseMenuBlock(value:unknown):MenuBlockReasons&{venueId:string}{
 const input=(value??{}) as Record<string,unknown>;
 const text=(name:keyof typeof limits)=>{
  const entry=input[name],trimmed=typeof entry==='string'?entry.trim():'';
  if(!trimmed||[...trimmed].length>limits[name])throw new Error('invalid_menu_block');
  return trimmed;
 };
 const {venueId,ground,reportLed,orderDate}=input,order=ground==='order',limited=order&&'scope' in input;
 const names=['explanation','ground','reportLed','venueId',...(order?['authority','challenge','orderDate','orderReference',...(limited?['scope']:[])]:['facts','rule'])].sort();
 if(Object.keys(input).sort().join()!==names.join()||!isUuid(venueId)
  ||!grounds.includes(ground)||typeof reportLed!=='boolean'||(order&&!validCalendarDay(orderDate)))throw new Error('invalid_menu_block');
 return {venueId,ground:ground as MenuBlockReasons['ground'],rule:order?null:text('rule'),facts:order?null:text('facts'),explanation:text('explanation'),reportLed,
  authority:order?text('authority'):null,orderReference:order?text('orderReference'):null,orderDate:order?orderDate as string:null,
  scope:limited?text('scope'):null,challenge:order?text('challenge'):null};
}

async function lockVenue(client:PoolClient,venueId:string):Promise<void>{
 // setGuestMenuBlocked and the readiness check lock the same row.
 if(!(await client.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venueId])).rowCount)throw new Error('venue_not_found');
}

export async function currentMenuBlock(client:Pick<Pool,'query'>,venueId:string):Promise<MenuBlock|undefined>{
 const {rows:[row]}=await client.query<MenuBlockRow>(`SELECT ${columns} FROM menu_blocks WHERE venue_id=$1 AND lifted_at IS NULL`,[venueId]);
 return row&&fromRow(row);
}

export async function blockMenu(client:PoolClient,{venueId,ground,rule,facts,explanation,reportLed,authority,orderReference,orderDate,scope,challenge}:MenuBlockReasons&{venueId:string}):Promise<MenuBlock>{
 await lockVenue(client,venueId);
 if(await currentMenuBlock(client,venueId))throw new Error('menu_already_blocked');
 const {rows:[row]}=await client.query<MenuBlockRow>(`INSERT INTO menu_blocks(id,venue_id,ground,rule,facts,explanation,report_led,authority,order_reference,order_date,scope,challenge)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${columns}`,[randomUUID(),venueId,ground,rule,facts,explanation,reportLed,authority,orderReference,orderDate,scope,challenge]);
 return fromRow(row!);
}

export async function liftMenuBlock(client:PoolClient,venueId:string):Promise<MenuBlock>{
 await lockVenue(client,venueId);
 const {rows:[row]}=await client.query<MenuBlockRow>(`UPDATE menu_blocks SET lifted_at=clock_timestamp()
  WHERE venue_id=$1 AND lifted_at IS NULL RETURNING ${columns}`,[venueId]);
 if(!row)throw new Error('menu_not_blocked');
 return fromRow(row);
}

export async function listMenuBlocks(client:Pick<Pool,'query'>,venueId?:string):Promise<MenuBlock[]>{
 const {rows}=await client.query<MenuBlockRow>(`SELECT ${columns} FROM menu_blocks WHERE $1::uuid IS NULL OR venue_id=$1
  ORDER BY lifted_at IS NOT NULL,created_at DESC,id`,[venueId??null]);
 return rows.map(fromRow);
}

/** Queues the owner's email in the block's own transaction. A venue without a verified owner is blocked with no email. */
export async function blockMenuAndEmailOwner(client:PoolClient,outbox:EmailOutbox,input:MenuBlockReasons&{venueId:string},
 {contactEmail,operatorAccountId}:{contactEmail:string;operatorAccountId?:string}):Promise<MenuBlock>{
 const block=await blockMenu(client,input);
 const {id:blockId,createdAt:blockedAt,liftedAt:_,...reasons}=block;
 const {rows:[venue]}=await client.query<{organisationId:string;name:string|null}>(`SELECT organisation_id AS "organisationId",NULLIF(btrim(display_name),'') AS name
  FROM venues WHERE id=$1`,[block.venueId]);
 await outbox.enqueueMenuBlocked(client,{...reasons,blockId,blockedAt,contactEmail,organisationId:venue!.organisationId,venueName:venue!.name},operatorAccountId);
 return block;
}

export type OwnerEmailState='waiting'|'sent'|'failed'|'cancelled';
/** A block is absent when the venue had no owner to write to. Cancelled means the person stopped being its verified owner first. */
export async function menuBlockOwnerEmails(client:Pick<Pool,'query'>,blockIds:string[]):Promise<Map<string,OwnerEmailState>>{
 const {rows}=await client.query<{id:string;state:OwnerEmailState}>(`SELECT m.block_id AS id,CASE
   WHEN e.status IN ('pending','processing') THEN 'waiting' WHEN e.status='expired' THEN 'failed' ELSE e.status END AS state
  FROM menu_block_emails m JOIN email_outbox e ON e.id=m.outbox_id WHERE m.block_id=ANY($1::uuid[])`,[blockIds]);
 return new Map(rows.map(row=>[row.id,row.state]));
}
