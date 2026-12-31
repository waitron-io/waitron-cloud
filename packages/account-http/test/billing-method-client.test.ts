import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {test,type TestContext} from 'node:test';
import * as clients from '../src/billing-method-providers.ts';

const intent={id:'11111111-1111-4111-8111-111111111111',ownerId:'22222222-2222-4222-8222-222222222222',
 organisationId:'33333333-3333-4333-8333-333333333333',legalBusinessId:'44444444-4444-4444-8444-444444444444',
 methodId:'55555555-5555-4555-8555-555555555555',createdAt:'2026-11-07T00:00:00.000Z',customerId:null,providerReference:null,sessionId:null,securityRevision:null};
const stripe={...intent,kind:'direct_debit' as const,providerAccountId:'stripe-test:acct_synthetic'};
const sumup={...intent,kind:'card' as const,providerAccountId:'sumup-sandbox:MSYNTHETIC'};

async function fixture(t:TestContext,change?:(path:string,value:Record<string,any>)=>unknown){
 const requests:{method:string;path:string;body:Record<string,unknown>;authorization:string}[]=[];
 const replies:Record<string,unknown>={
  '/v1/account':{id:'acct_synthetic'},'/v1/balance':{livemode:false},
  '/v1/customers':{id:'cus_synthetic',livemode:false},
  '/v1/checkout/sessions':{id:'cs_test_synthetic',livemode:false,mode:'setup',status:'open',customer:'cus_synthetic',url:'https://checkout.stripe.com/c/pay/cs_test_synthetic'},
  '/v1/checkout/sessions/cs_test_synthetic':{id:'cs_test_synthetic',livemode:false,mode:'setup',status:'complete',customer:'cus_synthetic',setup_intent:'seti_synthetic'},
  '/v1/setup_intents/seti_synthetic':{id:'seti_synthetic',livemode:false,status:'succeeded',customer:'cus_synthetic',payment_method:'pm_synthetic',mandate:'mandate_synthetic'},
  '/v1/payment_methods/pm_synthetic':{id:'pm_synthetic',livemode:false,type:'sepa_debit',customer:'cus_synthetic'},
  '/v1/mandates/mandate_synthetic':{id:'mandate_synthetic',livemode:false,status:'active',payment_method:'pm_synthetic'},
  '/v0.1/me':{merchant_profile:{merchant_code:'MSYNTHETIC',extdev:true}},
  '/v0.1/customers':{customer_id:'cloud-test-'+intent.id},
  '/v0.1/checkouts':{id:'checkout_synthetic',status:'PENDING',amount:0,currency:'EUR',merchant_code:'MSYNTHETIC',customer_id:'cloud-test-'+intent.id,purpose:'SETUP_RECURRING_PAYMENT'},
  '/v0.1/checkouts/checkout_synthetic':{id:'checkout_synthetic',status:'PAID',merchant_code:'MSYNTHETIC',customer_id:'cloud-test-'+intent.id,purpose:'SETUP_RECURRING_PAYMENT',payment_instrument:{token:'token_synthetic'}},
  ['/v0.1/customers/cloud-test-'+intent.id+'/payment-instruments']:[{type:'card',active:true,token:'token_synthetic'}],
 };
 const server=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const raw=Buffer.concat(chunks).toString(),path=req.url!;
  const body=raw?(req.headers['content-type']==='application/json'?JSON.parse(raw):Object.fromEntries(new URLSearchParams(raw))):{};
  requests.push({method:req.method!,path,body,authorization:req.headers.authorization??''});
  const value=change?change(path,structuredClone(replies[path]) as Record<string,any>):replies[path];
  res.setHeader('content-type','application/json');
  if(value===undefined){res.statusCode=500;res.end('{"error":"synthetic provider secret"}');}
  else res.end(JSON.stringify(value));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
 const port=(server.address() as {port:number}).port;
 const fetcher:typeof fetch=(url,init)=>{
  const target=new URL(String(url));
  assert.ok(['api.stripe.com','api.sumup.com'].includes(target.hostname));
  assert.equal(target.protocol,'https:');assert.equal(init?.redirect,'error');assert.ok(init?.signal);
  return fetch('http://127.0.0.1:'+port+target.pathname+target.search,init);
 };
 function make(overrides:Record<string,unknown>={}){
  assert.equal(typeof clients.createTestBillingMethodClient,'function','missing outbound test method client');
  return clients.createTestBillingMethodClient({stripeKey:'sk_test_synthetic',sumupKey:'synthetic-sandbox-key',portalOrigin:'http://localhost:3000',fetcher,...overrides});
 }
 return {requests,make,fetcher};
}

