import {fillCell} from './fixtures/guest-menu.ts';
import {recordPublicCopy} from './fixtures/public-copy.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {RegistrationStore,SignupStore} from '@waitron-cloud/registration';
import {database} from '../../account-http/test/fixtures.ts';
import {RemoteAccessStore} from '../src/placement.ts';
import {verifyManifest} from '../src/manifest.ts';
import {RemoteConfigurationReconciler,type ReconcilerArtifacts} from '../src/reconciler.ts';
import {crypto as acmeCrypto} from 'acme-client';

const peerKey=()=>randomBytes(32).toString('base64');
let db:Awaited<ReturnType<typeof database>>,store:RemoteAccessStore;

before(async()=>{db=await database();store=new RemoteAccessStore(db.pool);});
after(async()=>db?.close());

async function installation(email:string){
 const signup=new SignupStore(db.pool,db.outbox);await signup.request(email);
 const mail=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='verification' ORDER BY created_at DESC LIMIT 1")).rows[0]);assert.ok('token' in mail);
 const owner=await signup.complete(mail.token,{password:'a long enough test password',organisationName:'Cafés',legalBusinessName:'Cafés SL',countryCode:'ES'});
 const binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test' as const,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 const registration=new RegistrationStore(db.pool);await registration.start(binding);await registration.approveCloud(binding,owner.accountId);await registration.approveLocal(binding,randomUUID());return registration.complete(binding);
}

test('a tested destination route cuts over once and preserves customer-facing names',async()=>{
 const source={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'source.example.test',zone:'venues.example.test',subnet:21,publicKey:peerKey(),endpoint:'source-gateway.example.test:51820'};
 const target={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'target.example.test',subnet:22,publicKey:peerKey(),endpoint:'target-gateway.example.test:51820'};
 await store.createCell(source);await store.createCell(target);
 const installed=await installation('move@example.test'),venuePeer=peerKey(),active=await store.provision(installed.installationId,source.id,venuePeer);
 const [,csr]=await acmeCrypto.createCsr({commonName:active.staffHostname,altNames:[active.staffHostname]});
 const check=await store.authorizeCertificate(installed.installationId,'staff',csr.toString()),instructions=await store.hostnameInstructions(installed.installationId,'staff','staff.cafe.example.test');
 assert.deepEqual(check,{hostname:active.staffHostname,assigned:active.staffHostname,dnsName:'_acme-challenge.staff-v-'+installed.venueId+'.venues.example.test',revision:1});
 const operationId=randomUUID();
 const staged=await store.stageMove({operationId,installationId:installed.installationId,targetCellId:target.id,targetPeerPublicKey:venuePeer,port:443,expectedRevision:1});
 assert.equal(staged.state,'staged');
 assert.equal(staged.source.cellId,source.id);assert.equal(staged.target.cellId,target.id);
 assert.equal(staged.target.staffHostname,active.staffHostname);assert.equal(staged.target.publicHostname,active.publicHostname);
 assert.deepEqual((await store.manifest(source.id)).routes.map(route=>route.installationId),[installed.installationId]);
 const targetManifest=await store.manifest(target.id);assert.deepEqual(targetManifest.routes.map(route=>route.installationId),[installed.installationId]);
 assert.equal(targetManifest.routes[0]!.staffHostname,active.staffHostname);assert.equal(targetManifest.routes[0]!.publicHostnames[0],active.publicHostname);
 await assert.rejects(store.completeMove(operationId,1),/move_not_ready/);
 const ready=await store.markMoveReady(operationId,1,targetManifest.sequence);assert.equal(ready.state,'ready');assert.equal(ready.readinessSequence,targetManifest.sequence);
 await recordPublicCopy(db.pool,operationId);const completed=await store.completeMove(operationId,1);assert.equal(completed.state,'completed');assert.equal(completed.revision,2);assert.equal(completed.target.cellId,target.id);
 assert.deepEqual(await store.completeMove(operationId,1),completed);
 assert.deepEqual((await store.manifest(source.id)).routes,[]);
 const destination=await store.manifest(target.id);assert.deepEqual(destination.routes.map(route=>route.installationId),[installed.installationId]);
 assert.equal(destination.routes[0]!.staffHostname,active.staffHostname);assert.equal(destination.routes[0]!.publicHostnames[0],active.publicHostname);
 assert.deepEqual(await store.authorizeCertificate(installed.installationId,'staff',csr.toString()),{...check,revision:2});
 assert.deepEqual(await store.hostnameInstructions(installed.installationId,'staff','staff.cafe.example.test'),instructions);
 const row=(await db.pool.query("SELECT i.configuration_revision,s.state,s.configuration FROM installations i JOIN installation_services s ON s.installation_id=i.id AND s.service='remote_access' WHERE i.id=$1",[installed.installationId])).rows[0];
 assert.equal(row.configuration_revision,2);assert.equal(row.state,'provisioning');assert.equal(row.configuration.cellId,target.id);assert.equal(row.configuration.staffHostname,active.staffHostname);
});

