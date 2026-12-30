import type {PoolClient} from 'pg';
import {organisationScopeSql} from '@waitron-cloud/identity';
import {normaliseTaxNumber,ownedScope} from './account-businesses.ts';
import {isTaxNumber} from './pairing-proof.ts';

export interface SameTaxIdQuestion {taxId:string;letters?:string}
/** `letters` starts the venue's invoice numbers: empty means none, null means Cloud does not know. */
export interface SameTaxIdVenue {name:string|null;letters:string|null}

export function readSameTaxIdQuestion(body:string):SameTaxIdQuestion|undefined {
  let value:unknown;try{value=JSON.parse(body);}catch{return;}
  const {taxId,letters}=(value as {sameTaxId?:Record<string,unknown>|null}|null)?.sameTaxId??{};
  if(!isTaxNumber(taxId))return;
  if(letters!==undefined&&(typeof letters!=='string'||!/^[A-Z0-9]{0,6}$/.test(letters)))return;
  const question={taxId,...(letters!==undefined&&{letters})};
  return JSON.stringify({servicesVersion:2,sameTaxId:question})===body?question:undefined;
}

/**
 * Lists the account's other venues with this tax ID, and keeps the letters sent.
 * A practice venue's are not kept when one of those has them.
 * The caller owns the transaction, has checked the signature and has not locked the installation:
 * going live locks the organisation and the venue before it, and removal locks the venue before it.
 */
export async function answerSameTaxId(client:PoolClient,venueId:string,installationId:string,operationId:string,
  {taxId,letters}:SameTaxIdQuestion):Promise<SameTaxIdVenue[]> {
  // An owner transfer locks the organisation too, so the owner read next cannot change.
  const {rows:[own]}=await client.query<{organisation_id:string;country_code:string}>(`SELECT v.organisation_id,b.country_code
    FROM venues v JOIN legal_businesses b ON b.id=v.legal_business_id JOIN organisations o ON o.id=v.organisation_id
    WHERE v.id=$1 FOR SHARE OF o`,[venueId]);
  const {rows:[owner]}=await client.query<{account_id:string}>(`SELECT m.account_id FROM organisation_memberships m
    JOIN cloud_accounts a ON a.id=m.account_id WHERE m.organisation_id=$1 AND m.is_owner AND a.disabled_at IS NULL
      AND ${organisationScopeSql('m.account_id','m.organisation_id')}`,[own!.organisation_id]);
  if(!owner)return [];
  // One question at a time per account, so a second venue sees the letters the first one kept.
  await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':venue-letters'),hashtext($1))",[owner.account_id]);
  // A live venue counts even without a connection, for its business's tax ID or the one it sent.
  // A practice venue counts only while connected, for the one it sent.
  const {rows}=await client.query<SameTaxIdVenue&{filed:string|null;number:string|null}>(`SELECT NULLIF(btrim(v.display_name),'') AS name,v.invoice_letters AS letters,
      CASE WHEN v.environment='production' THEN b.tax_number END AS filed,v.invoice_letters_tax_number AS number
    FROM organisation_memberships m JOIN organisations o ON o.id=m.organisation_id
    JOIN venues v ON v.organisation_id=o.id JOIN legal_businesses b ON b.id=v.legal_business_id
    WHERE ${ownedScope} AND b.country_code=$2 AND v.id<>$3 AND (v.environment='production'
      OR EXISTS(SELECT 1 FROM installations i WHERE i.venue_id=v.id AND i.revoked_at IS NULL AND i.superseded_by IS NULL))
    ORDER BY v.display_name,v.id`,[owner.account_id,own!.country_code,venueId]);
  const asked=normaliseTaxNumber(taxId);
  const venues=rows.filter(({filed,number})=>[filed,number].some(value=>value!==null&&normaliseTaxNumber(value)===asked))
    .map(({name,letters})=>({name,letters}));
  const taken=venues.some(venue=>venue.letters===letters);
  // A live venue already uses the letters it sends, so they count even when they are taken.
  // A repeated request must not bring back letters that a later one replaced.
  if(letters!==undefined)await client.query(`UPDATE venues SET invoice_letters=$2,invoice_letters_tax_number=$3
    WHERE id=$1 AND ($6 OR environment='production')
      AND NOT EXISTS(SELECT 1 FROM installation_operations WHERE installation_id=$4 AND operation_id=$5)`,
  [venueId,letters,taxId,installationId,operationId,!taken]);
  return venues;
}
