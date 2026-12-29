import {Pool} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {captureRuntime} from './capture-config.ts';
import {uuid,weeklyServiceSql} from './catalogue.ts';

const {DATABASE_URL}=process.env,[venue,schedule]=process.argv.slice(2),id=venue?.toLowerCase(),weekly=schedule==='weekly';
class Refusal extends Error {}
let runtime:ReturnType<typeof captureRuntime>,pool:Pool|undefined,written=false;
try {
  if(!DATABASE_URL||!id||(!weekly&&schedule!=='daily')||process.argv.length!==4)
    throw new Refusal('The restaurant ID, weekly or daily, or DATABASE_URL is missing or wrong.');
  // Going back to daily must work whatever the storage settings say.
  if(weekly){
    try{runtime=captureRuntime(process.env);}catch{}
    if(!runtime)throw new Refusal('The backup settings are missing or wrong.');
  }
  pool=new Pool({connectionString:DATABASE_URL,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
  console.log(await transaction(pool,async client=>{
    // Replacement and Go live also lock the restaurant before its box.
    if(!uuid(id)||!(await client.query('SELECT 1 FROM venues WHERE id=$1 FOR SHARE',[id])).rowCount)throw new Refusal('No restaurant has this ID.');
    const {rows:[box]}=await client.query(`SELECT id FROM installations
      WHERE venue_id=$1 AND revoked_at IS NULL AND superseded_by IS NULL FOR UPDATE`,[id]);
    if(!box)throw new Refusal('This restaurant has no connected box.');
    // A removal holds this location until it ends.
    const {rows:[storage]}=await client.query(`SELECT l.endpoint,l.region,l.bucket,${weeklyServiceSql('$1')} AS weekly
      FROM backup_locations l JOIN installation_services s ON s.installation_id=l.installation_id
      WHERE l.installation_id=$1 AND s.service='retained_snapshots' AND s.state<>'unconfigured' FOR UPDATE OF l`,[box.id]);
    if(!storage)throw new Refusal('This restaurant’s box has no backup storage.');
    if(weekly&&!runtime!.fetchesMonths(storage))throw new Refusal('Cloud could not fetch monthly backups from this restaurant’s storage.');
    if(storage.weekly===weekly)return `Already on ${schedule} backups. Nothing changed.`;
    // The box asks for its settings by itself. Raising its settings number would interrupt recovery until it renews.
    await client.query(`UPDATE installation_services SET configuration=configuration${weekly?`||'{"schedule":"weekly"}'`:"-'schedule'"}
      WHERE installation_id=$1 AND service='retained_snapshots'`,[box.id]);
    written=true;
    return `Switched to ${schedule} backups. Restaurant ${id}, box ${box.id}.`;
  }));
} catch(error) {
  // A database error's own message can name its host, user or database.
  const reason=error instanceof Refusal?error.message:`The database failed (${(error as {code?:string}).code??'no code'}).`;
  // A connection lost during the commit leaves the result unknown.
  console.error(reason,written?'The database did not confirm the switch.':'Nothing changed.');
  process.exitCode=1;
} finally {
  runtime?.close();
  await pool?.end();
}
