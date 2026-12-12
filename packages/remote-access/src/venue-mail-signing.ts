import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {readVenuePermissions,transaction,type EmailOutbox} from '@waitron-cloud/registration';
import type {Pool,PoolClient} from 'pg';
import {TransactionDrainExpired} from '../../registration/src/transaction.ts';
import {boundedResolveCname,boundedResolveTxt,type ResolveCname,type ResolveTxt} from './dns-lookup.ts';
import {isHostname,isUuid} from './manifest.ts';
import {mailKeyTxt,type createRoute53MailDnsProvider} from './route53-dns.ts';
import type {createSesSigningProvider} from './ses-signing.ts';
import {hasActiveVenueMailInstallation,venueMailAlias,venueMailDomain,venueMailTarget} from './venue-mail-records.ts';

type Choice={organisation:string;address:string;domain:string;selector:string};
interface Claim {
 organisation_id:string;domain:string;selector:string;public_key:string;
 ses_region:string;zone_id:string;dns_suffix:string;tag:string;rotation_can_resume:boolean;
}
export interface VenueMailSigningConfig {suffix:string;zoneId:string;region:string;testDomains:readonly string[];providerAccountId?:string}
interface SigningOptions {
 config:VenueMailSigningConfig;
 readOnly?:boolean;
 rotate?:boolean;
 setupSavedChoices?:boolean;
 ses:Omit<ReturnType<typeof createSesSigningProvider>,'close'>;
 dns:Omit<ReturnType<typeof createRoute53MailDnsProvider>,'close'>;
 outbox?:EmailOutbox;
 resolveCname?:ResolveCname;
 resolveTxt?:ResolveTxt;
}

type SigningIdentity=Awaited<ReturnType<SigningOptions['ses']['read']>>;
type SigningRecord=Awaited<ReturnType<SigningOptions['dns']['read']>>;

async function readChoice(client:PoolClient,venueId:string,config:VenueMailSigningConfig):Promise<Choice|undefined>{
 const {rowCount}=await client.query("SELECT 1 FROM venues WHERE id=$1 AND environment='test'",[venueId]);
 if(!rowCount)return;
 const permission=await readVenuePermissions(client,venueId,'test-venue-levels');
 if(permission.level!=='connected'&&permission.level!=='hosted')return;
 const row=(await client.query<{waitron_mail_from:string|null;waitron_mail_dns_token:string|null}>(
  'SELECT waitron_mail_from,waitron_mail_dns_token FROM venues WHERE id=$1',[venueId],
 )).rows[0]!;
 const address=row.waitron_mail_from,selector=row.waitron_mail_dns_token;
 if(!address||!isUuid(selector))return;
 const domain=venueMailDomain(address)?.toLowerCase();
 if(!isHostname(domain)||!config.testDomains.includes(domain)||!await hasActiveVenueMailInstallation(client,venueId))return;
 return {organisation:permission.organisationId,address,domain,selector};
}

const ownsChoice=(claim:Claim,choice:Choice)=>claim.organisation_id===choice.organisation&&
 claim.domain===choice.domain&&claim.selector===choice.selector;
const sameChoice=(before:Choice,after:Choice|undefined)=>after?.address===before.address&&
 after.organisation===before.organisation&&after.selector===before.selector;

const matchesIdentity=(claim:Claim,identity:NonNullable<SigningIdentity>)=>identity.tag===claim.tag&&
 identity.external&&identity.selectors.length===1&&identity.selectors[0]===claim.selector;

async function publicRecords<T>(read:Promise<T[]>):Promise<T[]|undefined>{
 try{return await read;}
 catch(error){
  if(['ENOTFOUND','ENODATA'].includes((error as NodeJS.ErrnoException)?.code??''))return [];
 }
}

