import {createPublicKey,randomUUID,verify} from 'node:crypto';
import {organisationScopeSql} from '@waitron-cloud/identity';
import {PairingCodes,pairingCodeKeysFromEnv,type PairingCodeKeys} from './pairing-codes.ts';
import type {Pool,PoolClient} from 'pg';
import {resolveSession,IdentityError} from '@waitron-cloud/identity';
import {insertVenueInstallation,RegistrationError,RegistrationStore,type ConnectionBinding,type Registration} from './index.ts';
import {transaction} from './transaction.ts';
import {isPairingUuid,PairingError,type GoLiveBinding,type LiveBusiness,type PairingAttempt} from './pairing-proof.ts';
import {recordSecurityAuditEvent} from './security-audit.ts';
import {lockPaidMailPause} from './paid-mail-pause.ts';
import {AccountActionProofError} from './account-action-proof.ts';
import {requireConnectionProof,requirePendingConnectionProof} from './connection-proof.ts';
import {OwnerTransferError} from './owner-transfer.ts';
import {insertOwnedOrganisation,lockOwnedOrganisations,matchingTaxBusinesses,ordinaryOrganisationSql} from './account-businesses.ts';
export class OtherBusinessError extends PairingError {
  readonly reason='venue_in_other_business';
  constructor(){super('permission_denied');}
}
export class VenueWentLiveError extends PairingError {
  readonly reason='venue_went_live';
  constructor(){super('permission_denied');}
}
interface Row {
  cloud_session_id?:string|null;cloud_security_revision?:number|null;
  id:string;public_key:string;requested_venue_id:string|null;venue_name:string|null;environment:string;code_hash:string;expires_at:Date;
  failed_codes:number;cloud_account_id:string|null;organisation_id:string|null;legal_business_id:string|null;result:Registration|null;
  go_live:(GoLiveBinding & {superseded?:boolean})|null;replaces_installation_id:string|null;venue_in_other_business:boolean;
}
export interface PairingView {
  requestId:string;venueId:string;environment:string;expiresAt:string;
  state:'awaiting_cloud'|'awaiting_local'|'complete';organisationId?:string;legalBusinessId?:string;
  venueName?:string;organisationName?:string;legalBusinessName?:string;registration?:Registration;
  /** `recentContact`: `lastContactAt` was less than five minutes ago by the database's clock. */
  replacing?:{installationId:string;address:string|null;lastContactAt:string|null;recentContact:boolean};
  /** The printed host name an ended box left behind, which the asking box takes over. */
  keptAddress?:string;
  /** Only for a member of the organisation that holds the venue, and never on a Go live request. */
  preparation?:true;
  /** Only in the asking box's status reply. */
  refusal?:'venue_in_other_business';
}
function machineBinding(row:Row,c:PairingAttempt) {
  if(row.go_live?.superseded)throw new PairingError('pairing_unavailable');
  if(row.public_key!==c.publicKey||(row.requested_venue_id??'')!==c.venueId||row.environment!==c.environment)throw new PairingError('binding_conflict');
  if(row.go_live?.sourceInstallationId!==c.goLive?.sourceInstallationId || row.go_live?.nodeId!==c.goLive?.nodeId
    || row.go_live?.tunnelPublicKey!==c.goLive?.tunnelPublicKey)throw new PairingError('binding_conflict');
}
async function lock(client:PoolClient,id:string):Promise<Row> {
  if(!isPairingUuid(id))throw new PairingError('pairing_unavailable');
  const row=(await client.query<Row>('SELECT * FROM pairing_requests WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!row)throw new PairingError('pairing_unavailable');return row;
}
async function available(client:PoolClient,row:Row,checkInstallation=true) {
  if(row.result) {
    if(checkInstallation&&!(await client.query('SELECT id FROM installations WHERE id=$1 AND revoked_at IS NULL FOR SHARE',[row.result.installationId])).rowCount)throw new PairingError('pairing_unavailable');
  }else if(row.failed_codes>=5||!(await client.query('SELECT expires_at>clock_timestamp() AS valid FROM pairing_requests WHERE id=$1',[row.id])).rows[0]?.valid)throw new PairingError('pairing_unavailable');
}
async function view(client:PoolClient,row:Row):Promise<PairingView> {
  const result:PairingView={requestId:row.id,venueId:row.requested_venue_id??'',environment:row.environment,expiresAt:row.expires_at.toISOString(),state:row.result?'complete':row.organisation_id?'awaiting_local':'awaiting_cloud'};
  const businessId=row.result?.legalBusinessId??row.legal_business_id;
  const group=row.result?.organisationId??row.organisation_id;
  if(group&&businessId) {
    const names=(await client.query('SELECT o.name AS organisation, b.name AS business FROM organisations o JOIN legal_businesses b ON b.organisation_id=o.id WHERE o.id=$1 AND b.id=$2',[group,businessId])).rows[0];
    if(typeof names?.organisation!=='string'||!names.organisation.trim()||typeof names?.business!=='string'||!names.business.trim())throw new PairingError('pairing_unavailable');
    result.organisationId=group;result.legalBusinessId=businessId;
    result.organisationName=names.organisation;result.legalBusinessName=names.business;
  }
  if(row.result)result.registration=row.result;return result;
}
async function permission(client:PoolClient,account:string,org:string,business:string) {
  if(!isPairingUuid(org)||!isPairingUuid(business))throw new PairingError('permission_denied');
  const result=await client.query(`SELECT m.account_id FROM organisation_memberships m JOIN cloud_accounts a ON a.id=m.account_id
    JOIN legal_businesses b ON b.organisation_id=m.organisation_id
    WHERE m.account_id=$1 AND m.organisation_id=$2 AND b.id=$3 AND m.can_register_venues AND a.disabled_at IS NULL
    AND ${organisationScopeSql('a.id','m.organisation_id')} AND ${ordinaryOrganisationSql('m.organisation_id')} FOR SHARE OF m,a,b`,[account,org,business]);
  if(!result.rowCount)throw new PairingError('permission_denied');
}
async function requestedVenue(client:PoolClient,row:Row,org:string,business:string){
  if(!row.requested_venue_id)return;
  const venue=await client.query(`SELECT id FROM venues WHERE id=$1 AND organisation_id=$2
    AND legal_business_id=$3 AND environment=$4`,[row.requested_venue_id,org,business,row.environment]);
  if(!venue.rowCount)throw new PairingError('permission_denied');
}
/** Names the reason only to an owner who chose the business that holds the venue. */
async function refuseLiveVenue(client:PoolClient,row:Row,account:string,org:string,business:string,token:string,csrf:string){
  if(row.result||row.environment!=='test'&&!row.go_live)return;
  if(!isPairingUuid(org)||!isPairingUuid(business))return;
  const live=await client.query(`SELECT 1 FROM venues v
    JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.account_id=$2 AND m.is_owner
    WHERE v.id=$1 AND v.organisation_id=$3 AND v.legal_business_id=$4 AND v.environment='production'
      AND ($5::uuid IS NULL OR EXISTS(SELECT 1 FROM installations i WHERE i.id=$5 AND i.venue_id=v.id))
      AND ${organisationScopeSql('m.account_id','m.organisation_id')} AND ${ordinaryOrganisationSql('m.organisation_id')}`,
    [row.requested_venue_id,account,org,business,row.go_live?.sourceInstallationId??null]);
  if(!live.rowCount)return;
  // The session can end while the approval waits for a lock.
  await requireConnectionProof(client,token,csrf);
  throw new VenueWentLiveError();
}
/** Notes on the request whether this owner chose a business that does not hold the venue. Anybody but an owner of the organisation that holds it changes nothing. */
async function noteOtherBusiness(client:PoolClient,row:Row,account:string,org:string,business:string){
  const result=await client.query<{venue_in_other_business:boolean}>(`UPDATE pairing_requests p SET venue_in_other_business=(v.organisation_id,v.legal_business_id)<>($2,$3) FROM venues v
    JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.account_id=$4 AND m.is_owner
    WHERE p.id=$1 AND v.id=p.requested_venue_id AND v.environment=p.environment AND ${organisationScopeSql('m.account_id','m.organisation_id')}
      AND ${ordinaryOrganisationSql('m.organisation_id')} RETURNING p.venue_in_other_business`,[row.id,org,business,account]);
  return result.rows[0]?.venue_in_other_business;
}
/** Joins `i` (installations) to its last contact, else when it was connected, and whether that is recent. */
export const installationContactSql=`CROSS JOIN LATERAL (SELECT t.contact_at,t.contact_at>clock_timestamp()-interval '5 minutes' AS recent FROM (
  SELECT COALESCE(i.last_contact_at,GREATEST(
    (SELECT max(e.occurred_at) FROM security_audit_events e JOIN venues ev ON ev.id=e.venue_id AND ev.organisation_id=e.organisation_id
      WHERE e.venue_id=i.venue_id AND e.event_type IN ('pairing.local_approved','replacement.approved')),
    -- A handover records no pairing event; the box it retired carries the time instead.
    (SELECT max(p.revoked_at) FROM installations p WHERE p.superseded_by=i.id)
  )) AS contact_at) t) contact`;
/** The venue's latest box, unless it is the asking one. `ended`: it was removed or stopped, and nothing has succeeded it. */
async function priorBox(client:PoolClient,row:Row,account:string){
  if(!row.requested_venue_id||row.go_live)return;
  return (await client.query<{id:string;ended:boolean;name:string|null;address:string|null;contact_at:Date|null;recent:boolean|null;is_owner:boolean}>(`
    SELECT i.id,i.revoked_at IS NOT NULL AS ended,v.display_name AS name,h.hostname AS address,contact.contact_at,contact.recent,m.is_owner FROM venues v
    JOIN installations i ON i.venue_id=v.id AND i.superseded_by IS NULL AND i.public_key<>$3
    JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.account_id=$4
    LEFT JOIN remote_hostnames h ON h.venue_id=v.id AND h.kind='public'
    ${installationContactSql}
    WHERE v.id=$1 AND v.environment=$2 AND ${organisationScopeSql('m.account_id','m.organisation_id')}
      AND ${ordinaryOrganisationSql('m.organisation_id')}`,[row.requested_venue_id,row.environment,row.public_key,account])).rows[0];
}
/** Its own read, because `priorBox` skips the asking box and so finds nothing once that box has connected. */
async function inPreparation(client:PoolClient,row:Row,account:string){
  if(!row.requested_venue_id||row.go_live)return false;
  return !!(await client.query(`SELECT 1 FROM venues v JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.account_id=$3
    WHERE v.id=$1 AND v.environment=$2 AND v.venue_kind='preparation' AND ${organisationScopeSql('m.account_id','m.organisation_id')}
      AND ${ordinaryOrganisationSql('m.organisation_id')}`,[row.requested_venue_id,row.environment,account])).rowCount;
}
async function pendingAuthority(client:PoolClient,row:Row){
  try{await requirePendingConnectionProof(client,row.cloud_account_id!,row.cloud_session_id!,row.cloud_security_revision!);}
  catch(error){if(error instanceof AccountActionProofError||error instanceof IdentityError)throw new PairingError('pairing_unavailable');throw error;}
}
async function preparationForOwner(client: PoolClient, row: Row, accountId: string) {
  const {rows: [venue]} = await client.query<{organisation_id: string; legal_business_id: string; display_name: string|null}>(`
    SELECT v.organisation_id,v.legal_business_id,v.display_name FROM venues v
    JOIN installations i ON i.venue_id=v.id AND i.id=$2 AND i.revoked_at IS NULL AND i.superseded_by IS NULL
    JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.account_id=$3 AND m.is_owner
    WHERE v.id=$1 AND (CASE WHEN $4::boolean THEN v.environment='production' ELSE v.environment='test' AND v.venue_kind='preparation' END)
      AND ${organisationScopeSql('m.account_id', 'm.organisation_id')}
    FOR SHARE OF m`, [row.requested_venue_id, row.result?.installationId ?? row.go_live!.sourceInstallationId, accountId, !!row.result]);
  if (!venue) throw new PairingError('permission_denied');
  return venue;
}
function fromSource(row:Row) {
  return !!row.go_live && !!row.organisation_id && !row.cloud_account_id;
}
async function practiceSource(client:PoolClient,row:Row) {
  const {rows:[source]}=await client.query<{organisation_id:string;legal_business_id:string;public_key:string}>(`
    SELECT v.organisation_id,v.legal_business_id,i.public_key FROM venues v
    JOIN installations i ON i.venue_id=v.id AND i.id=$2
    WHERE v.id=$1 AND v.environment='test' AND v.venue_kind='preparation'
      AND i.revoked_at IS NULL AND i.superseded_by IS NULL FOR SHARE OF v,i`,
    [row.requested_venue_id,row.go_live!.sourceInstallationId]);
  if(!source || (row.organisation_id && (source.organisation_id!==row.organisation_id ||
    source.legal_business_id!==row.legal_business_id)))throw new PairingError('pairing_unavailable');
  return source;
}
type SourceProof={payload:string;signature:string};
function verifySource(proof:SourceProof,publicKey:string) {
  const signature=Buffer.from(proof.signature,'base64url');
  try {
    const key=createPublicKey({key:Buffer.from(publicKey,'base64url'),format:'der',type:'spki'});
    if(key.asymmetricKeyType==='ed25519' && signature.toString('base64url')===proof.signature &&
      verify(null,Buffer.from(proof.payload,'base64url'),key,signature))return;
  } catch { /* A stored key that cannot be read proves nothing. */ }
  throw new PairingError('invalid_proof');
}
type ReclaimBackup = (client: PoolClient, installationId: string, location: {endpoint: string; bucket: string; region: string}) => Promise<void>;
type MovePreparationPlacement = (client: PoolClient, binding: {
  venueId: string; sourceInstallationId: string; installationId: string|null; peerPublicKey: string; browserApproved?: boolean;
}) => Promise<void>;
type GoLiveServices = {requireBackups:()=>void;reclaimBackup: ReclaimBackup;movePlacement: MovePreparationPlacement};

async function requireFreshSigningKey(client:PoolClient,publicKey:string) {
  if ((await client.query('SELECT 1 FROM installations WHERE public_key=$1', [publicKey])).rowCount)
    throw new PairingError('binding_conflict');
}

async function activeOwner(client:PoolClient,venueId:string,accountId:string|null) {
  const readOwner = async () => {
    const owner=(await client.query<{organisation_id: string; account_id: string; owner_since:string|null}>(`
    SELECT v.organisation_id,a.id AS account_id,m.owner_since::text FROM cloud_accounts a
    JOIN organisation_memberships m ON m.account_id=a.id
    JOIN organisations o ON o.id=m.organisation_id
    JOIN venues v ON v.organisation_id=o.id
    WHERE ($1::uuid IS NULL OR a.id=$1) AND a.disabled_at IS NULL AND v.id=$2 AND m.is_owner
      AND ${organisationScopeSql('m.account_id', 'm.organisation_id')}
    FOR NO KEY UPDATE OF a`, [accountId, venueId])).rows[0];
    if(!owner)return;
    const groups=await lockOwnedOrganisations(client,owner.account_id);
    if(groups.some(group=>group.id===owner.organisation_id))
      return {...owner,groups:groups.map(group=>group.id)};
  };
  if (accountId === null) await client.query('SAVEPOINT pairing_owner');
  let owner = await readOwner();
  if (!owner && accountId === null) {
    // A transfer can replace the membership while we wait. Release the old account before locking the new one.
    await client.query('ROLLBACK TO SAVEPOINT pairing_owner');
    owner = await readOwner();
  }
  if (accountId === null) await client.query('RELEASE SAVEPOINT pairing_owner');
  if (!owner) throw new PairingError('permission_denied');
  return owner;
}

async function liveMatch(client:PoolClient,b:LiveBusiness,venueId:string,groups:string[]) {
  const matches=await matchingTaxBusinesses(client,groups,b.country,b.taxNumber);
  const current=matches.find(match=>match.id===b.legalBusinessId);
  if(current)return current;
  await requireMovableVenue(client,venueId);
  const destination=matches[0];
  if(destination&&destination.organisation_id!==b.organisationId)
    await requireNoTransfer(client,destination.organisation_id);
  return destination;
}

export async function requireMovableVenue(client:PoolClient,venueId:string) {
  if((await client.query(`
    SELECT 1 FROM billing_venues WHERE venue_id=$1
    UNION ALL SELECT 1 FROM billing_service_authority WHERE venue_id=$1`,[venueId])).rowCount)
    throw new RegistrationError('billing_business_change');
}

export async function transferPending(client:PoolClient,organisationId:string) {
  return !!(await client.query(
    "SELECT 1 FROM owner_transfers WHERE organisation_id=$1 AND state='pending' AND expires_at>clock_timestamp()",
    [organisationId])).rowCount;
}

export async function requireNoTransfer(client:PoolClient,organisationId:string) {
  if(await transferPending(client,organisationId))throw new OwnerTransferError('transfer_pending');
}

/** The caller owns the transaction and has verified the signed binding and owner session. */
export async function switchPreparationVenue(client: PoolClient, input: {
  accountId: string;
  venueId: string;
  sourceInstallationId: string;
  publicKey: string;
}, reclaimBackup: ReclaimBackup): Promise<Registration> {
  return switchVenue(client,input,reclaimBackup);
}
async function switchVenue(client:PoolClient,input:{
  venueId:string;sourceInstallationId:string;publicKey:string;business?:LiveBusiness;
} & ({accountId:string}|{organisationId:string}),reclaimBackup:ReclaimBackup):Promise<Registration>{
  const {venueId, sourceInstallationId, publicKey} = input;
  const owner = await activeOwner(client,venueId,"accountId" in input ? input.accountId : null);
  if ("organisationId" in input && owner.organisation_id!==input.organisationId) throw new PairingError('binding_conflict');

  // Backup verification takes the policy before the location and point locks.
  await client.query('SELECT id FROM backup_verification_policy WHERE id=1 FOR SHARE');
  const {rows: [venue]} = await client.query<{legal_business_id: string}>(`
    SELECT legal_business_id FROM venues WHERE id=$1 AND organisation_id=$2
      AND environment='test' AND venue_kind='preparation' FOR NO KEY UPDATE`, [venueId, owner.organisation_id]);
  if (!venue) throw new PairingError('pairing_unavailable');
  const source = await client.query(`SELECT id FROM installations WHERE id=$1 AND venue_id=$2
    AND revoked_at IS NULL AND superseded_by IS NULL FOR UPDATE`, [sourceInstallationId, venueId]);
  if (!source.rowCount) throw new PairingError('binding_conflict');
  await requireFreshSigningKey(client,publicKey);
  const {rows: [location]} = await client.query<{endpoint: string; bucket: string; region: string}>(
    'SELECT endpoint,bucket,region FROM backup_locations WHERE venue_id=$1 FOR UPDATE', [venueId]);

  let group=owner.organisation_id;
  const b=input.business;
  if(b){
    if(b.organisationId!==owner.organisation_id||b.legalBusinessId!==venue.legal_business_id)throw new PairingError('binding_conflict');
    const match=await liveMatch(client,b,venueId,owner.groups);
    group=match?.organisation_id??await insertOwnedOrganisation(client,owner.account_id,b.name,owner.owner_since);
    venue.legal_business_id=match?.id??randomUUID();
    if(!match)await client.query('INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number) VALUES($1,$2,$3,$4,$5)',
      [venue.legal_business_id,group,b.name,b.country,b.taxNumber]);
  }
  const installation = await insertVenueInstallation(client, venueId, publicKey, sourceInstallationId);
  await client.query("UPDATE backup_recoveries SET status='closed' WHERE venue_id=$1 AND status<>'closed'", [venueId]);
  // Preparation archives stop being eligible for recovery and verification at the switch.
  await client.query("UPDATE backup_points SET deleting=true,practice=true,keep_until=statement_timestamp()+interval '720 hours' WHERE venue_id=$1 AND deleted_at IS NULL AND (NOT deleting OR (weekly AND ordered_at IS NULL AND keep_until IS NULL))", [venueId]);
  await lockPaidMailPause(client, venueId);
  await client.query('DELETE FROM paid_mail_pauses WHERE venue_id=$1', [venueId]);
  await client.query("UPDATE venues SET environment='production',venue_kind=NULL,legal_business_id=$2,organisation_id=$3,went_live_at=clock_timestamp() WHERE id=$1", [venueId,venue.legal_business_id,group]);
  if(group!==owner.organisation_id)await client.query('UPDATE venue_mail_signing SET organisation_id=$2 WHERE venue_id=$1 AND organisation_id=$3',
    [venueId,group,owner.organisation_id]);
  if (location) {
    await reclaimBackup(client, installation.id, location);
    // Practice settings do not opt the Live restaurant into weekly backups.
    await client.query(`UPDATE installation_services SET configuration=configuration-'schedule'
      WHERE installation_id=$1 AND service='retained_snapshots' AND configuration->>'schedule'='weekly'`, [installation.id]);
  }
  return {venueId, installationId: installation.id, organisationId: group, legalBusinessId: venue.legal_business_id};
}
/** Machine entry points accept claims only after verifyPairingProof succeeds. */
export class PairingStore {
  readonly #pool:Pool;
  readonly #codes:PairingCodes;
  readonly #goLive?:GoLiveServices;
  readonly reconnect?: (client:PoolClient,venue:string,id:string,policyLocked:boolean)=>Promise<void>;
  constructor(pool:Pool,keys:PairingCodeKeys|null|undefined=pairingCodeKeysFromEnv(process.env),
    goLive?:GoLiveServices,reconnect?:PairingStore["reconnect"]){
    this.#pool=pool;this.#codes=new PairingCodes(keys??undefined);this.#goLive=goLive;this.reconnect=reconnect;
  }
  async start(c:PairingAttempt,proof?:SourceProof):Promise<PairingView> {
    return transaction(this.#pool,async client=>{
      // Concurrent starts have different request IDs. Serialize before either locks a request.
      if(proof&&c.goLive)await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':go-live'),hashtext($1))",
        [c.goLive.sourceInstallationId]);
      await client.query(`INSERT INTO pairing_requests(id,public_key,requested_venue_id,environment,code_hash,venue_name,go_live) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(id) DO NOTHING`,[c.requestId,c.publicKey,c.venueId||null,c.environment,this.#codes.protect({id:c.requestId,public_key:c.publicKey,requested_venue_id:c.venueId||null,environment:c.environment},c.code),c.goLive?null:c.venueName||null,c.goLive??null]);
      const row=await lock(client,c.requestId);machineBinding(row,c);
      if(!this.#codes.matches(row,row.code_hash,c.code))throw new PairingError('binding_conflict');
      await available(client,row);
      const business=c.goLive?.business;
      const saved=row.go_live?.business;
      if(!!proof!==!!business || business?.organisationId!==saved?.organisationId || business?.legalBusinessId!==saved?.legalBusinessId ||
        business?.country!==saved?.country || business?.taxNumber!==saved?.taxNumber || business?.name!==saved?.name)
        throw new PairingError('binding_conflict');
      if(proof&&business){
        if(!row.go_live||!this.#goLive||row.cloud_account_id)throw new PairingError('binding_conflict');
        if(!row.result){
          // Lock requests before the venue, as completion does. A refused start rolls this back.
          await client.query(`UPDATE pairing_requests SET go_live=go_live || '{"superseded":true}'::jsonb
            WHERE id<>$1 AND go_live->>'sourceInstallationId'=$2 AND NOT (go_live ? 'superseded')
              AND organisation_id IS NOT NULL AND cloud_account_id IS NULL AND result IS NULL`,
            [row.id,row.go_live.sourceInstallationId]);
          const owner=await activeOwner(client,c.venueId,null);
          const source=await practiceSource(client,row);
          if(source.organisation_id!==owner.organisation_id)throw new PairingError('binding_conflict');
          verifySource(proof,source.public_key);
          if(business.organisationId!==source.organisation_id||business.legalBusinessId!==source.legal_business_id)
            throw new PairingError('binding_conflict');
          await liveMatch(client,business,c.venueId,owner.groups);
          await requireFreshSigningKey(client,c.publicKey);
          if((await client.query(
            'SELECT 1 FROM backup_locations WHERE venue_id=$1',[c.venueId])).rowCount)this.#goLive.requireBackups();
          await this.#goLive.movePlacement(client,{
            venueId:c.venueId,sourceInstallationId:row.go_live.sourceInstallationId,
            installationId:null,peerPublicKey:row.go_live.tunnelPublicKey,
          });
          await client.query('UPDATE pairing_requests SET organisation_id=$2,legal_business_id=$3 WHERE id=$1',
            [row.id,source.organisation_id,source.legal_business_id]);
          row.organisation_id=source.organisation_id;
          row.legal_business_id=source.legal_business_id;
        }
      }else if(fromSource(row))throw new PairingError('binding_conflict');
      return view(client,row);
    });
  }
  async status(c:PairingAttempt):Promise<PairingView> {
    return transaction(this.#pool,async client=>{
      const row=await lock(client,c.requestId);machineBinding(row,c);
      if(fromSource(row)&&!row.result){
        if(!this.#goLive)throw new PairingError('pairing_unavailable');
        await practiceSource(client,row);
        const renewed=await client.query(`UPDATE pairing_requests SET expires_at=clock_timestamp()+interval '10 minutes'
          WHERE id=$1 AND expires_at<=clock_timestamp() RETURNING expires_at`,[row.id]);
        if(renewed.rowCount)row.expires_at=renewed.rows[0].expires_at;
      }
      await available(client,row);
      const reply=await view(client,row);
      if(reply.state==='awaiting_cloud'&&row.venue_in_other_business)reply.refusal='venue_in_other_business';
      return reply;
    });
  }
  async businesses(token:string) {
    return transaction(this.#pool,async client=>{
      const session=await resolveSession(client,token,{touch:false});
      const result=await client.query(`SELECT o.id AS "organisationId",o.name AS "organisationName",b.id AS "legalBusinessId",
        b.name AS "legalBusinessName",b.country_code AS "countryCode" FROM organisation_memberships m
        JOIN organisations o ON o.id=m.organisation_id JOIN legal_businesses b ON b.organisation_id=o.id
        WHERE m.account_id=$1 AND m.can_register_venues AND ${organisationScopeSql('m.account_id','m.organisation_id')}
        AND ${ordinaryOrganisationSql('o.id')} AND o.name IS NOT NULL AND b.name IS NOT NULL ORDER BY o.name,b.name,b.id`,[session.accountId]);
      // A plain SELECT can wait behind table maintenance past the session deadline.
      await resolveSession(client,token,{touch:false});return result.rows;
    });
  }
  async #browser(id:string,code:string,token:string,csrf:string,choice?:{org:string;business:string;replacing?:string}):Promise<PairingView> {
    let noted=false,refusal:unknown=new PairingError('pairing_unavailable');
    const answer=async(client:PoolClient)=>{
      const proof=choice?await requireConnectionProof(client,token,csrf):undefined;
      const session=proof??await resolveSession(client,token,{csrfToken:csrf,touch:false});
      const row=await lock(client,id);
      if(fromSource(row)||row.go_live&&!this.#goLive)throw new PairingError('pairing_unavailable');
      if(row.failed_codes>=5)throw new PairingError('pairing_unavailable');
      await available(client,row,!row.go_live);
      const codeMatches=this.#codes.matches(row,row.code_hash,typeof code==='string'?code:'');
      if(typeof code!=='string'||!/^\d{8}$/.test(code)||!codeMatches) {
        await client.query('UPDATE pairing_requests SET failed_codes=LEAST(5,failed_codes+1) WHERE id=$1',[id]);
        return null;
      }
      if(row.cloud_account_id&&row.cloud_account_id!==session.accountId)throw new PairingError('permission_denied');
      if(choice&&row.go_live)await refuseLiveVenue(client,row,session.accountId,choice.org,choice.business,token,csrf);
      const preparation=row.go_live?await preparationForOwner(client,row,session.accountId):undefined;
      if(preparation&&row.result)await available(client,row);
      let prior=choice?undefined:await priorBox(client,row,session.accountId);
      if(choice) {
        if(row.organisation_id&&(row.organisation_id!==choice.org||row.legal_business_id!==choice.business))throw new PairingError('binding_conflict');
        if(preparation){
          if(preparation.organisation_id!==choice.org||preparation.legal_business_id!==choice.business)throw new PairingError('permission_denied');
        }else{
          await permission(client,session.accountId,choice.org,choice.business);
          const mismatch=await noteOtherBusiness(client,row,session.accountId,choice.org,choice.business);
          await client.query('SAVEPOINT noted');noted=true;
          if(mismatch){await requireConnectionProof(client,token,csrf);throw new OtherBusinessError();}
          await refuseLiveVenue(client,row,session.accountId,choice.org,choice.business,token,csrf);
          await requestedVenue(client,row,choice.org,choice.business);
        }
        prior=await priorBox(client,row,session.accountId);
        const replaced=prior?.ended?undefined:prior;
        if(replaced&&!replaced.is_owner)throw new PairingError('permission_denied');
        // The owner approves the box the page showed. A repeat keeps the first approval's box, even once that box has ended.
        const replaces=(row.cloud_account_id?row.replaces_installation_id:replaced?.id)??undefined;
        if(choice.replacing!==replaces||replaced&&replaced.id!==replaces)throw new PairingError('pairing_unavailable');
        await available(client,row);
        await client.query('UPDATE pairing_requests SET cloud_account_id=$2,organisation_id=$3,legal_business_id=$4,cloud_session_id=$5,cloud_security_revision=$6,replaces_installation_id=$7 WHERE id=$1',[id,session.accountId,choice.org,choice.business,proof!.sessionId,proof!.securityRevision,replaces]);
        row.cloud_account_id=session.accountId;row.organisation_id=choice.org;row.legal_business_id=choice.business;
        await recordSecurityAuditEvent(client,{organisationId:choice.org,venueId:null,type:'pairing.cloud_approved',actorKind:'account',actorId:session.accountId,subjectKind:'pairing_request',subjectId:row.id,sourceId:row.id});
      }
      const practising=await inPreparation(client,row,session.accountId);
      if(choice)await requireConnectionProof(client,token,csrf);
      await resolveSession(client,token,{csrfToken:csrf,touch:false});
      const reply=await view(client,row);
      if(practising)reply.preparation=true;
      if(prior?.is_owner){
        if(!prior.ended)reply.replacing={installationId:prior.id,address:prior.address,lastContactAt:prior.contact_at?.toISOString()??null,recentContact:prior.recent??false};
        else if(prior.address)reply.keptAddress=prior.address;
      }
      const name=preparation?preparation.display_name:reply.replacing||reply.keptAddress?prior!.name:row.venue_name;
      if(name)reply.venueName=name;
      return reply;
    };
    // Commit the failed-code count or the note for the box, and nothing else, before refusing the caller.
    const result=await transaction(this.#pool,client=>answer(client).catch(async error=>{
      if(!noted)throw error;
      await client.query('ROLLBACK TO SAVEPOINT noted');refusal=error;return null;
    }));
    if(!result)throw refusal;return result;
  }
  inspect(id:string,code:string,token:string,csrf:string){return this.#browser(id,code,token,csrf);}
  /** `replacing` is the installation the owner's page said this request replaces. */
  async approve(id:string,code:string,org:string,business:string,token:string,csrf:string,replacing?:string){
    if(replacing!==undefined&&!isPairingUuid(replacing))throw new RegistrationError('invalid_input');
    return this.#browser(id,code,token,csrf,{org,business,replacing});
  }
  async complete(c:PairingAttempt):Promise<PairingView> {
    return transaction(this.#pool,async client=>{
      if(!isPairingUuid(c.requestId))throw new PairingError('pairing_unavailable');
      const candidate=(await client.query<Row>('SELECT * FROM pairing_requests WHERE id=$1',[c.requestId])).rows[0];
      if(!candidate)throw new PairingError('pairing_unavailable');
      machineBinding(candidate,c);await available(client,candidate,false);
      if(!candidate.cloud_account_id&&!fromSource(candidate))throw new PairingError('approval_required');
      if(!candidate.go_live)await requestedVenue(client,candidate,c.organisationId,c.legalBusinessId);
      // Browser approval retains its session authority through local completion.
      if(!candidate.result&&!fromSource(candidate))await pendingAuthority(client,candidate);
      const row=await lock(client,c.requestId);machineBinding(row,c);await available(client,row,false);

      if(row.organisation_id!==c.organisationId||row.legal_business_id!==c.legalBusinessId)throw new PairingError('binding_conflict');
      if(row.go_live){
        if(!this.#goLive)throw new PairingError('pairing_unavailable');
        if(row.result){await available(client,row);return view(client,row);}
        const registered=await switchVenue(client,{
          ...row.cloud_account_id?{accountId:row.cloud_account_id}:{organisationId:c.organisationId},venueId:c.venueId,
          business:row.go_live.business,sourceInstallationId:row.go_live.sourceInstallationId,publicKey:row.public_key},this.#goLive.reclaimBackup);
        if(!row.go_live.business&&(registered.organisationId!==row.organisation_id||registered.legalBusinessId!==row.legal_business_id))
          throw new PairingError('binding_conflict');
        await this.#goLive.movePlacement(client,{
          venueId:registered.venueId,sourceInstallationId:row.go_live.sourceInstallationId,
          installationId:registered.installationId,peerPublicKey:row.go_live.tunnelPublicKey,
          browserApproved:!!row.cloud_account_id,
        });
        return this.#saveResult(client,row,registered);
      }
      if(!row.cloud_account_id)throw new PairingError('approval_required');
      if(row.result){
        // Completion never holds an installation while waiting for its policy parents.
        const authority=await client.query('SELECT 1 FROM billing_service_authority WHERE venue_id=$1',[row.result.venueId]);
        if(authority.rowCount){
          await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[row.organisation_id]);
        }
        const venue=await client.query(`SELECT id FROM venues WHERE id=$1 AND organisation_id=$2
          AND legal_business_id=$3 AND environment=$4 FOR NO KEY UPDATE`,
        [row.result.venueId,row.organisation_id,row.legal_business_id,row.environment]);
        if(!venue.rowCount)throw new PairingError('pairing_unavailable');
        await available(client,row);return view(client,row);
      }
      await permission(client,row.cloud_account_id,c.organisationId,c.legalBusinessId);
      await requestedVenue(client,row,c.organisationId,c.legalBusinessId);
      await available(client,row);
      const binding:ConnectionBinding={operationId:row.id,installationKey:row.public_key,venueId:row.requested_venue_id??'',environment:row.environment,organisationId:c.organisationId,legalBusinessId:c.legalBusinessId};
      const prior=await priorBox(client,row,row.cloud_account_id);
      const transfer=row.environment==='production'&&row.requested_venue_id&&this.reconnect;
      const policyLocked=transfer&&(await client.query('SELECT id FROM backup_verification_policy WHERE id=1 FOR SHARE SKIP LOCKED')).rowCount;
      const registration=new RegistrationStore(this.#pool,client);
      await registration.start(binding);await registration.approveLocal(binding,row.id);await registration.approveCloud(binding,row.cloud_account_id);
      const registered=await registration.complete(binding,row.replaces_installation_id??undefined);
      if(transfer)await transfer(client,registered.venueId,registered.installationId,!!policyLocked);
      if(row.replaces_installation_id)await recordSecurityAuditEvent(client,{organisationId:registered.organisationId,venueId:registered.venueId,type:'replacement.approved',actorKind:'account',actorId:row.cloud_account_id,subjectKind:'replacement',subjectId:row.id,sourceId:row.id});
      else if(row.venue_name&&!(prior?.ended&&prior.address))await client.query('UPDATE venues SET display_name=$2 WHERE id=$1',[registered.venueId,row.venue_name]);
      return this.#saveResult(client,row,registered);
    });
  }
  async #saveResult(client:PoolClient,row:Row,registered:Registration){
    const actor=fromSource(row)
      ? {actorKind:'installation' as const,actorId:row.go_live!.sourceInstallationId}
      : {actorKind:'local_authority' as const,actorId:row.id};
    await recordSecurityAuditEvent(client,{organisationId:registered.organisationId,venueId:registered.venueId,type:'pairing.local_approved',...actor,subjectKind:'pairing_request',subjectId:row.id,sourceId:row.id});
    if(!fromSource(row))await pendingAuthority(client,row);
    await available(client,row);
    await client.query('UPDATE pairing_requests SET result=$2 WHERE id=$1',[row.id,registered]);row.result=registered;
    return view(client,row);
  }
}
