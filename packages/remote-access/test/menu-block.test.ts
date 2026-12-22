import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {transaction} from '@waitron-cloud/registration';
import {guestMenuFixture,registerGuestMenuInstallation,startGuestMenuTrial} from './fixtures/guest-menu.ts';
import {waitLock} from '../../registration/test/fixtures/relay-stop-barrier.ts';
import {guestMenuStatus,setGuestMenuBlocked,startGuestMenuAuthority} from '../src/guest-menu.ts';
import {checkGuestReadiness} from '../src/guest-readiness.ts';
import {blockMenu,currentMenuBlock,liftMenuBlock,listMenuBlocks,parseMenuBlock} from '../src/menu-block.ts';
import {RemoteAccessStore} from '../src/placement.ts';
import type {ProbeServiceResult} from '../src/probe.ts';

const reasons={ground:'law',rule:'Synthetic law, article 1',facts:'A synthetic dish photo shows a synthetic offence.',
 explanation:'Synthetic article 1 forbids synthetic offences.',reportLed:true,
 authority:null,orderReference:null,orderDate:null,scope:null,challenge:null} as const;
const order={ground:'order',rule:null,facts:null,authority:'Synthetic authority',orderReference:'1/2026',orderDate:'2026-12-21',scope:'European Union',challenge:'Appeal to the synthetic court.'} as const;
const key=()=>randomBytes(32).toString('base64');
let f:Awaited<ReturnType<typeof guestMenuFixture>>,db:typeof f.db;
before(async()=>{f=await guestMenuFixture();db=f.db;});
after(async()=>db?.close());

const block=(venueId:string,patch={})=>transaction(db.pool,c=>blockMenu(c,{venueId,...reasons,...patch}));
const lift=(venueId:string)=>transaction(db.pool,c=>liftMenuBlock(c,venueId));
const status=(venueId:string)=>transaction(db.pool,c=>guestMenuStatus(c,venueId));

test('a venue has one current block and keeps its past blocks',async()=>{
 const {venueId}=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const other=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 assert.equal(await currentMenuBlock(db.pool,venueId),undefined);
 await assert.rejects(lift(venueId),/menu_not_blocked/);
 await assert.rejects(block(randomUUID()),/venue_not_found/);
 const first=await block(venueId);
 assert.deepEqual({...first,id:'',createdAt:''},{id:'',venueId,...reasons,createdAt:'',liftedAt:null});
 await assert.rejects(block(venueId,{ground:'terms'}),/menu_already_blocked/);
 assert.deepEqual(await currentMenuBlock(db.pool,venueId),first);
 assert.equal(await currentMenuBlock(db.pool,other.venueId),undefined);
 const lifted=await lift(venueId);
 assert.equal(lifted.id,first.id);assert.ok(lifted.liftedAt&&lifted.liftedAt>=first.createdAt);
 assert.equal(await currentMenuBlock(db.pool,venueId),undefined);
 const second=await block(venueId,{...order,reportLed:false});
 const elsewhere=await block(other.venueId);
 assert.deepEqual(await listMenuBlocks(db.pool,venueId),[second,lifted]);
 assert.deepEqual((await listMenuBlocks(db.pool)).map(row=>row.id),[elsewhere.id,second.id,lifted.id]);
});

test('two blocks sent together leave one, and a block waits for the venue lock',async()=>{
 const {venueId}=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const sent=await transaction(db.pool,async client=>{
  await client.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venueId]);
  const blocker=Number((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  // The barrier must see a waiter that this transaction blocks, so the second joins the queue after the first.
  const first=Promise.allSettled([block(venueId)]);
  await waitLock(db.secondPool,db.schema,'SELECT id FROM venues',blocker);
  return {both:Promise.all([first,Promise.allSettled([block(venueId)])]).then(results=>results.flat())};
 });
 const results=await sent.both;
 assert.deepEqual(results.map(result=>result.status).sort(),['fulfilled','rejected']);
 assert.match(String((results.find(result=>result.status==='rejected') as PromiseRejectedResult).reason),/menu_already_blocked/);
});

