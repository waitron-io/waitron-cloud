import type {BankStep} from './billing-bank-step.ts';
import {refreshDeadline} from './billing-method-providers.ts';
import {collectFirstPayment,otherPayment,type FirstBill} from './billing-sandbox-payment.ts';
import {organisationScopeSql} from '@waitron-cloud/identity';
import {createHash,randomUUID} from 'node:crypto';
import type {Context} from 'hono';
import type {Pool,PoolClient} from 'pg';
import {resolveSession} from '@waitron-cloud/identity';
import {taxNumberInUse,trialReminderDates,addDays,nextRenewalAfter,BillingStore,BillingError,LifecycleStore,LifecycleError,lifecycleDownloadDeadline,requireConnectionProof,transaction,readBillingVenue,readBillingPrice,chargeTotals,readVenueHistory,effectiveVenueLevel,mayStartTrial,validateSpanishNif,type TrialView,type BillingLevel} from '@waitron-cloud/registration';
import {readAccountBody} from './request.ts';
import {readSessionCookie} from './cookies.ts';
import {AccountHttpError} from './errors.ts';
import type {BillingMethodsOptions} from './billing-methods.ts';
import type {BillingAccountOptions} from './config.ts';
import type {RateRule} from './rate-limit.ts';

const backupEndPath='/api/account/billing/schedule-test-backup-end';
const backupEndOperation='894e1a8b-639f-40a3-808a-8f9a4f6e70d7';
const choosePath='/api/account/billing/start';
const stopPath='/api/account/billing/stop',keepPath='/api/account/billing/keep';
export const billingAccountPaths=[stopPath,keepPath,choosePath,'/api/account/billing/read','/api/account/billing/start-trial','/api/account/billing/tax/save',backupEndPath];
type VenueRow={id:string;organisation_id:string;legal_business_id:string;environment:string};
type ListedVenueRow=VenueRow&{cancelled:boolean;plan_chosen:boolean|null;display_name:string|null;setup_address:string[]|null};
type TaxProfile={legalName:string|null;address:string|null;taxNumber:string|null};
type ConnectedPrice={currency:'EUR';netCents:number;grossCents:number};
type MethodPanel={lastFour?:string;selected:'card'|'direct_debit'|null;setup:{kind:'card'|'direct_debit';state:'pending'|'failed'|'verified'}|null};
type BackupDates={effectiveEndAt:string;deadlineAt:string};
type ExitState={revision:number;blocked:boolean;effective_end_at:Date|null;deadline_at:Date|null};
export type BillingAccountView={venues:{venueId:string;venueName?:string;level:BillingLevel;trial:TrialView|null;endedTrialLastDay?:string;lastTrialWeek?:true;canStartTrial:boolean;planChosen?:boolean;planEnded?:true;debitSentOn?:string;debitLastDay?:string;stoppingOn?:string;planChangeUnavailable?:true;stoppedLastDay?:string;sharedLastDay?:string;paymentPending?:true;dueNowCents?:number;quotedLastDay?:string;firstPayment?:{grossCents:number;state:string;bankStep?:BankStep};lastPaidDay?:string;connectedPrice?:ConnectedPrice;paymentMethods?:MethodPanel;taxProfile?:TaxProfile;backupEnd?:BackupDates&{scheduled:boolean}}[]};
function denied():never{throw new AccountHttpError(403,'permission_denied');}
function conflict():never{throw new AccountHttpError(409,'conflict');}
async function verified(client:PoolClient,accountId:string):Promise<void>{
 if(!(await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 AND email_verified_at IS NOT NULL FOR SHARE',[accountId])).rowCount)denied();
}
async function membership(client:PoolClient,accountId:string,organisationId:string):Promise<void>{
 if(!(await client.query(`SELECT account_id FROM organisation_memberships WHERE account_id=$1 AND organisation_id=$2 AND is_owner AND ${organisationScopeSql('account_id','organisation_id')} FOR SHARE`,[accountId,organisationId])).rowCount)denied();
}
async function exitState(client:PoolClient,venueId:string,lock=false):Promise<ExitState|undefined>{
 const {rows:[state]}=await client.query<ExitState>(`SELECT l.revision, o.effective_end_at, o.deadline_at,
  (l.state<>'active' OR l.effective_end_at IS NOT NULL OR EXISTS(SELECT 1 FROM data_lifecycle_operations
   WHERE venue_id=l.venue_id AND kind IN ('cancel','delete'))) AS blocked
  FROM data_lifecycles l LEFT JOIN data_lifecycle_operations o ON o.venue_id=l.venue_id AND o.operation_id=$2 AND o.kind='cancel' AND o.effective_end_at=l.effective_end_at
  WHERE l.venue_id=$1 ${lock?'FOR UPDATE OF l':''}`,[venueId,backupEndOperation]);
 return state;
}
function savedBackupEnd(state:ExitState|undefined):BackupDates|undefined{
 if(state?.effective_end_at&&state.deadline_at)return {effectiveEndAt:state.effective_end_at.toISOString(),deadlineAt:state.deadline_at.toISOString()};
}
async function monthCommitted(client:PoolClient,venue:VenueRow,from:string){
 const {rows:[row]}=await client.query(`SELECT v.plan_chosen,(v.level='connected' OR EXISTS(SELECT 1 FROM billing_charges c JOIN billing_payment_attempts a
    ON (a.organisation_id,a.legal_business_id,a.charge_id)=(c.organisation_id,c.legal_business_id,c.id)
    WHERE c.organisation_id=$1 AND c.legal_business_id=$2 AND c.first_venue_id=$3 AND a.state IN ('pending','succeeded'))) AS committed
  FROM billing_venues v
  WHERE v.organisation_id=$1 AND v.legal_business_id=$2 AND v.venue_id=$3`,
  [venue.organisation_id,venue.legal_business_id,venue.id]);
 return row?.committed||row?.plan_chosen&&!!await otherPayment(client,
  {organisationId:venue.organisation_id,legalBusinessId:venue.legal_business_id},venue.id,from);
}
async function scheduleBackupEnd(client:PoolClient,store:LifecycleStore,accountId:string,token:string,csrfToken:string,venueId:string,trialEndsOn:string){
 const proof=async()=>{if((await requireConnectionProof(client,token,csrfToken)).accountId!==accountId)denied();};
 await proof();
 await verified(client,accountId);
 const {rows:[venue]}=await client.query<VenueRow>("SELECT id,organisation_id,legal_business_id,environment FROM venues WHERE id=$1 AND environment='test'",[venueId]);
 if(!venue)denied();
 await membership(client,accountId,venue.organisation_id);
 if(!(await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[venue.organisation_id])).rowCount)denied();
 const scope=[venue.organisation_id,venue.legal_business_id,venueId];
 if(!(await client.query("SELECT id FROM venues WHERE organisation_id=$1 AND legal_business_id=$2 AND id=$3 AND environment='test' FOR UPDATE",scope)).rowCount)denied();
 const state=await exitState(client,venueId,true),saved=savedBackupEnd(state),effectiveEndAt=`${trialEndsOn}T00:00:00.000Z`;
 if(saved){
  if(saved.effectiveEndAt!==effectiveEndAt)conflict();
  await proof();
  return {venueId,...saved};
 }
 if(state?.blocked)conflict();
 const {rows:[trial]}=await client.query<{ends_on:string}>(`SELECT ends_on::text FROM billing_trials
  WHERE organisation_id=$1 AND legal_business_id=$2 AND venue_id=$3 AND level='connected' AND state='active'
   AND (clock_timestamp() AT TIME ZONE 'UTC')::date>=started_on AND (clock_timestamp() AT TIME ZONE 'UTC')::date<ends_on FOR SHARE`,scope);
 if(trial?.ends_on!==trialEndsOn||await monthCommitted(client,venue,trialEndsOn))conflict();
 await store.requestOn(client,{venueId,operationId:backupEndOperation,expectedRevision:state?.revision??0,kind:'cancel',
  fingerprint:createHash('sha256').update(trialEndsOn).digest('hex'),effectiveEndAt});
 const dates=savedBackupEnd(await exitState(client,venueId));
 if(!dates)conflict();
 // A request that waited for locks cannot commit using proof or a trial that expired in the meantime.
 await proof();
 if(!(await client.query('SELECT 1 WHERE clock_timestamp()<$1::timestamptz',[effectiveEndAt])).rowCount)conflict();
 return {venueId,...dates};
}
function monthlyPrice(venueId:string,price:Awaited<ReturnType<typeof readBillingPrice>>):ConnectedPrice{
  const {netCents,grossCents}=chargeTotals([{venueId,kind:'connected_month',quantity:1,cents:price.prices.connectedMonthlyCents}],price.vatRateBasisPoints);
  return {currency:price.currency,netCents,grossCents};
}
async function readConnectedPrice(client:PoolClient,venueId:string,on:string):Promise<ConnectedPrice|undefined>{
 try{
  const price=await readBillingPrice(client,{on});
  return monthlyPrice(venueId,price);
 }catch(error){
  if(error instanceof BillingError&&error.code==='billing_price_unavailable')return undefined;
  throw error;
 }
}
async function alreadyPaid(client:PoolClient,scope:{organisationId:string;legalBusinessId:string},today:string,
 paid:Awaited<ReturnType<typeof readVenueHistory>>['paid']){
 const periods=paid.filter(p=>p.level==='connected'&&p.from<=today&&today<p.until);
 return periods.length&&(await client.query(`SELECT 1 FROM billing_payment_attempts
  WHERE organisation_id=$1 AND legal_business_id=$2 AND state='succeeded' AND charge_id=ANY($3::uuid[])`,
  [scope.organisationId,scope.legalBusinessId,periods.map(p=>p.chargeId)])).rowCount;
}
async function reserveFirstPayment(client:PoolClient,store:BillingStore,lifecycle:LifecycleStore,venue:VenueRow,methodId:string,today:string,expected:string,prepare:boolean){
 const scope={organisationId:venue.organisation_id,legalBusinessId:venue.legal_business_id};
 const args=[scope.organisationId,scope.legalBusinessId,venue.id];
 const history=await readVenueHistory({client,scope},venue.id);
 const trial=activeConnectedTrial(history.trials,today);
 const from=trial?.endsOn??today;
 if(trial&&(await exitState(client,venue.id,true))?.blocked)conflict();
 const existing=await client.query(`SELECT c.id,c.gross_cents,a.state FROM billing_charges c
  LEFT JOIN billing_payment_attempts a ON (a.organisation_id,a.legal_business_id,a.charge_id)=(c.organisation_id,c.legal_business_id,c.id)
  WHERE c.organisation_id=$1 AND c.legal_business_id=$2 AND c.first_venue_id=$3
   AND (c.renewal_date=$4 OR a.state='pending')`,[...args,from]);
 const pending=existing.rows.some(row=>row.state==='pending');
 const current=await readBillingVenue({client,scope},venue.id);
 if(current.scheduledLevel==='registered')conflict();
 if((current.level==='connected'||pending)&&(await client.query('SELECT 1 FROM billing_venues WHERE organisation_id=$1 AND legal_business_id=$2 AND venue_id=$3 AND plan_chosen',args)).rowCount)return;
 const ended=history.trials.find(t=>t.level==='connected'&&t.state!=='converted'&&t.endsOn<=today);
 const paid=history.paid.filter(p=>p.level==='connected');
 if(!trial&&!ended&&!paid.length)conflict();
 const covered=await alreadyPaid(client,scope,from,paid);
 if(current.level!=='registered'&&!(current.level==='connected'&&(pending||covered)))conflict();
 const sibling=covered?'succeeded':pending?'pending':(await otherPayment(client,scope,venue.id,from))?.state;
 const price=await readBillingPrice(client,{on:from});
 const due=sibling?0:existing.rows[0]?.gross_cents??monthlyPrice(venue.id,price).grossCents;
 if(String(due)!==expected)conflict();
 if(!sibling&&prepare)return {methodId};
 if(current.level==='registered'&&ended&&!paid.length&&!current.lapsedOn){
  const end=new Date(ended.endsOn+'T00:00:00Z');
  if(lifecycleDownloadDeadline(end).toISOString().slice(0,10)<=today){
   const exit=(await client.query('SELECT revision, state, deadline_at FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[venue.id])).rows[0];
   if(!exit||exit.state==='active'&&!exit.deadline_at){
    const operationId=randomUUID();
    await lifecycle.requestOn(client,{venueId:venue.id,kind:'cancel',operationId,expectedRevision:exit?.revision??0,
     fingerprint:createHash('sha256').update(operationId).digest('hex'),effectiveEndAt:end.toISOString()});
   }
  }
 }
 await client.query('UPDATE billing_venues SET plan_chosen=true WHERE organisation_id=$1 AND legal_business_id=$2 AND venue_id=$3',args);
 if(sibling){
  await store.checkRestartOn(client,scope,venue.id,sibling==='succeeded'?from:null,'start');
  return;
 }
 const event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
 const chargeId=existing.rows[0]?.id??randomUUID();
 if(!existing.rowCount){
  await store.executeOn(client,scope,event(),{type:'freeze_charge',kind:'renewal',chargeId,firstVenueId:venue.id,
   renewalDate:from,connectedUntil:nextRenewalAfter(Number(from.slice(8)),from),
   window:{from,through:from},priceRevision:price.revision});
 }
 const attemptId=randomUUID();
 await store.executeOn(client,scope,event(),{type:'begin_attempt',chargeId,methodId,attemptId,requestKey:randomUUID()});
 return {scope,venueId:venue.id,chargeId,attemptId};
}
function activeConnectedTrial(trials:readonly TrialView[],today:string){
 return trials.find(trial=>trial.level==='connected'&&trial.state==='active'&&trial.startedOn<=today&&today<trial.endsOn)??null;
}
// Once joined, the venue keeps its month even if the paying venue leaves.
async function joinedUntil(client:PoolClient,scope:{organisationId:string;legalBusinessId:string},venueId:string,joined:string|null,today:string){
 if(!joined)return;
 return (await client.query(`SELECT max(p.until_date)::text AS day FROM billing_paid_periods p
  JOIN billing_payment_attempts a ON (a.organisation_id,a.legal_business_id,a.id)=(p.organisation_id,p.legal_business_id,p.attempt_id)
  WHERE p.organisation_id=$1 AND p.legal_business_id=$2 AND p.venue_id<>$3 AND p.level='connected'
   AND p.from_date<=$4 AND p.until_date>$4 AND p.until_date>$5 AND a.state='succeeded'`,
  [scope.organisationId,scope.legalBusinessId,venueId,joined,today])).rows[0].day as string|null;
}
async function changeConnectedPlan(client:PoolClient,store:BillingStore,row:VenueRow,keep:boolean){
 const scope={organisationId:row.organisation_id,legalBusinessId:row.legal_business_id},venueId=row.id;
 const args=[scope.organisationId,scope.legalBusinessId,venueId];
 const plan=(await client.query(`SELECT b.plan_chosen,(clock_timestamp() AT TIME ZONE 'UTC')::date::text AS today
  FROM billing_venues b WHERE b.organisation_id=$1 AND b.legal_business_id=$2 AND b.venue_id=$3
   AND NOT EXISTS(SELECT 1 FROM installations WHERE venue_id=$3 AND superseded_by IS NULL AND portal_removed_at IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM data_lifecycles WHERE venue_id=$3 AND state<>'active') FOR UPDATE`,args)).rows[0];
 const venue=await readBillingVenue({client,scope},venueId);
 if(!plan||plan.plan_chosen===keep)conflict();
 if(venue.level==='registered'&&!keep&&activeConnectedTrial((await readVenueHistory({client,scope},venueId)).trials,plan.today)){
  if((await client.query(`SELECT 1 FROM billing_charges c JOIN billing_payment_attempts a
   ON (a.organisation_id,a.legal_business_id,a.charge_id)=(c.organisation_id,c.legal_business_id,c.id)
   WHERE c.organisation_id=$1 AND c.legal_business_id=$2 AND c.first_venue_id=$3 AND a.state='pending'`,args)).rowCount)conflict();
  await client.query('UPDATE billing_venues SET plan_chosen=false WHERE organisation_id=$1 AND legal_business_id=$2 AND venue_id=$3',args);
  return;
 }
 if(venue.level!=='connected'||venue.lapsedOn||venue.scheduledLevel&&venue.scheduledLevel!=='registered')conflict();
 const until=(await client.query(`SELECT max(c.connected_until)::text AS day FROM billing_charges c
  JOIN billing_payment_attempts a ON (a.organisation_id,a.legal_business_id,a.charge_id)=(c.organisation_id,c.legal_business_id,c.id)
  JOIN billing_payment_methods m ON (m.organisation_id,m.legal_business_id,m.id)=(a.organisation_id,a.legal_business_id,a.method_id)
  WHERE c.organisation_id=$1 AND c.legal_business_id=$2 AND c.first_venue_id=$3 AND c.connected_until>$4
   AND (a.state='succeeded' OR a.state='pending' AND a.provider_payment_id IS NOT NULL AND m.kind='direct_debit')`,
  [...args,plan.today])).rows[0].day??await joinedUntil(client,scope,venueId,venue.connectedFrom,plan.today);
 if(!until||venue.scheduledOn!==(keep?until:null))conflict();
 await store.executeOn(client,scope,{key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal'}},
  {type:'set_venue',venueId,expectedRevision:venue.revision,value:{level:'connected',connectedFrom:venue.connectedFrom,
   lapsedOn:null,scheduledLevel:keep?null:'registered',scheduledOn:keep?null:until}});
 await client.query('UPDATE billing_venues SET plan_chosen=$4 WHERE organisation_id=$1 AND legal_business_id=$2 AND venue_id=$3',[...args,keep]);
}
async function readView(client:PoolClient,accountId:string,methodsEnabled=false,backupEndEnabled=false,pending?:FirstBill[],steps?:Map<string,BankStep>):Promise<BillingAccountView>{
 await verified(client,accountId);
 const venues=(await client.query<ListedVenueRow>(`SELECT v.id,v.organisation_id,v.legal_business_id,v.environment,v.display_name,v.setup_address,b.plan_chosen,
  EXISTS(SELECT 1 FROM data_lifecycles WHERE venue_id=v.id AND state<>'active') AS cancelled FROM venues v
  LEFT JOIN billing_venues b ON b.venue_id=v.id AND b.organisation_id=v.organisation_id AND b.legal_business_id=v.legal_business_id
  JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.account_id=$1 AND m.is_owner AND ${organisationScopeSql('m.account_id','m.organisation_id')}
  LEFT JOIN installations i ON i.venue_id=v.id AND i.superseded_by IS NULL
  WHERE i.portal_removed_at IS NULL ORDER BY v.id`,[accountId])).rows;
 for(const organisationId of [...new Set(venues.map(row=>row.organisation_id))].sort())await membership(client,accountId,organisationId);
 const today=(await client.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day;
 const pricedVenue=venues.find(row=>row.environment==='test');
 const connectedPrice=pricedVenue?await readConnectedPrice(client,pricedVenue.id,today):undefined;
 const result:BillingAccountView={venues:[]};
 for(const row of venues){
  const scope={organisationId:row.organisation_id,legalBusinessId:row.legal_business_id},context={client,scope};
  const venue=await readBillingVenue(context,row.id),history=await readVenueHistory(context,row.id);
  const trial=activeConnectedTrial(history.trials,today);
  const ended=history.trials.find(item=>item.level==='connected'&&item.state!=='converted'&&item.endsOn<=today);
  let backupEnd:BackupDates&{scheduled:boolean}|undefined;
  if(backupEndEnabled&&row.environment==='test'){
   const state=await exitState(client,row.id),saved=savedBackupEnd(state);
   if(saved)backupEnd={...saved,scheduled:true};
   else if(trial&&!state?.blocked&&!await monthCommitted(client,row,trial.endsOn)){
    const end=new Date(`${trial.endsOn}T00:00:00.000Z`);
    backupEnd={effectiveEndAt:end.toISOString(),deadlineAt:lifecycleDownloadDeadline(end).toISOString(),scheduled:false};
   }
  }
  let paymentMethods:MethodPanel|undefined;
  if(methodsEnabled&&row.environment==='test'){
   const method=(await client.query(`SELECT selected.kind AS selected,selected.last_four,setup.kind AS setup_kind,
    completed.id AS completed
    FROM legal_businesses business
    LEFT JOIN billing_businesses billing ON billing.organisation_id=business.organisation_id AND billing.legal_business_id=business.id
    LEFT JOIN billing_payment_methods selected ON selected.organisation_id=business.organisation_id AND selected.legal_business_id=business.id AND selected.id=billing.current_method_id
    LEFT JOIN billing_method_setups setup ON setup.organisation_id=business.organisation_id AND setup.legal_business_id=business.id AND setup.owner_id=$3
    LEFT JOIN billing_payment_methods completed ON completed.organisation_id=business.organisation_id AND completed.legal_business_id=business.id AND completed.id=setup.method_id
    WHERE business.organisation_id=$1 AND business.id=$2`,[scope.organisationId,scope.legalBusinessId,accountId])).rows[0];
   // A saved intent does not say whether the provider is still working or has refused it.
   paymentMethods={...(method?.last_four?{lastFour:method.last_four}:{}),selected:method?.selected??null,setup:method?.setup_kind?{kind:method.setup_kind,
    state:method.completed?'verified':'pending'}:null};
  }
  const taxProfile=row.environment==='test'?(await client.query<TaxProfile>(`SELECT name AS "legalName",billing_address AS address,tax_number AS "taxNumber"
   FROM legal_businesses b WHERE b.id=$1 AND b.organisation_id=$2 AND NOT EXISTS(
    SELECT 1 FROM venues v WHERE v.legal_business_id=b.id AND v.organisation_id=b.organisation_id AND v.environment<>'test')`,[row.legal_business_id,row.organisation_id])).rows[0]:undefined;
  if(paymentMethods&&taxProfile&&!taxProfile.address?.trim()){
   taxProfile.address=row.setup_address?.map(part=>part.trim()).filter(Boolean).join(', ')||null;
  }
  const first=methodsEnabled&&taxProfile?(await client.query(`SELECT c.id,c.gross_cents,c.net_cents,c.connected_until::text,c.renewal_date::text,a.id AS attempt,a.state,
   CASE WHEN a.state='pending' AND a.provider_payment_id IS NOT NULL AND m.kind='direct_debit'
    THEN (e.occurred_at AT TIME ZONE 'UTC')::date::text END AS debit_sent_on,
   a.state='failed' AND EXISTS(SELECT 1 FROM billing_events started
    WHERE started.organisation_id=a.organisation_id AND started.legal_business_id=a.legal_business_id
     AND started.source='internal' AND started.event_key='debit-service:'||a.id::text) AS plan_ended
   FROM billing_charges c JOIN billing_payment_attempts a
    ON (a.organisation_id,a.legal_business_id,a.charge_id)=(c.organisation_id,c.legal_business_id,c.id)
   JOIN billing_payment_methods m ON (m.organisation_id,m.legal_business_id,m.id)=(a.organisation_id,a.legal_business_id,a.method_id)
   JOIN billing_events e ON (e.organisation_id,e.legal_business_id,e.id)=(a.organisation_id,a.legal_business_id,a.event_id)
   WHERE c.organisation_id=$1 AND c.legal_business_id=$2 AND c.first_venue_id=$3
   ORDER BY c.renewal_date DESC,(a.state='pending') DESC,e.occurred_at DESC LIMIT 1`,
   [scope.organisationId,scope.legalBusinessId,row.id])).rows[0]:undefined;
  if(first?.state==='pending')pending?.push({scope,venueId:row.id,chargeId:first.id,attemptId:first.attempt});
  const bankStep=first?.state==='pending'?steps?.get(first.attempt):undefined;
  const from=trial?.endsOn??today;
  const shownPrice=first?.state==='failed'&&first.renewal_date===from
   ?{currency:'EUR' as const,netCents:Number(first.net_cents),grossCents:Number(first.gross_cents)}:trial?await readConnectedPrice(client,row.id,from):connectedPrice;
  const until=history.paid.filter(p=>p.level==='connected'&&p.from<=from&&from<p.until).map(p=>p.until).sort().at(-1);
  // The preceding revision keeps the scheduled date even for a shared month without a payment of its own.
  const stopped=paymentMethods&&venue.level==='registered'&&!venue.lapsedOn&&venue.revision>1?
   (await client.query(`SELECT result->>'scheduledOn' AS due FROM billing_events
    WHERE organisation_id=$1 AND legal_business_id=$2 AND source='internal' AND command->>'type'='set_venue'
     AND result->>'venueId'=$3 AND result->>'revision'=$4 AND result->>'scheduledLevel'='registered'
     AND result->>'scheduledOn'<=$5`,[scope.organisationId,scope.legalBusinessId,row.id,String(venue.revision-1),today])).rows[0]:undefined;
  let dueNowCents:number|undefined,sharedLastDay:string|undefined,paymentPending=false;
  if(paymentMethods&&taxProfile&&shownPrice){
   const covered=first?.state==='pending'||await alreadyPaid(client,scope,from,history.paid);
   const other=covered?null:await otherPayment(client,scope,row.id,from);
   paymentPending=other?.state==='pending';
   if(venue.level==='connected'&&!covered){
    const shared=await joinedUntil(client,scope,row.id,venue.connectedFrom,today);
    if(shared)sharedLastDay=addDays(shared,-1);
   }
   dueNowCents=covered||other?0:shownPrice.grossCents;
  }
  const unavailable=row.cancelled||venue.scheduledOn&&venue.scheduledOn<=today||first?.debit_sent_on&&first.connected_until<=today;
  result.venues.push({...(paymentMethods&&unavailable?{planChangeUnavailable:true as const}:{}),...(first?.debit_sent_on?{debitSentOn:first.debit_sent_on,debitLastDay:addDays(first.connected_until,-1)}:{}),
   ...(stopped?{stoppedLastDay:addDays(stopped.due,-1)}:{}),
   ...(trial&&dueNowCents?{quotedLastDay:addDays(nextRenewalAfter(Number(from.slice(8)),from),-1)}:{}),
   ...(sharedLastDay?{sharedLastDay}:{}),
   ...(paymentMethods&&!unavailable&&venue.scheduledLevel==='registered'&&venue.scheduledOn?{stoppingOn:addDays(venue.scheduledOn,-1)}:{}),
   ...(venue.lapsedOn&&first?.plan_ended&&venue.level==='registered'?{planEnded:true as const}:{}),...(paymentPending?{paymentPending:true as const}:{}),...(dueNowCents===undefined?{}:{dueNowCents}),...(first?{firstPayment:{grossCents:Number(first.gross_cents),state:first.state,...(bankStep?{bankStep}:{})},
   ...(until?{lastPaidDay:addDays(until,-1)}:{})}:{}),...(row.environment==='test'&&shownPrice?{connectedPrice:shownPrice}:{}),
   ...(paymentMethods?{paymentMethods,planChosen:row.plan_chosen??false}:{}),...(taxProfile?{taxProfile}:{}),venueId:row.id,...(row.display_name?{venueName:row.display_name}:{}),level:effectiveVenueLevel(venue.level,history.trials,today),
   ...(backupEnd?{backupEnd}:{}),trial,
   ...(trial&&today>=trialReminderDates(trial.endsOn)[0]?{lastTrialWeek:true as const}:{}),
   ...(ended?{endedTrialLastDay:addDays(ended.endsOn,-1)}:{}),
   canStartTrial:row.environment==='test'&&mayStartTrial('connected',{trialled:history.trials.map(trial=>trial.level),paid:history.paid.map(period=>period.level)})});
 }
 return result;
}
export async function billingAccountResponse(c:Context,options:{pool:Pool;origin:string;consume:(rules:RateRule[])=>Promise<void>;billing?:Readonly<BillingAccountOptions>;methods?:Readonly<BillingMethodsOptions>;backupEndEnabled?:boolean}):Promise<Response>{
 const deadline=AbortSignal.timeout(11000);
 const {pool,origin,consume,billing}=options;
 if(c.req.method!=='POST')throw new AccountHttpError(405,'method_not_allowed');
 if(c.req.header('origin')!==origin)throw new AccountHttpError(403,'forbidden');
 if(!billing)throw new AccountHttpError(503,'temporarily_unavailable');
 const token=readSessionCookie(c,new URL(origin).protocol==='https:')??'',proof={touch:false,csrfToken:c.req.header('x-csrf-token')??''};
 const initial=await transaction(pool,client=>resolveSession(client,token,proof));
 if(!billing.accountIds.includes(initial.accountId))denied();
 await consume([{scope:'billing-account',subject:initial.accountId,limit:30,windowSeconds:60}]);
 const choose=c.req.path===choosePath;
 const keep=c.req.path===keepPath,changePlan=keep||c.req.path===stopPath;
 if((choose||changePlan)&&!options.methods)throw new AccountHttpError(503,'temporarily_unavailable');
 const start=c.req.path==='/api/account/billing/start-trial',saveTax=c.req.path==='/api/account/billing/tax/save',schedule=c.req.path===backupEndPath;
 if(schedule&&!options.backupEndEnabled)throw new AccountHttpError(503,'temporarily_unavailable');
 const body=await readAccountBody(c.req.raw,saveTax?['venueId','legalName','address','taxNumber']:schedule?['venueId','trialEndsOn']:choose?['venueId','dueNowCents']:start||changePlan?['venueId']:[]);
 if(choose&&!/^(0|[1-9][0-9]*)$/.test(body.dueNowCents!))throw new AccountHttpError(400,'invalid_input');
 if((start||saveTax||schedule||choose||changePlan)&&!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(body.venueId!))throw new AccountHttpError(400,'invalid_input');
 if(schedule&&(!/^\d{4}-\d{2}-\d{2}$/.test(body.trialEndsOn!)||!Number.isFinite(Date.parse(body.trialEndsOn!))||new Date(body.trialEndsOn!).toISOString().slice(0,10)!==body.trialEndsOn))throw new AccountHttpError(400,'invalid_input');
 if(saveTax)for(const [field,limit] of Object.entries({legalName:200,address:600,taxNumber:32})){
  const value=body[field]!;if(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)||!value.trim()||value.trim().length>limit)throw new AccountHttpError(400,'invalid_input');
  body[field]=value.trim();
 }
 const steps=new Map<string,BankStep>();
 const read=(pending?:FirstBill[])=>transaction(pool,async client=>{
  const session=await resolveSession(client,token,proof);if(session.accountId!==initial.accountId)denied();
  const view=await readView(client,session.accountId,!!options.methods,options.backupEndEnabled,pending,steps);await resolveSession(client,token,proof);return view;
 });
 try{
  if(schedule)return c.json(await transaction(pool,client=>scheduleBackupEnd(client,new LifecycleStore(pool),initial.accountId,token,proof.csrfToken,body.venueId!,body.trialEndsOn!)));
  if(saveTax||choose||changePlan){
   const save=(preparedId?:string)=>transaction(pool,async client=>{
    if(saveTax)await client.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR UPDATE',[initial.accountId]);
    let bill:FirstBill|{methodId:string;kind:'card'|'direct_debit';providerAccountId:string}|undefined;
    const session=await resolveSession(client,token,proof);if(session.accountId!==initial.accountId)denied();
    await verified(client,session.accountId);
    const venue=(await client.query<VenueRow>('SELECT id,organisation_id,legal_business_id,environment FROM venues WHERE id=$1',[body.venueId])).rows[0];
    if(!venue||venue.environment!=='test')denied();
    await membership(client,session.accountId,venue.organisation_id);
    await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[venue.organisation_id]);
    const business=(await client.query<{country_code:string|null;name:string|null;billing_address:string|null;tax_number:string|null}>('SELECT country_code,name,billing_address,tax_number FROM legal_businesses WHERE id=$1 AND organisation_id=$2 FOR UPDATE',[venue.legal_business_id,venue.organisation_id])).rows[0];
    if(!business)denied();
    // The business lock prevents a new venue's foreign-key check from passing during the save.
    const current=await client.query(`SELECT id FROM venues WHERE id=$1 AND organisation_id=$2 AND legal_business_id=$3 AND environment='test'
     AND NOT EXISTS(SELECT 1 FROM venues WHERE organisation_id=$2 AND legal_business_id=$3 AND environment<>'test') FOR UPDATE`,[venue.id,venue.organisation_id,venue.legal_business_id]);
    if(!current.rowCount)denied();
    if(changePlan){
     await changeConnectedPlan(client,new BillingStore(pool),venue,keep);
    }else if(choose){
     if(!business.name?.trim()||!business.billing_address?.trim()||!business.tax_number?.trim()
      ||business.country_code==='ES'&&!validateSpanishNif(business.tax_number).valid)conflict();
     const scope=[venue.organisation_id,venue.legal_business_id];
     const method=await client.query(`SELECT m.id,m.kind,m.provider_account_id FROM billing_businesses b JOIN billing_payment_methods m
      ON m.organisation_id=b.organisation_id AND m.legal_business_id=b.legal_business_id AND m.id=b.current_method_id
      WHERE b.organisation_id=$1 AND b.legal_business_id=$2 AND
       ((m.kind='card' AND m.provider='sumup' AND m.provider_account_id=$3)
        OR (m.kind='direct_debit' AND m.provider='stripe' AND m.provider_account_id=$4)) FOR SHARE OF b`,
      [...scope,options.methods!.sumupAccount,options.methods!.stripeAccount]);
     if(!method.rowCount)conflict();
     const today=(await client.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day;
     if(!options.methods!.client[method.rows[0].kind==='card'?'card':'debit'])conflict();
     const selected=method.rows[0];
     if(preparedId&&preparedId!==selected.id)conflict();
     const result=await reserveFirstPayment(client,new BillingStore(pool),new LifecycleStore(pool),venue,selected.id,today,body.dueNowCents!,!preparedId&&!!options.methods!.client.prepare);
     bill=result&&'methodId' in result?{...result,kind:selected.kind,providerAccountId:selected.provider_account_id}:result;
    }else{
     if(business.country_code==='ES'&&!validateSpanishNif(body.taxNumber!).valid)throw new AccountHttpError(400,'invalid_input');
     if(await taxNumberInUse(client,session.accountId,venue.organisation_id,business.country_code,body.taxNumber!))
      throw new AccountHttpError(409,'duplicate_tax_number');
     await client.query('UPDATE legal_businesses SET name=$1,billing_address=$2,tax_number=$3 WHERE id=$4 AND organisation_id=$5',
      [body.legalName,body.address,body.taxNumber,venue.legal_business_id,venue.organisation_id]);
    }
    await resolveSession(client,token,proof);return bill;
   });
   const reserved=await save();
   if(reserved){
    const methods=options.methods!;
    if('methodId' in reserved){
     // Verify the provider outside the locks, then repeat admission before reserving any payment.
     const checked=await methods.client.prepare!(reserved);
     const bill=await save(reserved.methodId);
     if(bill&&'attemptId' in bill)await collectFirstPayment(pool,{...methods,client:{...methods.client,...checked}},bill,true,steps);
    }else await collectFirstPayment(pool,methods,reserved,true,steps);
   }
   return c.json(await read());
  }
  if(!start){
   const pending:FirstBill[]=[];
   const view=await read(pending);
   for(const bill of pending){
    if(deadline.aborted)return c.json(view);
    try{await refreshDeadline.run(deadline,()=>collectFirstPayment(pool,options.methods!,bill,false,steps));}
    catch(error){
     if(!(error instanceof Error&&error.message==='billing_methods.provider_mismatch'))throw error;
    }
   }
   return c.json(pending.length&&!deadline.aborted?await read():view);
  }
  const store=new BillingStore(pool);
  return c.json(await transaction(pool,async client=>{
   const session=await resolveSession(client,token,proof);if(session.accountId!==initial.accountId)denied();
   await verified(client,session.accountId);
   const venue=(await client.query<VenueRow>('SELECT id,organisation_id,legal_business_id,environment FROM venues WHERE id=$1',[body.venueId])).rows[0];
   if(!venue||venue.environment!=='test')denied();
   await membership(client,session.accountId,venue.organisation_id);
   const scope={organisationId:venue.organisation_id,legalBusinessId:venue.legal_business_id};
   const event=()=>({key:randomUUID(),occurredAt:new Date().toISOString(),source:{kind:'internal' as const}});
   await store.executeOn(client,scope,event(),{type:'ensure_business'});
   const now:Date=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now,on=now.toISOString().slice(0,10);
   await store.transitionOn(client,scope,{key:randomUUID(),occurredAt:now.toISOString(),source:{kind:'internal'}},{type:'start_trial',venueId:venue.id,level:'connected',on});
   // The transition holds the same venue lock as removal, so a conflict rolls back the trial.
   if((await client.query(`SELECT 1 FROM installations WHERE venue_id=$1 AND superseded_by IS NULL
    AND portal_removed_at IS NOT NULL`,[venue.id])).rowCount)conflict();
   const view=await readView(client,session.accountId,!!options.methods,options.backupEndEnabled);
   await resolveSession(client,token,proof);
   const finalDay=(await client.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day;
   if(finalDay!==on)throw new AccountHttpError(409,'conflict');
   return view;
  }));
 }catch(error){
  if(schedule&&(error instanceof LifecycleError||error instanceof AccountHttpError&&error.status===409))conflict();
  if(error instanceof BillingError){
   if(error.code==='billing_scope_not_found')denied();
   if(error.code==='invalid_billing_input')throw new AccountHttpError(400,'invalid_input');
   return c.json({error:'conflict',...await read()},409);
  }
  if(error instanceof Error&&error.message==='permission_denied')denied();
  if(error instanceof AccountHttpError&&error.message==='conflict')return c.json({error:'conflict',...await read()},409);
  throw error;
 }
}
