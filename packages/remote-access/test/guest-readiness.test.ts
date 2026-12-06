import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {transaction} from '@waitron-cloud/registration';
import {guestMenuFixture,registerGuestMenuInstallation} from './fixtures/guest-menu.ts';
import {setGuestMenuBlocked} from '../src/guest-menu.ts';
import {RemoteAccessStore} from '../src/placement.ts';
import {checkGuestReadiness} from '../src/guest-readiness.ts';
import type {ProbeServiceResult} from '../src/probe.ts';

test('guest readiness updates only the current Spain pilot without changing its configuration revision',async t=>{
 const f=await guestMenuFixture(undefined,'production'),pool=f.db.pool;
 t.after(()=>f.db.close());
 const other=await registerGuestMenuInstallation(pool,f.owner,'production');
 const cellId=randomUUID(),remote=new RemoteAccessStore(pool),key=()=>randomBytes(32).toString('base64');
 await remote.createCell({id:cellId,country:'ES',provider:'aws',environment:'production',suffix:'guest-ready.example.test',
  subnet:46,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const placement=await remote.provision(f.installationId,cellId,key());
 await remote.provision(other.installationId,cellId,key());
 const view=async (id=f.installationId)=>(await pool.query(`SELECT state,configuration_revision AS revision
  FROM installation_services JOIN installations ON id=installation_id WHERE id=$1 AND service='remote_access'`,[id])).rows[0];
 const initial=await view();
 const healthy:ProbeServiceResult={status:'healthy',checkedAt:new Date().toISOString(),elapsedMs:1,
  certificate:{notBefore:'2026-01-01T00:00:00.000Z',notAfter:'2027-01-01T00:00:00.000Z',fingerprint256:'fixture'}};
 const check=(probe:Parameters<typeof checkGuestReadiness>[3])=>
  checkGuestReadiness(pool,{venueId:f.venueId,cellId},new AbortController().signal,probe);
 await check(async target=>{
  assert.equal(target.publicHostname,placement.publicHostname);
  return healthy;
 });
 assert.deepEqual(await view(),{state:'ready',revision:initial.revision});
 assert.equal((await view(other.installationId)).state,'provisioning');

 await check(async()=>null);
 assert.equal((await view()).state,'ready');
 await check(async()=>({status:'failed',failure:'http',checkedAt:healthy.checkedAt,elapsedMs:1}));
 assert.equal((await view()).state,'provisioning');
 await check(async()=>{
  await pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[f.installationId]);
  return healthy;
 });
 assert.deepEqual(await view(),{state:'provisioning',revision:initial.revision+1});

 await check(async()=>{
  await transaction(pool,client=>setGuestMenuBlocked(client,f.venueId,true));
  await transaction(pool,client=>setGuestMenuBlocked(client,f.venueId,false));
  return healthy;
 });
 assert.equal((await view()).state,'provisioning');
 await check(async()=>healthy);
 await transaction(pool,client=>setGuestMenuBlocked(client,f.venueId,true));
 await check(async()=>assert.fail('blocked menus do not contact the gateway'));
 assert.equal((await view()).state,'provisioning');

 await transaction(pool,client=>setGuestMenuBlocked(client,f.venueId,false));
 const custom='guest.custom.example.test';
 const dns=await remote.hostnameInstructions(f.installationId,'public',custom);
 const resolve=async (name:string)=>[dns.find(record=>record.name===name)!.value];
 const moveName=()=>pool.query("UPDATE remote_hostnames SET record_moved_at=now() WHERE venue_id=$1 AND kind='public'",[f.venueId]);
 await remote.setHostname(f.installationId,'public',custom,(await view()).revision,resolve);
 await check(async target=>{
  assert.equal(target.publicHostname,custom);
  await moveName();
  return healthy;
 });
 assert.equal((await view()).state,'provisioning');

 await remote.recheckHostname(f.installationId,'public',resolve);
 await check(async()=>healthy);
 assert.equal((await view()).state,'ready');
 await moveName();
 await check(async()=>assert.fail('moved names do not contact the gateway'));
 assert.equal((await view()).state,'provisioning');
});