test('Stripe setup creates a fresh synthetic customer and a SEPA-only hosted session returning to Billing',async t=>{
 const f=await fixture(t),client=f.make();
 assert.deepEqual(await client.start(stripe),{customerId:'cus_synthetic',providerReference:'cs_test_synthetic',presentation:{url:'https://checkout.stripe.com/c/pay/cs_test_synthetic'}});
 assert.deepEqual(f.requests.map(r=>r.method+' '+r.path),['GET /v1/account','GET /v1/balance','POST /v1/customers','POST /v1/checkout/sessions']);
 assert.deepEqual(f.requests[2]!.body,{name:'Synthetic Cloud billing',email:'billing-test@example.invalid'});
 assert.deepEqual(f.requests[3]!.body,{mode:'setup',currency:'eur',customer:'cus_synthetic','payment_method_types[]':'sepa_debit',success_url:'http://localhost:3000/account/billing',cancel_url:'http://localhost:3000/account/billing'});
 assert.ok(f.requests.every(r=>r.authorization==='Bearer sk_test_synthetic'));
});

test('SumUp setup creates a fresh synthetic customer and zero-value recurring sandbox checkout',async t=>{
 const f=await fixture(t),client=f.make();
 assert.deepEqual(await client.start(sumup),{customerId:'cloud-test-'+intent.id,providerReference:'checkout_synthetic',presentation:{checkoutId:'checkout_synthetic'}});
 assert.deepEqual(f.requests.map(r=>r.method+' '+r.path),['GET /v0.1/me','POST /v0.1/customers','POST /v0.1/checkouts']);
 assert.deepEqual(f.requests[1]!.body,{customer_id:'cloud-test-'+intent.id,personal_details:{first_name:'Synthetic',last_name:'Cloud billing',email:'billing-test@example.invalid'}});
 assert.deepEqual(f.requests[2]!.body,{checkout_reference:intent.id,amount:0,currency:'EUR',merchant_code:'MSYNTHETIC',description:'Synthetic Cloud card setup',customer_id:'cloud-test-'+intent.id,purpose:'SETUP_RECURRING_PAYMENT'});
 assert.ok(f.requests.every(r=>r.authorization==='Bearer synthetic-sandbox-key'));
});

test('verification reads only the saved provider references and qualifies both methods',async t=>{
 const f=await fixture(t),client=f.make();
 assert.deepEqual(await client.verify({...stripe,customerId:'cus_synthetic',providerReference:'cs_test_synthetic'}),{state:'verified',methodId:'pm_synthetic',mandateId:'mandate_synthetic'});
 assert.deepEqual(await client.verify({...sumup,customerId:'cloud-test-'+intent.id,providerReference:'checkout_synthetic'}),{state:'verified',methodId:'token_synthetic',mandateId:null});
 assert.ok(f.requests.every(r=>r.method==='GET'));
 assert.deepEqual(f.requests.map(r=>r.path),['/v1/account','/v1/balance','/v1/checkout/sessions/cs_test_synthetic','/v1/setup_intents/seti_synthetic','/v1/payment_methods/pm_synthetic','/v1/mandates/mandate_synthetic','/v0.1/me','/v0.1/checkouts/checkout_synthetic','/v0.1/customers/cloud-test-'+intent.id+'/payment-instruments']);
});

