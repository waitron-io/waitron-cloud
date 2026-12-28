import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {guestMenuFixture} from '../../remote-access/test/fixtures/guest-menu.ts';
import {migrationRelease} from '../../registration/test/fixtures/migration-release.ts';
import {migrate} from '../../registration/src/migrate.ts';
import {database} from './fixtures.ts';

const publicKey=()=>randomBytes(32).toString('base64');

test('the upgrade releases only removed addresses and refuses the old migration runner',async()=>{
 const prior=await migrationRelease(140),db=await database();
 try{
  await db.pool.query(`DROP SCHEMA ${db.schema} CASCADE; CREATE SCHEMA ${db.schema}`);
  await prior.migrate(db.pool);
  const retired=await guestMenuFixture(db),active=await guestMenuFixture(db);
  const remote=new RemoteAccessStore(db.pool),cell=randomUUID();
  await remote.createCell({id:cell,country:'ES',provider:'aws',environment:'test',suffix:'upgrade.example.test',subnet:51,publicKey:publicKey(),endpoint:'gateway.example.test:51820'});
  const old=await remote.provision(retired.installationId,cell,publicKey());
  const targetCellId=randomUUID(),operationId=randomUUID();
  await remote.createCell({id:targetCellId,country:'ES',provider:'aws',environment:'test',suffix:'target.example.test',subnet:52,publicKey:publicKey(),endpoint:'gateway.example.test:51820'});
  await remote.stageMove({operationId,installationId:retired.installationId,targetCellId,targetPeerPublicKey:old.peerPublicKey,expectedRevision:1});
  const kept=await remote.provision(active.installationId,cell,publicKey());
  await db.pool.query('UPDATE installations SET revoked_at=now(),portal_removed_at=now() WHERE id=$1',[retired.installationId]);
  await migrate(db.pool);
  const addresses=await db.pool.query('SELECT installation_id,host(address) AS address FROM remote_placements');
  assert.deepEqual(Object.fromEntries(addresses.rows.map(r=>[r.installation_id,r.address])),{[retired.installationId]:null,[active.installationId]:kept.address});
  assert.equal((await db.pool.query('SELECT state FROM remote_cell_moves WHERE id=$1',[operationId])).rows[0].state,'cancelled');
  await assert.rejects(prior.migrate(db.pool),/schema_incompatible/);
 }finally{await db.close();await prior.close();}
});
