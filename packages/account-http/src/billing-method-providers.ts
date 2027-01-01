import {validBankStep,type BankStep} from './billing-bank-step.ts';
import {AsyncLocalStorage} from 'node:async_hooks';
import type {ProviderMethod} from '@waitron-cloud/registration';
import {parseTestBillingProviderAccount} from './config.ts';
import type {MethodSetup} from './billing-method-binding.ts';

type Binding=Pick<MethodSetup,'providerAccountId'|'customerId'|'providerReference'>;
export type MethodVerification={state:'pending'|'failed'}|{state:'verified';methodId:string;mandateId:string|null;lastFour?:string};
function check(value:unknown):asserts value{
 if(!value)throw new Error('billing_methods.provider_mismatch');
}
function object(value:unknown):Record<string,unknown>{
 check(value&&typeof value==='object'&&!Array.isArray(value));return value as Record<string,unknown>;
}
function reference(value:unknown):string{
 check(typeof value==='string'&&value.length>0&&value.length<=256&&!/[^\x20-\x7e]/.test(value));return value;
}

function digits(details:unknown,key:string){
 const value=details&&typeof details==='object'?(details as Record<string,unknown>)[key]:undefined;
 return typeof value==='string'&&/^[0-9]{4}$/.test(value)?{lastFour:value}:{};
}

export function qualifyStripeMethod(binding:Binding,value:unknown):MethodVerification{
 const expected=parseTestBillingProviderAccount(binding.providerAccountId);
 check(expected.provider==='stripe');reference(binding.customerId);reference(binding.providerReference);
 const data=object(value),account=object(data.account),checkout=object(data.checkout);
 check(account.id===expected.accountId);
 for(const name of ['checkout','intent','method','mandate'])
  if(data[name]!=null)check(object(data[name]).livemode===false);
 check(checkout.id===binding.providerReference&&checkout.mode==='setup'&&checkout.customer===binding.customerId);
 if(checkout.status==='expired')return {state:'failed'};
 check(['open','complete'].includes(String(checkout.status)));
 if(checkout.status!=='complete')return {state:'pending'};
 const intent=object(data.intent);
 check(reference(checkout.setup_intent)===intent.id&&intent.customer===binding.customerId);
 if(intent.status==='canceled'||intent.status==='requires_payment_method'&&intent.last_setup_error)return {state:'failed'};
 check(['requires_payment_method','requires_confirmation','requires_action','processing','succeeded'].includes(String(intent.status)));
 if(intent.status!=='succeeded')return {state:'pending'};
 const method=object(data.method),mandate=object(data.mandate);
 check(reference(intent.payment_method)===method.id&&method.customer===binding.customerId&&method.type==='sepa_debit');
 check(reference(intent.mandate)===mandate.id&&mandate.payment_method===method.id);
 if(mandate.status==='inactive')return {state:'failed'};
 if(mandate.status==='pending')return {state:'pending'};
 check(mandate.status==='active');
 return {state:'verified',methodId:reference(method.id),mandateId:reference(mandate.id),...digits(method.sepa_debit,'last4')};
}

export function qualifySumupMethod(binding:Binding,value:unknown):MethodVerification{
 const expected=parseTestBillingProviderAccount(binding.providerAccountId);
 check(expected.provider==='sumup');reference(binding.customerId);reference(binding.providerReference);
 const data=object(value),account=object(object(data.account).merchant_profile),checkout=object(data.checkout);
 check(account.extdev===true&&account.merchant_code===expected.accountId);
 check(checkout.id===binding.providerReference&&checkout.merchant_code===expected.accountId
  &&checkout.customer_id===binding.customerId&&checkout.purpose==='SETUP_RECURRING_PAYMENT');
 if(['FAILED','EXPIRED'].includes(String(checkout.status)))return {state:'failed'};
 if(checkout.status==='PENDING')return {state:'pending'};
 check(checkout.status==='PAID');
 const token=reference(object(checkout.payment_instrument).token);check(Array.isArray(data.instruments));
 const matching=data.instruments.map(object).filter(instrument=>instrument.token===token);
 check(matching.length===1&&matching[0]!.type==='card');
 if(matching[0]!.active===false)return {state:'failed'};
 check(matching[0]!.active===true);
 return {state:'verified',methodId:token,mandateId:null,...digits(matching[0]!.card,'last_4_digits')};
}

