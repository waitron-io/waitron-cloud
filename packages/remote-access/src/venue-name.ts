import type {PoolClient} from 'pg';
import {isHostname} from './manifest.ts';

const services=new Set(['prep','mail','www','gateway','api','cloud','staff','admin','support','status','portal','login','account','pay','help','security','autodiscover']);

export const reservedVenueLabel=(name:string)=>services.has(name)||/^(v-|staff-|xn--)/.test(name);

export async function checkVenueName(client:PoolClient,venueId:string,assigned:string,label:string,claim:boolean){
 if(!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label))throw new Error('invalid_hostname');
 const name=label.toLowerCase(),hostname=name+assigned.slice(assigned.indexOf('.'));
 if(!isHostname(hostname))throw new Error('invalid_hostname');
 const reserved=reservedVenueLabel(name)||(await client.query(`
  SELECT 1 FROM remote_cells WHERE $1 IN (suffix,split_part(endpoint,':',1))
  UNION ALL SELECT 1 FROM remote_country_zones WHERE suffix=$1
  UNION ALL SELECT 1 FROM remote_hostnames WHERE $1 IN (assigned_hostname,hostname)
  UNION ALL SELECT 1 FROM venue_names WHERE hostname=$1 OR venue_id=$2`,[hostname,venueId])).rowCount!==0;
 if(claim){
  if(reserved||!(await client.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2) ON CONFLICT DO NOTHING',[venueId,hostname])).rowCount)
   throw new Error('hostname_conflict');
 }
 return {hostname,available:!reserved};
}
