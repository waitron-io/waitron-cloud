import {randomUUID} from 'node:crypto';
import {organisationScopeSql,resolveSession} from '@waitron-cloud/identity';
import {normaliseEmail,readVenuePermissions,testInboxFrom,transaction,venueMailSigningJoin} from '@waitron-cloud/registration';
import {boundedResolveCname,type ResolveCname} from '@waitron-cloud/remote-access/dns-lookup';
import {isHostname,isUuid} from '@waitron-cloud/remote-access/manifest';
import {hasActiveVenueMailInstallation,venueMailAlias,venueMailDomain} from '@waitron-cloud/remote-access/venue-mail-records';
import type {Context} from 'hono';
import type {Pool,PoolClient} from 'pg';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {RateRule} from './rate-limit.ts';
import {readAccountBody} from './request.ts';

interface VenueEmailRow {waitron_mail_reply_to:string|null;waitron_mail_from:string|null;waitron_mail_dns_token:string|null;waitron_mail_paid?:boolean}
interface DnsAlias {type:'CNAME';name:string;value:string}
interface VenueEmailSettings {
 replyTo:string|null;paid?:boolean;domain?:{address:string|null;records:DnsAlias[]};
 sender?:{address:string;signing:'not_started'|'waiting'|'failed'|'verified'|null};
}
const under=(name:string,suffix:string)=>name===suffix||name.endsWith('.'+suffix);

export async function readVenueEmailSettings(client:PoolClient,venueId:string,installationId:string,suffix?:string,testInbox?:true,paidRelay=false):Promise<VenueEmailSettings>{
 const row=(await client.query<VenueEmailRow&{verified?:boolean|null;ses_failed?:boolean|null}>(`SELECT
  v.waitron_mail_reply_to,v.waitron_mail_from,v.waitron_mail_dns_token${testInbox?',s.verified,s.ses_failed':''}${paidRelay?',v.waitron_mail_paid':''}
  FROM venues v ${testInbox?venueMailSigningJoin:''} WHERE v.id=$1`,[venueId])).rows[0]!;
 const settings={replyTo:row.waitron_mail_reply_to??(suffix?null:row.waitron_mail_from),
  ...(paidRelay?{paid:row.waitron_mail_paid===true}:{})};
 if(!suffix)return settings;
 const address=row.waitron_mail_from,token=row.waitron_mail_dns_token,records:DnsAlias[]=[];
 if(address&&token)records.push(venueMailAlias(venueMailDomain(address),token,suffix));
 const aliases=(await client.query<{hostname:string;assigned_hostname:string}>(`SELECT h.hostname,h.assigned_hostname
  FROM remote_placements p JOIN remote_hostnames h USING(venue_id)
  WHERE p.installation_id=$1 AND p.venue_id=$2 AND h.hostname<>h.assigned_hostname ORDER BY h.kind DESC`,[installationId,venueId])).rows;
 for(const alias of aliases)records.push({type:'CNAME',name:alias.hostname,value:alias.assigned_hostname});
 const signing=!address?null:row.verified?'verified':row.ses_failed?'failed':row.verified===false?'waiting':'not_started';
 return {...settings,domain:{address,records},...(testInbox?{sender:{
  address:(row.verified?normaliseEmail(address):undefined)??testInboxFrom,signing,
 }}:{})};
}

async function checkAlias(record:DnsAlias,resolve?:ResolveCname){
 try{
  const targets=await boundedResolveCname(record.name,resolve);
  return targets.length===1&&targets[0]!.toLowerCase().replace(/\.$/,'')===record.value?'verified':'unverified';
 }catch(error){
  return ['ENOTFOUND','ENODATA'].includes((error as NodeJS.ErrnoException)?.code??'')?'unverified':'unknown';
 }
}

