import type {BankStep} from './billing-bank-step.ts';
import {CreationRefused} from './billing-method-providers.ts';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {BillingError,BillingStore,readBillingVenue,transaction,type BillingEvent,type BillingScope,type PaymentView,type ProviderMethod} from '@waitron-cloud/registration';
import type {createSumupSandboxPaymentClient} from './billing-method-providers.ts';

const event=():BillingEvent=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}});

async function providerReply<T>(call:()=>Promise<T>):Promise<T|null>{
 try{return await call();}catch(error){
  if(error instanceof Error&&error.message==='billing_methods.provider_unavailable')return null;
  throw error;
 }
}

export async function chargeSumupSandbox({pool,client,scope,chargeId,requestKey}:{
 pool:Pool;client:ReturnType<typeof createSumupSandboxPaymentClient>;scope:BillingScope;chargeId:string;requestKey:string;
}):Promise<PaymentView>{
 const store=new BillingStore(pool);
 const charge=await store.charge(scope,chargeId);
 const args=[scope.organisationId,scope.legalBusinessId];
 const existing=async()=>(await store.payments(scope,chargeId)).find(payment=>payment.requestKey===requestKey);
 const open=(method:ProviderMethod,attemptId:string)=>client.open({method,attemptId,grossCents:charge.totals.grossCents,currency:charge.price.currency});
 const selected=await existing()?null:(await store.business(scope)).paymentMethod;
 const attemptId=randomUUID();
 // A failed merchant read must leave the request key available before any provider write is possible.
 const prepared=selected?.provider==='sumup'&&selected.kind==='card'?await open(selected,attemptId):null;
 let reserved:PaymentView|null=null;
 let reservationError:unknown;
 try{
  reserved=await transaction(pool,async db=>{
   // Lock the organisation first, as the billing store does. The business lock serializes reservations
   // across request keys and prevents a new venue joining during the test-only check.
   await db.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[scope.organisationId]);
   const business=(await db.query<{name:string|null;billing_address:string|null;tax_number:string|null}>(
    'SELECT name,billing_address,tax_number FROM legal_businesses WHERE organisation_id=$1 AND id=$2 FOR UPDATE',args)).rows[0];
   const venues=(await db.query<{all_test:boolean}>(`SELECT bool_and(environment='test') AS all_test
    FROM venues WHERE organisation_id=$1 AND legal_business_id=$2`,args)).rows[0];
   if(!business||!venues?.all_test)throw new Error('billing_sandbox.test_business_required');
   const active=await db.query(`SELECT id FROM billing_payment_attempts WHERE organisation_id=$1 AND legal_business_id=$2 AND charge_id=$3
    AND (request_key=$4 OR state='pending' OR succeeded_at IS NOT NULL)`,[...args,chargeId,requestKey]);
   if(active.rowCount)return null;
   if(!business.name?.trim()||!business.billing_address?.trim()||!business.tax_number?.trim())
    throw new Error('billing_sandbox.tax_details_required');
   const method=(await db.query<{id:string}>(`SELECT m.id FROM billing_businesses b JOIN billing_payment_methods m
    ON (m.organisation_id,m.legal_business_id,m.id)=(b.organisation_id,b.legal_business_id,b.current_method_id)
    WHERE b.organisation_id=$1 AND b.legal_business_id=$2 AND m.provider='sumup' AND m.kind='card'`,args)).rows[0];
   if(!prepared||!method||method.id!==selected?.id)throw new Error('billing_sandbox.saved_card_required');
   const receipt=await store.executeOn(db,scope,event(),{type:'begin_attempt',chargeId,requestKey,methodId:method.id,attemptId});
   return receipt.value as PaymentView;
  });
 }catch(error){
  if(error instanceof Error&&error.message.startsWith('billing_sandbox.'))throw error;
  reservationError=error;
 }
 const attempt=reserved??await existing();
 if(!attempt)throw reservationError??new BillingError('billing_state_conflict');
 if(attempt.state!=='pending')return attempt;
 const checkout=reserved&&prepared?prepared:await open(attempt.method,attempt.attemptId);
 return runCheckout(store,scope,attempt,checkout,!!reserved,existing,async(payment,id,state)=>{
  const receipt=await store.execute(scope,event(),{type:'observe_payment',attemptId:payment.attemptId,providerPaymentId:id,state,expectedRevision:payment.revision});
  return receipt.value as PaymentView;
 }).catch(error=>{if(error instanceof CreationRefused)return attempt;throw error;});
}

