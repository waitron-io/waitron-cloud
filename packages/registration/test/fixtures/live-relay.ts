import type {Pool} from 'pg';
import {publishLiveMailAllowance} from '../../src/billing-allowances.ts';
import {liveConsentVersion} from '../../src/relay-grants.ts';
import {transaction} from '../../src/transaction.ts';

/** Turns a practice restaurant and its permission into a live pair, as the owner's approval leaves them. */
export async function makeLive(pool:Pool,venueId:string,grantId:string){
 await transaction(pool,async client=>{
  await client.query("UPDATE venues SET environment='production' WHERE id=$1",[venueId]);
  await client.query(`UPDATE relay_grants SET environment='production',consent_version=$2,
   expires_at='9999-12-31T23:59:59.999Z',origin_verified_until='9999-12-31T23:59:59.999Z' WHERE id=$1`,[grantId,liveConsentVersion]);
  await publishLiveMailAllowance(client);
 });
}
