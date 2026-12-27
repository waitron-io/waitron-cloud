import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,afterEach,before,test} from 'node:test';
import {setTimeout} from 'node:timers/promises';
import {keptPracticeSql} from '../src/catalogue.ts';
import {allowCleanup} from '../src/worker.ts';
import {cleanupFixture} from './fixtures/cleanup.ts';
type Fixture=Awaited<ReturnType<typeof cleanupFixture>>;
type Venue=Awaited<ReturnType<Fixture['venue']>>;
let db:Fixture['db'],storage:Fixture['storage'],venue:Fixture['venue'],close:Fixture['close'];
before(async()=>{({db,storage,venue,close}=await cleanupFixture());});
after(()=>close?.());
afterEach(()=>{storage.refuse=storage.hold=storage.onHead=storage.date=undefined;});
const sql=(query:string,values:unknown[]=[])=>db.pool.query(query,values),anybody=async()=>{};
/** Orders the copies and gives what the history and the email are told, or the refusal. */
async function order(v:Venue,...ids:string[]){
 const told:{ids:string[];noneLeft:boolean}[]=[];
 try{await v.catalogue.order(v.id,ids,anybody,async(_client,order)=>{told.push(order);});}catch(error){return (error as Error).message;}
 return told;
}
const noneOrdered=async(...ids:string[])=>assert.equal((await sql('SELECT 1 FROM backup_points WHERE id=ANY($1::uuid[]) AND (ordered_at IS NOT NULL OR deleting)',[ids])).rowCount,0);
const uploaded=(v:Venue,copy:string)=>{storage.put(v.spain,'incoming/'+copy,9);storage.mark(v.spain,'incoming/'+copy);};
const uploads=(v:Venue,copy:string)=>storage.count(v.spain,'incoming/'+copy);
const refuseDeleting=(key:string)=>{storage.refuse=request=>request.startsWith('DELETE /'+key)?{status:403,code:'AccessDenied'}:undefined;};
const terminate=()=>sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state='idle in transaction' AND application_name=current_setting('application_name') AND pid<>pg_backend_pid()");
/** When the retention job last finished with nothing left stuck. */
const finished=async(v:Venue)=>(await sql("SELECT last_success_at AS at FROM backup_jobs WHERE kind='retention' AND venue_id=$1",[v.id])).rows[0].at as Date;

