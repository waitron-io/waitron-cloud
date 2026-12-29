import {organisationScopeSql} from '@waitron-cloud/identity';
import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {transaction} from './transaction.ts';

export type SecurityAuditEventType='backup.deleted'|'backup.downloaded'|'pairing.cloud_approved'|'pairing.local_approved'|'installation.credentials_renewed'|'installation.revoked'|'recovery.approved'|'replacement.approved'|'support.granted'|'support.revoked'|'support.accessed'
 |'venue.viewed'|'venue.address_lookup_stopped'|'venue.address_lookup_allowed'|'venue.paid_mail_resumed'|'feature_request.hidden'|'feature_request_comment.hidden'
 |'installation.staff_reports_read'|'installation.staff_reports_listed'|'account.email_displayed'
 |'installation.bug_status_changed'|'installation.bug_status_change_refused'
 |'venue.view_refused'|'venue.address_lookup_refused'|'venue.paid_mail_resume_refused'|'feature_request.hide_refused'|'feature_request_comment.hide_refused';
export type SecurityAuditActorKind='account'|'installation'|'local_authority'|'platform_account';
export type SecurityAuditSubjectKind='pairing_request'|'installation'|'recovery'|'replacement'|'support_grant'|'venue'|'feature_request'|'feature_request_comment'|'account'|'backup';
export interface BugStatusChange {reportVersion:string;status:'open'|'in_progress'|'fixed';fixedVersion:string|null}
export interface SecurityAuditInput {
 organisationId:string;venueId:string|null;type:SecurityAuditEventType;actorKind:SecurityAuditActorKind;actorId:string;
 subjectKind:SecurityAuditSubjectKind;subjectId:string;sourceId:string;bugStatusChange?:BugStatusChange;
}
export interface SecurityAuditEvent extends Omit<SecurityAuditInput,'sourceId'>{id:string;occurredAt:string;venueName:string|null;isYou:boolean}
export interface SecurityAuditPage {version:1;events:SecurityAuditEvent[];nextCursor:string|null}
export class SecurityAuditError extends Error {
 readonly code:'invalid_input'|'permission_denied'|'security_audit_conflict';
 constructor(code:SecurityAuditError['code']){super(code);this.name='SecurityAuditError';this.code=code;}
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const shapes:Record<SecurityAuditEventType,{actors:SecurityAuditActorKind[];subject:SecurityAuditSubjectKind;venue:'required'|'forbidden'|'optional'}>={
 'backup.deleted':{actors:['account'],subject:'backup',venue:'required'},
 'backup.downloaded':{actors:['account'],subject:'venue',venue:'required'},
 'pairing.cloud_approved':{actors:['account'],subject:'pairing_request',venue:'forbidden'},
 'pairing.local_approved':{actors:['local_authority','installation'],subject:'pairing_request',venue:'required'},
 'installation.credentials_renewed':{actors:['installation'],subject:'installation',venue:'required'},
 'installation.revoked':{actors:['account','installation'],subject:'installation',venue:'required'},
 'recovery.approved':{actors:['account'],subject:'recovery',venue:'required'},
 'replacement.approved':{actors:['account'],subject:'replacement',venue:'required'},
 'support.granted':{actors:['account'],subject:'support_grant',venue:'optional'},
 'support.revoked':{actors:['account'],subject:'support_grant',venue:'optional'},
 'support.accessed':{actors:['platform_account'],subject:'support_grant',venue:'optional'},
 'venue.viewed':{actors:['platform_account'],subject:'venue',venue:'required'},
 'venue.address_lookup_stopped':{actors:['platform_account'],subject:'venue',venue:'required'},
 'venue.address_lookup_allowed':{actors:['platform_account'],subject:'venue',venue:'required'},
 'venue.paid_mail_resumed':{actors:['installation','platform_account'],subject:'venue',venue:'required'},
 'feature_request.hidden':{actors:['platform_account'],subject:'feature_request',venue:'required'},
 'feature_request_comment.hidden':{actors:['platform_account'],subject:'feature_request_comment',venue:'required'},
 'installation.staff_reports_read':{actors:['platform_account'],subject:'installation',venue:'required'},
 'installation.staff_reports_listed':{actors:['platform_account'],subject:'installation',venue:'required'},
 'installation.bug_status_changed':{actors:['platform_account'],subject:'installation',venue:'required'},
 'installation.bug_status_change_refused':{actors:['platform_account'],subject:'installation',venue:'required'},
 'account.email_displayed':{actors:['platform_account'],subject:'account',venue:'required'},
 'venue.view_refused':{actors:['platform_account'],subject:'venue',venue:'required'},
 'venue.address_lookup_refused':{actors:['platform_account'],subject:'venue',venue:'required'},
 'venue.paid_mail_resume_refused':{actors:['platform_account'],subject:'venue',venue:'required'},
 'feature_request.hide_refused':{actors:['platform_account'],subject:'feature_request',venue:'required'},
 'feature_request_comment.hide_refused':{actors:['platform_account'],subject:'feature_request_comment',venue:'required'},
};
function invalid():never{throw new SecurityAuditError('invalid_input');}
export function securityAuditSourceId(type:SecurityAuditEventType,...ids:string[]):string{
 if(!shapes[type]||ids.length<1||!ids.every(id=>uuid.test(id)))return invalid();
 const bytes=createHash('sha256').update(['waitron-security-audit-source-v1',type,...ids].join('\0')).digest().subarray(0,16);
 bytes[6]=(bytes[6]!&0x0f)|0x50;bytes[8]=(bytes[8]!&0x3f)|0x80;const hex=bytes.toString('hex');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
function validate(input:SecurityAuditInput){
 if(!input||typeof input!=='object')invalid();
 const {bugStatusChange,...scope}=input;
 if(Object.keys(scope).sort().join(',')!=='actorId,actorKind,organisationId,sourceId,subjectId,subjectKind,type,venueId')invalid();
 if(input.type==='installation.bug_status_changed'){
  if(!bugStatusChange||typeof bugStatusChange!=='object'||Object.keys(bugStatusChange).sort().join(',')!=='fixedVersion,reportVersion,status')invalid();
 }else if(Object.hasOwn(input,'bugStatusChange'))invalid();
 if(![input.organisationId,input.actorId,input.subjectId,input.sourceId].every(id=>typeof id==='string'&&uuid.test(id)))invalid();
 if(input.venueId!==null&&(typeof input.venueId!=='string'||!uuid.test(input.venueId)))invalid();
 const shape=shapes[input.type],hasVenue=input.venueId!==null;
 if(!shape||!shape.actors.includes(input.actorKind)||shape.subject!==input.subjectKind
  ||shape.venue==='required'&&!hasVenue||shape.venue==='forbidden'&&hasVenue)invalid();
}
interface Row {id:string;occurred_at:Date;occurred_at_cursor:string;organisation_id:string;venue_id:string|null;event_type:SecurityAuditEventType;actor_kind:SecurityAuditActorKind;actor_id:string;subject_kind:SecurityAuditSubjectKind;subject_id:string;source_id:string;
 bug_report_version:string|null;bug_status:BugStatusChange['status']|null;bug_fixed_version:string|null}
const cursorTimeSql=`to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
function same(row:Row,input:SecurityAuditInput){return row.organisation_id===input.organisationId&&row.venue_id===input.venueId&&row.event_type===input.type&&row.actor_kind===input.actorKind&&row.actor_id===input.actorId&&row.subject_kind===input.subjectKind&&row.subject_id===input.subjectId&&row.source_id===input.sourceId
 &&(row.bug_report_version??null)===(input.bugStatusChange?.reportVersion??null)
 &&(row.bug_status??null)===(input.bugStatusChange?.status??null)
 &&(row.bug_fixed_version??null)===(input.bugStatusChange?.fixedVersion??null);}
export async function recordSecurityAuditEvent(client:PoolClient,input:SecurityAuditInput):Promise<{id:string;occurredAt:string}>{
 validate(input);
 if(input.venueId){const venue=(await client.query<{organisation_id:string}>('SELECT organisation_id FROM venues WHERE id=$1',[input.venueId])).rows[0];if(!venue||venue.organisation_id!==input.organisationId)throw new SecurityAuditError('security_audit_conflict');}
 const details=input.bugStatusChange;
 const inserted=await client.query<Row>(`INSERT INTO security_audit_events
  (organisation_id,venue_id,event_type,actor_kind,actor_id,subject_kind,subject_id,source_id${details?',bug_report_version,bug_status,bug_fixed_version':''})
  VALUES($1,$2,$3,$4,$5,$6,$7,$8${details?',$9,$10,$11':''}) ON CONFLICT(event_type,source_id) DO NOTHING RETURNING *,${cursorTimeSql} AS occurred_at_cursor`,
 [input.organisationId,input.venueId,input.type,input.actorKind,input.actorId,input.subjectKind,input.subjectId,input.sourceId,
  ...(details?[details.reportVersion,details.status,details.fixedVersion]:[])]);
 const row=inserted.rows[0]??(await client.query<Row>(`SELECT *,${cursorTimeSql} AS occurred_at_cursor FROM security_audit_events WHERE event_type=$1 AND source_id=$2 FOR SHARE`,[input.type,input.sourceId])).rows[0];
 if(!row||!same(row,input))throw new SecurityAuditError('security_audit_conflict');
 return {id:row.id,occurredAt:row.occurred_at.toISOString()};
}
function decodeCursor(cursor:string|undefined):[string,string]|null{
 if(cursor===undefined)return null;if(typeof cursor!=='string'||cursor.length<1||cursor.length>256||!/^[A-Za-z0-9_-]+$/.test(cursor))return invalid();
 try{const bytes=Buffer.from(cursor,'base64url');if(bytes.toString('base64url')!==cursor)return invalid();const value:unknown=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
  if(!Array.isArray(value)||value.length!==2||typeof value[0]!=='string'||typeof value[1]!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value[0])||new Date(value[0].slice(0,23)+'Z').toISOString()!==value[0].slice(0,23)+'Z'||!uuid.test(value[1]))return invalid();return [value[0],value[1]];
 }catch{return invalid();}
}
const encodeCursor=(row:Row)=>Buffer.from(JSON.stringify([row.occurred_at_cursor,row.id])).toString('base64url');
type HistoryRow=Row&{during_ownership:boolean|null;venue_name:string|null};
function event(row:HistoryRow,accountId:string):SecurityAuditEvent{return {
 venueName:row.venue_name,isYou:row.actor_kind==='account'&&row.actor_id===accountId,
 id:row.id,occurredAt:row.occurred_at.toISOString(),organisationId:row.organisation_id,venueId:row.venue_id,type:row.event_type,actorKind:row.actor_kind,actorId:row.actor_id,subjectKind:row.subject_kind,subjectId:row.subject_id,
 ...(row.during_ownership&&row.bug_report_version&&row.bug_status?{bugStatusChange:{reportVersion:row.bug_report_version,status:row.bug_status,fixedVersion:row.bug_fixed_version}}:{})};}
export class SecurityAuditStore {
 readonly #pool:Pool;constructor(pool:Pool){this.#pool=pool;}
 async page(token:string,input:{organisationId:string;limit:number;cursor?:string;omitRenewals?:boolean}):Promise<SecurityAuditPage>{
  if(!input||typeof input!=='object'||!uuid.test(input.organisationId)||!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>100||(input.omitRenewals!==undefined&&typeof input.omitRenewals!=='boolean')||Object.keys(input).some(key=>!['organisationId','limit','cursor','omitRenewals'].includes(key)))return invalid();
  const cursor=decodeCursor(input.cursor);
  return transaction(this.#pool,async client=>{
   const session=await resolveSession(client,token,{touch:false});
   const membership=(await client.query<{owner_since:string|null}>(`SELECT owner_since::text FROM organisation_memberships WHERE account_id=$1 AND organisation_id=$2 AND is_owner AND ${organisationScopeSql('account_id','organisation_id')} FOR SHARE`,[session.accountId,input.organisationId])).rows[0];
   if(!membership)throw new SecurityAuditError('permission_denied');
   // Keep PostgreSQL's timestamp precision when an event and a transfer share a millisecond.
   const values:unknown[]=[input.organisationId,input.limit+1,membership.owner_since];let where='organisation_id=$1';
   if(input.omitRenewals)where+=" AND event_type<>'installation.credentials_renewed'";
   if(cursor){values.push(cursor[0],cursor[1]);where+=' AND (occurred_at,id)<($4::timestamptz,$5::uuid)';}
   const rows=(await client.query<HistoryRow>(`SELECT *,${cursorTimeSql} AS occurred_at_cursor,
    (SELECT COALESCE(v.display_name,'') FROM venues v WHERE v.id=e.venue_id AND v.organisation_id=e.organisation_id) AS venue_name,
    occurred_at >= $3::timestamptz AS during_ownership FROM security_audit_events e WHERE ${where} ORDER BY occurred_at DESC,id DESC LIMIT $2`,values)).rows;
   await resolveSession(client,token,{touch:false});
   const more=rows.length>input.limit,visible=rows.slice(0,input.limit);
   return {version:1 as const,events:visible.map(row=>event(row,session.accountId)),nextCursor:more?encodeCursor(visible.at(-1)!):null};
  });
 }
}
