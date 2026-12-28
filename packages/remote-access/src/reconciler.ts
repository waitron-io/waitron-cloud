import {readStaffRequest,publishStaffCertificate,type StaffCertificateRequest} from './staff-exchange.ts';
import {createHash,createPrivateKey,randomUUID,X509Certificate,type KeyObject} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {transaction,type PlanMode} from '@waitron-cloud/registration';
import {eligibleRemoteInstallations,legacyRemoteExclusion,lockLegacyRemoteScope} from './plan-permissions.ts';
import {RemoteAccessStore,gatewayRoute,routeNamesSql,staffNameColumn,type CertificateAuthorization,type TrafficCoverageJournal} from './placement.ts';
import {certificateNeedsRenewal} from './renewal.ts';
import {crypto as acmeCrypto} from 'acme-client';
import {matchesCname,validateCsr,type CertificateValidation} from './certificates.ts';
import type {ChallengeFile} from './challenge-files.ts';
import {boundedResolveCname,type ResolveCname} from './dns-lookup.ts';
import {awaitAnswerable,type GatewayChallengeStatus} from './gateway-status.ts';
import {certificateDigest,routeCells} from './certificate-digest.ts';
import {isHostedStaffRoute,isUuid,signManifest,type AcceptedGatewayManifest,type GatewayRoute,type HostedStaffRoute,type ReportingGatewayRoute} from './manifest.ts';

export type RemoteConfigurationKind='route'|'certificate_staff'|'certificate_public'|'name';
type ReleaseReason='reconcile_failed'|'order_in_flight'|'dns_not_verified'|'challenge_not_answerable'|'name_write_in_flight';
const retryAfterExpiry=`(kind IN ('name','certificate_public') OR
 (kind='certificate_staff' AND COALESCE(last_error,'') IN ('dns_not_verified','challenge_not_answerable')))`;
export interface RemoteConfigurationJob {
 kind:RemoteConfigurationKind;targetId:string;desiredDigest:string;claimId:string;attempts:number;leaseUntil:number;
}
interface ExecuteContext {signal:AbortSignal;isCurrent:()=>Promise<boolean>}
export interface PublicCertificateCopy {pem:string;csr:string}
export interface ReconcilerArtifacts {
 readPublicCertificate:(installationId:string,name?:string)=>Promise<PublicCertificateCopy|undefined>;
 publishPublicCertificate:(installationId:string,venueId:string,cellIds:string[],copy:PublicCertificateCopy,name?:string,additional?:string[])=>Promise<{copied:string[];complete:boolean}>;
 publishManifest:(cellId:string,envelope:string)=>Promise<void>;
 hasChallengeFolder?:(cellId:string)=>Promise<boolean>;
 writeChallenge?:(cellId:string,file:ChallengeFile)=>Promise<void>;
 deleteChallenge?:(cellId:string,hostname:string)=>Promise<void>;
}
type CheckValidation={type:'dns-01';dnsName:string}|Extract<CertificateValidation,{type:'tls-alpn-01'}>;
export interface CertificateIssueTarget extends CertificateAuthorization {
 installationId:string;kind:'staff'|'public';csr:string;signal:AbortSignal;validation:CheckValidation;
}
interface HostedTill {cellId:string;entry:HostedStaffRoute}
interface ReconcilerOptions {
 hostedTill?:HostedTill;
 planMode?:PlanMode;
 customerGuestMenu?:boolean;
 forwardReports?:boolean;
 trafficCoverage?:TrafficCoverageJournal;
 execute?:(job:RemoteConfigurationJob,context:ExecuteContext)=>Promise<void>;
 artifacts?:ReconcilerArtifacts;
 issueCertificate?:(target:CertificateIssueTarget)=>Promise<string>;
 signingKeyForCell?:(cellId:string)=>Promise<KeyObject>;
 pointName?:(name:string,target:string,signal:AbortSignal,claimed?:string)=>Promise<void>;
 now?:()=>number;
 gatewayStatus?:GatewayChallengeStatus;
 resolveCname?:ResolveCname;
}
interface DesiredTarget {kind:RemoteConfigurationKind;targetId:string;digest:string;names?:{staff:string;public:string;target:string;chosen?:string}}

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const routeDigest=(routes:GatewayRoute[])=>digest([...routes].sort((a,b)=>a.venueId.localeCompare(b.venueId)).map(gatewayRoute));
const publicationDigest=(routes:GatewayRoute[],reporter?:{gatewayId:string;generation:number},venueLevels=false)=>reporter||venueLevels
 ?digest({routes:[...routes].sort((a,b)=>a.venueId.localeCompare(b.venueId)).map(r=>({binding:routeDigest([r]),revision:(r as ReportingGatewayRoute).revision})),...(reporter?{reporter}:{})}):routeDigest(routes);
const rowJob=(row:Record<string,unknown>):RemoteConfigurationJob=>({kind:row.kind as RemoteConfigurationKind,targetId:String(row.target_id),desiredDigest:String(row.desired_digest),claimId:String(row.claim_id),attempts:Number(row.attempts),leaseUntil:(row.lease_until as Date).getTime()});

const staffDigest=(authorityDigest:string,request:StaffCertificateRequest)=>digest({authorityDigest,requestId:request.request_id,requestDigest:request.request_digest});

