import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {connect,createServer} from 'node:net';
import {after,before,test} from 'node:test';
import {transaction} from '@waitron-cloud/registration';
import {waitLock} from '../../registration/test/fixtures/relay-stop-barrier.ts';
import * as guest from '../src/guest-menu.ts';
import {guestMenuFixture,registerGuestMenuInstallation,startGuestMenuTrial} from './fixtures/guest-menu.ts';
import {guestMenuStatus,setGuestMenuBlocked} from '../src/guest-menu.ts';
import {RemoteAccessStore} from '../src/placement.ts';

let db:Awaited<ReturnType<typeof guestMenuFixture>>['db'],venueId:string;
before(async()=>{
 ({db,venueId}=await guestMenuFixture());
});
after(async()=>db?.close());

test('block and enable are idempotent for a venue',async()=>{
 const status=()=>transaction(db.pool,c=>guestMenuStatus(c,venueId));
 assert.deepEqual(await status(),{version:1,revision:0,state:'off'});
 const blocked=await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,true));
 assert.equal(blocked.state,'blocked');assert.equal(blocked.revision,1);
 assert.deepEqual(await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,true)),blocked);
 const enabled=await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,false));
 assert.equal(enabled.state,'off');assert.equal(enabled.revision,2);
 assert.deepEqual(await transaction(db.pool,c=>setGuestMenuBlocked(c,venueId,false)),enabled);
});

test('the private menu read admits a connected trial without a sharing state row until blocked',async()=>{
 const f=await guestMenuFixture();
 try{
  assert.equal(typeof guest.startGuestMenuAuthority,'function','private menu listener is missing');
  const authority=await guest.startGuestMenuAuthority(f.db.pool.options,'127.0.0.1',0);
  try{
   const check=(id:string)=>fetch('http://127.0.0.1:'+authority.port+'/guest-menu/'+id);
   assert.equal((await check(randomUUID())).status,404);
   assert.equal((await check(f.venueId)).status,404);
   await startGuestMenuTrial(f.db.pool,{...f.owner,venueId:f.venueId});
   let phones:Promise<Response>[]=[];
   await transaction(f.db.pool,async client=>{
    await client.query('LOCK TABLE guest_menus IN ACCESS EXCLUSIVE MODE');
    const blocker=Number((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
    phones=Array.from({length:24},()=>check(f.venueId));
    await waitLock(f.db.secondPool,f.db.schema,'SELECT m.revision,m.state,v.environment',blocker);
   });
   assert.deepEqual((await Promise.all(phones)).map(response=>response.status),Array(24).fill(204));
   await transaction(f.db.pool,c=>setGuestMenuBlocked(c,f.venueId,true));
   assert.equal((await check(f.venueId)).status,404);
   await transaction(f.db.pool,c=>setGuestMenuBlocked(c,f.venueId,false));
   assert.equal((await check(f.venueId)).status,204);
  }finally{await authority.close();}
 }finally{await f.db.close();}
});

test('the private menu read returns unavailable while a database lock stalls eligibility',async()=>{
 const f=await guestMenuFixture();
 const authority=await guest.startGuestMenuAuthority(f.db.pool.options,'127.0.0.1',0);
 try{
  await transaction(f.db.pool,async client=>{
   await client.query('LOCK TABLE guest_menus IN ACCESS EXCLUSIVE MODE');
   const response=await fetch('http://127.0.0.1:'+authority.port+'/guest-menu/'+f.venueId,{signal:AbortSignal.timeout(1100)});
   assert.equal(response.status,503);
  });
 }finally{await authority.close();await f.db.close();}
});

test('production reader admits only the current unblocked pilot installation',async t=>{
 const f=await guestMenuFixture(db,'production');
 const other=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const unplacedOther=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const testVenue=await registerGuestMenuInstallation(db.pool,f.owner,'test');
 const remote=new RemoteAccessStore(db.pool);
 const key=()=>randomBytes(32).toString('base64');
 const cell={id:randomUUID(),country:'ES',provider:'aws',environment:'production',suffix:'pilot.example.test',subnet:20,publicKey:key(),endpoint:'gateway.example.test:51820'} as const;
 const testCell={...cell,id:randomUUID(),environment:'test',suffix:'test-pilot.example.test',subnet:21,publicKey:key()} as const;
 await remote.createCell(cell);
 await remote.createCell(testCell);
 await remote.provision(other.installationId,cell.id,key());
 await remote.provision(testVenue.installationId,testCell.id,key());
 const authority=await guest.startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,f.venueId);
 t.after(()=>authority.close());
 const testPilot=await guest.startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,testVenue.venueId);
 t.after(()=>testPilot.close());
 const check=async(id=f.venueId,installation=f.installationId,port=authority.port)=>
  (await fetch(`http://127.0.0.1:${port}/guest-menu/${id}/${installation}`)).status;
 assert.equal(await check(),404,'a venue without a placement is refused');
 await remote.provision(f.installationId,cell.id,key());
 assert.equal(await check(),204);
 assert.equal((await fetch(`http://127.0.0.1:${authority.port}/guest-menu/${f.venueId}`)).status,404);
 assert.equal(await check(other.venueId,other.installationId),404);
 assert.equal(await check(f.venueId,other.installationId),404);
 assert.equal(await check(testVenue.venueId,testVenue.installationId,testPilot.port),404,'the production reader refuses a test venue in its own test cell');
 await db.pool.query('UPDATE remote_placements SET cell_id=$1 WHERE venue_id=$2',[cell.id,testVenue.venueId]);
 assert.equal(await check(testVenue.venueId,testVenue.installationId,testPilot.port),404,'a production cell cannot admit a test venue');
 await db.pool.query('UPDATE remote_placements SET installation_id=$1 WHERE venue_id=$2',[unplacedOther.installationId,f.venueId]);
 assert.equal(await check(f.venueId,unplacedOther.installationId),404,'a misplaced installation still belongs to another venue');
 await db.pool.query('UPDATE remote_placements SET installation_id=$1 WHERE venue_id=$2',[f.installationId,f.venueId]);
 await db.pool.query('UPDATE remote_placements SET cell_id=$1 WHERE venue_id=$2',[testCell.id,f.venueId]);
 assert.equal(await check(),404,'the production venue cannot borrow a test cell');
 await db.pool.query('UPDATE remote_placements SET cell_id=$1 WHERE venue_id=$2',[cell.id,f.venueId]);
 await transaction(db.pool,c=>setGuestMenuBlocked(c,f.venueId,true));
 assert.equal(await check(),404);
 await transaction(db.pool,c=>setGuestMenuBlocked(c,f.venueId,false));
 assert.equal(await check(),204);
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.installationId]);
 assert.equal(await check(),404);
 const replacement=await registerGuestMenuInstallation(db.pool,f.owner,'production',f.venueId);
 assert.equal(await check(f.venueId,replacement.installationId),404,'an unplaced replacement is refused');
 await db.pool.query('UPDATE remote_placements SET installation_id=$1 WHERE venue_id=$2',[replacement.installationId,f.venueId]);
 assert.equal(await check(),404,'the old signed route stays refused after replacement');
 assert.equal(await check(f.venueId,replacement.installationId),204);
});

