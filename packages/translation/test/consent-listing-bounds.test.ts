import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generateKeyPairSync} from 'node:crypto';
import {createLeaseIssuer,transaction} from '@waitron-cloud/registration';
import {listConsents} from '../src/consent.ts';
import {database,connectedVenue,giveConsent} from './fixtures.ts';
import {captureQuery,explainScans,scaleRows} from './query-plan.ts';
test('listing one venue does not read unrelated active consent rows',async t=>{
 const db=await database();
 try{
  const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const viewer=await connectedVenue(db,issuer,'https://cloud.example.test'),foreign=await connectedVenue(db,issuer,'https://cloud.example.test');
  await giveConsent(db,viewer);
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id) VALUES($1,$2)',[viewer.accountId,foreign.organisationId]);
  await db.pool.query(`WITH other_orgs AS (
   INSERT INTO organisations(id) SELECT gen_random_uuid() FROM generate_series(1,1000) RETURNING id
  ), owners AS (
   INSERT INTO organisation_memberships(account_id,organisation_id,is_owner)
   SELECT $4,id,true FROM other_orgs RETURNING organisation_id
  ), businesses AS (
   INSERT INTO legal_businesses(id,organisation_id)
   SELECT organisation_id,organisation_id FROM owners RETURNING id,organisation_id
  )
  INSERT INTO venues(id,organisation_id,legal_business_id,environment)
   SELECT gen_random_uuid(),organisation_id,id,'test' FROM businesses CROSS JOIN generate_series(1,$1/2000)
   UNION ALL SELECT gen_random_uuid(),$2,$3,'test' FROM generate_series(1,$1/2)`,
   [scaleRows,foreign.organisationId,foreign.legalBusinessId,foreign.accountId]);
  await db.pool.query(`INSERT INTO translation_consents(id,venue_id,organisation_id,account_id,consent_version,providers)
   SELECT gen_random_uuid(),id,organisation_id,$2,'providers-2026-10-14',ARRAY['openai','anthropic','google'] FROM venues WHERE organisation_id<>$1`,[viewer.organisationId,foreign.accountId]);
  await db.pool.query('ANALYZE venues; ANALYZE translation_consents; ANALYZE organisation_memberships; ANALYZE cloud_accounts; ANALYZE cloud_credentials');
  const query=await captureQuery(db.pool,()=>transaction(db.pool,async c=>{
   const rows=await listConsents(c,viewer.accountId);
   assert.equal(rows.length,1);assert.equal(rows[0]!.venueId,viewer.venueId);assert.equal(rows[0]!.consented,true);
  }));
  const scans=await explainScans(db.pool,query);
  t.diagnostic(`${scaleRows} unrelated venues: ${JSON.stringify(scans)}`);
  for(const scan of scans)assert.ok(scan.visited<=16,`one owned venue: ${scan.alias} read ${scan.visited} rows`);
  assert.ok(scans.filter(scan=>scan.relation==='translation_consents').reduce((sum,scan)=>sum+scan.visited,0)<=16,
   'one venue must use a bounded consent lookup');
  assert.match(scans.find(scan=>scan.alias==='owned')?.condition??'',/organisation_id =/);
  assert.match(scans.find(scan=>scan.relation==='translation_consents')?.condition??'',/venue_id =/);
 }finally{await db.close();}
});