for(const [path,patch,setup] of [
 ['/v1/account',{id:'acct_other'},stripe],['/v1/balance',{livemode:true},stripe],
 ['/v0.1/me',{merchant_profile:{merchant_code:'MOTHER',extdev:true}},sumup],
 ['/v0.1/me',{merchant_profile:{merchant_code:'MSYNTHETIC',extdev:false}},sumup],
] as const)test('provider preflight refuses writes for '+JSON.stringify(patch),async t=>{
 const f=await fixture(t,(p,v)=>p===path?patch:v);
 await assert.rejects(()=>f.make().start(setup),/billing_methods.provider_mismatch/);
 assert.ok(f.requests.every(r=>r.method==='GET'));
});

for(const url of ['http://checkout.stripe.com/c/test','https://checkout.stripe.com.evil.invalid/test','https://evil.invalid/','https://x@checkout.stripe.com/test','https://checkout.stripe.com:444/test'])
 test('Stripe refuses an unsafe presentation URL '+url,async t=>{
  const f=await fixture(t,(p,v)=>p==='/v1/checkout/sessions'?{...v,url}:v);
  await assert.rejects(()=>f.make().start(stripe),/billing_methods.provider_mismatch/);
 });

test('a live Stripe key is refused before dispatch',async t=>{
 const f=await fixture(t);
 assert.throws(()=>f.make({stripeKey:'sk_live_synthetic'}),/billing_methods.invalid_config/);
 assert.equal(f.requests.length,0);
});

test('uncertain provider writes are not retried and response errors expose no provider content',async t=>{
 const f=await fixture(t,(p,v)=>p==='/v1/customers'?undefined:v);
 await assert.rejects(()=>f.make().start(stripe),error=>error instanceof Error&&error.message==='billing_methods.provider_unavailable');
 assert.equal(f.requests.filter(r=>r.method==='POST').length,1);
});

test('provider credentials are snapshotted before an external configuration object changes',async t=>{
 const f=await fixture(t),config={stripeKey:'sk_test_synthetic',sumupKey:'synthetic-sandbox-key',portalOrigin:'http://localhost:3000',fetcher:f.fetcher};
 const client=clients.createTestBillingMethodClient(config);config.stripeKey='sk_live_replaced';config.sumupKey='replaced';
 await client.start(stripe);await client.start(sumup);
 assert.ok(f.requests.filter(r=>r.path.startsWith('/v1/')).every(r=>r.authorization==='Bearer sk_test_synthetic'));
 assert.ok(f.requests.filter(r=>r.path.startsWith('/v0.1/')).every(r=>r.authorization==='Bearer synthetic-sandbox-key'));
});

for(const [path,patch,setup] of [
 ['/v1/customers',{livemode:true},stripe],['/v1/customers',{id:''},stripe],
 ['/v1/checkout/sessions',{livemode:true},stripe],['/v1/checkout/sessions',{mode:'payment'},stripe],
 ['/v1/checkout/sessions',{customer:'cus_other'},stripe],['/v1/checkout/sessions',{id:'bad\n'},stripe],
 ['/v0.1/customers',{customer_id:'another-customer'},sumup],['/v0.1/checkouts',{merchant_code:'MOTHER'},sumup],
 ['/v0.1/checkouts',{amount:1},sumup],['/v0.1/checkouts',{currency:'USD'},sumup],
 ['/v0.1/checkouts',{customer_id:'another-customer'},sumup],['/v0.1/checkouts',{purpose:'CHECKOUT'},sumup],
] as const)test('setup response correlation refuses '+path+' '+JSON.stringify(patch),async t=>{
 const f=await fixture(t,(p,v)=>p===path?{...v,...patch}:v);
 await assert.rejects(()=>f.make().start(setup),/billing_methods.provider_mismatch/);
});

