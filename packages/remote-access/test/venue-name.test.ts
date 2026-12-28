import assert from 'node:assert/strict';
import {test} from 'node:test';
import {guestMenuFixture} from './fixtures/guest-menu.ts';

test('only one venue can claim the same country address, even after a dispute',async t=>{
 const first=await guestMenuFixture();
 const {db}=first;
 t.after(()=>db.close());
 const second=await guestMenuFixture(db);
 const claim=(venueId:string,hostname:string)=>db.pool.query(
  'INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING venue_id',[venueId,hostname]);
 const address='sol.es.example.test';
 const winners=(await Promise.all([first,second].map(v=>claim(v.venueId,address)))).flatMap(r=>r.rows);
 assert.equal(winners.length,1);
 const winner=winners[0].venue_id;
 const other=winner===first.venueId?second:first;
 assert.equal((await claim(winner,'new.es.example.test')).rowCount,0);
 await db.pool.query("UPDATE venue_names SET disabled_at=now(),reason='Disputed' WHERE venue_id=$1",[winner]);
 assert.equal((await claim(other.venueId,address)).rowCount,0);
 assert.equal((await claim(other.venueId,'sol.fr.example.test')).rowCount,1);
});
