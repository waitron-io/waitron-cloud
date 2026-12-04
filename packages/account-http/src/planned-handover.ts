import {createHash,randomBytes} from 'node:crypto';
import type {Context} from 'hono';
import type {Pool,PoolClient} from 'pg';
import {InstallationError,insertVenueInstallation,readMachineClaims,requireVenueService,transaction,verifyMachine,
 verifyPlannedHandoverConfirmation,type EmergencyHandoverState,type PlannedHandoverConfirmation,type SignedEnvelope} from '@waitron-cloud/registration';
import {readRemotePlacement,RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readAccountBody} from './request.ts';

const windowMs=15_000,databaseMs=3_000,challengeCapacity=1024;
type Challenge={nonce:string;deadline:number;reserved:boolean};
type Source={id:string;venue_id:string;environment:string;public_key:string;revoked_at:Date|null;superseded_by:string|null;emergency_handover:EmergencyHandoverState|null};
const invalid=()=>new InstallationError('invalid_proof');
const denied=()=>new AccountHttpError(403,'permission_denied');
const retry=()=>new AccountHttpError(503,'temporarily_unavailable',1);
const notMoved=()=>new AccountHttpError(409,'handover_not_moved');

export async function readHandoverSource(db:Pick<Pool,'query'>|PoolClient,id:string,lock=false){
 return (await db.query<Source>(`SELECT i.id,i.venue_id,v.environment,i.public_key,i.revoked_at,i.superseded_by,i.emergency_handover
  FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1${lock?' FOR UPDATE OF i':''}`,[id])).rows[0];
}

export function currentTestSource(row:Source|undefined):row is Source{
 return !!row&&row.environment==='test'&&!row.revoked_at&&!row.superseded_by;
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

// Both handovers keep the venue locked from the service check through replacement.
export async function moveHandoverPlacement(client:PoolClient,placements:RemoteAccessStore,source:Source,keys:{cloudPublicKey:string;tunnelPublicKey:string}){
 const {rows:[current]}=await client.query<{cell_id:string;port:number}>(`SELECT p.cell_id,p.port FROM remote_placements p
  JOIN installation_services s ON s.installation_id=p.installation_id AND s.service='remote_access'
  WHERE p.venue_id=$1 AND p.installation_id=$2 AND s.state<>'unconfigured'
   AND NOT EXISTS(SELECT 1 FROM remote_cell_moves m WHERE m.venue_id=p.venue_id AND m.state IN ('staged','ready'))
  FOR UPDATE OF p`,[source.venue_id,source.id]);
 if(!current)throw denied();
 const successor=await insertVenueInstallation(client,source.venue_id,keys.cloudPublicKey,source.id);
 const placement=await placements.provisionInTransaction(client,successor.id,current.cell_id,keys.tunnelPublicKey,current.port);
 return {installationId:successor.id,venueId:source.venue_id,placement};
}

export class PlannedHandover {
 readonly #challenges=new Map<string,Challenge>();
 readonly #placements:RemoteAccessStore;
 readonly #pool:Pool;
 readonly origin:string;
 constructor(pool:Pool,origin:string){
  this.#pool=pool;this.origin=origin;this.#placements=new RemoteAccessStore(pool,'test-venue-levels');
 }

 async issue(sourceId:string,successorKey:string){
  const row=await readHandoverSource(this.#pool,sourceId);
  if(!currentTestSource(row)||row.public_key===successorKey)throw denied();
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
  if(!old||old.environment!=='test')throw denied();
  const move=verifyPlannedHandoverConfirmation(confirmation,old.public_key,this.origin);
  if(move.sourceInstallationId!==old.id||move.venueId!==old.venue_id||move.successorCloudPublicKey===old.public_key)throw invalid();
  const digest=createHash('sha256').update(JSON.stringify(['planned-handover',confirmation.payload,confirmation.signature])).digest('hex');
  return {old,move,digest};
 }

 async submit(old:Source,move:PlannedHandoverConfirmation,digest:string){
  const issued=this.#challenges.get(`${old.id}:${move.successorCloudPublicKey}`);
  const challenge=issued?.nonce===move.challengeNonce?issued:undefined;
  if(!challenge||challenge.reserved||challenge.deadline-performance.now()<databaseMs||!currentTestSource(old)){
   return this.#readback(old,move,digest,challenge);
  }
  // Keep the reservation through the entire window so a retry cannot begin a second write.
  challenge.reserved=true;
  try{return await handoverTransaction(this.#pool,async client=>{
   await requireVenueService(client,old.venue_id,'remote_access','test-venue-levels');
   const locked=await readHandoverSource(client,old.id,true);
   if(!currentTestSource(locked)||locked.venue_id!==old.venue_id||locked.public_key!==old.public_key)throw denied();
   const {placement,...result}=await moveHandoverPlacement(client,this.#placements,locked,
    {cloudPublicKey:move.successorCloudPublicKey,tunnelPublicKey:move.successorTunnelPublicKey});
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
   await client.query("SELECT id FROM venues WHERE id=$1 AND environment='test' FOR NO KEY UPDATE",[old.venue_id]);
   const {rows:[successor]}=await client.query<{id:string}>(`SELECT b.id FROM installations a
    JOIN installations b ON b.id=a.superseded_by AND b.venue_id=a.venue_id
    JOIN venues v ON v.id=b.venue_id AND v.environment='test'
    JOIN installation_operations o ON o.installation_id=a.id AND o.operation_id=$5 AND o.digest=$6
     AND o.result->>'installationId'=b.id::text
    WHERE a.id=$1 AND a.venue_id=$2 AND a.public_key=$3 AND a.revoked_at IS NOT NULL
     AND b.public_key=$4 AND b.superseded_by IS NULL AND b.revoked_at IS NULL`,
   [old.id,old.venue_id,old.public_key,move.successorCloudPublicKey,move.operationId,digest]);
   const placement=successor&&await readRemotePlacement(client,successor.id);
   if(placement?.venueId===old.venue_id&&placement.peerPublicKey===move.successorTunnelPublicKey)
    return {installationId:placement.installationId,venueId:old.venue_id,placement};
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
