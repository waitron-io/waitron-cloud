import {randomUUID} from 'node:crypto';
import type {Context} from 'hono';
import type {Pool,PoolClient} from 'pg';
import {IdentityError,organisationScopeSql,resolveSession} from '@waitron-cloud/identity';
import {AccountActionProofError,BoxErrorReportError,lockPaidMailPause,parseBoxReportVersion,resumePaidMail,type PaidMailPause,recordSecurityAuditEvent,requireAccountActionProof,securityAuditSourceId,staffProblemReports,transaction,type SecurityAuditEventType,type SecurityAuditInput} from '@waitron-cloud/registration';
import {featureRequestCountry,listCountryFeatureRequests,listFeatureRequestComments,lockVisibleFeatureRequest} from './country-feature-requests.ts';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readBoundedJsonObject} from './request.ts';
import {staffReportReceiptScope} from './sent-reports.ts';

const base='/api/account/operator/venues';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const invalid=()=>new AccountHttpError(400,'invalid_input');
const missing=()=>new AccountHttpError(404,'not_found');
const venueScope=`FROM venues v JOIN legal_businesses b ON b.id=v.legal_business_id AND b.organisation_id=v.organisation_id
 WHERE v.environment='test' AND b.country_code=$1`;
const columns=`v.id,v.display_name AS name,v.organisation_id,
 EXISTS(SELECT 1 FROM address_lookup_stopped_venues WHERE venue_id=v.id) AS stopped,
 (SELECT jsonb_build_object('pauseId',p.pause_id,'operatorRequired',p.operator_required)
  FROM paid_mail_pauses p WHERE p.venue_id=v.id AND p.resumed_at IS NULL) AS paid_pause`;
const fold=(sql:string)=>String.raw`lower(regexp_replace(normalize(${sql}, NFD), U&'[\0300-\036f]', '', 'g'))`;
const foldedName=fold('v.display_name'),foldedQuery=fold('$2::text');
const exactName=`${foldedName}=${foldedQuery}`;

type Venue={id:string;name:string|null;organisation_id:string;stopped:boolean;paid_pause:PaidMailPause|null};
type OperatorAuditEvent=Omit<SecurityAuditInput,'actorKind'|'sourceId'>;
const publicVenue=({id,name,stopped,paid_pause}:Venue)=>({id,name,stopped,...(paid_pause?{paidPause:paid_pause}:{})});
const venueEvent=(venue:Venue,actorId:string,type:SecurityAuditEventType):OperatorAuditEvent=>({
 organisationId:venue.organisation_id,venueId:venue.id,type,actorId,subjectKind:'venue',subjectId:venue.id,
});
const audit=(client:PoolClient,event:OperatorAuditEvent)=>recordSecurityAuditEvent(client,{
 ...event,actorKind:'platform_account',sourceId:randomUUID(),
});

async function lockSearchVenue(client:PoolClient,country:string,venueId:string){
 const {rows:[candidate]}=await client.query<{organisation_id:string}>(`SELECT v.organisation_id ${venueScope} AND v.id=$2`,[country,venueId]);
 if(!candidate)throw missing();
 // Owner transfer and demo cleanup take the organisation before changing membership or the venue.
 await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[candidate.organisation_id]);
 const {rows:[venue]}=await client.query<{organisation_id:string}>(`SELECT v.organisation_id ${venueScope}
  AND v.id=$2 AND v.organisation_id=$3 FOR SHARE OF v`,[country,venueId,candidate.organisation_id]);
 if(!venue)throw missing();
 return venue.organisation_id;
}

async function revealOwnerEmail(client:PoolClient,scope:{organisationId:string;venueId:string;actorId:string},ownerAccountId:string){
 const {rows:[owner]}=await client.query<{email:string}>(`
  SELECT c.email FROM organisation_memberships m JOIN cloud_credentials c ON c.account_id=m.account_id
  WHERE m.organisation_id=$1 AND m.account_id=$2 AND m.is_owner AND c.email_verified_at IS NOT NULL`,[scope.organisationId,ownerAccountId]);
 if(!owner)throw missing();
 await audit(client,{...scope,type:'account.email_displayed',subjectKind:'account',subjectId:ownerAccountId});
 return {email:owner.email};
}

