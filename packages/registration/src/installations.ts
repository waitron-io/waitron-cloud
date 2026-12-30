import {organisationScopeSql} from '@waitron-cloud/identity';
import {privateManagementOrigin} from './management-origin.ts';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {readVenuePlan,readOrganisationPlan,type PlanMode} from './organisation-plans.ts';
import {readVenuePermissions} from './venue-service-permissions.ts';
import {transaction} from './transaction.ts';
import {isPairingUuid} from './pairing-proof.ts';
import {createLeaseTrust,InstallationError,readMachineClaims,verifyMachine,verifyLease,type LeaseIssuer,type MachineAction,type SignedEnvelope} from './installation-proof.ts';
import {recordSecurityAuditEvent,securityAuditSourceId,type SecurityAuditActorKind} from './security-audit.ts';
import {readPaidRelayFailures,readRelayConfiguration,type RelayConfiguration} from './relay-connection.ts';
import {lockPaidMailPause,readPaidMailPause,resumePaidMail} from './paid-mail-pause.ts';
import {answerSameTaxId,readSameTaxIdQuestion,type SameTaxIdVenue} from './venue-letters.ts';
import {readEmergencySpareRenewal,type EmergencySpare} from '@waitron-io/contract';
const names=['continuous_backup','remote_access','retained_snapshots'] as const;
type Service=typeof names[number];
type State='unconfigured'|'provisioning'|'ready'|'failed';
type Health='unknown'|'healthy'|'degraded'|'failed';
type Failure='unavailable'|'authentication'|'configuration'|'storage'|'capacity';
export interface DesiredService {service:Service;state:State;configuration:Record<string,unknown>}
export interface InstallationView {
  installationId:string;venueId:string;organisationId:string;legalBusinessId:string;environment:string;
  revision:number;revokedAt:string|null;lastContactAt:string|null;leaseExpiresAt:string|null;
  demoExpiresAt?:string;
  services:{service:Service|'content_translation';state:State;configuration:Record<string,unknown>;health:Health;failure:Failure|null;observedAt:string|null}[];
  lease?:SignedEnvelope;needsPlan?:true;canRevoke?:boolean;portalRemovedAt?:string|null;
  emailRelay?:RelayConfiguration;sameTaxId?:SameTaxIdVenue[];
}
export interface EmergencyHandoverState {
  spare:EmergencySpare;
  expiresAt:number;
  completed?:{operationId:string;digest:string;chart:string};
}
export class EmergencyInstallationRevoked extends InstallationError {
  readonly chart:string;
  constructor(chart:string){super('revoked');this.chart=chart;}
}
export class ReplacedInstallationWentLive extends InstallationError {
  readonly replacementChart:string|null;
  constructor(replacementChart:string|null){super('revoked');this.replacementChart=replacementChart;}
}
interface Row {id:string;venue_id:string;organisation_id:string;public_key:string;revoked_at:Date|null;superseded_by:string|null;replacement_chart:string|null;configuration_revision:number;environment:'test'|'production';demo_expires_at:Date|null;emergency_handover:EmergencyHandoverState|null}
interface Report {revision:number;observedAt:number;services:{service:Service;health:Health;failure:Failure|null}[]}
function fail(code:InstallationError['code']):never {throw new InstallationError(code);}
function object(value:unknown,keys:string[]):value is Record<string,unknown> {
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(',');
}
function readBody(action:MachineAction,text:string,now:number,sending:boolean):Report|{servicesVersion:2;managementOrigin?:string;paidMailFailures?:true;resumePaidMail?:string}|undefined {
  let v:unknown;try{v=JSON.parse(text);}catch{return fail('invalid_proof');}
  // An address that email links cannot use reads as none stated, so the box still gets its answer.
  if(action==='configuration'&&object(v,['servicesVersion','managementOrigin'])&&v.servicesVersion===2&&typeof v.managementOrigin==='string'
    &&JSON.stringify({servicesVersion:2,managementOrigin:v.managementOrigin})===text)
    return {servicesVersion:2,...(privateManagementOrigin(v.managementOrigin)&&{managementOrigin:v.managementOrigin})};
  if(action==='configuration'&&text==='{"servicesVersion":2}')return {servicesVersion:2};
  if(action==='configuration'&&sending&&text==='{"servicesVersion":2,"paidMailFailures":true}')return {servicesVersion:2,paidMailFailures:true};
  if(action==='configuration'&&sending&&object(v,['servicesVersion','resumePaidMail'])&&v.servicesVersion===2
    &&typeof v.resumePaidMail==='string'&&isPairingUuid(v.resumePaidMail)&&JSON.stringify({servicesVersion:2,resumePaidMail:v.resumePaidMail})===text)return {servicesVersion:2,resumePaidMail:v.resumePaidMail};
  if(action!=='report'){if(text!=='{}')fail('invalid_proof');return;}
  if(!object(v,['revision','observedAt','services'])||!Number.isSafeInteger(v.revision)||Number(v.revision)<0
    ||!Number.isSafeInteger(v.observedAt)||Number(v.observedAt)<0||Number(v.observedAt)>now+60000||!Array.isArray(v.services)||v.services.length<1||v.services.length>3)fail('invalid_proof');
  const services:Report['services']=[];
  for(const s of v.services){
    if(!object(s,['service','health','failure'])||!names.includes(s.service as Service)||!['unknown','healthy','degraded','failed'].includes(String(s.health))
      ||(s.failure!==null&&!['unavailable','authentication','configuration','storage','capacity'].includes(String(s.failure)))||services.some(x=>x.service===s.service))fail('invalid_proof');
    services.push({service:s.service as Service,health:s.health as Health,failure:s.failure as Failure|null});
  }
  const report={revision:v.revision as number,observedAt:v.observedAt as number,services};
  if(JSON.stringify(report)!==text)fail('invalid_proof');return report;
}
async function lock(client:PoolClient,id:string):Promise<Row> {
  const {rows}=await client.query<Row>(`SELECT i.*,v.environment,v.organisation_id,v.demo_expires_at FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1 FOR UPDATE OF i`,[id]);
  if(!rows[0])return fail('unavailable');return rows[0];
}
export interface RemotePlacement {
 installationId:string;venueId:string;cellId:string;address:string;port:number;
 peerPublicKey:string;gatewayPublicKey:string;endpoint:string;
 staffHostname:string;publicHostname:string;publicHostnames?:string[];
}
// With the ordinary customer menu settings the gateway serves no staff pages. The owner's own staff name stays in the portal,
// and the box, its certificate and the gateway keep the assigned one.
export const staffNameColumn=(customerGuestMenu:boolean)=>customerGuestMenu?'s.assigned_hostname':'s.hostname';
// The last route name owns the generated certificate slot. Extra names have their own slots.
export const publicNamesSql=(alias:'u'|'h')=>`array_remove(ARRAY[
 NULLIF(${alias}.hostname,${alias}.assigned_hostname),
 (SELECT n.hostname FROM venue_names n WHERE n.venue_id=${alias}.venue_id AND n.disabled_at IS NULL),
 ${alias}.assigned_hostname],NULL)`;