for(const customerGuestMenu of [true,false])test(`a move ${customerGuestMenu?'with customer menu cells keeps the assigned staff name':"without customer menu cells carries the owner's staff name"} in its replies, the target list and the box settings`,async()=>{
 const stem=`menu-move-${customerGuestMenu}`,custom=`staff.${stem}.example`,subnet=customerGuestMenu?36:38,remote=new RemoteAccessStore(db.pool,'existing',undefined,customerGuestMenu);
 const [source,target]=[subnet,subnet+1].map(subnet=>({id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:`${stem}-${subnet}.example.test`,subnet,publicKey:peerKey(),endpoint:'gateway.example.test:51820'})) as [Parameters<typeof store.createCell>[0],Parameters<typeof store.createCell>[0]];
 if(customerGuestMenu)target.environment='production';
 await remote.createCell(source);await remote.createCell(target);
 const installed=await installation(`${stem}@example.test`),active=await remote.provision(installed.installationId,source.id,peerKey()),expected=customerGuestMenu?active.staffHostname:custom;
 if(customerGuestMenu)await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[installed.venueId]);
 await db.pool.query("UPDATE remote_hostnames SET hostname=$2 WHERE venue_id=$1 AND kind='staff'",[installed.venueId,custom]);
 const operationId=randomUUID(),staged=await remote.stageMove({operationId,installationId:installed.installationId,targetCellId:target.id,targetPeerPublicKey:active.peerPublicKey,expectedRevision:1});
 assert.deepEqual([staged.source.staffHostname,staged.target.staffHostname],[expected,expected]);
 const signing=generateKeyPairSync('ed25519');let published='';
 const artifacts:ReconcilerArtifacts={readPublicCertificate:async()=>undefined,publishPublicCertificate:async()=>{throw Error('unused');},publishManifest:async(_cell,envelope)=>{published=envelope;}};
 const worker=new RemoteConfigurationReconciler(db.pool,{customerGuestMenu,artifacts,signingKeyForCell:async()=>signing.privateKey});
 await worker.schedule();await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+CASE target_id WHEN $1 THEN interval '0' ELSE interval '1 day' END",[target.id]);
 await worker.runOnce();
 assert.equal((await db.pool.query('SELECT last_error FROM remote_configuration_jobs WHERE target_id=$1',[target.id])).rows[0].last_error,null);
 const list=verifyManifest(JSON.parse(published),signing.publicKey,target.id);
 assert.deepEqual(list.routes.map(route=>route.staffHostname),[expected]);
 const ready=await remote.markMoveReady(operationId,1,list.sequence);assert.equal(ready.target.staffHostname,expected);
 await recordPublicCopy(db.pool,operationId);const completed=await remote.completeMove(operationId,1);
 assert.deepEqual([completed.source.staffHostname,completed.target.staffHostname],[expected,expected]);
 const saved=(await db.pool.query("SELECT configuration FROM installation_services WHERE installation_id=$1 AND service='remote_access'",[installed.installationId])).rows[0].configuration;
 assert.equal(saved.cellId,target.id);assert.equal(saved.staffHostname,expected);
});

