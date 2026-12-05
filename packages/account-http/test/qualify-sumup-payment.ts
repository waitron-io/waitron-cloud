import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {database} from './fixtures.ts';
import {seedSandboxCharge} from './fixtures/billing-sandbox-charge.ts';
import {createSumupSandboxPaymentClient,createTestBillingMethodClient} from '../src/billing-method-providers.ts';
import {chargeSumupSandbox} from '../src/billing-sandbox-payment.ts';

let stage='input';
async function qualify(){
 const {TEST_DATABASE_URL,SUMUP_SANDBOX_API_KEY,SUMUP_SANDBOX_MERCHANT_CODE,SUMUP_SANDBOX_CUSTOMER_ID,SUMUP_SANDBOX_SETUP_CHECKOUT_ID}=process.env;
 const dbUrl=new URL(TEST_DATABASE_URL??'');
 const setupId=SUMUP_SANDBOX_CUSTOMER_ID?.match(/^cloud-test-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/)?.[1];
 if(dbUrl.protocol!=='postgres:'||dbUrl.hostname!=='127.0.0.1'||dbUrl.pathname!=='/cloud_test'||!dbUrl.port||dbUrl.search
  ||!SUMUP_SANDBOX_API_KEY||!SUMUP_SANDBOX_MERCHANT_CODE||!SUMUP_SANDBOX_CUSTOMER_ID||!setupId||!SUMUP_SANDBOX_SETUP_CHECKOUT_ID)
  throw new Error('invalid sandbox qualification input');
 const providerAccountId='sumup-sandbox:'+SUMUP_SANDBOX_MERCHANT_CODE,methodId=randomUUID();
 stage='saved_card';
 const method=await createTestBillingMethodClient({sumupKey:SUMUP_SANDBOX_API_KEY,stripeKey:'sk_test_unused',portalOrigin:'http://localhost'}).verify({
  id:setupId,kind:'card',providerAccountId,customerId:SUMUP_SANDBOX_CUSTOMER_ID,providerReference:SUMUP_SANDBOX_SETUP_CHECKOUT_ID,
  ownerId:randomUUID(),organisationId:randomUUID(),legalBusinessId:randomUUID(),methodId,createdAt:new Date().toISOString(),sessionId:null,securityRevision:null,
 });
 if(method.state!=='verified')throw new Error('sandbox card unavailable');
 stage='database';
 const db=await database();
 try{
  const f=await seedSandboxCharge(db.pool,{id:methodId,kind:'card',provider:'sumup',providerAccountId,customerId:SUMUP_SANDBOX_CUSTOMER_ID,
   methodId:method.methodId,mandateId:null});
  const input={pool:db.pool,client:createSumupSandboxPaymentClient({sumupKey:SUMUP_SANDBOX_API_KEY}),scope:f.scope,chargeId:f.chargeId,requestKey:f.requestKey};
  const frozen=await f.store.charge(f.scope,f.chargeId);
  if(frozen.totals.grossCents!==1210||frozen.price.currency!=='EUR')throw new Error('unexpected sandbox amount');
  stage='payment';
  let payment=await chargeSumupSandbox(input);
  for(let read=0;read<3&&payment.state==='pending';read++){
   await delay(1000);
   payment=await chargeSumupSandbox(input);
  }
  stage='readback';
  const attempts=await f.attempts(),paid=await f.paid(),[period]=paid;
  if(payment.state!=='succeeded'||attempts.length!==1||paid.length!==1||period?.level!=='connected'
   ||period.chargeId!==f.chargeId||period.attemptId!==payment.attemptId||period.from!=='2026-11-01'||period.until!=='2026-12-01')
   throw new Error('sandbox payment did not yield its paid period');
  console.log(JSON.stringify({stage,checkoutState:'PAID',amount:frozen.totals.grossCents/100,currency:frozen.price.currency,attempts:attempts.length,paidPeriods:paid.length,level:period.level,from:period.from,until:period.until}));
 }finally{await db.close();}
}

try{await qualify();}catch{
 console.error(JSON.stringify({stage,result:'failed'}));
 process.exitCode=1;
}