export const refreshDeadline=new AsyncLocalStorage<AbortSignal>();
export class CreationRefused extends Error{}
async function providerRequest(fetcher:typeof fetch,provider:'stripe'|'sumup',key:string,path:string,
body?:Record<string,unknown>,authorize?:()=>Promise<void>,method=body?'POST':'GET'):Promise<unknown>{
 await authorize?.();
 let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
 try{
  const signal=refreshDeadline.getStore()??AbortSignal.timeout(10000);
  signal.throwIfAborted();
  const response=await fetcher((provider==='stripe'?'https://api.stripe.com/v1':'https://api.sumup.com/v0.1')+path,{
   method,redirect:'error',signal,
   headers:{Authorization:'Bearer '+key,
    'Content-Type':provider==='stripe'?'application/x-www-form-urlencoded':'application/json'},
   body:body?(provider==='stripe'?new URLSearchParams(body as Record<string,string>).toString():JSON.stringify(body)):undefined,
  });
  const rejected=(response.status===400||provider==='sumup'&&response.status===422)&&method==='POST'&&
   (path==='/payment_intents'&&body?.['metadata[attempt]']!==undefined||path==='/checkouts'&&Number(body?.amount)>0);
  if(!response.ok&&!rejected){void response.body?.cancel().catch(()=>{});throw new Error();}
  reader=response.body?.getReader();if(!reader)throw new Error();
  const chunks:Uint8Array[]=[];let size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw new Error();chunks.push(value);}
  const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  if(rejected){
   const invalid=provider==='stripe'?result?.error?.type==='invalid_request_error'&&!result.error.payment_intent&&!result.error.charge:
    ['MISSING','INVALID','INVALID_REQUEST'].includes(result?.error_code);
   if(invalid&&!result?.id)throw new CreationRefused();
   throw new Error();
  }
  return result;
 }catch(error){if(error instanceof CreationRefused)throw error;throw new Error('billing_methods.provider_unavailable');}
 finally{void reader?.cancel().catch(()=>{});}
}

function sumupKeyValid(key:unknown):key is string{
 return typeof key==='string'&&!!key.trim()&&!/[^\x20-\x7e]/.test(key);
}
function sandboxMerchant(value:unknown,merchantCode:string){
 const account=object(value),merchant=object(account.merchant_profile);
 check(merchant.extdev===true&&merchant.merchant_code===merchantCode);
 return account;
}

