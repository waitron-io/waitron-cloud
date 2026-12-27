import {Agent} from 'node:https';
import {S3Client,ListObjectVersionsCommand,HeadObjectCommand,DeleteObjectCommand,GetBucketReplicationCommand} from '@aws-sdk/client-s3';
import type {StageOptions} from './object-transfer.ts';
import {BackupObjects,type StorageCredentials,type StorageLocation} from './storage.ts';
export interface StoredVersion {id:string;marker:boolean;latest:boolean;size:number}
export interface StoredCopy {main:StoredVersion[];second:StoredVersion[]|null}
/** The second place's address, from the worker's own settings; 'none' only for local stand-in storage. */
export type SecondPlace={endpoint:string;region:string}|'none'|undefined;
interface Place {client:S3Client;bucket:string}
const maxClockGapMs=5*60*1000;
/** One look or removal sends storage nothing after 20 seconds, and each of its requests ends within 10. Waiting for `held` has no limit of its own. */
const overall=()=>AbortSignal.timeout(20000),within=(limit:AbortSignal)=>({abortSignal:AbortSignal.any([limit,AbortSignal.timeout(10000)])});
/** The clean-up worker's storage. Its remove destroys every version of one name in both places, for good. */
export class CleanupObjects extends BackupObjects {
 readonly #main:Place;readonly #setting:SecondPlace;readonly #secondClient:S3Client|undefined;#second:Place|undefined;
 constructor(main:StorageLocation,second:SecondPlace,credentials:StorageCredentials|undefined,ca?:string,stageRoot?:string){
  super(main,credentials,ca,stageRoot);
  const client=({endpoint,region}:{endpoint:string;region:string})=>new S3Client({endpoint,region,credentials,forcePathStyle:true,maxAttempts:1,requestHandler:{httpsAgent:new Agent({ca})}});
  this.#main={bucket:main.bucket,client:client(main)};this.#setting=second;this.#secondClient=typeof second==='object'?client(second):undefined;
 }
 override async look(key:string):Promise<StoredCopy>{
  const limit=overall(),main=await this.#list(this.#main,key,limit);this.#checkClock();
  const second=await this.#secondPlace(limit);
  return {main,second:second&&await this.#list(second,key,limit)};
 }
 /** Asks `held` before every single deletion. If it fails or answers after the limit, or the signal in `options` aborts, nothing more goes. */
 override async remove(key:string,options?:StageOptions,held?:()=>Promise<unknown>):Promise<void>{
  const limit=AbortSignal.any([overall(),...options?.signal?[options.signal]:[]]),main=await this.#list(this.#main,key,limit);this.#checkClock();
  const second=key.startsWith('snapshots/')?await this.#secondPlace(limit):null;
  if(second){
   for(const v of main)if(!v.marker){
    const state=await this.#main.client.send(new HeadObjectCommand({Bucket:this.#main.bucket,Key:key,VersionId:v.id}),within(limit))
     // A version that went since the listing answers 404.
     .then(r=>r.ReplicationStatus,error=>{if(error.$metadata?.httpStatusCode!==404)throw error;return undefined;});
    if(state==='PENDING')throw Error('backup.copy_on_its_way');
    if(state!=='COMPLETED'&&state!=='FAILED')throw Error('backup.copy_state_unknown');
   }
   // The second place goes first: until it is empty, the main file still stands.
   await this.#empty(second,key,await this.#list(second,key,limit),limit,held);
  }
  // Only what was asked about: a version stored since then is left for the next pass.
  await this.#empty(this.#main,key,main,limit,held);
 }
 override close(){super.close();this.#main.client.destroy();this.#secondClient?.destroy();}
 // The SDK corrects a wrong clock from Amazon's own date, so a large correction means the two disagree.
 #checkClock(){if(Math.abs(this.#main.client.config.systemClockOffset)>=maxClockGapMs)throw Error('backup.clock_wrong');}
 /** Amazon's own copy rule says which storage holds the second copies. */
 async #secondPlace(limit:AbortSignal):Promise<Place|null>{
  if(this.#setting==='none')return null;
  if(!this.#secondClient)throw Error('backup.second_place_unknown');
  if(!this.#second){
   const rules=(await this.#main.client.send(new GetBucketReplicationCommand({Bucket:this.#main.bucket}),within(limit))).ReplicationConfiguration?.Rules??[];
   const names=[...new Set(rules.filter(r=>r.Status==='Enabled'&&!r.Filter?.And&&!r.Filter?.Tag&&'snapshots/'.startsWith(r.Filter?.Prefix??r.Prefix??'')).map(r=>r.Destination?.Bucket))];
   const bucket=names.length===1?/^arn:aws:s3:::([a-z0-9.-]+)$/.exec(names[0]??'')?.[1]:undefined;
   if(!bucket)throw Error('backup.second_place_unknown');
   this.#second={bucket,client:this.#secondClient};
  }
  return this.#second;
 }
 async #empty(place:Place,key:string,versions:StoredVersion[],limit:AbortSignal,held?:()=>Promise<unknown>){
  for(const v of versions){
   await held?.();
   await place.client.send(new DeleteObjectCommand({Bucket:place.bucket,Key:key,VersionId:v.id}),within(limit));
  }
  if((await this.#list(place,key,limit)).length)throw Error('backup.copy_still_stored');
 }
 async #list(place:Place,key:string,limit:AbortSignal):Promise<StoredVersion[]>{
  const found:StoredVersion[]=[];let KeyMarker:string|undefined,VersionIdMarker:string|undefined;
  do{
   const r=await place.client.send(new ListObjectVersionsCommand({Bucket:place.bucket,Prefix:key,KeyMarker,VersionIdMarker}),within(limit));
   for(const v of r.Versions??[])if(v.Key===key)found.push({id:v.VersionId!,marker:false,latest:!!v.IsLatest,size:v.Size??0});
   for(const v of r.DeleteMarkers??[])if(v.Key===key)found.push({id:v.VersionId!,marker:true,latest:!!v.IsLatest,size:0});
   KeyMarker=r.IsTruncated?r.NextKeyMarker:undefined;VersionIdMarker=r.IsTruncated?r.NextVersionIdMarker:undefined;
  }while(KeyMarker);
  return found;
 }
}
