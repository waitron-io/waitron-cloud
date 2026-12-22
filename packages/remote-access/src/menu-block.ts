import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {isUuid} from './manifest.ts';

export interface MenuBlockReasons {
 ground:'law'|'terms'|'order';
 /** The legal or contract ground; for an order, the authority, order number and date. */
 rule:string;
 facts:string;
 /** Why the content breaks the rule; for an order, the authority's stated reason. */
 explanation:string;
 reportLed:boolean;
 /** Where an order applies; null for our own blocks, which cover the whole menu everywhere. */
 scope:string|null;
 /** How an order says it can be challenged; null otherwise, because that notice has fixed words. */
 challenge:string|null;
}
export interface MenuBlockView extends MenuBlockReasons {since:string}
export interface MenuBlock extends MenuBlockReasons {id:string;venueId:string;createdAt:string;liftedAt:string|null}

const grounds:readonly unknown[]=['law','terms','order'];
const limits={rule:1000,facts:4000,explanation:4000,scope:500,challenge:1000};

/** Expects the venues row as `v`. */
export const waitronBlockedSql='EXISTS (SELECT 1 FROM menu_blocks w WHERE w.venue_id=v.id AND w.lifted_at IS NULL)';

const columns=`id,venue_id AS "venueId",ground,rule,facts,explanation,report_led AS "reportLed",scope,challenge,created_at AS "createdAt",lifted_at AS "liftedAt"`;
interface MenuBlockRow extends Omit<MenuBlock,'createdAt'|'liftedAt'> {createdAt:Date;liftedAt:Date|null}
const fromRow=(row:MenuBlockRow):MenuBlock=>({...row,createdAt:row.createdAt.toISOString(),liftedAt:row.liftedAt?.toISOString()??null});

export function parseMenuBlock(value:unknown):MenuBlockReasons&{venueId:string}{
 const input=(value??{}) as Record<string,unknown>;
 const text=(name:keyof typeof limits)=>{
  const entry=input[name],trimmed=typeof entry==='string'?entry.trim():'';
  if(!trimmed||[...trimmed].length>limits[name])throw new Error('invalid_menu_block');
  return trimmed;
 };
 const {venueId,ground,reportLed}=input,order=ground==='order';
 const names=['explanation','facts','ground','reportLed','rule','venueId',...(order?['challenge','scope']:[])].sort();
 if(Object.keys(input).sort().join()!==names.join()||!isUuid(venueId)
  ||!grounds.includes(ground)||typeof reportLed!=='boolean')throw new Error('invalid_menu_block');
 return {venueId,ground:ground as MenuBlockReasons['ground'],rule:text('rule'),facts:text('facts'),explanation:text('explanation'),reportLed,
  scope:order?text('scope'):null,challenge:order?text('challenge'):null};
}

async function lockVenue(client:PoolClient,venueId:string):Promise<void>{
 // setGuestMenuBlocked and the readiness check lock the same row.
 if(!(await client.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venueId])).rowCount)throw new Error('venue_not_found');
}

export async function currentMenuBlock(client:Pick<Pool,'query'>,venueId:string):Promise<MenuBlock|undefined>{
 const {rows:[row]}=await client.query<MenuBlockRow>(`SELECT ${columns} FROM menu_blocks WHERE venue_id=$1 AND lifted_at IS NULL`,[venueId]);
 return row&&fromRow(row);
}

export async function blockMenu(client:PoolClient,{venueId,ground,rule,facts,explanation,reportLed,scope,challenge}:MenuBlockReasons&{venueId:string}):Promise<MenuBlock>{
 await lockVenue(client,venueId);
 if(await currentMenuBlock(client,venueId))throw new Error('menu_already_blocked');
 const {rows:[row]}=await client.query<MenuBlockRow>(`INSERT INTO menu_blocks(id,venue_id,ground,rule,facts,explanation,report_led,scope,challenge)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${columns}`,[randomUUID(),venueId,ground,rule,facts,explanation,reportLed,scope,challenge]);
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
