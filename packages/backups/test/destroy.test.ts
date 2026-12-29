import assert from 'node:assert/strict';
import {after,afterEach,before,beforeEach,test} from 'node:test';
import {setTimeout} from 'node:timers/promises';
import {cleanupObjects,workerObjects} from '../src/worker-config.ts';
import {twoPlaces} from './fixtures/two-places.ts';
let storage:Awaited<ReturnType<typeof twoPlaces>>,opened:{close():void}[]=[];
const spain='venue-spain',paris='venue-paris',other='venue-other',copy='snapshots/one';
before(async()=>{storage=await twoPlaces();});
after(async()=>{await storage?.close();});
beforeEach(()=>{for(const b of [spain,paris,other])for(const k of [copy,'snapshots/one-more','incoming/one'])storage.clear(b,k);storage.rule(spain,paris);storage.log.length=0;});
afterEach(()=>{storage.refuse=storage.onHead=storage.date=undefined;storage.pageSize=1000;storage.delay=0;for(const x of opened.splice(0))x.close();});
const settings=()=>({CLOUD_BACKUP_ENDPOINT:storage.endpoint,CLOUD_BACKUP_REGION:'eu-south-2',CLOUD_BACKUP_ACCESS_KEY:'a',CLOUD_BACKUP_SECRET_KEY:'b',
 CLOUD_BACKUP_SECOND_ENDPOINT:storage.endpoint,CLOUD_BACKUP_SECOND_REGION:'eu-west-3'});
function open(changed:Record<string,string|undefined>={}){
 const env={...settings(),...changed},factory=cleanupObjects(env,storage.ca);opened.push(factory);
 return factory.objects({endpoint:storage.endpoint,bucket:spain,region:env.CLOUD_BACKUP_REGION!});
}
const stored=()=>({spain:storage.count(spain,copy),paris:storage.count(paris,copy)});
const both=(state:string|undefined='COMPLETED')=>{storage.put(spain,copy,7,state);storage.put(paris,copy,7);};
const deletes=()=>storage.log.filter(x=>x.startsWith('DELETE'));

test('every version of one copy is destroyed in Paris first and then in Spain',async()=>{
 both();both('FAILED');storage.mark(spain,copy);storage.mark(paris,copy);storage.put(spain,'snapshots/one-more',7,'COMPLETED');storage.put(paris,'snapshots/one-more',7);storage.pageSize=1;
 await open().remove(copy);
 assert.deepEqual(stored(),{spain:0,paris:0});
 assert.deepEqual(deletes().map(x=>x.split('/')[1]),[paris,paris,paris,spain,spain,spain]);
 assert.equal(storage.count(spain,'snapshots/one-more')+storage.count(paris,'snapshots/one-more'),2,'a longer name is another copy');
});
test('each single deletion asks first whether the copies are still held, and a no or a late answer stops the rest',async t=>{
 for(const [no,left] of [[1,{spain:2,paris:2}],[2,{spain:2,paris:1}],[3,{spain:2,paris:0}],[4,{spain:1,paris:0}]] as const){
  for(const place of [spain,paris])storage.clear(place,copy);both();both();let asked=0;
  await assert.rejects(open().remove(copy,undefined,async()=>{if(++asked===no)throw Error('lost');}),/lost/);assert.deepEqual(stored(),left);
 }
 for(const place of [spain,paris])storage.clear(place,copy);both();
 const real=AbortSignal.timeout.bind(AbortSignal);t.mock.method(AbortSignal,'timeout',(ms:number)=>real(ms/100));
 await assert.rejects(open().remove(copy,undefined,()=>setTimeout(400)),{name:'AbortError'});assert.deepEqual(stored(),{spain:1,paris:1});
});
test('a signal that aborts after a good answer stops that deletion and the rest',async()=>{
 both();both();const stop=new AbortController();let asked=0;
 await assert.rejects(open().remove(copy,{signal:stop.signal},async()=>{if(++asked===2)stop.abort();}),{name:'AbortError'});assert.deepEqual(stored(),{spain:2,paris:1});
});
for(const [state,reason] of [['PENDING',/copy_on_its_way/],['REPLICA',/copy_state_unknown/],['NEW-WORD',/copy_state_unknown/],[undefined,/copy_state_unknown/]] as const)
 test(`a version whose copying state is ${state??'missing'} waits, with the rest of its copy`,async()=>{
  both();storage.put(spain,copy,7,state);
  await assert.rejects(open().remove(copy),reason);assert.deepEqual(stored(),{spain:2,paris:1});assert.deepEqual(deletes(),[]);
 });
