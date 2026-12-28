import type {Pool,PoolClient} from 'pg';
import {certificateDigest,routeCells} from './certificate-digest.ts';
import {resolveCname} from 'node:dns/promises';
import {dnsInstructions,verifyDelegation,validateCsr} from './certificates.ts';
import {boundedResolveCname,type ResolveCname} from './dns-lookup.ts';
import {requireRemotePlan,eligibleRemoteInstallations,legacyRemoteExclusion,lockLegacyRemoteScope} from './plan-permissions.ts';
import {transaction,readRemotePlacement as placement,staffNameColumn,type RemotePlacement,type PlanMode,publicNamesSql} from '@waitron-cloud/registration';
import {isUuid,isHostname,isPeerKey,type GatewayManifest,type GatewayRoute,type AcceptedGatewayManifest,type ReportingGatewayRoute} from './manifest.ts';
import type {CustomerMenuCells} from './guest-menu.ts';
export interface CellInput {id:string;country:string;provider:string;environment:string;suffix:string;zone?:string;subnet:number;publicKey:string;endpoint:string}
export type Placement=RemotePlacement;
export interface CellMove {
 operationId:string;installationId:string;venueId:string;expectedRevision:number;
 state:'staged'|'ready'|'completed'|'cancelled';readinessSequence:number|null;revision:number|null;
 source:Placement;target:Placement;
}
export interface StageMoveInput {operationId:string;installationId:string;targetCellId:string;targetPeerPublicKey:string;port?:number;expectedRevision:number}
export interface CertificateAuthorization {chosen?:string;hostname:string;assigned:string;dnsName:string;revision:number;binding?:{venueId:string;publicKey:string}}
export interface TrafficCoverageJournal {expect(client:PoolClient,manifest:AcceptedGatewayManifest):Promise<void>}
function fail(code:string):never {throw new Error(code);}
// Callers hold the cell row lock until the placement or move commits.
async function freeAddress(client:PoolClient,cell:{id:string;subnet:number}):Promise<string>{
 const {rows:[free]}=await client.query(`SELECT host(candidate) AS address
  FROM (SELECT $2::inet + n AS candidate FROM generate_series(2,65) n) addresses
  WHERE NOT EXISTS (SELECT FROM remote_placements WHERE cell_id=$1 AND address=candidate)
   AND NOT EXISTS (SELECT FROM remote_cell_moves WHERE target_cell_id=$1 AND target_address=candidate AND state IN ('staged','ready'))
  ORDER BY candidate LIMIT 1`,[cell.id,`10.77.${cell.subnet}.0`]);
 return free?.address??fail('cell_full');
}
export const routeNamesSql=`${publicNamesSql('u')} AS "publicHostnames",
 (SELECT n.hostname FROM venue_names n WHERE n.venue_id=u.venue_id AND n.disabled_at IS NULL) AS "chosenHostname"`;