test('bound or wrong-kind setup is refused before any provider request',async t=>{
 const f=await fixture(t),client=f.make();
 for(const setup of [{...stripe,customerId:'cus_saved'},{...sumup,providerReference:'checkout_saved'},{...stripe,kind:'card' as const}])
  await assert.rejects(()=>client.start(setup),/billing_methods.provider_mismatch/);
 assert.equal(f.requests.length,0);
});

for(const [path,status,expected] of [
 ['/v1/checkout/sessions/cs_test_synthetic','open','pending'],['/v1/checkout/sessions/cs_test_synthetic','expired','failed'],
 ['/v1/setup_intents/seti_synthetic','requires_action','pending'],['/v1/setup_intents/seti_synthetic','canceled','failed'],
] as const)test('Stripe '+status+' returns '+expected+' without reading an absent next object',async t=>{
 const f=await fixture(t,(p,v)=>p===path?{...v,status,...(path.includes('/checkout/')?{setup_intent:null}:{payment_method:null,mandate:null})}:v);
 assert.deepEqual(await f.make().verify({...stripe,customerId:'cus_synthetic',providerReference:'cs_test_synthetic'}),{state:expected});
 assert.equal(f.requests.at(-1)!.path,path);
});

for(const status of ['PENDING','FAILED','EXPIRED'])test('SumUp '+status+' needs no saved instrument read',async t=>{
 const f=await fixture(t,(p,v)=>p==='/v0.1/checkouts/checkout_synthetic'?{...v,status,payment_instrument:null}:v);
 assert.deepEqual(await f.make().verify({...sumup,customerId:'cloud-test-'+intent.id,providerReference:'checkout_synthetic'}),{state:status==='PENDING'?'pending':'failed'});
 assert.equal(f.requests.at(-1)!.path,'/v0.1/checkouts/checkout_synthetic');
});

test('provider response size is bounded without exposing its content',async t=>{
 const f=await fixture(t,(p,v)=>p==='/v1/account'?{...v,secret:'x'.repeat(65536)}:v);
 await assert.rejects(()=>f.make().start(stripe),error=>error instanceof Error&&error.message==='billing_methods.provider_unavailable');
 assert.equal(f.requests.length,1);
});

test('each provider request checks current authority before dispatching the next write',async t=>{
 const f=await fixture(t);let authorizations=0;
 await assert.rejects(()=>f.make().start(stripe,async()=>{if(++authorizations===4)throw new Error('permission_denied');}),/permission_denied/);
 assert.deepEqual(f.requests.map(r=>r.method+' '+r.path),['GET /v1/account','GET /v1/balance','POST /v1/customers']);
});

const savedPayment={
 method:{kind:'card',provider:'sumup',providerAccountId:sumup.providerAccountId,customerId:'cloud-test-customer',methodId:'token_saved'} as const,
 attemptId:intent.id,grossCents:1210,currency:'EUR' as const,
};
const paymentPath='/v0.1/checkouts/checkout_payment';
const pendingCheckout={id:'checkout_payment',checkout_reference:intent.id,amount:12.10,currency:'EUR',
 merchant_code:'MSYNTHETIC',customer_id:'cloud-test-customer',status:'PENDING'};

function paymentClient(f:Awaited<ReturnType<typeof fixture>>){
 assert.equal(typeof clients.createSumupSandboxPaymentClient,'function','missing saved-card payment client');
 return clients.createSumupSandboxPaymentClient({sumupKey:'synthetic-sandbox-key',fetcher:f.fetcher});
}