export type MethodPresentation={checkoutId:string}|{url:string};
export type StartedMethod={customerId:string;providerReference:string;presentation:MethodPresentation};
export function createTestBillingMethodClient(options:{stripeKey:string;sumupKey:string;portalOrigin:string;fetcher?:typeof fetch}){
 options={...options};
 let returnUrl:string;
 try{
  const origin=new URL(options.portalOrigin);
  if(origin.origin!==options.portalOrigin||!['http:','https:'].includes(origin.protocol)
   ||origin.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(origin.hostname)
   ||! /^(sk|rk)_test_[A-Za-z0-9_]+$/.test(options.stripeKey)
   ||!sumupKeyValid(options.sumupKey))throw new Error();
  returnUrl=origin.origin+'/account/billing';
 }catch{throw new Error('billing_methods.invalid_config');}
 const fetcher=options.fetcher??fetch;
 const request=(provider:'stripe'|'sumup',path:string,body?:Record<string,unknown>,authorize?:()=>Promise<void>)=>
  providerRequest(fetcher,provider,provider==='stripe'?options.stripeKey:options.sumupKey,path,body,authorize);
 async function preflight(setup:Pick<MethodSetup,'kind'|'providerAccountId'>,authorize?:()=>Promise<void>){
  const expected=parseTestBillingProviderAccount(setup.providerAccountId);
  check(setup.kind===(expected.provider==='stripe'?'direct_debit':'card'));
  if(expected.provider==='stripe'){
   const account=object(await request('stripe','/account',undefined,authorize));check(account.id===expected.accountId);
   check(object(await request('stripe','/balance',undefined,authorize)).livemode===false);return account;
  }
  return sandboxMerchant(await request('sumup','/me',undefined,authorize),expected.accountId);
 }
 function stripeUrl(value:unknown):string{
  check(typeof value==='string');
  let url:URL;try{url=new URL(value);}catch{check(false);}
  check(url!.origin==='https://checkout.stripe.com'&&!url!.username&&!url!.password);
  return value;
 }
 function collection(checkedAccount?:string){return {
  card:sumupPaymentClient(options.sumupKey,fetcher,checkedAccount,returnUrl+'/bank-return').open,
  async debit({method,attemptId,grossCents,currency}:SandboxPayment&{method:Pick<ProviderMethod,'mandateId'>},
   action:'collect'|'find'|'read',id?:string):Promise<{id:string;state:'pending'|'failed'|'succeeded'}|null>{
   check(method.provider==='stripe'&&method.kind==='direct_debit'&&currency==='EUR'&&Number.isSafeInteger(grossCents)&&grossCents>0);
   const customer=reference(method.customerId),token=reference(method.methodId),mandate=reference(method.mandateId);
   reference(attemptId);
   if(checkedAccount!==method.providerAccountId)await preflight(method);
   const path='/payment_intents';
   let value:unknown;
   if(action==='collect'){
    value=await request('stripe',path,{amount:String(grossCents),currency:'eur',customer,payment_method:token,mandate,
     confirm:'true',off_session:'true','payment_method_types[]':'sepa_debit','metadata[attempt]':attemptId});
   }else if(action==='find'){
    const {data}=object(await request('stripe',path+'?customer='+encodeURIComponent(customer)+'&limit=100'));
    check(Array.isArray(data));
    const matches=data.filter(item=>item?.metadata?.attempt===attemptId);
    if(!matches.length)return null;
    check(matches.length===1);
    value=matches[0];
   }else{
    check(id&&/^pi_[a-zA-Z0-9_]+$/.test(id));
    value=await request('stripe',path+'/'+id);
   }
   const payment=object(value),paymentId=reference(payment.id);
   check(/^pi_[a-zA-Z0-9_]+$/.test(paymentId)&&(!id||paymentId===id)&&payment.livemode===false&&payment.customer===customer
    &&payment.amount===grossCents&&payment.currency==='eur'&&object(payment.metadata).attempt===attemptId);
   const failed=payment.status==='requires_payment_method'||payment.status==='canceled';
   check(payment.payment_method===token||failed&&payment.payment_method===null
    &&object(object(payment.last_payment_error).payment_method).id===token);
   if(!failed&&payment.status!=='processing'&&payment.status!=='succeeded')return null;
   if(payment.status==='succeeded')check(payment.amount_received===grossCents);
   return {id:paymentId,state:failed?'failed':payment.status==='succeeded'?'succeeded':'pending'};
  },
 };}
 return {
  ...collection(),
  async prepare(method:Pick<MethodSetup,'kind'|'providerAccountId'>){
   await preflight(method);
   return collection(method.providerAccountId);
  },
  async start(setup:MethodSetup,authorize?:()=>Promise<void>):Promise<StartedMethod>{
   check(setup.customerId===null&&setup.providerReference===null);
   check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(setup.id));
   const account=await preflight(setup,authorize);
   if(setup.kind==='direct_debit'){
    const customer=object(await request('stripe','/customers',{name:'Synthetic Cloud billing',email:'billing-test@example.invalid'},authorize));
    check(customer.livemode===false);const customerId=reference(customer.id);
    const checkout=object(await request('stripe','/checkout/sessions',{mode:'setup',currency:'eur',customer:customerId,
     'payment_method_types[]':'sepa_debit',success_url:returnUrl,cancel_url:returnUrl},authorize));
    check(checkout.livemode===false&&checkout.mode==='setup'&&checkout.status==='open'&&checkout.customer===customerId);
    return {customerId,providerReference:reference(checkout.id),presentation:{url:stripeUrl(checkout.url)}};
   }
   const customerId='cloud-test-'+setup.id;
   const customer=object(await request('sumup','/customers',{customer_id:customerId,
    personal_details:{first_name:'Synthetic',last_name:'Cloud billing',email:'billing-test@example.invalid'}},authorize));
   check(customer.customer_id===customerId);
   const checkout=object(await request('sumup','/checkouts',{checkout_reference:setup.id,amount:0,currency:'EUR',
    merchant_code:object(account.merchant_profile).merchant_code,description:'Synthetic Cloud card setup',customer_id:customerId,purpose:'SETUP_RECURRING_PAYMENT'},authorize));
   check(checkout.merchant_code===object(account.merchant_profile).merchant_code&&checkout.customer_id===customerId
    &&checkout.amount===0&&checkout.currency==='EUR'&&checkout.purpose==='SETUP_RECURRING_PAYMENT'&&checkout.status==='PENDING');
   const providerReference=reference(checkout.id);
   return {customerId,providerReference,presentation:{checkoutId:providerReference}};
  },
  async verify(setup:MethodSetup,authorize?:()=>Promise<void>):Promise<MethodVerification>{
   const customerId=reference(setup.customerId),providerReference=reference(setup.providerReference),account=await preflight(setup,authorize);
   if(setup.kind==='direct_debit'){
    const checkout=object(await request('stripe','/checkout/sessions/'+encodeURIComponent(providerReference),undefined,authorize));
    if(checkout.status!=='complete')return qualifyStripeMethod(setup,{account,checkout});
    check(checkout.livemode===false&&checkout.id===providerReference&&checkout.mode==='setup'&&checkout.customer===customerId);
    const intent=object(await request('stripe','/setup_intents/'+encodeURIComponent(reference(checkout.setup_intent)),undefined,authorize));
    if(intent.status!=='succeeded')return qualifyStripeMethod(setup,{account,checkout,intent});
    check(intent.livemode===false&&intent.id===checkout.setup_intent&&intent.customer===customerId);
    const method=await request('stripe','/payment_methods/'+encodeURIComponent(reference(intent.payment_method)),undefined,authorize);
    const mandate=await request('stripe','/mandates/'+encodeURIComponent(reference(intent.mandate)),undefined,authorize);
    return qualifyStripeMethod(setup,{account,checkout,intent,method,mandate});
   }
   const checkout=object(await request('sumup','/checkouts/'+encodeURIComponent(providerReference),undefined,authorize));
   if(checkout.status!=='PAID')return qualifySumupMethod(setup,{account,checkout});
   const instruments=await request('sumup','/customers/'+encodeURIComponent(customerId)+'/payment-instruments',undefined,authorize);
   return qualifySumupMethod(setup,{account,checkout,instruments});
  },
 };
}

