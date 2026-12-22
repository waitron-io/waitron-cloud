import {recordPublicCopy} from './fixtures/public-copy.ts';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,before,test} from 'node:test';
import {RegistrationStore,SignupStore} from '@waitron-cloud/registration';
import {database} from '../../account-http/test/fixtures.ts';
import {RemoteAccessStore} from '../src/placement.ts';
import {cliEnvironment} from './fixtures/cli-environment.ts';

const peerKey=()=>randomBytes(32).toString('base64');
let db:Awaited<ReturnType<typeof database>>,store:RemoteAccessStore,root:string,databaseUrl:string;

before(async()=>{
 db=await database();store=new RemoteAccessStore(db.pool);root=await mkdtemp(join(tmpdir(),'cloud-move-operator-'));
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);databaseUrl=url.toString();
});
after(async()=>{await db?.close();await rm(root,{recursive:true,force:true});});

async function installation(){
 const signup=new SignupStore(db.pool,db.outbox);await signup.request(`operator-move-${randomUUID()}@example.test`);
 const mail=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='verification' ORDER BY created_at DESC LIMIT 1")).rows[0]);assert.ok('token' in mail);
 const owner=await signup.complete(mail.token,{password:'a long enough test password',organisationName:'Cafés',legalBusinessName:'Cafés SL',countryCode:'ES'});
 const binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test' as const,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 const registration=new RegistrationStore(db.pool);await registration.start(binding);await registration.approveCloud(binding,owner.accountId);await registration.approveLocal(binding,randomUUID());return registration.complete(binding);
}

async function operator(command:string,value:unknown,planFlag?:string,menuCells=''){
 const file=join(root,randomUUID()+'.json');await writeFile(file,JSON.stringify(value),{mode:0o600});
 return spawnSync(process.execPath,['src/operator-cli.ts',command,file],{cwd:new URL('..',import.meta.url),encoding:'utf8',env:cliEnvironment({DATABASE_URL:databaseUrl,CLOUD_CUSTOMER_MENU_CELLS:menuCells,...(planFlag===undefined?{}:{CLOUD_TEST_SERVICE_PLANS:planFlag})})});
}

test('trusted commands fail closed and replay the durable completed move after a lost reply',async()=>{
 const source={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'operator-source.example.test',subnet:31,publicKey:peerKey(),endpoint:'operator-source-gateway.example.test:51820'};
 const target={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'operator-target.example.test',subnet:32,publicKey:peerKey(),endpoint:'operator-target-gateway.example.test:51820'};
 await store.createCell(source);await store.createCell(target);const installed=await installation(),active=await store.provision(installed.installationId,source.id,peerKey()),operationId=randomUUID();
 const staged=await operator('move-stage',{operationId,installationId:installed.installationId,targetCellId:target.id,targetPeerPublicKey:active.peerPublicKey,expectedRevision:1});
 assert.equal(staged.status,0,staged.stderr);assert.equal(JSON.parse(staged.stdout).state,'staged');
 const stale=await operator('move-ready',{operationId,expectedRevision:1,sequence:999});assert.equal(stale.status,1);assert.equal(stale.stdout,'');assert.equal(stale.stderr,'remote.command_failed\n');
 const sequence=(await store.manifest(target.id)).sequence,ready=await operator('move-ready',{operationId,expectedRevision:1,sequence});assert.equal(ready.status,0,ready.stderr);assert.equal(JSON.parse(ready.stdout).state,'ready');
 await recordPublicCopy(db.pool,operationId);const completed=await operator('move-commit',{operationId,expectedRevision:1});assert.equal(completed.status,0,completed.stderr);assert.equal(JSON.parse(completed.stdout).state,'completed');
 const replay=await operator('move-commit',{operationId,expectedRevision:1});assert.equal(replay.status,0,replay.stderr);assert.deepEqual(JSON.parse(replay.stdout),JSON.parse(completed.stdout));
 const cancelCompleted=await operator('move-cancel',{operationId,expectedRevision:1});assert.equal(cancelCompleted.status,1);assert.equal(cancelCompleted.stderr,'remote.command_failed\n');
});

test('operator forwards explicit test mode and rejects malformed mode before changing placement',async()=>{
 const installed=await installation(),cellId=randomUUID(),key=peerKey();await store.createCell({id:cellId,country:'ES',provider:'aws',environment:'test',suffix:'plan-operator.example.test',subnet:33,publicKey:peerKey(),endpoint:'gateway.example.test:51820'});
 const input={installationId:installed.installationId,cellId,peerPublicKey:key};
 for(const flag of ['1','true','2','']){const refused=await operator('provision',input,flag);assert.equal(refused.status,1);assert.equal(refused.stdout,'');}
 assert.equal((await db.pool.query('SELECT count(*)::integer AS n FROM remote_placements WHERE installation_id=$1',[installed.installationId])).rows[0].n,0);
 assert.equal((await operator('provision',input,'0')).status,0);
});

test('the customer menu cells setting keeps the assigned staff name in an operator placement',async()=>{
 const installed=await installation(),cellId=randomUUID();await store.createCell({id:cellId,country:'ES',provider:'aws',environment:'test',suffix:'menu-operator.example.test',subnet:34,publicKey:peerKey(),endpoint:'gateway.example.test:51820'});
 const placed=await store.provision(installed.installationId,cellId,peerKey()),input={installationId:installed.installationId,cellId,peerPublicKey:placed.peerPublicKey};
 await db.pool.query("UPDATE remote_hostnames SET hostname='staff.cafe.example' WHERE venue_id=$1 AND kind='staff'",[installed.venueId]);
 for(const [cells,expected] of [['','staff.cafe.example'],[`${randomUUID()},${cellId}`,placed.staffHostname]] as const){
  const reply=await operator('provision',input,undefined,cells);assert.equal(reply.status,0,reply.stderr);
  assert.equal(JSON.parse(reply.stdout).staffHostname,expected);
 }
});

test('the cell command refuses a cell file without zone',async()=>{
 const cell={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'cli-zone.example.test',subnet:220,publicKey:peerKey(),endpoint:'gateway.example.test:51820'};
 const refused=await operator('cell',cell);assert.equal(refused.status,1);assert.equal(refused.stderr,'remote.command_failed\n');
 assert.equal((await db.pool.query('SELECT count(*) FROM remote_cells WHERE id=$1',[cell.id])).rows[0].count,'0');
 const accepted=await operator('cell',{...cell,zone:(await db.pool.query("SELECT suffix FROM remote_country_zones WHERE country='ES' AND environment='test'")).rows[0].suffix});assert.equal(accepted.status,0,accepted.stderr);
});