type Checkout=Awaited<ReturnType<ReturnType<typeof createSumupSandboxPaymentClient>['open']>>;
async function runCheckout(store:BillingStore,scope:BillingScope,attempt:PaymentView,checkout:Checkout,reserved:boolean,
 existing:()=>Promise<PaymentView|undefined>,
 observe:(payment:PaymentView,id:string,state:'pending'|'succeeded'|'failed')=>Promise<PaymentView>,
 offer?:(step:BankStep)=>void){
 let id=attempt.providerPaymentId;
 if(reserved){
  const created=await providerReply(()=>checkout.create());
  if(created){
   id=created;
   let bound=false;
   try{
    attempt=await observe(attempt,created,'pending');
    bound=true;
   }catch(error){
    const latest=await existing();
    if(!latest)throw error;
    attempt=latest;
   }
   if(bound&&(await store.business(scope)).paymentMethod?.id===attempt.method.id){
    // Only the caller with both committed receipts may issue the processing request.
    const step=await providerReply(()=>checkout.process(created));
    if(step){
     if(step!==true)offer?.(step);
     return attempt;
    }
   }
  }
 }
 if(attempt.state!=='pending')return attempt;
 id??=await providerReply(()=>checkout.find());
 if(!id)return attempt;
 const checkoutId=id;
 const state=await providerReply(()=>checkout.read(checkoutId));
 if(!state||state==='pending')return attempt;
 if(typeof state==='object'||state==='unavailable'){offer?.(state);return attempt;}
 try{return await observe(attempt,id,state);}catch(error){
  if(!(error instanceof BillingError)||error.code!=='billing_state_conflict')throw error;
  const latest=await existing();
  if(!latest||latest.providerPaymentId!==id)throw error;
  return latest;
 }
}

export type FirstBill={scope:BillingScope;venueId:string;chargeId:string;attemptId:string};

export async function otherPayment(client:PoolClient,scope:BillingScope,venueId:string,today:string){
 const {rows}=await client.query<{state:'pending'|'succeeded';until:string|null}>(`SELECT a.state,p.until_date::text AS until FROM billing_payment_attempts a
  JOIN billing_charge_lines l USING(organisation_id,legal_business_id,charge_id)
  JOIN billing_charges c ON (c.organisation_id,c.legal_business_id,c.id)=(a.organisation_id,a.legal_business_id,a.charge_id)
  JOIN billing_venues b ON (b.organisation_id,b.legal_business_id,b.venue_id)=(l.organisation_id,l.legal_business_id,l.venue_id)
  LEFT JOIN billing_paid_periods p ON a.state='succeeded' AND p.organisation_id=a.organisation_id AND p.legal_business_id=a.legal_business_id
   AND p.venue_id=l.venue_id AND p.charge_id=a.charge_id AND p.level='connected' AND p.from_date<=$4 AND p.until_date>$4
  WHERE a.organisation_id=$1 AND a.legal_business_id=$2 AND l.venue_id<>$3 AND l.kind='connected_month'
   AND (a.state='pending' AND c.renewal_date<=$4 AND c.connected_until>$4 OR a.state='succeeded' AND b.level IN ('connected','hosted')
    AND NOT EXISTS(SELECT 1 FROM installations WHERE venue_id=b.venue_id AND superseded_by IS NULL AND portal_removed_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM data_lifecycles WHERE venue_id=b.venue_id AND state<>'active')
    AND p.until_date IS NOT NULL)
  ORDER BY (a.state='succeeded') DESC,p.until_date DESC LIMIT 1`,
  [scope.organisationId,scope.legalBusinessId,venueId,today]);
 return rows[0];
}