test('named test box reader requires the exact current placement',async t=>{
 const f=await guestMenuFixture(db);
 const remote=new RemoteAccessStore(db.pool);
 const key=()=>randomBytes(32).toString('base64');
 const cell={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'named-box.example.test',subnet:22,publicKey:key(),endpoint:'gateway.example.test:51820'} as const;
 const otherCell={...cell,id:randomUUID(),suffix:'other-box.example.test',subnet:23,publicKey:key()};
 await remote.createCell(cell);
 await remote.createCell(otherCell);
 const authority=await guest.startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,f.venueId,
  {installationId:f.installationId,cellId:cell.id});
 t.after(()=>authority.close());
 const unpinned=await guest.startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,f.venueId);
 t.after(()=>unpinned.close());
 const check=async(venue=f.venueId,installation=f.installationId,port=authority.port)=>
  (await fetch(`http://127.0.0.1:${port}/guest-menu/${venue}/${installation}`)).status;

 assert.equal(await check(),404,'a signed route alone does not grant access');
 await remote.provision(f.installationId,cell.id,key());
 assert.equal(await check(),204,'the named test box can serve its menu');
 assert.equal(await check(f.venueId,f.installationId,unpinned.port),404,'the test box needs an explicit pin');
 assert.equal(await check(randomUUID()),404,'another venue ID is refused');
 assert.equal(await check(f.venueId,randomUUID()),404,'another installation ID is refused');
 await db.pool.query('UPDATE remote_placements SET cell_id=$1 WHERE venue_id=$2',[otherCell.id,f.venueId]);
 assert.equal(await check(),404,'another Spanish test cell is refused');
 await db.pool.query('UPDATE remote_placements SET cell_id=$1 WHERE venue_id=$2',[cell.id,f.venueId]);
 await transaction(db.pool,c=>setGuestMenuBlocked(c,f.venueId,true));
 assert.equal(await check(),404,'a venue block also applies to the named box');
 await transaction(db.pool,c=>setGuestMenuBlocked(c,f.venueId,false));
 assert.equal(await check(),204);
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.installationId]);
 assert.equal(await check(),404,'revocation withdraws access');
 const replacement=await registerGuestMenuInstallation(db.pool,f.owner,'test',f.venueId);
 await db.pool.query('UPDATE remote_placements SET installation_id=$1 WHERE venue_id=$2',[replacement.installationId,f.venueId]);
 assert.equal(await check(),404,'the old route stays refused after replacement');
 assert.equal(await check(f.venueId,replacement.installationId),404,'the allowance does not follow a replacement');
});

