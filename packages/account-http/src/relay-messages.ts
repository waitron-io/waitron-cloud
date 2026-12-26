import type {Context} from 'hono';
import {RelayError,RelayMessageError,RelayBoundsError,relayDetachedField,type RelayMessages,type RelayAction} from '@waitron-cloud/registration';
import {AccountHttpError} from './errors.ts';
import {readBoundedJsonObjectWithSize} from './request.ts';
import type {RateRule} from './rate-limit.ts';

const regularLimit = 16384;
const invoiceLimit = 1572864;

export async function relayMessageResponse(c:Context,options:{relay:RelayMessages;ip:string;consume:(rules:RateRule[])=>Promise<void>}){
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==undefined)throw new AccountHttpError(403,'forbidden');
 await options.consume([{scope:'installation-ip',subject:options.ip,limit:60,windowSeconds:60}]);
 const action=('email-'+c.req.path.split('/').at(-1)) as RelayAction;
 const submit=action==='email-submit';
 const {object: input,size}=await readBoundedJsonObjectWithSize(c.req.raw,submit?invoiceLimit:regularLimit);
 const {payload,signature,...extra}=input;
 const fields=Object.keys(extra);
 let detached;
 if(submit&&typeof extra.attachment==='string'){
  if(fields.length===1)detached={attachment:extra.attachment};
  else if(fields.length===2&&typeof extra.logo==='string')detached={attachment:extra.attachment,logo:extra.logo};
 }
 if(size>regularLimit&&!detached)throw new AccountHttpError(413,'invalid_input');
 if(typeof payload!=='string'||typeof signature!=='string'||fields.length&&!detached)
  throw new AccountHttpError(400,'invalid_input');
 const envelope={payload,signature};
 const claims=await options.relay.authenticate(action,envelope);
 if(size>regularLimit&&relayDetachedField(claims.body)!=='attachment')
  throw new AccountHttpError(413,'invalid_input');
 await options.consume([{scope:'installation-key',subject:claims.installationId,limit:30,windowSeconds:60}]);
 try{const result=await options.relay.execute(action,envelope,detached);return c.json(result.status,result.created?202:200);}
 catch(error){
  if(error instanceof RelayError||error instanceof RelayMessageError||error instanceof RelayBoundsError){
   const code=error.code==='invalid_input'?'invalid_message':error.code;
   if(code==='invalid_message')throw new AccountHttpError(400,code);
   if(code==='grant_unavailable'||code==='relay_disabled'||code==='paid_mail_paused')throw new AccountHttpError(403,code);
   if(code==='message_conflict'||code==='retry_blocked'||code==='provider_suppressed')throw new AccountHttpError(409,code);
   if(error instanceof RelayMessageError&&code==='retry_cooldown')throw new AccountHttpError(429,code,error.retryAfter);
   if(code==='rate_limited')throw new AccountHttpError(429,code,60);
   if(code==='allowance_exhausted')throw new AccountHttpError(429,code,60);
   throw new AccountHttpError(503,'relay_unavailable',1);
  }
  throw error;
 }
}
