import type {Context} from 'hono';
import type {BackupCaptures,CaptureAction} from '@waitron-cloud/backups/captures';
import {InstallationError} from '@waitron-cloud/registration';
import {readAccountBody} from './request.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
// Storage and database messages can carry addresses or keys, so only names in a fixed shape are logged.
// Digits pass only in Node's ERR_ codes and PostgreSQL's five characters: an access key ID is capitals and digits.
function failureName(error:unknown){
 const {code,message,name}=(error&&typeof error==='object'?error:{}) as {code?:unknown;message?:unknown;name?:unknown};
 if(typeof message==='string'&&/^backup\.[a-z_]{1,64}$/.test(message))return message;
 if(typeof code==='string'&&/^([A-Z_]{1,64}|ERR_[A-Z0-9_]{1,60}|[A-Z0-9]{5})$/.test(code))return code;
 return typeof name==='string'&&/^[A-Za-z]{1,64}$/.test(name)?name:'unknown';
}
export async function captureResponse(c:Context,options:{captures?:BackupCaptures;ip:string;consume:(rules:RateRule[])=>Promise<void>;startedAt:number}){
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==undefined)throw new AccountHttpError(403,'forbidden');
 if(!options.captures)throw new AccountHttpError(503,'temporarily_unavailable');
 await options.consume([{scope:'installation-ip',subject:options.ip,limit:60,windowSeconds:60}]);
 const envelope=await readAccountBody(c.req.raw,['payload','signature']);const action=c.req.path.slice('/api/installations/'.length) as CaptureAction;
 try{
  const claims=await options.captures.authenticate(action,envelope,options.startedAt);
  await options.consume([{scope:'installation-key',subject:claims.installationId,limit:30,windowSeconds:60}]);
  return c.json(await options.captures.execute(action,envelope,options.startedAt));
 }catch(error){
  if(error instanceof Error&&error.message==='backup.object_conflict')throw new AccountHttpError(409,'object_mismatch');
  const code=error instanceof Error?error.message:'';
  const status:Record<string,400|403|409|410>={'backup.invalid_metadata':400,'backup.object_mismatch':409,'backup.conflict':409,'backup.capture_expired':410,'backup.permission_denied':403,'backup.revoked':403,'backup.local_integration_only':403};
  if(status[code])throw new AccountHttpError(status[code],code.slice(7));
  if(action==='backup-publish'&&code!=='backup.unavailable'&&!(error instanceof AccountHttpError)&&!(error instanceof InstallationError))console.error('Cloud backup publish failed',failureName(error));
  throw error;
 }
}
