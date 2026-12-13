import {randomUUID} from 'node:crypto';
import {recordSecurityAuditEvent} from '../../registration/src/security-audit.ts';
import {transaction} from '../../registration/src/transaction.ts';
import {Pool} from 'pg';
import {staffProblemReports} from './staff-problem-reports.ts';

const limits={max:1,connectionTimeoutMillis:5000,statement_timeout:10000};
let reader:Pool|undefined,history:Pool|undefined;
try{
 const args=process.argv.slice(2),environment=args[1],configuredActor=process.env.CLOUD_OPERATOR_ACCOUNT_ID;
 if(args.length!==2||args[0]!=='--environment'||(environment!=='test'&&environment!=='production')||!process.env.DATABASE_URL||!configuredActor)throw new Error('invalid_staff_report_configuration');
 const databaseUrl=new URL(process.env.DATABASE_URL);
 // URL options override Pool options; the final startup setting must remain read-only.
 const options=databaseUrl.searchParams.get('options')??process.env.PGOPTIONS??'';
 databaseUrl.searchParams.set('options',options+' -c default_transaction_read_only=on');
 reader=new Pool({connectionString:databaseUrl.href,...limits});
 reader.on('error',()=>{});
 const result=await transaction(reader,async client=>{
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  return staffProblemReports(client,environment);
 });
 const boxes=new Map(result.reports.map(report=>[report.installationId,report.venueId]));
 history=new Pool({connectionString:process.env.DATABASE_URL,...limits});
 history.on('error',()=>{});
 await transaction(history,async client=>{
  const {rows:[actor]}=await client.query<{id:string}>('SELECT id FROM cloud_accounts WHERE id=$1 FOR KEY SHARE',[configuredActor]);
  if(!actor)throw new Error('invalid_staff_report_configuration');
  // Insert in the same organisation order as owner setup.
  const {rows}=await client.query<{id:string;venue_id:string;organisation_id:string}>(`
   SELECT i.id,i.venue_id,v.organisation_id FROM installations i JOIN venues v ON v.id=i.venue_id
   WHERE i.id=ANY($1::uuid[]) ORDER BY v.organisation_id,i.id`,[[...boxes.keys()]]);
  if(rows.length!==boxes.size||rows.some(box=>boxes.get(box.id)!==box.venue_id))
   throw new Error('staff_report_scope_changed');
  for(const box of rows)await recordSecurityAuditEvent(client,{
   organisationId:box.organisation_id,venueId:box.venue_id,type:'installation.staff_reports_read',
   actorKind:'platform_account',actorId:actor.id,subjectKind:'installation',subjectId:box.id,sourceId:randomUUID(),
  });
 });
 process.stdout.write(JSON.stringify(result).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))+'\n');
}catch{
 console.error('Staff report read failed. The command requires --environment test or production, DATABASE_URL, CLOUD_OPERATOR_ACCOUNT_ID for an existing Cloud account, and a current database schema.');process.exitCode=1;
}finally{
 try{await Promise.all([reader?.end(),history?.end()]);}catch{process.exitCode=1;}
}
