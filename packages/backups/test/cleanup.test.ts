import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {after,afterEach,before,test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {database} from '../../account-http/test/fixtures.ts';
import {BackupCatalogue} from '../src/catalogue.ts';
import {allowCleanup,BackupWorker} from '../src/worker.ts';
import {cleanupObjects} from '../src/worker-config.ts';
import {recoveryFixture} from './fixtures/recovery-v2.ts';
import {twoPlaces} from './fixtures/two-places.ts';
import {verifyPointFixture} from './fixtures/verification.ts';
const day=86400000,ago=(days:number)=>new Date(Date.now()-days*day).toISOString();
let db:Awaited<ReturnType<typeof database>>,storage:Awaited<ReturnType<typeof twoPlaces>>;
before(async()=>{storage=await twoPlaces();db=await database();});
after(async()=>{await db?.close();await storage?.close();});
afterEach(()=>{storage.refuse=storage.onHead=storage.date=undefined;});
const sql=(query:string,values:unknown[]=[])=>db.pool.query(query,values);
type Copy={checked?:boolean;arrived?:boolean;received?:number};
async function venue(){
 const f=await recoveryFixture(db),id=f.installed.venueId,spain=(await sql('SELECT bucket FROM backup_locations WHERE venue_id=$1',[id])).rows[0].bucket as string,paris=spain+'-paris';
 await sql('UPDATE backup_points SET deleting=true,deleted_at=now() WHERE id=$1',[f.point.id]);await sql('UPDATE backup_captures SET expired_at=now(),cleaned_at=now() WHERE id=$1',[f.point.id]);
 await sql("UPDATE backup_locations SET endpoint=$2,region='eu-south-2' WHERE venue_id=$1",[id,storage.endpoint]);storage.rule(spain,paris);
 const factory=cleanupObjects({CLOUD_BACKUP_ENDPOINT:storage.endpoint,CLOUD_BACKUP_REGION:'eu-south-2',CLOUD_BACKUP_ACCESS_KEY:'a',CLOUD_BACKUP_SECRET_KEY:'b',CLOUD_BACKUP_SECOND_ENDPOINT:storage.endpoint,CLOUD_BACKUP_SECOND_REGION:'eu-west-3'},storage.ca);
 const catalogue=new BackupCatalogue(db.pool,f.vault,factory.objects),name=(copy:string)=>'snapshots/'+copy;
 const arrive=(copy:string)=>{storage.put(paris,name(copy),9);storage.setState(spain,name(copy),'COMPLETED');};
 return {id,spain,paris,catalogue,arrive,installation:f.installed.installationId,
  async copy(age:number,{checked=true,arrived=true,received=age}:Copy={}){
   const capture=await f.catalogue.reserveCapture(f.installed.installationId,randomUUID()),bytes=Buffer.from('encrypted');f.objects.set(capture.incomingKey,bytes);
   const {id:copy}=await f.catalogue.publish(f.installed.installationId,capture.id,{...await f.store.put(capture.incomingKey,bytes),capturedAt:ago(age),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
   if(checked)await verifyPointFixture(db.pool,f.catalogue,copy);
   await sql('UPDATE backup_captures SET created_at=$2,expired_at=$2,cleaned_at=$2 WHERE id=$1',[copy,ago(received)]);
   storage.put(spain,name(copy),9,'PENDING');if(arrived)arrive(copy);
   return copy;
  },
  recheck:(copy:string)=>verifyPointFixture(db.pool,f.catalogue,copy),
  /** Where the file stands, and what Cloud's records say. */
  async state(...copies:string[]){
   const all=await Promise.all(copies.map(async copy=>{
    const row=(await sql('SELECT deleting,deleted_at FROM backup_points WHERE id=$1',[copy])).rows[0];
    return `${storage.count(spain,name(copy))}+${storage.count(paris,name(copy))} ${!row?'unrecorded':row.deleted_at?'gone':row.deleting?'marked':'listed'}`;
   }));
   return all.join(', ');
  },
  async clean(now?:Date){let destroyed=0;try{while(await catalogue.cleanupOne(id,now))destroyed++;return destroyed;}catch(error){return `${destroyed} ${(error as Error).message}`;}},
  async pass(kind='retention'){
   const worker=new BackupWorker(db.pool,catalogue,async()=>assert.fail('unexpected check'),'cleanup');await worker.schedule();
   await sql("UPDATE backup_jobs SET available_at=CASE WHEN kind=$2 AND venue_id=$1 THEN clock_timestamp() ELSE clock_timestamp()+interval '9 days' END WHERE kind<>'verify'",[id,kind]);
   const held=(await sql("UPDATE backup_jobs SET status='completed' WHERE kind='verify' AND status='pending' RETURNING id")).rows.map(r=>r.id);
   await worker.runOnce();await sql("UPDATE backup_jobs SET status='pending' WHERE id=ANY($1::uuid[])",[held]);
   return this.job(kind);
  },
  job:async(kind='retention')=>(await sql('SELECT status,attempts,failures::int,last_error,round(extract(epoch FROM available_at-clock_timestamp())/60)::int AS minutes FROM backup_jobs WHERE kind=$2 AND venue_id=$1',[id,kind])).rows[0],
 };
}

test('an expired copy goes from both places and the one that passed its check stays',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);
 assert.equal(await v.clean(),1);assert.equal(await v.state(old,kept),'0+0 gone, 1+1 listed');
});
test('the newest copy not yet in Paris is not enough: the next good one stays too',async()=>{
 const v=await venue(),oldest=await v.copy(50),good=await v.copy(40),newest=await v.copy(0,{arrived:false});
 assert.equal(await v.clean(),1);assert.equal(await v.state(oldest,good,newest),'0+0 gone, 1+1 listed, 1+0 listed');
 const w=await venue(),a=await w.copy(40,{arrived:false}),b=await w.copy(1,{arrived:false});
 assert.equal(await w.clean(),'0 backup.no_checked_copy');assert.equal(await w.state(a,b),'1+0 listed, 1+0 listed');
});
test('a Paris file that is deleted there or has another size does not count',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);storage.mark(v.paris,'snapshots/'+kept);
 assert.equal(await v.clean(),0);
 storage.clear(v.paris,'snapshots/'+kept);storage.put(v.paris,'snapshots/'+kept,8);
 assert.equal(await v.clean(),0);assert.equal(await v.state(old),'1+1 listed');
});
test('a mark and a past date destroy only a practice copy',async()=>{
 const v=await venue(),copies=[await v.copy(5),await v.copy(3),await v.copy(1)];
 await sql("UPDATE backup_points SET deleting=true,keep_until=now()-interval '1 day' WHERE id=ANY($1::uuid[])",[copies]);
 assert.equal(await v.clean(),0);assert.equal(await v.state(...copies),'1+1 marked, 1+1 marked, 1+1 marked');
 await sql('UPDATE backup_points SET practice=true WHERE id=$1',[copies[0]]);
 assert.equal(await v.clean(),1);assert.equal(await v.state(...copies),'0+0 gone, 1+1 marked, 1+1 marked');
 const w=await venue(),marked=[await w.copy(40),await w.copy(1)];await sql('UPDATE backup_points SET deleting=true WHERE id=ANY($1::uuid[])',[marked]);
 assert.equal(await w.clean(),'0 backup.no_checked_copy');assert.equal(await w.state(...marked),'1+1 listed, 1+1 marked');
});
test('nothing goes without another copy that passed its latest check',async()=>{
 const v=await venue(),once=await v.copy(40);await v.copy(1,{checked:false});await sql("UPDATE backup_points SET verification='failed' WHERE id=$1",[once]);
 assert.equal(await v.clean(),'0 backup.no_checked_copy');assert.equal(await v.state(once),'1+1 listed');
 const w=await venue(),never=[await w.copy(50,{checked:false}),await w.copy(40,{checked:false}),await w.copy(1,{checked:false})];
 assert.equal(await w.clean(),'0 backup.no_checked_copy');assert.equal(await w.state(...never),'1+1 listed, 1+1 listed, 1+1 listed');
});
test('a check over a day late does not count until the copy passes again',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);
 await sql("UPDATE backup_jobs SET available_at=now()-interval '25 hours' WHERE kind='verify' AND venue_id=$1",[v.id]);
 assert.equal(await v.clean(),'0 backup.no_checked_copy');assert.equal(await v.state(old),'1+1 listed');
 await v.recheck(kept);assert.equal(await v.clean(),1);
});
test('the copy rule naming another storage, or missing, stops everything',async()=>{
 const v=await venue(),old=await v.copy(40);await v.copy(1);
 storage.rule(v.spain,v.paris+'-other');assert.equal(await v.clean(),'0 backup.no_checked_copy');
 storage.rule(v.spain);assert.equal((await v.pass()).last_error,'second_place_unknown');assert.equal(await v.state(old),'1+1 listed');
 storage.rule(v.spain,v.paris);assert.equal(await v.clean(),1);
});
test('one pass clears what it can, reports a stuck copy, and never gives up',async()=>{
 const v=await venue(),unknown=await v.copy(43),waiting=await v.copy(42,{arrived:false}),failed=await v.copy(41),done=await v.copy(40);await v.copy(1);
 storage.setState(v.spain,'snapshots/'+unknown,undefined);storage.setState(v.spain,'snapshots/'+failed,'FAILED');
 assert.equal((await v.pass()).last_error,'copy_state_unknown');
 assert.equal(await v.state(unknown,waiting,failed,done),'1+1 marked, 1+0 marked, 0+0 gone, 0+0 gone');
 for(let i=0;i<9;i++)await v.pass();
 assert.deepEqual(await v.job(),{status:'pending',attempts:8,failures:10,last_error:'copy_state_unknown',minutes:15});
 v.arrive(waiting);storage.setState(v.spain,'snapshots/'+unknown,'COMPLETED');
 assert.deepEqual(await v.pass(),{status:'pending',attempts:0,failures:10,last_error:null,minutes:1});
 assert.equal(await v.state(unknown,waiting),'0+0 gone, 0+0 gone');
});
test('age counts from the day Cloud received the copy when the box dated it earlier',async()=>{
 const v=await venue(),other=await v.copy(20),late=await v.copy(36,{received:0});
 assert.equal(await v.clean(),0);assert.equal(await v.state(late),'1+1 listed');
 await sql('UPDATE backup_captures SET created_at=$2 WHERE id=$1',[late,ago(31)]);
 assert.equal(await v.clean(),1);assert.equal(await v.state(late,other),'0+0 gone, 1+1 listed');
});
test('a listed copy whose file is gone does not stand for the older one',async()=>{
 const v=await venue(),old=await v.copy(40),newest=await v.copy(1);for(const place of [v.spain,v.paris])storage.clear(place,'snapshots/'+newest);
 assert.equal(await v.clean(),0);assert.equal(await v.state(old),'1+1 listed');
});
test('a file without a record stays, is noted each day, and is closed once somebody removes it',async()=>{
 const v=await venue(),id=randomUUID(),key='snapshots/'+id;await sql("INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at) VALUES($1,$2,$3,1,now()-interval '2 days')",[id,v.id,v.installation]);
 storage.put(v.paris,key,9);storage.put(v.spain,'incoming/'+id,9);
 const row=async()=>(await sql('SELECT unrecorded_at,cleaned_at FROM backup_captures WHERE id=$1',[id])).rows[0];
 assert.equal((await v.pass('incoming')).last_error,null);const first=await row();
 assert(first.unrecorded_at&&!first.cleaned_at);assert.equal(await v.state(id),'0+1 unrecorded');assert.equal(storage.count(v.spain,'incoming/'+id),0);
 await v.pass('incoming');assert.deepEqual(await row(),first,'one look a day');
 const later=()=>sql("UPDATE backup_captures SET unrecorded_at=unrecorded_at-interval '25 hours' WHERE id=$1",[id]);
 await later();await v.pass('incoming');assert((await row()).unrecorded_at>first.unrecorded_at);assert.equal(await v.state(id),'0+1 unrecorded');
 storage.clear(v.paris,key);await later();await v.pass('incoming');const closed=await row();assert(!closed.unrecorded_at&&closed.cleaned_at);
});
test('copies of ten different days may go at once, and more wait for the operator to allow that number once',async()=>{
 const v=await venue(),copies:string[]=[];for(let i=0;i<11;i++)copies.push(await v.copy(31+i));await v.copy(1);
 const ceiling=async()=>(await sql('SELECT cleanup_due AS due,cleanup_allowed AS allowed FROM backup_locations WHERE venue_id=$1',[v.id])).rows[0];
 assert.equal((await v.pass()).last_error,'too_many_due');assert.deepEqual(await ceiling(),{due:11,allowed:null});
 assert(!(await v.state(...copies)).match(/gone|marked/));
 for(const wrong of [10,12])assert.equal(await allowCleanup(db.pool,v.id,wrong),false);assert.equal(await allowCleanup(db.pool,randomUUID(),11),false);
 assert.equal(await allowCleanup(db.pool,v.id,11),true);assert(( await v.job()).minutes<=0,'the job starts at once');
 copies.push(await v.copy(43));assert.equal(await v.clean(),'0 backup.too_many_due','a twelfth day needs its own answer');assert.deepEqual(await ceiling(),{due:12,allowed:null});
 assert.equal(await allowCleanup(db.pool,v.id,12),true);assert.equal(await v.clean(),12);assert.deepEqual(await ceiling(),{due:null,allowed:null});
 const w=await venue();for(let i=0;i<10;i++)await w.copy(31+i);await w.copy(1);assert.equal(await w.clean(),10);
 const x=await venue();for(let i=0;i<12;i++)await x.copy(33);await x.copy(1);assert.equal(await x.clean(),12,'twelve copies of one day');
});
test('the operator allows the number with the worker command',async()=>{
 const v=await venue();await sql('UPDATE backup_locations SET cleanup_due=11 WHERE venue_id=$1',[v.id]);
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 const run=(...args:string[])=>promisify(execFile)(process.execPath,[fileURLToPath(new URL('../src/worker-cli.ts',import.meta.url)),'--allow-cleanup',...args],{env:{PATH:process.env.PATH,DATABASE_URL:url.href}}).then(r=>JSON.parse(r.stdout));
 assert.deepEqual(await run(v.id,'12'),{allowed:false});assert.deepEqual(await run(v.id,'11'),{allowed:true});assert.deepEqual(await run(v.id,'11'),{allowed:false});
 await assert.rejects(run(v.id));await assert.rejects(run(v.id,'11','more'));
 assert.deepEqual((await sql('SELECT cleanup_due AS due,cleanup_allowed AS allowed FROM backup_locations WHERE venue_id=$1',[v.id])).rows,[{due:null,allowed:11}]);
});
test('our own date a month ahead destroys nothing',async()=>{
 const v=await venue();for(let i=0;i<14;i++)await v.copy(i);
 assert.equal(await v.clean(new Date(Date.now()+29*day)),'0 backup.too_many_due');
});
test('a refused number is forgotten once nothing is due',async()=>{
 const v=await venue();for(let i=0;i<12;i++)await v.copy(18+i);
 assert.equal(await v.clean(new Date(Date.now()+13*day)),'0 backup.too_many_due');assert.equal(await v.clean(),0);
 assert.equal((await sql('SELECT cleanup_due FROM backup_locations WHERE venue_id=$1',[v.id])).rows[0].cleanup_due,null);
});
test('a copy already marked goes back on the page when the kept one turns out damaged',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);storage.refuse=request=>request.startsWith('DELETE /'+v.paris)?{status:403,code:'AccessDenied'}:undefined;
 assert.equal((await v.pass()).last_error,'storage_refused');assert.equal(await v.state(old),'1+1 marked');storage.refuse=undefined;
 await sql("UPDATE backup_points SET verification='failed' WHERE id=$1",[kept]);
 assert.equal(await v.clean(),'0 backup.no_checked_copy');assert.equal(await v.state(old),'1+1 listed');
});
test('the second look saves the copy when the kept one is found damaged after the first',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);let looks=0;
 await assert.rejects(v.catalogue.cleanupOne(v.id,new Date(),async client=>{if(++looks===2)await client.query("UPDATE backup_points SET verification='failed' WHERE id=$1",[kept]);}),/no_checked_copy/);
 assert.equal(looks,2);assert.equal(await v.state(old),'1+1 listed');
});
test('a restaurant whose box is off for good keeps its last copy, which goes on being checked',async()=>{
 const v=await venue(),copies=[await v.copy(68),await v.copy(60),await v.copy(41)];await sql('UPDATE installations SET revoked_at=now() WHERE id=$1',[v.installation]);
 assert.equal(await v.clean(),2);assert.equal(await v.state(...copies),'0+0 gone, 0+0 gone, 1+1 listed');
 assert.equal(await v.recheck(copies[2]!),'verified');assert.equal(await v.clean(new Date(Date.now()+1825*day)),0);
});
test('Paris not answering ends the pass after one wait, with nothing marked',async()=>{
 const v=await venue(),copies=[await v.copy(43),await v.copy(42),await v.copy(41)];await v.copy(1);
 storage.refuse=request=>request.includes('/'+v.paris)?'silent':undefined;const started=Date.now();
 assert.equal((await v.pass()).last_error,'operation_failed');assert(Date.now()-started<18000);
 assert.equal(await v.state(...copies),'1+1 listed, 1+1 listed, 1+1 listed');
 storage.refuse=undefined;await v.pass();assert.equal(await v.state(...copies),'0+0 gone, 0+0 gone, 0+0 gone');
});
test('three passes at once leave the kept copy in both places',async()=>{
 const v=await venue(),old=[await v.copy(50),await v.copy(40)],kept=await v.copy(35);
 await Promise.all([v.clean(),v.clean(),v.clean(new Date(Date.now()+3650*day))]);
 assert.equal(await v.state(...old,kept),'0+0 gone, 0+0 gone, 1+1 listed');
});
test('a clock over five minutes from Amazon’s is refused before anything is marked',async()=>{
 const v=await venue(),old=await v.copy(40);await v.copy(1);storage.date=new Date(Date.now()-6*60000);
 assert.equal((await v.pass()).last_error,'clock_wrong');assert.equal(await v.state(old),'1+1 listed');
 storage.date=undefined;storage.refuse=()=>({status:403,code:'RequestTimeTooSkewed'});assert.equal((await v.pass()).last_error,'clock_wrong');
});
test('a clean-up job an older worker gave up on starts again',async()=>{
 const v=await venue(),old=await v.copy(40);await v.copy(1);await v.pass();const again=await v.copy(40);
 await sql("UPDATE backup_jobs SET status='failed',attempts=8,last_error='attempts_exhausted' WHERE kind='retention' AND venue_id=$1",[v.id]);
 assert.deepEqual([(await v.pass()).status,await v.state(old,again)],['pending','0+0 gone, 0+0 gone']);
});