export const gatewayRoute=(p:GatewayRoute):GatewayRoute=>({installationId:p.installationId,venueId:p.venueId,staffHostname:p.staffHostname,publicHostnames:p.publicHostnames,...(p.chosenHostname&&{chosenHostname:p.chosenHostname}),address:p.address,port:p.port,peerPublicKey:p.peerPublicKey});
// Peer keys are claimed in two tables, so both claim paths share this transaction lock.
async function lockPeerKey(client:PoolClient,key:string){await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);}
async function claimPlacementPeer(client:PoolClient,key:string){
 await lockPeerKey(client,key);
 if((await client.query("SELECT 1 FROM remote_cell_moves WHERE target_peer_public_key=$1 AND state IN ('staged','ready') LIMIT 1",[key])).rowCount)
  fail('placement_conflict');
}
async function rejectRetiredPeer(client:PoolClient,venueId:string,key:string){
 // Retired boxes keep their private tunnel keys; recorded keys must not regain a route.
 const used=await client.query(`SELECT 1 FROM installation_services s JOIN installations i ON i.id=s.installation_id
  WHERE i.venue_id=$1 AND s.service='remote_access' AND s.configuration->>'peerPublicKey'=$2
  UNION ALL SELECT 1 FROM installation_replacements WHERE venue_id=$1 AND $2 IN (peer_public_key,old_peer_public_key)
  UNION ALL SELECT 1 FROM remote_cell_moves WHERE venue_id=$1 AND $2 IN (source_peer_public_key,target_peer_public_key) LIMIT 1`,[venueId,key]);
 if(used.rowCount)fail('placement_conflict');
}
async function isRetiredPredecessor(client:PoolClient,venueId:string,currentId:string,priorId:string){
 const result=await client.query(`WITH RECURSIVE retired AS (
  SELECT id FROM installations WHERE superseded_by=$1 AND venue_id=$2 AND revoked_at IS NOT NULL
  UNION ALL SELECT i.id FROM installations i JOIN retired r ON i.superseded_by=r.id
   WHERE i.venue_id=$2 AND i.revoked_at IS NOT NULL
 ) SELECT 1 FROM retired WHERE id=$3`,[currentId,venueId,priorId]);
 return !!result.rowCount;
}
export {staffNameColumn};
export {placement as readRemotePlacement};
async function saveProvisioning(client:PoolClient,installationId:string,customerGuestMenu:boolean):Promise<Placement>{
 const result=(await placement(client,installationId,customerGuestMenu))!;
 await client.query("UPDATE installation_services SET state='provisioning',configuration=$2 WHERE installation_id=$1 AND service='remote_access'",[installationId,{version:1,...result}]);
 await client.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[installationId]);
 return result;
}
async function certificateAuthorization(client:PoolClient,id:string,kind:'staff'|'public',csr:string,lock:'share'|'update',mode:PlanMode,customerGuestMenu:boolean,requested?:string):Promise<CertificateAuthorization>{
 await requireRemotePlan(client,id,mode);
 const row=(await client.query(`SELECT i.revoked_at,i.configuration_revision,i.venue_id AS installation_venue_id,i.public_key,p.venue_id,${staffNameColumn(customerGuestMenu)} AS staff_hostname,u.hostname AS public_hostname,s.assigned_hostname AS staff_assigned,u.assigned_hostname AS public_assigned,
  (SELECT n.hostname FROM venue_names n WHERE n.venue_id=p.venue_id AND n.disabled_at IS NULL) AS chosen
  FROM installations i JOIN remote_placements p ON p.installation_id=i.id
  JOIN remote_hostnames s ON s.venue_id=p.venue_id AND s.kind='staff' JOIN remote_hostnames u ON u.venue_id=p.venue_id AND u.kind='public'
  WHERE i.id=$1 FOR ${lock==='update'?'UPDATE':'SHARE'} OF i`,[id])).rows[0];
 if(!row)fail('installation_unavailable');if(row.revoked_at)fail('revoked');const assigned=row[kind+'_assigned'];
 const chosen=kind==='public'?row.chosen:undefined;
 const hostname=kind==='public'&&requested&&(requested===assigned||requested===chosen)?requested:row[kind+'_hostname'];
 validateCsr(csr,hostname);
 return {hostname,assigned,...(chosen&&{chosen}),dnsName:'_acme-challenge.'+(hostname===chosen?chosen:assigned),revision:Number(row.configuration_revision),
  ...(mode==='test-venue-levels'?{binding:{venueId:row.installation_venue_id,publicKey:row.public_key}}:{})};
}
async function move(client:PoolClient,id:string,customerGuestMenu:boolean,lock=false):Promise<CellMove|undefined>{
 const {rows}=await client.query(`SELECT m.id AS "operationId",m.installation_id AS "installationId",m.venue_id AS "venueId",
  m.expected_revision AS "expectedRevision",m.state,m.readiness_sequence AS "readinessSequence",m.completed_revision AS revision,
  m.source_cell_id AS "sourceCellId",host(m.source_address) AS "sourceAddress",m.source_peer_public_key AS "sourcePeerPublicKey",m.source_port AS "sourcePort",
  sc.public_key AS "sourceGatewayPublicKey",sc.endpoint AS "sourceEndpoint",
  m.target_cell_id AS "targetCellId",host(m.target_address) AS "targetAddress",m.target_peer_public_key AS "targetPeerPublicKey",m.target_port AS "targetPort",
  tc.public_key AS "targetGatewayPublicKey",tc.endpoint AS "targetEndpoint",${staffNameColumn(customerGuestMenu)} AS "staffHostname",u.hostname AS "publicHostname"
  FROM remote_cell_moves m JOIN remote_cells sc ON sc.id=m.source_cell_id JOIN remote_cells tc ON tc.id=m.target_cell_id
  JOIN remote_hostnames s ON s.venue_id=m.venue_id AND s.kind='staff' JOIN remote_hostnames u ON u.venue_id=m.venue_id AND u.kind='public'
  WHERE m.id=$1${lock?' FOR UPDATE OF m':''}`,[id]);
 const row=rows[0];if(!row)return;
 const common={installationId:row.installationId,venueId:row.venueId,staffHostname:row.staffHostname,publicHostname:row.publicHostname};
 return {operationId:row.operationId,installationId:row.installationId,venueId:row.venueId,expectedRevision:Number(row.expectedRevision),state:row.state,
  readinessSequence:row.readinessSequence===null?null:Number(row.readinessSequence),revision:row.revision===null?null:Number(row.revision),
  source:{...common,cellId:row.sourceCellId,address:row.sourceAddress,peerPublicKey:row.sourcePeerPublicKey,port:row.sourcePort,gatewayPublicKey:row.sourceGatewayPublicKey,endpoint:row.sourceEndpoint},
  target:{...common,cellId:row.targetCellId,address:row.targetAddress,peerPublicKey:row.targetPeerPublicKey,port:row.targetPort,gatewayPublicKey:row.targetGatewayPublicKey,endpoint:row.targetEndpoint}};
}
/** Cells and addresses stay operator-selected; configured test boxes submit only their peer key. */
export class RemoteAccessStore {
 readonly #pool:Pool;readonly #planMode:PlanMode;readonly #trafficCoverage:TrafficCoverageJournal|undefined;readonly #customerGuestMenu:boolean;
 constructor(pool:Pool,planMode:PlanMode='existing',trafficCoverage?:TrafficCoverageJournal,customerGuestMenu=false){
  if(trafficCoverage&&planMode!=='test-venue-levels')fail('invalid_traffic_options');
  this.#pool=pool;this.#planMode=planMode;this.#trafficCoverage=trafficCoverage;this.#customerGuestMenu=customerGuestMenu;
 }
 async createCell(c:CellInput){
  const endpoint=c.endpoint.split(':');
  if(!isUuid(c.id)||c.country!=='ES'||c.provider!=='aws'||!['test','production'].includes(c.environment)||!isHostname(c.suffix)||c.suffix.length>180
   ||(c.zone!==undefined&&(!isHostname(c.zone)||c.zone.length>180))||!Number.isInteger(c.subnet)||c.subnet<0||c.subnet>255||!isPeerKey(c.publicKey)||endpoint.length!==2||!isHostname(endpoint[0])||!/^\d{1,5}$/.test(endpoint[1]!)||Number(endpoint[1])<1||Number(endpoint[1])>65535)fail('invalid_cell');
  await transaction(this.#pool,async client=>{
   if((await client.query('SELECT 1 FROM venue_names WHERE hostname=$1',[endpoint[0]])).rowCount)fail('hostname_conflict');
   await client.query('INSERT INTO remote_country_zones(country,environment,suffix) VALUES($1,$2,$3) ON CONFLICT(country,environment) DO NOTHING',[c.country,c.environment,c.zone??c.suffix]);
   const zone=(await client.query('SELECT suffix FROM remote_country_zones WHERE country=$1 AND environment=$2 FOR SHARE',[c.country,c.environment])).rows[0];
   if(c.zone!==undefined&&zone.suffix!==c.zone)fail('zone_conflict');
   await client.query(`INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[c.id,c.country,c.provider,c.environment,c.suffix,c.subnet,c.publicKey,c.endpoint]);
  });
 }
 async provision(installationId:string,cellId:string,peerPublicKey:string,port=443):Promise<Placement>{
  return transaction(this.#pool,client=>this.provisionInTransaction(client,installationId,cellId,peerPublicKey,port));
 }
 async provisionInTransaction(client:PoolClient,installationId:string,cellId:string,peerPublicKey:string,port=443,restore:'restore-cleared'|'restore-any'='restore-any',menuZone:'cell'|'production'='cell'):Promise<Placement>{
  if(!isUuid(installationId)||!isUuid(cellId)||!isPeerKey(peerPublicKey)||!Number.isInteger(port)||port<1||port>65535)fail('invalid_placement');
  try{
   await requireRemotePlan(client,installationId,this.#planMode,false);
   const install=(await client.query('SELECT * FROM installations WHERE id=$1 FOR UPDATE',[installationId])).rows[0];
   if(!install)fail('installation_unavailable');if(install.revoked_at)fail('revoked');
   const environment=(await client.query('SELECT environment FROM venues WHERE id=$1',[install.venue_id])).rows[0]?.environment;
   const cell=(await client.query('SELECT * FROM remote_cells WHERE id=$1 FOR UPDATE',[cellId])).rows[0];
   if(!cell||cell.environment!==environment)fail('cell_unavailable');
   const zone=(await client.query('SELECT suffix FROM remote_country_zones WHERE country=$1 AND environment=$2',[cell.country,cell.environment])).rows[0];
   if(!zone)fail('zone_unavailable');
   const prior=await placement(client,installationId,this.#customerGuestMenu);
   if(prior){if(prior.cellId!==cellId||prior.peerPublicKey!==peerPublicKey||prior.port!==port)fail('placement_conflict');
    if(this.#planMode==='test-free-paid'||this.#planMode==='test-venue-levels'){
     // An operator stop retains the peer key. Billing withdrawal clears it.
     const restored=await client.query(`UPDATE installation_services SET state='provisioning',configuration=$2
      WHERE installation_id=$1 AND service='remote_access' AND state='unconfigured'
       AND ($3 OR configuration->>'peerPublicKey' IS DISTINCT FROM $4) RETURNING 1`,[installationId,{version:1,...prior},restore==='restore-any',peerPublicKey]);
     if(restored.rowCount)await client.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[installationId]);
    }return prior;}
   await claimPlacementPeer(client,peerPublicKey);
   const retained=(await client.query('SELECT * FROM remote_placements WHERE venue_id=$1 FOR UPDATE',[install.venue_id])).rows[0];
   if(retained){
    const predecessor=await isRetiredPredecessor(client,install.venue_id,installationId,retained.installation_id);
    if(!predecessor||retained.cell_id!==cellId||retained.port!==port||retained.peer_public_key===peerPublicKey)fail('placement_conflict');
    await rejectRetiredPeer(client,install.venue_id,peerPublicKey);
    await client.query('UPDATE remote_placements SET installation_id=$2,peer_public_key=$3 WHERE venue_id=$1',[install.venue_id,installationId,peerPublicKey]);
   }else{
    const address=await freeAddress(client,cell);
    // The public menu name follows the venue when its preparation box goes live.
    const publicZone=menuZone==='production'&&environment==='test'
     ?(await client.query("SELECT suffix FROM remote_country_zones WHERE country=$1 AND environment='production'",[cell.country])).rows[0]
     :zone;
    if(!publicZone)fail('zone_unavailable');
    await client.query('INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,$4,$5,$6)',[install.venue_id,installationId,cellId,address,peerPublicKey,port]);
    const stem=`v-${install.venue_id}`;
    await client.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES($1,$2,'staff',$1),($3,$2,'public',$3)",[`staff-${stem}.${zone.suffix}`,install.venue_id,`${stem}.${publicZone.suffix}`]);
   }
   return await saveProvisioning(client,installationId,this.#customerGuestMenu);
  }catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')return fail('placement_conflict');throw error;}
 }
 /** The switch holds the venue and source installation locks and has already installed the successor. */
 async movePreparationPlacement(client:PoolClient,{venueId,sourceInstallationId,installationId,peerPublicKey}:{
  venueId:string;sourceInstallationId:string;installationId:string;peerPublicKey:string;
 },cells?:CustomerMenuCells):Promise<void>{
  try{
   const {rows:[prior]}=await client.query(`SELECT installation_id,cell_id,peer_public_key FROM remote_placements WHERE venue_id=$1 FOR UPDATE`,[venueId]);
   if(!prior)return;
   if(!cells||prior.cell_id!==cells.preparation)fail('placement_conflict');
   if(prior.installation_id!==sourceInstallationId&&!await isRetiredPredecessor(client,venueId,sourceInstallationId,prior.installation_id))
    fail('placement_conflict');
   if((await client.query("SELECT 1 FROM remote_cell_moves WHERE venue_id=$1 AND state IN ('staged','ready') LIMIT 1",[venueId])).rowCount)
    fail('move_in_progress');
   const {rows:[cell]}=await client.query(`SELECT target.id,target.subnet,target.next_address,z.suffix
    FROM remote_cells target JOIN remote_cells source ON source.country=target.country
    JOIN remote_country_zones z ON z.country=target.country AND z.environment=target.environment
    WHERE source.id=$1 AND source.environment='test' AND target.id=$2 AND target.environment='production' FOR UPDATE OF target`,
   [cells.preparation,cells.production]);
   if(!cell)fail('cell_unavailable');
   if(cell.next_address>=66)fail('cell_full');
   if(prior.peer_public_key===peerPublicKey)fail('placement_conflict');
   await claimPlacementPeer(client,peerPublicKey);
   await rejectRetiredPeer(client,venueId,peerPublicKey);
   await client.query(`UPDATE remote_placements SET installation_id=$2,cell_id=$3,address=$4,peer_public_key=$5,port=443 WHERE venue_id=$1`,
    [venueId,installationId,cell.id,`10.77.${cell.subnet}.${cell.next_address}`,peerPublicKey]);
   await client.query(`UPDATE remote_hostnames SET hostname=$2,assigned_hostname=$2,record_moved_at=NULL WHERE venue_id=$1 AND kind='staff'`,
    [venueId,`staff-v-${venueId}.${cell.suffix}`]);
   await client.query('UPDATE remote_cells SET next_address=next_address+1 WHERE id=$1',[cell.id]);
   await saveProvisioning(client,installationId,this.#customerGuestMenu);
  }catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')return fail('placement_conflict');throw error;}
 }
 async stageMove(input:StageMoveInput):Promise<CellMove>{
  const port=input.port??443;
  if(!isUuid(input.operationId)||!isUuid(input.installationId)||!isUuid(input.targetCellId)||!isPeerKey(input.targetPeerPublicKey)||!Number.isInteger(port)||port<1||port>65535||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail('invalid_move');
  try{return await transaction(this.#pool,async client=>{
   await requireRemotePlan(client,input.installationId,this.#planMode);
   const install=(await client.query('SELECT i.*,v.environment FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1 FOR UPDATE OF i',[input.installationId])).rows[0];
   if(!install)fail('installation_unavailable');
   const prior=await move(client,input.operationId,this.#customerGuestMenu,true);
   if(prior){if(prior.installationId!==input.installationId||prior.target.cellId!==input.targetCellId||prior.target.peerPublicKey!==input.targetPeerPublicKey||prior.target.port!==port||prior.expectedRevision!==input.expectedRevision)fail('move_conflict');return prior;}
   if(install.revoked_at)fail('revoked');if(install.configuration_revision!==input.expectedRevision)fail('revision_conflict');
   const source=await placement(client,input.installationId);if(!source)fail('installation_unavailable');if(source.cellId===input.targetCellId)fail('move_conflict');
   const cell=(await client.query('SELECT * FROM remote_cells WHERE id=$1 FOR UPDATE',[input.targetCellId])).rows[0];
   if(!cell||cell.environment!==install.environment)fail('cell_unavailable');
   const address=await freeAddress(client,cell);
   await lockPeerKey(client,input.targetPeerPublicKey);
   const conflict=await client.query(`SELECT 1 FROM remote_placements WHERE peer_public_key=$1 AND installation_id<>$2
    UNION ALL SELECT 1 FROM remote_cell_moves WHERE target_peer_public_key=$1 AND id<>$3 AND state IN ('staged','ready') LIMIT 1`,[input.targetPeerPublicKey,input.installationId,input.operationId]);
   if(conflict.rowCount)fail('move_conflict');
   const active=await client.query("SELECT id FROM remote_cell_moves WHERE installation_id=$1 AND state IN ('staged','ready')",[input.installationId]);if(active.rowCount)fail('move_conflict');
   await client.query(`INSERT INTO remote_cell_moves(id,installation_id,venue_id,expected_revision,source_cell_id,source_address,source_peer_public_key,source_port,
    target_cell_id,target_address,target_peer_public_key,target_port,minimum_target_sequence,state)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'staged')`,[input.operationId,input.installationId,source.venueId,input.expectedRevision,source.cellId,source.address,source.peerPublicKey,source.port,input.targetCellId,address,input.targetPeerPublicKey,port,Number(cell.sequence)+1]);
   return (await move(client,input.operationId,this.#customerGuestMenu))!;
  });}catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')return fail('move_conflict');throw error;}
 }
 async markMoveReady(operationId:string,expectedRevision:number,sequence:number):Promise<CellMove>{
  if(!isUuid(operationId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(sequence)||sequence<1)fail('invalid_move');
  return transaction(this.#pool,async client=>{
   const found=(await client.query('SELECT installation_id FROM remote_cell_moves WHERE id=$1',[operationId])).rows[0];if(!found)fail('move_unavailable');
   await requireRemotePlan(client,found.installation_id,this.#planMode);
   const install=(await client.query('SELECT * FROM installations WHERE id=$1 FOR UPDATE',[found.installation_id])).rows[0],current=(await move(client,operationId,this.#customerGuestMenu,true))!;
   if(current.expectedRevision!==expectedRevision)fail('move_conflict');if(current.state==='completed')return current;if(current.state==='cancelled')fail('move_conflict');
   if(install.revoked_at)fail('revoked');if(install.configuration_revision!==expectedRevision)fail('revision_conflict');
   if(current.state==='ready'){if(current.readinessSequence!==sequence)fail('move_conflict');return current;}
   const cell=(await client.query('SELECT sequence FROM remote_cells WHERE id=$1 FOR SHARE',[current.target.cellId])).rows[0];
   const minimum=(await client.query('SELECT minimum_target_sequence FROM remote_cell_moves WHERE id=$1',[operationId])).rows[0].minimum_target_sequence;
   if(sequence<Number(minimum)||sequence>Number(cell.sequence))fail('move_not_exported');
   await client.query("UPDATE remote_cell_moves SET state='ready',readiness_sequence=$2,ready_at=clock_timestamp() WHERE id=$1",[operationId,sequence]);return (await move(client,operationId,this.#customerGuestMenu))!;
  });
 }
 async completeMove(operationId:string,expectedRevision:number):Promise<CellMove>{
  if(!isUuid(operationId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)fail('invalid_move');
  try{return await transaction(this.#pool,async client=>{
   const found=(await client.query('SELECT installation_id FROM remote_cell_moves WHERE id=$1',[operationId])).rows[0];if(!found)fail('move_unavailable');
   await requireRemotePlan(client,found.installation_id,this.#planMode);
   const install=(await client.query('SELECT * FROM installations WHERE id=$1 FOR UPDATE',[found.installation_id])).rows[0],current=(await move(client,operationId,this.#customerGuestMenu,true))!;
   if(current.expectedRevision!==expectedRevision)fail('move_conflict');if(current.state==='completed')return current;if(current.state==='cancelled')fail('move_conflict');if(current.state!=='ready')fail('move_not_ready');
   if(install.revoked_at)fail('revoked');if(install.configuration_revision!==expectedRevision)fail('revision_conflict');
   const publicName=(await client.query("SELECT h.hostname,h.assigned_hostname,n.hostname AS chosen FROM remote_hostnames h LEFT JOIN venue_names n ON n.venue_id=h.venue_id AND n.disabled_at IS NULL WHERE h.venue_id=$1 AND h.kind='public'",[current.venueId])).rows[0];
   const authority={chosen:publicName.chosen,hostname:publicName.hostname,assigned:publicName.assigned_hostname,dnsName:'_acme-challenge.'+publicName.assigned_hostname,revision:expectedRevision};
   const expected=certificateDigest(current.installationId,'public',authority,await routeCells(client,current.installationId));
   const destination=certificateDigest(current.installationId,'public',authority,[current.target.cellId]);
   const copied=(await client.query("SELECT 1 FROM remote_configuration_jobs WHERE kind='certificate_public' AND target_id=$1 AND enabled AND applied_digest IN ($2,$3)",[current.installationId,expected,destination])).rowCount;
   if(!copied)fail('move_destination_incomplete');
   await client.query('UPDATE remote_placements SET cell_id=$2,address=$3,peer_public_key=$4,port=$5 WHERE installation_id=$1',[current.installationId,current.target.cellId,current.target.address,current.target.peerPublicKey,current.target.port]);
   const result=(await placement(client,current.installationId,this.#customerGuestMenu))!;
   await client.query("UPDATE installation_services SET state='provisioning',configuration=$2 WHERE installation_id=$1 AND service='remote_access'",[current.installationId,{version:1,...result}]);
   await client.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[current.installationId]);
   await client.query("UPDATE remote_cell_moves SET state='completed',completed_revision=$2,completed_at=clock_timestamp() WHERE id=$1",[operationId,expectedRevision+1]);return (await move(client,operationId,this.#customerGuestMenu))!;
  });}catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')return fail('move_conflict');throw error;}
 }
 async cancelMove(operationId:string,expectedRevision:number):Promise<CellMove>{
  if(!isUuid(operationId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)fail('invalid_move');
  return transaction(this.#pool,async client=>{
   const found=(await client.query('SELECT installation_id FROM remote_cell_moves WHERE id=$1',[operationId])).rows[0];if(!found)fail('move_unavailable');
   await client.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[found.installation_id]);const current=(await move(client,operationId,this.#customerGuestMenu,true))!;
   if(current.expectedRevision!==expectedRevision)fail('move_conflict');if(current.state==='cancelled')return current;if(current.state==='completed')fail('move_conflict');
   await client.query("UPDATE remote_cell_moves SET state='cancelled',cancelled_at=clock_timestamp() WHERE id=$1",[operationId]);return (await move(client,operationId,this.#customerGuestMenu))!;
  });
 }
 async #assigned(id:string,kind:'staff'|'public'){
  if(!isUuid(id)||!['staff','public'].includes(kind))fail('invalid_placement');
  return transaction(this.#pool,async client=>{
  await requireRemotePlan(client,id,this.#planMode);
  const identity=this.#planMode==='test-venue-levels'?',i.venue_id AS installation_venue_id,i.public_key':'';
  const row=(await client.query(`SELECT p.venue_id,h.assigned_hostname,i.revoked_at${identity},
   (SELECT n.hostname FROM venue_names n WHERE h.kind='public' AND n.venue_id=p.venue_id AND n.disabled_at IS NULL
    AND n.hostname=ANY(h.opened_names)) AS fallback FROM remote_placements p JOIN installations i ON i.id=p.installation_id JOIN remote_hostnames h ON h.venue_id=p.venue_id AND h.kind=$2 WHERE i.id=$1`,[id,kind])).rows[0];
  if(!row)fail('installation_unavailable');if(row.revoked_at)fail('revoked');return {hostname:row.assigned_hostname,fallback:row.fallback,
   binding:this.#planMode==='test-venue-levels'?{venueId:row.installation_venue_id,publicKey:row.public_key}:undefined};
  });
 }
 async hostnameInstructions(id:string,kind:'staff'|'public',custom:string){return dnsInstructions(custom,(await this.#assigned(id,kind)).hostname);}
 async setHostname(id:string,kind:'staff'|'public',custom:string,expectedRevision:number,resolve:typeof resolveCname=resolveCname,authorize?:(client:PoolClient)=>Promise<string>):Promise<Placement>{
  const admitted=await this.#assigned(id,kind),assigned=admitted.hostname;
  if(!isHostname(custom)||custom.length>237||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)fail('invalid_hostname');
  const removing=custom===admitted.fallback;
  if(removing)custom=assigned;
  // The complete operator namespace is reserved, including names for venues not provisioned yet.
  if(custom!==assigned){
   if((await this.#pool.query("SELECT suffix FROM remote_cells WHERE $1=suffix OR right($1,length(suffix)+1)='.'||suffix UNION ALL SELECT suffix FROM remote_country_zones WHERE $1=suffix OR right($1,length(suffix)+1)='.'||suffix",[custom])).rowCount)fail('hostname_conflict');
   await verifyDelegation(custom,assigned,resolve);
  }
  try{return await transaction(this.#pool,async client=>{
   const actor=await authorize?.(client);
   await requireRemotePlan(client,id,this.#planMode);
   const row=(await client.query('SELECT * FROM installations WHERE id=$1 FOR UPDATE',[id])).rows[0];
   if(!row)fail('installation_unavailable');if(row.revoked_at)fail('revoked');if(row.configuration_revision!==expectedRevision)fail('revision_conflict');
   // DNS delegation belongs to the installation identity admitted before the lookup.
   if(admitted.binding&&(row.venue_id!==admitted.binding.venueId||row.public_key!==admitted.binding.publicKey))fail('permission_denied');
   if(removing&&!(await client.query('SELECT 1 FROM venue_names WHERE venue_id=$1 AND hostname=$2 AND disabled_at IS NULL FOR SHARE',
    [row.venue_id,admitted.fallback])).rowCount)fail('revision_conflict');
   // Assigned names are reserved even when a venue elects to use a custom name.
   const reserved=(await client.query(`SELECT venue_id FROM remote_hostnames WHERE assigned_hostname=$1 AND venue_id<>$2`,[custom,row.venue_id])).rowCount;
   if(reserved)fail('hostname_conflict');
   await client.query(`UPDATE remote_hostnames SET hostname=$3,record_moved_at=NULL,
    opened_names=CASE WHEN hostname<>assigned_hostname AND hostname<>$3 THEN array_remove(opened_names,hostname) ELSE opened_names END
    WHERE venue_id=$1 AND kind=$2`,[row.venue_id,kind,custom]);
   const result=(await placement(client,id,this.#customerGuestMenu))!;
   await client.query("UPDATE installation_services SET state='provisioning',configuration=$2 WHERE installation_id=$1 AND service='remote_access'",[id,{version:1,...result}]);
   await client.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[id]);
   // Customer changes record the authenticated actor; operator calls have no customer session.
   if(authorize){await authorize(client);await client.query('INSERT INTO remote_hostname_changes(installation_id,account_id,kind,hostname,configuration_revision) VALUES($1,$2,$3,$4,$5)',[id,actor,kind,custom,expectedRevision+1]);}
   return result;
  });}catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='23505')return fail('hostname_conflict');throw error;}
 }
 async recheckHostname(id:string,kind:'staff'|'public',resolve?:ResolveCname,authorize?:(client:PoolClient)=>Promise<string>):Promise<void>{
  if(!isUuid(id)||!['staff','public'].includes(kind))fail('invalid_placement');
  const read=async(client:PoolClient)=>{
   await requireRemotePlan(client,id,this.#planMode);
   const row=(await client.query(`SELECT h.venue_id,h.hostname,h.assigned_hostname,h.record_moved_at,i.configuration_revision,i.revoked_at,i.public_key
    FROM remote_placements p JOIN installations i ON i.id=p.installation_id
    JOIN remote_hostnames h ON h.venue_id=p.venue_id AND h.kind=$2
    WHERE i.id=$1 AND i.superseded_by IS NULL FOR UPDATE OF i`,[id,kind])).rows[0];
   if(!row)fail('installation_unavailable');
   if(row.revoked_at)fail('revoked');
   return row;
  };
  const admitted=await transaction(this.#pool,read);
  if(admitted.record_moved_at===null)return;
  await verifyDelegation(admitted.hostname,admitted.assigned_hostname,name=>boundedResolveCname(name,resolve));

  await transaction(this.#pool,async client=>{
   await authorize?.(client);
   const current=await read(client);
   if(current.configuration_revision!==admitted.configuration_revision||current.venue_id!==admitted.venue_id
    ||current.public_key!==admitted.public_key||current.hostname!==admitted.hostname||current.assigned_hostname!==admitted.assigned_hostname)fail('revision_conflict');

   if(current.record_moved_at===null)return;

   // A running worker can hold the job row while waiting for the installation.
   await client.query(`UPDATE remote_configuration_jobs SET status='pending',available_at=clock_timestamp(),attempts=0,
    last_error=NULL,updated_at=clock_timestamp() WHERE kind=$2 AND target_id=$1 AND status<>'running'`,[id,`certificate_${kind}`]);
   await client.query('UPDATE remote_hostnames SET record_moved_at=NULL WHERE venue_id=$1 AND kind=$2',[current.venue_id,kind]);
  });
 }
 async authorizeCertificate(id:string,kind:'staff'|'public',csr:string,requested?:string){
  if(!isUuid(id)||!['staff','public'].includes(kind))fail('invalid_placement');
  return transaction(this.#pool,client=>certificateAuthorization(client,id,kind,csr,'share',this.#planMode,this.#customerGuestMenu,requested));
 }
 async publishAuthorizedCertificate(client:PoolClient,id:string,kind:'staff'|'public',csr:string,expected:CertificateAuthorization,publish:()=>Promise<void>){
  if(!isUuid(id)||!['staff','public'].includes(kind))fail('invalid_placement');
  const current=await certificateAuthorization(client,id,kind,csr,'update',this.#planMode,this.#customerGuestMenu,expected.hostname);
  if(JSON.stringify(current)!==JSON.stringify(expected))fail('placement_changed');await publish();return current;
 }
 async manifest(cellId:string,now=Date.now()):Promise<GatewayManifest>{
  if(!isUuid(cellId))fail('invalid_cell');
  return transaction(this.#pool,client=>this.#manifest(client,cellId,now));
 }
 async publishManifest(cellId:string,publish:(manifest:GatewayManifest)=>Promise<void>,now=Date.now()):Promise<void>{
  if(!isUuid(cellId))fail('invalid_cell');
  if(this.#trafficCoverage)fail('traffic_authority_unavailable');
  await transaction(this.#pool,async client=>{await publish(await this.#manifest(client,cellId,now));});
 }
 async reportingManifest(cellId:string,now=Date.now()):Promise<AcceptedGatewayManifest>{
  if(!isUuid(cellId))fail('invalid_cell');
  return transaction(this.#pool,client=>this.#reportingManifest(client,cellId,now));
 }
 async publishReportingManifest(cellId:string,publish:(manifest:AcceptedGatewayManifest)=>Promise<void>,now=Date.now()):Promise<void>{
  if(!isUuid(cellId))fail('invalid_cell');
  await transaction(this.#pool,async client=>{
   const manifest=await this.#reportingManifest(client,cellId,now);
   await this.journalTrafficManifest(client,manifest);await publish(manifest);
  });
 }
 // The publisher retains this transaction through both the journal and artifact callback.
 async journalTrafficManifest(client:PoolClient,manifest:AcceptedGatewayManifest):Promise<void>{
  if(!this.#trafficCoverage)return;
  const cell=(await client.query('SELECT country,environment FROM remote_cells WHERE id=$1 FOR SHARE',[manifest.cellId])).rows[0];
  if(manifest.version!==2||cell?.country!=='ES'||cell.environment!=='test')fail('traffic_authority_unavailable');
  await this.#trafficCoverage.expect(client,manifest);
 }
 async #reportingManifest(client:PoolClient,cellId:string,now:number):Promise<AcceptedGatewayManifest>{
  let ids:string[];
  if(this.#planMode==='test-venue-levels')ids=(await eligibleRemoteInstallations(client,this.#planMode,cellId))!;
  else {
  const captured=this.#planMode==='test-free-paid'?await lockLegacyRemoteScope(client,cellId):undefined;
  const exclusion=await legacyRemoteExclusion(client,this.#planMode,captured?.venue_authority);
  const policies=captured?.organisations??(await client.query(`SELECT o.id FROM organisations o WHERE EXISTS(SELECT 1 FROM venues v JOIN remote_placements p ON p.venue_id=v.id
   WHERE v.organisation_id=o.id AND (p.cell_id=$1 OR EXISTS(SELECT 1 FROM remote_cell_moves m WHERE m.installation_id=p.installation_id
    AND m.target_cell_id=$1 AND m.state IN ('staged','ready')))) ORDER BY o.id FOR SHARE OF o`,[cellId])).rows.map(r=>r.id);
  // Freeze the candidate set before taking cell authority. A new placement waits for the next export.
  ids=(await client.query(`SELECT i.id FROM installations i JOIN venues v ON v.id=i.venue_id JOIN organisations o ON o.id=v.organisation_id
   WHERE v.organisation_id=ANY($2::uuid[]) AND ($4::uuid[] IS NULL OR v.id=ANY($4::uuid[])) AND ($3='existing' OR (o.service_plan='paid' AND v.environment='test' AND EXISTS(SELECT 1 FROM installation_services s
    WHERE s.installation_id=i.id AND s.service='remote_access' AND s.state<>'unconfigured'))${exclusion})
   AND (EXISTS(SELECT 1 FROM remote_placements p WHERE p.installation_id=i.id AND p.cell_id=$1)
   OR EXISTS(SELECT 1 FROM remote_cell_moves m WHERE m.installation_id=i.id AND m.target_cell_id=$1 AND m.state IN ('staged','ready'))) ORDER BY i.id FOR SHARE OF i`,[cellId,policies,this.#planMode,captured?.venues??null])).rows.map(r=>r.id);
  }
  const manifest=await this.#manifest(client,cellId,now,ids);
  const reporter=(await client.query('SELECT gateway_id,generation,revoked_at FROM remote_forward_reporters WHERE cell_id=$1 FOR SHARE',[cellId])).rows[0];
  if(!reporter||reporter.revoked_at)return {...manifest,routes:manifest.routes.map(gatewayRoute)};
  return {...manifest,version:2,reporter:{gatewayId:reporter.gateway_id,generation:Number(reporter.generation)},routes:manifest.routes as ReportingGatewayRoute[]};
 }
 async #manifest(client:PoolClient,cellId:string,now:number,reportingIds?:string[]):Promise<GatewayManifest>{
   const eligibleIds=reportingIds?undefined:await eligibleRemoteInstallations(client,this.#planMode,cellId);
   const eligible=eligibleIds===undefined?undefined:new Set(eligibleIds);
   const cell=(await client.query('UPDATE remote_cells SET sequence=sequence+1 WHERE id=$1 RETURNING sequence',[cellId])).rows[0];if(!cell)fail('cell_unavailable');
   const active=await client.query(`SELECT p.installation_id AS "installationId",p.venue_id AS "venueId",host(p.address) AS address,p.port,p.peer_public_key AS "peerPublicKey",
    ${staffNameColumn(this.#customerGuestMenu)} AS "staffHostname",${routeNamesSql},i.configuration_revision AS revision
    FROM remote_placements p JOIN installations i ON i.id=p.installation_id
    LEFT JOIN remote_hostnames s ON s.venue_id=p.venue_id AND s.kind='staff'
    LEFT JOIN remote_hostnames u ON u.venue_id=p.venue_id AND u.kind='public'
    WHERE p.cell_id=$1 AND i.revoked_at IS NULL ORDER BY p.venue_id`,[cellId]);
   const routes:GatewayRoute[]=[];
   for(const row of active.rows){if(eligible&&!eligible.has(row.installationId)||reportingIds&&!reportingIds.includes(row.installationId))continue;if(!row.staffHostname||!row.publicHostnames[0])fail('installation_unavailable');routes.push(reportingIds?{...gatewayRoute(row),revision:Number(row.revision)} as ReportingGatewayRoute:gatewayRoute(row));}
   const moves=await client.query(`SELECT m.installation_id AS "installationId",m.venue_id AS "venueId",host(m.target_address) AS address,m.target_port AS port,m.target_peer_public_key AS "peerPublicKey",
    ${staffNameColumn(this.#customerGuestMenu)} AS "staffHostname",${routeNamesSql},i.configuration_revision AS revision
    FROM remote_cell_moves m JOIN installations i ON i.id=m.installation_id
    LEFT JOIN remote_hostnames s ON s.venue_id=m.venue_id AND s.kind='staff'
    LEFT JOIN remote_hostnames u ON u.venue_id=m.venue_id AND u.kind='public'
    WHERE m.target_cell_id=$1 AND m.state IN ('staged','ready') AND i.configuration_revision=m.expected_revision AND i.revoked_at IS NULL ORDER BY m.venue_id`,[cellId]);
   for(const row of moves.rows){if(eligible&&!eligible.has(row.installationId)||reportingIds&&!reportingIds.includes(row.installationId))continue;if(!row.staffHostname||!row.publicHostnames[0])fail('installation_unavailable');routes.push(reportingIds?{...gatewayRoute(row),revision:Number(row.revision)} as ReportingGatewayRoute:gatewayRoute(row));}routes.sort((a,b)=>a.venueId.localeCompare(b.venueId));
   return {version:1,audience:'waitron-cloud-gateway',cellId,sequence:Number(cell.sequence),issuedAt:now,expiresAt:now+600000,routes};
 }
}
