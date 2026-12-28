import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test,type TestContext} from 'node:test';
import {transaction} from '@waitron-cloud/registration';
import {guestMenuFixture,registerGuestMenuInstallation} from './fixtures/guest-menu.ts';
import {setGuestMenuBlocked} from '../src/guest-menu.ts';
import {blockMenu,liftMenuBlock} from '../src/menu-block.ts';
import {RemoteAccessStore} from '../src/placement.ts';
import {checkGuestReadiness} from '../src/guest-readiness.ts';
import {guestProbeScopes} from '../src/probe-targets.ts';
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
 await pool.query("UPDATE remote_cells SET environment='test' WHERE id=$1",[cellId]);
 await check(async()=>healthy);
 assert.deepEqual(await view(),initial);
 await pool.query("UPDATE remote_cells SET environment='production' WHERE id=$1",[cellId]);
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
  if(target.publicHostname===placement.publicHostname)return healthy;
  assert.equal(target.publicHostname,custom);
  await moveName();
  return healthy;
 });
 assert.equal((await view()).state,'provisioning');

 await remote.recheckHostname(f.installationId,'public',resolve);
 await check(async()=>healthy);
 assert.equal((await view()).state,'ready');
 await moveName();
 const probed:string[]=[];
 await check(async target=>{probed.push(target.publicHostname);return healthy;});
 assert.deepEqual(probed,[placement.publicHostname]);
 assert.equal((await view()).state,'provisioning');
});

async function preparationMenu(t:TestContext){
 const f=await guestMenuFixture(),pool=f.db.pool;
 t.after(()=>f.db.close());
 await pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.venueId]);
 const remote=new RemoteAccessStore(pool),key=()=>randomBytes(32).toString('base64');
 const cell=async (environment:'test'|'production',subnet:number)=>{
  const id=randomUUID();
  await remote.createCell({id,country:'ES',provider:'aws',environment,suffix:`ready-${environment}.example.test`,
   subnet,publicKey:key(),endpoint:'gateway.example.test:51820'});
  return id;
 };
 const preparation=await cell('test',47),production=await cell('production',48);
 await remote.provision(f.installationId,preparation,key());
 const healthy:ProbeServiceResult={status:'healthy',checkedAt:new Date().toISOString(),elapsedMs:1,
  certificate:{notBefore:'2026-01-01T00:00:00.000Z',notAfter:'2027-01-01T00:00:00.000Z',fingerprint256:'fixture'}};
 return {...f,pool,preparation,production,
  provision:(installationId:string,cellId:string)=>remote.provision(installationId,cellId,key()),
  async check(scope:{cellId:string;environment?:'test'|'production'}){
   let probes=0;
   await checkGuestReadiness(pool,{venueId:f.venueId,...scope},new AbortController().signal,async()=>{probes++;return healthy;});
   return probes;
  },
  async state(){return (await pool.query("SELECT state FROM installation_services WHERE installation_id=$1 AND service='remote_access'",
   [f.installationId])).rows[0].state;}};
}

test('guest readiness marks a preparation venue ready',async t=>{
 const f=await preparationMenu(t);
 assert.equal(await f.check({cellId:f.preparation}),0);
 assert.equal(await f.check({cellId:f.production,environment:'test'}),0);
 assert.equal(await f.state(),'provisioning');
 assert.equal(await f.check({cellId:f.preparation,environment:'test'}),1);
 assert.equal(await f.state(),'ready');
});

test("a preparation venue that Waitron blocked stays listed, is not probed and is not ready",async t=>{
 const f=await preparationMenu(t),scope={cellId:f.preparation,environment:'test'} as const;
 assert.equal(await f.check(scope),1);assert.equal(await f.state(),'ready');
 await transaction(f.pool,client=>blockMenu(client,{venueId:f.venueId,ground:'law',rule:'Synthetic law, article 1',facts:'A synthetic fact.',explanation:'Article 1 forbids it.',
  reportLed:false,authority:null,orderReference:null,orderDate:null,scope:null,challenge:null}));
 assert.deepEqual(await guestProbeScopes(f.pool,{cellId:f.preparation}),[{venueId:f.venueId,...scope}]);
 assert.equal(await f.check(scope),0);assert.equal(await f.state(),'provisioning');
 await transaction(f.pool,client=>liftMenuBlock(client,f.venueId));
 assert.equal(await f.check(scope),1);assert.equal(await f.state(),'ready');
});