type SandboxPayment={
 method:Pick<ProviderMethod,'kind'|'provider'|'providerAccountId'|'customerId'|'methodId'>;
 attemptId:string;
 grossCents:number;
 currency:'EUR';
};

export function createSumupSandboxPaymentClient({sumupKey,fetcher=fetch}:{sumupKey:string;fetcher?:typeof fetch}){
 return sumupPaymentClient(sumupKey,fetcher);
}
function bankForm(value:unknown,expectedReturn:string):BankStep{
 if(!validBankStep(value)||value.redirect_url!==expectedReturn)return 'unavailable';
 const {mechanism,method,url,payload,redirect_url}=value;
 return {mechanism,method,url,payload,redirect_url};
}
function sumupPaymentClient(sumupKey:string,fetcher:typeof fetch,checkedAccount?:string,customerReturnUrl?:string){
 if(!sumupKeyValid(sumupKey))throw new Error('billing_methods.invalid_config');
 const request=(path:string,body?:Record<string,unknown>,method?:'PUT')=>
  providerRequest(fetcher,'sumup',sumupKey,path,body,undefined,method);
 return {
  async open({method,attemptId,grossCents,currency}:SandboxPayment){
   const expected=parseTestBillingProviderAccount(method.providerAccountId);
   check(expected.provider==='sumup'&&method.provider==='sumup'&&method.kind==='card');
   const merchantCode=expected.accountId,customerId=reference(method.customerId),token=reference(method.methodId);
   check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(attemptId));
   check(currency==='EUR'&&Number.isSafeInteger(grossCents)&&grossCents>0);
   const amount=grossCents/100;
   if(checkedAccount!==method.providerAccountId)sandboxMerchant(await request('/me'),merchantCode);
   function checkoutId(value:unknown){
    const id=reference(value);
    check(/^[A-Za-z0-9_-]+$/.test(id));
    return id;
   }
   function match(value:unknown,id?:string){
    const checkout=object(value);
    check((id===undefined||checkout.id===id)&&checkout.checkout_reference===attemptId&&checkout.merchant_code===merchantCode
     &&checkout.amount===amount&&checkout.currency===currency&&(checkout.customer_id===undefined||checkout.customer_id===customerId));
    return checkout;
   }
   return {
    async create(){
     const checkout=match(await request('/checkouts',{checkout_reference:attemptId,amount,currency,merchant_code:merchantCode,
      description:'Synthetic Cloud billing',customer_id:customerId,redirect_url:customerReturnUrl}));
     check(checkout.status==='PENDING');
     return checkoutId(checkout.id);
    },
    async process(id:string){
     const result=object(await request('/checkouts/'+checkoutId(id),{payment_type:'card',token,customer_id:customerId,
      credentials_on_file:customerReturnUrl?{initiator:'customer'}:undefined},'PUT'));
     if(customerReturnUrl&&result.next_step!=null){
      if(Object.hasOwn(result,'id')||Object.hasOwn(result,'checkout_reference'))match(result,id);
      return bankForm(result.next_step,customerReturnUrl);
     }
     return result.next_step!=null;
    },
    async find(){
     const list=await request('/checkouts?'+new URLSearchParams({checkout_reference:attemptId}));
     check(Array.isArray(list));
     const matches=list.map(object).filter(checkout=>checkout.checkout_reference===attemptId);
     return matches.length===1?checkoutId(match(matches[0]).id):null;
    },
    async read(id:string):Promise<'pending'|'succeeded'|'failed'|BankStep>{
     const checkout=match(await request('/checkouts/'+checkoutId(id)),id);
     if(customerReturnUrl&&checkout.status==='PAID')return 'succeeded';
     if(customerReturnUrl&&(checkout.status==='FAILED'||checkout.status==='EXPIRED'))return 'failed';
     if(customerReturnUrl&&checkout.next_step!=null)
      return bankForm(checkout.next_step,customerReturnUrl);
     if(checkout.next_step!=null||checkout.status==='PENDING')return 'pending';
     if(checkout.status==='PAID')return 'succeeded';
     check(checkout.status==='FAILED'||checkout.status==='EXPIRED');
     return 'failed';
    },
   };
  },
 };
}