test('every copy ticked goes in one pass, the last good one and its original upload too',async()=>{
 const v=await venue(),copies=[await v.copy(5),await v.copy(1),await v.copy(0.1)];uploaded(v,copies[2]!);
 assert.deepEqual(await order(v,...copies),[{ids:[...copies].sort(),noneLeft:true}]);assert.equal(await v.state(...copies),'1+1 marked, 1+1 marked, 1+1 marked');
 assert.equal((await v.pass()).last_error,null);assert.equal(await v.state(...copies),'0+0 gone, 0+0 gone, 0+0 gone');assert.equal(uploads(v,copies[2]!),0);
});
test('only the ticked copies go: the others stay, here and at another restaurant',async()=>{
 const v=await venue(),w=await venue(),ticked=await v.copy(3),bad=await v.copy(2,{checked:false}),good=await v.copy(1),other=await w.copy(1);
 assert.deepEqual(await order(v,ticked),[{ids:[ticked],noneLeft:false}]);
 await v.pass();await w.pass();assert.equal(await v.state(ticked,bad,good),'0+0 gone, 1+1 listed, 1+1 listed');assert.equal(await w.state(other),'1+1 listed');
 assert.deepEqual(await order(v,good),[{ids:[good],noneLeft:true}],'an unchecked copy is not a verified one');
});
test('a mark alone is not an order',async()=>{
 const v=await venue(),old=await v.copy(40),young=await v.copy(5);await sql('UPDATE backup_points SET deleting=true WHERE id=ANY($1::uuid[])',[[old,young]]);
 assert.equal(await v.catalogue.destroyOrdered(v.id),null);await v.pass();assert.equal(await v.state(old,young),'1+1 listed, 1+1 marked');
});
test('one id that is not a scheduled backup of this restaurant refuses the whole order',async()=>{
 const v=await venue(),w=await venue(),mine=await v.copy(1),theirs=await w.copy(1),stream=await v.copy(2);await sql("UPDATE backup_points SET kind='continuous' WHERE id=$1",[stream]);
 for(const wrong of [randomUUID(),theirs,stream,'not-an-id'])assert.equal(await order(v,mine,wrong),'backup.unavailable',wrong);
 assert.equal(await order(v),'backup.unavailable');await noneOrdered(mine,theirs,stream);
});
test('an unpaid plan does not hold up an order, and routine clean-up still skips the restaurant',async()=>{
 const v=await venue({planMode:'test-free-paid'}),old=await v.copy(40),ticked=await v.copy(2),kept=await v.copy(1);
 await sql("UPDATE organisations SET service_plan='free' WHERE id=(SELECT organisation_id FROM venues WHERE id=$1)",[v.id]);
 await order(v,ticked);assert.equal((await v.pass()).last_error,null);assert.equal(await v.state(old,ticked,kept),'1+1 listed, 0+0 gone, 1+1 listed');
});
test('a copy being restored refuses the whole order until its hour is over',async()=>{
 const v=await venue(),used=await v.copy(2),free=await v.copy(1);await v.restore(used);
 assert.equal(await order(v,used,free),'backup.in_use');await noneOrdered(used,free);
 await sql("UPDATE backup_recoveries SET expires_at=now()-interval '1 second' WHERE venue_id=$1",[v.id]);
 assert.deepEqual(await order(v,used),[{ids:[used],noneLeft:false}]);await assert.rejects(v.restore(used),/backup.unavailable/);
});
test('an ordered copy that a restore holds all the same stays until the hour is over',async()=>{
 const v=await venue(),used=await v.copy(1);await v.restore(used);await sql('UPDATE backup_points SET deleting=true,ordered_at=now() WHERE id=$1',[used]);
 await v.pass();assert.equal(await v.state(used),'1+1 marked');
 await sql("UPDATE backup_recoveries SET expires_at=now()-interval '1 second' WHERE venue_id=$1",[v.id]);await v.pass();assert.equal(await v.state(used),'0+0 gone');
});
test('an order and a restore at once are never both accepted',async()=>{
 const v=await venue();
 for(let i=0;i<8;i++){
  const copy=await v.copy(1),[ordered,restored]=await Promise.all([order(v,copy),v.restore(copy).then(()=>true,()=>false)]);
  assert.equal(restored,ordered==='backup.in_use');await sql("UPDATE backup_recoveries SET status='closed' WHERE venue_id=$1",[v.id]);
 }
});
test('a copy being checked can be ordered, and the check is dropped',async()=>{
 const v=await venue(),copy=await v.copy(1);
 assert.equal(await v.recheck(copy,async()=>{await order(v,copy);}),'stale');await v.pass();assert.equal(await v.state(copy),'0+0 gone');
});
test('a copy on its way to Paris waits whole while the others go, and the next order starts the job at once',async()=>{
 const v=await venue(),waiting=await v.copy(0.2,{arrived:false}),ready=await v.copy(3),later=await v.copy(1);uploaded(v,waiting);
 assert.equal((await v.pass()).last_error,null);const before=await finished(v);assert(before);
 await order(v,waiting,ready);assert.equal((await v.pass()).last_error,'copy_on_its_way');assert.deepEqual(await finished(v),before);assert.equal(await v.state(waiting,ready),'1+0 marked, 0+0 gone');assert.equal(uploads(v,waiting),2);
 assert((await sql("UPDATE backup_jobs SET available_at=now()+interval '15 minutes' WHERE kind='retention' AND venue_id=$1",[v.id])).rowCount);
 v.arrive(waiting);await order(v,later);assert((await v.job()).minutes<=0);
 assert.equal((await v.pass()).last_error,null);assert(await finished(v)>before);assert.equal(await v.state(waiting,later),'0+0 gone, 0+0 gone');assert.equal(uploads(v,waiting),0);
});
for(const [status,code,reason] of [[403,'AccessDenied','storage_refused'],[503,'SlowDown','operation_failed']] as const)
 test(`storage answering ${status} for one ordered copy stops neither the other nor routine clean-up`,async()=>{
  const v=await venue();assert.equal((await v.pass()).last_error,null);const before=await finished(v);assert(before);
  const expired=await v.copy(40),stuck=await v.copy(4),other=await v.copy(3),kept=await v.copy(1);
  await order(v,stuck);await order(v,other);storage.refuse=request=>request.startsWith(`DELETE /${v.paris}/snapshots/${stuck}`)?{status,code}:undefined;
  assert.equal((await v.pass()).last_error,reason);assert.equal(await v.state(expired,stuck,other,kept),'0+0 gone, 1+1 marked, 0+0 gone, 1+1 listed');assert.deepEqual(await finished(v),before);
  storage.refuse=undefined;assert.equal((await v.pass()).last_error,null);assert.equal(await v.state(stuck,kept),'0+0 gone, 1+1 listed');assert(await finished(v)>before);
 });