test('readiness evidence must come from a manifest exported after staging',async()=>{
 const source={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'ready-source.example.test',subnet:30,publicKey:peerKey(),endpoint:'ready-source-gateway.example.test:51820'};
 const target={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'ready-target.example.test',subnet:31,publicKey:peerKey(),endpoint:'ready-target-gateway.example.test:51820'};
 await store.createCell(source);await store.createCell(target);
 const installed=await installation('ready-evidence@example.test'),active=await store.provision(installed.installationId,source.id,peerKey());
 const beforeStage=await store.manifest(target.id),operationId=randomUUID();
 await store.stageMove({operationId,installationId:installed.installationId,targetCellId:target.id,targetPeerPublicKey:active.peerPublicKey,expectedRevision:1});
 await assert.rejects(store.markMoveReady(operationId,1,beforeStage.sequence),/move_not_exported/);
 const afterStage=await store.manifest(target.id);
 assert.equal((await store.markMoveReady(operationId,1,afterStage.sequence)).state,'ready');
});

test('a staged destination peer key is reserved against later provisioning',async()=>{
 const source={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'reserved-source.example.test',subnet:32,publicKey:peerKey(),endpoint:'reserved-source-gateway.example.test:51820'};
 const target={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'reserved-target.example.test',subnet:33,publicKey:peerKey(),endpoint:'reserved-target-gateway.example.test:51820'};
 await store.createCell(source);await store.createCell(target);
 const selected=await installation('reserved-selected@example.test'),claimant=await installation('reserved-claimant@example.test');
 await store.provision(selected.installationId,source.id,peerKey());
 const reservedKey=peerKey();
 await store.stageMove({operationId:randomUUID(),installationId:selected.installationId,targetCellId:target.id,targetPeerPublicKey:reservedKey,expectedRevision:1});
 await assert.rejects(store.provision(claimant.installationId,source.id,reservedKey),/placement_conflict/);
});

test('a late peer-key conflict is reported as a move conflict without changing the source',async()=>{
 const source={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'late-source.example.test',subnet:34,publicKey:peerKey(),endpoint:'late-source-gateway.example.test:51820'};
 const target={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'late-target.example.test',subnet:35,publicKey:peerKey(),endpoint:'late-target-gateway.example.test:51820'};
 await store.createCell(source);await store.createCell(target);
 const selected=await installation('late-selected@example.test'),claimant=await installation('late-claimant@example.test');
 const active=await store.provision(selected.installationId,source.id,peerKey());await store.provision(claimant.installationId,source.id,peerKey());
 const operationId=randomUUID(),reservedKey=peerKey();
 await store.stageMove({operationId,installationId:selected.installationId,targetCellId:target.id,targetPeerPublicKey:reservedKey,expectedRevision:1});
 await db.pool.query('UPDATE remote_placements SET peer_public_key=$2 WHERE installation_id=$1',[claimant.installationId,reservedKey]);
 const exported=await store.manifest(target.id);await store.markMoveReady(operationId,1,exported.sequence);
 await recordPublicCopy(db.pool,operationId);await assert.rejects(store.completeMove(operationId,1),/move_conflict/);
 const current=(await db.pool.query('SELECT cell_id,host(address) AS address FROM remote_placements WHERE installation_id=$1',[selected.installationId])).rows[0];
 assert.deepEqual(current,{cell_id:source.id,address:active.address});
 assert.equal((await store.cancelMove(operationId,1)).state,'cancelled');
});