test('SumUp payment creates a frozen EUR checkout, processes the saved token and reads the result',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v0.1/checkouts'?pendingCheckout:path===paymentPath?{...pendingCheckout,status:'PAID'}:value);
 const checkout=await paymentClient(f).open(savedPayment);
 const id=await checkout.create();
 assert.equal(id,'checkout_payment');
 assert.equal(await checkout.process(id),false);
 assert.equal(await checkout.read(id),'succeeded');
 assert.deepEqual(f.requests.map(({method,path})=>method+' '+path),['GET /v0.1/me','POST /v0.1/checkouts','PUT '+paymentPath,'GET '+paymentPath]);
 assert.deepEqual(f.requests[1]!.body,{checkout_reference:intent.id,amount:12.10,currency:'EUR',merchant_code:'MSYNTHETIC',
  description:'Synthetic Cloud billing',customer_id:'cloud-test-customer'});
 assert.deepEqual(f.requests[2]!.body,{payment_type:'card',token:'token_saved',customer_id:'cloud-test-customer'});
});

test('Start sends the customer charge back to Billing after bank confirmation',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v0.1/checkouts'||path===paymentPath?pendingCheckout:value);
 const client=await f.make().prepare(savedPayment.method);
 const checkout=await client.card(savedPayment);
 await checkout.process(await checkout.create());
 assert.deepEqual(f.requests.slice(1).map(r=>[r.method,r.path,r.body]),[
  ['POST','/v0.1/checkouts',{checkout_reference:intent.id,amount:12.10,currency:'EUR',merchant_code:'MSYNTHETIC',
   description:'Synthetic Cloud billing',customer_id:'cloud-test-customer',redirect_url:'http://localhost:3000/account/billing/bank-return'}],
  ['PUT',paymentPath,{payment_type:'card',token:'token_saved',customer_id:'cloud-test-customer',credentials_on_file:{initiator:'customer'}}],
 ]);
});

test('a SumUp credential for a live merchant cannot create or process a payment',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v0.1/me'?{merchant_profile:{merchant_code:'MSYNTHETIC',extdev:false}}:value);
 await assert.rejects(async()=>paymentClient(f).open(savedPayment),/billing_methods.provider_mismatch/);
 assert.deepEqual(f.requests.map(({method,path})=>method+' '+path),['GET /v0.1/me']);
});

for(const fields of [{id:'other'},{checkout_reference:'other'},{merchant_code:'MOTHER'},{amount:12.11},{currency:'USD'},{customer_id:'other'}])
 test('a paid checkout cannot confirm a mismatched '+Object.keys(fields)[0],async t=>{
  const f=await fixture(t,(path,value)=>path===paymentPath?{...pendingCheckout,status:'PAID',...fields}:value);
  const checkout=await paymentClient(f).open(savedPayment);
  await assert.rejects(()=>checkout.read('checkout_payment'),/billing_methods.provider_mismatch/);
 });

test('recovery requires a unique exact reference and a separate read by ID',async t=>{
 const f=await fixture(t,(path,value)=>path.includes('?checkout_reference=')?
  [{...pendingCheckout,checkout_reference:'other'},{...pendingCheckout,status:'PAID'}]:path===paymentPath?{...pendingCheckout,status:'PENDING'}:value);
 const checkout=await paymentClient(f).open(savedPayment);
 assert.equal(await checkout.find(),'checkout_payment');
 assert.equal(await checkout.read('checkout_payment'),'pending');
 assert.ok(f.requests.every(({method})=>method==='GET'));
});

test('payer action cannot be treated as a finished SumUp payment',async t=>{
 const f=await fixture(t,(path,value)=>path===paymentPath?{...pendingCheckout,next_step:{mechanism:'iframe',url:'https://example.invalid'}}:value);
 const checkout=await paymentClient(f).open(savedPayment);
 assert.equal(await checkout.process('checkout_payment'),true);
 assert.equal(await checkout.read('checkout_payment'),'pending');
});

test('SumUp refuses to bind a checkout created for a different amount',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v0.1/checkouts'?{...pendingCheckout,amount:12.11}:value);
 const checkout=await paymentClient(f).open(savedPayment);
 await assert.rejects(()=>checkout.create(),/billing_methods.provider_mismatch/);
});

