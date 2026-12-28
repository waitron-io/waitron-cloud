import type {Pool,PoolClient} from 'pg';
import {createLeaseTrust,InstallationStore,InstallationError,readMachineClaims,verifyMachine,verifyLease,readVenuePermissions,type VenuePermission,type LeaseIssuer,type PlanMode} from '@waitron-cloud/registration';
import {BackupCatalogue,backupFail,snapshotVenueSql,type StageMonth,type ObjectFactory,type PointMetadata} from './catalogue.ts';
import type {BackupKeyVault} from './keys.ts';
import type {StorageLocation,StorageScope,StorageCredentials} from './storage.ts';
export {MAX_RESTORE_KEY_MS} from './storage.ts';
import type {ManagedStreamAuthority} from './managed-streams.ts';
import {PUBLICATION_WORK_MS,SIGNED_PUBLICATION_WORK_MS,PublicationDeadline,signedPublicationDeadline} from './publication-deadline.ts';
export interface CaptureOptions {
 vault:BackupKeyVault;
 objects:ObjectFactory;
 stageMonth?:StageMonth;
 grant(location:StorageLocation,scope:StorageScope):Promise<{credentials:StorageCredentials;expiresAt:string}>;
 signUpload?(location:StorageLocation,key:string):Promise<{uploadUrl:string;expiresAt:string}>;
 planMode?:PlanMode;
 customerSnapshotsOnly?:boolean;
 /** Owners are offered the deletion of their copies. */
 ownerDeletion?:boolean;
 uploadOrigin?:string;
 /** Storage that gives no upload keys: a box uploads with a signed link only. */
 signedUploadsOnly?:boolean;
 managedStreams?:ManagedStreamAuthority;
}
export type CaptureAction='backup-reserve'|'backup-publish';
export class BackupCaptures {
 readonly #pool:Pool;readonly #issuer:LeaseIssuer;readonly #origin:string;readonly #trusted:ReadonlyMap<string,string>;readonly #options:CaptureOptions;readonly #catalogue:BackupCatalogue;
 constructor(pool:Pool,issuer:LeaseIssuer,origin:string,options:CaptureOptions,trusted=createLeaseTrust(issuer)){this.#pool=pool;this.#issuer=issuer;this.#origin=origin;this.#trusted=trusted;this.#options=options;this.#catalogue=new BackupCatalogue(pool,options.vault,options.objects,options.planMode,undefined,options.customerSnapshotsOnly);}
 async authenticate(action:CaptureAction,envelope:unknown,startedAt=Date.now()){
  const authenticate=()=>new InstallationStore(this.#pool,this.#issuer,this.#origin,this.#trusted).authenticate(action,envelope);
  if(action!=='backup-publish'||this.#options.planMode!=='test-venue-levels')return authenticate();
  const claims=await new PublicationDeadline(startedAt+PUBLICATION_WORK_MS).run(authenticate);
  // A proof with no time left on arrival, as from a slow box clock, is refused, not failed.
  if(startedAt>=claims.issuedAt+SIGNED_PUBLICATION_WORK_MS)backupFail('unavailable');
  signedPublicationDeadline(startedAt,claims.issuedAt);
  return claims;
 }
 async execute(action:CaptureAction,envelope:unknown,startedAt=Date.now()){
  const routing=this.#options.planMode==='test-free-paid'||this.#options.planMode==='test-venue-levels'
   ?await this.authenticate(action,envelope,startedAt):readMachineClaims(envelope);
  const deadline=action==='backup-publish'&&this.#options.planMode==='test-venue-levels'
   ?signedPublicationDeadline(startedAt,routing.issuedAt):undefined;
  const weekly=action==='backup-reserve'&&routing.body==='{"check":"weekly"}';
  let permission:VenuePermission|undefined;
  const fence=async(client:PoolClient)=>{
   // Catalogue callers hold the installation lock before the location lock; rechecking never reverses it.
   const row=(await client.query(`SELECT i.*,v.environment,s.state,${snapshotVenueSql('$2')} AS snapshot_allowed FROM installations i JOIN venues v ON v.id=i.venue_id
    JOIN installation_services s ON s.installation_id=i.id AND s.service='retained_snapshots' WHERE i.id=$1`,[routing.installationId,!!this.#options.customerSnapshotsOnly])).rows[0];
   if(!row)throw new InstallationError('invalid_proof');
   const now=Date.now(),claims=verifyMachine(envelope,row.public_key,this.#origin,action,now);
   if(row.revoked_at)throw new InstallationError('revoked');
   if(!row.snapshot_allowed||row.state==='unconfigured')throw new InstallationError('permission_denied');
   let lease:unknown;try{lease=JSON.parse(claims.lease);}catch{throw new InstallationError('invalid_proof');}
   if(JSON.stringify(lease)!==claims.lease)throw new InstallationError('invalid_proof');
   const bound=verifyLease(lease,this.#trusted,this.#origin,now);
   if(bound.installationId!==row.id||bound.venueId!==row.venue_id||bound.environment!==row.environment||bound.publicKey!==row.public_key)throw new InstallationError('invalid_proof');
   if(this.#options.planMode==='test-venue-levels'&&action==='backup-reserve'&&!weekly){
    // Catalogue admission already holds venue authority before the installation and location locks.
    const current=await readVenuePermissions(client,row.venue_id,this.#options.planMode);
    if(permission&&(current.revision!==permission.revision||current.organisationId!==permission.organisationId||current.legalBusinessId!==permission.legalBusinessId||current.venueId!==permission.venueId))backupFail('conflict');
    permission??=current;
   }
  };
  if(weekly)return {id:routing.operationId,presence:await this.#catalogue.weeklyPresence(routing.installationId,routing.operationId,fence)};
  if(action==='backup-reserve'){
   const signed=routing.body==='{"upload":"presigned-put-v1"}';
   const signUpload=signed&&this.#options.uploadOrigin===undefined?this.#options.signUpload:undefined;
   if(!signUpload&&(this.#options.signedUploadsOnly||routing.body!=='{}'))backupFail('invalid_metadata');
   const capture=await this.#catalogue.reserveCapture(routing.installationId,routing.operationId,fence);
   const grant=signUpload
    ?await signUpload(capture.location,capture.incomingKey)
    :await this.#options.grant(capture.location,{kind:'capture',bucket:capture.location.bucket,scope:capture.incomingKey});
   // Storage work runs outside the locks, so the reply needs fresh authority on the same destination.
   const current=await this.#catalogue.reserveCapture(routing.installationId,routing.operationId,fence);
   if((signed||this.#options.planMode==='test-venue-levels')&&(current.location.endpoint!==capture.location.endpoint||current.location.bucket!==capture.location.bucket||current.location.region!==capture.location.region))backupFail('conflict');
   const expires=Date.parse(grant.expiresAt);
   const maxLifetime=signed?900000:901000;
   if(!Number.isFinite(expires)||expires<=Date.now()||expires>Date.now()+maxLifetime)backupFail('storage_grant');
   const location=this.#options.uploadOrigin===undefined?current.location:{...current.location,endpoint:this.#options.uploadOrigin};
   const reservation={id:current.id,installationId:routing.installationId,venueId:current.venueId,keyVersion:current.keyVersion,location,incomingKey:current.incomingKey,recoveryKey:current.keys.recoveryKey,expiresAt:grant.expiresAt};
   if(signed){
    if(!('uploadUrl' in grant)||typeof grant.uploadUrl!=='string'||!grant.uploadUrl)backupFail('storage_grant');
    return {...reservation,uploadUrl:grant.uploadUrl};
   }
   if(!('credentials' in grant)||!grant.credentials?.accessKeyId||!grant.credentials.secretAccessKey||!grant.credentials.sessionToken)backupFail('storage_grant');
   return {...reservation,credentials:grant.credentials};
  }
  let metadata:PointMetadata;try{metadata=JSON.parse(routing.body);}catch{return backupFail('invalid_metadata');}
  const p=await this.#catalogue.publish(routing.installationId,routing.operationId,metadata,fence,deadline);
  return {id:p.id,installationId:p.installationId,venueId:p.venueId,keyVersion:p.keyVersion,digest:p.digest,size:p.size,capturedAt:p.capturedAt,retention:p.retention,sourceNodeId:p.sourceNodeId,modules:p.modules,verification:p.verification};
 }
}