test('a place that deletes nothing is asked for every ordered copy, but ends routine clean-up at its first',async()=>{
 const v=await venue(),expired=[await v.copy(42),await v.copy(41)],ordered=[await v.copy(4),await v.copy(3)];await v.copy(1);await order(v,...ordered);storage.log.length=0;
 storage.refuse=request=>request.startsWith('DELETE /'+v.paris)?{status:503,code:'SlowDown'}:undefined;
 assert.equal((await v.pass()).last_error,'operation_failed');const asked=(copy:string)=>storage.log.filter(x=>x.startsWith('DELETE ')&&x.includes(copy)).length;
 assert.deepEqual([...ordered,...expired].map(asked),[1,1,1,0]);assert.equal(await v.state(...ordered,...expired),'1+1 marked, 1+1 marked, 1+1 marked, 1+1 listed');
});
test('a wrong clock or an unknown second place ends the pass at the first ordered copy',async()=>{
 const v=await venue(),copies=[await v.copy(4),await v.copy(3)];await order(v,...copies);const asked=()=>new Set(storage.log.flatMap(x=>copies.filter(copy=>x.includes(copy)))).size;
 storage.rule(v.spain);storage.log.length=0;assert.equal((await v.pass()).last_error,'second_place_unknown');assert.equal(asked(),1);
 storage.rule(v.spain,v.paris);storage.date=new Date(Date.now()+600000);storage.log.length=0;assert.equal((await v.pass()).last_error,'clock_wrong');assert.equal(asked(),1);
 assert.equal(await v.state(...copies),'1+1 marked, 1+1 marked');
});
test('an order whose database connection drops destroys nothing more on it, and the next copy goes on a new one',async()=>{
 const v=await venue(),cut=await v.copy(4),next=await v.copy(3);uploaded(v,cut);await order(v,cut);await order(v,next);let asked!:()=>void,free!:()=>void;
 const reached=new Promise<void>(done=>{asked=done;}),freed=new Promise<void>(done=>{free=done;});
 storage.hold=request=>{if(!request.startsWith('DELETE /'+v.paris+'/'))return undefined;storage.hold=undefined;asked();return freed;};
 const pass=v.pass();await reached;assert.equal((await terminate()).rowCount,1);
 for(let i=0;i<500&&await v.state(next)!=='0+0 gone';i++)await setTimeout(10);
 free();assert.equal((await pass).last_error,'operation_failed');assert.equal(await v.state(cut,next),'1+1 marked, 0+0 gone');assert.equal(uploads(v,cut),2);
 await v.pass();assert.equal(await v.state(cut),'0+0 gone');assert.equal(uploads(v,cut),0);
});
test('two presses at once are both accepted and told once',async()=>{
 const v=await venue(),copy=await v.copy(1),told=await Promise.all([order(v,copy),order(v,copy)]);
 assert.deepEqual(told.flat(),[{ids:[copy],noneLeft:true}]);await v.pass();assert.deepEqual(await order(v,copy),[],'nor for a copy already gone');
});
test('an order between routine clean-up’s two looks is carried out as an order, and the copy never returns to the page',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);uploaded(v,old);
 v.betweenLooks(async()=>{assert.deepEqual(await order(v,old),[{ids:[old],noneLeft:false}]);await v.failCheck(kept);});
 assert.equal(await v.catalogue.cleanupOne(v.id),null);assert.equal(await v.state(old),'1+1 marked');
 await v.pass();assert.equal(await v.state(old,kept),'0+0 gone, 1+1 listed');assert.equal(uploads(v,old),0);
});
test('routine clean-up leaves ordered copies and the operator’s numbers alone',async()=>{
 const v=await venue(),ordered:string[]=[];for(let i=0;i<11;i++)ordered.push(await v.copy(31+i));const kept=await v.copy(1);
 await order(v,...ordered);assert.equal(await v.clean(),0);assert.deepEqual(await v.ceiling(),{due:null,allowed:null});assert(!(await v.state(...ordered)).match(/gone|listed/));
 await sql('UPDATE backup_locations SET cleanup_due=12 WHERE venue_id=$1',[v.id]);assert(await allowCleanup(db.pool,v.id,12));
 assert(await v.catalogue.destroyOrdered(v.id));assert.deepEqual(await v.ceiling(),{due:null,allowed:12},'an order spends nothing');
 await sql('UPDATE backup_locations SET cleanup_due=12,cleanup_allowed=NULL WHERE venue_id=$1',[v.id]);
 assert(await v.catalogue.destroyOrdered(v.id));assert.deepEqual(await v.ceiling(),{due:12,allowed:null});
 await v.pass();assert((await v.state(...ordered)).split(', ').every(x=>x==='0+0 gone'));assert.equal(await v.state(kept),'1+1 listed');
});
test('stopped half way, an ordered copy stays ordered and the next pass finishes',async()=>{
 const v=await venue(),stops:Record<string,()=>void>={
  'Spain refuses':()=>refuseDeleting(v.spain+'/snapshots/'),'the upload cannot go':()=>refuseDeleting(v.spain+'/incoming/'),
 };
 for(const [name,stop] of Object.entries(stops)){
  const copy=await v.copy(0.1);uploaded(v,copy);await order(v,copy);stop();
  assert.equal((await v.pass()).last_error,'storage_refused',name);assert.match(await v.state(copy),/^[01]\+0 marked$/,name);assert.equal(uploads(v,copy),2,name);
  storage.refuse=undefined;await v.pass();assert.equal(await v.state(copy),'0+0 gone',name);assert.equal(uploads(v,copy),0,name);
 }
 const copy=await v.copy(1);await order(v,copy);let asked=0;
 await assert.rejects(v.catalogue.destroyOrdered(v.id,async()=>{if(++asked===2)throw Error('lease lost');}),/lease lost/);assert.equal(await v.state(copy),'0+0 marked');
 await v.pass();assert.equal(await v.state(copy),'0+0 gone');
});
test('a worker that lost its lease destroys nothing',async()=>{
 const v=await venue(),copy=await v.copy(1);await order(v,copy);
 await assert.rejects(v.catalogue.destroyOrdered(v.id,async()=>{throw Error('lease lost');}),/lease lost/);assert.equal(await v.state(copy),'1+1 marked');
});
test('a live restaurant’s ordered copy goes, and going live meanwhile does not keep one',async()=>{
 const v=await venue({live:true}),before=await v.copy(3),practice=await v.copy(2),live=await v.copy(1);await order(v,before);
 // What going live does to the copies sent until then.
 await sql("UPDATE backup_points SET deleting=true,practice=true,keep_until=now()+interval '720 hours' WHERE venue_id=$1 AND deleted_at IS NULL AND NOT deleting AND id<>$2",[v.id,live]);
 await sql("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1",[v.id]);
 const keeps=async()=>(await sql(`SELECT p.id FROM backup_points p WHERE p.venue_id=$1 AND ${keptPracticeSql}`,[v.id])).rows.map(row=>row.id);
 assert.deepEqual(await keeps(),[practice]);await v.pass();assert.equal(await v.state(before,practice,live),'0+0 gone, 1+1 marked, 1+1 listed');
 assert.deepEqual(await order(v,live,practice),[{ids:[live,practice].sort(),noneLeft:true}]);assert.deepEqual(await keeps(),[]);
 await v.pass();assert.equal(await v.state(live,practice),'0+0 gone, 0+0 gone');
});
test('a half-destroyed hidden copy goes with the last listed one, and stays while any other is listed',async()=>{
 const v=await venue(),hidden=await v.copy(40),listed=await v.copy(2),last=await v.copy(1);await sql('UPDATE backup_points SET deleting=true WHERE id=$1',[hidden]);storage.clear(v.paris,'snapshots/'+hidden);
 await order(v,listed);await v.catalogue.destroyOrdered(v.id);assert.equal(await v.catalogue.destroyOrdered(v.id),null);assert.equal(await v.state(hidden,listed),'1+0 marked, 0+0 gone');
 const other=await venue(),theirs=await other.copy(40);await sql('UPDATE backup_points SET deleting=true WHERE id=$1',[theirs]);
 assert.deepEqual(await order(v,last),[{ids:[last],noneLeft:true}],'the hidden one is not counted');await v.pass();assert.equal(await v.state(hidden,last),'0+0 gone, 0+0 gone');
 assert.deepEqual((await sql('SELECT id FROM backup_points WHERE ordered_at IS NOT NULL AND venue_id=ANY($1::uuid[]) ORDER BY id',[[v.id,other.id]])).rows.map(row=>row.id),[hidden,listed,last].sort(),'no copy gone earlier, and none of another restaurant');
 const w=await venue({live:true}),half=await w.copy(40),kept=await w.copy(3),ticked=await w.copy(1);await sql('UPDATE backup_points SET deleting=true WHERE id=$1',[half]);
 await sql("UPDATE backup_points SET deleting=true,practice=true,keep_until=now()+interval '9 days' WHERE id=$1",[kept]);await sql("UPDATE venues SET environment='production' WHERE id=$1",[w.id]);
 await order(w,ticked);await w.catalogue.destroyOrdered(w.id);assert.equal(await w.catalogue.destroyOrdered(w.id),null);assert.equal(await w.state(half,kept,ticked),'1+1 marked, 1+1 marked, 0+0 gone','a kept practice copy is on the page');
});
test('deleting a last copy that failed its check puts an older hidden one back on the page instead of destroying it',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);refuseDeleting(v.paris+'/');
 assert.equal((await v.pass()).last_error,'storage_refused');storage.refuse=undefined;await v.failCheck(kept);assert.equal(await v.state(old,kept),'1+1 marked, 1+1 listed');
 const lost=await v.copy(41);await sql('UPDATE backup_points SET deleting=true WHERE id=$1',[lost]);for(const place of [v.spain,v.paris])storage.clear(place,'snapshots/'+lost);
 assert.deepEqual(await order(v,kept),[{ids:[kept],noneLeft:true}]);
 assert.deepEqual((await sql('SELECT id FROM backup_points WHERE venue_id=$1 AND ordered_at IS NOT NULL',[v.id])).rows,[{id:kept}]);
 assert.equal((await v.pass()).last_error,'no_checked_copy');assert.equal(await v.state(old,kept,lost),'1+1 listed, 0+0 gone, 0+0 gone');
});
test('an order that its owner may not give, or that cannot be recorded, marks nothing',async()=>{
 const v=await venue(),copy=await v.copy(1),refuse=(reason:string)=>async()=>{throw Error(reason);};
 await assert.rejects(v.catalogue.order(v.id,[copy],refuse('not the owner'),async()=>assert.fail('told')),/not the owner/);
 await assert.rejects(v.catalogue.order(v.id,[copy],anybody,refuse('no history')),/no history/);await noneOrdered(copy);
 await v.pass();assert.equal(await v.state(copy),'1+1 listed');
});
test('an order held up for twelve seconds is refused and marks nothing',async()=>{
 const v=await venue(),copy=await v.copy(1),holder=await db.pool.connect();
 try{
  await holder.query('BEGIN');await holder.query('SELECT 1 FROM backup_locations WHERE venue_id=$1 FOR UPDATE',[v.id]);const started=Date.now();
  assert.equal(typeof await order(v,copy),'string');const waited=Date.now()-started;assert(waited>11000&&waited<14000,String(waited));
 }finally{await holder.query('ROLLBACK');holder.release();}
 await noneOrdered(copy);
});
