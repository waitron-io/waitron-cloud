import {customerLiveAllowed} from './managed-streams.ts';
import {organisationScopeSql} from '@waitron-cloud/identity';
import {lockVerificationPolicy} from './verification-admission.ts';
import {snapshotBinding} from './recovery.ts';
import {randomUUID,verify} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {freeAddress,readRemotePlacement,installationContactSql,recordSecurityAuditEvent,transaction,resetInstallationMonitor,type PlanMode} from '@waitron-cloud/registration';
import {decode,publicKey,type Proof} from './recovery.ts';
import {backupPlan,backupFail,provisionRetainedService,lockCustomerSnapshotVenue,lockVenue,snapshotVenueSql,uuid,uniqueViolation} from './catalogue.ts';
import type {BackupKeyVault} from './keys.ts';
export interface ReplacementClaims {id:string;nodeId:string;publicKey:string;peerPublicKey:string;environment?:'test'|'production';issuedAt?:number;replacementChart?:string;}
export interface ReplacementEnvelope extends Proof {id:string;keySignature:string;}
export function replacementPayload(origin:string,action:'prepare'|'status'|'reissue',c:ReplacementClaims,issuedAt:number){return Buffer.from(JSON.stringify(['waitron-cloud-replacement-v2',origin,c.id,action,c.nodeId,c.environment??'test',c.publicKey,c.peerPublicKey,issuedAt,...(c.replacementChart===undefined?[]:[c.replacementChart])]));}
function claims(origin:string,action:'prepare'|'status'|'reissue',envelope:ReplacementEnvelope):ReplacementClaims {
 try{
  if(!envelope||!uuid(envelope.id)||!['prepare','status','reissue'].includes(action))throw Error();
  const bytes=decode(envelope.payload,action==='status'?4096:60000),v:unknown=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
  if(!Array.isArray(v)||(v.length!==9&&v.length!==10)||!uuid(v[4])||(v[5]!=='test'&&v[5]!=='production')||typeof v[6]!=='string'||typeof v[7]!=='string'||!Number.isSafeInteger(v[8])||Math.abs(Date.now()-v[8])>60000)throw Error();
  if(v.length===10){
   if(action==='status'||v[5]!=='production'||typeof v[9]!=='string')throw Error();
   decode(v[9],43691);
  }
  const c={...(v.length===10?{replacementChart:v[9] as string}:{}),id:envelope.id,nodeId:v[4],environment:v[5] as 'test'|'production',publicKey:v[6],peerPublicKey:v[7],issuedAt:v[8]};
  if(!replacementPayload(origin,action,c,v[8]).equals(bytes)||!verify(null,bytes,publicKey(c.publicKey),decode(envelope.keySignature,86))||! /^[A-Za-z0-9+/]{43}=$/.test(c.peerPublicKey)||Buffer.from(c.peerPublicKey,'base64').length!==32||Buffer.from(c.peerPublicKey,'base64').toString('base64')!==c.peerPublicKey)throw Error();
  return c;
 }catch{return backupFail('invalid_proof');}
}
async function permission(client:PoolClient,account:string,venue:string,sessionAuthority=false){
 if(!(await client.query(`SELECT m.account_id FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id JOIN cloud_accounts a ON a.id=m.account_id WHERE m.account_id=$1 AND v.id=$2 AND m.is_owner AND a.disabled_at IS NULL AND ${sessionAuthority?organisationScopeSql('m.account_id','m.organisation_id'):'true'} FOR SHARE OF a,m`,[account,venue])).rowCount)backupFail('permission_denied');
}
async function recovery(client:PoolClient,id:string,customerSnapshotsOnly:boolean){
 const r=(await client.query(`SELECT r.*,COALESCE(p.source_node_id,r.stream_source_node_id) AS source_node_id,r.source_kind AS kind,p.verification,p.deleting,p.deleted_at,v.environment,${snapshotVenueSql('$2')} AS snapshot_allowed,v.organisation_id,v.legal_business_id,o.name AS organisation_name,b.name AS business_name
 FROM backup_recoveries r LEFT JOIN backup_points p ON p.id=r.point_id JOIN venues v ON v.id=r.venue_id JOIN organisations o ON o.id=v.organisation_id JOIN legal_businesses b ON b.id=v.legal_business_id WHERE r.id=$1`,[id,customerSnapshotsOnly])).rows[0];
 if(!r)backupFail('unavailable');
 if(!customerSnapshotsOnly&&r.environment!=='test')backupFail('local_integration_only');
 if(customerSnapshotsOnly){
  if(!r.snapshot_allowed)backupFail('permission_denied');
  if(r.kind!=='snapshot'&&(!r.live_digest||r.environment!=='production'))backupFail('permission_denied');
 }
 return r;
}
async function current(client:PoolClient,id:string,customerSnapshotsOnly:boolean){
 const r=(await client.query(`SELECT r.status='restored' AND r.expires_at>clock_timestamp() AND
  ((r.source_kind='snapshot' AND p.kind='snapshot' AND p.verification='verified' AND NOT p.deleting AND p.deleted_at IS NULL)
   OR (r.source_kind='continuous' AND r.stream_generation IS NOT NULL)) AS valid
  FROM backup_recoveries r LEFT JOIN backup_points p ON p.id=r.point_id WHERE r.id=$1`,[id])).rows[0];if(!r?.valid)backupFail('unavailable');
 await snapshotBinding(client,await recovery(client,id,customerSnapshotsOnly),'unavailable');
}
function bound(row:Record<string,any>,c:ReplacementClaims){if(row.public_key!==c.publicKey||row.peer_public_key!==c.peerPublicKey||row.node_id!==c.nodeId)backupFail('conflict');}
function view(r:Record<string,any>,p:Record<string,any>){return p.result??{requestId:r.id,pointId:r.point_id,source:r.source_kind==='continuous'?{kind:'continuous',recoverableAt:r.stream_recoverable_at.toISOString(),sourceNodeId:r.stream_source_node_id}:{kind:'snapshot',pointId:r.point_id},venueId:r.venue_id,oldInstallationId:p.old_installation_id,nodeId:p.node_id,environment:r.environment,publicKey:p.public_key,peerPublicKey:p.peer_public_key,state:'awaiting_owner',expiresAt:r.expires_at.toISOString(),organisationName:r.organisation_name,legalBusinessName:r.business_name,registration:null};}
export class ReplacementStore {
 readonly planMode:PlanMode;readonly pool:Pool;readonly vault:BackupKeyVault;readonly origin:string;readonly #customerSnapshotsOnly:boolean;readonly #customerGuestMenu:boolean;readonly #customerLive:boolean;
 constructor(pool:Pool,vault:BackupKeyVault,origin:string,planMode:PlanMode='existing',customerSnapshotsOnly=false,customerGuestMenu=false,customerLive=false){this.#customerLive=customerLive;this.planMode=planMode;this.#customerGuestMenu=customerGuestMenu;this.#customerSnapshotsOnly=customerSnapshotsOnly;this.pool=pool;this.vault=vault;this.origin=origin;}
 async authenticate(action:'prepare'|'status'|'reissue',envelope:ReplacementEnvelope){
  const c=claims(this.origin,action,envelope),r=(await this.pool.query('SELECT target_public_key FROM backup_recoveries WHERE id=$1',[c.id])).rows[0];
  if(!r||!verify(null,decode(envelope.payload,action==='status'?4096:60000),publicKey(r.target_public_key),decode(envelope.signature,86)))backupFail('invalid_proof');return c;
 }
 async #locked(client:PoolClient,id:string,action:'prepare'|'status'|'reissue'|'complete',token?:string,csrf?:string){
  // Recovery request locks precede owner/session and resource locks, as in recovery approval.
  await client.query('SELECT id FROM backup_recovery_requests WHERE id=$1 FOR UPDATE',[id]);
  const r=await recovery(client,id,this.#customerSnapshotsOnly);
  if(token!==undefined){const s=await resolveSession(client,token,{csrfToken:csrf,touch:false});if(s.accountId!==r.account_id)backupFail('permission_denied');}
  await permission(client,r.account_id,r.venue_id,token!==undefined);
  await backupPlan(client,r.venue_id,this.planMode);
  if(r.kind==='snapshot')await lockVerificationPolicy(client);
  // Serialize changes to the current installation without blocking monitor foreign-key checks.
  await client.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[r.venue_id]);
  const old=(await client.query('SELECT * FROM installations WHERE venue_id=$1 AND superseded_by IS NULL FOR UPDATE',[r.venue_id])).rows[0];
  if(!old)backupFail('unavailable');
  const l=await lockVenue(client,r.venue_id,this.#customerSnapshotsOnly);
  const p=(await client.query('SELECT * FROM installation_replacements WHERE id=$1 FOR UPDATE',[id])).rows[0];
  // The old box is already revoked when the replacement repeats a completed request.
  if(this.#customerSnapshotsOnly&&r.kind==='continuous'&&!p?.result&&!(p&&action==='status')&&
     (!this.#customerLive||!await customerLiveAllowed(client,r.venue_id)))backupFail('permission_denied');
  return {r:{...r,environment:l.environment},old,l,p};
 }
 async #activeInstallation(client:PoolClient,p:Record<string,any>){
  if(!(await client.query('SELECT id FROM installations WHERE id=$1 AND revoked_at IS NULL AND superseded_by IS NULL FOR SHARE',[p.result.registration.installationId])).rowCount)backupFail('revoked');
 }
 async #activeResult(client:PoolClient,p:Record<string,any>){
  await this.#activeInstallation(client,p);
  await snapshotBinding(client,await recovery(client,p.id,this.#customerSnapshotsOnly),'unavailable');
  return p.result;
 }
 async machine(action:'prepare'|'status'|'reissue',envelope:ReplacementEnvelope){
  const c=await this.authenticate(action,envelope);
  return transaction(this.pool,async client=>{
   await client.query('SELECT id FROM backup_recovery_requests WHERE id=$1 FOR UPDATE',[c.id]);
   const prior=(await client.query('SELECT * FROM installation_replacements WHERE id=$1',[c.id])).rows[0];
   if(prior?.result){
    bound(prior,c);const r=await recovery(client,c.id,this.#customerSnapshotsOnly);
    let environment=r.environment;
    if(this.planMode!=='existing'){await permission(client,r.account_id,r.venue_id);await backupPlan(client,r.venue_id,this.planMode);}
    if(r.kind==='snapshot'){
     await lockVerificationPolicy(client);
     if(this.#customerSnapshotsOnly)await lockCustomerSnapshotVenue(client,r.venue_id);
     // Completion also locks the installation before its backup location.
     await this.#activeInstallation(client,prior);
     environment=(await lockVenue(client,r.venue_id,this.#customerSnapshotsOnly)).environment;
    }
    if(c.environment!==environment)backupFail('permission_denied');
    const result=await this.#activeResult(client,prior);claims(this.origin,action,envelope);return result;
   }
   const {r,old,l,p}=await this.#locked(client,c.id,action);
   if(c.environment!==r.environment)backupFail('permission_denied');
   if(r.source_node_id!==c.nodeId)backupFail('conflict');
   if(p?.result){bound(p,c);const result=await this.#activeResult(client,p);claims(this.origin,action,envelope);return result;}
   await current(client,c.id,this.#customerSnapshotsOnly);
   if(r.kind==='snapshot'&&(r.verification!=='verified'||r.deleting||r.deleted_at))backupFail('unavailable');
   if(l.installation_id!==old.id)backupFail('conflict');
   if(p&&(action!=='reissue'||(p.public_key===c.publicKey&&p.peer_public_key===c.peerPublicKey))){bound(p,c);claims(this.origin,action,envelope);return view(r,p);}
   if(action==='status')backupFail('unavailable');
   if(c.publicKey===r.target_public_key||(await client.query('SELECT 1 FROM installations WHERE public_key=$1 UNION ALL SELECT 1 FROM backup_recoveries WHERE target_public_key=$1 UNION ALL SELECT 1 FROM backup_recovery_requests WHERE public_key=$1',[c.publicKey])).rowCount)backupFail('target_not_fresh');
   if((await client.query('SELECT 1 FROM remote_placements WHERE peer_public_key=$1 UNION ALL SELECT 1 FROM installation_replacements WHERE peer_public_key=$1 OR old_peer_public_key=$1',[c.peerPublicKey])).rowCount)backupFail('target_not_fresh');
   const remote=(await client.query('SELECT peer_public_key FROM remote_placements WHERE venue_id=$1',[r.venue_id])).rows[0];
   const saved=p
    ?(await client.query(`UPDATE installation_replacements SET old_installation_id=$2,public_key=$3,peer_public_key=$4,old_peer_public_key=$5,replacement_chart=$6 WHERE id=$1 RETURNING *`,[c.id,old.id,c.publicKey,c.peerPublicKey,remote?.peer_public_key??null,c.replacementChart??null])).rows[0]
    :(await client.query(`INSERT INTO installation_replacements(id,venue_id,old_installation_id,public_key,peer_public_key,old_peer_public_key,node_id,replacement_chart) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[c.id,r.venue_id,old.id,c.publicKey,c.peerPublicKey,remote?.peer_public_key??null,c.nodeId,c.replacementChart??null])).rows[0];
   await current(client,c.id,this.#customerSnapshotsOnly);claims(this.origin,action,envelope);return view(r,saved);
  }).catch(error=>{if(error?.code==='23505')backupFail('conflict');throw error;});
 }
 async inspect(id:string,token:string,csrf:string){
  if(!uuid(id))backupFail('unavailable');
  return transaction(this.pool,async client=>{
   const r=await recovery(client,id,this.#customerSnapshotsOnly),s=await resolveSession(client,token,{csrfToken:csrf,touch:false});if(s.accountId!==r.account_id)backupFail('permission_denied');await permission(client,s.accountId,r.venue_id,true);
   if(r.kind==='snapshot'){
    await lockVerificationPolicy(client);
    r.environment=(await lockVenue(client,r.venue_id,this.#customerSnapshotsOnly)).environment;
   }
   const p=(await client.query('SELECT * FROM installation_replacements WHERE id=$1',[id])).rows[0];
   if(p)await snapshotBinding(client,r,'unavailable');
   const result=p?view(r,p):null;
   if(p&&!p.result&&r.environment==='production'){
    const contact=await client.query(`SELECT contact.recent FROM installations i ${installationContactSql}
      WHERE i.id=$1 AND i.venue_id=$2`,[p.old_installation_id,r.venue_id]);
    result.recentContact=contact.rows[0]?.recent===true;
    result.hasReplacementChart=!!p.replacement_chart;
   }
   await resolveSession(client,token,{csrfToken:csrf,touch:false});return result;
  });
 }
 async complete(id:string,token:string,csrf:string,input:{oldInstallationId:string;oldServerUnavailable:boolean;confirmReplacement:boolean}){
  if(!uuid(id)||!uuid(input.oldInstallationId))backupFail('invalid_input');if(input.oldServerUnavailable!==true||input.confirmReplacement!==true)backupFail('confirmation_required');
  return transaction(this.pool,async client=>{
   const {r,old,l,p}=await this.#locked(client,id,'complete',token,csrf);
   if(!p)backupFail('unavailable');if(p.old_installation_id!==input.oldInstallationId)backupFail('conflict');
   if(p.result){await resolveSession(client,token,{csrfToken:csrf,touch:false});return this.#activeResult(client,p);}
   await current(client,id,this.#customerSnapshotsOnly);if(old.id!==p.old_installation_id||l.installation_id!==old.id)backupFail('conflict');
   const installationId=randomUUID();
   await client.query('UPDATE installations SET revoked_at=COALESCE(revoked_at,clock_timestamp()),superseded_by=$2, replacement_chart=$3 WHERE id=$1',
    [old.id,installationId,r.environment==='production'?p.replacement_chart:null]);
   await client.query('INSERT INTO installations(id,venue_id,public_key,configuration_revision) VALUES($1,$2,$3,1)',[installationId,r.venue_id,p.public_key]);
   await client.query("INSERT INTO installation_services(installation_id,service,state) VALUES($1,'remote_access','unconfigured'),($1,'continuous_backup','unconfigured'),($1,'retained_snapshots','unconfigured'),($1,'content_translation','ready')",[installationId]);
   const version=l.active_key_version+1;
   await client.query('INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,$2,$3)',[r.venue_id,version,this.vault.create(r.venue_id,version)]);
   await client.query('UPDATE backup_locations SET installation_id=$2,active_key_version=$3 WHERE venue_id=$1',[r.venue_id,installationId,version]);
   await provisionRetainedService(client,installationId,l.bucket,old.id);
   const remote=(await client.query('SELECT * FROM remote_placements WHERE venue_id=$1 FOR UPDATE',[r.venue_id])).rows[0];
   if(remote){
    // Export holds the cell while reading installation ids and routes in separate statements.
    const {rows:[cell]}=await client.query('SELECT id,subnet FROM remote_cells WHERE id=$1 FOR UPDATE',[remote.cell_id]);
    if(remote.installation_id!==old.id||remote.peer_public_key!==p.old_peer_public_key)backupFail('conflict');
    const address=remote.address??await freeAddress(client,cell)??backupFail('unavailable');
    await client.query('UPDATE remote_placements SET installation_id=$2,peer_public_key=$3,address=$4 WHERE venue_id=$1',[r.venue_id,installationId,p.peer_public_key,address]);
    const config=await readRemotePlacement(client,installationId,this.#customerGuestMenu);
    if(!config)backupFail('unavailable');
    await client.query("UPDATE installation_services SET state='provisioning',configuration=$2 WHERE installation_id=$1 AND service='remote_access'",[installationId,{version:1,...config}]);
   }
   await resetInstallationMonitor(client,r.venue_id);
   const result={...view(r,p),state:'complete',registration:{venueId:r.venue_id,installationId,organisationId:r.organisation_id,legalBusinessId:r.legal_business_id}};
   await client.query('UPDATE installation_replacements SET result=$2,completed_at=clock_timestamp() WHERE id=$1',[id,result]);
   await current(client,id,this.#customerSnapshotsOnly);await resolveSession(client,token,{csrfToken:csrf,touch:false});
   await recordSecurityAuditEvent(client,{organisationId:r.organisation_id,venueId:r.venue_id,type:'replacement.approved',actorKind:'account',actorId:r.account_id,subjectKind:'replacement',subjectId:id,sourceId:id});return result;
  }).catch(error=>{if(['installations_public_key_key','remote_placements_peer_public_key_key','installation_replacements_completed_old_key'].some(name=>uniqueViolation(error,name)))backupFail('conflict');throw error;});
 }
}
