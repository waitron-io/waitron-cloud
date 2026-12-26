import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {AllowanceConfigStore} from '../src/billing-allowances.ts';
import {migrate} from '../src/migrate.ts';
import {migrationRelease} from './fixtures/migration-release.ts';
import {fixture} from './fixtures/relay-worker.ts';

test('release 130 keeps its permissions and email records, and accepts live ones after the upgrade',async t=>{
 const release=await migrationRelease(130);t.after(()=>release.close());
 const f=await fixture(release);t.after(()=>f.close());
 const practice=await f.venue();
 const environment=(value:string)=>f.pool.query('UPDATE relay_grants SET environment=$1 WHERE id=$2',[value,practice.grant.id]);
 const refused={code:'23514',constraint:'relay_grants_environment_check'};
 const level={transactional_email:'2',address_lookup:'2',sms:'0',content_translation:'0',rota_solver:'0'};
 await new AllowanceConfigStore(f.pool).publish({revision:1,effectiveFrom:'2020-01-01',limits:{registered:level,connected:level,hosted:level},unpaidTrial:{content_translation:'0',rota_solver:'0'}});
 const record=(service:string,revision:number|null)=>f.pool.query(`INSERT INTO billing_allowance_reservations
  (id,account_id,organisation_id,legal_business_id,venue_id,installation_id,service,operation_id,binding,units,month,revision,state)
  SELECT $1,$2,organisation_id,legal_business_id,id,$3,$4,$1,'body',1,'2026-12-01',$5,'spent' FROM venues WHERE id=$6`,
  [randomUUID(),practice.account,practice.installation,service,revision,practice.grant.venueId]);
 for(const service of ['transactional_email','address_lookup'])await record(service,1);
 const rows=async()=>Promise.all(['relay_grants','billing_allowance_reservations'].map(async table=>(await f.pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows));
 const before=await rows();
 assert.deepEqual(before.map(table=>table.length),[1,2]);
 await assert.rejects(environment('production'),refused);
 await assert.rejects(record('transactional_email',null),{code:'23502',column:'revision'});

 await migrate(f.pool);

 assert.deepEqual(await rows(),before);
 await assert.rejects(environment('demo'),refused);
 assert.equal((await environment('production')).rowCount,1);
 await assert.rejects(record('address_lookup',null),{code:'23514',constraint:'billing_allowance_reservations_revision_check'});
 assert.equal((await record('transactional_email',null)).rowCount,1);
 await assert.rejects(release.migrate(f.pool),/schema_incompatible/);
});
