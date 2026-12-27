import {isAbsolute} from 'node:path';
import {S3Client} from '@aws-sdk/client-s3';
import {CleanupObjects,type SecondPlace} from './destroy.ts';
import {BackupObjects,validateLocation,type StorageSignIn,type StorageLocation} from './storage.ts';
type Settings=Record<string,string|undefined>;
export function workerObjects(env:Settings,ca?:string){
 return pinned(env,(location,credentials,stageRoot)=>new BackupObjects(location,credentials,ca,stageRoot));
}
/** For the clean-up worker only: remove destroys for good. A wrong second setting lets the worker run and destroys nothing. */
export function cleanupObjects(env:Settings,ca?:string){
 const second=secondPlace(env);
 return pinned(env,(location,credentials,stageRoot)=>new CleanupObjects(location,second,credentials,ca,stageRoot));
}
/** Undefined: no usable second place, so nothing may be destroyed and owners are offered no deletion. */
export function secondPlace(env:Settings):SecondPlace{
 const endpoint=env.CLOUD_BACKUP_SECOND_ENDPOINT??'',region=env.CLOUD_BACKUP_SECOND_REGION??'';
 // No Amazon region is called local: it is the stand-in storage, which has one place.
 if(!endpoint&&!region&&env.CLOUD_BACKUP_REGION==='local')return 'none';
 try{validateLocation({endpoint,region,bucket:'configuration-check'});}catch{return undefined;}
 return region===env.CLOUD_BACKUP_REGION?undefined:{endpoint,region};
}
function pinned<T extends BackupObjects>(env:Settings,open:(location:StorageLocation,credentials:StorageSignIn,stageRoot?:string)=>T){
 const endpoint=env.CLOUD_BACKUP_ENDPOINT??'',region=env.CLOUD_BACKUP_REGION??'';
 validateLocation({endpoint,region,bucket:'configuration-check'});
 const accessKeyId=env.CLOUD_BACKUP_ACCESS_KEY,secretAccessKey=env.CLOUD_BACKUP_SECRET_KEY,stageRoot=env.CLOUD_BACKUP_STAGE_ROOT;
 if(stageRoot!==undefined&&!isAbsolute(stageRoot))throw Error('backup.storage_configuration');
 const {host,hostname}=new URL(endpoint),amazon=host===`s3.${region}.amazonaws.com`;
 if(!amazon&&/(^|\.)amazonaws\.com(\.cn)?\.*$/.test(hostname))throw Error('backup.storage_configuration');
 // Only at Amazon's own address may the key be left out: the program then uses the role it runs under. An empty one is a mistake.
 const ownRole=amazon&&[accessKeyId,secretAccessKey,env.CLOUD_BACKUP_SESSION_TOKEN].every(setting=>setting===undefined);
 if(!ownRole&&(!accessKeyId||!secretAccessKey))throw Error('backup.storage_configuration');
 // One sign-in for every client: the library keeps it and replaces it before it ends.
 // Every client waits for the same request for a key, so one without a limit would stop them all.
 const credentials:StorageSignIn=ownRole?new S3Client({region,requestHandler:{connectionTimeout:5000,requestTimeout:10000,throwOnRequestTimeout:true}}).config.credentials:{accessKeyId:accessKeyId!,secretAccessKey:secretAccessKey!,...(env.CLOUD_BACKUP_SESSION_TOKEN?{sessionToken:env.CLOUD_BACKUP_SESSION_TOKEN}:{})};
 const clients:T[]=[];
 return {
  amazon,credentials,
  objects(location:StorageLocation){
   // Operator credentials never follow an endpoint or region chosen by a catalogue row.
   validateLocation(location);
   if(new URL(location.endpoint).href!==new URL(endpoint).href||location.region!==region)throw Error('backup.storage_configuration');
   const client=open(location,credentials,stageRoot);clients.push(client);return client;
  },
  close(){for(const client of clients.splice(0))client.close();},
 };
}
