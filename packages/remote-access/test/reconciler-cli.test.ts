import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {after,before,test} from 'node:test';
import {crypto as acmeCrypto} from 'acme-client';
import {database} from '../../account-http/test/fixtures.ts';
import {RemoteAccessStore} from '../src/placement.ts';
import {verifyManifest} from '../src/manifest.ts';
import {guestMenuFixture} from './fixtures/guest-menu.ts';
import {cliEnvironment} from './fixtures/cli-environment.ts';

let db:Awaited<ReturnType<typeof database>>,root:string,databaseUrl:string,subnet=50;
const peerKey=()=>randomBytes(32).toString('base64');
before(async()=>{db=await database();root=await mkdtemp(join(tmpdir(),'cloud-reconciler-cli-'));const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);databaseUrl=url.toString();});
after(async()=>{await db?.close();await rm(root,{recursive:true,force:true});});

async function fixture(){
 const store=new RemoteAccessStore(db.pool),cellId=randomUUID(),signing=generateKeyPairSync('ed25519'),output=join(root,`${cellId}.json`),signingKeyFile=join(root,`${cellId}.key`),accountKeyFile=join(root,'account.key'),dnsModule=join(root,'dns.mjs');
 await store.createCell({id:cellId,country:'ES',provider:'aws',environment:'test',suffix:`cell-${cellId}.example.test`,subnet:++subnet,publicKey:peerKey(),endpoint:`gateway-${cellId}.example.test:51820`});
 await writeFile(signingKeyFile,signing.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});await writeFile(accountKeyFile,await acmeCrypto.createPrivateKey(),{mode:0o600});
 await writeFile(dnsModule,"export default {present:async()=>{},remove:async()=>{},point:async()=>{}};\n",{mode:0o600});
 const configFile=join(root,`${cellId}.config.json`);await writeFile(configFile,JSON.stringify({routes:[{cellId,output,signingKeyFile,publicCertificates:root}],keyDirectory:join(root,'keys'),acme:{directoryUrl:'https://acme.example.test/directory',email:'local@example.test',accountKeyFile,dnsModule}}),{mode:0o600});
 return {cellId,signing,output,configFile};
}
const runWith=(env:NodeJS.ProcessEnv,...args:string[])=>spawnSync(process.execPath,['src/reconciler-cli.ts',...args],{cwd:new URL('..',import.meta.url),encoding:'utf8',env:cliEnvironment({DATABASE_URL:databaseUrl,...env})});
const run=(...args:string[])=>runWith({},...args);

test('trusted CLI arguments, once and status are strict and redact configuration failures',async()=>{
 const missing=run();assert.equal(missing.status,1);assert.equal(missing.stdout,'');assert.equal(missing.stderr,'Remote configuration reconciler failed; check its trusted configuration and database migrations\n');
 const value=await fixture(),once=run(value.configFile,'--once');assert.equal(once.status,0,once.stderr);assert.equal(JSON.parse(once.stdout).enabled,1);
 const envelope=JSON.parse(await readFile(value.output,'utf8'));assert.equal(verifyManifest(envelope,value.signing.publicKey,value.cellId).routes.length,0);
 const status=run(value.configFile,'--status');assert.equal(status.status,0,status.stderr);assert.deepEqual(JSON.parse(status.stdout),{enabled:1,due:0,running:0,failed:0,retrying:0,oldestDueAt:null});
 const extra=run(value.configFile,'--bad');assert.equal(extra.status,1);assert.equal(extra.stderr,'Remote configuration reconciler failed; check its trusted configuration and database migrations\n');
});
test('a DNS module without stable-name publication is refused before scheduling',async()=>{
 const value=await fixture(),config=JSON.parse(await readFile(value.configFile,'utf8'));
 try{
 await writeFile(config.acme.dnsModule,"export default {present:async()=>{},remove:async()=>{}};\n");
 const result=run(value.configFile,'--once');
 assert.equal(result.status,1);assert.equal(result.stdout,'');
 assert.equal(result.stderr,'Remote configuration reconciler failed; check its trusted configuration and database migrations\n');
 assert.equal((await db.pool.query('SELECT count(*)::integer AS n FROM remote_configuration_jobs WHERE target_id=$1',[value.cellId])).rows[0].n,0);
 }finally{await db.pool.query('DELETE FROM remote_cells WHERE id=$1',[value.cellId]);}
});

