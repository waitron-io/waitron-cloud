import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {setTimeout} from 'node:timers/promises';
import type {PoolClient} from 'pg';
import {switchPreparationVenue} from '../../src/pairing.ts';
import {transaction} from '../../src/transaction.ts';
import type {fixture} from './relay-worker.ts';

export type Fixture=Awaited<ReturnType<typeof fixture>>;
export type Box=Awaited<ReturnType<Fixture['venue']>>;

/** What a connected box hears about email. */
export const emailOff=(id:string)=>({version:1,grant:{id,revision:1,expiresAt:'9999-12-31T23:59:59.999Z',enabled:false}});
export const emailOn=(id:string)=>({version:1,grant:{...emailOff(id).grant,enabled:true,
 paid:true,collectionMail:true,bookingMail:true,dailyReportStuckOrders:true,invoiceBranding:true,remoteLinks:true,signInCode:true}});

export const losses:Record<string,(f:Fixture,box:Box)=>Promise<unknown>>={
 'going live':(f,box)=>transaction(f.pool,client=>switchPreparationVenue(client,{accountId:box.account,venueId:box.grant.venueId,
  sourceInstallationId:box.installation,publicKey:newKey()},async()=>{})),
 'removal':(f,box)=>f.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[box.installation]),
 'replacement':(f,box)=>f.venue(box),
 'an ended pass':(f,box)=>f.pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[box.installation]),
 'becoming a Demo':(f,box)=>f.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=clock_timestamp()+interval '1 day' WHERE id=$1",[box.grant.venueId,box.account]),
 'another kind of environment':(f,box)=>f.pool.query("UPDATE venues SET venue_kind=NULL,environment='development' WHERE id=$1",[box.grant.venueId]),
 'a disabled owner account':(f,box)=>f.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[box.account]),
 'an unverified email address':(f,box)=>f.pool.query('UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1',[box.account]),
 'the loss of its owner':(f,box)=>f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[box.account]),
};
function newKey(){return generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url');}

/** Holds the owner's account as an accepted transfer does, until one reservation waits on it. */
export async function whileOwnerLocked(f:Fixture,box:Box,start:()=>Promise<unknown>,change:(client:PoolClient)=>Promise<unknown>){
 const holder=await f.pool.connect();
 try{
  await holder.query('BEGIN');
  await holder.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR UPDATE',[box.account]);
  const pending=start();pending.catch(()=>{});
  const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
  for(const end=Date.now()+5000;;await setTimeout(10)){
   if((await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount)break;
   assert.ok(Date.now()<end,'the reservation waits on the account');
  }
  await change(holder);await holder.query('COMMIT');
  return pending;
 }finally{await holder.query('ROLLBACK');holder.release();}
}
export async function handOver(client:PoolClient,box:Box,next:string){
 await client.query('DELETE FROM organisation_memberships WHERE organisation_id=$1',[box.organisation]);
 await client.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,owner_since) VALUES($1,$2,true,clock_timestamp())',[next,box.organisation]);
}