test('ordinary Cloud serves the saved menu only for its current customer box and cell',async t=>{
 const f=await guestMenuFixture(),{db}=f;
 t.after(()=>db.close());
 const demo=await registerGuestMenuInstallation(db.pool,f.owner,'test');
 const real=await registerGuestMenuInstallation(db.pool,f.owner,'production');
 const engineer=await registerGuestMenuInstallation(db.pool,f.owner,'test');
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.venueId]);
 await db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[demo.venueId,f.owner.accountId]);
 const remote=new RemoteAccessStore(db.pool);
 const key=()=>randomBytes(32).toString('base64');
 const common={country:'ES',provider:'aws',endpoint:'gateway.example.test:51820'};
 const production={...common,id:randomUUID(),environment:'production',suffix:'lasting-menu.example.test',subnet:24,publicKey:key()};
 const preparation={...common,id:randomUUID(),environment:'test',suffix:'preparation-menu.example.test',subnet:25,publicKey:key()};
 await remote.createCell(production);
 await remote.createCell(preparation);
 const authority=await guest.startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,
  {production:production.id,preparation:preparation.id});
 t.after(()=>authority.close());
 const check=async(venue:string,installation:string,cell:string,hostname:string)=>
  (await fetch(`http://127.0.0.1:${authority.port}/guest-menu/${venue}/${installation}/${cell}/${hostname}`)).status;
 for(const [venue,cell,expected] of [[f,preparation,204],[demo,preparation,204],[real,production,204],[engineer,preparation,404]] as const){
  const placement=await transaction(db.pool,c=>remote.provisionInTransaction(c,venue.installationId,cell.id,key(),443,'restore-any','production'));
  assert.equal(await check(venue.venueId,venue.installationId,cell.id,placement.publicHostname),expected);
 }
 await db.pool.query("UPDATE remote_hostnames SET hostname='custom.example.test' WHERE venue_id=$1 AND kind='public'",[f.venueId]);
 assert.equal(await check(f.venueId,f.installationId,preparation.id,'custom.example.test'),204);
 const chosen='sol.lasting-menu.example.test';
 await db.pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)',[f.venueId,chosen]);
 assert.equal(await check(f.venueId,f.installationId,preparation.id,chosen),204);
 assert.equal(await check(demo.venueId,demo.installationId,preparation.id,chosen),404);
 await db.pool.query("UPDATE venue_names SET disabled_at=now(),reason='Dispute' WHERE venue_id=$1",[f.venueId]);
 assert.equal(await check(f.venueId,f.installationId,preparation.id,chosen),404);
 assert.equal(await check(f.venueId,f.installationId,preparation.id,'custom.example.test'),204);
 const menuName=`v-${f.venueId}.lasting-menu.example.test`;
 assert.equal(await check(f.venueId,f.installationId,production.id,menuName),404);
 assert.equal(await check(f.venueId,demo.installationId,preparation.id,menuName),404);
 assert.equal(await check(f.venueId,f.installationId,preparation.id,`staff-${menuName}`),404);
 await db.pool.query('UPDATE installations SET revoked_at=now() WHERE id=$1',[f.installationId]);
 assert.equal(await check(f.venueId,f.installationId,preparation.id,menuName),404);
 const replacement=await registerGuestMenuInstallation(db.pool,f.owner,'test',f.venueId);
 await db.pool.query('UPDATE remote_placements SET installation_id=$1 WHERE venue_id=$2',[replacement.installationId,f.venueId]);
 assert.equal(await check(f.venueId,f.installationId,preparation.id,menuName),404);
 assert.equal(await check(f.venueId,replacement.installationId,preparation.id,menuName),204);
 await db.pool.query("UPDATE venues SET demo_expires_at=now()-interval '1 second' WHERE id=$1",[demo.venueId]);
 assert.equal(await check(demo.venueId,demo.installationId,preparation.id,`v-${demo.venueId}.lasting-menu.example.test`),404);
});

test('a cold database connection can finish before the guest permission read expires',async t=>{
 const f=await guestMenuFixture();
 t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,{...f.owner,venueId:f.venueId});

 const database=new URL(f.db.pool.options.connectionString!);
 const relay=createServer({pauseOnConnect:true},client=>{
  const timer=setTimeout(()=>{
   const upstream=connect({host:database.hostname,port:Number(database.port||5432)});
   upstream.on('error',()=>client.destroy());
   client.once('close',()=>upstream.destroy());
   client.pipe(upstream).pipe(client);
   client.resume();
  },750);
  client.on('error',()=>client.destroy());
  client.once('close',()=>clearTimeout(timer));
 });
 relay.listen(0,'127.0.0.1');
 await once(relay,'listening');
 const address=relay.address();assert.ok(address&&typeof address!=='string');
 const delayed=new URL(database);delayed.hostname='127.0.0.1';delayed.port=String(address.port);
 try{
  const authority=await guest.startGuestMenuAuthority({...f.db.pool.options,connectionString:delayed.href},'127.0.0.1',0);
  try{
   const response=await fetch(`http://127.0.0.1:${authority.port}/guest-menu/${f.venueId}`,{signal:AbortSignal.timeout(2000)});
   assert.equal(response.status,204);
  }finally{await authority.close();}
 }finally{await new Promise<void>((resolve,reject)=>relay.close(error=>error?reject(error):resolve()));}
});
