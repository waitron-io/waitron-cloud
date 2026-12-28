import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {transaction} from '@waitron-cloud/registration';
import {publicMenuUrl,setGuestMenuBlocked} from '../src/guest-menu.ts';
import {blockMenu,liftMenuBlock} from '../src/menu-block.ts';
import {guestMenuFixture,publicMenuHost} from './fixtures/guest-menu.ts';

const host='sol.menu.example.test';
let f:Awaited<ReturnType<typeof guestMenuFixture>>;
before(async()=>{f=await guestMenuFixture();await publicMenuHost(f.db.pool,f,host);});
test('a printed menu link still resolves to its own address',async()=>{
 const printed='printed.example.test';
 await f.db.pool.query("UPDATE remote_hostnames SET assigned_hostname=$1 WHERE venue_id=$2 AND kind='public'",[printed,f.venueId]);
 assert.equal(await publicMenuUrl(f.db.pool,'https://'+printed+'/bar'),'https://printed.example.test/bar');
});
after(async()=>f?.db.close());

test('a typed address gives the menu it shows, built from the host in our records',async()=>{
 for(const [address,menu] of [
  [`https://${host}/`,'/'],[`https://${host}`,'/'],[`https://${host}/bar/lunch`,'/bar/lunch'],
  [`https://${host}/bar/lunch/more`,'/bar/lunch/more'],
  [`https://${host}/en/menu/comida/dish/${randomUUID()}`,'/en/menu/comida'],
  [`https://${host}/bar/lunch/dish/${randomUUID()}`,'/bar/lunch'],[`https://x:y@${host.toUpperCase()}/bar?typed=1#typed`,'/bar'],
 ] as const)assert.equal(await publicMenuUrl(f.db.pool,address),`https://${host}${menu}`,address);
});

test('an address that is not a menu Cloud serves gives nothing',async()=>{
 for(const address of ['','lunch',`http://${host}/`,`javascript://${host}/`,'https://other.example.test/',`https://staff-${host}/`,`https://${host}.other.test/`,
  `https://${host}/bar/lunch/dish/croquettes`,`https://${host}/bars/lunch/more`,`https://${host}/api`,`https://${host}/public/availability`,`https://${host}/_customer-menu/favicon.ico`,`https://${host}/<b>`])
  assert.equal(await publicMenuUrl(f.db.pool,address),undefined,address);
});

test('a menu blocked by its owner or by Waitron gives nothing until the block is lifted',async()=>{
 const address=`https://${host}/bar`,{venueId}=f,own=(blocked:boolean)=>transaction(f.db.pool,client=>setGuestMenuBlocked(client,venueId,blocked));
 const law={venueId,ground:'law',rule:'the Synthetic Property Act',facts:'A synthetic photo.',explanation:'Only its author can allow its use.',reportLed:true,authority:null,orderReference:null,orderDate:null,scope:null,challenge:null} as const;
 for(const [name,block,lift] of [['owner',()=>own(true),()=>own(false)],
  ['Waitron',()=>transaction(f.db.pool,client=>blockMenu(client,law)),()=>transaction(f.db.pool,client=>liftMenuBlock(client,venueId))]] as const){
  await block();assert.equal(await publicMenuUrl(f.db.pool,address),undefined,name);
  await lift();assert.equal(await publicMenuUrl(f.db.pool,address),address,name);
 }
});

test('a typed chosen address stops resolving when disputed',async()=>{
 const address='https://chosen.example.test/bar';
 await f.db.pool.query("INSERT INTO venue_names(venue_id,hostname) VALUES($1,'chosen.example.test')",[f.venueId]);
 assert.equal(await publicMenuUrl(f.db.pool,address),address);
 await f.db.pool.query("UPDATE venue_names SET disabled_at=now(),reason='Dispute' WHERE venue_id=$1",[f.venueId]);
 assert.equal(await publicMenuUrl(f.db.pool,address),undefined);
});