async function saveClaim(client:PoolClient,venueId:string,choice:Choice,config:VenueMailSigningConfig,
 publicKey:string,tag:string,previousTag?:string):Promise<Claim|undefined>{
 if(!sameChoice(choice,await readChoice(client,venueId,config)))return;
 if(previousTag){
  // Keep the domain reservation and discard any evidence written for the old key.
  return (await client.query<Claim>(`UPDATE venue_mail_signing SET public_key=$3,tag=$4,ses_failed=false,rotation_can_resume=false,
   verified=false,verified_at=NULL,ses_identity_arn=NULL
   WHERE venue_id=$1 AND tag=$2 AND rotation_can_resume RETURNING *`,[venueId,previousTag,publicKey,tag])).rows[0];
 }
 return (await client.query<Claim>(`INSERT INTO venue_mail_signing
  (venue_id,organisation_id,domain,selector,public_key,ses_region,zone_id,dns_suffix,tag)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING *`,
 [venueId,choice.organisation,choice.domain,choice.selector,publicKey,config.region,config.zoneId,config.suffix,tag])).rows[0];
}

async function releaseClaim(pool:Pool,venueId:string,tag:string){
 return (await pool.query('DELETE FROM venue_mail_signing WHERE venue_id=$1 AND tag=$2',[venueId,tag])).rowCount;
}

async function confirmRemoval(remove:()=>Promise<void>,isAbsent:()=>Promise<boolean>){
 try{await remove();}
 catch(error){
  if(!await isAbsent())throw error;
  return true;
 }
 return isAbsent();
}

async function clearClaimVerification(pool:Pool,venueId:string,tag:string){
 await pool.query(`UPDATE venue_mail_signing SET verified=false,verified_at=NULL,ses_identity_arn=NULL
  WHERE venue_id=$1 AND tag=$2 AND (verified OR verified_at IS NOT NULL OR ses_identity_arn IS NOT NULL)`,[venueId,tag]);
}

async function removeClaimRecords(venueId:string,claim:Claim,{ses,dns}:SigningOptions,
 identity:SigningIdentity,record:SigningRecord){
 const target=venueMailTarget(claim.selector,claim.dns_suffix);
 // An absent record cannot settle a create that may still be accepted.
 if(!identity&&record==='absent'&&!claim.rotation_can_resume){
  console.error(`Venue ${venueId} stopped signing cleanup before releasing its claim because neither provider record is visible.`);
  return false;
 }
 if(identity){
  if(identity.tag!==claim.tag)return false;
  const absent=await confirmRemoval(()=>ses.remove(claim.domain),async()=>await ses.read(claim.domain)===null);
  if(!absent)return false;
 }
 const txtAbsent=async()=>await dns.read(target,claim.public_key)==='absent';
 return record==='matching'?confirmRemoval(()=>dns.remove(target,claim.public_key),txtAbsent):txtAbsent();
}

async function retireClaim(pool:Pool,venueId:string,claim:Claim,options:SigningOptions){
 const {ses,dns}=options;
 await clearClaimVerification(pool,venueId,claim.tag);
 await dns.checkZone();
 const identity=await ses.read(claim.domain);
 const record=await dns.read(venueMailTarget(claim.selector,claim.dns_suffix),claim.public_key);
 if(!await removeClaimRecords(venueId,claim,options,identity,record))return 'held';
 return await releaseClaim(pool,venueId,claim.tag)?'retired':'held';
}

