import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {publicMenuUrl} from '../src/guest-menu.ts';
import {guestMenuFixture,publicMenuHost} from './fixtures/guest-menu.ts';

const host='sol.menu.example.test';
let f:Awaited<ReturnType<typeof guestMenuFixture>>;
before(async()=>{f=await guestMenuFixture();await publicMenuHost(f.db.pool,f,host);});
after(async()=>f?.db.close());

test('a typed address gives the menu it shows, built from the host in our records',async()=>{
 for(const [address,menu] of [
  [`https://${host}/`,'/'],[`https://${host}`,'/'],[`https://${host}/bar/lunch`,'/bar/lunch'],
  [`https://${host}/bar/lunch/dish/${randomUUID()}`,'/bar/lunch'],[`https://x:y@${host.toUpperCase()}/bar?typed=1#typed`,'/bar'],
 ] as const)assert.equal(await publicMenuUrl(f.db.pool,address),`https://${host}${menu}`,address);
});

test('an address that is not a menu Cloud serves gives nothing',async()=>{
 for(const address of ['','lunch',`http://${host}/`,`javascript://${host}/`,'https://other.example.test/',`https://staff-${host}/`,`https://${host}.other.test/`,
  `https://${host}/bar/lunch/dish/croquettes`,`https://${host}/bar/lunch/more`,`https://${host}/api`,`https://${host}/public/availability`,`https://${host}/_customer-menu/favicon.ico`,`https://${host}/<b>`])
  assert.equal(await publicMenuUrl(f.db.pool,address),undefined,address);
});
