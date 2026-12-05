import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {BillingPriceStore,BillingStore,type BillingEvent,type ProviderMethod} from '@waitron-cloud/registration';

const event=():BillingEvent=>({key:randomUUID(),occurredAt:'2026-11-01T10:00:00.000Z',source:{kind:'internal'}});
export async function seedSandboxCharge(pool:Pool,method:ProviderMethod,taxNumber:string|null='synthetic-tax-number'){
 const store=new BillingStore(pool),scope={organisationId:randomUUID(),legalBusinessId:randomUUID()};
 const venueId=randomUUID(),chargeId=randomUUID(),requestKey=randomUUID();
 await pool.query('INSERT INTO organisations(id) VALUES($1)',[scope.organisationId]);
 await pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code,billing_address,tax_number) VALUES($1,$2,'Synthetic business','ES','Synthetic address',$3)",[scope.legalBusinessId,scope.organisationId,taxNumber]);
 await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venueId,scope.organisationId,scope.legalBusinessId]);
 await store.execute(scope,event(),{type:'ensure_business'});
 await store.execute(scope,event(),{type:'set_method',method});
 await store.execute(scope,event(),{type:'set_venue',venueId,expectedRevision:0,
  value:{level:'connected',connectedFrom:'2026-10-01',lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
 await new BillingPriceStore(pool).publish({revision:1,effectiveFrom:'2026-09-01',currency:'EUR',
  prices:{connectedMonthlyCents:1000,hostedMonthlyCents:3000},vatRateBasisPoints:2100});
 await store.execute(scope,event(),{type:'freeze_charge',chargeId,kind:'renewal',renewalDate:'2026-11-01',connectedUntil:'2026-12-01',
  window:{from:'2026-10-01',through:'2026-10-31'},priceRevision:1});
 return {scope,chargeId,requestKey,method,venueId,store,attempts:()=>store.payments(scope,chargeId),paid:async()=>(await store.history(scope,venueId)).paid};
}
