import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {isPairingUuid} from './pairing-proof.ts';
import {InstallationStore} from './installations.ts';
import {createLeaseTrust,InstallationError,readMachineClaims,verifyMachine,verifyLease,type LeaseIssuer,type SignedEnvelope} from './installation-proof.ts';
import {transaction} from './transaction.ts';
import {parseJsonWithUniqueFields} from './json-with-unique-fields.ts';

type NotifyCode=(client:PoolClient,item:import('./account-input.ts').AutomaticCode)=>Promise<void>;
type Action='error-report'|'release-held'|'staff-report'|'staff-description';
interface Report {code:string;source:string;version:string;time:number;count:number;logs:{level:string;code:string;source:string}[]}
interface Installation {public_key:string;venue_id:string;revoked_at:Date|null;superseded_by:string|null;portal_removed_at:Date|null}
export class BoxErrorReportError extends Error{
 readonly code:'invalid_input'|'conflict'|'report_not_found'|'feature_requests_unavailable';
 constructor(code:BoxErrorReportError['code']){super(code);this.code=code;}
}
function invalid():never{throw new BoxErrorReportError('invalid_input');}
function object(value:unknown,keys:string[]):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(',');
}
function code(value:unknown):value is string{return typeof value==='string'&&value.length<=128&&/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/.test(value);}
function source(value:unknown):value is string{
 if(typeof value!=='string'||!value.length||value.length>160)return false;
 const parts=value.split('#');if(parts.length>2||(parts.length===2&&!/^[A-Za-z_$][A-Za-z0-9_$.-]*$/.test(parts[1]!)))return false;
 return parts[0]!.split('/').every(p=>p!=='.'&&p!=='..'&&/^[A-Za-z0-9_$.-]+$/.test(p));
}
export function parseBoxReportVersion(value:unknown):number[]{
 if(typeof value!=='string'||! /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(value))return invalid();
 const result=value.split('.').map(Number);if(result.some(n=>!Number.isSafeInteger(n)||n>2147483647))return invalid();return result;
}
interface StaffReport {version:string;time:number;logs:Report['logs'];details:{device:string;equipment:string[];upgradedAt:number|null;hosting:string};description?:string}
interface StaffDescription {reportId:string;description:string;time?:number}
interface StaffAttachment {value:StaffReport|StaffDescription;text:string}
// Node 26 provides this check; its type stays local to this validator.
const isWellFormed=(text:string)=>(text as string & {isWellFormed():boolean}).isWellFormed();
function description(value:unknown):value is string{
 return typeof value==='string'&&isWellFormed(value)&&value.trim().length>0&&[...value].length<=2000
  &&Buffer.byteLength(value)<=8192&&!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(value);
}
function staffTime(value:unknown,now:number):value is number{
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=now+60000;
}
interface AttachmentDescriptor {kind?: 'feature-request'; bodyBytes: number; bodySha256: string}
function attachmentDescriptor(action: Action, signed: string): AttachmentDescriptor|null {
 if (action !== 'staff-report' && action !== 'staff-description') return null;
 let value: unknown;
 try {
  value = JSON.parse(signed);
  if (value && typeof value === 'object' && 'kind' in value) value = parseJsonWithUniqueFields(signed);
 } catch { return null; }
 const fields = ['version', 'bodySha256', 'bodyBytes'];
 const tagged = !!value && typeof value === 'object' && 'kind' in value;
 if (tagged) fields.push('kind');
 if (!object(value, fields) || value.version !== 1 || typeof value.bodySha256 !== 'string'
  || !/^[a-f0-9]{64}$/.test(value.bodySha256) || typeof value.bodyBytes !== 'number'
  || !Number.isSafeInteger(value.bodyBytes) || value.bodyBytes < 1
  || (tagged && (action !== 'staff-report' || value.kind !== 'feature-request'))) return null;
 return {bodySha256: value.bodySha256, bodyBytes: value.bodyBytes, ...(tagged ? {kind: 'feature-request'} : {})};
}
function attachmentValue(fingerprint: AttachmentDescriptor, text: string|undefined): unknown {
 if (fingerprint.bodyBytes > 16384) return invalid();
 if (typeof text !== 'string' || !isWellFormed(text) || Buffer.byteLength(text) !== fingerprint.bodyBytes
  || createHash('sha256').update(text).digest('hex') !== fingerprint.bodySha256) throw new InstallationError('invalid_proof');
 try { return parseJsonWithUniqueFields(text); } catch { return invalid(); }
}
function visibleFeatureText(text: string) {
 return !/\p{Bidi_Control}/u.test(text) && !!text.replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim();
}
export function isFeatureRequestDescription(value: unknown): value is string {
 return description(value) && visibleFeatureText(value);
}
function featureText(value: unknown) {
 if (!object(value, ['title', 'description']) || typeof value.title !== 'string' || !isWellFormed(value.title)
  || [...value.title].length > 120 || /[\u0000-\u001f\u007f-\u009f]/u.test(value.title)
  || !visibleFeatureText(value.title) || !isFeatureRequestDescription(value.description)) return invalid();
 return {title: value.title.trim(), description: value.description.trim()};
}
function staffBody(action:'staff-report'|'staff-description', value: unknown, text: string, now:number):StaffAttachment{
 if(action==='staff-description'){
  const keys=['reportId','description'];
  if(value&&typeof value==='object'&&'time' in value)keys.push('time');
  if(!object(value,keys)||!isPairingUuid(value.reportId)||!description(value.description)||('time' in value&&!staffTime(value.time,now)))return invalid();
  return {value:value as unknown as StaffDescription,text};
 }
 const keys=['version','time','logs','details'];
 if(value&&typeof value==='object'&&'description' in value)keys.push('description');
 if(!object(value,keys)||!staffTime(value.time,now)
  ||!Array.isArray(value.logs)||value.logs.length>8)return invalid();
 parseBoxReportVersion(value.version);
 for(const log of value.logs)if(!object(log,['level','code','source'])||typeof log.level!=='string'||!['debug','info','warn','error'].includes(log.level)||!code(log.code)||!source(log.source))return invalid();
 const d=value.details;
 if(!object(d,['device','equipment','upgradedAt','hosting'])||typeof d.device!=='string'||!['till','dashboard','setup','server','unknown'].includes(d.device)
  ||!Array.isArray(d.equipment)||d.equipment.length>16||d.equipment.some(k=>!['printer','card_reader','other'].includes(k))
  ||typeof d.hosting!=='string'||!['hosted','on_prem','unknown'].includes(d.hosting)
  ||(d.upgradedAt!==null&&(!Number.isSafeInteger(d.upgradedAt)||Number(d.upgradedAt)<0||Number(d.upgradedAt)>now+60000))
  ||('description' in value&&!description(value.description)))return invalid();
 return {value:value as unknown as StaffReport,text};
}
function body(action:Action,text:string,now:number):Report|{version:string}{
 let v:unknown;try{v=JSON.parse(text);}catch{return invalid();}
 if(Buffer.byteLength(text)>4096||JSON.stringify(v)!==text)return invalid();
 if(action==='release-held'){
  if(!object(v,['version']))return invalid();parseBoxReportVersion(v.version);return v as {version:string};
 }
 if(!object(v,['code','source','version','time','count','logs'])||!code(v.code)||!source(v.source)
  ||!Number.isSafeInteger(v.time)||Number(v.time)<0||Number(v.time)>now+60000
  ||!Number.isSafeInteger(v.count)||Number(v.count)<1||Number(v.count)>1000000||!Array.isArray(v.logs)||v.logs.length>8)return invalid();
 parseBoxReportVersion(v.version);
 for(const log of v.logs)if(!object(log,['level','code','source'])||!['debug','info','warn','error'].includes(String(log.level))||!code(log.code)||!source(log.source))return invalid();
 return v as unknown as Report;
}