async function readNameScope<T>(client:PoolClient,read:()=>Promise<T>):Promise<T>{
 await client.query('BEGIN');
 // End the policy row locks before calling DNS. The venue's session lock stays held.
 try{return await read();}finally{await client.query('ROLLBACK');}
}

async function desiredTargets(client:PoolClient,mode:PlanMode,customerGuestMenu:boolean,forwardReports:boolean,scope?:Pick<RemoteConfigurationJob,'kind'|'targetId'>,hostedTill?:HostedTill):Promise<DesiredTarget[]>{
 const cellId=scope?.kind==='route'?scope.targetId:null,installationId=scope&&scope.kind!=='route'?scope.targetId:null;
 let eligibleIds:string[]|undefined;
 if(mode==='test-venue-levels'){
  eligibleIds=await eligibleRemoteInstallations(client,mode,cellId??undefined,{installationIds:installationId?[installationId]:undefined,lock:scope?(scope.kind==='route'?'SHARE':'UPDATE'):false});
 }else if(forwardReports){
  const captured=mode==='test-free-paid'?await lockLegacyRemoteScope(client,cellId??undefined,installationId?[installationId]:undefined):undefined;
  const exclusion=await legacyRemoteExclusion(client,mode,captured?.venue_authority);
  const policies=captured?.organisations??(await client.query(`SELECT o.id FROM organisations o WHERE EXISTS(SELECT 1 FROM venues v JOIN remote_placements p ON p.venue_id=v.id
   WHERE v.organisation_id=o.id AND ($1::uuid IS NULL OR p.cell_id=$1 OR EXISTS(SELECT 1 FROM remote_cell_moves m
    WHERE m.installation_id=p.installation_id AND m.target_cell_id=$1 AND m.state IN ('staged','ready')))
   AND ($2::uuid IS NULL OR p.installation_id=$2)) ORDER BY o.id FOR SHARE OF o`,[cellId,installationId])).rows.map(r=>r.id);
  // Scheduling only projects work. Completion locks its policy and installations before the job;
  // certificate publication needs UPDATE immediately so concurrent completions never upgrade SHARE.
  const lock=scope?` FOR ${scope.kind==='route'?'SHARE':'UPDATE'} OF i`:'';
  const locked=(await client.query(`SELECT i.id FROM installations i JOIN venues v ON v.id=i.venue_id WHERE v.organisation_id=ANY($1::uuid[]) AND ($4::uuid[] IS NULL OR v.id=ANY($4::uuid[]))
   AND ($3::uuid IS NULL OR i.id=$3) AND EXISTS(SELECT 1 FROM remote_placements p WHERE p.installation_id=i.id
    AND ($2::uuid IS NULL OR p.cell_id=$2 OR EXISTS(SELECT 1 FROM remote_cell_moves m WHERE m.installation_id=i.id
     AND m.target_cell_id=$2 AND m.state IN ('staged','ready')))) ORDER BY i.id${lock}`,[policies,cellId,installationId,captured?.venues??null])).rows.map(r=>r.id);
  eligibleIds=mode==='existing'?locked:(await client.query(`SELECT i.id FROM installations i JOIN venues v ON v.id=i.venue_id JOIN organisations o ON o.id=v.organisation_id
   JOIN installation_services s ON s.installation_id=i.id AND s.service='remote_access' WHERE i.id=ANY($1::uuid[]) AND o.service_plan='paid'
   AND v.environment='test' AND s.state<>'unconfigured' AND i.revoked_at IS NULL${exclusion}`,[locked])).rows.map(r=>r.id);
 }else eligibleIds=await eligibleRemoteInstallations(client,mode);
 const eligible=eligibleIds===undefined?undefined:new Set(eligibleIds);
 const cells=installationId?[]:(await client.query(forwardReports?`SELECT c.id,r.gateway_id,r.generation,r.revoked_at FROM remote_cells c
  LEFT JOIN remote_forward_reporters r ON r.cell_id=c.id WHERE ($1::uuid IS NULL OR c.id=$1) ORDER BY c.id`:'SELECT id,environment,suffix FROM remote_cells WHERE ($1::uuid IS NULL OR id=$1) ORDER BY id',[cellId])).rows;
 const targets:DesiredTarget[]=[];
 const active=installationId?[]:(await client.query(`SELECT p.cell_id,p.installation_id,p.venue_id,host(p.address) AS address,p.port,p.peer_public_key,
    ${staffNameColumn(customerGuestMenu)} AS staff_hostname,${routeNamesSql},i.configuration_revision
   FROM remote_placements p JOIN installations i ON i.id=p.installation_id AND p.address IS NOT NULL
   JOIN remote_hostnames s ON s.venue_id=p.venue_id AND s.kind='staff'
   JOIN remote_hostnames u ON u.venue_id=p.venue_id AND u.kind='public'
   WHERE i.revoked_at IS NULL AND ($1::uuid IS NULL OR p.cell_id=$1) ORDER BY p.cell_id,p.venue_id`,[cellId])).rows;
 const staged=installationId?[]:(await client.query(`SELECT m.target_cell_id AS cell_id,m.installation_id,m.venue_id,host(m.target_address) AS address,m.target_port AS port,m.target_peer_public_key AS peer_public_key,
    ${staffNameColumn(customerGuestMenu)} AS staff_hostname,${routeNamesSql},i.configuration_revision
   FROM remote_cell_moves m JOIN installations i ON i.id=m.installation_id
   JOIN remote_hostnames s ON s.venue_id=m.venue_id AND s.kind='staff'
   JOIN remote_hostnames u ON u.venue_id=m.venue_id AND u.kind='public'
   WHERE m.state IN ('staged','ready') AND i.configuration_revision=m.expected_revision AND i.revoked_at IS NULL
   AND ($1::uuid IS NULL OR m.target_cell_id=$1) ORDER BY m.target_cell_id,m.venue_id`,[cellId])).rows;
 const routesByCell=new Map<string,GatewayRoute[]>();
 for(const row of [...active,...staged]){
  if(eligible&&!eligible.has(row.installation_id))continue;
  let routes=routesByCell.get(row.cell_id);if(!routes){routes=[];routesByCell.set(row.cell_id,routes);}
  routes.push({...(forwardReports||mode==='test-venue-levels'?{revision:Number(row.configuration_revision)}:{}),installationId:row.installation_id,venueId:row.venue_id,address:row.address,port:row.port,peerPublicKey:row.peer_public_key,staffHostname:row.staff_hostname,publicHostnames:row.publicHostnames,chosenHostname:row.chosenHostname});
 }
 for(const cell of cells){
  const routesDigest=publicationDigest(routesByCell.get(cell.id)??[],forwardReports&&cell.gateway_id&&!cell.revoked_at?{gatewayId:cell.gateway_id,generation:Number(cell.generation)}:undefined,mode==='test-venue-levels');
  const entry=hostedTill?.cellId===cell.id?hostedTill?.entry:undefined;
  if(entry&&(cell.environment!=='test'||entry.hostname!==`staff-v-${entry.venueId}.${cell.suffix}`))throw new Error('invalid_hosted_staff_cell');
  targets.push({kind:'route',targetId:cell.id,digest:entry?digest({routesDigest,hostedStaff:entry}):routesDigest});
 }
 const cellsByInstallation=new Map<string,Set<string>>();for(const row of [...active,...staged]){let ids=cellsByInstallation.get(row.installation_id);if(!ids){ids=new Set();cellsByInstallation.set(row.installation_id,ids);}ids.add(row.cell_id);}
 const certificates=cellId?[]:(await client.query(`SELECT i.id,i.configuration_revision,p.venue_id,${staffNameColumn(customerGuestMenu)} AS staff_hostname,u.hostname AS public_hostname,s.assigned_hostname AS staff_assigned,u.assigned_hostname AS public_assigned,c.endpoint,
  (SELECT n.hostname FROM venue_names n WHERE n.venue_id=p.venue_id AND n.disabled_at IS NULL) AS chosen
  FROM installations i JOIN remote_placements p ON p.installation_id=i.id AND p.address IS NOT NULL JOIN remote_cells c ON c.id=p.cell_id
  JOIN remote_hostnames s ON s.venue_id=p.venue_id AND s.kind='staff'
  JOIN remote_hostnames u ON u.venue_id=p.venue_id AND u.kind='public'
  WHERE i.revoked_at IS NULL AND ($1::uuid IS NULL OR i.id=$1) ORDER BY i.id`,[installationId])).rows;
 for(const row of certificates){
  if(eligible&&!eligible.has(row.id))continue;
  const names={staff:row.staff_assigned,public:row.public_assigned,target:row.endpoint.split(':')[0],...(row.chosen&&{chosen:row.chosen})};
  targets.push({kind:'name',targetId:row.id,digest:digest(names),names});
  for(const kind of ['staff','public'] as const){
   const hostname=row[`${kind}_hostname`],assigned=row[`${kind}_assigned`],dnsName='_acme-challenge.'+assigned;
   let desiredDigest=certificateDigest(row.id,kind,{revision:Number(row.configuration_revision),hostname,assigned,dnsName,chosen:row.chosen},kind==='public'?(installationId?await routeCells(client,row.id):[...cellsByInstallation.get(row.id)??[]]):[]);
   if(kind==='staff'){const request=await readStaffRequest(client,row.id);if(!request||request.revision!==Number(row.configuration_revision)||request.hostname!==hostname)continue;desiredDigest=staffDigest(desiredDigest,request);}
   targets.push({kind:`certificate_${kind}`,targetId:row.id,digest:desiredDigest});
  }
 }
 return targets;
}

