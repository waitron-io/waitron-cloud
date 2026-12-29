import {Agent} from 'node:https';
import {S3Client,CopyObjectCommand,ListObjectVersionsCommand,HeadObjectCommand,DeleteObjectCommand,GetBucketReplicationCommand} from '@aws-sdk/client-s3';
import {MAX_OBJECT_BYTES,type StageOptions} from './object-transfer.ts';
import {BackupObjects,type StorageSignIn,type StorageLocation} from './storage.ts';
export type RemovalOptions=StageOptions & {removeMonthly?:boolean};
export interface StoredVersion {id:string;marker:boolean;latest:boolean;size:number}
export interface StoredCopy {main:StoredVersion[];second:StoredVersion[]|null}
/** The second place's address, from the worker's own settings; 'none' only for local stand-in storage. */
export type SecondPlace={endpoint:string;region:string}|'none'|undefined;
interface Place {client:S3Client;bucket:string}
const maxClockGapMs=5*60*1000;
/** One look or removal sends storage nothing after 20 seconds, and each of its requests ends within 10. Waiting for `held` has no limit of its own. */
const overall=()=>AbortSignal.timeout(20000),within=(limit:AbortSignal)=>({abortSignal:AbortSignal.any([limit,AbortSignal.timeout(10000)])});
/** Weekly cleanup leaves the independent monthly copy in Paris until rotation or an explicit order. */
export class CleanupObjects extends BackupObjects {
 readonly #main:Place;readonly #setting:SecondPlace;readonly #secondClient:S3Client|undefined;#second:Place|undefined;
 readonly #openMonth:(bucket:string)=>BackupObjects;
 async stageMonth(key:string,options:StageOptions={}){
  if(!/^snapshots\/[a-zA-Z0-9-]+$/.test(key))throw Error('backup.second_place_unknown');
  const second=await this.#secondPlace(overall());
  if(!second)throw Error('backup.second_place_unknown');
  const objects=this.#openMonth(second.bucket);
  try{return await objects.stage(key,undefined,options);}finally{objects.close();}
 }
 constructor(main:StorageLocation,second:SecondPlace,credentials:StorageSignIn,ca?:string,stageRoot?:string){
  super(main,credentials,ca,stageRoot);
  this.#openMonth=bucket=>{
   if(typeof second!=='object')throw Error('backup.second_place_unknown');
   return new BackupObjects({...second,bucket},credentials,ca,stageRoot);
  };
  const client=({endpoint,region}:{endpoint:string;region:string})=>new S3Client({endpoint,region,credentials,forcePathStyle:true,maxAttempts:1,requestHandler:{httpsAgent:new Agent({ca})}});
  this.#main={bucket:main.bucket,client:client(main)};this.#setting=second;this.#secondClient=typeof second==='object'?client(second):undefined;
 }
 async copyMonthly(key:string,signal?:AbortSignal){
  // Budget the largest file at an assumed 1 MiB/s plus 88 seconds for setup and receipt.
  const seconds=Math.ceil(MAX_OBJECT_BYTES/(1024*1024))+88;
  const limit=AbortSignal.any([AbortSignal.timeout(seconds*1000),...signal?[signal]:[]]);
  const second=await this.#secondPlace(limit).catch(error=>{throw Object.assign(error,{copyRefused:true});});
  if(!second||!/^snapshots\/[a-zA-Z0-9-]+$/.test(key))throw Object.assign(Error('backup.second_place_unknown'),{copyRefused:true});
  const target={Bucket:second.bucket,Key:key};
  try{
   await second.client.send(new CopyObjectCommand({...target,CopySource:this.#main.bucket+'/'+key,
    IfNoneMatch:'*',StorageClass:'GLACIER_IR',ChecksumAlgorithm:'SHA256'}),{abortSignal:limit});
  }catch(error){
   // A previous attempt can have finished without delivering its reply.
   const code=(error as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode;
   // Without ListBucket a missing source and a denied copy can both return 403.
   if(code===403){
    const source=await this.#list(this.#main,key,limit).catch(()=>undefined);
    if(source&&!source.some(v=>v.latest&&!v.marker))
     throw Object.assign(Error('missing source',{cause:error}),{name:'NoSuchKey'});
   }
   if(code!==412)throw Object.assign(error as Error,{copyRefused:code===403||code===404||code===400});
  }
  return this.monthlyReceipt(key,limit);
 }
 async monthlyReceipt(key:string,limit=overall()){
  const second=await this.#secondPlace(limit);
  if(!second)throw Error('backup.second_place_unknown');
  const target={Bucket:second.bucket,Key:key};
  const head=await second.client.send(new HeadObjectCommand({...target,ChecksumMode:'ENABLED'}),within(limit));
  return {size:head.ContentLength??0,digest:Buffer.from(head.ChecksumSHA256??'','base64').toString('hex')};
 }
 override async look(key:string):Promise<StoredCopy>{
  const limit=overall(),main=await this.#list(this.#main,key,limit);this.#checkClock();
  const second=await this.#secondPlace(limit);
  return {main,second:second&&await this.#list(second,key,limit)};
 }
 /** Asks `held` before every single deletion. If it fails or answers after the limit, or the signal in `options` aborts, nothing more goes. */
 override async remove(key:string,options?:RemovalOptions,held?:()=>Promise<unknown>):Promise<void>{
  const limit=AbortSignal.any([overall(),...options?.signal?[options.signal]:[]]),main=await this.#list(this.#main,key,limit);this.#checkClock();
  const second=(!options?.weekly||options.removeMonthly)&&key.startsWith('snapshots/')?await this.#secondPlace(limit):null;
  if(second){
   if(!options?.weekly)for(const v of main)if(!v.marker){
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
   const names=[...new Set(rules.filter(r=>{
    if(r.Status!=='Enabled'||r.Filter?.Tag)return false;
    const all=r.Filter?.And;
    if(!all)return 'snapshots/'.startsWith(r.Filter?.Prefix??r.Prefix??'');
    return all.Prefix==='snapshots/'&&all.Tags?.length===1&&all.Tags[0]?.Key==='schedule'&&all.Tags[0].Value==='daily';
   }).map(r=>r.Destination?.Bucket))];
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
