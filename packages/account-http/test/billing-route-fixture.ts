import {randomUUID} from 'node:crypto';
import {before,after} from 'node:test';
import type {Pool} from 'pg';
import type {HttpBindings} from '@hono/node-server';
import {prepareConnectionProof} from '../../registration/test/fixtures/action-proof.ts';
import {createSession,type SessionCredentials} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import {database} from '../../translation/test/fixtures.ts';
import {createAccountApp} from '../src/app.ts';
import type {MethodSetup} from '../src/billing-method-binding.ts';
import type {StartedMethod,MethodVerification} from '../src/billing-method-providers.ts';

const origin='https://cloud.example.test',start='/api/account/billing/method/start',verify='/api/account/billing/method/verify';
let db:Awaited<ReturnType<typeof database>>,addresses=0;
before(async()=>{db=await database();});after(async()=>db?.close());
async function owner(){
 const accountId=randomUUID(),organisationId=randomUUID(),legalBusinessId=randomUUID(),venueId=randomUUID();
 const session=await transaction(db.pool,async client=>{
  await client.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);
  await client.query("INSERT INTO cloud_credentials(account_id,email,email_verified_at,password_hash) VALUES($1,$2,clock_timestamp(),'synthetic-password-hash')",[accountId,`methods-${accountId}@example.invalid`]);
  await client.query('INSERT INTO organisations(id) VALUES($1)',[organisationId]);
  await client.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[legalBusinessId,organisationId]);
  await client.query('INSERT INTO organisation_memberships(account_id,organisation_id,can_register_venues,is_owner) VALUES($1,$2,true,true)',[accountId,organisationId]);
  await client.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venueId,organisationId,legalBusinessId]);
  return createSession(client,accountId);
 });
 await prepareConnectionProof(db.pool,accountId,session.token);
 return {accountId,organisationId,legalBusinessId,venueId,session};
}
function provider(){
 const calls:MethodSetup[]=[];
 const cards:string[]=[];
 let cardState:'pending'|'failed'|'succeeded'='pending';
 const debits:string[]=[];
 let reply:'lost'|'pending'|'failed'|'succeeded'='lost';
 let pause:undefined|(()=>Promise<void>),result:MethodVerification|undefined;
 return {cards,setCard:(state:typeof cardState)=>{cardState=state;},debits,setDebit:(state:typeof reply)=>{reply=state;},calls,setPause:(fn:()=>Promise<void>)=>{pause=fn;},setResult:(value:MethodVerification)=>{result=value;},client:{
  async card({attemptId,grossCents}:{attemptId:string;grossCents:number}){
   cards.push('open '+grossCents);
   return {
    async create(){cards.push('create');return attemptId;},
    async process(){cards.push('process');return false;},
    async read(){cards.push('read');return cardState;},
    async find(){cards.push('find');return attemptId;},
   };
  },
  async debit(input:{attemptId:string},action:string,id?:string){
   debits.push(action);await pause?.();
   if(reply==='lost')throw new Error('billing_methods.provider_unavailable');
   return {id:id??'pi_'+input.attemptId,state:reply};
  },
  async start(setup:MethodSetup,authorize?:()=>Promise<void>):Promise<StartedMethod>{
   await authorize?.();calls.push(setup);await pause?.();
   return {customerId:'customer_'+setup.id,providerReference:'checkout_'+setup.id,presentation:setup.kind==='card'?{checkoutId:'checkout_'+setup.id}:{url:'https://checkout.stripe.com/c/pay/test'}};
  },
  async verify(setup:MethodSetup,authorize?:()=>Promise<void>):Promise<MethodVerification>{
   await authorize?.();calls.push(setup);await pause?.();return result??{state:'verified',methodId:'token_'+setup.id,mandateId:setup.kind==='card'?null:'mandate_'+setup.id};
  },
 }};
}
function app(f:Awaited<ReturnType<typeof owner>>,p=provider(),enabled=true,pool:Pool=db.pool,stripeAccount='stripe-test:acct_synthetic',client:import('../src/billing-methods.ts').BillingMethodsOptions['client']=p.client){
 return createAccountApp({pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
  planMode:'test-venue-levels',billingAccount:{accountIds:[f.accountId]},...(enabled?{billingMethods:{stripeAccount,sumupAccount:'sumup-sandbox:MSYNTHETIC',client}}:{})});
}
function request(target:ReturnType<typeof app>,session:SessionCredentials,path:string,body:unknown,headers:Record<string,string>={}){
 return target.request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken,...headers},body:JSON.stringify(body)},
  {incoming:{socket:{remoteAddress:`192.0.${Math.floor(++addresses/250)}.${addresses%250+1}`}}} as HttpBindings);
}
export {db,origin,start,verify,owner,provider,app,request};
