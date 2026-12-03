import {randomUUID} from 'node:crypto';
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
