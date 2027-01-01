import {createHash,randomBytes} from 'node:crypto';
import type {Context} from 'hono';
import type {Pool,PoolClient} from 'pg';
import {InstallationError,insertVenueInstallation,readMachineClaims,requireVenueService,transaction,verifyMachine,
 verifyPlannedHandoverConfirmation,type EmergencyHandoverState,type PlanMode,type PlannedHandoverConfirmation,type SignedEnvelope} from '@waitron-cloud/registration';
import {readRemotePlacement,RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readAccountBody} from './request.ts';

const windowMs=15_000,databaseMs=3_000,challengeCapacity=1024;
type Challenge={nonce:string;deadline:number;reserved:boolean};
type Source={id:string;venue_id:string;public_key:string;revoked_at:Date|null;superseded_by:string|null;emergency_handover:EmergencyHandoverState|null};
const invalid=()=>new InstallationError('invalid_proof');
const denied=()=>new AccountHttpError(403,'permission_denied');
const retry=()=>new AccountHttpError(503,'temporarily_unavailable',1);
const notMoved=()=>new AccountHttpError(409,'handover_not_moved');

export async function readHandoverSource(db:Pick<Pool,'query'>|PoolClient,id:string,lock=false){
 return (await db.query<Source>(`SELECT id,venue_id,public_key,revoked_at,superseded_by,emergency_handover
  FROM installations WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0];
}

export function currentSource(row:Source|undefined):row is Source{
 return !!row&&!row.revoked_at&&!row.superseded_by;
}

export async function handoverTransaction<T>(pool:Pool,work:(client:PoolClient)=>Promise<T>){
 const stop=AbortSignal.timeout(databaseMs),deadline=performance.now()+databaseMs;
 return transaction(pool,async client=>{
  const budget=Math.floor(deadline-performance.now());
  if(budget<=0)throw retry();
  await client.query(`SELECT set_config('transaction_timeout',$1,true),set_config('statement_timeout',$1,true),
   set_config('lock_timeout',$1,true)`,[`${budget}ms`]);
  const result=await work(client);
  if(performance.now()>=deadline)throw retry();
  return result;
 },{drain:stop});
}

export type HandoverSettings={planMode:PlanMode;customerGuestMenu:boolean;
 reconnect:(client:PoolClient,venueId:string,installationId:string,policyLocked:boolean)=>Promise<void>};

/** Takes the locks in the order an owner's approval does, before the box's row. The other order can deadlock with it. */
export async function lockHandoverVenue(client:PoolClient,venueId:string,planMode:PlanMode){
 const policy=await client.query('SELECT id FROM backup_verification_policy WHERE id=1 FOR SHARE SKIP LOCKED');
 // Returned, not thrown: a finished emergency move is still read back after the service ends.
 let refusal:Error|undefined;
 try{await requireVenueService(client,venueId,'remote_access',planMode);}
 catch(error){
  if(!(error instanceof Error)||error.cause!=='venue_service_plan_required')throw error;
  refusal=error;
 }
 await client.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venueId]);
 return {policyLocked:!!policy.rowCount,refusal};
}

/** Without access from outside, only the registration and backups move. Callers hold the venue lock. */
export async function moveHandoverPlacement(client:PoolClient,placements:RemoteAccessStore,source:Source,keys:{cloudPublicKey:string;tunnelPublicKey:string},
 moveBackups:(installationId:string)=>Promise<void>){
 const {rows:[current]}=await client.query<{cell_id:string;port:number;off:boolean;staged:boolean}>(`SELECT p.cell_id,p.port,s.state='unconfigured' AS off,
   EXISTS(SELECT 1 FROM remote_cell_moves m WHERE m.venue_id=p.venue_id AND m.state IN ('staged','ready')) AS staged
  FROM remote_placements p JOIN installation_services s ON s.installation_id=p.installation_id AND s.service='remote_access'
  WHERE p.venue_id=$1 AND p.installation_id=$2
  FOR UPDATE OF p`,[source.venue_id,source.id]);
 const address=current?.off?undefined:current;
 if(current?.staged)throw denied();
 const successor=await insertVenueInstallation(client,source.venue_id,keys.cloudPublicKey,source.id);
 const placement=address&&await placements.provisionInTransaction(client,successor.id,address.cell_id,keys.tunnelPublicKey,address.port);
 await moveBackups(successor.id);
 return {installationId:successor.id,venueId:source.venue_id,placement};
}

export class PlannedHandover {
 readonly #challenges=new Map<string,Challenge>();
 readonly #placements:RemoteAccessStore;
 readonly #pool:Pool;
 readonly #planMode:PlanMode;
 readonly #customerGuestMenu:boolean;
 readonly #reconnect:HandoverSettings['reconnect'];
 readonly origin:string;
 constructor(pool:Pool,origin:string,{planMode,customerGuestMenu,reconnect}:HandoverSettings){
  this.#pool=pool;this.origin=origin;this.#planMode=planMode;this.#customerGuestMenu=customerGuestMenu;this.#reconnect=reconnect;
  this.#placements=new RemoteAccessStore(pool,planMode,undefined,customerGuestMenu);
 }

 async issue(sourceId:string,successorKey:string){
  const row=await readHandoverSource(this.#pool,sourceId);
  if(!currentSource(row)||row.public_key===successorKey)throw denied();
  const now=performance.now(),key=`${sourceId}:${successorKey}`;
  for(const [binding,challenge] of this.#challenges)if(challenge.deadline<=now)this.#challenges.delete(binding);
  const existing=this.#challenges.get(key);
  if(existing)return {nonce:existing.nonce};
  if(this.#challenges.size>=challengeCapacity)throw retry();
  const nonce=randomBytes(32).toString('base64url');
  this.#challenges.set(key,{nonce,deadline:now+windowMs,reserved:false});
  return {nonce};
 }

 async checkSubmission(sourceId:string,confirmation:SignedEnvelope){
  const old=await readHandoverSource(this.#pool,sourceId);
  if(!old)throw denied();
  const move=verifyPlannedHandoverConfirmation(confirmation,old.public_key,this.origin);
  if(move.sourceInstallationId!==old.id||move.venueId!==old.venue_id||move.successorCloudPublicKey===old.public_key)throw invalid();
  const digest=createHash('sha256').update(JSON.stringify(['planned-handover',confirmation.payload,confirmation.signature])).digest('hex');
  return {old,move,digest};
 }

 async submit(old:Source,move:PlannedHandoverConfirmation,digest:string){
  const issued=this.#challenges.get(`${old.id}:${move.successorCloudPublicKey}`);
  const challenge=issued?.nonce===move.challengeNonce?issued:undefined;
  if(!challenge||challenge.reserved||challenge.deadline-performance.now()<databaseMs||!currentSource(old)){
   return this.#readback(old,move,digest,challenge);
  }
  // Keep the reservation through the entire window so a retry cannot begin a second write.
  challenge.reserved=true;
  try{return await handoverTransaction(this.#pool,async client=>{
   const {policyLocked,refusal}=await lockHandoverVenue(client,old.venue_id,this.#planMode);
   if(refusal)throw refusal;
   const locked=await readHandoverSource(client,old.id,true);
   if(!currentSource(locked)||locked.venue_id!==old.venue_id||locked.public_key!==old.public_key)throw denied();
   const {placement,...result}=await moveHandoverPlacement(client,this.#placements,locked,
    {cloudPublicKey:move.successorCloudPublicKey,tunnelPublicKey:move.successorTunnelPublicKey},
    id=>this.#reconnect(client,old.venue_id,id,policyLocked));
   await client.query('INSERT INTO installation_operations(installation_id,operation_id,digest,result) VALUES($1,$2,$3,$4)',
    [old.id,move.operationId,digest,result]);
   // Durable commit can outlast cancellation. Never hand a late write to PostgreSQL.
   if(performance.now()>=challenge.deadline)throw notMoved();
   return {...result,placement};
  });}catch(error){
   if(error instanceof Error){
    if(error.message==='permission_denied')throw denied();
    if(error.message==='placement_conflict'||('code' in error&&error.code==='23505'))throw notMoved();
   }
   throw error;
  }
 }

 async #readback(old:Source,move:PlannedHandoverConfirmation,digest:string,challenge:Challenge|undefined){
  return handoverTransaction(this.#pool,async client=>{
   // A fresh statement after the venue lock sees any commit made by the original write.
   await client.query("SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE",[old.venue_id]);
   const {rows:[successor]}=await client.query<{id:string}>(`SELECT b.id FROM installations a
    JOIN installations b ON b.id=a.superseded_by AND b.venue_id=a.venue_id
    JOIN installation_operations o ON o.installation_id=a.id AND o.operation_id=$5 AND o.digest=$6
     AND o.result->>'installationId'=b.id::text
    WHERE a.id=$1 AND a.venue_id=$2 AND a.public_key=$3 AND a.revoked_at IS NOT NULL
     AND b.public_key=$4 AND b.superseded_by IS NULL AND b.revoked_at IS NULL`,
   [old.id,old.venue_id,old.public_key,move.successorCloudPublicKey,move.operationId,digest]);
   const placement=successor&&await readRemotePlacement(client,successor.id,this.#customerGuestMenu);
   if(successor&&(!placement||placement.peerPublicKey===move.successorTunnelPublicKey))
    return {installationId:successor.id,venueId:old.venue_id,placement};
   if(challenge&&performance.now()<challenge.deadline)throw retry();
   throw notMoved();
  });
 }
}

export async function plannedHandoverResponse(c:Context,options:{challenge:boolean;machine?:PlannedHandover;ip:string;consume:(rules:RateRule[])=>Promise<void>}){
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==undefined)throw new AccountHttpError(403,'forbidden');
 const {machine,consume}=options;
 if(!machine)throw retry();
 await consume([{scope:'installation-ip',subject:options.ip,limit:60,windowSeconds:60}]);
 const envelope=await readAccountBody(c.req.raw,['payload','signature']);
 const signed={payload:envelope.payload!,signature:envelope.signature!};
 const claims=readMachineClaims(signed);
 if(claims.action!=='planned-handover')throw invalid();
 const [tag,body]=JSON.parse(claims.body);
 if(options.challenge){
  if(tag!=='planned-handover-challenge')throw invalid();
  verifyMachine(signed,body,machine.origin,'planned-handover',Date.now());
  // The replacement proves its own key here. Keep this allowance separate from signed box operations.
  await consume([{scope:'planned-handover-challenge',subject:claims.installationId,limit:30,windowSeconds:60}]);
  return c.json(await machine.issue(claims.installationId,body));
 }
 if(tag!=='planned-handover-submit')throw invalid();
 const {old,move,digest}=await machine.checkSubmission(claims.installationId,body);
 verifyMachine(signed,move.successorCloudPublicKey,machine.origin,'planned-handover',Date.now());
 await consume([{scope:'installation-key',subject:claims.installationId,limit:30,windowSeconds:60}]);
 return c.json(await machine.submit(old,move,digest));
}
