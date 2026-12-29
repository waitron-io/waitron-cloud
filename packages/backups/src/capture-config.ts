import type {ManagedStreamAuthority} from './managed-streams.ts';
import {createPrivateKey} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {BackupKeyVault} from './keys.ts';
import {monthlyLocation,monthlyLocationFor,BackupObjects,StreamRole,type StorageLocation,RestoreRole,StorageAuthority,validateLocation,type StorageSignIn} from './storage.ts';
import {secondPlace,workerObjects} from './worker-config.ts';
import type {CaptureOptions} from './captures.ts';
export function captureRuntime(env:Record<string,string|undefined>):{options:CaptureOptions;amazon:boolean;fetchesMonths(place:StorageLocation):boolean;signIn():Promise<unknown>;close():void}|undefined{
 if(!Object.keys(env).some(k=>k.startsWith('CLOUD_BACKUP_')&&env[k]))return;
 if(!/^[0-9a-f]{64}$/.test(env.CLOUD_BACKUP_MASTER_KEY??''))throw Error('backup.key_unavailable');
 const config=JSON.parse(env.CLOUD_BACKUP_AUTHORITY??'null');
 const ca=env.CLOUD_BACKUP_CA_FILE?readFileSync(env.CLOUD_BACKUP_CA_FILE,'utf8'):undefined;
 const objects=workerObjects(env,ca),clients=new Map<string,ReturnType<typeof objects.objects>>();
 const streams=objects.amazon&&config?.streamRole!==undefined
  ?streamAuthority(new StreamRole(config.streamRole,objects.credentials),env.CLOUD_BACKUP_ENDPOINT!,ca):undefined;
 const authority=objects.amazon?roleAuthority(config,objects.credentials):tokenAuthority(config);
 function clientFor(location:Parameters<typeof objects.objects>[0]){
  const key=JSON.stringify(location);let client=clients.get(key);
  if(!client){client=objects.objects(location);clients.set(key,client);}
  return client;
 }
 /** The one place outside the main storage that Cloud may read. */
 function isParis(place:StorageLocation){
  const monthly=objects.amazon&&env.CLOUD_BACKUP_REGION==='eu-south-2'&&monthlyLocation(config.restoreRole.split(':')[4]);
  return monthly&&place.bucket===monthly.bucket&&place.endpoint===monthly.endpoint&&place.region===monthly.region;
 }
 const grant:CaptureOptions['grant']=async(location,scope)=>{
  validateLocation(location);
  const primary=new URL(location.endpoint).href===new URL(env.CLOUD_BACKUP_ENDPOINT!).href&&location.region===env.CLOUD_BACKUP_REGION;
  if(!primary&&(scope.kind!=='restore'||!isParis(location)))throw Error('backup.storage_configuration');
  return authority.grant(location,scope,ca);
 };
 return {options:{...(streams?{managedStreams:streams}:{}),signedUploadsOnly:objects.amazon,customerSnapshotsOnly:env.NODE_ENV==='production',ownerDeletion:secondPlace(env)!==undefined,vault:new BackupKeyVault(Buffer.from(env.CLOUD_BACKUP_MASTER_KEY!,'hex')),objects:clientFor,async stageMonth(place,key,options){
  const {credentials}=await grant(place,{kind:'restore',bucket:place.bucket,scope:key});
  const reader=new BackupObjects(place,credentials,ca,env.CLOUD_BACKUP_STAGE_ROOT);
  try{return await reader.stage(key,undefined,options);}finally{reader.close();}
 },async signUpload(location,key){return clientFor(location).signCaptureUpload(key);},grant},amazon:objects.amazon,fetchesMonths(place){const months=monthlyLocationFor(place);return months!==undefined&&isParis(months);},async signIn(){if(typeof objects.credentials==='function')await objects.credentials();},close(){clients.clear();objects.close();}};
}
function roleAuthority(config:any,credentials:StorageSignIn){
 if(!config||!['restoreRole','restoreRole,streamRole'].includes(Object.keys(config).sort().join()))throw Error('backup.storage_configuration');
 return new RestoreRole(config.restoreRole,credentials);
}
/** For imitation storage only: Amazon knows nothing of these signed tokens. */
function tokenAuthority(config:any){
 if(!config||typeof config!=='object'||'restoreRole' in config||typeof config.issuer!=='string'||new URL(config.issuer).protocol!=='https:'||typeof config.audience!=='string'||!config.audience||typeof config.keyId!=='string'||!config.keyId||!config.roles||['capture','stream','restore'].some(k=>typeof config.roles[k]!=='string'||!config.roles[k]))throw Error('backup.storage_configuration');
 const privateKey=createPrivateKey(config.privateKey);if(privateKey.asymmetricKeyType!=='rsa'||(privateKey.asymmetricKeyDetails?.modulusLength??0)<2048)throw Error('backup.storage_configuration');
 return new StorageAuthority({...config,privateKey});
}

function streamAuthority(role:StreamRole,endpoint:string,ca?:string):ManagedStreamAuthority{
 async function issue(location:StorageLocation,venueId:string,prefix:string,access:'writer'|'recovery'|'pointer'){
  if(new URL(location.endpoint).href!==new URL(endpoint).href||prefix!=='streams/'+venueId+'/')throw Error('backup.storage_scope');
  const {credentials,expiresAt}=await role.grant(location,venueId,access,ca);
  return {...credentials,expiresAt};
 }
 return {
  async provision({venueId,location,prefix}){
   const writerCredentials=await issue(location,venueId,prefix,'writer');
   return {writerReference:'writer:'+venueId,readerReference:venueId,writerCredentials};
  },
  async reader({reference,venueId,location,prefix}){
   if(reference!==venueId)throw Error('backup.storage_scope');
   return issue(location,venueId,prefix,'recovery');
  },
  async newestUpload(venueId,location,folder){
   const prefix='streams/'+venueId+'/';
   if(!folder.startsWith(prefix))throw Error('backup.storage_scope');
   const credentials=await issue(location,venueId,prefix,'recovery');
   const objects=new BackupObjects(location,credentials,ca);
   try{return await objects.newestUpload(folder);}finally{objects.close();}
  },
  async read(venueId,location,key){
   const prefix='streams/'+venueId+'/';
   if(key!==prefix+'current.json')throw Error('backup.storage_scope');
   const credentials=await issue(location,venueId,prefix,'pointer');
   const objects=new BackupObjects(location,credentials,ca);
   try{return await objects.read(key);}finally{objects.close();}
  },
 };
}