export async function readRemotePlacement(client:PoolClient,id:string,customerGuestMenu=false):Promise<RemotePlacement|undefined>{
 const {rows}=await client.query(`SELECT p.installation_id AS "installationId",p.venue_id AS "venueId",p.cell_id AS "cellId",
  host(p.address) AS address,p.port,p.peer_public_key AS "peerPublicKey",c.public_key AS "gatewayPublicKey",c.endpoint,
  ${staffNameColumn(customerGuestMenu)} AS "staffHostname",COALESCE(NULLIF(u.hostname,u.assigned_hostname),
   (SELECT n.hostname FROM venue_names n WHERE n.venue_id=u.venue_id AND n.disabled_at IS NULL AND n.hostname=ANY(u.opened_names)),
   u.assigned_hostname) AS "publicHostname",${publicNamesSql('u')} AS hosts
  FROM remote_placements p JOIN remote_cells c ON c.id=p.cell_id
  JOIN remote_hostnames s ON s.venue_id=p.venue_id AND s.kind='staff'
  JOIN remote_hostnames u ON u.venue_id=p.venue_id AND u.kind='public' WHERE p.installation_id=$1 AND p.address IS NOT NULL`,[id]);
 if(!rows[0])return;
 const {hosts,...result}=rows[0];
 if(hosts.length>1)result.publicHostnames=hosts.reverse();
 return result;
}

