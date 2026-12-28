import {venueOverview} from './venue-overview.ts';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {EmergencyInstallationRevoked,InstallationError,InstallationStore,ReplacedInstallationWentLive,transaction,type LeaseIssuer,type MachineAction,type PlanMode} from '@waitron-cloud/registration';
import {readAccountBody} from './request.ts';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
export const contactActions=['renew','configuration','report','revoke'];

async function admitContact(c:Context,store:InstallationStore,action:MachineAction,ip:string,
 consume:(rules:RateRule[])=>Promise<void>,refusal?:AccountHttpError){
 if(!refusal){
  try{await consume([{scope:'installation-ip',subject:ip,limit:60,windowSeconds:60}]);}
  catch(error){
   if(!(error instanceof AccountHttpError)||error.status!==429)throw error;
   refusal=error;
  }
 }
 // Only a valid proof from an active box can override an address refusal.
 const authenticate=async()=>{
  const body=await readAccountBody(c.req.raw,['payload','signature']);
  const claims=await store.authenticate(action,body,async revoked=>{
   if(revoked&&refusal)throw refusal;
   await consume([{scope:'installation-check-ip',subject:ip,limit:300,windowSeconds:60}]);
  });
  return {body,claims};
 };
 const {body,claims}=await authenticate().catch(error=>{
  if(refusal&&((error instanceof AccountHttpError&&error.status<500)||
   (error instanceof InstallationError&&error.code==='invalid_proof')))throw refusal;
  throw error;
 });
 await consume([{scope:'installation-key',subject:claims.installationId,limit:30,windowSeconds:60}]);
 await consume([{scope:'installation-verified-ip',subject:ip,limit:60,windowSeconds:60}]);
 return body;
}

export async function installationResponse(c:Context,options:{customerGuestMenu?:boolean;addressRefusal?:AccountHttpError|undefined;pool:Pool;issuer?:LeaseIssuer;trusted?:ReadonlyMap<string,string>;planMode?:PlanMode;sending?:boolean;typedRetry?:boolean;emergencyHandover?:boolean;featureCountry?:string;origin:string;ip:string;consume:(rules:RateRule[])=>Promise<void>}):Promise<Response>{
 const {pool,issuer,trusted,origin,ip,consume}=options,machine=c.req.path.startsWith('/api/installations/');
 const action=c.req.path.slice((machine?'/api/installations/':'/api/account/installations').length);
 if(!(machine?contactActions:['','/revoke','/remove']).includes(action))throw new AccountHttpError(404,'not_found');
 if(c.req.method!==(action===''?'GET':'POST'))throw new AccountHttpError(405,'method_not_allowed');
 if(!issuer)throw new AccountHttpError(503,'temporarily_unavailable');
 const store=new InstallationStore(pool,issuer,origin,trusted,options.planMode,options.sending,options.typedRetry,options.emergencyHandover,options.customerGuestMenu);
 if(machine){
  if(c.req.header('origin')!==undefined)throw new AccountHttpError(403,'forbidden');
  const body=await admitContact(c,store,action as MachineAction,ip,consume,options.addressRefusal);
  try{return c.json(await store.execute(action as MachineAction,body));}
  catch(error){
   if(error instanceof EmergencyInstallationRevoked)return c.json({error:'revoked',emergencyChart:error.chart},403);
   if(error instanceof ReplacedInstallationWentLive)return c.json({
    error:'revoked',wentLive:true,...(error.replacementChart?{replacementChart:error.replacementChart}:{})
   },403);
   throw error;
  }
 }
 if(c.req.method==='POST'&&c.req.header('origin')!==origin)throw new AccountHttpError(403,'forbidden');
 const token=readSessionCookie(c,new URL(origin).protocol==='https:')??'',csrf=c.req.header('x-csrf-token')??'';
 const session=await transaction(pool,client=>resolveSession(client,token,{touch:false,...(action===''?{}:{csrfToken:csrf})}));
 await consume([{scope:'installation-account',subject:session.accountId,limit:30,windowSeconds:60}]);
 if(action==='')return c.json({installations:await venueOverview(pool,token,await store.listWithSession(token),options.featureCountry)});
 const body=await readAccountBody(c.req.raw,['installationId']);
 return c.json(await store.revokeWithSession(token,csrf,body.installationId!,{removeFromPortal:action==='/remove'}));
}
