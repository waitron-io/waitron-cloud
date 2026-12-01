import {organisationScopeSql,resolveSession} from '@waitron-cloud/identity';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {setGuestMenuBlocked} from '@waitron-cloud/remote-access/guest-menu';
import {isUuid} from '@waitron-cloud/remote-access/manifest';
import {readSessionCookie} from './cookies.ts';
import {readAccountBody} from './request.ts';
import {AccountHttpError} from './errors.ts';

export async function guestMenuResponse(c:Context,options:{pool:Pool;origin:string;liveGuestMenu?:boolean}):Promise<Response>{
 const action=c.req.path.slice('/api/account/guest-menu/'.length);
 if(!['takedown','enable'].includes(action))throw new AccountHttpError(404,'not_found');
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==options.origin)throw new AccountHttpError(403,'forbidden');
 if(!options.liveGuestMenu)throw new AccountHttpError(503,'unavailable');
 const body=await readAccountBody(c.req.raw,['venueId']);if(!isUuid(body.venueId))throw new AccountHttpError(400,'invalid_input');
 const token=readSessionCookie(c,new URL(options.origin).protocol==='https:')??'',csrfToken=c.req.header('x-csrf-token')??'';
 return c.json(await transaction(options.pool,async client=>{
  const session=await resolveSession(client,token,{csrfToken,touch:false});
  const owner=await client.query(`SELECT 1 FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id
   WHERE v.id=$1 AND m.account_id=$2 AND m.is_owner AND v.environment='test' AND ${organisationScopeSql('m.account_id','m.organisation_id')} FOR SHARE OF m`,[body.venueId,session.accountId]);
  if(!owner.rowCount)throw new AccountHttpError(403,'permission_denied');
  const value=await setGuestMenuBlocked(client,body.venueId!,action==='takedown');
  await resolveSession(client,token,{csrfToken,touch:false});
  return {venueId:body.venueId,...value,live:true};
 }));
}
