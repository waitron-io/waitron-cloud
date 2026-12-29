import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {connect,createServer,type AddressInfo} from 'node:net';
import {after,afterEach,before,test} from 'node:test';
import {setTimeout} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {transaction} from '@waitron-cloud/registration';
import {setVerificationPolicy} from '../src/verification-admission.ts';
import {allowCleanup,BackupWorker,retryFailedBackupJobs} from '../src/worker.ts';
import {ago,cleanupFixture} from './fixtures/cleanup.ts';
import {fixtureImage,fixtureTarget} from './fixtures/verification.ts';
type Fixture=Awaited<ReturnType<typeof cleanupFixture>>;
const day=86400000;
let db:Fixture['db'],storage:Fixture['storage'],venue:Fixture['venue'],close:Fixture['close'];
before(async()=>{({db,storage,venue,close}=await cleanupFixture());});
after(()=>close?.());
afterEach(()=>{storage.refuse=storage.hold=storage.onHead=storage.date=undefined;});
const sql=(query:string,values:unknown[]=[])=>db.pool.query(query,values);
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
/** A checked month of weekly backups that was copied to Paris, and a newer one. */
async function copiedMonth(age=35){
 const v=await venue();
 await sql(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}' WHERE installation_id=$1 AND service='retained_snapshots'`,[v.installation]);
 const month=await v.copy(age),newer=await v.copy(0),file='snapshots/'+month;
 await sql("UPDATE backup_points p SET paris_month=date_trunc('month',c.created_at AT TIME ZONE 'UTC') FROM backup_captures c WHERE c.id=p.id AND p.id=ANY($1::uuid[])",[[month,newer]]);
 return {v,month,file,pass:async()=>[(await v.pass()).last_error,await v.state(month)]};
}
test('a month that is not whole in Paris keeps its Spanish file, and goes there again where it can',async()=>{
 const cases:Record<string,[(place:string,file:string)=>void,...(string|null)[][]]>={
  gone:[(place,file)=>storage.clear(place,file),[null,'1+1 listed'],[null,'0+1 listed']],
  'deleted by hand':[(place,file)=>storage.mark(place,file),[null,'1+3 listed'],[null,'0+3 listed']],
  'of another size':[(place,file)=>{storage.clear(place,file);storage.put(place,file,8);},['operation_failed','1+1 listed'],['operation_failed','1+1 listed']],
  'of the same size with other contents':[(place,file)=>{storage.clear(place,file);storage.put(place,file,9);},['operation_failed','1+1 listed'],['operation_failed','1+1 listed']],
  whole:[()=>{},[null,'0+1 listed'],[null,'0+1 listed']],
 };
 for(const [how,[spoil,...passes]] of Object.entries(cases)){
  const {v,file,pass}=await copiedMonth();
  spoil(v.paris,file);
  for(const then of passes)assert.deepEqual(await pass(),then,how);
 }
});
test('a month whose Paris checksum cannot be read keeps its Spanish file',async()=>{
 const {file,pass}=await copiedMonth();
 storage.refuse=request=>request.startsWith('HEAD ')&&request.includes(file)?{status:503,code:'SlowDown'}:undefined;
 assert.deepEqual(await pass(),['operation_failed','1+1 marked']);
 storage.refuse=undefined;
 assert.deepEqual(await pass(),[null,'0+1 listed']);
});
test('other contents left alone in Paris are not recorded as the month',async()=>{
 const {v,month,file,pass}=await copiedMonth();
 storage.clear(v.spain,file);storage.clear(v.paris,file);storage.put(v.paris,file,9);
 assert.deepEqual(await pass(),[null,'0+1 marked']);
 assert.equal((await sql('SELECT paris_only FROM backup_points WHERE id=$1',[month])).rows[0].paris_only,false);
});
test('a month deleted by hand in Paris is sent again a day after a lost reply',async()=>{
 const {v,month,file,pass}=await copiedMonth();
 storage.mark(v.paris,file);
 storage.refuse=request=>request.startsWith('PUT ')?{status:503,code:'SlowDown'}:undefined;
 assert.deepEqual(await pass(),['operation_failed','1+2 listed']);
 storage.refuse=undefined;
 assert.deepEqual(await pass(),['copy_on_its_way','1+2 listed']);
 await sql("UPDATE backup_points SET paris_transfer=clock_timestamp()-interval '24 hours' WHERE id=$1",[month]);
 assert.deepEqual(await pass(),[null,'1+3 listed']);
 assert.deepEqual(await pass(),[null,'0+3 listed']);
});
test('an order to delete a month waits for a second copy that may still arrive in Paris',async()=>{
 const {v,month,file,pass}=await copiedMonth();
 storage.mark(v.paris,file);
 storage.refuse=request=>request.startsWith('PUT ')?{status:503,code:'SlowDown'}:undefined;
 await pass();
 storage.refuse=undefined;
 await v.catalogue.order(v.id,[month],async()=>{},async()=>{});
 assert.deepEqual(await pass(),['copy_on_its_way','1+2 marked']);
 await sql("UPDATE backup_points SET paris_transfer=clock_timestamp()-interval '24 hours' WHERE id=$1",[month]);
 assert.deepEqual(await pass(),[null,'0+0 gone']);
});
test('a month from the previous box is not taken out of Spain while Paris is empty',async()=>{
 const {v,month,file,pass}=await copiedMonth(480),previous=randomUUID();
 await sql('INSERT INTO installations(id,venue_id,public_key,revoked_at,superseded_by) VALUES($1,$2,$3,clock_timestamp(),$4)',[previous,v.id,randomUUID(),v.installation]);
 await sql('UPDATE backup_points SET installation_id=$2 WHERE id=$1',[month,previous]);
 storage.clear(v.paris,file);
 assert.deepEqual(await pass(),[null,'1+1 listed']);
 assert.deepEqual(await pass(),[null,'0+1 listed']);
});
for(const first of [true,false])for(const routine of [false,true])test(`${first?'a first':'a second'} copy lost behind another Paris file is removed seven days after an order given ${routine?'after a clean-up':'at once'}`,async()=>{
 const {v,month,file,pass}=await copiedMonth();
 if(first)await sql('UPDATE backup_points SET paris_month=NULL WHERE id=$1',[month]);
 storage.clear(v.paris,file);storage.put(v.paris,file,8);
 storage.refuse=request=>request.startsWith('PUT ')?{status:503,code:'SlowDown'}:undefined;
 assert.deepEqual(await pass(),['operation_failed','1+1 listed']);
 storage.refuse=undefined;
 if(routine)assert.deepEqual(await pass(),['operation_failed','1+1 listed']);
 await v.catalogue.order(v.id,[month],async()=>{},async()=>{});
 assert.deepEqual(await pass(),[null,'0+0 gone']);
 storage.put(v.paris,file,9);
 assert.deepEqual(await pass(),[null,'0+1 gone']);
 await sql("UPDATE backup_points SET deleted_at=clock_timestamp()-interval '7 days' WHERE id=$1",[month]);
 assert.deepEqual(await pass(),[null,'0+0 gone']);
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
test('a new date for the next check does not make an old pass count again',async()=>{
 const checker=(image:string)=>transaction(db.pool,client=>setVerificationPolicy(client,fixtureTarget,image,true));
 const events:Record<string,(v:Awaited<ReturnType<typeof venue>>,newer:string)=>Promise<unknown>>={
  'a new checker':()=>checker('local.waitron-verifier@sha256:'+'9'.repeat(64)),
  'a retry':async v=>{await sql("UPDATE backup_jobs SET status='failed',attempts=8 WHERE kind='verify' AND venue_id=$1",[v.id]);assert(await retryFailedBackupJobs(db.pool)>=2);},
  'a return to the page':async(v,newer)=>{
   await sql('UPDATE backup_points SET deleting=true WHERE id=$1',[newer]);await sql("UPDATE backup_jobs SET status='completed' WHERE kind='verify' AND target_id=$1",[newer]);
   assert.equal(await v.clean(),'0 backup.no_checked_copy');assert.equal(await v.state(newer),'1+1 listed');
  },
 };
 try{for(const [name,event] of Object.entries(events))for(const days of [9,7.5]){
  const v=await venue(),older=await v.copy(41),newer=await v.copy(40);
  await sql("UPDATE backup_verifications SET checked_at=checked_at-$2*interval '1 day' WHERE point_id=ANY($1::uuid[])",[[older,newer],days]);
  await sql("UPDATE backup_jobs SET available_at=available_at-$2*interval '1 day' WHERE kind='verify' AND venue_id=$1",[v.id,days]);
  if(days===7.5){if(name!=='a return to the page')await event(v,newer);assert.equal(await v.clean(),1,`${name}: a pass ${days} days old counts`);continue;}
  await event(v,newer);
  assert((await sql("SELECT available_at>now()-interval '1 minute' AS fresh FROM backup_jobs WHERE kind='verify' AND target_id=$1",[newer])).rows[0].fresh,name);
  assert.equal(await v.clean(),'0 backup.no_checked_copy',name);assert.equal(await v.state(older,newer),'1+1 listed, 1+1 listed',name);
  await checker(fixtureImage);await v.recheck(newer);assert.equal(await v.clean(),1,name);
 }}finally{await checker(fixtureImage);}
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
 assert.equal((await v.pass()).last_error,'too_many_due');assert.deepEqual(await v.ceiling(),{due:11,allowed:null});
 assert(!(await v.state(...copies)).match(/gone|marked/));
 for(const wrong of [10,12])assert.equal(await allowCleanup(db.pool,v.id,wrong),false);assert.equal(await allowCleanup(db.pool,randomUUID(),11),false);
 assert.equal(await allowCleanup(db.pool,v.id,11),true);assert(( await v.job()).minutes<=0,'the job starts at once');
 copies.push(await v.copy(43));assert.equal(await v.clean(),'0 backup.too_many_due','a twelfth day needs its own answer');assert.deepEqual(await v.ceiling(),{due:12,allowed:null});
 assert.equal(await allowCleanup(db.pool,v.id,12),true);assert.equal(await v.clean(),12);assert.deepEqual(await v.ceiling(),{due:null,allowed:null});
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
test('the worker gives up on a database that says nothing',async t=>{
 const url=new URL(process.env.TEST_DATABASE_URL!),target={host:url.hostname,port:Number(url.port)};let asked=false;
 const relay=createServer(socket=>{
  const real=connect(target);for(const end of [socket,real])end.on('error',()=>{}).on('close',()=>{socket.destroy();real.destroy();});
  socket.on('data',data=>{asked||=data.includes('FROM backup_jobs');real.write(data);});real.on('data',data=>{if(!asked)socket.write(data);});
 });
 await new Promise<void>(done=>relay.listen(0,'127.0.0.1',done));t.after(()=>relay.close());
 url.hostname='127.0.0.1';url.port=String((relay.address() as AddressInfo).port);url.searchParams.set('options','-c search_path='+db.schema);
 const error=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../src/worker-cli.ts',import.meta.url)),'--status'],{timeout:60000,killSignal:'SIGKILL',env:{PATH:process.env.PATH,DATABASE_URL:url.href}}).then(()=>undefined,e=>e);
 assert.equal(asked,true);assert.deepEqual([error?.code,error?.killed],[1,false]);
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
test('a clock over five minutes from the database’s is refused before anything is marked',async t=>{
 const v=await venue();await v.copy(1);
 for(const [minutes,error,state] of [[6,'clock_wrong','1+1 listed'],[-6,'clock_wrong','1+1 listed'],[4,null,'0+0 gone'],[-4,null,'0+0 gone']] as const){
  const old=await v.copy(40);t.mock.timers.enable({apis:['Date'],now:Date.now()+minutes*60000});storage.date=new Date();
  try{assert.equal((await v.pass()).last_error,error,`${minutes} minutes`);}finally{t.mock.timers.reset();}
  assert.equal(await v.state(old),state,`${minutes} minutes`);
 }
});
test('a clean-up job an older worker gave up on starts again',async()=>{
 const v=await venue(),old=await v.copy(40);await v.copy(1);await v.pass();const again=await v.copy(40);
 await sql("UPDATE backup_jobs SET status='failed',attempts=8,last_error='attempts_exhausted' WHERE kind='retention' AND venue_id=$1",[v.id]);
 assert.deepEqual([(await v.pass()).status,await v.state(old,again)],['pending','0+0 gone, 0+0 gone']);
});
test('while a copy is being deleted nobody can fail the kept copy, take over the job and restore the copy',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);let takeover:Promise<string>|undefined,settled=false;
 v.hooks.remove=async()=>{
  v.hooks.remove=undefined;
  takeover=(async()=>{
   await v.failCheck(kept);await sql("UPDATE backup_jobs SET lease_until=now()-interval '1 second' WHERE venue_id=$1 AND kind='retention' AND status='running'",[v.id]);
   await new BackupWorker(db.pool,v.catalogue,async()=>assert.fail('unexpected check'),'cleanup').runOnce();await v.restore(old);return 'restoring';
  })().catch((error:Error)=>error.message).finally(()=>{settled=true;});
  for(let i=0;i<500&&!settled;i++){
   if((await sql("SELECT 1 FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid))>0 AND query LIKE '%backup_locations%'")).rowCount)break;
   await setTimeout(10);
  }
  assert.equal(settled,false,'the kept copy was failed while the other was being deleted');
 };
 assert.equal((await v.pass()).last_error,null);assert.match(await takeover!,/^backup\./);assert.equal(await v.state(old),'0+0 gone');
});
test('a deletion whose database connection drops destroys nothing, and the copy put back meanwhile is really there',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);let meanwhile='';
 v.hooks.remove=async()=>{
  v.hooks.remove=undefined;
  assert.equal((await sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state='idle in transaction' AND application_name=current_setting('application_name') AND pid<>pg_backend_pid()")).rowCount,1);
  await v.failCheck(kept);assert.equal(await v.clean(),'0 backup.no_checked_copy');meanwhile=await v.state(old);
 };
 await assert.rejects(v.catalogue.cleanupOne(v.id));assert.equal(meanwhile,'1+1 listed');assert.equal(await v.state(old),'1+1 listed');
});
for(const [last,left] of [['paris','1+1'],['spain','1+0']] as const)
 test(`a connection that drops after its answer, before storage carries out the deletion in ${last}, stops that deletion too`,async()=>{
  const v=await venue(),old=await v.copy(40),kept=await v.copy(1);let asked!:()=>void,free!:()=>void;
  const reached=new Promise<void>(done=>{asked=done;}),freed=new Promise<void>(done=>{free=done;});
  storage.hold=request=>{if(!request.startsWith('DELETE /'+v[last]+'/'))return undefined;storage.hold=undefined;asked();return freed;};
  const pass=v.pass();await reached;
  assert.equal((await sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state='idle in transaction' AND application_name=current_setting('application_name') AND pid<>pg_backend_pid()")).rowCount,1);
  await v.failCheck(kept);assert.equal(await v.clean(),'0 backup.no_checked_copy');assert.equal(await v.state(old),left+' listed');
  free();const {status,last_error}=await pass;
  assert.equal(await v.state(old),left+' listed');assert.deepEqual([status,last_error],['pending','operation_failed']);
 });
test('a copy left only in the first place goes back on the page when the kept one fails',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);storage.refuse=request=>request.startsWith('DELETE /'+v.spain+'/')?{status:403,code:'AccessDenied'}:undefined;
 assert.equal((await v.pass()).last_error,'storage_refused');assert.equal(await v.state(old),'1+0 marked');
 const client=await db.pool.connect();client.release();assert.equal(client.listenerCount('error'),1,'only the pool still listens');
 await v.failCheck(kept);assert.equal(await v.clean(),'0 backup.no_checked_copy');assert.equal(await v.state(old),'1+0 listed');
});
test('the second look stops when the copy was released, is held by a restore, or is gone already',async()=>{
 const v=await venue(),old=await v.copy(40),kept=await v.copy(1);
 v.betweenLooks(async()=>{await v.failCheck(kept);assert.equal(await v.clean(),'0 backup.no_checked_copy');await v.restore(old);await v.recheck(kept);});
 assert.equal(await v.catalogue.cleanupOne(v.id),null);assert.equal(await v.state(old,kept),'1+1 listed, 1+1 listed');
 const r=await venue(),released=await r.copy(40),good=await r.copy(1);
 r.betweenLooks(async()=>{await r.failCheck(good);assert.equal(await r.clean(),'0 backup.no_checked_copy');await r.recheck(good);});
 assert.equal(await r.catalogue.cleanupOne(r.id),null);assert.equal(await r.state(released),'1+1 listed');
 const w=await venue(),practice=await w.copy(5),mark=(deleting:boolean)=>sql("UPDATE backup_points SET deleting=$2,practice=true,keep_until=now()-interval '1 hour' WHERE id=$1",[practice,deleting]);
 await mark(true);w.betweenLooks(async()=>{await mark(false);await w.restore(practice);await mark(true);});
 assert.equal(await w.catalogue.cleanupOne(w.id),null);assert.equal(await w.state(practice),'1+1 marked');
 const x=await venue(),twice=await x.copy(40);await x.copy(1);x.betweenLooks(()=>x.clean());
 assert.equal(await x.catalogue.cleanupOne(x.id),null);assert.equal(await x.state(twice),'0+0 gone');
});
test('the second look asks both places for the kept file again',async()=>{
 for(const place of ['spain','paris'] as const){
  const v=await venue(),old=await v.copy(40),kept=await v.copy(1);v.betweenLooks(async()=>storage.clear(v[place],'snapshots/'+kept));
  await assert.rejects(v.catalogue.cleanupOne(v.id),/no_checked_copy/);assert.equal(await v.state(old),'1+1 listed');
 }
});
test('a marked copy goes back on the page only when its file stands',async()=>{
 const v=await venue(),done=await v.copy(43),half=await v.copy(42),short=await v.copy(41),whole=await v.copy(40),plain=await v.copy(39);await v.copy(1);let looks=0;
 await assert.rejects(v.catalogue.cleanupOne(v.id,new Date(),async()=>{if(++looks===3)throw Error('stopped');}),/stopped/);assert.equal(await v.state(done),'0+0 marked');
 await sql('UPDATE backup_points SET deleting=true WHERE id=ANY($1::uuid[])',[[half,short,whole]]);
 storage.clear(v.spain,'snapshots/'+half);storage.clear(v.spain,'snapshots/'+short);storage.put(v.spain,'snapshots/'+short,8);await v.failAll();
 storage.refuse=request=>request.includes(short)?{status:503,code:'SlowDown'}:undefined;
 assert.equal((await v.pass()).last_error,'operation_failed');assert.equal(await v.state(done,half,short,whole),'0+0 marked, 0+1 marked, 1+1 marked, 1+1 marked');
 storage.refuse=undefined;storage.log.length=0;assert.equal((await v.pass()).last_error,'no_checked_copy');
 assert.equal(await v.state(done,half,short,whole,plain),'0+0 gone, 0+1 marked, 1+1 marked, 1+1 listed, 1+1 listed');assert(!storage.log.some(x=>x.includes(plain)));
});
test('the allowance falls as days go, so a new day needs its own answer',async()=>{
 const v=await venue();await v.copy(50);for(let i=0;i<11;i++)await v.copy(40+i);const later=await v.copy(29),kept=await v.copy(1);
 assert.equal(await v.clean(),'0 backup.too_many_due');assert.equal(await allowCleanup(db.pool,v.id,11),true);
 storage.refuse=request=>request.startsWith('DELETE')?{status:503,code:'SlowDown'}:undefined;await v.pass();assert.deepEqual(await v.ceiling(),{due:null,allowed:11},'a failed deletion spends nothing');
 storage.refuse=undefined;let looks=0;const stopped=async()=>{if(++looks===3)throw Error('stopped');};
 await assert.rejects(v.catalogue.cleanupOne(v.id,new Date(),stopped),/stopped/);assert.deepEqual(await v.ceiling(),{due:null,allowed:11},'nor does a stopped one');
 await v.catalogue.cleanupOne(v.id);assert.deepEqual(await v.ceiling(),{due:null,allowed:11},'the oldest day has another copy');
 looks=0;await assert.rejects(v.catalogue.cleanupOne(v.id,new Date(),stopped),/stopped/);
 await v.failAll();assert.equal(await v.clean(),'0 backup.no_checked_copy');assert.deepEqual(await v.ceiling(),{due:null,allowed:null},'a copy found gone spends it too');
 await v.recheck(kept);await sql('UPDATE backup_points SET captured_at=$2 WHERE id=$1',[later,ago(31)]);await sql('UPDATE backup_captures SET created_at=$2 WHERE id=$1',[later,ago(31)]);
 assert.equal(await v.clean(),'0 backup.too_many_due');assert.equal(await v.state(later),'1+1 listed');
 const w=await venue();for(let i=0;i<12;i++)await w.copy(40+i);await w.copy(1);await w.clean();await allowCleanup(db.pool,w.id,12);
 await w.catalogue.cleanupOne(w.id);assert.deepEqual(await w.ceiling(),{due:null,allowed:11});
});
test('the search for a kept copy stops after twenty seconds, with nothing marked',async t=>{
 const v=await venue(),old=await v.copy(40);for(let i=1;i<=8;i++)await v.copy(i,{arrived:false});
 const now=Date.now.bind(Date);let waited=0,looks=0;t.mock.method(Date,'now',()=>now()+waited);v.hooks.look=()=>{looks++;waited+=6000;};
 assert.equal((await v.pass()).last_error,'operation_failed');assert.equal(looks,4);assert.equal(await v.state(old),'1+1 listed');
 const w=await venue(),marked:string[]=[];for(let i=0;i<6;i++)marked.push(await w.copy(40+i,{checked:false}));await w.copy(1,{checked:false});await sql('UPDATE backup_points SET deleting=true WHERE id=ANY($1::uuid[])',[marked]);
 w.hooks.look=v.hooks.look;for(const left of [2,0]){assert.equal(await w.clean(),'0 backup.no_checked_copy');assert.equal((await w.state(...marked)).match(/marked/g)?.length??0,left,'copies go back a few at a time');}
});
test('a version that goes while its copying state is asked holds up only its own copy',async()=>{
 const v=await venue(),old=await v.copy(50),next=await v.copy(40);await v.copy(1);
 storage.refuse=request=>request.startsWith('HEAD ')&&request.includes(old)?{status:404,code:'NoSuchVersion'}:undefined;
 assert.equal((await v.pass()).last_error,'copy_state_unknown');assert.equal(await v.state(old,next),'1+1 marked, 0+0 gone');
});