test('the database refuses empty, overlong or unknown reasons and a second current block',async()=>{
 const {venueId}=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 for(const patch of [{ground:'other'},{rule:' \n'},{facts:''},{explanation:' '},{rule:'x'.repeat(1001)},{facts:'x'.repeat(4001)},{explanation:'x'.repeat(4001)},
  {scope:'Spain'},{challenge:'Appeal.'},{authority:'An authority'},{orderReference:'1'},{orderDate:'2026-12-21'},{rule:null},{facts:null},
  {...order,rule:'x'},{...order,facts:'x'},{...order,authority:null},{...order,orderReference:' '},{...order,orderDate:null},{...order,authority:'x'.repeat(501)},{...order,orderReference:'x'.repeat(201)},{...order,challenge:null},{...order,scope:'\t'},{...order,challenge:''},
  {...order,scope:'x'.repeat(501)},{...order,challenge:'x'.repeat(1001)},{...order,ground:'terms'}])
  await assert.rejects(block(venueId,patch),{code:'23514'},JSON.stringify(patch).slice(0,40));
 await block(venueId,{ground:'law',rule:'x'.repeat(1000),facts:'x'.repeat(4000)});await lift(venueId);
 await block(venueId,{...order,authority:'x'.repeat(500),orderReference:'x'.repeat(200),explanation:'x'.repeat(4000),scope:'x'.repeat(500),challenge:'x'.repeat(1000)});
 await lift(venueId);assert.equal((await block(venueId,{...order,scope:null})).scope,null);
 await assert.rejects(db.pool.query(`INSERT INTO menu_blocks(id,venue_id,ground,rule,facts,explanation,report_led)
  VALUES($1,$2,'law','r','f','e',false)`,[randomUUID(),venueId]),{code:'23505'});
});

test('the operator input needs every reason its ground calls for and nothing else',()=>{
 const given=(value:object)=>Object.fromEntries(Object.entries(value).filter(([,entry])=>entry!==null));
 const venueId=randomUUID(),law=given({venueId,...reasons}),ordered=given({venueId,...reasons,...order});
 assert.deepEqual(parseMenuBlock({...law,rule:' Synthetic law, article 1\n'}),{venueId,...reasons});
 assert.deepEqual(parseMenuBlock({...law,ground:'terms'}),{venueId,...reasons,ground:'terms'});
 assert.deepEqual(parseMenuBlock(ordered),{venueId,...reasons,...order});
 const without=(input:object,name:string)=>Object.fromEntries(Object.entries(input).filter(([key])=>key!==name));
 assert.deepEqual(parseMenuBlock(without(ordered,'scope')),{venueId,...reasons,...order,scope:null});
 for(const name of Object.keys(ordered).filter(name=>name!=='scope'))assert.throws(()=>parseMenuBlock(without(ordered,name)),/invalid_menu_block/,name);
 for(const wrong of [null,[],'text',{...law,extra:1},{...law,venueId:'v'},{...law,ground:'other'},{...law,rule:' '},{...law,facts:7},{...law,reportLed:'yes'},
  {...law,rule:'x'.repeat(1001)},{...law,facts:'x'.repeat(4001)},{...law,explanation:'x'.repeat(4001)},
  {...law,scope:'Spain'},{...law,challenge:'Appeal.'},{...ordered,ground:'terms'},{...ordered,facts:'Our own facts.'},{...ordered,facts:null},{...ordered,rule:'A law.'},{...ordered,authority:' '},{...ordered,authority:'x'.repeat(501)},{...ordered,orderReference:'x'.repeat(201)},
  {...ordered,orderDate:'2026-02-30'},{...ordered,orderDate:'21 Dec 2026'},{...ordered,orderDate:20261221},{...ordered,scope:null},{...ordered,scope:' '},{...ordered,challenge:' '},
  {...ordered,scope:'x'.repeat(501)},{...ordered,challenge:'x'.repeat(1001)}])
  assert.throws(()=>parseMenuBlock(wrong),/invalid_menu_block/);
});

test('the owner view carries the current block, and the owner cannot lift it',async()=>{
 const {venueId}=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const placed=await block(venueId,order),waitronBlock={...reasons,...order,since:placed.createdAt,ownerBlocked:false};
 assert.deepEqual(await status(venueId),{version:1,revision:0,state:'blocked',waitronBlock});
 assert.deepEqual(await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,false)),{version:1,revision:0,state:'blocked',waitronBlock});
 await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,true));
 assert.deepEqual(await status(venueId),{version:1,revision:1,state:'blocked',waitronBlock:{...waitronBlock,ownerBlocked:true}});
 assert.deepEqual(await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,false)),{version:1,revision:2,state:'blocked',waitronBlock});
 await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,true));
 await lift(venueId);
 assert.deepEqual(await status(venueId),{version:1,revision:3,state:'blocked'},"lifting leaves the owner's own block");
});

