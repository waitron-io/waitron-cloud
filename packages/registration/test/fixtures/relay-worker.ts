import assert from 'node:assert/strict';
import {randomBytes,randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import {Pool} from 'pg';
import {createSession} from '@waitron-cloud/identity';
import {migrate} from './setup-waits.ts';
import {switchPreparationVenue} from '../../src/pairing.ts';
import {transaction} from '../../src/transaction.ts';
import {RelayMessages,type RelayAdmissionConfig} from '../../src/relay-messages.ts';
import {createLeaseIssuer,encodeMachine} from '../../src/installation-proof.ts';
import type {Release} from './migration-release.ts';
function reportSetupFailure(stage:string){
 // Keep failure reporting independent of query inputs and the thrown value.
 try{console.error(JSON.stringify({event:'cloud-relay-fixture-setup-failed',stage}));}catch{}
}
export async function fixture(initialise: typeof migrate | Release=migrate){
 const schema=`relay_worker_${randomUUID().replaceAll('-','')}`;
 const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,application_name:schema,options:`-c search_path=${schema} -c statement_timeout=5000`});
 let created=false;
 let stage='create-schema';
 async function close(){
  try{await pool.end();}
  finally{try{if(created)await admin.query(`DROP SCHEMA ${schema} CASCADE`);}finally{await admin.end();}}
 }
 try{
 await admin.query(`CREATE SCHEMA ${schema}`);created=true;stage='migrate';
 if(typeof initialise==='function')await initialise(pool);else await initialise.migrate(pool);
 stage='issuer-create';
 const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 // Worker tests exercise handoff and stop, so their counters start with the database fixture.
 stage='bounds-clock';
 const boundsEpoch=(await pool.query('SELECT clock_timestamp() AS now')).rows[0].now.toISOString();
 stage='relay-config';
 const relay:RelayAdmissionConfig={mode:'local-proof',payloadKeys:{activeKeyId:'p1',keys:{p1:randomBytes(32).toString('hex')}},replayKeys:{activeKeyId:'r1',keys:{r1:randomBytes(32).toString('hex')}},bounds:{version:'ample-local-v1',epoch:boundsEpoch,windowSeconds:3600,recipientLimit:1000,grantLimit:1000,queuedPayloadBytes:10000000,maxCounterRows:10000,recipientKeys:{activeKeyId:'b1',keys:{b1:randomBytes(32).toString('hex')}}}};
 const config={mode:'local-proof' as const,payloadKeys:relay.payloadKeys,suppressionKeys:{activeKeyId:'s1',keys:{s1:randomBytes(32).toString('hex')}},smtpPort:Number(process.env.MAILPIT_TEST_SMTP_PORT)};
 const admission=typeof initialise==='function'?{RelayMessages}:
  await initialise.registrationModule<typeof import('../../src/relay-messages.ts')>('relay-messages.ts');
 // An older release still asked the owner to approve each box, and put a secret in the link.
 const approval=typeof initialise==='function'?undefined:
  await initialise.registrationModule<{RelayGrantStore:new(pool:Pool,config:unknown)=>{approve(token:string,csrfToken:string,approval:unknown):Promise<{id:string;revision:number;venueId:string}>}}>('relay-grants.ts');
 const grants={mode:'local-proof',consentVersion:'local-v1',policy:{version:'local-v1',units:100,periodSeconds:3600,epoch:'2026-01-01T00:00:00.000Z',excess:'refuse',debit:'retain'},verifyOrigin:async(r:object)=>({...r,domainControl:true,httpsEndpoint:true,expiresAt:new Date(Date.now()+7200000).toISOString()})};
 const messages=new admission.RelayMessages(pool,issuer,'http://localhost',approval?{...relay,grants} as RelayAdmissionConfig:relay);
 /** With `live`, a previous box goes live; without it, another box takes its place. */
 async function venue(previous?:{account:string;organisation:string;installation:string;grant:{venueId:string}},live=false){
  let stage='venue-prepare';
  try{
  const account=previous?.account??randomUUID(),organisation=previous?.organisation??randomUUID(),business=randomUUID(),venue=previous?.grant.venueId??randomUUID();
  let installation:string=randomUUID();
  const environment=live?'production' as const:'test' as const;
  const key=generateKeyPairSync('ed25519'),publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64url');
  if(!previous){
   stage='account-insert';
   await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[account]);
   stage='credential-insert';
   await pool.query('INSERT INTO cloud_credentials(account_id,email,email_verified_at) VALUES($1,$2,clock_timestamp())',[account,`${account}@example.test`]);
   stage='organisation-insert';
   await pool.query('INSERT INTO organisations(id) VALUES($1)',[organisation]);
   stage='membership-insert';
   await pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[account,organisation]);
   stage='business-insert';
   await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[business,organisation]);
   stage='venue-insert';
   const historical=(await pool.query("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='venues' AND column_name='local_venue_id') AS present")).rows[0].present;
   if(historical)await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,local_venue_id,environment) VALUES($1,$2,$3,$1,'test')",[venue,organisation,business]);
   else await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,$4)",[venue,organisation,business,environment]);
  }
  stage='installation-insert';
  const insert="INSERT INTO installations(id,venue_id,public_key,lease_expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')";
  if(previous&&live){
   await pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[venue]);
   installation=(await transaction(pool,client=>switchPreparationVenue(client,{accountId:account,venueId:venue,sourceInstallationId:previous.installation,publicKey},async()=>{}))).installationId;
   await pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[installation]);
  }else if(previous)await transaction(pool,async client=>{
   await client.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1',[previous.installation,installation]);
   await client.query(insert,[installation,venue,publicKey]);
  });
  else await pool.query(insert,[installation,venue,publicKey]);
  stage='session-create';
  const session=await transaction(pool,c=>createSession(c,account));
  stage='grant-approve';
  const managementOrigin='https://manage.example.test';
  const grant=approval?await new approval.RelayGrantStore(pool,grants).approve(session.token,session.csrfToken,{installationId:installation,expectedRevision:0,consent:true,consentVersion:'local-v1',managementOrigin,expiresAt:new Date(Date.now()+3600000).toISOString()}):
   {id:installation,revision:1,venueId:venue};
  if(!approval)await transaction(pool,client=>client.query('UPDATE installations SET management_origin=$2 WHERE id=$1',[installation,managementOrigin]));
  stage='lease-build';
  const issuedAt=Date.now();
  const leaseInput={origin:'http://localhost',leaseId:randomUUID(),installationId:installation,venueId:venue,environment,publicKey,issuedAt,expiresAt:issuedAt+3600000};
  const lease=issuer.issue(leaseInput);
  function proof(action:'email-submit'|'email-status'|'email-cancel'|'configuration',body:any,overrides:{issuedAt?:number;leaseExpiresAt?:number}={}){
   const payload=encodeMachine({origin:'http://localhost',action,installationId:installation,operationId:action==='email-submit'?body.messageId:randomUUID(),issuedAt:overrides.issuedAt??Date.now(),lease:JSON.stringify(overrides.leaseExpiresAt?issuer.issue({...leaseInput,expiresAt:overrides.leaseExpiresAt}):lease),body:JSON.stringify(body)});
   return {payload:payload.toString('base64url'),signature:sign(null,payload,key.privateKey).toString('base64url')};
  }
  async function submit(change:Record<string,unknown>={}){
   const body:any={version:1,messageId:randomUUID(),grantId:grant.id,grantRevision:1,class:'password_reset',recipient:`${randomUUID()}@example.test`,displayName:'Ana & Bea',locale:'es-ES',timeZone:'Europe/Madrid',expiresAt:new Date(Date.now()+1800000).toISOString(),...(approval?{token:randomBytes(32).toString('base64url')}:{code:'123456'}),...change};
   if(body.version===2){delete body.token;delete body.code;}
   if(body.class==='email_change'){delete body.token;body.code='123456';body.codeExpiresAt=new Date(Date.now()+600000).toISOString();}
   await messages.execute('email-submit',proof('email-submit',body));return body;
  }
  return {account,organisation,installation,grant,session,submit,proof,async cancel(messageId:string){return messages.execute('email-cancel',proof('email-cancel',{version:1,messageId}));}};
  }catch(error){reportSetupFailure(stage);throw error;}
 }
 return {schema,pool,issuer,config,relay,messages,venue,async row(id:string){const invariant=(await pool.query('SELECT (SELECT bytes FROM relay_queue_bytes WHERE singleton)::text AS tally,COALESCE(sum(COALESCE(octet_length(payload),0)),0)::text AS actual FROM relay_messages')).rows[0];assert.equal(invariant.tally,invariant.actual,'retained ciphertext byte invariant');return (await pool.query('SELECT * FROM relay_messages WHERE message_id=$1',[id])).rows[0];},close};
 }catch(error){
  reportSetupFailure(stage);
  try{await close();}catch(cleanup){throw new AggregateError([error,cleanup],'Relay fixture setup and cleanup failed',{cause:error});}
  throw error;
 }
}
