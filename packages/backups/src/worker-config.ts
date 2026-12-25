import {isAbsolute} from 'node:path';
import {CleanupObjects,type SecondPlace} from './destroy.ts';
import {BackupObjects,validateLocation,type StorageCredentials,type StorageLocation} from './storage.ts';
type Settings=Record<string,string|undefined>;
export function workerObjects(env:Settings,ca?:string){
 return pinned(env,(location,credentials,stageRoot)=>new BackupObjects(location,credentials,ca,stageRoot));
}
/** For the clean-up worker only: remove destroys for good. A wrong second setting lets the worker run and destroys nothing. */
export function cleanupObjects(env:Settings,ca?:string){
 const second=secondPlace(env);
 return pinned(env,(location,credentials,stageRoot)=>new CleanupObjects(location,second,credentials,ca,stageRoot));
}
function secondPlace(env:Settings):SecondPlace{
 const endpoint=env.CLOUD_BACKUP_SECOND_ENDPOINT??'',region=env.CLOUD_BACKUP_SECOND_REGION??'';
 // No Amazon region is called local: it is the stand-in storage, which has one place.
 if(!endpoint&&!region&&env.CLOUD_BACKUP_REGION==='local')return 'none';
 try{validateLocation({endpoint,region,bucket:'configuration-check'});}catch{return undefined;}
 return region===env.CLOUD_BACKUP_REGION?undefined:{endpoint,region};
}
function pinned<T extends BackupObjects>(env:Settings,open:(location:StorageLocation,credentials:StorageCredentials,stageRoot?:string)=>T){
 const endpoint=env.CLOUD_BACKUP_ENDPOINT??'',region=env.CLOUD_BACKUP_REGION??'';
 validateLocation({endpoint,region,bucket:'configuration-check'});
 const accessKeyId=env.CLOUD_BACKUP_ACCESS_KEY,secretAccessKey=env.CLOUD_BACKUP_SECRET_KEY,stageRoot=env.CLOUD_BACKUP_STAGE_ROOT;
 if(stageRoot!==undefined&&!isAbsolute(stageRoot))throw Error('backup.storage_configuration');
 if(!accessKeyId||!secretAccessKey)throw Error('backup.storage_configuration');
 const clients:T[]=[];
 return {
  objects(location:StorageLocation){
   // Operator credentials never follow an endpoint or region chosen by a catalogue row.
   validateLocation(location);
   if(new URL(location.endpoint).href!==new URL(endpoint).href||location.region!==region)throw Error('backup.storage_configuration');
   const client=open(location,{accessKeyId,secretAccessKey,...(env.CLOUD_BACKUP_SESSION_TOKEN?{sessionToken:env.CLOUD_BACKUP_SESSION_TOKEN}:{})},stageRoot);clients.push(client);return client;
  },
  close(){for(const client of clients.splice(0))client.close();},
 };
}
