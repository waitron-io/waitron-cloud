import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {database} from '../../account-http/test/fixtures.ts';
import {staffProblemReports} from '../src/staff-problem-reports.ts';

test('the country reader breaks ties by report ID and counts retained reports in three queries',async()=>{
 const db=await database();
 try{
  const box=async(country:string)=>{
   const organisation=randomUUID(),business=randomUUID(),venue=randomUUID(),installation=randomUUID();
   await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Synthetic organisation')",[organisation]);
   await db.pool.query('INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,$3)',[business,organisation,country]);
   await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,organisation,business]);
   await db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[installation,venue,`synthetic-key-${installation}`]);
   return installation;
  };
  const installation=await box('ES'),foreign=await box('FR');
  const log={level:'error',code:'printer.offline',source:'packages/storage/src/archive.ts#write'};
  const details={device:'till',equipment:['printer'],upgradedAt:null,hosting:'unknown'};
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,received_at,logs,details)
   SELECT $1,('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,'test',$2,'staff',1,2,3,'2026-11-07T12:00:00Z','2026-11-07T12:00:00Z',$3,$4
   FROM generate_series(1,101) g`,[installation,'c'.repeat(64),JSON.stringify([log]),JSON.stringify(details)]);
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,
   version_minor,version_patch,reported_at,received_at,logs,details)
   VALUES($1,gen_random_uuid(),'test',repeat('c',64),'staff',1,2,3,'2026-11-07T13:00:00Z','2026-11-07T13:00:00Z',$2,$3)`,
  [foreign,JSON.stringify([log]),JSON.stringify(details)]);
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,
   version_major,version_minor,version_patch,reported_at,occurrences,logs)
   VALUES($1,gen_random_uuid(),'test',repeat('c',64),'printer.offline','test',1,2,3,'2026-11-07T10:00:00Z',99,'[]')`,[foreign]);
  const other=randomUUID(),second=await box('ES');
  await db.pool.query("INSERT INTO installations(id,venue_id,public_key,superseded_by,revoked_at) SELECT $2,venue_id,'another-key',id,now() FROM installations WHERE id=$1",[installation,other]);
  const {result:empty}=await staffProblemReports(db.pool,'production','ES');
  assert.deepEqual(empty.automaticCodes,[]);
  let queries=0;
  const counted=new Proxy(db.pool,{get(target,property,receiver){
   if(property==='query')return new Proxy(target.query,{apply(fn,_self,args){queries++;return Reflect.apply(fn,target,args);}});
   return Reflect.get(target,property,receiver);
  }});
  const {result:bounded}=await staffProblemReports(counted,'test','ES');assert.equal(queries,3);assert.equal(bounded.reports.length,100);
  assert.equal(bounded.reports[0]!.reportId,'00000000-0000-4000-8000-000000000001');
  assert.equal(bounded.reports[99]!.reportId,'00000000-0000-4000-8000-000000000100');
  assert.deepEqual(bounded.groups,[{code:'printer.offline',version:'1.2.3',automaticOccurrences:'0',staffReports:101}]);
  assert.deepEqual(bounded.automaticCodes,[]);
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,
   version_major,version_minor,version_patch,reported_at,received_at,occurrences,logs)
   SELECT box,gen_random_uuid(),'production',repeat('c',64),'printer.offline','test',1,2,n,
   '2026-12-10'::date-n,'2026-12-01'::date+n,1,'[]' FROM unnest($1::uuid[]) WITH ORDINALITY AS r(box,n64)
   CROSS JOIN LATERAL (SELECT n64::int n) t`,[[installation,other,second,foreign]]);
  const {result}=await staffProblemReports(db.pool,'production','ES');
  assert.deepEqual(result.automaticCodes,[{code:'printer.offline',restaurants:2,lastSeen:'2026-12-04T00:00:00.000Z'}]);
  assert.equal(JSON.stringify(bounded).includes('Synthetic organisation'),false);assert.equal(JSON.stringify(bounded).includes('synthetic-key'),false);
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,
   version_major,version_minor,version_patch,reported_at,received_at,occurrences,logs)
   SELECT $1,gen_random_uuid(),'test',repeat('c',64),'printer.code_'||n,'test',1,2,3,
   '2026-01-01'::date,'2026-01-01'::date+n,1,'[]' FROM generate_series(1,101) n`,[installation]);
  const latest=await staffProblemReports(db.pool,'test','ES');
  assert.deepEqual(latest.result.automaticCodes.map(row=>row.code),Array.from({length:100},(_,i)=>'printer.code_'+(101-i)));
  queries=0;await assert.rejects(staffProblemReports(counted,'unknown' as 'test','ES'));assert.equal(queries,0);
 }finally{await db.close();}
});
