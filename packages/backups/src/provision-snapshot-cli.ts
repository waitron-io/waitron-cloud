import {Pool} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {captureRuntime} from './capture-config.ts';
import {validateLocation} from './storage.ts';
import {BackupCatalogue,pointKeys} from './catalogue.ts';

const {DATABASE_URL,CLOUD_BACKUP_ENDPOINT:endpoint,CLOUD_BACKUP_REGION:region}=process.env;
const [venue,bucket]=process.argv.slice(2);
let runtime:ReturnType<typeof captureRuntime>,pool:Pool|undefined;
let reason='check arguments and settings';
try {
  runtime=captureRuntime(process.env);
  if(!runtime||!DATABASE_URL||!endpoint||!region||!venue||!bucket||process.argv.length!==4)throw Error();
  validateLocation({endpoint,region,bucket});
  const address=new URL(endpoint).origin;
  reason='database unavailable';
  pool=new Pool({connectionString:DATABASE_URL,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
  const catalogueVault=runtime.options.vault;
  const catalogue=new BackupCatalogue(pool,catalogueVault,runtime.options.objects,'existing',undefined,true);
  const assigned=await transaction(pool,async client=>{
    const {rows:[box]}=await client.query(`SELECT i.id,i.venue_id FROM installations i JOIN venues v ON v.id=i.venue_id
      WHERE v.id=$1 AND v.environment='production' AND i.revoked_at IS NULL AND i.superseded_by IS NULL
      FOR UPDATE OF i`,[venue]);
    reason='no active real box';
    if(!box)throw Error();
    reason='check storage assignment';
    const {rows}=await client.query('SELECT venue_id,endpoint,active_key_version FROM backup_locations WHERE bucket=$1',[bucket]);
    const prior=rows.find(row=>row.venue_id===box.venue_id);
    if(rows.some(row=>row.venue_id!==box.venue_id&&new URL(row.endpoint).origin===address))throw Error();
    if(prior){
      if(new URL(prior.endpoint).origin!==address)throw Error();
      reason='check backup master key';
      await pointKeys(client,catalogueVault,box.venue_id,prior.active_key_version);
    }
    reason='check storage assignment and box eligibility';
    const location={endpoint:prior?.endpoint??address,region,bucket};
    await catalogue.provision(box.id,location,client);
    return {venue:box.venue_id,box:box.id,...location};
  });
  console.log(JSON.stringify(assigned));
} catch {
  console.error('Could not assign Cloud backup storage.',reason);
  process.exitCode=1;
} finally {
  runtime?.close();
  await pool?.end();
}
