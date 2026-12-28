import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,before,beforeEach,test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {login} from '@waitron-cloud/identity';
import {createLeaseIssuer,transaction} from '@waitron-cloud/registration';
import {anotherCopy,recoveryFixture} from '../../backups/test/fixtures/recovery-v2.ts';
import {openProofWindow} from '../../registration/test/fixtures/action-proof.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {createAccountApp} from '../src/app.ts';
import {database} from './fixtures.ts';
type Fixture=Awaited<ReturnType<typeof recoveryFixture>>;
const bindings={incoming:{socket:{remoteAddress:'192.0.2.1'}}} as HttpBindings,origin='https://cloud.example.test';
let db:Awaited<ReturnType<typeof database>>,stageRoot:string;
before(async()=>{db=await database();stageRoot=await mkdtemp(join(tmpdir(),'backup-deletion-'));});
after(async()=>{await db?.close();if(stageRoot)await rm(stageRoot,{recursive:true,force:true});});
beforeEach(()=>resetSchema(db.pool));
const sql=(query:string,values:unknown[]=[])=>db.pool.query(query,values);
/** The production server as this owner's browser reaches it. Storage is never opened. */
function browser(f:Fixture,session=f.session,storage=true,ownerDeletion?:boolean){
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,exitRanges:{stageRoot,enabled:true},
  config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
  leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),
  ...(storage?{captures:{vault:f.vault,...(ownerDeletion===undefined?{}:{ownerDeletion}),objects:()=>assert.fail('unexpected storage access'),async grant(){throw Error('unexpected grant');}}}:{})});
 const headers={origin,'content-type':'application/json',cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken};
 const send=async(path:string,body?:unknown,more:Record<string,string>={})=>app.request(origin+path,{method:body===undefined?'GET':'POST',headers:{...headers,...more},...(body===undefined?{}:{body:JSON.stringify(body)})},bindings);
 const remove=(pointIds:unknown,more?:Record<string,string>)=>send('/api/account/backups/delete',{venueId:f.installed.venueId,pointIds},more);
 return {send,remove,async list(cursor?:string){
  const response=await send('/api/account/backups/list',{venueId:f.installed.venueId,...(cursor?{cursor}:{})});assert.equal(response.status,200);return response.json();
 }};
}
const answer=async(response:Response)=>[response.status,response.status===204?await response.text():(await response.json()).error];
const history=async()=>(await sql("SELECT organisation_id,venue_id,actor_kind,actor_id,subject_kind,subject_id FROM security_audit_events WHERE event_type='backup.deleted' ORDER BY subject_id")).rows;
const emails=async()=>(await sql("SELECT * FROM email_outbox WHERE kind='backups_deleted' ORDER BY created_at")).rows.map(row=>db.outbox.open(row) as unknown as Record<string,unknown>);
async function nothingHappened(message:string){
 assert.equal((await sql('SELECT 1 FROM backup_points WHERE ordered_at IS NOT NULL OR deleting')).rowCount,0,message);
 assert.deepEqual([await history(),await emails()],[[],[]],message);
}
const goLive=(f:Fixture)=>sql("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1",[f.installed.venueId]);
const provedAgo=(f:Fixture,seconds:number)=>sql("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-$2*interval '1 second' WHERE account_id=$1",[f.owner.accountId,seconds]);
async function manyCopies(f:Fixture,count:number){
 const ids=Array.from({length:count},()=>randomUUID() as string);
 await sql('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) SELECT id,$2,$3,1 FROM unnest($1::uuid[]) id',[ids,f.installed.venueId,f.installed.installationId]);
 await sql(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules)
  SELECT id,$2,$3,1,'snapshot','snapshots/'||id,repeat('a',64),100,clock_timestamp()-n*interval '1 hour','daily',$4,'{}' FROM unnest($1::uuid[]) WITH ORDINALITY copy(id,n)`,[ids,f.installed.venueId,f.installed.installationId,randomUUID()]);
 return ids;
}

for(const live of [false,true])test(`the owner of a ${live?'live':'practice'} restaurant deletes copies: they stay on the list as Deleting, with one history line each and one email`,async()=>{
 const f=await recoveryFixture(db),{venueId}=f.installed,older=await anotherCopy(db.pool,f,{capturedAt:new Date(Date.now()-86400000).toISOString()});
 await sql("UPDATE venues SET display_name='Café Sol' WHERE id=$1",[venueId]);if(live)await goLive(f);
 const web=browser(f),before=await web.list();
 assert.deepEqual(before.points.map((p:object)=>'deleting' in p),[false,false]);if(!live)assert.equal(before.defaultPointId,f.point.id);
 assert.deepEqual(await answer(await web.remove([f.point.id])),[204,'']);
 assert.equal((await web.remove([f.point.id])).status,204);
 const line=(id:string)=>({organisation_id:f.owner.organisationId,venue_id:venueId,actor_kind:'account',actor_id:f.owner.accountId,subject_kind:'backup',subject_id:id});
 assert.deepEqual(await history(),[line(f.point.id)]);
 const page=await web.list();
 assert.deepEqual(page.points.map((p:{id:string;deleting?:true})=>[p.id,p.deleting]),[[f.point.id,true],[older.id,undefined]]);
 assert.deepEqual(page.points[0].protection,null);assert.notEqual(page.defaultPointId,f.point.id);if(!live)assert.equal(page.defaultPointId,older.id);
 assert.equal((await web.remove([f.point.id,older.id])).status,204);
 assert.deepEqual(await history(),[f.point.id,older.id].sort().map(line));
 const told=await emails();
 assert.deepEqual(told.map(({venueId,venueName,count,noneLeft})=>({venueId,venueName,count,noneLeft})),[
  {venueId,venueName:'Café Sol',count:1,noneLeft:live},{venueId,venueName:'Café Sol',count:1,noneLeft:true}]);
 assert.equal((await web.list()).defaultPointId,null);
});

test('only the owner of the restaurant may delete, with a check made in this session in the last ten minutes',async()=>{
 const f=await recoveryFixture(db),other=await recoveryFixture(db),web=browser(f),ids=[f.point.id];
 const refused=async(name:string,status:number,error:string,response:Promise<Response>)=>{assert.deepEqual(await answer(await response),[status,error],name);await nothingHappened(name);};
 await refused('another business',403,'permission_denied',browser(f,other.session).remove(ids));
 await sql('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
 await refused('not an owner',403,'permission_denied',web.remove(ids));
 await sql('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.owner.accountId]);
 await provedAgo(f,601);await refused('over ten minutes old',403,'proof_required',web.remove(ids));
 await sql('UPDATE cloud_sessions SET action_proved_at=NULL WHERE account_id=$1',[f.owner.accountId]);await refused('no check',403,'proof_required',web.remove(ids));
 await openProofWindow(db.pool,f.session.token);
 const {rows:[{email}]}=await sql('SELECT email FROM cloud_credentials WHERE account_id=$1',[f.owner.accountId]);
 const second=await transaction(db.pool,client=>login(client,{email,password:'a long enough recovery password'}));
 await refused('a check made in another session',403,'proof_required',browser(f,second).remove(ids));
 const keys=(await sql('DELETE FROM cloud_passkeys WHERE account_id=$1 RETURNING *',[f.owner.accountId])).rows[0];
 await refused('no method',403,'enrollment_required',web.remove(ids));
 await sql("INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up) VALUES($1,$2,$3,$4,0,'multiDevice',true)",[keys.id,keys.account_id,keys.credential_id,keys.public_key]);
 await refused('another website',403,'forbidden',web.remove(ids,{origin:'https://wrong.test'}));
 await refused('no form token',403,'forbidden',web.remove(ids,{'x-csrf-token':'wrong'}));
 await refused('signed out',401,'unauthenticated',web.remove(ids,{cookie:''}));
 await refused('not a POST',405,'method_not_allowed',web.send('/api/account/backups/delete'));
 await refused('a Cloud without backup storage',404,'not_found',browser(f,f.session,false).remove(ids));
 await provedAgo(f,570);assert.equal((await web.remove(ids)).status,204);
});

test('one copy that may not go refuses the whole request, on either side',async()=>{
 const f=await recoveryFixture(db),other=await recoveryFixture(db),web=browser(f),good=await anotherCopy(db.pool,f);
 for(const wrong of [randomUUID(),other.point.id]){
  assert.deepEqual(await answer(await web.remove([good.id,wrong])),[410,'unavailable']);await nothingHappened(wrong);
 }
 await sql("INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode) VALUES($1,$2,$3,$4,'fixture-key','failure')",[randomUUID(),f.installed.venueId,f.point.id,f.owner.accountId]);
 assert.deepEqual(await answer(await web.remove([good.id,f.point.id])),[409,'backup_in_use']);await nothingHappened('being restored');
});

test('a malformed list of copies is refused, and 400 fit in one request',async()=>{
 const f=await recoveryFixture(db),web=browser(f),ids=await manyCopies(f,400),venueId=f.installed.venueId;
 const wrong:Record<string,unknown>={none:[],twice:[ids[0],ids[0]],'one too many':[...ids,f.point.id],text:ids[0],'not text':[7],'not an id':['x'],missing:undefined};
 for(const [name,pointIds] of Object.entries(wrong)){assert.deepEqual(await answer(await web.remove(pointIds)),[400,'invalid_input'],name);await nothingHappened(name);}
 for(const body of [{venueId,pointIds:[ids[0]],all:true},{venueId:'x',pointIds:[ids[0]]},{pointIds:[ids[0]]}])assert.deepEqual(await answer(await web.send('/api/account/backups/delete',body)),[400,'invalid_input']);
 await nothingHappened('wrong fields');
 assert.equal((await web.remove(ids)).status,204);
 assert.equal((await sql('SELECT 1 FROM backup_points WHERE ordered_at IS NOT NULL')).rowCount,400);assert.equal((await history()).length,400);
 assert.deepEqual((await emails()).map(mail=>[mail.count,mail.noneLeft]),[[400,false]]);
});

test('the 31st request in a minute is refused',async()=>{
 const f=await recoveryFixture(db),web=browser(f);
 for(let n=0;n<30;n++)await web.list();
 const limited=await web.remove([f.point.id]);assert.ok(limited.headers.get('retry-after'));assert.deepEqual(await answer(limited),[429,'rate_limited']);await nothingHappened('too many');
});

test('an order that cannot write its history or its email, or is held up for twelve seconds, marks nothing',async()=>{
 const f=await recoveryFixture(db),web=browser(f);
 for(const [table,check] of [['security_audit_events',"event_type<>'backup.deleted'"],['email_outbox',"kind<>'backups_deleted'"]]){
  await sql(`ALTER TABLE ${table} ADD CONSTRAINT refuse_deletion CHECK(${check}) NOT VALID`);
  try{assert.deepEqual(await answer(await web.remove([f.point.id])),[503,'temporarily_unavailable'],table);}finally{await sql(`ALTER TABLE ${table} DROP CONSTRAINT refuse_deletion`);}
  await nothingHappened(table!);
 }
 const holder=await db.secondPool.connect();
 try{
  await holder.query('BEGIN');await holder.query('SELECT 1 FROM backup_locations WHERE venue_id=$1 FOR UPDATE',[f.installed.venueId]);const started=Date.now();
  assert.deepEqual(await answer(await web.remove([f.point.id])),[503,'temporarily_unavailable']);const waited=Date.now()-started;assert(waited>11000&&waited<14500,String(waited));
 }finally{await holder.query('ROLLBACK');holder.release();}
 await nothingHappened('held up');
});

test('copies being deleted keep their place across the pages, until they are gone',async()=>{
 const f=await recoveryFixture(db),web=browser(f),ids=[f.point.id,...await manyCopies(f,402)],ordered=[ids[0]!,ids[399]!,ids[400]!];
 assert.equal((await web.remove(ordered)).status,204);
 const pages=async()=>{const first=await web.list(),second=await web.list(first.nextCursor);assert.equal(second.nextCursor,null);return [first,second].map(page=>page.points.map((p:{id:string;deleting?:true})=>p.deleting?p.id+' deleting':p.id));};
 const shown=ids.map(id=>ordered.includes(id)?id+' deleting':id);
 assert.deepEqual(await pages(),[shown.slice(0,400),shown.slice(400)]);
 await sql('UPDATE backup_points SET deleted_at=clock_timestamp() WHERE id=$1',[ids[399]]);
 const left=shown.filter((_,n)=>n!==399);assert.deepEqual(await pages(),[left.slice(0,400),left.slice(400)]);
});

test('no date in Venue details comes from a copy being deleted',async()=>{
 const f=await recoveryFixture(db),web=browser(f),older=await anotherCopy(db.pool,f,{capturedAt:new Date(Date.now()-86400000).toISOString()});
 const dates=async()=>{const [venue]=(await (await web.send('/api/account/installations')).json()).installations;return [venue.overview.latestSnapshotAt,venue.overview.verifiedSnapshotAt];};
 const at=async(id:string)=>(await sql('SELECT captured_at FROM backup_points WHERE id=$1',[id])).rows[0].captured_at.toISOString();
 const newest=await at(f.point.id),next=await at(older.id);
 assert.deepEqual(await dates(),[newest,newest]);await web.remove([f.point.id]);assert.deepEqual(await dates(),[next,next]);
 await web.remove([older.id]);assert.deepEqual(await dates(),[null,null]);
});

test('an ordered practice copy of a live restaurant shows as Deleting and cannot be downloaded',async()=>{
 const f=await recoveryFixture(db),web=browser(f);await goLive(f);
 const {rows:[{keep_until}]}=await sql("UPDATE backup_points SET deleting=true,practice=true,keep_until=clock_timestamp()+interval '9 days' WHERE id=$1 RETURNING keep_until",[f.point.id]);
 const download=async()=>answer(await web.send('/api/account/backups/export',{venueId:f.installed.venueId,pointId:f.point.id}));
 const listed=async()=>(await web.list()).points.map((p:{id:string;practiceUntil?:string;deleting?:true})=>[p.id,p.practiceUntil,p.deleting]);
 assert.deepEqual(await listed(),[[f.point.id,keep_until.toISOString(),undefined]]);assert.equal((await download())[0],503,'control: storage is asked');
 assert.equal((await web.remove([f.point.id])).status,204);
 assert.deepEqual(await listed(),[[f.point.id,keep_until.toISOString(),true]]);assert.deepEqual(await download(),[410,'unavailable']);
});

test('the list says that copies can be deleted only when the server has the second storage place',async()=>{
 const f=await recoveryFixture(db);
 for(const live of [false,true]){
  if(live)await goLive(f);
  assert.equal((await browser(f,f.session,true,true).list()).deletionAvailable,true);
  for(const [name,web] of [['off',browser(f,f.session,true,false)],['not said',browser(f)],['no storage',browser(f,f.session,false)]] as const)
   assert.equal('deletionAvailable' in await web.list(),false,name);
 }
});