export class RemoteConfigurationReconciler {
 readonly #customerGuestMenu:boolean;readonly #forwardReports:boolean;readonly #planMode:PlanMode;readonly #pool:Pool;readonly #execute:ReconcilerOptions['execute'];readonly #artifacts:ReconcilerArtifacts|undefined;
 readonly #issueCertificate:ReconcilerOptions['issueCertificate'];readonly #signingKeyForCell:ReconcilerOptions['signingKeyForCell'];readonly #pointName:ReconcilerOptions['pointName'];readonly #now:()=>number;readonly #store:RemoteAccessStore;
 readonly #hostedTill:HostedTill|undefined;
 readonly #gatewayStatus:GatewayChallengeStatus|undefined;readonly #resolveCname:ResolveCname|undefined;
 constructor(pool:Pool,options:ReconcilerOptions={}){
  if(options.trafficCoverage&&(!options.forwardReports||options.execute))throw new Error('invalid_traffic_options');
  this.#customerGuestMenu=options.customerGuestMenu??false;this.#forwardReports=options.forwardReports??false;this.#planMode=options.planMode??'existing';this.#pool=pool;this.#store=new RemoteAccessStore(pool,this.#planMode,options.trafficCoverage,this.#customerGuestMenu);this.#execute=options.execute;this.#artifacts=options.artifacts;this.#issueCertificate=options.issueCertificate;this.#signingKeyForCell=options.signingKeyForCell;this.#pointName=options.pointName;this.#now=options.now??Date.now;
  if(options.hostedTill&&(this.#planMode!=='test-venue-levels'||this.#forwardReports||!isUuid(options.hostedTill.cellId)||!isHostedStaffRoute(options.hostedTill.entry)))throw new Error('invalid_hosted_staff_cell');
  this.#hostedTill=options.hostedTill;
  this.#gatewayStatus=options.gatewayStatus;this.#resolveCname=options.resolveCname;
 }
 async schedule():Promise<number>{return transaction(this.#pool,async client=>{
  await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext('remote_configuration_schedule'))");
  const desired=await desiredTargets(client,this.#planMode,this.#customerGuestMenu,this.#forwardReports,undefined,this.#hostedTill),keys=new Set(desired.map(target=>`${target.kind}:${target.targetId}`));let changed=0;
  const existing=(await client.query('SELECT kind,target_id FROM remote_configuration_jobs WHERE enabled')).rows;
  for(const row of existing)if(!keys.has(`${row.kind}:${row.target_id}`)){
   const result=await client.query(`UPDATE remote_configuration_jobs SET enabled=false,status='pending',claim_id=NULL,lease_until=NULL,attempts=0,last_error=NULL,updated_at=clock_timestamp()
    WHERE kind=$1 AND target_id=$2 AND enabled`,[row.kind,row.target_id]);changed+=result.rowCount??0;
  }
  for(const target of desired){
   const result=await client.query(`INSERT INTO remote_configuration_jobs(kind,target_id,desired_digest) VALUES($1,$2,$3)
    ON CONFLICT(kind,target_id) DO UPDATE SET enabled=true,
     desired_digest=EXCLUDED.desired_digest,
     status=CASE WHEN remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled THEN 'pending' ELSE remote_configuration_jobs.status END,
     available_at=CASE WHEN remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled THEN clock_timestamp() ELSE remote_configuration_jobs.available_at END,
     claim_id=CASE WHEN remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled THEN NULL ELSE remote_configuration_jobs.claim_id END,
     lease_until=CASE WHEN remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled THEN NULL ELSE remote_configuration_jobs.lease_until END,
     attempts=CASE WHEN remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled THEN 0 ELSE remote_configuration_jobs.attempts END,
     last_error=CASE WHEN remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled THEN NULL ELSE remote_configuration_jobs.last_error END,
     updated_at=CASE WHEN remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled THEN clock_timestamp() ELSE remote_configuration_jobs.updated_at END
    WHERE remote_configuration_jobs.desired_digest<>EXCLUDED.desired_digest OR NOT remote_configuration_jobs.enabled
    RETURNING 1`,[target.kind,target.targetId,target.digest]);changed+=result.rowCount??0;
  }
  return changed;
 });}
 async #eligible(job:RemoteConfigurationJob,client:PoolClient):Promise<boolean>{
  return this.#planMode==='existing'&&!this.#forwardReports||(await desiredTargets(client,this.#planMode,this.#customerGuestMenu,this.#forwardReports,job,this.#hostedTill)).some(t=>t.kind===job.kind&&t.targetId===job.targetId&&t.digest===job.desiredDigest);
 }
 async #current(job:RemoteConfigurationJob,client?:PoolClient):Promise<boolean>{
  if(!client)return transaction(this.#pool,c=>this.#current(job,c));
  if(!await this.#eligible(job,client))return false;
  const row=(await client.query(`SELECT 1 FROM remote_configuration_jobs WHERE kind=$1 AND target_id=$2 AND desired_digest=$3 AND claim_id=$4
   AND enabled AND status='running' AND lease_until>clock_timestamp()`,[job.kind,job.targetId,job.desiredDigest,job.claimId])).rows[0];return !!row;
 }
 async runOnce(signal=new AbortController().signal):Promise<boolean>{
  const claimed=await transaction(this.#pool,async client=>{
   const exhausted=(await client.query(`SELECT kind,target_id FROM remote_configuration_jobs WHERE enabled AND NOT ${retryAfterExpiry} AND status='running' AND attempts>=8
    AND lease_until<=clock_timestamp() ORDER BY lease_until,kind,target_id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
   if(exhausted){await client.query(`UPDATE remote_configuration_jobs SET status='failed',claim_id=NULL,lease_until=NULL,failures=failures+1,
    last_error='reconcile_failed',updated_at=clock_timestamp() WHERE kind=$1 AND target_id=$2`,[exhausted.kind,exhausted.target_id]);return {parked:true as const};}
   const row=(await client.query(`SELECT * FROM remote_configuration_jobs WHERE enabled AND (attempts<8 OR ${retryAfterExpiry}) AND
    ((status='pending' AND available_at<=clock_timestamp()) OR (status='running' AND lease_until<=clock_timestamp()))
    ORDER BY available_at,kind,target_id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];if(!row)return;
   return {parked:false as const,job:rowJob((await client.query(`UPDATE remote_configuration_jobs SET status='running',claim_id=$3,lease_until=clock_timestamp()+CASE kind
    WHEN 'certificate_staff' THEN interval '300 seconds' WHEN 'certificate_public' THEN interval '300 seconds'
    WHEN 'name' THEN interval '255 seconds' ELSE interval '120 seconds' END,
    attempts=LEAST(attempts+1,8),runs=runs+1,updated_at=clock_timestamp() WHERE kind=$1 AND target_id=$2 RETURNING *`,[row.kind,row.target_id,randomUUID()])).rows[0])};
  });
  if(!claimed)return false;
  if(claimed.parked)return true;
  const job=claimed.job;
  if(signal.aborted){await this.#release(job,true);return true;}
  try{
   if(!await this.#current(job))throw new Error('stale_configuration');
   if(this.#execute){await this.#execute(job,{signal,isCurrent:()=>this.#current(job)});await this.#complete(job,async()=>{});}
   else if(job.kind==='certificate_staff'||job.kind==='certificate_public')await this.#certificate(job,signal);
   else if(job.kind==='name'){
    if(await this.#writeNames(job,signal))await this.#complete(job,async()=>{});
    else await this.#release(job,signal.aborted,'name_write_in_flight');
   }
   else await this.#route(job);
  }catch(error){
   const reason=error instanceof Error?error.message:undefined;
   await this.#release(job,signal.aborted,reason==='order_in_flight'||reason==='dns_not_verified'||reason==='challenge_not_answerable'?reason:'reconcile_failed');
  }
  return true;
 }
 async #writeNames(job:RemoteConfigurationJob,signal:AbortSignal):Promise<boolean>{
  if(!this.#pointName)throw new Error('reconciler_not_configured');
  const client=await this.#pool.connect();
  let key:string|undefined,locked=false,discard=false;
  const onError=()=>{discard=true;};
  client.on('error',onError);
  try{
   // The printed name follows the venue across installations, so its writers share one lock.
   key=(await client.query(`SELECT hashtextextended('remote_name:' || venue_id::text,0) AS key
    FROM installations WHERE id=$1`,[job.targetId])).rows[0]?.key;
   if(key===undefined)throw new Error('stale_configuration');
   discard=true;
   locked=(await client.query('SELECT pg_try_advisory_lock($1) AS locked',[key])).rows[0].locked;
   discard=false;
   if(!locked)return false;
   const desired=await readNameScope(client,()=>desiredTargets(client,this.#planMode,this.#customerGuestMenu,this.#forwardReports,job));
   const names=desired.find(t=>t.kind==='name'&&t.digest===job.desiredDigest)?.names;
   if(!names)throw new Error('stale_configuration');
   for(const name of [names.staff,names.public,names.chosen]){
    if(!name)continue;
    signal.throwIfAborted();if(!await readNameScope(client,()=>this.#current(job,client)))throw new Error('stale_claim');
    if(name===names.chosen&&!(await client.query(`SELECT 1 FROM venue_names n JOIN remote_placements p USING(venue_id)
     WHERE p.installation_id=$1 AND n.hostname=$2 AND n.disabled_at IS NULL`,[job.targetId,name])).rowCount)throw new Error('stale_configuration');
    await this.#pointName(name,names.target,signal,name===names.chosen?name:undefined);
   }
   signal.throwIfAborted();return true;
  }finally{
   try{if(locked)await client.query('SELECT pg_advisory_unlock($1)',[key]);}
   catch(error){discard=true;throw error;}
   finally{client.release(discard);client.removeListener('error',onError);}
  }
 }
 async #route(job:RemoteConfigurationJob){
  if(!this.#artifacts||!this.#signingKeyForCell)throw new Error('reconciler_not_configured');const now=this.#now();
  let manifest:AcceptedGatewayManifest=this.#forwardReports?await this.#store.reportingManifest(job.targetId,now):await this.#store.manifest(job.targetId,now);
  if(manifest.version===1&&this.#hostedTill?.cellId===job.targetId)manifest={...manifest,version:3,hostedStaff:this.#hostedTill.entry};
  // Venue generations fence the job privately, including when the gateway wire has no reporter or revision.
  if(this.#planMode==='test-venue-levels'?!await this.#current(job):publicationDigest(manifest.routes,manifest.version===2?manifest.reporter:undefined)!==job.desiredDigest)throw new Error('stale_configuration');
  const key=await this.#signingKeyForCell(job.targetId),envelope=JSON.stringify(signManifest(manifest,key,now));
  await this.#complete(job,async client=>{
   await this.#store.journalTrafficManifest(client,manifest);
   await this.#artifacts!.publishManifest(job.targetId,envelope);
  });
 }
 async #certificate(job:RemoteConfigurationJob,signal:AbortSignal){return job.kind==='certificate_public'?this.#publicCertificate(job,signal):this.#staffCertificate(job,signal);}
 async #order(job:RemoteConfigurationJob,target:Omit<CertificateIssueTarget,'signal'|'validation'>,signal:AbortSignal,cells?:string[],remaining=1){
  if(!this.#issueCertificate)throw new Error('reconciler_not_configured');
  const now=Date.now(),budget=Math.floor((job.leaseUntil-15_000-now)/remaining),deadline=now+budget,started=this.#now();
  if(budget<=0)throw new Error('order_deadline');
  const orderSignal=AbortSignal.any([signal,AbortSignal.timeout(budget)]);
  const checkDeadline=()=>{
   orderSignal.throwIfAborted();
   if(this.#now()-started>=budget)throw new Error('order_deadline');
  };
  const {hostname,assigned}=target,artifacts=this.#artifacts,status=this.#gatewayStatus,written=new Set<string>();
  const withdraw=async()=>{
   // An order that outlives its exclusion row cannot clean up a newer order's files.
   if(Date.now()>=job.leaseUntil+300_000)return;
   await Promise.allSettled([...written].map(async cellId=>{
    await artifacts!.deleteChallenge!(cellId,hostname);
    written.delete(cellId);
   }));
  };
  let validation:CheckValidation={type:'dns-01',dnsName:target.dnsName};
  if(hostname!==assigned&&hostname!==target.chosen&&status){
   // Keep the full database timestamp so a DNS lookup cannot undo a newer notice change.
   const before=(await this.#pool.query(`SELECT h.record_moved_at::text AS moved_at
    FROM remote_hostnames h JOIN installations i ON i.venue_id=h.venue_id
    WHERE i.id=$1 AND i.configuration_revision=$4 AND h.kind=$2 AND h.hostname=$3`,
    [target.installationId,target.kind,hostname,target.revision])).rows[0];
   if(!before)throw new Error('placement_changed');
   let answers:string[];
   try{answers=await boundedResolveCname(hostname,this.#resolveCname);}
   catch(error){
    const code=(error as NodeJS.ErrnoException|undefined)?.code;
    if(code!=='ENODATA'&&code!=='ENOTFOUND')throw new Error('dns_not_verified');
    answers=[];
   }
   const moved=!matchesCname(answers,assigned);
   checkDeadline();
   await this.#complete(job,async client=>{
    await client.query(`UPDATE remote_hostnames h SET record_moved_at=CASE WHEN $4 THEN COALESCE(h.record_moved_at,clock_timestamp()) ELSE NULL END
     FROM installations i WHERE i.id=$1 AND i.configuration_revision=$5 AND i.revoked_at IS NULL
     AND h.venue_id=i.venue_id AND h.kind=$2 AND h.hostname=$3 AND h.record_moved_at IS NOT DISTINCT FROM $6::timestamptz`,
     [target.installationId,target.kind,hostname,moved,target.revision,before.moved_at]);
   },true);
   if(moved)throw new Error('dns_not_verified');

   const checkCells=cells??await transaction(this.#pool,client=>routeCells(client,job.targetId));
   if(!artifacts?.hasChallengeFolder||!artifacts.writeChallenge||!artifacts.deleteChallenge||!checkCells.length)
    throw new Error('challenge_not_answerable');
   const folders=await Promise.all(checkCells.map(cellId=>artifacts.hasChallengeFolder!(cellId)));
   if(folders.some(available=>!available))throw new Error('challenge_not_answerable');
   const write=artifacts.writeChallenge.bind(artifacts);
   validation={type:'tls-alpn-01',present:async entry=>{
    for(const cellId of checkCells){
     checkDeadline();
     written.add(cellId);
     await write(cellId,{...entry,expiresAt:job.leaseUntil});
    }
    checkDeadline();
    await awaitAnswerable(status,checkCells,hostname,{signal:orderSignal,giveUpAt:Math.min(Date.now()+45_000,deadline-30_000)});
    checkDeadline();
   },withdraw};
  }
  checkDeadline();
  const order=await this.#pool.query(`INSERT INTO remote_certificate_orders(hostname,claim_id,expires_at)
   VALUES($1,$2,$3::timestamptz+interval '300 seconds')
   ON CONFLICT(hostname) DO UPDATE SET claim_id=EXCLUDED.claim_id,expires_at=EXCLUDED.expires_at
   WHERE remote_certificate_orders.expires_at<=clock_timestamp()`,[hostname,job.claimId,new Date(job.leaseUntil)]);
  if(order.rowCount!==1)throw new Error('order_in_flight');
  // The issuer can ignore cancellation. Leave the reservation to the issuer or its expiry.
  const issue=async()=>{
   try{
    if(!await this.#current(job))throw new Error('stale_claim');
    checkDeadline();
    return await this.#issueCertificate!({...target,validation,signal:orderSignal});
   }finally{
    try{await withdraw();}
    finally{await this.#pool.query('DELETE FROM remote_certificate_orders WHERE hostname=$1 AND claim_id=$2',[hostname,job.claimId]);}
   }
  };
  const timeout=new Promise<never>((_,reject)=>orderSignal.addEventListener('abort',()=>reject(orderSignal.reason),{once:true}));
  const certificate=await Promise.race([issue(),timeout]);
  checkDeadline();
  return {certificate,checkDeadline};
 }
 async #publicCertificate(job:RemoteConfigurationJob,signal:AbortSignal){
  if(!this.#artifacts||!this.#issueCertificate)throw new Error('reconciler_not_configured');
  const target=(await this.#pool.query("SELECT p.venue_id,h.hostname,h.assigned_hostname,n.hostname AS chosen,i.configuration_revision FROM remote_placements p JOIN installations i ON i.id=p.installation_id LEFT JOIN venue_names n ON n.venue_id=p.venue_id AND n.disabled_at IS NULL JOIN remote_hostnames h ON h.venue_id=p.venue_id AND h.kind='public' WHERE p.installation_id=$1",[job.targetId])).rows[0];
  if(!target)throw new Error('placement_changed');
  const cells=await transaction(this.#pool,client=>routeCells(client,job.targetId));
  const names:string[]=[...new Set<string>([target.assigned_hostname,target.hostname])];
  if(target.chosen)names.push(target.chosen);
  const copies=new Map<string,PublicCertificateCopy>();
  for(const name of names){
   const copy=await this.#usableCopy(job,name,name===target.assigned_hostname?undefined:name);
   if(copy)copies.set(name,copy);
  }
  // A move can finish while the issuer is still answering.
  if(copies.size!==names.length)await this.#complete(job,async client=>{
   await client.query('UPDATE remote_configuration_jobs SET applied_digest=NULL WHERE kind=$1 AND target_id=$2',[job.kind,job.targetId]);
  },true);
  const delivered=new Map<string,string[]>();
  let failure:unknown;
  for(const [index,hostname] of names.entries()){
   signal.throwIfAborted();
   try{await this.#publicName(job,signal,target,cells,hostname,copies.get(hostname),names.length-index,copied=>delivered.set(hostname,copied));}
   catch(error){failure=error;}
  }
  // A move can use a still-valid copy during a failed renewal, but needs every name.
  const copied=cells.filter(id=>names.every(name=>delivered.get(name)?.includes(id)));
  if(failure){
   await this.#complete(job,async client=>{
    const authority={chosen:target.chosen,hostname:target.hostname,assigned:target.assigned_hostname,dnsName:'_acme-challenge.'+target.assigned_hostname,revision:Number(target.configuration_revision)};
    await client.query('UPDATE remote_configuration_jobs SET applied_digest=$3 WHERE kind=$1 AND target_id=$2',[job.kind,job.targetId,copied.length?certificateDigest(job.targetId,'public',authority,copied):null]);
   },true);
   throw failure;
  }
  await this.#complete(job,async()=>{});
 }
 async #usableCopy(job:RemoteConfigurationJob,hostname:string,name?:string){
  const candidate=await this.#artifacts!.readPublicCertificate(job.targetId,name);
  if(!candidate)return;
  try{
   validateCsr(candidate.csr,hostname);
   if(!certificateNeedsRenewal(candidate.pem,candidate.csr,hostname,this.#now(),false)&&new X509Certificate(candidate.pem).checkPrivateKey(createPrivateKey(candidate.pem)))return candidate;
  }catch{}
 }
 async #publicName(job:RemoteConfigurationJob,signal:AbortSignal,target:{hostname:string;venue_id:string;assigned_hostname:string;chosen:string|null},cells:string[],hostname:string,copy:PublicCertificateCopy|undefined,remaining:number,delivered:(cells:string[])=>void){
  const name=hostname===target.assigned_hostname?undefined:hostname;
  const additional=target.hostname===target.assigned_hostname?[]:[target.hostname];
  if(target.chosen)additional.push(target.chosen);
  const jobAuthority=(authority:CertificateAuthorization)=>({...authority,hostname:target.hostname,dnsName:'_acme-challenge.'+target.assigned_hostname});
  const publish=async(value:PublicCertificateCopy,authority:CertificateAuthorization,renewal=false,checkDeadline?:()=>void)=>{
   let complete=false;
   await this.#complete(job,async client=>{
    await this.#store.publishAuthorizedCertificate(client,job.targetId,'public',value.csr,authority,async()=>{
     if(!await this.#current(job,client))throw new Error('stale_claim');signal.throwIfAborted();
     if(certificateDigest(job.targetId,'public',jobAuthority(authority),await routeCells(client,job.targetId))!==job.desiredDigest)throw new Error('placement_changed');
     checkDeadline?.();
     if(certificateNeedsRenewal(value.pem,value.csr,authority.hostname,this.#now(),false))throw new Error('invalid_certificate');
     const result=await this.#artifacts!.publishPublicCertificate(job.targetId,target.venue_id,cells,value,name,additional);
     complete=result.complete;
     delivered(result.copied);
    });
   },true);
   if(!renewal&&!complete)throw new Error('public_copy_incomplete');
  };
  if(copy){
   const authority=await this.#store.authorizeCertificate(job.targetId,'public',copy.csr,hostname);
   if(certificateDigest(job.targetId,'public',jobAuthority(authority),cells)!==job.desiredDigest)throw new Error('stale_configuration');
   const renewal=certificateNeedsRenewal(copy.pem,copy.csr,authority.hostname,this.#now());await publish(copy,authority,renewal);if(!renewal)return;
  }
  // The Common Name field holds at most 64 characters. The DNS name field carries the full hostname.
  const [key,csrBytes]=await acmeCrypto.createCsr({commonName:hostname.length<=64?hostname:undefined,altNames:[hostname]}),csr=csrBytes.toString(),authority=await this.#store.authorizeCertificate(job.targetId,'public',csr,hostname);
  if(certificateDigest(job.targetId,'public',jobAuthority(authority),cells)!==job.desiredDigest)throw new Error('stale_configuration');
  const {certificate,checkDeadline}=await this.#order(job,{...authority,installationId:job.targetId,kind:'public',csr},signal,cells,remaining);
  if(certificateNeedsRenewal(certificate,csr,authority.hostname,this.#now()))throw new Error('invalid_certificate');
  await publish({pem:key.toString()+certificate,csr},authority,false,checkDeadline);
 }
 async #staffCertificate(job:RemoteConfigurationJob,signal:AbortSignal){
  if(!this.#issueCertificate)throw new Error('reconciler_not_configured');
  const request=await readStaffRequest(this.#pool,job.targetId);if(!request)throw new Error('missing_staff_request');
  const authority=await this.#store.authorizeCertificate(job.targetId,'staff',request.csr);
  if(request.revision!==authority.revision||request.hostname!==authority.hostname||staffDigest(certificateDigest(job.targetId,'staff',authority),request)!==job.desiredDigest)throw new Error('stale_configuration');
  if(request.certificate_request_id===request.request_id&&request.certificate&&!certificateNeedsRenewal(request.certificate,request.csr,authority.hostname,this.#now())){await this.#complete(job,async()=>{});return;}
  const {certificate,checkDeadline}=await this.#order(job,{...authority,installationId:job.targetId,kind:'staff',csr:request.csr},signal);
  checkDeadline();
  await this.#complete(job,async client=>{
   await this.#store.publishAuthorizedCertificate(client,job.targetId,'staff',request.csr,authority,async()=>{
    // Taking the installation lock can outlive the claim or shutdown signal.
    if(!await this.#current(job,client))throw new Error('stale_claim');
    checkDeadline();await publishStaffCertificate(client,request,certificate);
   });
  });
 }
 async #complete(job:RemoteConfigurationJob,action:(client:PoolClient)=>Promise<void>,keepClaim=false){
  const interval=job.kind==='route'?'5 minutes':'1 day';
  return transaction(this.#pool,async client=>{
   if(!await this.#eligible(job,client))throw new Error('stale_configuration');
   const live=(await client.query(`SELECT 1 FROM remote_configuration_jobs WHERE kind=$1 AND target_id=$2 AND desired_digest=$3 AND claim_id=$4
    AND enabled AND status='running' AND lease_until>clock_timestamp() FOR UPDATE`,[job.kind,job.targetId,job.desiredDigest,job.claimId])).rows[0];
   if(!live)throw new Error('stale_claim');await action(client);
   if(keepClaim)return;
   await client.query(`UPDATE remote_configuration_jobs SET status='pending',applied_digest=desired_digest,available_at=clock_timestamp()+$5::interval,
    claim_id=NULL,lease_until=NULL,attempts=0,last_error=NULL,last_success_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE kind=$1 AND target_id=$2 AND desired_digest=$3 AND claim_id=$4`,[job.kind,job.targetId,job.desiredDigest,job.claimId,interval]);
  });
 }
 async #release(job:RemoteConfigurationJob,cancelled:boolean,reason:ReleaseReason='reconcile_failed'){
  const retry=job.kind==='name'||job.kind==='certificate_public'||job.kind==='certificate_staff'&&(reason==='dns_not_verified'||reason==='challenge_not_answerable');
  const deferred=cancelled||reason==='name_write_in_flight';
  const attempts=job.attempts,status=!retry&&!deferred&&attempts>=8?'failed':'pending';
  const seconds=cancelled?0:deferred?2:Math.min(900,30*2**Math.max(0,attempts-1));
  await this.#pool.query(`UPDATE remote_configuration_jobs SET status=$5,available_at=clock_timestamp()+$6*interval '1 second',claim_id=NULL,lease_until=NULL,
   attempts=CASE WHEN $7 THEN GREATEST(0,attempts-1) WHEN $8 THEN LEAST(attempts,7) ELSE attempts END,failures=failures+CASE WHEN $7 THEN 0 ELSE 1 END,
   last_error=CASE WHEN $7 THEN last_error ELSE $9 END,updated_at=clock_timestamp()
   WHERE kind=$1 AND target_id=$2 AND desired_digest=$3 AND claim_id=$4 AND status='running'`,[job.kind,job.targetId,job.desiredDigest,job.claimId,status,seconds,deferred,retry,reason]);
 }
}

export async function remoteConfigurationStatus(pool:Pool){
 const row=(await pool.query(`SELECT count(*) FILTER(WHERE enabled)::integer AS enabled,
  count(*) FILTER(WHERE enabled AND ((status='pending' AND available_at<=clock_timestamp()) OR(status='running' AND lease_until<=clock_timestamp())))::integer AS due,
  count(*) FILTER(WHERE enabled AND status='running' AND lease_until>clock_timestamp())::integer AS running,
  count(*) FILTER(WHERE enabled AND status='failed')::integer AS failed,
  count(*) FILTER(WHERE enabled AND last_error IS NOT NULL AND status<>'failed')::integer AS retrying,
  min(CASE WHEN status='running' THEN lease_until ELSE available_at END) FILTER(WHERE enabled AND ((status='pending' AND available_at<=clock_timestamp()) OR(status='running' AND lease_until<=clock_timestamp()))) AS oldest_due_at
  FROM remote_configuration_jobs`)).rows[0];
 return {enabled:row.enabled,due:row.due,running:row.running,failed:row.failed,retrying:row.retrying,oldestDueAt:row.oldest_due_at?.toISOString()??null};
}