test('competing, cancelled and stale moves cannot disturb either active venue',async()=>{
 const source={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'move-source.example.test',subnet:23,publicKey:peerKey(),endpoint:'move-source-gateway.example.test:51820'};
 const target={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'move-target.example.test',subnet:24,publicKey:peerKey(),endpoint:'move-target-gateway.example.test:51820'};
 const alternate={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'move-alternate.example.test',subnet:25,publicKey:peerKey(),endpoint:'move-alternate-gateway.example.test:51820'};
 await store.createCell(source);await store.createCell(target);await store.createCell(alternate);
 const selected=await installation('selected@example.test'),other=await installation('other@example.test');
 const selectedPlacement=await store.provision(selected.installationId,source.id,peerKey()),otherPlacement=await store.provision(other.installationId,source.id,peerKey());
 const firstId=randomUUID(),first=await store.stageMove({operationId:firstId,installationId:selected.installationId,targetCellId:target.id,targetPeerPublicKey:selectedPlacement.peerPublicKey,expectedRevision:1});
 const firstManifest=await store.manifest(target.id);assert.equal(firstManifest.routes.length,1);
 await assert.rejects(store.stageMove({operationId:randomUUID(),installationId:selected.installationId,targetCellId:alternate.id,targetPeerPublicKey:peerKey(),expectedRevision:1}),/move_conflict/);
 const pending=await store.stageMove({operationId:randomUUID(),installationId:other.installationId,targetCellId:target.id,targetPeerPublicKey:otherPlacement.peerPublicKey,expectedRevision:1});
 assert.notEqual(pending.target.address,first.target.address);
 await store.cancelMove(pending.operationId,1);
 const cancelled=await store.cancelMove(firstId,1);assert.equal(cancelled.state,'cancelled');assert.deepEqual(await store.cancelMove(firstId,1),cancelled);
 assert.deepEqual((await store.manifest(target.id)).routes,[]);
 const secondId=randomUUID(),second=await store.stageMove({operationId:secondId,installationId:selected.installationId,targetCellId:target.id,targetPeerPublicKey:selectedPlacement.peerPublicKey,expectedRevision:1});
 assert.equal(second.target.address,first.target.address,'a cancelled move releases its address');
 const exported=await store.manifest(target.id);await store.markMoveReady(secondId,1,exported.sequence);
 await store.setHostname(selected.installationId,'staff',selectedPlacement.staffHostname,1);
 await assert.rejects(store.completeMove(secondId,1),/revision_conflict/);
 assert.deepEqual((await store.manifest(target.id)).routes,[],'a stale staged route is no longer exported');
 assert.equal((await store.cancelMove(secondId,1)).state,'cancelled');
 const sourceRoutes=(await store.manifest(source.id)).routes;
 assert.deepEqual(sourceRoutes.map(route=>route.installationId).sort(),[other.installationId,selected.installationId].sort());
 const stillOther=sourceRoutes.find(route=>route.installationId===other.installationId)!;
 assert.equal(stillOther.address,otherPlacement.address);assert.equal(stillOther.staffHostname,otherPlacement.staffHostname);assert.equal(stillOther.peerPublicKey,otherPlacement.peerPublicKey);
});

test('revocation, environment and capacity bounds fail before active placement changes',async()=>{
 const source={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'bounds-source.example.test',subnet:26,publicKey:peerKey(),endpoint:'bounds-source-gateway.example.test:51820'};
 const target={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'bounds-target.example.test',subnet:27,publicKey:peerKey(),endpoint:'bounds-target-gateway.example.test:51820'};
 const full={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'bounds-full.example.test',subnet:28,publicKey:peerKey(),endpoint:'bounds-full-gateway.example.test:51820'};
 const production={id:randomUUID(),country:'ES',provider:'aws',environment:'production',suffix:'bounds-production.example.test',subnet:29,publicKey:peerKey(),endpoint:'bounds-production-gateway.example.test:51820'};
 await store.createCell(source);await store.createCell(target);await store.createCell(full);await store.createCell(production);await fillCell(db,full.id);
 const installed=await installation('bounds@example.test'),active=await store.provision(installed.installationId,source.id,peerKey());
 await assert.rejects(store.stageMove({operationId:randomUUID(),installationId:installed.installationId,targetCellId:production.id,targetPeerPublicKey:active.peerPublicKey,expectedRevision:1}),/cell_unavailable/);
 await assert.rejects(store.stageMove({operationId:randomUUID(),installationId:installed.installationId,targetCellId:full.id,targetPeerPublicKey:active.peerPublicKey,expectedRevision:1}),/cell_full/);
 const operationId=randomUUID();await store.stageMove({operationId,installationId:installed.installationId,targetCellId:target.id,targetPeerPublicKey:active.peerPublicKey,expectedRevision:1});
 const exported=await store.manifest(target.id);await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[installed.installationId]);
 assert.deepEqual((await store.manifest(target.id)).routes,[]);await assert.rejects(store.markMoveReady(operationId,1,exported.sequence),/revoked/);
 assert.equal((await store.cancelMove(operationId,1)).state,'cancelled');
 const current=(await db.pool.query('SELECT cell_id,host(address) AS address FROM remote_placements WHERE installation_id=$1',[installed.installationId])).rows[0];assert.deepEqual(current,{cell_id:source.id,address:active.address});
});