export async function collectFirstPayment(pool:Pool,methods:import('./billing-methods.ts').BillingMethodsOptions,
 bill:FirstBill,collect:boolean,steps:Map<string,BankStep>){
 const {scope,venueId,chargeId,attemptId}=bill,store=new BillingStore(pool);
 const existing=async()=>(await store.payments(scope,chargeId)).find(p=>p.attemptId===attemptId);
 const attempt=await existing();
 if(!attempt||attempt.state!=='pending')return;
 const charge=await store.charge(scope,chargeId);
 const input={method:attempt.method,attemptId,grossCents:charge.totals.grossCents,currency:charge.price.currency};
 if(attempt.method.provider==='sumup'){
  if(attempt.method.providerAccountId!==methods.sumupAccount||!methods.client.card)return;
  const checkout=await providerReply(()=>methods.client.card!(input));
  if(checkout)await runCheckout(store,scope,attempt,checkout,collect,existing,observe,step=>steps.set(attemptId,step)).catch(refused);
  return;
 }
 if(attempt.method.providerAccountId!==methods.stripeAccount||!methods.client.debit)return;
 const id=attempt.providerPaymentId;
 const reply=await providerReply(()=>methods.client.debit!(input,collect?'collect':id?'read':'find',id??undefined)).catch(refused);
 if(!reply||reply.state==='pending'&&id)return;
 try{await observe(attempt,reply.id,reply.state);}catch(error){
  if(!(error instanceof BillingError)||error.code!=='billing_state_conflict')throw error;
  const latest=await existing();
  if(latest?.providerPaymentId!==reply.id)throw error;
  if(latest.state==='pending'&&reply.state!=='pending')await observe(latest,reply.id,reply.state);
 }

 async function refused(error:unknown){
  if(!(error instanceof CreationRefused))throw error;
  await observe(attempt!,null,'failed');
 }
 async function observe(payment:PaymentView,providerPaymentId:string|null,state:'pending'|'succeeded'|'failed'){
  return transaction(pool,async client=>{
   const receipt=await store.executeOn(client,scope,event(),{type:'observe_payment',attemptId,providerPaymentId,
    state,expectedRevision:payment.revision});
   if(state==='pending'&&payment.method.kind==='card')return receipt.value as PaymentView;
   const venue=await readBillingVenue({client,scope},venueId);
   if(state==='failed'){
    await client.query('UPDATE billing_venues SET plan_chosen=false WHERE venue_id=$1 AND organisation_id=$2 AND legal_business_id=$3',[venueId,scope.organisationId,scope.legalBusinessId]);
    const trial=await client.query(`SELECT 1 FROM billing_trials WHERE venue_id=$1 AND organisation_id=$2 AND legal_business_id=$3
     AND level='connected' AND state='active' AND (clock_timestamp() AT TIME ZONE 'UTC')::date BETWEEN started_on AND ends_on-1`,
     [venueId,scope.organisationId,scope.legalBusinessId]);
    if(trial.rowCount){
     if(venue.level==='connected'&&venue.connectedFrom===charge.renewalDate)
      await store.executeOn(client,scope,event(),{type:'set_venue',venueId,expectedRevision:venue.revision,
       value:{level:'registered',connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
     return receipt.value as PaymentView;
    }
   }
   if(venue.level==='registered'&&!venue.lapsedOn){
    const active=await client.query(`SELECT 1 FROM venues v WHERE v.id=$1 AND v.environment='test'
     AND NOT EXISTS(SELECT 1 FROM data_lifecycles WHERE venue_id=$1 AND state<>'active')
     AND NOT EXISTS(SELECT 1 FROM installations WHERE venue_id=$1 AND superseded_by IS NULL AND portal_removed_at IS NOT NULL)
     FOR UPDATE`,[venueId]);
    if(active.rowCount)await store.executeOn(client,scope,state==='pending'?{...event(),key:'debit-service:'+attemptId}:event(),{type:'set_venue',venueId,expectedRevision:venue.revision,
     value:{level:'connected',connectedFrom:charge.renewalDate,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
   }
   if(state==='succeeded'){
    const waiting=await client.query(`SELECT b.venue_id,greatest(t.ends_on,(clock_timestamp() AT TIME ZONE 'UTC')::date)::text AS starts_on
     FROM billing_venues b LEFT JOIN billing_trials t
      ON (t.organisation_id,t.legal_business_id,t.venue_id)=(b.organisation_id,b.legal_business_id,b.venue_id)
       AND t.level='connected' AND t.state<>'converted'
     WHERE b.organisation_id=$1 AND b.legal_business_id=$2 AND b.venue_id<>$3 AND b.plan_chosen
      AND b.level='registered' AND (t.venue_id IS NOT NULL
       OR EXISTS(SELECT 1 FROM billing_paid_periods p WHERE p.venue_id=b.venue_id AND p.level='connected'))`,[scope.organisationId,scope.legalBusinessId,venueId]);
    for(const row of waiting.rows)if((await otherPayment(client,scope,row.venue_id,row.starts_on))?.state==='succeeded')
     await store.checkRestartOn(client,scope,row.venue_id,row.starts_on,'sibling');
   }
   if(state==='failed')await store.applyRenewalOn(client,scope,venueId,charge.renewalDate,0);
   return receipt.value as PaymentView;
  });
 }
}