test('two SumUp checkouts with the same reference leave the attempt unresolved',async t=>{
 const f=await fixture(t,(path,value)=>path.includes('?checkout_reference=')?
  [pendingCheckout,{...pendingCheckout,id:'another_checkout'}]:value);
 const checkout=await paymentClient(f).open(savedPayment);
 assert.equal(await checkout.find(),null);
 assert.ok(f.requests.every(({method})=>method==='GET'));
});

for(const status of ['FAILED','EXPIRED'])test('a matching '+status+' checkout reports failure',async t=>{
 const f=await fixture(t,(path,value)=>path===paymentPath?{...pendingCheckout,status}:value);
 const checkout=await paymentClient(f).open(savedPayment);
 assert.equal(await checkout.read('checkout_payment'),'failed');
});

test('a newly created SumUp checkout must still be pending before it can be bound',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v0.1/checkouts'?{...pendingCheckout,status:'PAID'}:value);
 const checkout=await paymentClient(f).open(savedPayment);
 await assert.rejects(()=>checkout.create(),/billing_methods.provider_mismatch/);
});

test('a non-SumUp saved method cannot start a sandbox checkout',async t=>{
 const f=await fixture(t);
 const method={...savedPayment.method,provider:'stripe' as const};
 await assert.rejects(()=>paymentClient(f).open({...savedPayment,method}),/billing_methods.provider_mismatch/);
 assert.equal(f.requests.length,0);
});

test('an unknown SumUp checkout status cannot be accepted',async t=>{
 const f=await fixture(t,(path,value)=>path===paymentPath?{...pendingCheckout,status:'UNKNOWN'}:value);
 const checkout=await paymentClient(f).open(savedPayment);
 await assert.rejects(()=>checkout.read('checkout_payment'),/billing_methods.provider_mismatch/);
});

test('verified methods return only four digits supplied by the matching instrument',async t=>{
 const f=await fixture(t,(path,value)=>{
  if(path.endsWith('/payment-instruments'))value[0].card={last_4_digits:'0123'};
  if(path.endsWith('/pm_synthetic'))value.sepa_debit={last4:'6094'};
  return value;
 });
 const client=f.make();
 assert.deepEqual(await client.verify({...stripe,customerId:'cus_synthetic',providerReference:'cs_test_synthetic'}),
  {state:'verified',methodId:'pm_synthetic',mandateId:'mandate_synthetic',lastFour:'6094'});
 assert.deepEqual(await client.verify({...sumup,customerId:'cloud-test-'+intent.id,providerReference:'checkout_synthetic'}),
  {state:'verified',methodId:'token_synthetic',mandateId:null,lastFour:'0123'});
});

test('discard an overlong provider value instead of returning it as the last four',async t=>{
 const f=await fixture(t,(path,value)=>{
  if(path.endsWith('/pm_synthetic'))value.sepa_debit={last4:'123456789'};
  return value;
 });
 assert.deepEqual(await f.make().verify({...stripe,customerId:'cus_synthetic',providerReference:'cs_test_synthetic'}),
  {state:'verified',methodId:'pm_synthetic',mandateId:'mandate_synthetic'});
});

const debit={attemptId:intent.id,grossCents:1210,currency:'EUR' as const,method:{
 kind:'direct_debit' as const,provider:'stripe' as const,providerAccountId:stripe.providerAccountId,
 customerId:'cus_synthetic',methodId:'pm_synthetic',mandateId:'mandate_synthetic'}};
const processing={id:'pi_synthetic',livemode:false,customer:'cus_synthetic',payment_method:'pm_synthetic',
 amount:1210,currency:'eur',metadata:{attempt:intent.id},status:'processing'};

