import {randomBytes,randomUUID} from 'node:crypto';
import {RemoteAccessStore} from '../../src/placement.ts';
import type {Pool} from 'pg';
import {BillingStore,RegistrationStore,SignupStore} from '@waitron-cloud/registration';
import {database,signupVerification} from '../../../account-http/test/fixtures.ts';
export async function guestMenuFixture(existing?:Awaited<ReturnType<typeof database>>,environment='test'){
 const db=existing??await database(),email=`menu-${randomUUID()}@example.test`,password='A long synthetic menu password';
 const signup=new SignupStore(db.pool,db.outbox);await signup.request(email);
 const mail=await signupVerification(db,email);
 const owner=await signup.complete(mail.token,{password,organisationName:'Sol',legalBusinessName:'Sol SL',countryCode:'ES'});
 const installed=await registerGuestMenuInstallation(db.pool,owner,environment);
 return {db,email,password,owner,...installed};
}

export async function registerGuestMenuInstallation(pool:Pool,owner:{accountId:string;organisationId:string;legalBusinessId:string},environment:string,venueId=''){
 const store=new RegistrationStore(pool),input={operationId:randomUUID(),installationKey:randomUUID(),venueId,environment,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 await store.start(input);await store.approveCloud(input,owner.accountId);await store.approveLocal(input,randomUUID());
 return store.complete(input);
}

export async function startGuestMenuTrial(pool:Pool,{organisationId,legalBusinessId,venueId}:{organisationId:string;legalBusinessId:string;venueId:string}){
 const scope={organisationId,legalBusinessId};
 const billing=new BillingStore(pool),event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
 await billing.execute(scope,event(),{type:'ensure_business'});
 const {day}=(await pool.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day")).rows[0];
 await billing.transition(scope,event(),{type:'start_trial',venueId,level:'connected',on:day});
}

export async function publicMenuHost(pool:Pool,{venueId,installationId}:{venueId:string;installationId:string},hostname:string){
 const cell=randomUUID();
 await pool.query("INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint) VALUES($1,'ES','aws','test','menu.example.test',7,'fixture-key','gateway.example.test:51820')",[cell]);
 await pool.query("INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,'10.77.7.2','fixture-peer',443)",[venueId,installationId,cell]);
 await pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES($1,$2,'public',$1),('staff-'||$1,$2,'staff','staff-'||$1)",[hostname,venueId]);
}

export async function fillCell(db:Awaited<ReturnType<typeof database>>,cellId:string,count=64){
 const {owner}=await guestMenuFixture(db);
 const store=new RemoteAccessStore(db.pool);
 for(let i=0;i<count;i++){
  const venue=await registerGuestMenuInstallation(db.pool,owner,'test');
  await store.provision(venue.installationId,cellId,randomBytes(32).toString('base64'));
 }
}
