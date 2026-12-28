import type {KeyObject} from 'node:crypto';
import {verifyManifest,type AcceptedGatewayManifest,type GatewayRoute,type HostedStaffRoute,type ManifestEnvelope} from './manifest.ts';
import {routeBinding,type ForwardBinding} from './forward-report.ts';
interface Hooks {persist:(envelope:unknown)=>Promise<void>;apply:(routes:GatewayRoute[],hostedStaff?:HostedStaffRoute)=>Promise<void>;close:()=>Promise<void>;allowHostedStaff?:boolean}
/** The caller serializes accept/restore/tick and calls tick at least once a second. */
export class GatewayAuthority {
 #manifest:AcceptedGatewayManifest|undefined;#sequence=0;#pending:ManifestEnvelope|undefined;
 readonly #key:KeyObject;readonly #cell:string;readonly #hooks:Hooks;readonly #now:()=>number;
 constructor(key:KeyObject,cell:string,hooks:Hooks,now=Date.now){this.#key=key;this.#cell=cell;this.#hooks=hooks;this.#now=now;}
 get hasAuthority():boolean{return !!this.#manifest&&this.#manifest.expiresAt>this.#now();}
 get routes():GatewayRoute[]{return this.hasAuthority?this.#manifest!.routes.map(route=>({...route,publicHostnames:[...route.publicHostnames]})):[];}
 get hostedStaff():HostedStaffRoute|undefined{
  const manifest=this.#manifest;
  if(this.hasAuthority&&manifest?.version===3)return {...manifest.hostedStaff};
 }
 forwardBinding(installationId:string):Readonly<ForwardBinding>|undefined {
  const manifest=this.#manifest;if(!this.hasAuthority||manifest?.version!==2)return;
  const route=manifest.routes.find(route=>route.installationId===installationId);if(!route)return;
  return Object.freeze({cellId:manifest.cellId,...manifest.reporter,installationId:route.installationId,venueId:route.venueId,
   revision:route.revision,routeId:'public_availability',routeBinding:routeBinding(route),manifestSequence:manifest.sequence,manifestExpiresAt:manifest.expiresAt});
 }
 #withdrawn=new Map<string,{expiry:number;venueId:string}>();
 get retryNames(){
  const now=this.#now();
  for(const [name,{expiry}] of this.#withdrawn)if(expiry<=now)this.#withdrawn.delete(name);
  return [...this.#withdrawn.keys()];
 }
 get sequence(){return this.#sequence;}
 async accept(envelope:unknown){
  const candidate=envelope as Partial<ManifestEnvelope>|null;
  const retry=!!this.#pending&&candidate?.payload===this.#pending.payload&&candidate?.signature===this.#pending.signature;
  // Retry only the exact persisted envelope whose apply failed, with its original signed expiry.
  const value=verifyManifest(envelope,this.#key,this.#cell,this.#now(),retry?this.#sequence-1:this.#sequence);
  if(value.version===3&&!this.#hooks.allowHostedStaff)throw new Error('invalid_manifest');
  try{
   if(!retry){await this.#hooks.persist(envelope);this.#sequence=value.sequence;this.#pending={payload:candidate!.payload!,signature:candidate!.signature!};}
   // A name removed from a continuing venue may be disputed. Only a whole withdrawal gets a retry page.
   const active=new Map(value.routes.map(route=>[route.venueId,route.publicHostnames]));
   for(const [name,prior] of this.#withdrawn)if(active.get(prior.venueId)?.includes(name)===false)this.#withdrawn.delete(name);
   if(this.#manifest)for(const {venueId,publicHostnames,chosenHostname} of this.#manifest.routes){
    const next=active.get(venueId);
    for(const name of publicHostnames)if((!next||next.includes(name))&&(name===chosenHostname||name.startsWith('v-'+venueId+'.')))
     this.#withdrawn.set(name,{expiry:this.#manifest.expiresAt,venueId});
   }
   await this.#hooks.apply(value.routes.map(route=>({...route,publicHostnames:[...route.publicHostnames]})),value.version===3?{...value.hostedStaff}:undefined);this.#manifest=value;this.#pending=undefined;
   for(const route of value.routes){
    for(const name of route.publicHostnames)this.#withdrawn.delete(name);
    this.#withdrawn.delete(route.staffHostname);
   }
  }
  catch(error){this.#manifest=undefined;await this.#hooks.close();throw error;}
 }
 async restore(envelope:unknown){
  // A signed cache still fences replay when its routes expire or the pilot is disabled.
  let issuedAt:number;try{issuedAt=JSON.parse(Buffer.from((envelope as {payload:string}).payload,'base64url').toString()).issuedAt;}catch{throw new Error('invalid_manifest');}
  const value=verifyManifest(envelope,this.#key,this.#cell,issuedAt,0);
  if(value.expiresAt<=this.#now()||value.version===3&&!this.#hooks.allowHostedStaff){this.#sequence=value.sequence;await this.#hooks.close();return;}
  await this.accept(envelope);
 }
 async tick(){if(this.#manifest&&this.#manifest.expiresAt<=this.#now()){this.#manifest=undefined;await this.#hooks.close();}}
}
