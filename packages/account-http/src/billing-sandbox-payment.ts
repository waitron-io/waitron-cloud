import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {BillingError,BillingStore,transaction,type BillingEvent,type BillingScope,type PaymentView,type ProviderMethod} from '@waitron-cloud/registration';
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
 let attempt=reserved??await existing();
 if(!attempt)throw reservationError??new BillingError('billing_state_conflict');
 if(attempt.state!=='pending')return attempt;
 const checkout=reserved&&prepared?prepared:await open(attempt.method,attempt.attemptId);
 const observe=async(payment:PaymentView,id:string,state:'pending'|'succeeded'|'failed')=>{
  const receipt=await store.execute(scope,event(),{type:'observe_payment',attemptId:payment.attemptId,providerPaymentId:id,state,expectedRevision:payment.revision});
  return receipt.value as PaymentView;
 };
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
    if(await providerReply(()=>checkout.process(created)))return attempt;
   }
  }
 }
 if(attempt.state!=='pending')return attempt;
 id??=await providerReply(()=>checkout.find());
 if(!id)return attempt;
 const checkoutId=id;
 const state=await providerReply(()=>checkout.read(checkoutId));
 if(!state||state==='pending')return attempt;
 try{return await observe(attempt,id,state);}catch(error){
  if(!(error instanceof BillingError)||error.code!=='billing_state_conflict')throw error;
  const latest=await existing();
  if(!latest||latest.providerPaymentId!==id)throw error;
  return latest;
 }
}