test('a version gone when its copying state is asked is unknown, and any other refusal stays itself',async()=>{
 both();for(const [status,reason] of [[404,/copy_state_unknown/],[403,(e:{$metadata:{httpStatusCode:number}})=>e.$metadata.httpStatusCode===403]] as const){
  storage.refuse=request=>request.startsWith('HEAD')?{status,code:'Refused'}:undefined;await assert.rejects(open().remove(copy),reason);
 }
 assert.deepEqual(stored(),{spain:1,paris:1});assert.deepEqual(deletes(),[]);
});
test('one look and one removal each end after their own limit, however many requests answer in time',async t=>{
 // A tenth of the real limits: 1 second a request, 2 seconds in all.
 const real=AbortSignal.timeout.bind(AbortSignal);t.mock.method(AbortSignal,'timeout',(ms:number)=>real(ms/10));
 for(let i=0;i<12;i++)both();storage.pageSize=1;storage.delay=300;
 for(const work of [()=>open().look(copy),()=>open().remove(copy)]){const started=Date.now();await assert.rejects(work,{name:'AbortError'});assert(Date.now()-started<4000);}
 assert.deepEqual(stored(),{spain:12,paris:12});
});
test('a version stored in Spain after the question is left there, and the copy is not gone',async()=>{
 both();storage.onHead=()=>{storage.put(spain,copy,9,'PENDING');};
 await assert.rejects(open().remove(copy),/copy_still_stored/);assert.deepEqual(stored(),{spain:1,paris:0});
 await assert.rejects(open().remove(copy),/copy_on_its_way/);assert.deepEqual(stored(),{spain:1,paris:0});
});
test('a file that arrives in Paris during the pass keeps Spain whole',async()=>{
 both();let refused=false;
 storage.refuse=request=>{if(request.startsWith('DELETE /'+paris)&&!refused){refused=true;storage.put(paris,copy,7);}return undefined;};
 await assert.rejects(open().remove(copy),/copy_still_stored/);assert.deepEqual(stored(),{spain:1,paris:1});
});
test('a stop between the two places leaves the copy in Spain, and the next pass finishes',async()=>{
 both();storage.refuse=request=>request.startsWith('DELETE /'+spain)?{status:503,code:'SlowDown'}:undefined;
 await assert.rejects(open().remove(copy));assert.deepEqual(stored(),{spain:1,paris:0});
 storage.refuse=undefined;await open().remove(copy);assert.deepEqual(stored(),{spain:0,paris:0});
});
for(const [name,arrange,changed] of [
 ['no copy rule',()=>storage.rule(spain),{}],
 ['a rule that is off',()=>storage.rule(spain,paris,{enabled:false}),{}],
 ['a rule for other files',()=>storage.rule(spain,paris,{prefix:'streams/'}),{}],
 ['a rule for only some copies',()=>storage.rule(spain,paris,{prefix:'snapshots/a'}),{}],
 ['no second address',()=>{},{CLOUD_BACKUP_SECOND_ENDPOINT:undefined}],
 ['no second region',()=>{},{CLOUD_BACKUP_SECOND_REGION:''}],
 ['a second address that is not safe',()=>{},{CLOUD_BACKUP_SECOND_ENDPOINT:'http://localhost'}],
 ['the first region named twice',()=>{},{CLOUD_BACKUP_SECOND_REGION:'eu-south-2'}],
] as [string,()=>void,Record<string,string|undefined>][])test(`${name}: nothing is destroyed`,async()=>{
 both();arrange();const objects=open(changed);
 await assert.rejects(objects.look(copy),/second_place_unknown|ReplicationConfigurationNotFound/);
 await assert.rejects(objects.remove(copy),/second_place_unknown|ReplicationConfigurationNotFound/);
 assert.deepEqual(stored(),{spain:1,paris:1});assert.deepEqual(deletes(),[]);
});
test('looking reads both places',async()=>{
 both();storage.mark(paris,copy);
 const {main,second}=await open().look(copy);
 assert.deepEqual([main,second].map(x=>x?.map(({latest,marker,size})=>({latest,marker,size}))),
  [[{latest:true,marker:false,size:7}],[{latest:false,marker:false,size:7},{latest:true,marker:true,size:0}]]);
});
test('an uploaded original goes for good without asking about Paris',async()=>{
 storage.put(spain,'incoming/one',7);storage.put(spain,'incoming/one',7);storage.rule(spain);
 await open().remove('incoming/one');assert.equal(storage.count(spain,'incoming/one'),0);
 assert(storage.log.every(x=>!x.includes(paris)&&!x.includes('replication')));
});
for(const minutes of [-6,6])test(`a clock ${minutes} minutes from Amazon’s stops everything`,async()=>{
 both();storage.put(spain,'incoming/one',7);storage.date=new Date(Date.now()+minutes*60000);
 for(const attempt of [()=>open().look(copy),()=>open().remove(copy),()=>open().remove('incoming/one')])await assert.rejects(attempt,/clock_wrong/);
 assert.deepEqual(stored(),{spain:1,paris:1});assert.deepEqual(deletes(),[]);
});
test('four minutes apart is close enough',async()=>{
 both();storage.date=new Date(Date.now()+4*60000);await open().remove(copy);assert.deepEqual(stored(),{spain:0,paris:0});
});
test('the local stand-in storage has one place, and the account server destroys nothing for good',async()=>{
 both(undefined);const local=open({CLOUD_BACKUP_REGION:'local',CLOUD_BACKUP_SECOND_ENDPOINT:undefined,CLOUD_BACKUP_SECOND_REGION:undefined});
 assert.equal((await local.look(copy)).second,null);await local.remove(copy);assert.deepEqual(stored(),{spain:0,paris:1});
 both();const factory=workerObjects(settings(),storage.ca);opened.push(factory);const account=factory.objects({endpoint:storage.endpoint,bucket:spain,region:'eu-south-2'});
 await assert.rejects(account.look(copy),/second_place_unknown/);await account.remove(copy);
 assert(deletes().at(-1)?.endsWith('?x-id=DeleteObject'));assert.equal(storage.count(spain,copy),2,'an ordinary delete keeps the file as an old version');
});

