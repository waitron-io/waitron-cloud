import {organisationScopeSql} from '@waitron-cloud/registration';
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {TranslationError,type TranslationErrorCode} from './errors.ts';
function fail(code:TranslationErrorCode):never{throw new TranslationError(code);}
export const translationConsentVersion='providers-2026-10-14';
export const translationProviders=['openai','anthropic','google'] as const;
export interface ConsentView {venueId:string;consented:boolean;consentedAt:string|null}
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const activeConsents=`SELECT c.venue_id,c.consented_at FROM translation_consents c
 JOIN venues v ON v.id=c.venue_id AND v.organisation_id=c.organisation_id
 JOIN organisation_memberships m ON m.account_id=c.account_id AND m.organisation_id=v.organisation_id AND m.is_owner
 JOIN cloud_accounts a ON a.id=c.account_id AND a.disabled_at IS NULL
 JOIN cloud_credentials k ON k.account_id=c.account_id AND k.email_verified_at IS NOT NULL
 WHERE c.withdrawn_at IS NULL AND c.consent_version=$2`;
const current=`${activeConsents} AND c.venue_id=ANY($1::uuid[])`;
export async function hasConsent(client:PoolClient,venueId:string):Promise<boolean>{
 return !!(await client.query(current,[[venueId],translationConsentVersion])).rowCount;
}
export async function readAllowanceConsentActor(client:PoolClient,venueId:string):Promise<{accountId:string;consentId:string}>{
 if(!uuid.test(venueId))fail('invalid_request');
 const candidate=(await client.query<{id:string;account_id:string;organisation_id:string;legal_business_id:string}>(`SELECT c.id,c.account_id,c.organisation_id,v.legal_business_id
  FROM translation_consents c JOIN venues v ON v.id=c.venue_id AND v.organisation_id=c.organisation_id
  WHERE c.venue_id=$1 AND c.withdrawn_at IS NULL AND c.consent_version=$2`,[venueId,translationConsentVersion])).rows[0];
 if(!candidate)fail('consent_required');
 const {account_id:accountId,organisation_id:organisationId,legal_business_id:businessId}=candidate;
 if(!(await client.query('SELECT id FROM cloud_accounts WHERE id=$1 AND disabled_at IS NULL FOR SHARE',[accountId])).rowCount)fail('consent_required');
 if(!(await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 AND email_verified_at IS NOT NULL FOR SHARE',[accountId])).rowCount)fail('consent_required');
 if(!(await client.query('SELECT account_id FROM organisation_memberships WHERE account_id=$1 AND organisation_id=$2 AND is_owner FOR SHARE',[accountId,organisationId])).rowCount)fail('consent_required');
 // Account authority precedes the same parent locks used by allowance reservation.
 if(!(await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE',[organisationId])).rowCount)fail('consent_required');
 if(!(await client.query('SELECT id FROM legal_businesses WHERE id=$1 AND organisation_id=$2 FOR SHARE',[businessId,organisationId])).rowCount)fail('consent_required');
 await client.query('SELECT legal_business_id FROM billing_businesses WHERE organisation_id=$1 AND legal_business_id=$2 FOR SHARE',[organisationId,businessId]);
 if(!(await client.query('SELECT id FROM venues WHERE id=$1 AND organisation_id=$2 AND legal_business_id=$3 FOR NO KEY UPDATE',[venueId,organisationId,businessId])).rowCount)fail('consent_required');
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended('translation-consent:'||$1,0))",[venueId]);
 // A wait may replace consent even with the same owner; only the captured row can admit this work.
 if(!(await client.query(`SELECT id FROM translation_consents WHERE id=$1 AND account_id=$2 AND venue_id=$3 AND organisation_id=$4
  AND withdrawn_at IS NULL AND consent_version=$5 FOR SHARE`,[candidate.id,accountId,venueId,organisationId,translationConsentVersion])).rowCount)fail('consent_required');
 return {accountId,consentId:candidate.id};
}
async function view(client:PoolClient,venueId:string):Promise<ConsentView>{
 const row=(await client.query<{consented_at:Date}>(current,[[venueId],translationConsentVersion])).rows[0];
 return {venueId,consented:!!row,consentedAt:row?row.consented_at.toISOString():null};
}
async function ownedVenue(client:PoolClient,accountId:string,venueId:string):Promise<{organisation_id:string}>{
 if(!uuid.test(venueId))fail('invalid_request');
 // Match account authorization's lock order before taking membership and venue locks.
 if(!(await client.query('SELECT id FROM cloud_accounts WHERE id=$1 AND disabled_at IS NULL FOR SHARE',[accountId])).rowCount)fail('forbidden');
 if(!(await client.query('SELECT account_id FROM cloud_credentials WHERE account_id=$1 AND email_verified_at IS NOT NULL FOR SHARE',[accountId])).rowCount)fail('forbidden');
 const candidate=(await client.query<{organisation_id:string}>('SELECT organisation_id FROM venues WHERE id=$1',[venueId])).rows[0];
 if(!candidate)fail('forbidden');
 if(!(await client.query(`SELECT account_id FROM organisation_memberships WHERE organisation_id=$1 AND account_id=$2 AND is_owner AND ${organisationScopeSql('account_id','organisation_id')} FOR SHARE`,[candidate.organisation_id,accountId])).rowCount)fail('forbidden');
 const venue=(await client.query<{organisation_id:string}>('SELECT organisation_id FROM venues WHERE id=$1 AND organisation_id=$2 FOR SHARE',[venueId,candidate.organisation_id])).rows[0];
 return venue??fail('forbidden');
}
export async function listConsents(client:PoolClient,accountId:string):Promise<ConsentView[]>{
 // One snapshot must authorize the viewer and select consent; separate reads can mix revoked access with a later agreement.
 // OFFSET 0 keeps each venue lookup correlated to its membership, avoiding a scan across tenants.
 const venues=(await client.query<{id:string;consented_at:Date|null}>(`SELECT owned.id,c.consented_at FROM organisation_memberships m
  JOIN cloud_accounts a ON a.id=m.account_id AND a.disabled_at IS NULL
  JOIN cloud_credentials k ON k.account_id=m.account_id AND k.email_verified_at IS NOT NULL
  JOIN LATERAL (SELECT id FROM venues owned WHERE owned.organisation_id=m.organisation_id OFFSET 0) owned ON true
  LEFT JOIN LATERAL (${activeConsents} AND c.venue_id=owned.id LIMIT 1) c ON true
  WHERE m.account_id=$1 AND m.is_owner AND ${organisationScopeSql('m.account_id','m.organisation_id')} ORDER BY owned.id`,[accountId,translationConsentVersion])).rows;
 return venues.map(venue=>({venueId:venue.id,consented:!!venue.consented_at,consentedAt:venue.consented_at?.toISOString()??null}));
}
export async function agreeConsent(client:PoolClient,accountId:string,input:{venueId:string;consentVersion:string}):Promise<ConsentView>{
 if(input.consentVersion!==translationConsentVersion)fail('invalid_request');
 const venue=await ownedVenue(client,accountId,input.venueId);
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended('translation-consent:'||$1,0))",[input.venueId]);
 if(!await hasConsent(client,input.venueId)){
  await client.query('UPDATE translation_consents SET withdrawn_at=clock_timestamp() WHERE venue_id=$1 AND withdrawn_at IS NULL',[input.venueId]);
  await client.query(`INSERT INTO translation_consents(id,venue_id,organisation_id,account_id,consent_version,providers) VALUES($1,$2,$3,$4,$5,$6)`,
   [randomUUID(),input.venueId,venue.organisation_id,accountId,translationConsentVersion,[...translationProviders]]);
 }
 return view(client,input.venueId);
}
export async function withdrawConsent(client:PoolClient,accountId:string,input:{venueId:string}):Promise<ConsentView>{
 await ownedVenue(client,accountId,input.venueId);
 // Agreement can replace a stale row; serialize withdrawal before its UPDATE takes a snapshot.
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended('translation-consent:'||$1,0))",[input.venueId]);
 await client.query('UPDATE translation_consents SET withdrawn_at=clock_timestamp() WHERE venue_id=$1 AND withdrawn_at IS NULL',[input.venueId]);
 return view(client,input.venueId);
}
