import assert from 'node:assert/strict';
import {test} from 'node:test';
import {migrate} from '../src/migrate.ts';
import {migrationRelease} from './fixtures/migration-release.ts';
import {fixture} from './fixtures/relay-worker.ts';

test('release 130 keeps its practice permission and accepts a live one after the upgrade',async t=>{
 const release=await migrationRelease(130);t.after(()=>release.close());
 const f=await fixture(release);t.after(()=>f.close());
 const practice=await f.venue();
 const environment=(value:string)=>f.pool.query('UPDATE relay_grants SET environment=$1 WHERE id=$2',[value,practice.grant.id]);
 const refused={code:'23514',constraint:'relay_grants_environment_check'};
 const rows=async()=>(await f.pool.query('SELECT * FROM relay_grants ORDER BY id')).rows;
 const before=await rows();
 assert.equal(before.length,1);
 await assert.rejects(environment('production'),refused);

 await migrate(f.pool);

 assert.deepEqual(await rows(),before);
 await assert.rejects(environment('demo'),refused);
 assert.equal((await environment('production')).rowCount,1);
 await assert.rejects(release.migrate(f.pool),/schema_incompatible/);
});