export async function venueEmailResponse(c:Context, options:{pool:Pool;origin:string;secure:boolean;ip:string;suffix?:string;testInbox?:true;paidRelay?:boolean;resolve?:ResolveCname;consume:(rules:RateRule[])=>Promise<void>}):Promise<Response>{
 const {pool,origin,secure,ip,consume,suffix,testInbox,paidRelay,resolve}=options,action=c.req.path.slice('/api/account/venue-email/'.length);
 const actions=['save','clear-reply',...(suffix?['save-domain','check-dns']:[]),...(paidRelay?['paid-consent']:[])];
 if(!actions.includes(action))throw new AccountHttpError(404,'not_found');
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==origin)throw new AccountHttpError(403,'forbidden');
 await consume([{scope:'venue-email-ip',subject:ip,limit:60,windowSeconds:60}]);
 const field=action==='save'?'replyTo':action==='save-domain'?'address':action==='paid-consent'?'paid':undefined;
 const body=await readAccountBody(c.req.raw,field?['installationId',field]:['installationId']);
 const installationId=body.installationId!,address=action==='save-domain'?normaliseEmail(body.address):undefined;
 const replyTo=body.replyTo===''?null:normaliseEmail(body.replyTo);
 const domain=address?venueMailDomain(address):undefined;
 if(!isUuid(installationId)||(action==='save'&&replyTo===undefined)||(action==='save-domain'&&(!domain||!isHostname(domain)||domain.length>205))
  ||action==='paid-consent'&&body.paid!=='true'&&body.paid!=='false')throw new AccountHttpError(400,'invalid_input');
 const token=readSessionCookie(c,secure)??'',csrfToken=c.req.header('x-csrf-token')??'';
 const authorize=async(client:PoolClient)=>{
  const session=await resolveSession(client,token,{csrfToken,touch:false});
  const venue=(await client.query<{id:string;organisation_id:string}>(`SELECT v.id,v.organisation_id
   FROM organisation_memberships m JOIN venues v ON v.organisation_id=m.organisation_id JOIN installations i ON i.venue_id=v.id
   WHERE i.id=$1 AND v.environment='test' AND m.account_id=$2 AND m.is_owner AND ${organisationScopeSql('m.account_id','m.organisation_id')}
   FOR SHARE OF m`,[installationId,session.accountId])).rows[0];
  if(!venue)throw new AccountHttpError(403,'permission_denied');
  // Hold venue policy and active installation through the write or read, in that order.
  const permission=await readVenuePermissions(client,venue.id,'test-venue-levels');
  const active=await hasActiveVenueMailInstallation(client,venue.id,installationId);
  if(permission.organisationId!==venue.organisation_id)throw new AccountHttpError(403,'permission_denied');
  // A retired installation can identify the owner's venue for withdrawal only.
  const withdrawOnly=!active||permission.level==='registered';
  if(withdrawOnly&&!(action==='paid-consent'&&body.paid==='false')){
   throw new AccountHttpError(403,active?'venue_email_connected_required':'permission_denied');
  }
  return {venueId:venue.id,accountId:session.accountId,withdrawOnly};
 };
 if(action==='check-dns'){
  const read=()=>transaction(pool,async client=>{
   const {venueId,accountId}=await authorize(client);
   return {accountId,settings:await readVenueEmailSettings(client,venueId,installationId,suffix,testInbox,paidRelay)};
  });
  const before=await read();
  await consume([{scope:'venue-email-dns-account',subject:before.accountId,limit:15,windowSeconds:60}]);
  const {domain}=before.settings;if(!domain)throw new AccountHttpError(404,'not_found');
  const records=await Promise.all(domain.records.map(async alias=>({...alias,status:await checkAlias(alias,resolve)})));
  const {settings}=await read();
  if(JSON.stringify(domain)!==JSON.stringify(settings.domain))throw new AccountHttpError(409,'conflict');
  return c.json({...settings,domain:{...domain,records}});
 }
 return c.json(await transaction(pool,async client=>{
  const {venueId,withdrawOnly}=await authorize(client);
  if(action==='paid-consent'){
   await client.query('UPDATE venues SET waitron_mail_paid=$2 WHERE id=$1',[venueId,body.paid==='true']);
   if(withdrawOnly)return {replyTo:null,paid:false};
  }else if(domain&&suffix){
   const reserved=['waitron.io','waitron.cloud',suffix].some(zone=>under(domain,zone));
   if(reserved||(await client.query(`SELECT suffix FROM remote_cells WHERE $1=suffix OR right($1,length(suffix)+1)='.'||suffix
    UNION ALL SELECT suffix FROM remote_country_zones WHERE $1=suffix OR right($1,length(suffix)+1)='.'||suffix`,[domain])).rowCount){
    throw new AccountHttpError(400,'invalid_input');
   }
   await client.query(`UPDATE venues SET waitron_mail_from=$2,waitron_mail_dns_token=
    CASE WHEN split_part(waitron_mail_from,'@',2)=$3 THEN waitron_mail_dns_token ELSE $4 END WHERE id=$1`,[venueId,address,domain,randomUUID()]);
  }else if(action==='clear-reply'){
   await client.query('UPDATE venues SET waitron_mail_reply_to=NULL WHERE id=$1',[venueId]);
  }else if(replyTo===null){
   await client.query(`UPDATE venues SET waitron_mail_reply_to=NULL,waitron_mail_from=NULL,waitron_mail_dns_token=NULL
    WHERE id=$1`,[venueId]);
  }else{
   await client.query('UPDATE venues SET waitron_mail_reply_to=$2 WHERE id=$1',[venueId,replyTo]);
  }
  return readVenueEmailSettings(client,venueId,installationId,suffix,testInbox,paidRelay);
 }));
}