type ReportSummaryRow={installation_id:string;operation_id:string;reported_at:Date;version_major:number;version_minor:number;version_patch:number};
async function findReports(client:PoolClient,scope:{organisationId:string;venueId:string;actorId:string}){
 const {rows}=await client.query<ReportSummaryRow>(`
  SELECT r.installation_id,r.operation_id,r.reported_at,r.version_major,r.version_minor,r.version_patch
  FROM installation_error_reports r JOIN installations i ON i.id=r.installation_id
  WHERE i.venue_id=$1 AND r.environment='test' AND r.kind='staff'
  ORDER BY r.received_at DESC,r.installation_id,r.operation_id LIMIT 10`,[scope.venueId]);
 for(const installationId of new Set(rows.map(row=>row.installation_id)))
  await audit(client,{...scope,type:'installation.staff_reports_listed',subjectKind:'installation',subjectId:installationId});
 return {reports:rows.map(row=>({
  installationId:row.installation_id,reportId:row.operation_id,reportedAt:row.reported_at.toISOString(),
  version:[row.version_major,row.version_minor,row.version_patch].join('.'),
 }))};
}

async function findFullReports(pool:Pool,country:string,actorId:string,
 authorize:(client:PoolClient)=>Promise<string>){
 const environment='test';
 const {scope,result}=await transaction(pool,async client=>{
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  await client.query("SET LOCAL statement_timeout='10s'");
  return staffProblemReports(client,environment,country);
 });
 const boxes=[...new Map(scope.map(report=>[report.installationId,report])).values()];
 return transaction(pool,async client=>{
  await client.query("SET LOCAL statement_timeout='10s'");
  await authorize(client);
  if(boxes.length){
   // Cleanup takes the organisation before the venue, installation and reports.
   await client.query('SELECT id FROM organisations WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[boxes.map(box=>box.organisationId)]);
   await client.query('SELECT id FROM venues WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[boxes.map(box=>box.venueId)]);
   await client.query('SELECT id FROM installations WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[boxes.map(box=>box.installationId)]);
   const {rowCount}=await client.query(`SELECT r.operation_id
    FROM jsonb_to_recordset($1::jsonb) AS expected(box uuid,report uuid,venue uuid,organisation uuid,business uuid)
    JOIN installation_error_reports r ON r.installation_id=expected.box AND r.operation_id=expected.report
    JOIN installations i ON i.id=r.installation_id AND i.venue_id=expected.venue
    JOIN venues v ON v.id=i.venue_id AND v.organisation_id=expected.organisation AND v.legal_business_id=expected.business
    JOIN legal_businesses b ON b.id=v.legal_business_id AND b.organisation_id=v.organisation_id
    WHERE r.environment=$2 AND r.kind='staff' AND b.country_code=$3
    ORDER BY r.installation_id,r.operation_id FOR SHARE OF r,b`,[JSON.stringify(scope.map(report=>({
     box:report.installationId,report:report.reportId,venue:report.venueId,organisation:report.organisationId,business:report.businessId,
    }))),environment,country]);
   if(rowCount!==scope.length)throw missing();
   for(const box of boxes.sort((a,b)=>a.organisationId.localeCompare(b.organisationId)||a.installationId.localeCompare(b.installationId))){
    await audit(client,{organisationId:box.organisationId,venueId:box.venueId,type:'installation.staff_reports_read',
     actorId,subjectKind:'installation',subjectId:box.installationId});
   }
  }
  await authorize(client);
  return result;
 });
}

type ActionResult<T>={value:T}|{refusal:Error};
async function recordRefusal<T>(client:PoolClient,events:readonly OperatorAuditEvent[],action:()=>Promise<T>):Promise<ActionResult<T>>{
 await client.query('SAVEPOINT operator_action');
 try{return {value:await action()};}
 catch(error){
  if(!(error instanceof AccountActionProofError||error instanceof IdentityError||
   error instanceof AccountHttpError&&error.status===409))throw error;
  // History may only describe a refusal after the action and its success event have been undone.
  await client.query('ROLLBACK TO SAVEPOINT operator_action');
  for(const event of events)await audit(client,event);
  return {refusal:error};
 }
}
function afterCommit<T>(result:ActionResult<T>):T{
 if('refusal' in result)throw result.refusal;
 return result.value;
}

type BugStatus='open'|'in_progress'|'fixed';
function bugStatusInput(body:Record<string,unknown>):{installationId:string;reportId:string;status:BugStatus;fixedVersion:string|null}{
 const {installationId,reportId,status,fixedVersion}=body;
 if(typeof installationId!=='string'||!uuid.test(installationId)||typeof reportId!=='string'||!uuid.test(reportId)
  ||(status!=='open'&&status!=='in_progress'&&status!=='fixed')||Object.keys(body).length!==(status==='fixed'?5:4))throw invalid();
 if(status!=='fixed'){
  if('fixedVersion' in body)throw invalid();
  return {installationId,reportId,status,fixedVersion:null};
 }
 if(typeof fixedVersion!=='string')throw invalid();
 try{parseBoxReportVersion(fixedVersion);}
 catch(error){if(error instanceof BoxErrorReportError)throw invalid();throw error;}
 return {installationId,reportId,status,fixedVersion};
}

async function changeBugStatus(client:PoolClient,country:string,venueId:string,actorId:string,
 input:ReturnType<typeof bugStatusInput>,prove:(client:PoolClient)=>Promise<unknown>){
 await prove(client);
 const organisationId=await lockSearchVenue(client,country,venueId);
 const {installationId,reportId,status,fixedVersion}=input;
 const box=await client.query(`SELECT i.id FROM installations i JOIN venues v ON v.id=i.venue_id
  JOIN legal_businesses b ON b.id=v.legal_business_id AND b.organisation_id=v.organisation_id
  WHERE b.country_code=$1 AND v.id=$2 AND i.id=$3 FOR SHARE OF i,b`,[country,venueId,installationId]);
 if(!box.rowCount)throw missing();
 const {rows:[report]}=await client.query<Pick<ReportSummaryRow,'version_major'|'version_minor'|'version_patch'>&{bug_status:BugStatus|null;fixed_version:string|null}>(`
  SELECT r.bug_status,r.fixed_version,r.version_major,r.version_minor,r.version_patch FROM installation_error_reports r
  JOIN organisation_memberships m ON m.organisation_id=$3 AND m.is_owner
  WHERE r.installation_id=$1 AND r.operation_id=$2 AND r.environment='test'
   AND ${staffReportReceiptScope('m.account_id','m.owner_since')}
   AND ${organisationScopeSql('m.account_id','m.organisation_id')} FOR NO KEY UPDATE OF r FOR SHARE OF m`,
 [installationId,reportId,organisationId]);
 if(!report){await prove(client);throw missing();}
 const subject={organisationId,venueId,actorId,subjectKind:'installation' as const,subjectId:installationId};
 return recordRefusal(client,[{...subject,type:'installation.bug_status_change_refused'}],async()=>{
  await prove(client);
  if((report.bug_status??'open')!==status||report.fixed_version!==fixedVersion){
   await client.query('UPDATE installation_error_reports SET bug_status=$3,fixed_version=$4 WHERE installation_id=$1 AND operation_id=$2',
    [installationId,reportId,status,fixedVersion]);
   const reportVersion=`${report.version_major}.${report.version_minor}.${report.version_patch}`;
   await audit(client,{...subject,type:'installation.bug_status_changed',bugStatusChange:{reportVersion,status,fixedVersion}});
   await prove(client);
  }
  return {status,fixedVersion};
 });
}

type Boundary={pool:Pool;operator:string|undefined;country:string;featureRequests:boolean;secure:boolean;origin:string;ip:string;consume:(rules:RateRule[])=>Promise<void>};
export async function operatorVenuesResponse(c:Context,o:Boundary|undefined){
 const path=c.req.path,resume=path===base+'/paid-mail-resume';
 const revealEmail=path===base+'/owner-account/reveal-email',listReports=path===base+'/reports/find';
 const changeStatus=path===base+'/reports/status';
 const listFeatures=path===base+'/feature-requests/list',hideFeature=path===base+'/feature-requests/hide';
 const listComments=path===base+'/feature-requests/comments/list',hideComment=path===base+'/feature-requests/comments/hide';
 if(!o||((listFeatures||hideFeature||listComments||hideComment)?!o.featureRequests:
  !resume&&!revealEmail&&!listReports&&!changeStatus&&path!==base+'/read'&&path!==base+'/address-lookup'))throw missing();
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==o.origin)throw new AccountHttpError(403,'forbidden');
 const token=readSessionCookie(c,o.secure)??'',csrfToken=c.req.header('x-csrf-token')??'';
 const authorize=async(client:PoolClient)=>{
  const session=await resolveSession(client,token,{csrfToken,touch:false});
  if(!o.operator||session.accountId!==o.operator)throw new IdentityError('permission_denied');
  return session.accountId;
 };
 const prove=(client:PoolClient)=>requireAccountActionProof(client,token,csrfToken);
 const actor=await transaction(o.pool,authorize);
 await o.consume([{scope:'operator-venue-ip',subject:o.ip,limit:20,windowSeconds:60},
  {scope:'operator-venue-account',subject:actor,limit:30,windowSeconds:300}]);
 const body=await readBoundedJsonObject(c.req.raw,1024);
 if(listFeatures){
  if(Object.keys(body).length)throw invalid();
  return c.json(await transaction(o.pool,async client=>{
   await authorize(client);
   const {rows}=await listCountryFeatureRequests(client,o.country);
   await authorize(client);
   return {requests:rows};
  }));
 }
 if(listComments||hideComment){
  const {requestId,commentId}=body;
  if(typeof requestId!=='string'||!uuid.test(requestId)||Object.keys(body).length!==(hideComment?2:1)
    ||hideComment&&(typeof commentId!=='string'||!uuid.test(commentId)))throw invalid();
  if(listComments)return c.json(await transaction(o.pool,async client=>{
   await authorize(client);
   const comments=await listFeatureRequestComments(client,o.country,requestId);
   await authorize(client);
   return {comments};
  }));
  return c.json(afterCommit(await transaction(o.pool,async client=>{
   await prove(client);
   const parentId=await lockVisibleFeatureRequest(client,o.country,requestId);
   await prove(client);
   if(!parentId)throw missing();
   const {rows:[comment]}=await client.query<{venue_id:string;organisation_id:string;hidden_at:Date|null}>(`
    SELECT c.venue_id,v.organisation_id,c.hidden_at FROM country_feature_request_comments c JOIN venues v ON v.id=c.venue_id
    WHERE c.request_id=$1 AND c.public_id=$2 FOR NO KEY UPDATE OF c`,[parentId,commentId]);
   if(!comment){await prove(client);throw missing();}
   return recordRefusal(client,[{
    organisationId:comment.organisation_id,venueId:comment.venue_id,actorId:actor,
    type:'feature_request_comment.hide_refused',subjectKind:'feature_request_comment',subjectId:commentId as string,
   }],async()=>{
    await prove(client);
    if(!comment.hidden_at){
     await client.query("UPDATE country_feature_request_comments SET text='',hidden_at=clock_timestamp() WHERE public_id=$1",[commentId]);
     const type='feature_request_comment.hidden';
     await recordSecurityAuditEvent(client,{organisationId:comment.organisation_id,venueId:comment.venue_id,type,
      actorKind:'platform_account',actorId:actor,subjectKind:'feature_request_comment',subjectId:commentId as string,
      sourceId:securityAuditSourceId(type,commentId as string)});
     await prove(client);
    }
    return {hidden:true};
   });
  })));
 }
 if(hideFeature){
  const {requestId}=body;
  if(Object.keys(body).length!==1||typeof requestId!=='string'||!uuid.test(requestId))throw invalid();
  return c.json(afterCommit(await transaction(o.pool,async client=>{
   await prove(client);
   const {rows:[request]}=await client.query<{id:string;venue_id:string;organisation_id:string;hidden_at:Date|null}>(`
    SELECT f.id,f.venue_id,v.organisation_id,f.hidden_at FROM country_feature_requests f JOIN venues v ON v.id=f.venue_id
    WHERE ${featureRequestCountry} AND f.public_id=$2 FOR NO KEY UPDATE OF f`,[o.country,requestId]);
   if(!request){await prove(client);throw missing();}
   return recordRefusal(client,[{
    organisationId:request.organisation_id,venueId:request.venue_id,actorId:actor,
    type:'feature_request.hide_refused',subjectKind:'feature_request',subjectId:requestId,
   }],async()=>{
    await prove(client);
    if(!request.hidden_at){
     await client.query('UPDATE country_feature_requests SET hidden_at=clock_timestamp() WHERE id=$1',[request.id]);
     const type='feature_request.hidden';
     await recordSecurityAuditEvent(client,{organisationId:request.organisation_id,venueId:request.venue_id,type,
      actorKind:'platform_account',actorId:actor,subjectKind:'feature_request',subjectId:requestId,
      sourceId:securityAuditSourceId(type,requestId)});
     await prove(client);
    }
    return {hidden:true};
   });
  })));
 }
 const venueId=typeof body.venueId==='string'&&uuid.test(body.venueId)?body.venueId:undefined;
 if(changeStatus){
  if(!venueId)throw invalid();
  const input=bugStatusInput(body);
  return c.json(afterCommit(await transaction(o.pool,client=>changeBugStatus(client,o.country,venueId,actor,input,prove))));
 }
 if(listReports&&'environment' in body){
  if(Object.keys(body).length!==1||body.environment!=='test')throw invalid();
  return c.json(await findFullReports(o.pool,o.country,actor,authorize));
 }
 if(revealEmail||listReports){
  if(!venueId||Object.keys(body).length!==(revealEmail?2:1))throw invalid();
  const {ownerAccountId}=body;
  if(revealEmail&&(typeof ownerAccountId!=='string'||!uuid.test(ownerAccountId)))throw invalid();
  return c.json(await transaction(o.pool,async client=>{
   await authorize(client);
   const organisationId=await lockSearchVenue(client,o.country,venueId);
   const scope={organisationId,venueId,actorId:actor};
   const result=revealEmail?await revealOwnerEmail(client,scope,ownerAccountId as string):await findReports(client,scope);
   await authorize(client);
   return result;
  }));
 }
 if(resume||path===base+'/address-lookup'){
  const {stopped,pauseId}=body;
  if(!venueId||Object.keys(body).length!==2||(resume?typeof pauseId!=='string'||!uuid.test(pauseId):typeof stopped!=='boolean'))throw invalid();
  return c.json(afterCommit(await transaction(o.pool,async client=>{
   await prove(client);
   const {rows:[candidate]}=await client.query<{organisation_id:string}>(`SELECT v.organisation_id ${venueScope} AND v.id=$2`,[o.country,venueId]);
   if(!candidate)throw missing();
   // Setup and admission lock the organisation before its venue.
   await client.query('SELECT id FROM organisations WHERE id=$1 FOR KEY SHARE',[candidate.organisation_id]);
   const {rows:[venue]}=await client.query<Venue>(`SELECT ${columns} ${venueScope}
    AND v.id=$2 AND v.organisation_id=$3 FOR NO KEY UPDATE OF v`,[o.country,venueId,candidate.organisation_id]);
   if(!venue)throw missing();
   return recordRefusal(client,[venueEvent(venue,actor,resume?'venue.paid_mail_resume_refused':'venue.address_lookup_refused')],async()=>{
    if(resume){
     await lockPaidMailPause(client,venueId);
     if(!await resumePaidMail(client,venueId,pauseId as string,{organisationId:venue.organisation_id,kind:'platform_account',id:actor}))
      throw new AccountHttpError(409,'conflict');
     await prove(client);
     return publicVenue({...venue,paid_pause:null});
    }
    const change=await client.query(stopped?
     'INSERT INTO address_lookup_stopped_venues(venue_id) VALUES($1) ON CONFLICT DO NOTHING':
     'DELETE FROM address_lookup_stopped_venues WHERE venue_id=$1',[venueId]);
    const event=change.rowCount?(stopped?'venue.address_lookup_stopped':'venue.address_lookup_allowed'):'venue.viewed';
    await audit(client,venueEvent(venue,actor,event));
    await prove(client);
    return publicVenue({...venue,stopped:stopped as boolean});
   });
  })));
 }
 const query=typeof body.query==='string'?body.query.trim():'';
 const queryLength=[...query.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim()].length;
 if(Object.keys(body).length!==1||(!venueId&&(!queryLength||/[\x00-\x1f\x7f]/.test(query))))throw invalid();
 return c.json(afterCommit(await transaction(o.pool,async client=>{
  await authorize(client);
  let {rows}=await client.query<Venue&{exact_name?:boolean}>(venueId
   ?`SELECT ${columns} ${venueScope} AND v.id=$2`
   :`SELECT ${columns},(${exactName}) AS exact_name ${venueScope}
     AND (${exactName} OR ($3::boolean AND strpos(${foldedName},${foldedQuery})>0))
     ORDER BY exact_name DESC,v.display_name,v.id LIMIT 11`,
   venueId?[o.country,venueId]:[o.country,query,queryLength>=3]);
  if(venueId&&!rows.length)throw missing();
  if(rows.length>10){
   rows=rows.filter(row=>row.exact_name);
   if(!rows.length||rows.length>10)return {value:{venues:[],tooMany:true}};
  }
  // History inserts lock their referenced organisations in the same order as owner setup.
  const historyOrder=rows.toSorted((a,b)=>a.organisation_id.localeCompare(b.organisation_id));
  return recordRefusal(client,historyOrder.map(venue=>venueEvent(venue,actor,'venue.view_refused')),async()=>{
   for(const venue of historyOrder)await audit(client,venueEvent(venue,actor,'venue.viewed'));
   let ownerAccountId:string|undefined;
   if(venueId){
    const {rows:[owner]}=await client.query<{account_id:string}>(`
     SELECT account_id FROM organisation_memberships WHERE organisation_id=$1 AND is_owner`,[rows[0]!.organisation_id]);
    ownerAccountId=owner?.account_id;
   }
   await authorize(client);
   return {venues:rows.map(venue=>({...publicVenue(venue),...(ownerAccountId?{ownerAccountId}:{})}))};
  });
 })));
}
