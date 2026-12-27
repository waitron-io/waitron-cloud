import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BackupController} from '../src/backup-controller.ts';
import {validBackupPage} from '../src/backup-types.ts';
import type {ApiResult} from '../src/api.ts';
const venue='12345678-1234-4234-8234-123456789abc',other='22345678-1234-4234-8234-123456789abc';
const point={id:venue,capturedAt:'2026-01-01T12:00:00.000Z',expiresAt:'2026-01-31T12:00:00.000Z',retention:'daily',verification:'verified',protection:'fallback'};
const continuous={recoverableAt:'2026-01-02T12:00:00.000Z',checkedAt:'2026-01-02T12:00:30.000Z',sourceNodeId:other};
const page={venueId:venue,points:[point],nextCursor:'next',defaultPointId:venue,continuousRecovery:continuous};
test('catalogue validates bounded public metadata and refuses malformed success responses',()=>{
 assert.equal(validBackupPage(page),true);
 assert.equal(validBackupPage({...page,exportAvailable:true}),true);
 assert.equal(validBackupPage({...page,exportAvailable:true,exitDownloadAvailable:true}),true);
 assert.equal(validBackupPage({...page,exportAvailable:'true'}),false);
 assert.equal(validBackupPage({...page,deletionAvailable:true}),true);
 for(const deletionAvailable of [false,'true',1])assert.equal(validBackupPage({...page,deletionAvailable}),false);
 for(const patch of [{points:Array(401).fill(point)},{points:[{...point,verification:'uploaded'}]},{points:[{...point,expiresAt:'bad'}]},{venueId:'bad'},
  {continuousRecovery:{...continuous,checkedAt:'bad'}},{continuousRecovery:{...continuous,sourceNodeId:'bad'}},{continuousRecovery:{...continuous,bucket:'secret'}}])assert.equal(validBackupPage({...page,...patch}),false);
 assert.equal(validBackupPage({...page,continuousRecovery:null}),true);
 assert.equal(validBackupPage({...page,readerCredentials:{accessKeyId:'secret'}}),false);
});
test('catalogue accepts an optional exit recovery window with canonical dates',()=>{
 const exitRecovery={effectiveEndAt:'2026-01-01T12:00:00.000Z',deadlineAt:'2026-04-01T12:00:00.000Z',expired:false};
 assert.equal(validBackupPage({...page,exitDownloadAvailable:true,exitRecovery}),true);
 assert.equal(validBackupPage({...page,exitRecovery:{...exitRecovery,expired:true}}),true);
 assert.equal(validBackupPage({...page,exitRecovery:null}),false);
 assert.equal(validBackupPage({...page,exitRecovery:[]}),false);
 for(const patch of [{effectiveEndAt:'2026-01-01'},{deadlineAt:'bad'},{expired:'false'},{objectKey:'private'}])
  assert.equal(validBackupPage({...page,exitRecovery:{...exitRecovery,...patch}}),false);
});
test('changing account or venue fences delayed catalogue replies and clears private data',async()=>{
 let finish!:(result:ApiResult<unknown>)=>void;
 const c=new BackupController(()=>{},<T>()=>new Promise<ApiResult<T>>(r=>{finish=r as typeof finish;}));c.account('owner');const loading=c.open(venue);c.close();finish({ok:true,value:page});await loading;assert.equal(c.page,undefined);
 const first=c.open(venue);c.account('different');finish({ok:true,value:page});await first;assert.equal(c.venueId,undefined);assert.equal(c.page,undefined);
 const second=c.open(other);finish({ok:true,value:page});await second;assert.equal(c.page,undefined);assert.equal(c.error,'unavailable');
});
test('ended downloads are remembered until a later answer or another venue',async()=>{
 const exitRecovery={effectiveEndAt:'2026-01-01T12:00:00.000Z',deadlineAt:'2026-04-01T12:00:00.000Z',expired:true};
 let reply:Record<string,unknown>|undefined={...page,exitRecovery};
 const c=new BackupController(()=>{},async<T>():Promise<ApiResult<T>>=>reply?{ok:true,value:reply as T}:{ok:false,status:503,code:'temporarily_unavailable',retryAfterMs:0},'restaurant');
 c.account('owner');await c.open(venue);assert.equal(c.downloadsEnded,true);
 reply=undefined;await c.load();assert.equal(c.page,undefined);assert.equal(c.downloadsEnded,true);
 reply=page;await c.load();assert.equal(c.downloadsEnded,false);
 reply={...page,exitRecovery};await c.load();assert.equal(c.downloadsEnded,true);
 reply=undefined;await c.open(other);assert.equal(c.downloadsEnded,false);
});
test('a refresh replaces the page; failures retain it and Retry-After survives reopening',async()=>{
 const calls:unknown[]=[];let mode='first';
 const c=new BackupController(()=>{},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{calls.push({path,body});return mode==='limited'?{ok:false,status:429,code:'rate_limited',retryAfterMs:60000}:mode==='failed'?{ok:false,status:503,code:'temporarily_unavailable',retryAfterMs:0}:{ok:true,value:(mode==='first'?page:{...page,points:[{...point,id:other}],nextCursor:null}) as T};});
 c.account('owner');await c.open(venue);assert.equal(c.selectedSource,'continuous');assert.equal(c.selected,venue);c.select('not-offered');assert.equal(c.selectedSource,'continuous');
 c.select(venue);assert.equal(c.selectedSource,'snapshot');
 mode='failed';await c.load();assert.equal(c.page?.points[0]?.id,venue);assert.equal(c.error,'unavailable');
 mode='second';await c.load();assert.equal(c.page?.points.length,1);assert.equal(c.page?.points[0]?.id,other);assert.equal(c.selectedSource,'snapshot');assert.deepEqual(calls.at(-1),{path:'/backups/list',body:{venueId:venue}});
 mode='limited';await c.load();assert.equal(c.error,'limited');c.close();await c.open(venue);assert.equal(calls.length,4);assert(c.waiting>0);
});