test('the gateway refuses a blocked production venue and a blocked demo until the block is lifted',async t=>{
 const real=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const demo=await registerGuestMenuInstallation(db.pool,f.owner,'test');
 const open=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 await db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[demo.venueId,f.owner.accountId]);
 const remote=new RemoteAccessStore(db.pool);
 const cells={production:randomUUID(),preparation:randomUUID()};
 for(const [id,environment,suffix,subnet] of [[cells.production,'production','blocked-real.example.test',61],[cells.preparation,'test','blocked-demo.example.test',62]] as const)
  await remote.createCell({id,country:'ES',provider:'aws',environment,suffix,subnet,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const place=async(venue:typeof real,cell:string)=>
  `${venue.venueId}/${venue.installationId}/${cell}/`+(await transaction(db.pool,c=>remote.provisionInTransaction(c,venue.installationId,cell,key(),443,'restore-any','production'))).publicHostname;
 const routes={real:await place(real,cells.production),demo:await place(demo,cells.preparation),open:await place(open,cells.production)};
 const authority=await startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,cells);
 t.after(()=>authority.close());
 const served=async()=>Object.fromEntries(await Promise.all(Object.entries(routes).map(async([name,route])=>
  [name,(await fetch(`http://127.0.0.1:${authority.port}/guest-menu/${route}`)).status])));
 assert.deepEqual(await served(),{real:204,demo:204,open:204});
 await block(real.venueId);
 assert.deepEqual(await served(),{real:404,demo:204,open:204});
 await block(demo.venueId);
 assert.deepEqual(await served(),{real:404,demo:404,open:204});
 for(const {venueId} of [real,demo])await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,false));
 assert.deepEqual(await served(),{real:404,demo:404,open:204});
 await lift(real.venueId);await lift(demo.venueId);
 assert.deepEqual(await served(),{real:204,demo:204,open:204});
});

test('the test menu read refuses a blocked venue until the block is lifted',async t=>{
 const {venueId}=await registerGuestMenuInstallation(db.pool,f.owner,'test');
 await startGuestMenuTrial(db.pool,{...f.owner,venueId});
 const authority=await startGuestMenuAuthority(db.pool.options,'127.0.0.1',0);
 t.after(()=>authority.close());
 const check=async()=>(await fetch(`http://127.0.0.1:${authority.port}/guest-menu/${venueId}`)).status;
 assert.equal(await check(),204);
 await block(venueId);
 assert.equal(await check(),404);
 await lift(venueId);
 assert.equal(await check(),204);
});

test('readiness skips a blocked menu and discards a probe that a block or lift overtook',async()=>{
 const {venueId,installationId}=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const cellId=randomUUID(),remote=new RemoteAccessStore(db.pool);
 await remote.createCell({id:cellId,country:'ES',provider:'aws',environment:'production',suffix:'blocked-ready.example.test',subnet:63,publicKey:key(),endpoint:'gateway.example.test:51820'});
 await remote.provision(installationId,cellId,key());
 const healthy:ProbeServiceResult={status:'healthy',checkedAt:new Date().toISOString(),elapsedMs:1,
  certificate:{notBefore:'2026-01-01T00:00:00.000Z',notAfter:'2027-01-01T00:00:00.000Z',fingerprint256:'fixture'}};
 const failed:ProbeServiceResult={status:'failed',failure:'http',checkedAt:healthy.checkedAt,elapsedMs:1};
 const check=async(probe:Parameters<typeof checkGuestReadiness>[3])=>{
  await checkGuestReadiness(db.pool,{venueId,cellId},new AbortController().signal,probe);
  return (await db.pool.query("SELECT state FROM installation_services WHERE installation_id=$1 AND service='remote_access'",[installationId])).rows[0].state;
 };
 assert.equal(await check(async()=>{await block(venueId);await lift(venueId);return healthy;}),'provisioning');
 assert.equal(await check(async()=>healthy),'ready');
 assert.equal(await check(async()=>{await block(venueId);return failed;}),'ready');
 assert.equal(await check(async()=>assert.fail('blocked menus do not contact the gateway')),'provisioning');
 await lift(venueId);
 assert.equal(await check(async()=>healthy),'ready');
});
