// Executed only in the pinned genuine Waitron image; its disposable tmpfs never starts a venue server.
import {readFile,mkdir,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mock} from 'node:test';
let stage='imports';process.on('uncaughtException',error=>{console.error('fixture-error:'+stage+':'+(/^[a-zA-Z_.0-9]+$/.test(error.code??'')?error.code:error.name));process.exit(1);});
const require=createRequire('/waitron/apps/server/package.json');
const {openVenueDatabase}=require('@waitron/db'),{applyMigrations,manifestSets,migrationOptionsFor}=require('@waitron/migrations');
const {sql}=require('drizzle-orm');
const {hashPin,hashPassword}=require('@waitron/identity');
const {provisionVenue,venueModuleConfig}=await import('/waitron/apps/server/src/provision.ts');
const {ensureBoxSecrets}=await import('/waitron/apps/server/src/box-secrets.ts');
const {writeTradingEnv}=await import('/waitron/apps/server/src/trading-config.ts');
// Records one invoice; `filed` then replaces the box number in that record, as a damaged database would hold it.
async function sell(db,nodeId,{filed}){
 stage='sale';const {recordSale}=require('@waitron/core'),{withTransaction}=require('@waitron/db'),fiscal='/waitron/packages/fiscal-verifactu/';
 const {VerifactuBackend}=await import(fiscal+'src/backend.ts'),{runningIdentity}=await import(fiscal+'src/software-identity.ts'),{saleInput,steadyClock}=await import(fiscal+'test/write-path-fixtures.ts');
 const now={...steadyClock.now(),instant:new Date()},clock={...steadyClock,now:()=>now};
 const backend=new VerifactuBackend({deploymentEnvironment:'preproduction',clock,db,identity:runningIdentity('preproduction')});
 const [series]=await db.all(sql`select id from invoice_series where purpose = 'standard'`);
 await withTransaction(db,tx=>recordSale(tx,backend,saleInput({nodeId,seriesId:series.id,clock})));
 if(!filed)return;
 stage='damage';const guards=await db.all(sql`select name, sql as text from sqlite_schema where type = 'trigger' and tbl_name = 'verifactu_records'`);
 for(const {name} of guards)await db.execute(sql`drop trigger ${sql.identifier(name)}`);
 await db.execute(sql`update verifactu_records set sistema_informatico = json_set(sistema_informatico, '$.NumeroInstalacion', ${filed})`);
 for(const {text} of guards)await db.execute(sql.raw(text));
}
let text='';for await(const bytes of process.stdin){text+=bytes;if(text.length>65536)throw Error('fixture.input');}const input=JSON.parse(text);
// A sale needs a tax number whose control letter is right, and a Waitron that keeps a venue's master key.
const taxId=input.sale?'73000001W':'73000001K';
const root=await mkdtemp('/tmp/cloud-integration-backup-d79-'),venue=join(root,'venue');
stage='migrations';await applyMigrations(venue,migrationOptionsFor(manifestSets(),null));
const store=await openVenueDatabase(venue);let provisioned;
stage='provision';if(input.sale)mock.timers.enable({apis:['Date'],now:Date.parse(input.sale.openedAt)});try{provisioned=await provisionVenue({ownerDb:store.venue,moduleConfig:venueModuleConfig({overrides:new Map()},'ES-common'),database:'d79-snapshot',stateDir:root},{environment:'preproduction',initialAllocation:{kind:'throwaway',hostEnvironment:'preproduction'},venue:{country:'ES',taxId:taxId,legalName:'Cloud Test SL',name:'D79 Snapshot Venue',fiscalTerritory:'ES-common',invoiceLocales:['es-ES'],operationDescription:'Venta de prueba',addressLine1:'Calle Mayor 1',addressLine2:null,postalCode:'28013',city:'Madrid',province:'Madrid',timeZone:'Europe/Madrid',dayCutover:'05:00',...(input.sale?.codes??{seriesCode:'A',rectificativeSeriesCode:'R'}),admin:{displayName:'Cloud test manager',pinHash:hashPin('1234'),passwordHash:hashPassword('Local integration password'),email:'owner@example.test',locale:'en-GB'}}});if(input.sale)await sell(store.venue,provisioned.nodeId,input.sale);}finally{mock.timers.reset();await store.close();}
stage='secrets';await ensureBoxSecrets({stateDir:root,hostnames:['localhost'],now:()=>new Date(),listIpv4:()=>[]});
if(input.sale){
 const {mintMasterKey}=await import('/waitron/apps/server/src/testing/master-key.ts'),{heldBackupKey,HELD_MASTER_KEY_DAY}=await import('/waitron/apps/server/src/testing/backup-key.ts');
 const {writeBackupKey}=await import('/waitron/apps/server/src/backup-env-writer.ts');
 const masterKey=require('@waitron/credentials').makeMasterKey(),keyStore=await openVenueDatabase(venue);
 try{await mintMasterKey(keyStore.venue,{bytes:masterKey,madeAt:new Date(HELD_MASTER_KEY_DAY)});}finally{await keyStore.close();}
 await writeBackupKey(root,heldBackupKey(masterKey));
}
await writeTradingEnv(root,{nodeId:provisioned.nodeId,locationId:provisioned.locationId,environment:'preproduction',developmentMode:true,onboardingIntent:'demo'});
// A complete preproduction archive includes its test certificate through Waitron's normal vault writer.
// No captured record or fiscal allocation is rewritten to satisfy verification; `filed` only damages one.
stage='certificate';
const {makeAuthority}=await import('/waitron/packages/fiscal-verifactu/test/certificate-fixtures.ts');
const {sealAeatSecret}=await import('/waitron/packages/fiscal-verifactu/src/provisioning-secret.ts');
const {loadBoxEnv}=await import('/waitron/apps/server/src/box-env.ts');
const {loadKeyRing,establishNodeSigningKey}=require('@waitron/credentials');
const certificate=makeAuthority().issue({organizationIdentifier:'VATES-'+taxId}),certificateStore=await openVenueDatabase(venue);
try{const ring=loadKeyRing(await loadBoxEnv({},root));if(input.sale)await establishNodeSigningKey(certificateStore.venue,certificateStore.node,ring,provisioned.nodeId);await sealAeatSecret({db:certificateStore.venue,ring,nodeId:provisioned.nodeId},{pfxBase64:certificate.pfx.toString('base64'),passphrase:certificate.passphrase,certKind:'sello'});}finally{await certificateStore.close();}
stage='capture';const child=spawn(process.execPath,['--permission','--allow-fs-read=*','--allow-fs-write='+root,'--allow-worker','--allow-child-process','--allow-addons','--import',require.resolve('tsx'),'/waitron/apps/server/scripts/cloud-backup-fixture.ts'],{cwd:'/waitron/apps/server',env:{...process.env,TSX_DISABLE_CACHE:'1',CLOUD_TEST_ROOT:root},stdio:['pipe','pipe','pipe']});
let output='';child.stdout.on('data',part=>output+=part);child.stderr.on('data',()=>{});child.stdin.end(JSON.stringify({command:'capture',recoveryKey:input.recoveryKey}));
const timer=setTimeout(()=>child.kill('SIGKILL'),input.sale?90000:30000);let code;try{code=await new Promise(resolve=>child.once('close',resolve));}finally{clearTimeout(timer);}if(code!==0)throw Error('fixture.capture_failed');
const metadata=JSON.parse(output.trim().split('\n').at(-1));
const records=[];if(input.sale){const kept=await openVenueDatabase(venue);try{records.push(...await kept.venue.all(sql`select r.num_serie_factura as invoice, json_extract(r.sistema_informatico,'$.NumeroInstalacion') as filed, i.numero_instalacion as stored from verifactu_records r join verifactu_identities i on i.id = r.sif_id`));}finally{await kept.close();}}
console.log(JSON.stringify({metadata,records,archive:(await readFile(join(root,'captured.backup.enc'))).toString('base64')}));