for(const {name,points,defaultPointId,expected} of [
 {name:'the new answer’s default',points:[{...point,id:other},point],defaultPointId:other,expected:venue},
 {name:'a new default',points:[{...point,id:other},{...point,id:'32345678-1234-4234-8234-123456789abc'}],defaultPointId:'32345678-1234-4234-8234-123456789abc',expected:'32345678-1234-4234-8234-123456789abc'},
 {name:'the first point without a default',points:[{...point,id:other}],defaultPointId:null,expected:other},
])test(`a refresh keeps a snapshot choice over ${name}`,async()=>{
 let refreshed=false;
 const c=new BackupController(()=>{},async<T>():Promise<ApiResult<T>>=>({ok:true,value:(refreshed?{...page,points,defaultPointId,nextCursor:null}:page) as T}));
 c.account('owner');await c.open(venue);assert.equal(c.selectedSource,'continuous');c.select(venue);
 refreshed=true;await c.load();
 assert.equal(c.selectedSource,'snapshot');assert.equal(c.selected,expected);assert.ok(c.page?.points.some(p=>p.id===c.selected));
});

for(const stream of [continuous,null])test(`an empty refresh clears a snapshot choice with ${stream?'continuous recovery':'no continuous recovery'}`,async()=>{
 let refreshed=false;
 const c=new BackupController(()=>{},async<T>():Promise<ApiResult<T>>=>({ok:true,value:(refreshed?{...page,points:[],defaultPointId:null,nextCursor:null,continuousRecovery:stream}:page) as T}));
 c.account('owner');await c.open(venue);c.select(venue);refreshed=true;await c.load();
 assert.equal(c.selected,undefined);assert.equal(c.selectedSource,stream?'continuous':undefined);
});

for(const status of [401,403])test(`a ${status} refresh response clears the catalogue and both choices`,async()=>{
 let refreshed=false;
 const c=new BackupController(()=>{},async<T>():Promise<ApiResult<T>>=>refreshed?{ok:false,status,code:'forbidden',retryAfterMs:0}:{ok:true,value:page as T});
 c.account('owner');await c.open(venue);c.select(venue);refreshed=true;await c.load();
 assert.equal(c.page,undefined);assert.equal(c.selected,undefined);assert.equal(c.selectedSource,undefined);assert.equal(c.error,status===401?'pairSession':'forbidden');
});
test('a stale continuous source falls back to the default verified snapshot on reload',async()=>{
 let fresh=true;
 const c=new BackupController(()=>{},async<T>():Promise<ApiResult<T>>=>({ok:true,value:{...page,continuousRecovery:fresh?continuous:null} as T}));
 c.account('owner');await c.open(venue);assert.equal(c.selectedSource,'continuous');fresh=false;await c.load();assert.equal(c.selectedSource,'snapshot');assert.equal(c.selected,venue);
});