test('a missing exact route mapping fails only that target with a redacted code',async()=>{
 const configured=await fixture(),store=new RemoteAccessStore(db.pool),unmapped=randomUUID();
 await store.createCell({id:unmapped,country:'ES',provider:'aws',environment:'test',suffix:`cell-${unmapped}.example.test`,subnet:++subnet,publicKey:peerKey(),endpoint:`gateway-${unmapped}.example.test:51820`});
 const results=[run(configured.configFile,'--once'),run(configured.configFile,'--once')];for(const result of results)assert.equal(result.status,0,result.stderr);
 const row=(await db.pool.query("SELECT status,last_error FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[unmapped])).rows[0];assert.deepEqual(row,{status:'pending',last_error:'reconcile_failed'});
 assert.doesNotMatch(results.map(result=>result.stdout+result.stderr).join(''),/mapping|ENOENT|private|\/Users\//);
});

test('continuous mode exits cleanly on SIGTERM',async()=>{
 const value=await fixture(),child=spawn(process.execPath,['src/reconciler-cli.ts',value.configFile],{cwd:new URL('..',import.meta.url),env:cliEnvironment({DATABASE_URL:databaseUrl}),stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>output+=value);
 let ready=false;for(let attempt=0;attempt<50;attempt++){if((await db.pool.query("SELECT 1 FROM remote_configuration_jobs WHERE kind='route' AND target_id=$1",[value.cellId])).rowCount){ready=true;break;}if(child.exitCode!==null)break;await delay(100);}
 assert.equal(ready,true,output);child.kill('SIGTERM');const code=await new Promise(resolve=>child.once('exit',resolve));assert.equal(code,0,output);
});

test('legacy staff settings and file mappings are refused',async()=>{
 const value=await fixture(),config=JSON.parse(await readFile(value.configFile,'utf8'));
 for(const staffExchange of ['yes',1,null]){await writeFile(value.configFile,JSON.stringify({...config,staffExchange}));assert.equal(run(value.configFile,'--status').status,1);}
 await writeFile(value.configFile,JSON.stringify({...config,staffExchange:true}));assert.equal(run(value.configFile,'--status').status,1);
 await writeFile(value.configFile,JSON.stringify({...config,certificates:[{installationId:randomUUID(),kind:'staff',csrFile:join(root,'staff.csr'),output:join(root,'staff.crt')}]}));assert.equal(run(value.configFile,'--status').status,1);
});

test('reconciler refuses a malformed test plan flag before scheduling or publishing',async()=>{
 const value=await fixture();
 for(const flag of ['true','2','']){
  const result=spawnSync(process.execPath,['src/reconciler-cli.ts',value.configFile,'--once'],{cwd:new URL('..',import.meta.url),encoding:'utf8',env:cliEnvironment({DATABASE_URL:databaseUrl,CLOUD_TEST_SERVICE_PLANS:flag})});
  assert.equal(result.status,1);assert.equal(result.stdout,'');assert.equal(result.stderr,'Remote configuration reconciler failed; check its trusted configuration and database migrations\n');
 }
 assert.equal((await db.pool.query('SELECT count(*)::integer AS n FROM remote_configuration_jobs WHERE target_id=$1',[value.cellId])).rows[0].n,0);
});

test('a worker configuration names only cells and its private key directory',async()=>{
 const value=await fixture(),config=JSON.parse(await readFile(value.configFile,'utf8'));delete config.certificates;
 const current={...config,keyDirectory:join(root,'keys'),routes:config.routes.map((r:Record<string,unknown>)=>({...r,publicCertificates:join(root,'public')}))};
 await writeFile(value.configFile,JSON.stringify(current));assert.equal(run(value.configFile,'--status').status,0);
 for(const legacy of [{certificates:[]},{staffExchange:true},{staffExchange:false}]){
  await writeFile(value.configFile,JSON.stringify({...current,...legacy}));const reply=run(value.configFile,'--status');assert.equal(reply.status,1);assert.equal(reply.stdout,'');
 }
});

test('a gateway mapping requires both absolute certificate-check and status paths',async()=>{
 const value=await fixture(),config=JSON.parse(await readFile(value.configFile,'utf8')),route=config.routes[0];
 const challenges=join(root,'checks'),statusDirectory=join(root,'status');
 for(const [mapping,expected] of [
  [{challenges},1],[{statusDirectory},1],[{challenges,statusDirectory:'relative'},1],
  [{challenges:'relative',statusDirectory},1],[{challenges,statusDirectory},0],
 ] as const){
  await writeFile(value.configFile,JSON.stringify({...config,routes:[{...route,...mapping}]}));
  const reply=run(value.configFile,'--status');
  assert.equal(reply.status,expected,reply.stderr);
 }
 await writeFile(value.configFile,JSON.stringify({...config,routes:[{...route,challenges,statusDirectory},{...route,cellId:randomUUID()}]}));
 assert.equal(run(value.configFile,'--status').status,1,'staged rollouts cannot mix certificate renewal modes');
});

test('the customer menu cells setting keeps the assigned staff name in the gateway list',async()=>{
 const {cellId,signing,output,configFile}=await fixture();
 const box=await guestMenuFixture(db),{staffHostname}=await new RemoteAccessStore(db.pool).provision(box.installationId,cellId,peerKey());
 await db.pool.query("UPDATE remote_hostnames SET hostname='staff.cafe.example' WHERE venue_id=$1 AND kind='staff'",[box.venueId]);
 for(const [cells,expected] of [['','staff.cafe.example'],[`${randomUUID()},${cellId}`,staffHostname]] as const){
  const once=()=>{const result=runWith({CLOUD_CUSTOMER_MENU_CELLS:cells},configFile,'--once');assert.equal(result.status,0,result.stderr);};
  // The first pass may take any new job. The second has only the gateway list left.
  once();
  await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE target_id<>$1",[cellId]);
  once();
  assert.deepEqual(verifyManifest(JSON.parse(await readFile(output,'utf8')),signing.publicKey,cellId).routes.map(route=>route.staffHostname),[expected]);
 }
});
