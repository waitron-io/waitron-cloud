import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {crypto as acmeCrypto} from 'acme-client';
import {SignupStore,RegistrationStore,InstallationStore,createLeaseIssuer,encodeMachine,type MachineAction,type SignedEnvelope} from '@waitron-cloud/registration';
import {database} from '../../account-http/test/fixtures.ts';
import {createAccountApp} from '../../account-http/src/app.ts';
import {connectedVenue} from '../../translation/test/fixtures.ts';
import {RemoteAccessStore,type Placement} from '../src/placement.ts';
export async function staffExchangeFixture(staffCertificates=true){
 const db=await database(),origin='https://cloud.example.test',issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 const options={staffCertificates,pool:db.pool,outbox:db.outbox,leaseIssuer:issuer,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]}};
 const app=createAccountApp(options);
 const store=new RemoteAccessStore(db.pool),cellId=randomUUID();
 await store.createCell({id:cellId,country:'ES',provider:'aws',environment:'test',suffix:'exchange.example.test',subnet:52,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.example.test:51820'});
 async function venue(){
  const email=`certificate-${randomUUID()}@example.test`,signup=new SignupStore(db.pool,db.outbox);await signup.request(email);
  const mail=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='verification' ORDER BY created_at DESC LIMIT 1")).rows[0]);assert('token' in mail);
  const owner=await signup.complete(mail.token,{password:'A long enough test password',organisationName:'Cafe Sol',legalBusinessName:'Cafe Sol SL',countryCode:'ES'});
  const key=generateKeyPairSync('ed25519'),binding={operationId:randomUUID(),installationKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
  const registrations=new RegistrationStore(db.pool);await registrations.start(binding);await registrations.approveCloud(binding,owner.accountId);await registrations.approveLocal(binding,randomUUID());const installation=await registrations.complete(binding);
  const placement=await store.provision(installation.installationId,cellId,randomBytes(32).toString('base64'));
  function proof(action:string,body:unknown={},operationId=randomUUID(),lease?:SignedEnvelope,target=installation.installationId){const payload=encodeMachine({origin,action:action as MachineAction,installationId:target,operationId,issuedAt:Date.now(),lease:lease?JSON.stringify(lease):'',body:JSON.stringify(body)});return {payload:payload.toString('base64url'),signature:sign(null,payload,key.privateKey).toString('base64url')};}
  const lifecycle=await new InstallationStore(db.pool,issuer,origin).execute('renew',proof('renew'));
  const [privateKey,csr]=await acmeCrypto.createCsr({commonName:placement.staffHostname,altNames:[placement.staffHostname]});
  const body={version:1,hostname:placement.staffHostname,revision:lifecycle.revision,csr:csr.toString(),previousRequestId:null as string|null};
  return {...installation,placement,body,privateKey:privateKey.toString(),lease:lifecycle.lease!,proof};
 }
 async function request(action:string,envelope:unknown,headers:Record<string,string>={},target=app){return target.request(origin+'/api/installations/'+action,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(envelope)},{incoming:{socket:{remoteAddress:'192.0.2.1'}}} as never);}
 async function productionCell(){
  const id=randomUUID();
  await store.createCell({id,country:'ES',provider:'aws',environment:'production',suffix:'pilot.example.test',subnet:53,
   publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.example.test:51820'});
  return id;
 }
 async function productionVenue(){
  const box=await connectedVenue(db,issuer,origin);
  await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[box.venueId]);
  function proof(action:string,body:unknown,operationId=randomUUID()){
   const now=Date.now();
   const lease=issuer.issue({origin,leaseId:randomUUID(),installationId:box.installationId,venueId:box.venueId,
    environment:'production',publicKey:box.installationKey,issuedAt:now,expiresAt:now+60000});
   return box.proof(action,body,operationId,lease);
  }
  return {...box,proof};
 }
 function pilotApp(venueId:string,cellId:string,enabled=staffCertificates){
  return createAccountApp({...options,staffCertificates:enabled,productionGuestMenuVenueId:venueId,
   tunnelProvision:{mode:'production',venueId,cellId}});
 }
 async function placePilot(box:Awaited<ReturnType<typeof productionVenue>>,target:typeof app){
  const reply=await request('tunnel-provision',box.proof('tunnel-provision',{peerPublicKey:randomBytes(32).toString('base64')}),{},target);
  assert.equal(reply.status,200,await reply.clone().text());
  const view=await reply.json(),placement:Placement=view.services.find((service:{service:string})=>service.service==='remote_access').configuration;
  const hostname=placement.staffHostname;
  const [,csr]=await acmeCrypto.createCsr({commonName:hostname,altNames:[hostname]});
  return {placement,body:{version:1,hostname,revision:view.revision,csr:csr.toString(),previousRequestId:null}};
 }
 return {db,app,origin,issuer,store,venue,request,productionCell,productionVenue,pilotApp,placePilot,close:()=>db.close()};
}