export async function runVenueMailSigning(pool:Pool,venueId:string,options:SigningOptions){
 const {config,ses,dns,outbox,resolveCname,resolveTxt,readOnly,setupSavedChoices,rotate}=options;
 if(!isUuid(venueId))throw new Error('invalid_venue_mail_venue');
 const current=()=>transaction(pool,client=>readChoice(client,venueId,config));
 const choice=await current();
 let claim=(await pool.query<Claim>('SELECT * FROM venue_mail_signing WHERE venue_id=$1',[venueId])).rows[0];
 if(rotate&&(!choice||!claim||readOnly))return 'ineligible';
 if(claim){
  if(claim.ses_region!==config.region||claim.zone_id!==config.zoneId||claim.dns_suffix!==config.suffix||
    !config.testDomains.includes(claim.domain))return 'held';
  if(!choice||!ownsChoice(claim,choice)){
   if(rotate)return 'held';
   // Keep the saved key through a loss of eligibility, but check DNS again before reuse.
   if(!choice&&(setupSavedChoices||readOnly)&&(await pool.query(`SELECT 1 FROM venues WHERE id=$1 AND organisation_id=$2
    AND waitron_mail_dns_token=$3 AND lower(split_part(waitron_mail_from,'@',2))=$4`,
    [venueId,claim.organisation_id,claim.selector,claim.domain])).rowCount){
    if(setupSavedChoices&&!readOnly)await clearClaimVerification(pool,venueId,claim.tag);
    return 'ineligible';
   }
   if(readOnly)return 'held';
   return retireClaim(pool,venueId,claim,options);
  }
 }
 if(!choice||(readOnly&&!claim))return 'ineligible';
 if(!outbox)throw new Error('venue_signing_mail_keys_required');
 const alias=venueMailAlias(choice.domain,choice.selector,config.suffix);
 const hasAlias=async()=>{
  const targets=await publicRecords(boundedResolveCname(alias.name,resolveCname));
  return targets&&targets.length===1&&targets[0]!.toLowerCase().replace(/\.$/,'')===alias.value;
 };
 const saveResult=async(verified:boolean|undefined,sesFailed?:boolean)=>{
  const tag=claim?.tag;
  if(!tag)return false;
  const previous=await transaction(pool,async client=>{
   if(!sameChoice(choice,await readChoice(client,venueId,config)))return;
   const saved=(await client.query<{verified:boolean}>(`SELECT verified FROM venue_mail_signing
    WHERE venue_id=$1 AND tag=$2 FOR UPDATE`,[venueId,tag])).rows[0];
   if(!saved)return;
   const arn=verified&&config.providerAccountId?`arn:aws:ses:${config.region}:${config.providerAccountId}:identity/${choice.domain}`:null;
   // Renew SES evidence only when the check names the provider account.
   await client.query(`UPDATE venue_mail_signing SET verified=COALESCE($3,verified),
    verified_at=CASE WHEN $3 IS FALSE THEN NULL WHEN $4::text IS NULL THEN verified_at ELSE clock_timestamp() END,
    ses_identity_arn=CASE WHEN $3 IS FALSE THEN NULL ELSE COALESCE($4,ses_identity_arn) END,
    ses_failed=COALESCE($5,ses_failed) WHERE venue_id=$1 AND tag=$2`,[venueId,tag,verified,arn,sesFailed]);
   if(saved.verified&&verified===false)await outbox.enqueueVenueSigningLoss(client,venueId,choice.organisation,choice.domain);
   return saved;
  });
  if(previous?.verified&&verified===false)console.error(`Venue ${venueId} lost signing verification. Local staff mail uses the Waitron sender.`);
  return !!previous;
 };
 const aliasMatches=await hasAlias();
 if(aliasMatches!==true){
  if(aliasMatches===false)await saveResult(false);
  return 'awaiting_dns';
 }
 await dns.checkZone();
 let identity=await ses.read(choice.domain);
 let record=claim?await dns.read(alias.value,claim.public_key):'absent' as const;
 if(rotate&&claim){
  if((identity&&!matchesIdentity(claim,identity))||record==='different'||
    (!claim.rotation_can_resume&&(!identity||record!=='matching'))||!sameChoice(choice,await current()))return 'held';
  // Only interrupted retirement or a definite refusal can leave an empty target ready to retry.
  const {rowCount}=await pool.query(`UPDATE venue_mail_signing SET rotation_can_resume=true,
   verified=false,verified_at=NULL,ses_identity_arn=NULL WHERE venue_id=$1 AND tag=$2`,[venueId,claim.tag]);
  if(!rowCount)return 'held';
  if((identity||record==='matching')&&!await removeClaimRecords(venueId,claim,options,identity,record))return 'held';
  identity=null;
 }
 if(!claim||rotate){
  if(identity)return 'held';
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,
   publicKeyEncoding:{type:'spki',format:'der'},privateKeyEncoding:{type:'pkcs8',format:'der'}});
  const publicText=publicKey.toString('base64');
  if(await dns.read(alias.value,publicText)!=='absent')return 'held';
  const tag=randomUUID();
  claim=await transaction(pool,client=>saveClaim(client,venueId,choice,config,publicText,tag,claim?.tag));
  if(!claim)return 'held';
  if(await ses.create(claim.domain,claim.selector,claim.tag,privateKey.toString('base64'))==='refused'){
   if(rotate)await pool.query('UPDATE venue_mail_signing SET rotation_can_resume=true WHERE venue_id=$1 AND tag=$2',[venueId,claim.tag]);
   else await releaseClaim(pool,venueId,claim.tag);
   throw new Error('ses_signing_create_refused');
  }
  identity=await ses.read(claim.domain);
  record=await dns.read(alias.value,claim.public_key);
 }
 const sesFailed=identity?.tag===claim.tag?(identity.lost?true:identity.pending?false:undefined):undefined;
 if(!identity||identity.lost||!matchesIdentity(claim,identity)||record==='different'){
  await saveResult(false,sesFailed);
  if(identity?.lost&&identity.tag===claim.tag)console.error('SES reports signing failed. Check the saved identity and signing record before retrying or retiring the sender.');
  return 'held';
 }
 if(record==='absent'){
  if(readOnly){await saveResult(false,sesFailed);return 'pending';}
  if(!sameChoice(choice,await current()))return 'held';
  const stillMatches=await hasAlias();
  if(stillMatches!==true){if(stillMatches===false)await saveResult(false,sesFailed);return 'held';}
  await dns.create(alias.value,claim.public_key);
 }
 const records=await publicRecords(boundedResolveTxt(alias.value,resolveTxt));
 if(records&&(records.length!==1||records[0]!.join('')!==mailKeyTxt(claim.public_key))){
  await saveResult(false,sesFailed);
  return 'pending';
 }
 if(!identity.verified||!records){
  if(sesFailed===false)await saveResult(undefined,false);
  return 'pending';
 }
 const stillMatches=await hasAlias();
 if(stillMatches===false)await saveResult(false);
 return stillMatches===true&&await saveResult(true,false)?'verified':'held';
}

