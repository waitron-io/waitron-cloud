import {resolveSession} from '@waitron-cloud/identity';
import {RelayError,transaction,type RelayGrantStore} from '@waitron-cloud/registration';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readBoundedJsonObject} from './request.ts';

export async function staffEmailResponse(c:Context,{pool,origin,consume,grants}:{
 pool:Pool;origin:string;consume:(rules:RateRule[])=>Promise<void>;grants:RelayGrantStore|undefined;
}):Promise<Response>{
 const approve=c.req.path==='/api/account/staff-email/approve';
 if(!approve&&c.req.path!=='/api/account/staff-email/preview')throw new AccountHttpError(404,'not_found');
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==origin)throw new AccountHttpError(403,'forbidden');
 if(!grants)throw new AccountHttpError(403,'relay_disabled');
 const token=readSessionCookie(c,new URL(origin).protocol==='https:')??'';
 const csrfToken=c.req.header('x-csrf-token')??'';
 const {accountId}=await transaction(pool,client=>resolveSession(client,token,{csrfToken,touch:false}));
 await consume([{scope:'staff-email-account',subject:accountId,limit:30,windowSeconds:60}]);
 const body=await readBoundedJsonObject(c.req.raw);
 const {payload,signature,consent,consentVersion,expectedRevision,expectedRevoked}=body;
 if(Object.keys(body).length!==(approve?6:2)||typeof payload!=='string'||typeof signature!=='string')throw new AccountHttpError(400,'invalid_input');
 const proof={payload,signature};
 try {
  if(!approve)return c.json(await grants.previewAfterSetup(token,csrfToken,proof));
  if(consent!==true||typeof consentVersion!=='string'||typeof expectedRevision!=='number'||typeof expectedRevoked!=='boolean')throw new AccountHttpError(400,'invalid_input');
  return c.json(await grants.approveAfterSetup(token,csrfToken,proof,{consent,consentVersion,expectedRevision,expectedRevoked}));
 } catch(error) {
  if(error instanceof RelayError){
   if(error.code==='grant_conflict')throw new AccountHttpError(409,error.code);
   if(error.code==='invalid_input'||error.code==='origin_unverified')throw new AccountHttpError(400,error.code);
   if(error.code==='relay_disabled'||error.code==='grant_unavailable')throw new AccountHttpError(403,error.code);
  }
  throw error;
 }
}
