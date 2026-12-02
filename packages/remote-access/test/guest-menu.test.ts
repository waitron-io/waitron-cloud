import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {connect,createServer} from 'node:net';
import {after,before,test} from 'node:test';
import {transaction} from '@waitron-cloud/registration';
import {waitLock} from '../../registration/test/fixtures/relay-stop-barrier.ts';
import * as guest from '../src/guest-menu.ts';
import {guestMenuFixture,startGuestMenuTrial} from './fixtures/guest-menu.ts';
import {guestMenuStatus,setGuestMenuBlocked} from '../src/guest-menu.ts';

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