export async function listVenueMailSigningCandidates(pool:Pool,testDomains:readonly string[]=[],signal?:AbortSignal){
 const read=(client:Pool|PoolClient)=>client.query<{venue_id:string}>(`SELECT venue_id FROM venue_mail_signing
  UNION SELECT id FROM venues WHERE environment='test' AND waitron_mail_dns_token IS NOT NULL
  AND lower(split_part(waitron_mail_from,'@',2))=ANY($1::text[]) ORDER BY venue_id`,[testDomains]);
 const {rows}=signal?await transaction(pool,read,{drain:signal}):await read(pool);
 return rows.map(row=>row.venue_id);
}

export async function refreshVenueMailSignings(pool:Pool,options:SigningOptions,signal?:AbortSignal){
 const {setupSavedChoices,config}=options;
 const venues=await listVenueMailSigningCandidates(pool,setupSavedChoices?config.testDomains:[],signal).catch(error=>{
  if(error instanceof TransactionDrainExpired)return [];
  throw error;
 });
 for(const venueId of venues){
  if(signal?.aborted)break;
  try{
   const result=await runVenueMailSigning(pool,venueId,{...options,readOnly:!setupSavedChoices});
   if(result==='held')console.error(setupSavedChoices
    ?`Venue ${venueId} signing check held. Disable CLOUD_TEST_VENUE_MAIL_SIGNING and wait for the email worker to exit before running venue-mail:signing ${venueId}.`
    :`Venue signing check held. Run venue-mail:signing ${venueId} and check the provider settings.`);
  }
  catch{console.error(`Venue ${venueId} signing check failed. The last confirmed result is retained until expiry.`);}
 }
}
