import {facts} from './billing-display-machine.ts';
import {failureTimeline} from './billing-calendar.ts';
import {LifecycleStore,lifecycleDownloadDeadline} from './data-lifecycle.ts';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {billingDate,billingRecord,billingWhole} from './billing-config.ts';
import {BillingError,type BillingCommand,type BillingEvent,type BillingReceipt,type BillingScope,type PermissionCommand,type BusinessBillingView,type ProviderMethod} from './billing-types.ts';
import {transaction} from './transaction.ts';
import {assertBillingTransaction} from './billing-transaction-guard.ts';
import type {VenueChargeView} from './billing-charges.ts';
import {applyPermissionTransition} from './venue-service-permissions.ts';
import {applyVenueCommand,readBillingVenue,readVenueHistory,readRenewalViews,type VenueCommand} from './billing-venues.ts';
import type {HostedWindow,VenueBillingView,VenueBillingHistory} from './billing-types.ts';
import {applyPaymentCommand,readFrozenCharge,readChargePayments,type PaymentCommand} from './billing-payments.ts';
import type {FrozenCharge,PaymentView} from './billing-types.ts';

type BusinessCommand=Extract<BillingCommand,{type:'ensure_business'|'set_method'|'anchor'}>;
function invalid():never{throw new BillingError('invalid_billing_input');}
function uuid(value:unknown):string{
 if(typeof value!=='string'||!/^([0-9a-f]{8}-)([0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value))invalid();
 return value;
}
function reference(value:unknown):string{
 if(typeof value!=='string'||!/^[\x20-\x7e]{1,256}$/.test(value))invalid();
 return value;
}
function scopeInput(input:unknown):BillingScope{
 const s=billingRecord(input,['organisationId','legalBusinessId']);
 return {organisationId:uuid(s.organisationId),legalBusinessId:uuid(s.legalBusinessId)};
}
function eventInput(input:unknown):BillingEvent{
 const e=billingRecord(input,['key','occurredAt','source']);
 if(typeof e.occurredAt!=='string'||e.occurredAt.length!==24)invalid();
 const date=new Date(e.occurredAt);
 if(!Number.isFinite(date.getTime())||date.toISOString()!==e.occurredAt)invalid();
 billingDate(e.occurredAt.slice(0,10));
 const source=e.source as Record<string,unknown>|null;
 if(source?.kind==='internal'){
  billingRecord(source,['kind']);return {key:reference(e.key),occurredAt:e.occurredAt,source:{kind:'internal'}};
 }
 const p=billingRecord(source,['kind','provider','accountId']);
 if(p.kind!=='provider'||(p.provider!=='sumup'&&p.provider!=='stripe'))invalid();
 return {key:reference(e.key),occurredAt:e.occurredAt,source:{kind:'provider',provider:p.provider,accountId:reference(p.accountId)}};
}
function methodInput(input:unknown):ProviderMethod|null{
 if(input===null)return null;
 const keys=['id','kind','provider','providerAccountId','customerId','methodId','mandateId'];
 if(input&&Object.hasOwn(input,'lastFour'))keys.push('lastFour');
 const m=billingRecord(input,keys);
 if(Object.hasOwn(m,'lastFour')&&(typeof m.lastFour!=='string'||!/^\d{4}$/.test(m.lastFour)))invalid();
 if((m.kind!=='card'&&m.kind!=='direct_debit')||(m.provider!=='sumup'&&m.provider!=='stripe'))invalid();
 if(m.kind==='card'&&m.mandateId!==null)invalid();
 if(m.kind==='direct_debit'&&(m.provider!=='stripe'||m.mandateId===null))invalid();
 return {...(typeof m.lastFour==='string'?{lastFour:m.lastFour}:{}),id:uuid(m.id),kind:m.kind,provider:m.provider,providerAccountId:reference(m.providerAccountId),customerId:reference(m.customerId),methodId:reference(m.methodId),mandateId:m.mandateId===null?null:reference(m.mandateId)};
}
function commandInput(input:unknown):BusinessCommand|VenueCommand|PaymentCommand{
 const c=input as Record<string,unknown>|null;
 switch(c?.type){
 case 'ensure_business':billingRecord(c,['type']);return {type:'ensure_business'};
 case 'set_method':billingRecord(c,['type','method']);return {type:'set_method',method:methodInput(c.method)};
 case 'anchor':{
  billingRecord(c,['type','on','mode','expectedRevision']);
  if(c.mode!=='initial'&&c.mode!=='comeback')invalid();
  return {type:'anchor',on:billingDate(c.on),mode:c.mode,expectedRevision:billingWhole(c.expectedRevision)};
 }
 case 'set_venue':{
  billingRecord(c,['type','venueId','expectedRevision','value']);
  const v=billingRecord(c.value,['level','connectedFrom','lapsedOn','scheduledLevel','scheduledOn']);
  if(v.level!=='registered'&&v.level!=='connected'&&v.level!=='hosted')invalid();
  if(v.scheduledLevel!==null&&v.scheduledLevel!=='registered'&&v.scheduledLevel!=='connected')invalid();
  if((v.scheduledLevel===null)!==(v.scheduledOn===null))invalid();
  return {type:'set_venue',venueId:uuid(c.venueId),expectedRevision:billingWhole(c.expectedRevision),value:{level:v.level,connectedFrom:v.connectedFrom===null?null:billingDate(v.connectedFrom),lapsedOn:v.lapsedOn===null?null:billingDate(v.lapsedOn),scheduledLevel:v.scheduledLevel,scheduledOn:v.scheduledOn===null?null:billingDate(v.scheduledOn)}};
 }
 case 'start_trial':{
  billingRecord(c,['type','venueId','level','on']);
  if(c.level!=='connected'&&c.level!=='hosted')invalid();
  return {type:'start_trial',venueId:uuid(c.venueId),level:c.level,on:billingDate(c.on)};
 }
 case 'extend_trial':{
  billingRecord(c,['type','venueId','level','expectedEnd']);
  if(c.level!=='connected')invalid();
  return {type:'extend_trial',venueId:uuid(c.venueId),level:'connected',expectedEnd:billingDate(c.expectedEnd)};
 }
 case 'end_trial':{
  billingRecord(c,['type','venueId','level','expectedEnd','outcome']);
  if((c.level!=='connected'&&c.level!=='hosted')||(c.outcome!=='converted'&&c.outcome!=='lapsed'))invalid();
  return {type:'end_trial',venueId:uuid(c.venueId),level:c.level,expectedEnd:billingDate(c.expectedEnd),outcome:c.outcome};
 }
 case 'hosted_day':
  billingRecord(c,['type','venueId','on','coveredByChargeId']);
  return {type:'hosted_day',venueId:uuid(c.venueId),on:billingDate(c.on),coveredByChargeId:c.coveredByChargeId===null?null:uuid(c.coveredByChargeId)};
 case 'freeze_charge':{
  const first='firstVenueId' in c;
  billingRecord(c,['type','chargeId','kind','renewalDate','connectedUntil','window','priceRevision',...(first?['firstVenueId']:[])]);
  if(first&&c.kind!=='renewal')invalid();
  if(c.kind!=='renewal'&&c.kind!=='hosted_comeback')invalid();
  const renewalDate=billingDate(c.renewalDate),connectedUntil=c.connectedUntil===null?null:billingDate(c.connectedUntil);
  if(c.kind==='renewal'?(connectedUntil===null||connectedUntil<=renewalDate):connectedUntil!==null)invalid();
  return {type:'freeze_charge',...(first?{firstVenueId:uuid(c.firstVenueId)}:{}),chargeId:uuid(c.chargeId),kind:c.kind,renewalDate,connectedUntil,window:hostedWindow(c.window),priceRevision:billingWhole(c.priceRevision,1)};
 }
 case 'begin_attempt':
  billingRecord(c,['type','chargeId','attemptId','methodId','requestKey']);
  return {type:'begin_attempt',chargeId:uuid(c.chargeId),attemptId:uuid(c.attemptId),methodId:uuid(c.methodId),requestKey:reference(c.requestKey)};
 case 'observe_payment':
  billingRecord(c,['type','attemptId','providerPaymentId','state','expectedRevision']);
  if(c.state!=='pending'&&c.state!=='failed'&&c.state!=='succeeded'&&c.state!=='refunded')invalid();
  return {type:'observe_payment',attemptId:uuid(c.attemptId),providerPaymentId:c.state==='failed'&&c.expectedRevision===0&&c.providerPaymentId===null?null:reference(c.providerPaymentId),state:c.state,expectedRevision:c.expectedRevision===null?null:billingWhole(c.expectedRevision)};
 default:return invalid();
 }
}
function hostedWindow(input:unknown):HostedWindow{
 const w=billingRecord(input,['from','through']),from=billingDate(w.from),through=billingDate(w.through);
 if(from>through)invalid();
 return {from,through};
}
function canonical(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value!==null&&typeof value==='object'){
  const record=value as Record<string,unknown>;
  return '{'+Object.keys(record).sort().map(key=>JSON.stringify(key)+':'+canonical(record[key])).join(',')+'}';
 }
 return JSON.stringify(value);
}
async function lockScope(client:PoolClient,scope:BillingScope):Promise<void>{
 const org=await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[scope.organisationId]);
 if(!org.rowCount)throw new BillingError('billing_scope_not_found');
 const business=await client.query('SELECT id FROM legal_businesses WHERE organisation_id=$1 AND id=$2 FOR NO KEY UPDATE',[scope.organisationId,scope.legalBusinessId]);
 if(!business.rowCount)throw new BillingError('billing_scope_not_found');
}
function methodRow(row:Record<string,unknown>):ProviderMethod{
 return {...(typeof row.last_four==='string'?{lastFour:row.last_four}:{}),id:row.id as string,kind:row.kind as ProviderMethod['kind'],provider:row.provider as ProviderMethod['provider'],providerAccountId:row.provider_account_id as string,customerId:row.customer_id as string,methodId:row.method_id as string,mandateId:row.mandate_id as string|null};
}
async function readBusiness(client:PoolClient,scope:BillingScope,lock:'SHARE'|'NO KEY UPDATE'):Promise<BusinessBillingView>{
 const row=(await client.query(`SELECT b.anchor_date::text,b.anchor_day,b.revision,m.id,m.kind,m.provider,m.provider_account_id,m.customer_id,m.method_id,m.mandate_id,m.last_four
  FROM billing_businesses b LEFT JOIN billing_payment_methods m ON (m.organisation_id,m.legal_business_id,m.id)=(b.organisation_id,b.legal_business_id,b.current_method_id)
  WHERE b.organisation_id=$1 AND b.legal_business_id=$2 FOR ${lock} OF b`,[scope.organisationId,scope.legalBusinessId])).rows[0];
 if(!row)throw new BillingError('billing_scope_not_found');
 return {...scope,anchorDate:row.anchor_date,anchorDay:row.anchor_day===null?null:Number(row.anchor_day),revision:Number(row.revision),paymentMethod:row.id?methodRow(row):null};
}
async function applyBusiness(client:PoolClient,scope:BillingScope,eventId:string,command:BusinessCommand,business:BusinessBillingView):Promise<BusinessBillingView>{
 const args=[scope.organisationId,scope.legalBusinessId];
 if(command.type==='set_method'){
  const method=command.method;
  if(method){
   await client.query(`INSERT INTO billing_payment_methods(organisation_id,legal_business_id,id,kind,provider,provider_account_id,customer_id,method_id,mandate_id,event_id,last_four)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,[...args,method.id,method.kind,method.provider,method.providerAccountId,method.customerId,method.methodId,method.mandateId,eventId,method.lastFour??null]);
   const saved=(await client.query('SELECT * FROM billing_payment_methods WHERE organisation_id=$1 AND legal_business_id=$2 AND id=$3',[...args,method.id])).rows[0];
   if(!saved||canonical(methodRow(saved))!==canonical(method))throw new BillingError('billing_state_conflict');
  }
  if((business.paymentMethod?.id??null)!==(method?.id??null)){
   await client.query('UPDATE billing_businesses SET current_method_id=$3,revision=revision+1 WHERE organisation_id=$1 AND legal_business_id=$2',[...args,method?.id??null]);
  }
 }else if(command.type==='anchor'){
  // Initial requests join the winning anchor, including those queued with revision zero.
  if(command.mode==='initial'&&business.anchorDate!==null)return business;
  if(business.revision!==command.expectedRevision)throw new BillingError('billing_state_conflict');
  await client.query('UPDATE billing_businesses SET anchor_date=$3,anchor_day=$4,revision=revision+1 WHERE organisation_id=$1 AND legal_business_id=$2',[...args,command.on,Number(command.on.slice(8))]);
 }
 return readBusiness(client,scope,'NO KEY UPDATE');
}
function billingInput(inputScope:BillingScope,inputEvent:BillingEvent,inputCommand:BillingCommand,enrol:boolean){
 const scope=scopeInput(inputScope),event=eventInput(inputEvent),command=commandInput(inputCommand);
 if(enrol&&!['set_venue','start_trial','extend_trial','end_trial'].includes(command.type))invalid();
 if(event.source.kind!=='internal'&&command.type!=='observe_payment')invalid();
 return {scope,event,command,enrol};
}
export class BillingStore{
 private readonly pool:Pool;
 constructor(pool:Pool){this.pool=pool;}
 async applyRenewal(input:BillingScope,inputVenueId:string,date:string,quietHourUtc:number){
  return transaction(this.pool,client=>this.applyRenewalOn(client,input,inputVenueId,date,quietHourUtc));
 }
 async applyRenewalOn(client:PoolClient,input:BillingScope,inputVenueId:string,date:string,quietHourUtc:number){
   await assertBillingTransaction(client);
  const scope=scopeInput(input),venueId=uuid(inputVenueId),renewal=billingDate(date);
  if(!Number.isInteger(quietHourUtc)||quietHourUtc<0||quietHourUtc>23)invalid();
   await lockScope(client,scope);
   const owner=(await client.query('SELECT venue_kind FROM venues WHERE organisation_id=$1 AND legal_business_id=$2 AND id=$3 FOR UPDATE',
    [scope.organisationId,scope.legalBusinessId,venueId])).rows[0];
   if(!owner)throw new BillingError('billing_scope_not_found');
   if(owner.venue_kind==='preparation')return {status:'unchanged'};
   const {venue,trials,charges}=await facts(client,scope,venueId);
   if(venue.scheduledLevel&&(venue.level!=='connected'||venue.scheduledLevel!=='registered'))throw new BillingError('billing_state_conflict');
   if(venue.level==='registered'||venue.lapsedOn)return {status:'unchanged'};
   const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
   const occurredAt=now.toISOString(),today=occurredAt.slice(0,10);
   const scheduled=venue.scheduledOn!==null&&venue.scheduledOn<=renewal;
   // A missed run must still check the payment for the month the owner cancelled.
   const due=scheduled?venue.scheduledOn!:renewal;
   if(venue.connectedFrom&&due<venue.connectedFrom)return {status:'unchanged'};
   const bill=charges.find(({charge})=>charge.kind==='renewal'&&charge.renewalDate===due);
   const connected=bill?.charge.lines.some(line=>line.kind==='connected_month');
   // Hosted days can be arrears on a Connected renewal.
   const relevant=venue.level==='connected'?connected:!connected&&bill?.hostedDays.length;
   if(bill&&!relevant&&!scheduled){
    if(bill.attempts.some(p=>p.state==='succeeded'))return {status:'paid',levelChanged:true,resolution:'reconcile_level'};
    return {status:'level_changed',resolution:'reconcile_level'};
   }
   const payments=bill&&relevant?await readChargePayments({client,scope},bill.charge.id):[];
   if(payments.some(p=>p.state==='pending'))return {status:'pending',resolution:'confirm_payment'};
   const paid=payments.some(p=>p.state==='succeeded');
   const event:BillingEvent={key:randomUUID(),occurredAt,source:{kind:'internal'}};
   if(!paid&&payments.some(p=>p.state==='refunded'))return {status:'refunded',resolution:'settle_refund'};
   if(paid){
    if(scheduled&&bill?.charge.connectedUntil&&today<bill.charge.connectedUntil){
     await this.executeOn(client,scope,event,{type:'set_venue',venueId,expectedRevision:venue.revision,
      value:{level:venue.level,connectedFrom:venue.connectedFrom,lapsedOn:null,scheduledLevel:'registered',scheduledOn:bill.charge.connectedUntil}});
     return {status:'deferred'};
    }
    if(!scheduled)return {status:'paid'};
   }
   if(scheduled){
    if(today<due)return {status:'waiting'};
   }else{
    const failures=payments.filter(p=>p.state==='failed').flatMap(p=>p.observations
     .filter(o=>o.state==='failed').map(o=>({at:o.occurredAt,method:p.method.kind}))).sort((a,b)=>a.at.localeCompare(b.at));
    const first=failures[0];
    if(!first)return {status:'missing',resolution:'record_payment_result'};
    const timeline=failureTimeline(venue.level,first.method,renewal,first.at.slice(0,10));
    const cutoff=new Date(timeline.servicesStop+'T00:00:00Z');
    if(venue.level==='hosted')cutoff.setUTCHours(quietHourUtc);
    if(now<cutoff)return {status:'waiting',...timeline};
    if(trials.some(t=>t.state==='active'&&t.startedOn<=today&&today<t.endsOn))
     return {status:'active_trial',resolution:'retry_after_trial'};
   }
   if(!scheduled&&bill&&(await client.query(`SELECT 1 FROM billing_charges WHERE organisation_id=$1
    AND legal_business_id=$2 AND id=$3 AND first_venue_id=$4`,[scope.organisationId,scope.legalBusinessId,bill.charge.id,venueId])).rowCount)
    event.key='first-refusal:'+bill.charge.id;
   const receipt=await this.executeOn(client,scope,event,{type:'set_venue',venueId,expectedRevision:venue.revision,
    value:{level:'registered',connectedFrom:null,lapsedOn:scheduled?null:today,scheduledLevel:null,scheduledOn:null}});
   const exit=(await client.query('SELECT revision,deadline_at FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[venueId])).rows[0];
   let deadline:Date|undefined=exit?.deadline_at;
   if(!deadline){
    let end=now;
    if(scheduled)for(const trial of trials){
     if(trial.state==='active'&&trial.startedOn<=today&&trial.endsOn>end.toISOString().slice(0,10))end=new Date(trial.endsOn+'T00:00:00Z');
    }
    await new LifecycleStore(this.pool).requestOn(client,{venueId,kind:'cancel',operationId:receipt.eventId,
     fingerprint:createHash('sha256').update(receipt.eventId).digest('hex'),expectedRevision:exit?.revision??0,effectiveEndAt:end.toISOString()});
    deadline=lifecycleDownloadDeadline(end);
   }
   return {status:scheduled?'downgraded':'lapsed',deadline:deadline.toISOString()};
 }
 async business(input:BillingScope):Promise<BusinessBillingView>{
  const scope=scopeInput(input);
  return transaction(this.pool,async client=>{await lockScope(client,scope);return readBusiness(client,scope,'SHARE');});
 }
 async venue(input:BillingScope,inputVenueId:string):Promise<VenueBillingView>{
  const scope=scopeInput(input),venueId=uuid(inputVenueId);
  return transaction(this.pool,async client=>{await lockScope(client,scope);return readBillingVenue({client,scope},venueId);});
 }
 async history(input:BillingScope,inputVenueId:string):Promise<VenueBillingHistory>{
  const scope=scopeInput(input),venueId=uuid(inputVenueId);
  return transaction(this.pool,async client=>{await lockScope(client,scope);return readVenueHistory({client,scope},venueId);});
 }
 async renewalViews(input:BillingScope,inputWindow:HostedWindow,date?:string):Promise<VenueChargeView[]>{
  const scope=scopeInput(input),window=hostedWindow(inputWindow);
  return transaction(this.pool,async client=>{await lockScope(client,scope);return readRenewalViews({client,scope},window,date===undefined?undefined:billingDate(date));});
 }
 async charge(input:BillingScope,inputChargeId:string):Promise<FrozenCharge>{
  const scope=scopeInput(input),chargeId=uuid(inputChargeId);
  return transaction(this.pool,async client=>{await lockScope(client,scope);return readFrozenCharge({client,scope},chargeId);});
 }
 async payments(input:BillingScope,inputChargeId:string):Promise<PaymentView[]>{
  const scope=scopeInput(input),chargeId=uuid(inputChargeId);
  return transaction(this.pool,async client=>{await lockScope(client,scope);return readChargePayments({client,scope},chargeId);});
 }
 async execute(inputScope:BillingScope,inputEvent:BillingEvent,inputCommand:BillingCommand):Promise<BillingReceipt>{
  return this.apply(inputScope,inputEvent,inputCommand,false);
 }
 async transition(scope:BillingScope,event:BillingEvent,command:PermissionCommand):Promise<BillingReceipt>{
  return this.apply(scope,event,command,true);
 }
 async executeOn(client:PoolClient,scope:BillingScope,event:BillingEvent,command:BillingCommand):Promise<BillingReceipt>{
  const input=billingInput(scope,event,command,false);
  await assertBillingTransaction(client);
  return this.applyOn(client,input);
 }
 async transitionOn(client:PoolClient,scope:BillingScope,event:BillingEvent,command:PermissionCommand):Promise<BillingReceipt>{
  const input=billingInput(scope,event,command,true);
  await assertBillingTransaction(client);
  return this.applyOn(client,input);
 }
 private async apply(inputScope:BillingScope,inputEvent:BillingEvent,inputCommand:BillingCommand,enrol:boolean):Promise<BillingReceipt>{
  const input=billingInput(inputScope,inputEvent,inputCommand,enrol);
  return transaction(this.pool,client=>this.applyOn(client,input));
 }
 private async firstPayment(client:PoolClient,scope:BillingScope,payment:PaymentView,reserving:boolean){
  const args=[scope.organisationId,scope.legalBusinessId,payment.chargeId];
  const bill=(await client.query(`SELECT first_venue_id,renewal_date::text FROM billing_charges
   WHERE organisation_id=$1 AND legal_business_id=$2 AND id=$3 AND first_venue_id IS NOT NULL`,args)).rows[0];
  if(!bill)return;
  const venueId=bill.first_venue_id;
  if(reserving&&(await client.query(`SELECT 1 FROM billing_payment_attempts a JOIN billing_charges c
   ON (c.organisation_id,c.legal_business_id,c.id)=(a.organisation_id,a.legal_business_id,a.charge_id)
   WHERE c.organisation_id=$1 AND c.legal_business_id=$2 AND c.first_venue_id=$3 AND a.id<>$4
    AND (a.state='pending' OR a.succeeded_at IS NOT NULL AND c.id=$5)`,
   [scope.organisationId,scope.legalBusinessId,venueId,payment.attemptId,payment.chargeId])).rowCount)
   throw new BillingError('billing_state_conflict');
  await this.checkFirstRefusalOn(client,scope,venueId,reserving?null:bill.renewal_date,reserving?'start':'own');
  if(!reserving){
   const waiting=await client.query(`SELECT venue_id FROM billing_venues WHERE organisation_id=$1 AND legal_business_id=$2
    AND venue_id<>$3 AND plan_chosen AND lapsed_on IS NOT NULL`,[...args.slice(0,2),venueId]);
   for(const row of waiting.rows)await this.checkFirstRefusalOn(client,scope,row.venue_id,bill.renewal_date,'sibling');
  }
 }
 async checkFirstRefusalOn(client:PoolClient,scope:BillingScope,venueId:string,paidOn:string|null,mode:'start'|'own'|'sibling'){
  await assertBillingTransaction(client);
  const args=[scope.organisationId,scope.legalBusinessId];
  if(!(await client.query('SELECT id FROM venues WHERE organisation_id=$1 AND legal_business_id=$2 AND id=$3 FOR UPDATE',[...args,venueId])).rowCount)
   throw new BillingError('billing_state_conflict');
  const removed=await client.query('SELECT 1 FROM installations WHERE venue_id=$1 AND superseded_by IS NULL AND portal_removed_at IS NOT NULL',[venueId]);
  const exit=(await client.query(`SELECT l.revision,l.state,l.deadline_at>clock_timestamp() AS open,
   EXISTS(SELECT 1 FROM data_lifecycle_operations o
    JOIN billing_events e ON e.id=o.operation_id AND e.organisation_id=$2 AND e.legal_business_id=$3
    JOIN billing_charges c ON c.organisation_id=e.organisation_id AND c.legal_business_id=e.legal_business_id
     AND c.first_venue_id=o.venue_id AND e.event_key='first-refusal:'||c.id::text
    WHERE o.venue_id=l.venue_id AND o.revision=l.revision AND o.kind='cancel' AND e.source='internal'
     AND NOT EXISTS(SELECT 1 FROM data_lifecycle_operations d WHERE d.venue_id=l.venue_id AND d.kind='delete')) AS refusal
   FROM data_lifecycles l WHERE l.venue_id=$1 FOR UPDATE`,[venueId,...args.slice(0,2)])).rows[0];
  const restoring=exit?.refusal&&['exit preparing','read-only until deadline'].includes(exit.state);
  if(removed.rowCount||exit&&exit.state!=='active'&&!restoring||mode!=='own'&&restoring&&!exit.open){
   // A later customer decision must survive even when a bank confirms money already sent.
   if(mode==='start')throw new BillingError('billing_state_conflict');
   return;
  }
  if(!paidOn||!restoring)return;
  const venue=await readBillingVenue({client,scope},venueId);
  const event:BillingEvent={key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}};
  const receipt=await this.executeOn(client,scope,event,{type:'set_venue',venueId,expectedRevision:venue.revision,
   value:{level:'connected',connectedFrom:paidOn,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
  await client.query("UPDATE data_lifecycles SET state='active',effective_end_at=NULL,deadline_at=NULL WHERE venue_id=$1",[venueId]);
  await new LifecycleStore(this.pool).requestOn(client,{venueId,kind:'resubscribe',operationId:receipt.eventId,
   fingerprint:createHash('sha256').update(receipt.eventId).digest('hex'),expectedRevision:exit.revision});
 }
 private async applyOn(client:PoolClient,{scope,event,command,enrol}:ReturnType<typeof billingInput>):Promise<BillingReceipt>{
   await lockScope(client,scope);
   const args=[scope.organisationId,scope.legalBusinessId];
   if(command.type==='ensure_business')await client.query('INSERT INTO billing_businesses(organisation_id,legal_business_id) VALUES($1,$2) ON CONFLICT DO NOTHING',args);
   const business=await readBusiness(client,scope,'NO KEY UPDATE');
   // Parent locking serialises first state creation before event identity is inspected.
   const source=event.source;
   const identity=source.kind==='internal'?['billing_internal',...args,event.key]:['billing_provider',source.provider,source.accountId,event.key];
   await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext($1))",[canonical(identity)]);
   const previous=(await client.query(source.kind==='internal'
    ?"SELECT * FROM billing_events WHERE source='internal' AND organisation_id=$1 AND legal_business_id=$2 AND event_key=$3"
    :"SELECT * FROM billing_events WHERE source='provider' AND provider=$1 AND provider_account_id=$2 AND event_key=$3",
    source.kind==='internal'?[...args,event.key]:[source.provider,source.accountId,event.key])).rows[0];
   if(previous){
    if(previous.organisation_id!==scope.organisationId||previous.legal_business_id!==scope.legalBusinessId||previous.occurred_at.toISOString()!==event.occurredAt||canonical(previous.command)!==canonical(command))throw new BillingError('billing_event_conflict');
    return {eventId:previous.id,value:previous.result};
   }
   const eventId=randomUUID();
   const value=command.type==='ensure_business'||command.type==='set_method'||command.type==='anchor'
    ?await applyBusiness(client,scope,eventId,command,business)
    :command.type==='freeze_charge'||command.type==='begin_attempt'||command.type==='observe_payment'
    ?await applyPaymentCommand({client,scope,eventId,occurredAt:event.occurredAt,source},command)
    :command.type==='hosted_day'?await applyVenueCommand({client,scope,eventId,occurredAt:event.occurredAt},command)
    :await applyPermissionTransition({client,scope,eventId,occurredAt:event.occurredAt},command,enrol);
   if(command.type==='begin_attempt'||command.type==='observe_payment'&&command.expectedRevision!==null&&command.state==='succeeded')
    await this.firstPayment(client,scope,value as PaymentView,command.type==='begin_attempt');
   const inserted=await client.query(`INSERT INTO billing_events(id,organisation_id,legal_business_id,source,provider,provider_account_id,event_key,occurred_at,command,result)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,[eventId,...args,source.kind,source.kind==='provider'?source.provider:null,source.kind==='provider'?source.accountId:null,event.key,event.occurredAt,command,value]);
   if(!inserted.rowCount)throw new BillingError('billing_event_conflict');
   return {eventId,value};
 }
}