test('guest readiness refuses a venue outside its configured gateway and an expired demo',async t=>{
 const f=await preparationMenu(t),{pool,venueId}=f;
 const cells={cellId:f.preparation};
 const refused=async(scope:{cellId:string;environment:'test'|'production'})=>{
  assert.deepEqual(await guestProbeScopes(pool,cells),[]);
  assert.equal(await f.check(scope),0);
  assert.equal(await f.state(),'provisioning');
 };
 const listed=[{venueId,cellId:f.preparation,environment:'test'}];

 await pool.query('UPDATE remote_placements SET cell_id=$2 WHERE venue_id=$1',[venueId,f.production]);
 await refused({cellId:f.preparation,environment:'test'});
 await refused({cellId:f.production,environment:'production'});
 await pool.query('UPDATE remote_placements SET cell_id=$2 WHERE venue_id=$1',[venueId,f.preparation]);
 assert.deepEqual(await guestProbeScopes(pool,cells),listed);

 const demo=(expires:string)=>pool.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,
  demo_expires_at=statement_timestamp()+$3::interval WHERE id=$1`,[venueId,f.owner.accountId,expires]);
 await demo('-1 second');
 await refused({cellId:f.preparation,environment:'test'});
 await demo('1 day');
 assert.deepEqual(await guestProbeScopes(pool,cells),listed);
 assert.equal(await f.check({cellId:f.preparation,environment:'test'}),1);
 assert.equal(await f.state(),'ready');

 const other=await registerGuestMenuInstallation(pool,f.owner,'production');
 await f.provision(other.installationId,f.production);
 assert.deepEqual(await guestProbeScopes(pool,cells),listed);
 assert.deepEqual(await guestProbeScopes(pool,{cellId:f.production}),
  [{venueId:other.venueId,cellId:f.production,environment:'production'}]);
 assert.deepEqual(await guestProbeScopes(pool,{cellId:randomUUID()}),[]);
});

test('new links use the chosen name only after its own menu opens and keep it through an outage',async t=>{
 const f=await preparationMenu(t),{pool,venueId,installationId}=f;
 const read=async()=> (await pool.query(`SELECT state,configuration->>'publicHostname' AS name,configuration_revision AS revision
  FROM installation_services JOIN installations ON id=installation_id WHERE id=$1 AND service='remote_access'`,[installationId])).rows[0];
 const initial=await read(),chosen='north'+initial.name.slice(initial.name.indexOf('.'));
 await pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)',[venueId,chosen]);
 const check=async (opens:string)=>{
  const seen:string[]=[];
  await checkGuestReadiness(pool,{venueId,cellId:f.preparation,environment:'test'},new AbortController().signal,async target=>{
   seen.push(target.publicHostname);
   const checkedAt=new Date().toISOString();
   return target.publicHostname===opens?{status:'healthy',checkedAt,elapsedMs:1,
    certificate:{notBefore:checkedAt,notAfter:checkedAt,fingerprint256:'fixture'}}:{status:'failed',failure:'http',checkedAt,elapsedMs:1};
  });
  assert.deepEqual(seen.sort(),[chosen,initial.name].sort());
 };
 await check(initial.name);
 assert.deepEqual(await read(),{...initial,state:'ready'});
 await check(chosen);
 assert.deepEqual(await read(),{...initial,state:'ready',name:chosen});
 await check('');
 assert.deepEqual(await read(),{...initial,state:'provisioning',name:chosen});
});
