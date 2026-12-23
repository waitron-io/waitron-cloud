import {Pool} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {captureRuntime} from './capture-config.ts';
import {BackupCatalogue} from './catalogue.ts';

const {DATABASE_URL,CLOUD_BACKUP_ENDPOINT:endpoint,CLOUD_BACKUP_REGION:region}=process.env;
const [venue,bucket]=process.argv.slice(2);
let runtime:ReturnType<typeof captureRuntime>,pool:Pool|undefined;
try {
  runtime=captureRuntime(process.env);
  if(!runtime||!DATABASE_URL||!endpoint||!region||!venue||!bucket||process.argv.length!==4)throw Error();
  pool=new Pool({connectionString:DATABASE_URL,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
  const catalogue=new BackupCatalogue(pool,runtime.options.vault,runtime.options.objects,'existing',undefined,true);
  await transaction(pool,async client=>{
    const {rows:[box]}=await client.query(`SELECT i.id FROM installations i JOIN venues v ON v.id=i.venue_id
      WHERE v.id=$1 AND v.environment='production' AND i.revoked_at IS NULL AND i.superseded_by IS NULL
      FOR UPDATE OF i`,[venue]);
    if(!box)throw Error();
    await catalogue.provision(box.id,{endpoint,region,bucket},client);
  });
} catch {
  console.error('Could not assign Cloud backup storage.');
  process.exitCode=1;
} finally {
  runtime?.close();
  await pool?.end();
}