for(const [status,cause] of [[408,'Interrupted'],[413,'Size'],[415,'Format']] as const)test(`backup list body refusal ${status} retains the page`,async()=>{
 const calls:{path:string;body?:Record<string,unknown>}[]=[];
 const c=new BackupController(()=>{},async<T>(path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
  calls.push({path,body});return {ok:false,status,code:'invalid_input',retryAfterMs:0};
 });
 c.account('owner');c.venueId=venue;c.page=page as NonNullable<typeof c.page>;await c.load();
 assert.equal(c.error,`snapshotsRequest${cause}`);assert.equal(c.pending,false);assert.equal(c.page,page);
 assert.deepEqual(calls,[{path:'/backups/list',body:{venueId:venue}}]);
});

test('owners can export every listed result without raw database access',()=>{
 const c=new BackupController(()=>{});
 c.selected=venue;
 for(const verification of ['pending','failed','verified'] as const){
  c.page={venueId:venue,points:[{...point,retention:'daily',protection:null,verification}],nextCursor:null,defaultPointId:null,continuousRecovery:null,exportAvailable:true};
  assert.equal(c.canDownload('download'),true);
  assert.equal(c.canDownload('download-database'),false);
  c.page.exitDownloadAvailable=true;
  assert.equal(c.canDownload('download-database'),verification==='verified');
  assert.equal(c.canDownload('download-manifest'),verification==='verified');
  delete c.page.exportAvailable;
  assert.equal(c.canDownload('download-manifest'),false);
  assert.equal(c.canDownload('download'),false);
 }
});

test('practice copies require an explicit choice and only offer the encrypted backup',async()=>{
 const practice={...point,practiceUntil:point.expiresAt,protection:null};
 let value:Record<string,unknown>={...page,continuousRecovery:null,defaultPointId:null,points:[practice],exportAvailable:true,exitDownloadAvailable:true};
 assert.equal(validBackupPage(value),true);
 assert.equal(validBackupPage({...value,points:[{...practice,practiceUntil:'bad'}]}),false);
 const c=new BackupController(()=>{},async<T>()=>({ok:true,value:value as T}));
 c.account('owner');
 await c.open(venue);
 assert.equal(c.selected,undefined);
 assert.equal(c.canDownload('download'),false);
 c.select(venue);
 assert.equal(c.canDownload('download'),true);
 assert.equal(c.canDownload('download-database'),false);
 assert.equal(c.canDownload('download-manifest'),false);
 value={...value,points:[practice,{...point,id:other}]};
 await c.open(venue);
 assert.equal(c.selected,other);
});

test('restaurant browsing lists every file in one answer without choosing a recovery point',async()=>{
 const practice={...point,id:other,practiceUntil:point.expiresAt};
 const older={...point,id:'32345678-1234-4234-8234-123456789abc',capturedAt:'2025-12-31T12:00:00.000Z'};
 const replies=[{points:[point,practice,older],nextCursor:null},{points:[point],nextCursor:null}];
 const calls:unknown[]=[];
 const c=new BackupController(()=>{},async<T>(_path:string,body?:Record<string,unknown>):Promise<ApiResult<T>>=>{
  calls.push(body);return {ok:true,value:{...page,exitDownloadAvailable:true,exportAvailable:true,defaultPointId:older.id,...replies.shift()} as T};
 },'restaurant');
 c.account('owner');await c.open(venue);
 assert.equal(c.selected,undefined);
 assert.equal(c.selectedSource,undefined);
 assert.equal(c.canDownload('download-database',point.id),true);
 assert.equal(c.canDownload('download-database',practice.id),false);
 assert.equal(c.canDownload('download',practice.id),true);
 assert.equal(c.canDownload('download',older.id),true);
 assert.deepEqual(c.page?.points,[point,practice,older]);
 assert.deepEqual(calls,[{venueId:venue}]);
 assert.equal(c.selected,undefined);
 c.select(older.id);assert.equal(c.selected,older.id);
 await c.load();
 assert.deepEqual(c.page?.points,[point]);
 assert.equal(c.selected,undefined);
});

test('a restaurant refresh clears the chosen file even when the new list is unavailable',async()=>{
 let available=true;
 const c=new BackupController(()=>{},async<T>():Promise<ApiResult<T>>=>available
  ?{ok:true,value:{...page,exportAvailable:true} as T}
  :{ok:false,status:503,code:'unavailable',retryAfterMs:0},'restaurant');
 c.account('owner');await c.open(venue);c.select(point.id);
 assert.equal(c.canDownload('download'),true);
 available=false;await c.load();
 assert.equal(c.error,'unavailable');
 assert.equal(c.canDownload('download'),false);
 assert.equal(c.selected,undefined);
 assert.equal(c.page,undefined);
});