test('weekly cleanup leaves the confirmed Paris month alone without a replication status',async()=>{
 storage.put(spain,copy,7);
 storage.put(paris,copy,7);
 await open().remove(copy,{weekly:true});
 assert.deepEqual(stored(),{spain:0,paris:1});
});

test('a monthly transfer uses a conditional cold copy and recovers its receipt after a lost reply',async()=>{
 storage.put(spain,copy,7);
 const expected={digest:'ab'.repeat(32),size:7};
 const worker=open();
 assert.deepEqual(await worker.copyMonthly(copy),expected);
 assert.deepEqual(await worker.copyMonthly(copy),expected);
 assert.deepEqual(stored(),{spain:1,paris:1});
});

test('explicit removal of a weekly snapshot destroys both regions without waiting for automatic replication',async()=>{
 storage.put(spain,copy,7);
 storage.put(paris,copy,7);
 await open().remove(copy,{weekly:true,removeMonthly:true});
 assert.deepEqual(stored(),{spain:0,paris:0});
});

test('the daily filter still reports an unmarked Spanish snapshot missing in Paris',async()=>{
 storage.rule(spain,paris,{schedule:'daily'});
 storage.put(spain,copy,7);
 const found=await open().look(copy);
 assert.equal(found.main.length,1);
 assert.deepEqual(found.second,[]);
 await assert.rejects(open().remove(copy),/copy_state_unknown/);
 storage.rule(spain,paris,{schedule:'other'});
 await assert.rejects(open().look(copy),/second_place_unknown/);
});

test('a refused monthly copy distinguishes an absent source from a denied grant',async()=>{
 storage.refuse=request=>request.startsWith('PUT ')?{status:403,code:'AccessDenied'}:undefined;
 const worker=open();
 await assert.rejects(worker.copyMonthly(copy),{name:'NoSuchKey'});
 storage.put(spain,copy,7);
 await assert.rejects(worker.copyMonthly(copy),{name:'AccessDenied'});
});

test('reading an uncertain Paris receipt never sends another copy',async()=>{
 storage.put(paris,copy,7);
 const worker=open();
 assert.deepEqual(await worker.monthlyReceipt(copy),{digest:'ab'.repeat(32),size:7});
 assert.equal(storage.log.filter(line=>line.startsWith('PUT ')).length,0);
});

test('a refused copy and a lost receipt are different even when both answer 403',async()=>{
 storage.put(spain,copy,7);
 const worker=open();
 for(const method of ['PUT','HEAD']){
  storage.refuse=request=>request.startsWith(method+' ')?{status:403,code:'AccessDenied'}:undefined;
  await assert.rejects(worker.copyMonthly(copy),(error:{copyRefused?:boolean})=>!!error.copyRefused===(method==='PUT'));
 }
 assert.equal(stored().paris,1);
});

test('a refused copy stays refused when looking for its source also fails',async()=>{
 storage.refuse=request=>request.startsWith('PUT ')?{status:403,code:'AccessDenied'}:
  request.includes('versions')?{status:503,code:'SlowDown'}:undefined;
 await assert.rejects(open().copyMonthly(copy),{copyRefused:true});
});

test('only the selected snapshot is staged from the second place',async()=>{
 both();storage.put(paris,'snapshots/one-more',11);
 const worker=open();
 await assert.rejects(worker.stageMonth('incoming/one'),/second_place_unknown/);
 const source=await worker.stageMonth(copy);
 try{assert.equal(source.receipt.size,7);}finally{await source.dispose();}
 assert.deepEqual(storage.log.filter(r=>r.includes('/snapshots/')).map(r=>r.split('?')[0]),['GET /venue-paris/snapshots/one']);
});
