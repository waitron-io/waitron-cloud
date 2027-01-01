import {validBankStep,type BankStep} from '../../../packages/account-http/src/billing-bank-step.ts';
import {validRecoveryDate} from './recovery-types.ts';
export interface TaxProfile{legalName:string|null;address:string|null;taxNumber:string|null}
export type BillingLevel='registered'|'connected'|'hosted';
type BackupDates={effectiveEndAt:string;deadlineAt:string};
export interface BillingVenue{
 venueId:string;venueName?:string;level:BillingLevel;canStartTrial:boolean;
 endedTrialLastDay?:string;
 lastTrialWeek?:true;
 taxProfile?:TaxProfile;
 backupEnd?:BackupDates&{scheduled:boolean};
 connectedPrice?:{currency:'EUR';netCents:number;grossCents:number};
 trial:{level:'connected';startedOn:string;endsOn:string;state:'active';extended:boolean}|null;
 planChosen?:boolean;
 planEnded?:true;
 debitSentOn?:string;
 debitLastDay?:string;
 stoppingOn?:string;
 planChangeUnavailable?:true;
 stoppedLastDay?:string;
 sharedLastDay?:string;
 paymentPending?:true;
 dueNowCents?:number;
 quotedLastDay?:string;
 firstPayment?:{grossCents:number;bankStep?:BankStep;state:'pending'|'failed'|'succeeded'|'refunded'};
 lastPaidDay?:string;
 paymentMethods?:{lastFour?:string;selected:'card'|'direct_debit'|null;setup:{kind:'card'|'direct_debit';state:'pending'|'failed'|'verified'}|null};
}
export interface BillingView{venues:BillingVenue[]}
export type MethodPresentation={checkoutId:string}|{url:string};
export type MethodState='pending'|'failed'|'verified';
export function stripeCheckoutUrl(value:unknown):value is string{
 if(typeof value!=='string')return false;
 try{const url=new URL(value);return url.origin==='https://checkout.stripe.com'&&!url.username&&!url.password;}catch{return false;}
}
export function validMethodPresentation(value:unknown):value is MethodPresentation{
 return object(value)&&(exact(value,['checkoutId'])&&typeof value.checkoutId==='string'&&/^[\x21-\x7e]{1,255}$/.test(value.checkoutId)
  ||exact(value,['url'])&&stripeCheckoutUrl(value.url));
}
export function validMethodResult(value:unknown):value is {state:MethodState}{
 return object(value)&&exact(value,['state'])&&typeof value.state==='string'&&['pending','failed','verified'].includes(value.state);
}
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const exact=(value:Record<string,unknown>,keys:string[])=>Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const venueId=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
const validDates=(value:Record<string,unknown>)=>validRecoveryDate(value.effectiveEndAt)&&validRecoveryDate(value.deadlineAt)&&value.effectiveEndAt<value.deadlineAt;
function validBackupEnd(value:unknown):boolean{
 return object(value)&&exact(value,['effectiveEndAt','deadlineAt','scheduled'])&&typeof value.scheduled==='boolean'&&validDates(value);
}
const date=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
function validTaxProfile(value:unknown):value is TaxProfile{
 return object(value)&&exact(value,['legalName','address','taxNumber'])&&Object.values(value).every(field=>field===null||typeof field==='string');
}
function validMethods(value:unknown):boolean{
 if(!object(value)||!exact(value,['selected','setup',...(Object.hasOwn(value,'lastFour')?['lastFour']:[])])||value.selected!==null&&(typeof value.selected!=='string'||!['card','direct_debit'].includes(value.selected)))return false;
 if(Object.hasOwn(value,'lastFour')&&(value.selected===null||typeof value.lastFour!=='string'||!/^\d{4}$/.test(value.lastFour)))return false;
 const setup=value.setup;
 return setup===null||object(setup)&&exact(setup,['kind','state'])&&typeof setup.kind==='string'&&['card','direct_debit'].includes(setup.kind)&&typeof setup.state==='string'&&['pending','failed','verified'].includes(setup.state);
}
function validConnectedPrice(value:unknown):boolean{
 return object(value)&&exact(value,['currency','netCents','grossCents'])&&value.currency==='EUR'
  &&typeof value.netCents==='number'&&Number.isSafeInteger(value.netCents)&&value.netCents>=0
  &&typeof value.grossCents==='number'&&Number.isSafeInteger(value.grossCents)&&value.grossCents>=value.netCents;
}
export function validBillingView(value:unknown):value is BillingView{
 if(!object(value)||!exact(value,['venues'])||!Array.isArray(value.venues))return false;
 const seen=new Set<string>();
 return value.venues.every(venue=>{
  if(!object(venue)||!exact(venue,['venueId','level','trial','canStartTrial',...['venueName','quotedLastDay','dueNowCents','paymentPending','planChosen','planEnded','debitSentOn','debitLastDay','stoppingOn','planChangeUnavailable','stoppedLastDay','sharedLastDay','firstPayment','lastPaidDay','paymentMethods','taxProfile','connectedPrice','backupEnd','endedTrialLastDay','lastTrialWeek'].filter(key=>Object.hasOwn(venue,key))])||Object.hasOwn(venue,'taxProfile')&&!validTaxProfile(venue.taxProfile)||Object.hasOwn(venue,'paymentMethods')&&!validMethods(venue.paymentMethods)||typeof venue.venueId!=='string'||!venueId(venue.venueId)||seen.has(venue.venueId)||!['registered','connected','hosted'].includes(String(venue.level))||typeof venue.canStartTrial!=='boolean')return false;
  if(Object.hasOwn(venue,'quotedLastDay')&&!date(venue.quotedLastDay))return false;
  if(Object.hasOwn(venue,'lastPaidDay')&&!date(venue.lastPaidDay))return false;
  if(Object.hasOwn(venue,'firstPayment')){
   const p=venue.firstPayment;
   if(!object(p))return false;
   const bank=Object.hasOwn(p,'bankStep');
   if(bank&&(p.state!=='pending'||Object.hasOwn(venue,'debitSentOn')||p.bankStep!=='unavailable'&&!validBankStep(p.bankStep)))return false;
   if(!exact(p,bank?['grossCents','state','bankStep']:['grossCents','state'])||typeof p.grossCents!=='number'||!Number.isSafeInteger(p.grossCents)
    ||p.grossCents<=0||typeof p.state!=='string'||!['pending','failed','succeeded','refunded'].includes(p.state))return false;
  }
  if(Object.hasOwn(venue,'dueNowCents')&&(typeof venue.dueNowCents!=='number'||!Number.isSafeInteger(venue.dueNowCents)||venue.dueNowCents<0))return false;
  if(Object.hasOwn(venue,'debitSentOn')&&(!date(venue.debitSentOn)||!object(venue.firstPayment)||venue.firstPayment.state!=='pending'))return false;
  if(Object.hasOwn(venue,'debitLastDay')&&(!date(venue.debitLastDay)||!venue.debitSentOn))return false;
  if(Object.hasOwn(venue,'sharedLastDay')&&!date(venue.sharedLastDay))return false;
  if(Object.hasOwn(venue,'stoppedLastDay')&&!date(venue.stoppedLastDay))return false;
  if(Object.hasOwn(venue,'planChangeUnavailable')&&venue.planChangeUnavailable!==true)return false;
  if(Object.hasOwn(venue,'stoppingOn')&&!date(venue.stoppingOn))return false;
  if(Object.hasOwn(venue,'planEnded')&&venue.planEnded!==true)return false;
  if(Object.hasOwn(venue,'paymentPending')&&venue.paymentPending!==true)return false;
  if(Object.hasOwn(venue,'planChosen')&&typeof venue.planChosen!=='boolean')return false;
  if(Object.hasOwn(venue,'venueName')&&(typeof venue.venueName!=='string'||!venue.venueName.trim()||[...venue.venueName].length>120))return false;
  if(Object.hasOwn(venue,'connectedPrice')&&!validConnectedPrice(venue.connectedPrice))return false;
  if(Object.hasOwn(venue,'lastTrialWeek')&&(venue.lastTrialWeek!==true||venue.trial===null))return false;
  if(Object.hasOwn(venue,'endedTrialLastDay')&&!date(venue.endedTrialLastDay))return false;
  if(Object.hasOwn(venue,'backupEnd')&&!validBackupEnd(venue.backupEnd))return false;
  seen.add(venue.venueId);const trial=venue.trial;
  return trial===null||(object(trial)&&exact(trial,['level','startedOn','endsOn','state','extended'])&&trial.level==='connected'&&trial.state==='active'&&typeof trial.extended==='boolean'&&date(trial.startedOn)&&date(trial.endsOn)&&trial.startedOn<trial.endsOn);
 });
}