// Read the last committed owner without waiting on membership while the venue is locked.
const receiptOwnerJoin=`FROM venues v LEFT JOIN organisation_memberships m
 ON m.organisation_id=v.organisation_id AND m.is_owner`;

/** Report identities belong here: installation_operations also feeds customer usage. */
export class BoxErrorReports{
 readonly #pool:Pool;readonly #origin:string;readonly #trusted:ReadonlyMap<string,string>;readonly #installations:InstallationStore;readonly #featureCountry:string|undefined;
 readonly #notify:NotifyCode|undefined;
 constructor(pool:Pool,issuer:LeaseIssuer,origin:string,trusted=createLeaseTrust(issuer),featureCountry?:string,notify?:NotifyCode){
  this.#notify=notify;
  this.#featureCountry=featureCountry;this.#pool=pool;this.#origin=origin;this.#trusted=trusted;this.#installations=new InstallationStore(pool,issuer,origin,trusted);
 }
 async authenticate(action:Action,envelope:SignedEnvelope){
  const claims=await this.#installations.authenticate(action,envelope);
  return {...claims,featureRequest:attachmentDescriptor(action,claims.body)?.kind==='feature-request'};
 }
 #verify(action:Action,envelope:SignedEnvelope,row:Installation,environment:string,installationId:string){
  const now=Date.now(),claims=verifyMachine(envelope,row.public_key,this.#origin,action,now);
  if(row.revoked_at||row.superseded_by)throw new InstallationError('revoked');
  let lease:unknown;try{lease=JSON.parse(claims.lease);}catch{throw new InstallationError('invalid_proof');}
  if(JSON.stringify(lease)!==claims.lease)throw new InstallationError('invalid_proof');
  const live=verifyLease(lease,this.#trusted,this.#origin,now);
  if(live.installationId!==installationId||live.venueId!==row.venue_id||live.environment!==environment||live.publicKey!==row.public_key)throw new InstallationError('invalid_proof');
  return claims;
 }
 async execute(action:Action,envelope:SignedEnvelope,externalBody?:string):Promise<{accepted:true}|{received:true}|{version:string;held:boolean}>{
  const routing=readMachineClaims(envelope);
  return transaction(this.#pool,async client=>{
   const initial=(await client.query<Installation>('SELECT public_key,venue_id FROM installations WHERE id=$1',[routing.installationId])).rows[0];
   if(!initial)throw new InstallationError('invalid_proof');
   const preliminary=verifyMachine(envelope,initial.public_key,this.#origin,action);
   const descriptor=attachmentDescriptor(action,preliminary.body);
   // Parent before child matches venue writers; the shared parent lock keeps lease environment stable.
   const venue=(await client.query<{environment:string}>('SELECT environment FROM venues WHERE id=$1 FOR SHARE',[initial.venue_id])).rows[0];
   // The business country stays fixed. Setup can edit business details before locking the venue.
   const country=descriptor?.kind&&this.#featureCountry&&venue?.environment==='test'
    ? (await client.query<{country_code:string|null}>(`SELECT b.country_code FROM venues v JOIN legal_businesses b ON b.id=v.legal_business_id
       WHERE v.id=$1`,[initial.venue_id])).rows[0]?.country_code
    : null;
   const row=(await client.query<Installation>('SELECT public_key,venue_id,revoked_at,superseded_by,portal_removed_at FROM installations WHERE id=$1 FOR UPDATE',[routing.installationId])).rows[0];
   if(!row||!venue||row.venue_id!==initial.venue_id)throw new InstallationError('invalid_proof');
   const claims=this.#verify(action,envelope,row,venue.environment,routing.installationId);
   if(action==='staff-report'||action==='staff-description'){
    if(!descriptor)throw new InstallationError('invalid_proof');
    const attached=attachmentValue(descriptor,externalBody);
    if(descriptor.kind==='feature-request'){
     if(!country||country!==this.#featureCountry||row.portal_removed_at)throw new BoxErrorReportError('feature_requests_unavailable');
     await this.#feature(client,country,routing.installationId,venue.environment,initial.venue_id,claims.operationId,descriptor.bodySha256,
      featureText(attached),externalBody!,new Date(claims.issuedAt));
    }else{
     const attachment=staffBody(action,attached,externalBody!,Date.now());
     await this.#staff(client,action,routing.installationId,initial.venue_id,venue.environment,claims.operationId,claims.body,attachment);
    }
    this.#verify(action,envelope,row,venue.environment,routing.installationId);return {received:true};
   }
   const value=body(action,claims.body,Date.now());
   const parts=parseBoxReportVersion(value.version);
   if(action==='error-report'){
    const report=value as Report,digest=createHash('sha256').update(JSON.stringify([action,claims.body])).digest('hex');
    const prior=(await client.query(`SELECT digest,kind,operation_id FROM installation_error_reports
     WHERE installation_id=$1 AND (operation_id=$2 OR description_operation_id=$2)
     UNION ALL
     SELECT digest,'feature-request',operation_id FROM country_feature_requests WHERE installation_id=$1 AND operation_id=$2`,
    [routing.installationId,claims.operationId])).rows[0];
    if(prior&&(prior.digest!==digest||prior.kind!=='automatic'||prior.operation_id!==claims.operationId))throw new BoxErrorReportError('conflict');
    if(!prior&&this.#notify){
     await client.query('SAVEPOINT automatic_notice');
     try{
      const {rows:[business]}=await client.query(`SELECT b.country_code FROM venues v LEFT JOIN legal_businesses b ON b.id=v.legal_business_id WHERE v.id=$1`,[initial.venue_id]);
      const item={country:business.country_code,environment:venue.environment,code:report.code};
      const known=()=>client.query(`SELECT 1 FROM installation_error_reports r JOIN installations i ON i.id=r.installation_id
       JOIN venues v ON v.id=i.venue_id LEFT JOIN legal_businesses b ON b.id=v.legal_business_id
       WHERE r.kind='automatic' AND r.environment=$1 AND r.code=$2 AND b.country_code IS NOT DISTINCT FROM $3 LIMIT 1`,
       [item.environment,item.code,item.country]);
      if(!(await known()).rowCount){
       await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify(item)]);
       if(!(await known()).rowCount)await this.#notify(client,item);
      }
     }catch{
      await client.query('ROLLBACK TO automatic_notice');
      console.warn('Cloud automatic error notice failed');
     }
     await client.query('RELEASE SAVEPOINT automatic_notice');
    }
    if(!prior)await client.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,version_major,version_minor,version_patch,reported_at,occurrences,logs,automatic_receipt_owner_id,automatic_report_body)
     SELECT $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,m.account_id,
      CASE WHEN m.account_id IS NOT NULL THEN $14::text END
     ${receiptOwnerJoin} AND $4='test' AND m.owner_since <= $11
     WHERE v.id=$1`,
    [initial.venue_id,routing.installationId,claims.operationId,venue.environment,digest,report.code,report.source,...parts,new Date(report.time),
     report.count,JSON.stringify(report.logs),venue.environment==='test'?claims.body:null]);
    this.#verify(action,envelope,row,venue.environment,routing.installationId);return {accepted:true};
   }
   const result=await client.query<{held:boolean}>(`WITH predecessor AS MATERIALIZED (
     SELECT version_major,version_minor,version_patch,count(DISTINCT installation_id)::numeric AS boxes
     FROM installation_error_reports WHERE environment=$1 AND kind='automatic'
      AND (version_major,version_minor,version_patch)<($2::integer,$3::integer,$4::integer)
      AND EXISTS(SELECT 1 FROM installation_error_reports WHERE environment=$1 AND kind='automatic'
       AND (version_major,version_minor,version_patch)=($2::integer,$3::integer,$4::integer))
     GROUP BY 1,2,3 HAVING count(DISTINCT installation_id)>=2
     ORDER BY version_major DESC,version_minor DESC,version_patch DESC LIMIT 1
    ), reports AS MATERIALIZED (
     SELECT installation_id,code,occurrences,version_major,version_minor,version_patch FROM installation_error_reports
     WHERE environment=$1 AND kind='automatic' AND (version_major,version_minor,version_patch)=($2::integer,$3::integer,$4::integer)
      AND EXISTS(SELECT 1 FROM predecessor)
     UNION ALL
     SELECT r.installation_id,r.code,r.occurrences,r.version_major,r.version_minor,r.version_patch
     FROM installation_error_reports r JOIN predecessor p USING(version_major,version_minor,version_patch) WHERE r.environment=$1 AND r.kind='automatic'
    ), versions AS (
     SELECT version_major,version_minor,version_patch,count(DISTINCT installation_id)::numeric AS boxes FROM reports GROUP BY 1,2,3
    ), current_errors AS (
     SELECT code,sum(occurrences)::numeric AS n,count(DISTINCT installation_id) AS boxes FROM reports
     WHERE version_major=$2 AND version_minor=$3 AND version_patch=$4
      AND NOT starts_with(code,'fiscal.unreadable_reply.') GROUP BY code
    ), prior_errors AS (
     SELECT r.code,sum(r.occurrences)::numeric AS n FROM reports r JOIN predecessor p USING(version_major,version_minor,version_patch) GROUP BY r.code
    ) SELECT EXISTS(SELECT 1 FROM current_errors c CROSS JOIN predecessor p
      JOIN versions v ON v.version_major=$2 AND v.version_minor=$3 AND v.version_patch=$4
      LEFT JOIN prior_errors old ON old.code=c.code
      WHERE c.n>=5 AND c.boxes>=2 AND (old.code IS NULL OR c.n*p.boxes>=2*old.n*v.boxes)) AS held`,[venue.environment,...parts]);
   this.#verify(action,envelope,row,venue.environment,routing.installationId);
   return {version:value.version,held:result.rows[0]!.held};
  });
 }
 // The installation lock gives features and bug reports a shared operation namespace.
 async #featureDigest(client:PoolClient,installationId:string,operationId:string):Promise<string|undefined>{
  const {rows}=await client.query<{digest:string}>('SELECT digest FROM country_feature_requests WHERE installation_id=$1 AND operation_id=$2',
   [installationId,operationId]);
  return rows[0]?.digest;
 }
 async #feature(client:PoolClient,country:string,installationId:string,environment:string,venueId:string,operationId:string,digest:string,
  {title,description}:ReturnType<typeof featureText>,exactBody:string,reportedAt:Date){
  if((await client.query('SELECT 1 FROM installation_error_reports WHERE installation_id=$1 AND (operation_id=$2 OR description_operation_id=$2)',
   [installationId,operationId])).rowCount)throw new BoxErrorReportError('conflict');
  const prior=await this.#featureDigest(client,installationId,operationId);
  if(prior){
   if(prior!==digest)throw new BoxErrorReportError('conflict');
   return;
  }
  // Only the first delivery fixes the receipt owner, proof time and exact attachment.
  await client.query(`INSERT INTO country_feature_requests
   (country_code,environment,venue_id,installation_id,operation_id,digest,title,description,receipt_body,reported_at,received_at,receipt_owner_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp(),
    (SELECT m.account_id FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id
     WHERE v.id=$3 AND m.is_owner))`,[country,environment,venueId,installationId,operationId,digest,title,description,exactBody,reportedAt]);
 }
 async #staff(client:PoolClient,action:'staff-report'|'staff-description',installationId:string,venueId:string,environment:string,operationId:string,signed:string,{value,text}:StaffAttachment){
  if(await this.#featureDigest(client,installationId,operationId))throw new BoxErrorReportError('conflict');
  const digest=createHash('sha256').update(JSON.stringify([action,signed])).digest('hex');
  let target:{description:string|null;staff_receipt_owner_id:string|null}|undefined;
  if(action==='staff-description'){
   target=(await client.query<{description:string|null;staff_receipt_owner_id:string|null}>("SELECT description,staff_receipt_owner_id FROM installation_error_reports WHERE installation_id=$1 AND operation_id=$2 AND environment=$3 AND kind='staff'",[installationId,(value as StaffDescription).reportId,environment])).rows[0];
   if(!target)throw new BoxErrorReportError('report_not_found');
  }
  // The installation lock serialises both operation-ID columns, including cross-kind retries.
  const prior=(await client.query('SELECT operation_id,environment,kind,digest,description_operation_id,description_digest FROM installation_error_reports WHERE installation_id=$1 AND (operation_id=$2 OR description_operation_id=$2)',[installationId,operationId])).rows[0];
  if(prior){
   const identical=action==='staff-report'?prior.operation_id===operationId&&prior.kind==='staff'&&prior.digest===digest
    :prior.description_operation_id===operationId&&prior.description_digest===digest;
   if(!identical||prior.environment!==environment)throw new BoxErrorReportError('conflict');return;
  }
  const owner=(await client.query<{account_id:string|null}>(`SELECT m.account_id ${receiptOwnerJoin} WHERE v.id=$1`,[venueId])).rows[0]?.account_id??null;
  if(action==='staff-description'){
   if(target!.description!==null)throw new BoxErrorReportError('conflict');
   const d=value as StaffDescription,copy=owner!==null&&owner===target!.staff_receipt_owner_id;
   await client.query(`UPDATE installation_error_reports SET description=$3,description_operation_id=$4,description_digest=$5,
    staff_description_body=$6,staff_description_at=CASE WHEN $6::text IS NOT NULL THEN COALESCE($7::timestamptz,clock_timestamp()) END
    WHERE installation_id=$1 AND operation_id=$2`,[installationId,d.reportId,d.description,operationId,digest,copy?text:null,d.time===undefined?null:new Date(d.time)]);
  }else{
   const r=value as StaffReport;
   await client.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,logs,details,description,staff_receipt_owner_id,staff_report_body)
    VALUES($1,$2,$3,$4,'staff',$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[installationId,operationId,environment,digest,...parseBoxReportVersion(r.version),new Date(r.time),JSON.stringify(r.logs),JSON.stringify(r.details),r.description??null,owner,text]);
  }
 }
}
