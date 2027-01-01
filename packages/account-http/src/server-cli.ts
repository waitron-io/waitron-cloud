import {exitWorkerArgs,openExitStage} from './exit-stage.ts';
import {billingMethodsOptionsFromEnv} from './billing-methods.ts';
import {sweepTranslationJobs} from '@waitron-cloud/translation';
import {captureRuntime} from '@waitron-cloud/backups/capture-config';
import { Pool } from 'pg';
import {clearEndedSignInDevices} from '@waitron-cloud/identity';
import { EmailOutbox, LifecycleStore, createLeaseIssuer, createLeaseTrust, migrationNames, parsePlanMode, allowanceOptionsFromEnv, pruneAddressLookupCalls } from '@waitron-cloud/registration';
import { billingAccountOptionsFromEnv, accountHttpConfig, companySettingNames, passwordScreeningFromEnv, factorConfigFromEnv } from './config.ts';
import {warnAboutBackups, warnAboutStoppedBackups} from './backup-alarm.ts';
import { AccountRateLimiter } from './rate-limit.ts';
import { loadPortalAssets } from './portal.ts';
import { startAccountServer } from './server.ts';
import { addressLookupOptionsFromEnv } from './address-lookup.ts';
import {validateProductionGuestMenu} from './guest-menu.ts';
import {isUuid} from '@waitron-cloud/remote-access/manifest';
import type {TunnelProvisionOptions} from './tunnel-provision.ts';
let captures:ReturnType<typeof captureRuntime>;
let pool: Pool | undefined;
let running: Awaited<ReturnType<typeof startAccountServer>> | undefined;
let cleanup: ReturnType<typeof setInterval> | undefined;
let sweep: ReturnType<typeof setInterval> | undefined;
let hardDeadline: ReturnType<typeof setTimeout> | undefined;
let stopRequested = false;
let resolveStop: () => void = () => {};
const stopped = new Promise<void>(resolve => {resolveStop = resolve;});
const stop = () => {
  if (stopRequested) return;
  stopRequested = true; clearInterval(cleanup); clearInterval(sweep); resolveStop();
  // A database operation may outlive the socket drain; bound the process lifetime too.
  hardDeadline = setTimeout(() => {console.error('Account server shutdown deadline exceeded'); process.exit(1);}, 11000);
  hardDeadline.unref();
};
process.once('SIGINT', stop); process.once('SIGTERM', stop);
try {
  if (process.argv.length !== 2 || !process.env.DATABASE_URL || !process.env.CLOUD_EMAIL_ACTIVE_KEY_ID || !process.env.CLOUD_EMAIL_KEYS) throw new Error();
  const stageRoot=process.env.CLOUD_BACKUP_STAGE_ROOT;
  if(stageRoot && process.platform!=='linux')throw Error('backup.stage_platform');
  if(stageRoot && process.env.CLOUD_EXIT_STAGE_LOCKED!=='1'){
    const args=await exitWorkerArgs(stageRoot,process.argv.slice(1));
    process.execve!('/usr/bin/env',['env','flock',...args],{...process.env,CLOUD_EXIT_STAGE_LOCKED:'1'});
  }
  const planMode=parsePlanMode(process.env.CLOUD_TEST_SERVICE_PLANS,process.env.CLOUD_VENUE_SERVICE_LEVELS);
  const productionGuestMenuVenueId=process.env.CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID;
  validateProductionGuestMenu(productionGuestMenuVenueId,process.env.NODE_ENV==='production',planMode);
  const productionCellId=process.env.CLOUD_PRODUCTION_TUNNEL_CELL_ID;
  const namedTestBoxInstallationId=process.env.CLOUD_NAMED_TEST_BOX_INSTALLATION_ID;
  const customerMenuCells=process.env.CLOUD_CUSTOMER_MENU_CELLS;
  if(namedTestBoxInstallationId!==undefined&&
    (!isUuid(namedTestBoxInstallationId)||productionGuestMenuVenueId===undefined||!isUuid(productionCellId)))
    throw new Error('named_test_box_invalid');
  const goLiveFlag=process.env.CLOUD_PREPARATION_GO_LIVE??'false';
  if(!['true','false'].includes(goLiveFlag)||goLiveFlag==='true'&&!customerMenuCells)throw Error('preparation_go_live_invalid');
  const preparationGoLive=goLiveFlag==='true';
  const boxMovesFlag=process.env.CLOUD_BOX_MOVES??'false';
  if(!['true','false'].includes(boxMovesFlag)||boxMovesFlag==='true'&&!customerMenuCells)throw Error('box_moves_invalid');
  const boxMoves=boxMovesFlag==='true';
  let tunnelProvision:TunnelProvisionOptions|undefined;
  if(customerMenuCells){
    if(process.env.NODE_ENV!=='production'||planMode!=='existing'||productionGuestMenuVenueId!==undefined||productionCellId!==undefined||
      !isUuid(customerMenuCells))throw Error('customer_menu_cells_invalid');
    if(!process.env.CLOUD_INSTALLATION_ISSUER_KEY)throw Error('production_tunnel_issuer_required');
    tunnelProvision={mode:'customer',cells:{cellId:customerMenuCells}};
  }else if(productionCellId!==undefined){
    if(!isUuid(productionCellId)||productionGuestMenuVenueId===undefined)
      throw new Error('production_tunnel_invalid');
    if(!process.env.CLOUD_INSTALLATION_ISSUER_KEY)throw new Error('production_tunnel_issuer_required');
    tunnelProvision=namedTestBoxInstallationId===undefined
      ?{mode:'production',venueId:productionGuestMenuVenueId,cellId:productionCellId}
      :{mode:'pinned',installationId:namedTestBoxInstallationId,cellId:productionCellId};
  }
  const allowances=allowanceOptionsFromEnv(process.env,planMode);
  const billingAccount=billingAccountOptionsFromEnv(process.env,planMode);
  const staffFlag=process.env.CLOUD_STAFF_CERTIFICATES??'0';if(!['0','1'].includes(staffFlag))throw new Error();
  const staffCertificates=staffFlag==='1';
  const translationFlag=process.env.CLOUD_TRANSLATION??'0';if(!['0','1'].includes(translationFlag))throw new Error();
  const translation=translationFlag==='1';
  const metricsFlag=process.env.CLOUD_LOCAL_REQUEST_METRICS??'0';
  if(!['0','1'].includes(metricsFlag)||metricsFlag==='1'&&process.env.NODE_ENV==='production')throw new Error();
  const localMetrics=metricsFlag==='1'?{host:'0.0.0.0',port:9092}:undefined;
  const config = accountHttpConfig(process.env);
  if (config.production && !config.turnstile) console.warn('Turnstile is disabled for account email requests and public forms');
  if (config.production && config.contactEmail && !config.company) console.warn(`The contact page is off; these settings are empty: ${companySettingNames}`);
  const billingMethods=billingMethodsOptionsFromEnv(process.env,planMode,billingAccount,config.portalOrigin);
  const factor = factorConfigFromEnv(process.env);
  const passwordScreening = await passwordScreeningFromEnv(process.env);
  const portText = process.env.CLOUD_HTTP_PORT ?? '3000';
  if (!/^\d+$/.test(portText) || Number(portText) > 65535) throw new Error();
  const outbox = new EmailOutbox({activeKeyId: process.env.CLOUD_EMAIL_ACTIVE_KEY_ID, keys: JSON.parse(process.env.CLOUD_EMAIL_KEYS)});
  // Leave part of the client's five-second deadline for sending the unavailable response.
  pool = new Pool({connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 2000,
    statement_timeout: 10000, query_timeout: 11000});
  // The pool discards idle clients that lose their connection and opens new ones on demand.
  pool.on('error', () => {console.error('Account server database connection failed');});
  if ((await pool.query('SELECT name FROM schema_migrations WHERE name = ANY($1::text[])', [migrationNames])).rowCount !== migrationNames.length) throw new Error();
  if (!stopRequested) {
    const portalAssets = process.env.CLOUD_PORTAL_ASSETS_DIR ? await loadPortalAssets(process.env.CLOUD_PORTAL_ASSETS_DIR) : undefined;
    const leaseIssuer=process.env.CLOUD_INSTALLATION_ISSUER_KEY ? createLeaseIssuer(process.env.CLOUD_INSTALLATION_ISSUER_KEY) : undefined;
    if(process.env.CLOUD_INSTALLATION_TRUSTED_KEYS&&!leaseIssuer)throw new Error();
    const leaseTrust=leaseIssuer?createLeaseTrust(leaseIssuer,process.env.CLOUD_INSTALLATION_TRUSTED_KEYS):undefined;
    captures=captureRuntime(process.env);
    if(!captures&&(await pool.query(`SELECT 1 FROM backup_locations l JOIN venues v ON v.id=l.venue_id
      WHERE v.environment='production' LIMIT 1`)).rowCount)console.error('Cloud backup storage requires CLOUD_BACKUP settings');
    if (translation) await sweepTranslationJobs(pool);
    const addressLookup=addressLookupOptionsFromEnv(process.env);
    const exitRanges=await openExitStage(captures?stageRoot:undefined,process.env.CLOUD_EXIT_STAGE_LOCKED);
    running = await startAccountServer({exitRanges,venueMailDnsSuffix:process.env.CLOUD_VENUE_MAIL_DNS_SUFFIX||undefined,operatorAccountId:process.env.CLOUD_OPERATOR_ACCOUNT_ID,localMetrics,planMode,allowances,billingAccount,billingMethods,addressLookup,staffCertificates,translation,productionGuestMenuVenueId,tunnelProvision,preparationGoLive,plannedHandover:boxMoves,emergencyHandover:boxMoves,captures:captures?.options,pool, outbox, config, factor, portalAssets, leaseIssuer, leaseTrust, passwordScreening, host: process.env.CLOUD_HTTP_HOST ?? '127.0.0.1', port: Number(portText)});
    const address = running.server.address();
    if (!address || typeof address === 'string') throw new Error();
    console.log(JSON.stringify({status: 'listening', port: address.port}));
    // Backups are only one of its services, so the server runs on without them.
    void captures?.signIn().catch(()=>console.error('Account server could not sign in to Amazon for backup storage'));
    const limiter = new AccountRateLimiter(pool, config.rateKey);
    const lifecycle = new LifecycleStore(pool);
    let pruning = false;
    cleanup = setInterval(async () => {
      if (pruning || stopRequested) return;
      pruning = true;
      try {
        await Promise.all([
          limiter.prune().catch(()=>console.error('Account server rate cleanup failed')),
          clearEndedSignInDevices(pool!).catch(()=>console.error('Sign-in device cleanup failed')),
          warnAboutBackups(pool!,limiter,outbox,process.env.CLOUD_OPERATOR_ACCOUNT_ID).catch(()=>console.error('Backup warning failed')),
          warnAboutStoppedBackups(pool!,limiter,outbox,process.env.CLOUD_OPERATOR_ACCOUNT_ID).catch(()=>console.error('Stopped backup warning failed')),
          pruneAddressLookupCalls(pool!).catch(()=>console.error('Address lookup cleanup failed')),
          lifecycle.purgeExpiredDemos((venueId,error)=>{
            const details = error && typeof error === 'object' ? error as {code?: unknown; constraint?: unknown} : {};
            const code = typeof details.code === 'string' && /^[A-Z0-9]{5}$/.test(details.code) ? details.code : 'unknown';
            const constraint = typeof details.constraint === 'string' && /^[a-z0-9_]{1,63}$/.test(details.constraint) ? details.constraint : undefined;
            console.error('Expired demo cleanup failed', {venueId, code, constraint});
          }).catch(()=>console.error('Expired demo cleanup scan failed')),
        ]);
      }
      finally {pruning = false;}
    }, 60000); cleanup.unref();
    let sweeping = false;
    if (translation) {
      sweep = setInterval(async () => {
        if (sweeping || stopRequested) return;
        sweeping = true;
        try {await sweepTranslationJobs(pool!);} catch {console.error('Account server translation cleanup failed');}
        finally {sweeping = false;}
      }, 60000); sweep.unref();
    }
    await stopped;
  }
} catch(error) {
  const reason=error instanceof Error?error.message:'';
  const bindCode=error instanceof Error?(error.cause as NodeJS.ErrnoException|undefined)?.code:undefined;
  const bindDetail=bindCode==='EADDRINUSE'||bindCode==='EADDRNOTAVAIL'?` (${bindCode})`:'';
  console.error(reason==='backup.stage_platform'?'CLOUD_BACKUP_STAGE_ROOT requires Linux flock'
    :reason==='test_cloud.exit_stage'?'CLOUD_BACKUP_STAGE_ROOT requires a private directory'
    :reason==='cloud_operator_account_invalid'
    ?'Account server requires a lowercase UUID in CLOUD_OPERATOR_ACCOUNT_ID'
    :reason==='production_guest_menu_invalid'
    ?'CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID must be a lowercase UUID in production with existing plans'
    :reason==='named_test_box_invalid'
    ?'CLOUD_NAMED_TEST_BOX_INSTALLATION_ID requires lowercase UUIDs for itself, CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID and CLOUD_PRODUCTION_TUNNEL_CELL_ID'
    :reason==='production_tunnel_invalid'
    ?'CLOUD_PRODUCTION_TUNNEL_CELL_ID requires a lowercase UUID and CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID in production with existing plans'
    :reason==='customer_menu_cells_invalid'
    ?'CLOUD_CUSTOMER_MENU_CELLS requires one gateway UUID, in production with existing plans and without a pilot'
    :reason==='preparation_go_live_invalid'
    ?'CLOUD_PREPARATION_GO_LIVE must be true or false, and true requires CLOUD_CUSTOMER_MENU_CELLS'
    :reason==='box_moves_invalid'
    ?'CLOUD_BOX_MOVES must be true or false, and true requires CLOUD_CUSTOMER_MENU_CELLS'
    :reason==='production_tunnel_issuer_required'
    ?'Account server requires CLOUD_INSTALLATION_ISSUER_KEY for the production tunnel'
    :reason==='production_guest_menu_bind_failed'
    ?`Account server could not bind the private guest menu reader${bindDetail}`
    :reason==='backup.installation_issuer_required'
    ?'Account server requires CLOUD_INSTALLATION_ISSUER_KEY when backup capture is configured'
    :reason.startsWith('CLOUD_COMPANY_')
    ?reason
    :'Account server failed; check database, migrations and configuration'); process.exitCode = 1;
} finally {
  stop();
  try {await running?.close(); captures?.close(); await pool?.end();} catch {process.exitCode = 1;}
  clearInterval(cleanup); clearInterval(sweep); clearTimeout(hardDeadline);
  process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
}
