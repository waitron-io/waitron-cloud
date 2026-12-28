import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {IdentityError,organisationScopeSql} from '@waitron-cloud/identity';
import {keptPracticeSql,type BackupCatalogue} from '@waitron-cloud/backups/catalogue';
import {keepOrderSql,retentionExpirySql} from '@waitron-cloud/backups/retention';
import type {HttpBindings} from '@hono/node-server';
import type {Context} from 'hono';
import type {Pool,PoolClient} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {type EmailOutbox,recordSecurityAuditEvent,LifecycleStore,requireConnectionProof,transaction} from '@waitron-cloud/registration';
import {readSessionCookie} from './cookies.ts';
import {readAccountBody,readBoundedJsonObject} from './request.ts';
import {AccountHttpError} from './errors.ts';
import {securityHeaders} from './portal.ts';
import type {RateRule} from './rate-limit.ts';
export const exitDownloadSession = (token:string) => createHash('sha256').update(token).digest('hex');
const uuid=(s:string)=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
function cursor(value:string|undefined,venueId:string):string|null{
 if(value===undefined)return null;
 try{
  if(!value.length||value.length>256||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();
  const decoded=Buffer.from(value,'base64url');if(decoded.toString('base64url')!==value)throw Error();
  const fields:unknown=JSON.parse(decoded.toString('utf8'));
  if(!Array.isArray(fields)||fields.length!==2||fields[0]!==venueId||typeof fields[1]!=='string'||!uuid(fields[1]))throw Error();
  return fields[1];
 }catch{throw new AccountHttpError(400,'invalid_input');}
}
async function deletionBody(request:Request):Promise<{venueId:string;pointIds:string[]}>{
 const {venueId,pointIds,...rest}=await readBoundedJsonObject(request);
 if(typeof venueId!=='string'||!Array.isArray(pointIds)||Object.keys(rest).length||pointIds.length<1||pointIds.length>400
  ||!pointIds.every(id=>typeof id==='string'&&uuid(id))||new Set(pointIds).size!==pointIds.length)throw new AccountHttpError(400,'invalid_input');
 return {venueId,pointIds};
}
async function ownerVenue(client:PoolClient,venueId:string,accountId:string):Promise<string>{
 // Hold ownership through the metadata read so a concurrent revocation cannot pass unnoticed.
 const {rows}=await client.query(`SELECT v.environment FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id WHERE v.id=$1 AND m.account_id=$2 AND m.is_owner AND ${organisationScopeSql('m.account_id','m.organisation_id')} FOR SHARE OF m`,[venueId,accountId]);
 if(!rows[0])throw new AccountHttpError(403,'permission_denied');
 return rows[0].environment;
}
/** Sends an interim answer every ten seconds, so the proxy keeps waiting for a file that is still being prepared. */
async function whilePreparing<T>(reply:HttpBindings['outgoing']|undefined,work:Promise<T>):Promise<T>{
 const beat=setInterval(()=>{if(reply&&!reply.headersSent&&!reply.destroyed)reply.writeProcessing();},10_000);
 try{return await work;}finally{clearInterval(beat);}
}
export async function backupResponse(c:Context<{Bindings:HttpBindings}>,options:{pool:Pool;origin:string;consume:(rules:RateRule[])=>Promise<void>;outbox:EmailOutbox;backups:BackupCatalogue|undefined;ownerDeletion:boolean;exports:BackupCatalogue|undefined;exitDownloads?:BackupCatalogue|undefined}):Promise<Response>{
 const {pool,origin,consume,backups,exports,outbox}=options;
 const action=c.req.path.slice('/api/account/backups/'.length);
 const exporting=action==='export';
 const exitDownloads=exporting?exports:options.exitDownloads;
 const range=exitDownloads?.exitRangesEnabled&&['download-range/start','download-range/read','download-range/release'].includes(action);
 if(action==='delete'?!backups:action!=='list'&&(!exitDownloads||!exporting&&!range&&!['download','download-key','download-manifest'].includes(action)))throw new AccountHttpError(404,'not_found');
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==origin)throw new AccountHttpError(403,'forbidden');
 const token=readSessionCookie(c,new URL(origin).protocol==='https:')??'',csrfToken=c.req.header('x-csrf-token')??'';
 const fields=action==='list'?['venueId']:['venueId','pointId'];
 if(action==='download-range/read')fields.push('attemptId','offset');
 if(action==='download-range/release')fields.push('attemptId');
 const deletion=action==='delete'?await deletionBody(c.req.raw):undefined;
 const body:Record<string,string>=deletion?{venueId:deletion.venueId}:await readAccountBody(c.req.raw,fields,action==='list'?['cursor']:exporting?['maxBytes']:[]),venueId=body.venueId!;
 if(body.maxBytes!==undefined&&(!/^[1-9]\d*$/.test(body.maxBytes)||!Number.isSafeInteger(Number(body.maxBytes))))throw new AccountHttpError(400,'invalid_input');
 if(!uuid(venueId))throw new AccountHttpError(400,'invalid_input');
 const after=action==='list'?cursor(body.cursor,venueId):null;
 const attemptId=body.attemptId;
 if(attemptId!==undefined&&!uuid(attemptId))throw new AccountHttpError(400,'invalid_input');
 const rangeOwner=range?{session:exitDownloadSession(token),venueId,pointId:body.pointId!}:undefined;
 try{
 const identity=await transaction(pool,client=>resolveSession(client,token,{csrfToken,touch:false}));
 const rangeRead=action==='download-range/read';
 await consume([{scope:rangeRead?'backup-exit-range':'backup-account',subject:identity.accountId,limit:rangeRead?180:30,windowSeconds:60}]);
 if(deletion&&backups){
  await backups.order(venueId,deletion.pointIds,async client=>{
   await ownerVenue(client,venueId,(await requireConnectionProof(client,token,csrfToken)).accountId);
  },async(client,{ids,noneLeft})=>{
   const {rows:[venue]}=await client.query('SELECT organisation_id,display_name FROM venues WHERE id=$1',[venueId]);
   await outbox.enqueueBackupsDeleted(client,venue.organisation_id,identity.accountId,{venueId,venueName:venue.display_name,count:ids.length,noneLeft});
   for(const id of ids)await recordSecurityAuditEvent(client,{organisationId:venue.organisation_id,venueId,type:'backup.deleted',
    actorKind:'account',actorId:identity.accountId,subjectKind:'backup',subjectId:id,sourceId:id});
  });
  return new Response(null,{status:204,headers:securityHeaders});
 }
 if(action!=='list'&&exitDownloads){
  const pointId=body.pointId!;
  if(!uuid(pointId))throw new AccountHttpError(400,'invalid_input');
  const fence=async(client:PoolClient)=>{
   const proof=await requireConnectionProof(client,token,csrfToken);
   if(await ownerVenue(client,venueId,proof.accountId)!=='test'&&!exporting)throw new AccountHttpError(403,'permission_denied');
   if(!(await LifecycleStore.readExitRecovery(client,venueId)).allowed)throw new AccountHttpError(410,'unavailable');
  };
   if(rangeOwner){
    if(action!=='download-range/start'&&await transaction(pool,client=>ownerVenue(client,venueId,identity.accountId))!=='test')
     throw new AccountHttpError(403,'permission_denied');
    if(action==='download-range/start')return Response.json(await exitDownloads.startExitRange(rangeOwner,fence,c.req.raw.signal),{headers:securityHeaders});
    if(action==='download-range/release'){
     await exitDownloads.releaseExitRange(rangeOwner,attemptId!);
     return new Response(null,{status:204,headers:securityHeaders});
    }
    if(!/^\d{1,9}$/.test(body.offset!))throw new AccountHttpError(400,'invalid_input');
    const offset=Number(body.offset);
    const {stream,length,size}=await exitDownloads.readExitRange(rangeOwner,attemptId!,offset,fence,c.req.raw.signal);
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>,{status:206,headers:{...securityHeaders,
     'content-type':'application/octet-stream','content-length':String(length),'content-range':`bytes ${offset}-${offset+length-1}/${size}`}});
   }
   if(action==='download-manifest'){
    const manifest=await exitDownloads.exitArchiveManifest(venueId,pointId,fence);
    return Response.json(manifest,{headers:{...securityHeaders,
     'content-disposition':`attachment; filename="waitron-backup-${pointId}.manifest.json"`}});
   }
   if(action==='download-key'){
    const key=await exitDownloads.exitArchiveKey(venueId,pointId,fence);
    return new Response(key+'\n',{headers:{...securityHeaders,'content-type':'text/plain; charset=utf-8',
     'content-disposition':`attachment; filename="waitron-backup-${pointId}.key"`}});
   }
   const source=exporting?await whilePreparing(c.env.outgoing,exitDownloads.exportSnapshot(venueId,pointId,fence,c.req.raw.signal,async client=>{
    const {rows:[venue]}=await client.query('SELECT organisation_id,display_name FROM venues WHERE id=$1',[venueId]);
    const sourceId=await outbox.enqueueBackupDownload(client,venue.organisation_id,identity.accountId,venueId,venue.display_name);
    await recordSecurityAuditEvent(client,{organisationId:venue.organisation_id,venueId,type:'backup.downloaded',
     actorKind:'account',actorId:identity.accountId,subjectKind:'venue',subjectId:venueId,sourceId});
   },body.maxBytes===undefined?undefined:Number(body.maxBytes))):await exitDownloads.exitArchive(venueId,pointId,fence,c.req.raw.signal);
   try{
    const filename='capturedAt' in source
     ?`waitron-${source.capturedAt.slice(0,19).replace(/[-:]/g,'')}Z-${source.sourceNodeId}-${pointId}.backup.enc`
     :`waitron-backup-${pointId}.backup.enc`;
    const stream=source.open();
    stream.once('close',()=>{void source.dispose().catch(()=>{});});
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>,{headers:{...securityHeaders,
     'content-type':'application/octet-stream','content-length':String('receipt' in source?source.receipt.size:source.size),
     'content-disposition':`attachment; filename="${filename}"`}});
   }catch(error){await source.dispose();throw error;}
 }
 }catch(error){
  const reason=error instanceof Error?error.message:'';
  if(rangeOwner&&attemptId&&exitDownloads&&(
   error instanceof IdentityError&&['session_unavailable','session_expired','enrollment_required','credentials_invalid'].includes(error.code)||
   error instanceof AccountHttpError&&['permission_denied','unavailable'].includes(reason)||
   ['backup.unavailable','backup.unverified','backup.download_too_large'].includes(reason)
  ))await exitDownloads.releaseExitRange(rangeOwner,attemptId).catch(()=>{});
  switch(reason){
   case 'backup.restore_key_unavailable':throw new AccountHttpError(400,'restore_key_unavailable');
   case 'backup.invalid_range':throw new AccountHttpError(400,'invalid_input');
   case 'backup.unverified':throw new AccountHttpError(400,'unverified');
   case 'backup.download_too_large':throw new AccountHttpError(413,'download_too_large');
   case 'backup.in_use':throw new AccountHttpError(409,'backup_in_use');
   case 'backup.local_integration_only':throw new AccountHttpError(403,'permission_denied');
   case 'backup.unavailable':throw new AccountHttpError(410,'unavailable');
   case 'backup.exit_busy':case 'backup.cancelled':case 'backup.key_unavailable':case 'backup.object_invalid':throw new AccountHttpError(503,'temporarily_unavailable',1);
   default:throw error;
  }
 }
 return c.json(await transaction(pool,async client=>{
  const session=await resolveSession(client,token,{csrfToken,touch:false});
  const environment=await ownerVenue(client,venueId,session.accountId);
  // Tombstoned points retain their ordering key, so a cleanup between pages cannot skip history.
  if(after&&!(await client.query('SELECT 1 FROM backup_points WHERE id=$1 AND venue_id=$2',[after,venueId])).rowCount)throw new AccountHttpError(400,'invalid_input');
  const result=await client.query(`SELECT p.id,p.captured_at,p.keep_until,p.ordered_at IS NOT NULL AS deleting,
   CASE WHEN p.keep_until IS NOT NULL AND p.verification='failed' THEN 'failed'
    ELSE COALESCE(qualification.current_verification,'pending') END AS verification,p.retention,
   ${retentionExpirySql} AS expires_at,
   CASE WHEN EXISTS(SELECT 1 FROM backup_recoveries r WHERE r.point_id=p.id AND r.status<>'closed' AND r.expires_at>clock_timestamp()) THEN 'recovery'
    WHEN p.id=(SELECT q.id FROM backup_points q WHERE q.venue_id=$1 AND q.kind='snapshot' AND NOT q.deleting AND q.deleted_at IS NULL ORDER BY ${keepOrderSql('q')} LIMIT 1) THEN 'fallback' ELSE NULL END AS protection
   FROM backup_points p LEFT JOIN backup_point_qualification qualification ON qualification.point_id=p.id WHERE p.venue_id=$1 AND p.kind='snapshot' AND (NOT p.deleting OR p.ordered_at IS NOT NULL OR (${keptPracticeSql})) AND p.deleted_at IS NULL
   AND ($2::uuid IS NULL OR (p.captured_at,p.id)<(SELECT captured_at,id FROM backup_points WHERE id=$2 AND venue_id=$1))
   ORDER BY p.captured_at DESC,p.id DESC LIMIT 401`,[venueId,after]);
  const defaultPoint=(await client.query("SELECT p.id FROM backup_points p JOIN backup_point_qualification q ON q.point_id=p.id WHERE p.venue_id=$1 AND q.current_verification='verified' ORDER BY p.captured_at DESC,p.id DESC LIMIT 1",[venueId])).rows[0];
  const stream=(await client.query(`SELECT s.recoverable_at,s.observed_at,s.source_node_id FROM backup_managed_streams s
   JOIN backup_locations l ON l.venue_id=s.venue_id AND l.installation_id=s.installation_id
   JOIN installations i ON i.id=s.installation_id AND i.configuration_revision=s.configuration_revision
   WHERE s.venue_id=$1 AND i.revoked_at IS NULL AND i.superseded_by IS NULL AND s.generation IS NOT NULL
   AND s.observed_at>clock_timestamp()-interval '5 minutes'`,[venueId])).rows[0];
  const points=result.rows.slice(0,400).map(p=>({id:p.id as string,...(p.keep_until?{practiceUntil:p.keep_until.toISOString()}:{}),capturedAt:p.captured_at.toISOString() as string,verification:p.verification as string,retention:p.retention as string,expiresAt:p.expires_at.toISOString() as string,protection:p.protection as string|null,...(p.deleting?{deleting:true}:{})}));
  const exit=exports||exitDownloads&&environment==='test'?await LifecycleStore.readExitRecovery(client,venueId):undefined;
  await resolveSession(client,token,{csrfToken,touch:false});
  return {venueId,points,...(options.ownerDeletion?{deletionAvailable:true}:{}),...(exports&&exit?.allowed?{exportAvailable:true}:{}),...(exitDownloads&&environment==='test'&&exit?.allowed?{exitDownloadAvailable:true}:{}),...(exit?.window?{exitRecovery:exit.window}:{}),
   nextCursor:result.rows.length>400?Buffer.from(JSON.stringify([venueId,points.at(-1)!.id])).toString('base64url'):null,defaultPointId:defaultPoint?.id??null,
   continuousRecovery:stream?{recoverableAt:stream.recoverable_at.toISOString(),checkedAt:stream.observed_at.toISOString(),sourceNodeId:stream.source_node_id}:null};
 }));
}