async function view(client:PoolClient,id:string,servicesVersion:1|2=1,account=false):Promise<InstallationView> {
  const {rows}=await client.query(`SELECT i.id AS "installationId",i.venue_id AS "venueId",v.organisation_id AS "organisationId",
    v.legal_business_id AS "legalBusinessId",v.environment,i.configuration_revision AS revision,i.revoked_at AS "revokedAt",
    i.last_contact_at AS "lastContactAt",i.lease_expires_at AS "leaseExpiresAt"
    ${account ? `,i.portal_removed_at AS "portalRemovedAt"` : ''}
    FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1`,[id]);
  const services=await client.query(`SELECT s.service,s.state,
    CASE WHEN h.hostname IS NOT NULL THEN (s.configuration-'guestRoot404') || jsonb_build_object('publicHostnames',ARRAY[h.assigned_hostname,h.hostname])
      WHEN s.service='remote_access' THEN s.configuration-'guestRoot404'
      ELSE s.configuration END AS configuration,
    CASE WHEN o.revision=i.configuration_revision AND o.received_at>clock_timestamp()-interval '5 minutes'
      AND o.observed_at>clock_timestamp()-interval '5 minutes' THEN o.health ELSE 'unknown' END AS health,
    CASE WHEN o.revision=i.configuration_revision AND o.received_at>clock_timestamp()-interval '5 minutes'
      AND o.observed_at>clock_timestamp()-interval '5 minutes' THEN o.failure ELSE NULL END AS failure,
    o.observed_at AS "observedAt"
    FROM installation_services s JOIN installations i ON i.id=s.installation_id
    LEFT JOIN remote_hostnames h ON s.service='remote_access' AND h.venue_id=i.venue_id AND h.kind='public'
      AND h.hostname=s.configuration->>'publicHostname' AND h.hostname<>h.assigned_hostname
      AND s.configuration->>'installationId'=i.id::text AND s.configuration->>'venueId'=i.venue_id::text
      AND NOT (s.configuration ? 'publicHostnames')
    LEFT JOIN installation_observations o ON o.installation_id=s.installation_id AND o.service=s.service
    WHERE s.installation_id=$1 AND ($2::integer=2 OR s.service<>'content_translation') ORDER BY s.service`,[id,servicesVersion]);
  // JSON dates give durable operation results the same shape as freshly read results.
  return JSON.parse(JSON.stringify({...rows[0],services:services.rows}));
}
export {view as installationView};
async function installationPlan(client:PoolClient,venueId:string,mode:PlanMode) {
  try{
    if(mode==='test-venue-levels')return (await readVenuePermissions(client,venueId,mode)).level;
    return await readVenuePlan(client,venueId,mode);
  }
  catch(error){if(error instanceof Error && error.message==='permission_denied')fail('permission_denied');throw error;}
}
function paidInstallationPlan(plan:string,mode:PlanMode):boolean {
  return mode==='test-venue-levels'?(plan==='connected'||plan==='hosted'):plan==='paid';
}
function maskPlan(result:InstallationView,plan:string,mode:PlanMode):InstallationView {
  if((mode==='test-free-paid'||mode==='test-venue-levels')&&!paidInstallationPlan(plan,mode))for(const s of result.services)if(mode==='test-venue-levels'||s.service!=='content_translation') {
    s.state='unconfigured';s.configuration={};s.health='unknown';s.failure=null;s.observedAt=null;
  }
  return result;
}
/** Machine proofs are checked against the stored key while holding the same lock as revocation. */
export class InstallationStore {
  readonly #planMode:PlanMode;readonly #pool:Pool;readonly #issuer:LeaseIssuer;readonly #origin:string;readonly #trusted:ReadonlyMap<string,string>;
  readonly #sending:boolean;readonly #typedRetry:boolean;readonly #emergencyHandover:boolean;readonly #customerGuestMenu:boolean;
  constructor(pool:Pool,issuer:LeaseIssuer,origin:string,trusted=createLeaseTrust(issuer),planMode:PlanMode='existing',sending=false,typedRetry=false,emergencyHandover=false,customerGuestMenu=false){
    this.#planMode=planMode;this.#pool=pool;this.#issuer=issuer;this.#origin=origin;this.#trusted=trusted;this.#sending=sending;this.#typedRetry=typedRetry;
    this.#customerGuestMenu=customerGuestMenu;
    this.#emergencyHandover=emergencyHandover&&planMode==='test-venue-levels';
  }
  /** Preliminary authentication protects the per-installation rate allowance; execute rechecks under lock. */
  async authenticate(action:MachineAction,envelope:unknown,beforeVerify?:(revoked:boolean)=>Promise<void>) {
    const routing=readMachineClaims(envelope);
    const row=(await this.#pool.query('SELECT public_key,revoked_at FROM installations WHERE id=$1',[routing.installationId])).rows[0];
    if(!row)fail('invalid_proof');
    if(beforeVerify)await beforeVerify(row.revoked_at!==null);
    return verifyMachine(envelope,row.public_key,this.#origin,action);
  }
  async execute(action:MachineAction,envelope:unknown):Promise<InstallationView> {
    if(!['renew','configuration','report','revoke'].includes(action))fail('invalid_proof');
    const routing=readMachineClaims(envelope);
    return transaction(this.#pool,async client=>{
      const initial=(await client.query('SELECT public_key,venue_id FROM installations WHERE id=$1',[routing.installationId])).rows[0];
      if(!initial)fail('unavailable');const claims=verifyMachine(envelope,initial.public_key,this.#origin,action);
      const question=action==='configuration'?readSameTaxIdQuestion(claims.body):undefined;
      const sameTaxId=question&&await answerSameTaxId(client,initial.venue_id,routing.installationId,claims.operationId,question);
      const plan=await installationPlan(client,initial.venue_id,this.#planMode);
      const row=await lock(client,routing.installationId),now=Date.now();
      if(row.venue_id!==initial.venue_id)fail('invalid_proof');
      const c=verifyMachine(envelope,row.public_key,this.#origin,action,now);
      const demoExpiry = row.demo_expires_at?.getTime();
      if (demoExpiry !== undefined && demoExpiry <= now && action !== 'revoke') fail('permission_denied');
      // The retired box needs the chart even when its old lease or saved request can no longer be used.
      const completed=row.emergency_handover?.completed;
      if(row.environment==='test'&&row.revoked_at&&completed)throw new EmergencyInstallationRevoked(completed.chart);
      const spare=action==='renew'&&row.environment==='test'&&this.#emergencyHandover?readEmergencySpareRenewal(c):undefined;
      if(spare?.cloudPublicKey===row.public_key)fail('invalid_proof');
      const body=spare?undefined:question?{servicesVersion:2 as const}:readBody(action,c.body,now,this.#sending),report=body&&'revision' in body?body:undefined;
      const respond=async(result:InstallationView,resume=false):Promise<InstallationView>=>{
        if(row.demo_expires_at)result={...result,demoExpiresAt:row.demo_expires_at.toISOString()};
        if((action==='configuration'||action==='renew')&&this.#customerGuestMenu&&paidInstallationPlan(plan,this.#planMode)){
          const config=result.services.find(s=>s.service==='remote_access')?.configuration;
          if(config?.installationId===row.id&&config.venueId===row.venue_id){
            const eligible=await client.query(`SELECT 1 FROM remote_placements p JOIN venues v ON v.id=p.venue_id
              JOIN remote_hostnames h ON h.venue_id=v.id AND h.kind='public'
              JOIN remote_hostnames staff ON staff.venue_id=v.id AND staff.kind='staff'
              WHERE p.installation_id=$1 AND v.id=$2 AND (v.environment='production' OR v.venue_kind='preparation')
              AND h.hostname=h.assigned_hostname AND NOT EXISTS(SELECT 1 FROM venue_names WHERE venue_id=v.id)`,[row.id,row.venue_id]);
            config.showAddressReminder=eligible.rowCount===1;
            if(config.showAddressReminder)config.publicAddressUrl=new URL('/account/remote-access/'+row.venue_id+'#public-address',this.#origin).href;
          }
        }
        if(!body||!('servicesVersion' in body))return result;
        if(resume&&body.resumePaidMail)await lockPaidMailPause(client,row.venue_id);
        const emailRelay=await readRelayConfiguration(client,row.id,this.#sending);
        const paidPause=emailRelay.grant?.paid?await readPaidMailPause(client,row.venue_id):undefined;
        if(resume&&body.resumePaidMail){
          if(!emailRelay.grant?.paid)fail('permission_denied');
          if(paidPause?.pauseId!==body.resumePaidMail)fail('conflict');
          if(paidPause.operatorRequired)fail('permission_denied');
          verifyLease(JSON.parse(c.lease),this.#trusted,this.#origin,Date.now());
          if(!await resumePaidMail(client,row.venue_id,body.resumePaidMail,
            {organisationId:row.organisation_id,kind:'installation',id:row.id}))fail('conflict');
        }else if(paidPause)emailRelay.paidPause=paidPause;
        if(body.paidMailFailures){
          emailRelay.paidFailures=await readPaidRelayFailures(client,row.venue_id);
          if(this.#typedRetry&&emailRelay.grant?.paid)emailRelay.paidFailures.typedRetry=true;
        }
        verifyMachine(envelope,row.public_key,this.#origin,action);
        return {...result,emailRelay,...(sameTaxId&&{sameTaxId})};
      };
      const digest=createHash('sha256').update(JSON.stringify([action,c.body])).digest('hex');
      const prior=(await client.query('SELECT digest,result FROM installation_operations WHERE installation_id=$1 AND operation_id=$2',[row.id,c.operationId])).rows[0];
      if(prior&&prior.digest!==digest)fail('conflict');
      if(row.revoked_at){
        if(action==='revoke'&&prior)return respond(prior.result);
        // A call that waited for the switch holds the venue's earlier environment in `row`, and a refused box does not ask again.
        if(row.superseded_by&&(await client.query("SELECT 1 FROM venues WHERE id=$1 AND environment='production'",[row.venue_id])).rowCount)
          throw new ReplacedInstallationWentLive(row.replacement_chart);
        return fail('revoked');
      }
      if(action==='renew'||action==='revoke'){if(c.lease!=='')fail('invalid_proof');}
      else {
        let lease:unknown;try{lease=JSON.parse(c.lease);}catch{return fail('invalid_proof');}
        if(JSON.stringify(lease)!==c.lease)fail('invalid_proof');
        const claims=verifyLease(lease,this.#trusted,this.#origin,now);
        if(claims.installationId!==row.id||claims.venueId!==row.venue_id||claims.environment!==row.environment||claims.publicKey!==row.public_key)fail('invalid_proof');
      }
      if(prior){
        if(this.#planMode==='existing')return respond(prior.result);
        const current=await view(client,row.id,body&&'servicesVersion' in body?2:1);
        if(prior.result.lease)current.lease=prior.result.lease;
        if(action==='revoke')for(const s of current.services)s.configuration={};
        return respond(maskPlan(current,plan,this.#planMode));
      }
      let lease:SignedEnvelope|undefined;
      if(action==='renew'){
        const expiresAt = Math.min(now + 3600000, demoExpiry ?? Infinity);
        lease=this.#issuer.issue({origin:this.#origin,leaseId:randomUUID(),installationId:row.id,venueId:row.venue_id,environment:row.environment,publicKey:row.public_key,issuedAt:now,expiresAt});
        const leaseExpiresAt=new Date(expiresAt);
        if(spare||row.emergency_handover){
          const nomination=spare?{spare,expiresAt:now+86_400_000}:null;
          await client.query('UPDATE installations SET lease_expires_at=$2,emergency_handover=$3 WHERE id=$1',[row.id,leaseExpiresAt,nomination]);
        }else await client.query('UPDATE installations SET lease_expires_at=$2 WHERE id=$1',[row.id,leaseExpiresAt]);
      }
      if(report){
        if(report.revision!==row.configuration_revision)fail('conflict');
        for(const s of report.services)await client.query(`INSERT INTO installation_observations(installation_id,service,revision,health,failure,observed_at)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(installation_id,service) DO UPDATE SET revision=excluded.revision,health=excluded.health,
          failure=excluded.failure,observed_at=excluded.observed_at,received_at=clock_timestamp()
          WHERE installation_observations.revision<excluded.revision OR installation_observations.observed_at<excluded.observed_at`,
        [row.id,s.service,report.revision,s.health,s.failure,new Date(report.observedAt)]);
      }
      if(body&&'managementOrigin' in body)await client.query('UPDATE installations SET management_origin=$2 WHERE id=$1',[row.id,body.managementOrigin]);
      if(action==='revoke')await client.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[row.id]);
      await client.query('UPDATE installations SET last_contact_at=clock_timestamp() WHERE id=$1',[row.id]);
      const result=await view(client,row.id,body&&'servicesVersion' in body?2:1);if(lease)result.lease=lease;
      if(action==='revoke')for(const s of result.services)s.configuration={};
      verifyMachine(envelope,row.public_key,this.#origin,action);
      if(action==='revoke')await client.query("INSERT INTO installation_revocations(installation_id,actor_kind,actor_id,reason,result) VALUES($1,'installation',$1,'user_requested',$2) ON CONFLICT DO NOTHING",[row.id,result]);
      if(action==='renew')await recordSecurityAuditEvent(client,{organisationId:row.organisation_id,venueId:row.venue_id,type:'installation.credentials_renewed',actorKind:'installation',actorId:row.id,subjectKind:'installation',subjectId:row.id,sourceId:securityAuditSourceId('installation.credentials_renewed',row.id,c.operationId)});
      if(action==='revoke')await recordSecurityAuditEvent(client,{organisationId:row.organisation_id,venueId:row.venue_id,type:'installation.revoked',actorKind:'installation',actorId:row.id,subjectKind:'installation',subjectId:row.id,sourceId:row.id});
      await client.query('INSERT INTO installation_operations(installation_id,operation_id,digest,result) VALUES($1,$2,$3,$4)',[row.id,c.operationId,digest,result]);
      return respond(maskPlan(result,plan,this.#planMode),true);
    });
  }
  /** Trusted provisioning only; deliberately has no public HTTP endpoint. */
  async configure(id:string,expectedRevision:number,services:DesiredService[]):Promise<InstallationView> {
    if(!isPairingUuid(id)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Array.isArray(services)||services.length>3
      ||new Set(services.map(s=>s.service)).size!==services.length)fail('invalid_proof');
    for(const s of services)if(!object(s,['service','state','configuration'])||!names.includes(s.service)||!['unconfigured','provisioning','ready','failed'].includes(s.state)
      ||!s.configuration||typeof s.configuration!=='object'||Array.isArray(s.configuration)||JSON.stringify(s.configuration).length>4096)fail('invalid_proof');
    return transaction(this.#pool,async client=>{
      const initial=(await client.query('SELECT venue_id FROM installations WHERE id=$1',[id])).rows[0];if(!initial)fail('unavailable');
      const plan=await installationPlan(client,initial.venue_id,this.#planMode);
      if(!paidInstallationPlan(plan,this.#planMode))fail('permission_denied');
      const row=await lock(client,id);if(row.venue_id!==initial.venue_id)fail('conflict');if(row.revoked_at)fail('revoked');if(row.configuration_revision!==expectedRevision)fail('conflict');
      for(const s of services)await client.query('UPDATE installation_services SET state=$3,configuration=$4 WHERE installation_id=$1 AND service=$2',[id,s.service,s.state,s.configuration]);
      await client.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[id]);return view(client,id);
    });
  }
  async listWithSession(token:string):Promise<InstallationView[]> {
    return transaction(this.#pool,async client=>{
      const session=await resolveSession(client,token,{touch:false});
      const memberships=await client.query(`SELECT organisation_id,is_owner FROM organisation_memberships WHERE account_id=$1 AND ${organisationScopeSql('account_id','organisation_id')} FOR SHARE`,[session.accountId]);
      if(this.#planMode!=='existing')for(const m of [...memberships.rows].sort((a,b)=>a.organisation_id.localeCompare(b.organisation_id)))await readOrganisationPlan(client,m.organisation_id);
      const ids=await client.query(`SELECT i.id,i.venue_id,v.organisation_id,v.legal_business_id FROM installations i JOIN venues v ON v.id=i.venue_id WHERE v.organisation_id=ANY($1::uuid[]) AND i.superseded_by IS NULL ORDER BY i.id`,[memberships.rows.map(m=>m.organisation_id)]);
      const venuePlans=new Map<string,string>();
      if(this.#planMode==='test-venue-levels'){
        const venueIds=[...new Set(ids.rows.map(i=>i.venue_id as string))];
        // Expiry may update installations, so the whole captured venue set must be locked first.
        const locked=await client.query('SELECT id,organisation_id,legal_business_id FROM venues WHERE id=ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE',[venueIds]);
        for(const i of ids.rows){
          const venue=locked.rows.find(v=>v.id===i.venue_id);
          if(!venue||venue.organisation_id!==i.organisation_id||venue.legal_business_id!==i.legal_business_id)fail('permission_denied');
        }
        for(const venueId of venueIds)venuePlans.set(venueId,await installationPlan(client,venueId,this.#planMode));
      }
      const result:InstallationView[]=[];
      for(const i of ids.rows){
        let plan:string;
        if(this.#planMode==='test-venue-levels'){
          const row=await lock(client,i.id);
          if(row.superseded_by)continue;
          plan=venuePlans.get(i.venue_id)!;
        }else plan=await installationPlan(client,(await client.query('SELECT venue_id FROM installations WHERE id=$1',[i.id])).rows[0].venue_id,this.#planMode);
        const v=await view(client,i.id,1,true);
        if(this.#planMode==='test-venue-levels'&&(v.venueId!==i.venue_id||v.organisationId!==i.organisation_id||v.legalBusinessId!==i.legal_business_id))fail('permission_denied');
        maskPlan(v,plan,this.#planMode);v.canRevoke=memberships.rows.find(m=>m.organisation_id===i.organisation_id).is_owner;
        if(v.canRevoke&&!paidInstallationPlan(plan,this.#planMode))v.needsPlan=true;
        // Provisioning values may contain adapter authority; account screens receive status only.
        for(const s of v.services)s.configuration={};result.push(v);}
      await resolveSession(client,token,{touch:false});return result;
    });
  }
  async revokeWithSession(token:string,csrfToken:string,id:string,{removeFromPortal=false}:{removeFromPortal?:boolean}={}):Promise<InstallationView> {
    if(!isPairingUuid(id))fail('permission_denied');
    return transaction(this.#pool,async client=>{
      const session=await resolveSession(client,token,{csrfToken,touch:false});
      const permission=await client.query(`SELECT m.organisation_id,v.id AS venue_id FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id
        JOIN installations i ON i.venue_id=v.id WHERE i.id=$1 AND m.account_id=$2 AND m.is_owner AND ${organisationScopeSql('m.account_id','m.organisation_id')} FOR SHARE OF m`,[id,session.accountId]);
      const membership=permission.rows[0];
      if(!membership)fail('permission_denied');
      if(removeFromPortal){
        // Take the same venue lock as replacement before choosing the current installation.
        const venue=(await client.query('SELECT organisation_id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[membership.venue_id])).rows[0];
        if(venue?.organisation_id!==membership.organisation_id)fail('permission_denied');
      }
      const row=await lock(client,id);
      if(removeFromPortal&&(row.superseded_by||row.venue_id!==membership.venue_id||row.organisation_id!==membership.organisation_id))fail('permission_denied');
      await resolveSession(client,token,{csrfToken});

      const revoke=!removeFromPortal||!row.revoked_at;
      if(revoke)await client.query('UPDATE installations SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1',[id]);
      const result=await view(client,id);for(const s of result.services)s.configuration={};
      if(removeFromPortal){
        const removal=await client.query<{portal_removed_at:Date}>('UPDATE installations SET portal_removed_at=COALESCE(portal_removed_at,clock_timestamp()) WHERE id=$1 RETURNING portal_removed_at',[id]);
        await client.query('UPDATE remote_placements SET address=NULL WHERE installation_id=$1',[id]);
        await client.query("UPDATE remote_cell_moves SET state='cancelled',cancelled_at=clock_timestamp() WHERE installation_id=$1 AND state IN ('staged','ready')",[id]);
        result.portalRemovedAt=removal.rows[0]!.portal_removed_at.toISOString();
      }
      await resolveSession(client,token,{csrfToken,touch:false});
      if(revoke){
        const {portalRemovedAt:_,...revoked}=result;
        await client.query("INSERT INTO installation_revocations(installation_id,actor_kind,actor_id,reason,result) VALUES($1,'account',$2,'user_requested',$3) ON CONFLICT DO NOTHING",[id,session.accountId,revoked]);
        const revocation=(await client.query<{actor_kind:SecurityAuditActorKind;actor_id:string}>('SELECT actor_kind,actor_id FROM installation_revocations WHERE installation_id=$1',[id])).rows[0]!;
        await recordSecurityAuditEvent(client,{organisationId:membership.organisation_id,venueId:result.venueId,type:'installation.revoked',actorKind:revocation.actor_kind,actorId:revocation.actor_id,subjectKind:'installation',subjectId:id,sourceId:id});
      }
      return result;
    });
  }
}