test('a lost debit reply is recovered by reading the same attempt, without another collection',async t=>{
 const f=await fixture(t,(path,value)=>{
  if(path==='/v1/payment_intents')return undefined;
  if(path.startsWith('/v1/payment_intents?customer=cus_synthetic'))return {data:[
   {...processing,id:'pi_other',metadata:{attempt:'other'}},processing]};
  if(path==='/v1/payment_intents/pi_synthetic')return {...processing,status:'succeeded',amount_received:1210};
  return value;
 });
 const client=f.make();
 assert.equal(typeof client.debit,'function');
 await assert.rejects(client.debit(debit,'collect'),/provider_unavailable/);
 assert.deepEqual(await client.debit(debit,'find'),{id:'pi_synthetic',state:'pending'});
 assert.deepEqual(await client.debit(debit,'read','pi_synthetic'),{id:'pi_synthetic',state:'succeeded'});
 const writes=f.requests.filter(r=>r.method==='POST');
 assert.equal(writes.length,1);
 assert.equal(writes[0]!.path,'/v1/payment_intents');
 assert.deepEqual(writes[0]!.body,{amount:'1210',currency:'eur',customer:'cus_synthetic',payment_method:'pm_synthetic',
  mandate:'mandate_synthetic',confirm:'true',off_session:'true','payment_method_types[]':'sepa_debit','metadata[attempt]':intent.id});
});

test('a refused debit may have released its payment method',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v1/payment_intents/pi_synthetic'?
  {...processing,status:'requires_payment_method',payment_method:null,last_payment_error:{payment_method:{id:'pm_synthetic'}}}:value);
 assert.deepEqual(await f.make().debit(debit,'read','pi_synthetic'),{id:'pi_synthetic',state:'failed'});
});

test('a different account cannot collect and a mismatched reply cannot confirm a debit',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v1/account'?{id:'acct_other'}:value);
 await assert.rejects(f.make().debit(debit,'collect'),/provider_mismatch/);
 assert.equal(f.requests.some(r=>r.method==='POST'),false);
 let patch:object={};
 const reader=(await fixture(t,(path,value)=>path==='/v1/payment_intents/pi_synthetic'?
  {...processing,status:'succeeded',amount_received:1210,...patch}:value)).make();
 for(patch of [{livemode:true},{amount:1000},{amount_received:1000},{currency:'usd'},{metadata:{attempt:'other'}},
  {id:'pi_other'},{customer:'cus_other'},{payment_method:'pm_other'}])
  await assert.rejects(reader.debit(debit,'read','pi_synthetic'),/provider_mismatch/);
});

test('a debit needing payer action is not evidence that the bank is processing it',async t=>{
 const f=await fixture(t,(path,value)=>path==='/v1/payment_intents'?{...processing,status:'requires_action'}:value);
 assert.equal(await f.make().debit(debit,'collect'),null);
});

test('an unsupported bank step stays pending without passing a form to the browser',async t=>{
 const step={mechanism:['iframe','browser'],method:'POST',redirect_url:'http://localhost:3000/account/billing/bank-return',url:'https://eu-test.oppwa.com/check',payload:{creq:'example'}};
 let next_step:unknown={...step,extra:'ignored'},id='checkout_payment',state='PENDING';
 const f=await fixture(t,(path,value)=>path===paymentPath?{...pendingCheckout,id,next_step,status:state}:value);
 const checkout=await (await f.make().prepare(savedPayment.method)).card(savedPayment);
 assert.deepEqual(await checkout.read('checkout_payment'),step);
 id='another_checkout';
 await assert.rejects(checkout.process('checkout_payment'),/provider_mismatch/);
 id='checkout_payment';
 for(const bad of [{redirect_url:'https://other.test/account/billing/bank-return'},{mechanism:'redirect'},{method:'GET'},{url:'https://eu-test.oppwa.com.example.org/'},{payload:{creq:5}}]){
  next_step={...step,...bad};
  assert.equal(await checkout.process('checkout_payment'),'unavailable');
  assert.equal(await checkout.read('checkout_payment'),'unavailable');
 }
 for(const final of ['PAID','FAILED','EXPIRED']){
  state=final;
  assert.equal(await checkout.read('checkout_payment'),final==='PAID'?'succeeded':'failed');
 }
});
