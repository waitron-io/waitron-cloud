import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {database} from '../../../account-http/test/fixtures.ts';
import {BackupCatalogue} from '../../src/catalogue.ts';
import {BackupWorker} from '../../src/worker.ts';
import {cleanupObjects} from '../../src/worker-config.ts';
import {machineTarget,recoveryFixture} from './recovery-v2.ts';
import {twoPlaces} from './two-places.ts';
import {receipt} from '../../src/storage.ts';
import type {PlanMode} from '@waitron-cloud/registration';
import {verificationOutput,verifyPointFixture} from './verification.ts';
export const ago=(days:number)=>new Date(Date.now()-days*86400000).toISOString();
const contents=Buffer.from('encrypted'),digest=receipt(contents).digest;
type Copy={checked?:boolean;arrived?:boolean;received?:number};
/** Restaurants whose copies stand in imitation storage in both places. */
export async function cleanupFixture(){
const storage=await twoPlaces(),db=await database();
const sql=(query:string,values:unknown[]=[])=>db.pool.query(query,values);
/** Planned as the worker is for a paid service, or live as in production. */
async function venue({planMode,live=false}:{planMode?:PlanMode;live?:boolean}={}){
 const f=await recoveryFixture(db),id=f.installed.venueId,spain=(await sql('SELECT bucket FROM backup_locations WHERE venue_id=$1',[id])).rows[0].bucket as string,paris=spain+'-paris';
 await sql('UPDATE backup_points SET deleting=true,deleted_at=now() WHERE id=$1',[f.point.id]);await sql('UPDATE backup_captures SET expired_at=now(),cleaned_at=now() WHERE id=$1',[f.point.id]);
 await sql("UPDATE backup_locations SET endpoint=$2,region='eu-south-2' WHERE venue_id=$1",[id,storage.endpoint]);storage.rule(spain,paris);
 const factory=cleanupObjects({CLOUD_BACKUP_ENDPOINT:storage.endpoint,CLOUD_BACKUP_REGION:'eu-south-2',CLOUD_BACKUP_ACCESS_KEY:'a',CLOUD_BACKUP_SECRET_KEY:'b',CLOUD_BACKUP_SECOND_ENDPOINT:storage.endpoint,CLOUD_BACKUP_SECOND_REGION:'eu-west-3'},storage.ca);
 const name=(copy:string)=>'snapshots/'+copy,hooks:{connect?:()=>Promise<unknown>;look?:()=>void;remove?:()=>Promise<unknown>}={};
 // The hooks run before each of the clean-up's transactions, and before it looks at or removes a file.
 const pool=new Proxy(db.pool,{get:(target,key)=>key==='connect'?async()=>{await hooks.connect?.();return target.connect();}:Reflect.get(target,key,target)});
 const catalogue=new BackupCatalogue(pool,f.vault,location=>{
  const objects=factory.objects(location),look=objects.look.bind(objects),remove=objects.remove.bind(objects);
  objects.look=async key=>{hooks.look?.();return look(key);};objects.remove=async(key,...rest)=>{await hooks.remove?.();await remove(key,...rest);};
  return objects;
 },planMode,undefined,live);
 const arrive=(copy:string)=>{storage.put(paris,name(copy),9,undefined,digest);storage.setState(spain,name(copy),'COMPLETED');};
 return {id,spain,paris,catalogue,arrive,hooks,installation:f.installed.installationId,
  async copy(age:number,{checked=true,arrived=true,received=age}:Copy={}){
   const capture=await f.catalogue.reserveCapture(f.installed.installationId,randomUUID()),bytes=contents;f.objects.set(capture.incomingKey,bytes);
   const {id:copy}=await f.catalogue.publish(f.installed.installationId,capture.id,{...await f.store.put(capture.incomingKey,bytes),capturedAt:ago(age),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
   if(checked)await verifyPointFixture(db.pool,f.catalogue,copy);
   await sql('UPDATE backup_captures SET created_at=$2,expired_at=$2,cleaned_at=$2 WHERE id=$1',[copy,ago(received)]);
   storage.put(spain,name(copy),9,'PENDING',digest);if(arrived)arrive(copy);
   return copy;
  },
  recheck:(copy:string,during?:()=>Promise<unknown>)=>verifyPointFixture(db.pool,f.catalogue,copy,during&&(async(_source,_keys,request)=>{await during();return verificationOutput(request);})),
  failCheck:(copy:string)=>verifyPointFixture(db.pool,f.catalogue,copy,async(_source,_keys,request)=>verificationOutput(request,'invalid','archive_invalid')),
  failAll:()=>sql("UPDATE backup_points SET verification='failed' WHERE venue_id=$1",[id]),
  async restore(pointId:string){const target=machineTarget();await f.requests.machine('start',target.envelope('start'));return f.requests.approve(target.id,target.code,f.session.token,f.session.csrfToken,{...f.input,pointId});},
  /** Runs once, between the first look and the second. */
  betweenLooks(action:()=>Promise<unknown>){let connects=0;hooks.connect=async()=>{if(++connects===2){hooks.connect=undefined;await action();}};},
  ceiling:async()=>(await sql('SELECT cleanup_due AS due,cleanup_allowed AS allowed FROM backup_locations WHERE venue_id=$1',[id])).rows[0],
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
   const worker=new BackupWorker(db.pool,catalogue,async()=>assert.fail('unexpected check'),'cleanup',{customerSnapshotsOnly:live});await worker.schedule();
   await sql("UPDATE backup_jobs SET available_at=CASE WHEN kind=$2 AND venue_id=$1 THEN clock_timestamp() ELSE clock_timestamp()+interval '9 days' END WHERE kind<>'verify'",[id,kind]);
   const held=(await sql("UPDATE backup_jobs SET status='completed' WHERE kind='verify' AND status='pending' RETURNING id")).rows.map(r=>r.id);
   await worker.runOnce();await sql("UPDATE backup_jobs SET status='pending' WHERE status='completed' AND id=ANY($1::uuid[])",[held]);
   return this.job(kind);
  },
  job:async(kind='retention')=>(await sql('SELECT status,attempts,failures::int,last_error,round(extract(epoch FROM available_at-clock_timestamp())/60)::int AS minutes FROM backup_jobs WHERE kind=$2 AND venue_id=$1',[id,kind])).rows[0],
 };
}
return {db,storage,venue,close:async()=>{await db.close();await storage.close();}};
}
