import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import {test} from 'node:test';
import type {Pool,PoolClient} from 'pg';
import type {AllowanceVersion,AllowanceService} from '../src/billing-allowance-rules.ts';
import * as allowances from '../src/billing-allowances.ts';
import {transaction} from '../src/transaction.ts';
import {venueServiceFixture,set,event} from './fixtures/venue-service.ts';

// Catch duplicate monthly pots, non-atomic last-unit admission and mutable publication history.
const TEST_ALLOWANCES:AllowanceVersion={revision:1,effectiveFrom:'2020-01-01',limits:{
 registered:{transactional_email:'2',address_lookup:'2',sms:'0',content_translation:'0',rota_solver:'0'},
 connected:{transactional_email:'4',address_lookup:'4',sms:'0',content_translation:'6',rota_solver:'4'},
 hosted:{transactional_email:'6',address_lookup:'6',sms:'0',content_translation:'8',rota_solver:'6'},
},unpaidTrial:{content_translation:'2',rota_solver:'1'}};
type Reservation={id:string;month:string;revision:number;units:string;state:'held'|'spent'|'released'};
type Input={accountId:string;venueId:string;installationId:string;service:AllowanceService;operationId:string;binding:string;units:bigint};
type Config={publish(value:AllowanceVersion):Promise<AllowanceVersion>;effective(month:string):Promise<AllowanceVersion>};
type Api={AllowanceConfigStore:new(pool:Pool)=>Config;reserveAllowance(client:PoolClient,input:Input,options?:{liveMail?:true}):Promise<Reservation>;spendAllowance(client:PoolClient,id:string):Promise<Reservation>;releaseUnstartedAllowance(client:PoolClient,id:string):Promise<Reservation>;recordAllowanceAttempt(client:PoolClient,id:string,at:string):Promise<void>};
async function api():Promise<Api>{
 const module=await import(new URL('../src/index.ts',import.meta.url).href);
 for(const name of ['AllowanceConfigStore','reserveAllowance','spendAllowance','releaseUnstartedAllowance','recordAllowanceAttempt'])assert.equal(typeof module[name],'function',name+' must implement durable country allowances');
 return module as unknown as Api;
}
async function fixture(){
 const methods=await api(),f=await venueServiceFixture();
 try{
  const accountId=randomUUID(),otherAccount=randomUUID(),foreignAccount=randomUUID();
  for(const [id,org] of [[accountId,f.scope.organisationId],[otherAccount,f.scope.organisationId],[foreignAccount,f.foreign.organisationId]]){
   await f.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[id]);
   await f.pool.query("INSERT INTO cloud_credentials(account_id,email,email_verified_at) VALUES($1,$2,clock_timestamp())",[id,id+'@allowance.invalid']);
   await f.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,$3)',[id,org,id!==otherAccount]);
  }
  const config=new methods.AllowanceConfigStore(f.pool);
  const installation=async(venueId:string)=>(await f.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND revoked_at IS NULL',[venueId])).rows[0].id as string;
  const input:Input={accountId,venueId:f.venues[0]!,installationId:await installation(f.venues[0]!),service:'transactional_email',operationId:randomUUID(),binding:'fixed-request-body',units:1n};
  return {...f,methods,config,accountId,otherAccount,foreignAccount,input,installation,
   reserve(value:Partial<Input>={},pool=f.pool,options?:{liveMail:true}){return transaction(pool,client=>methods.reserveAllowance(client,{...input,...value},options));},
   spend(id:string){return transaction(f.pool,client=>methods.spendAllowance(client,id));},
   async total(where='true',args:unknown[]=[]){return BigInt((await f.pool.query(`SELECT coalesce(sum(units),0)::text AS total FROM billing_allowance_reservations WHERE state IN ('held','spent') AND ${where}`,args)).rows[0].total);}};
 }catch(error){await f.close();throw error;}
}

test('allowance publication has no implicit version and preserves immutable effective revisions',async()=>{
 const f=await fixture();try{
  await assert.rejects(f.config.effective('2020-01-01'),{code:'allowance_unavailable'});
  assert.deepEqual(await f.config.publish(TEST_ALLOWANCES),TEST_ALLOWANCES);
  assert.deepEqual(await new f.methods.AllowanceConfigStore(f.peer).publish(structuredClone(TEST_ALLOWANCES)),TEST_ALLOWANCES);
  await assert.rejects(f.config.publish({...TEST_ALLOWANCES,limits:{...TEST_ALLOWANCES.limits,registered:{...TEST_ALLOWANCES.limits.registered,transactional_email:'3'}}}),{code:'allowance_conflict'});
  const future={...TEST_ALLOWANCES,revision:2,effectiveFrom:'2090-01-01'};
  assert.deepEqual(await f.config.publish(future),future);
  assert.deepEqual(await f.config.effective('2089-12-01'),TEST_ALLOWANCES);
  assert.deepEqual(await f.config.effective('2090-01-01'),future);
  await assert.rejects(f.config.publish({...TEST_ALLOWANCES,revision:3,effectiveFrom:'2089-01-01'}),{code:'allowance_conflict'});
  assert.equal((await f.pool.query('SELECT count(*) FROM billing_allowance_versions')).rows[0].count,'2');
  for(const sql of ['DELETE FROM billing_allowance_versions','UPDATE billing_allowance_versions SET revision=revision+10'])await assert.rejects(f.pool.query(sql),{code:'55000'});
 }finally{await f.close();}
});

test('missing allowance configuration and transaction refuse without reservation effects',async()=>{
 const f=await fixture();try{
  await assert.rejects(f.reserve(),{code:'allowance_unavailable'});
  await f.config.publish(TEST_ALLOWANCES);const client=await f.pool.connect();
  try{await assert.rejects(f.methods.reserveAllowance(client,f.input),{code:'invalid_allowance_input'});}finally{client.release();}
  assert.equal(await f.total(),0n);assert.equal((await f.pool.query('SELECT count(*) FROM billing_allowance_reservations')).rows[0].count,'0');
 }finally{await f.close();}
});

test('one account last unit is atomic across venues',async()=>{
 const f=await fixture();let blocker:PoolClient|undefined;
 try{
  await f.config.publish(TEST_ALLOWANCES);await f.spend((await f.reserve()).id);
  const peerVenue=f.venues[1]!,peerInstallation=await f.installation(peerVenue);
  blocker=await f.pool.connect();await blocker.query('BEGIN');
  await blocker.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext('allowance-test-insert-gate'))");
  const pid=Number((await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  await f.pool.query("CREATE FUNCTION allowance_insert_gate() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(hashtext(current_schema()),hashtext('allowance-test-insert-gate')); RETURN NEW; END $$");
  await f.pool.query('CREATE TRIGGER allowance_insert_gate BEFORE INSERT ON billing_allowance_reservations FOR EACH ROW EXECUTE FUNCTION allowance_insert_gate()');
  const a=f.reserve({operationId:randomUUID()}),b=f.reserve({operationId:randomUUID(),venueId:peerVenue,installationId:peerInstallation},f.peer);
  const results=Promise.allSettled([a,b]);
  try{
   const until=performance.now()+5000;let waiting=0;
   do{
    const result=await f.admin.query(`WITH RECURSIVE chain(pid) AS (SELECT $1::int UNION SELECT a.pid FROM pg_stat_activity a JOIN chain c ON c.pid=ANY(pg_blocking_pids(a.pid))) SELECT count(*)::int AS n FROM chain WHERE pid<>$1`,[pid]);
    waiting=result.rows[0].n;if(waiting<2)await setImmediate();
   }while(waiting<2&&performance.now()<until);
   assert.equal(waiting,2,'both admissions must reach the held database barrier');
  }finally{await blocker.query('ROLLBACK');}
  const settled=await results,admitted=settled.filter(x=>x.status==='fulfilled').length,refused=settled.filter(x=>x.status==='rejected').length;
  for(const result of settled)if(result.status==='rejected')assert.equal(result.reason.code,'allowance_exhausted');
  const accountUsed=await f.total('account_id=$1',[f.accountId]);assert.deepEqual([admitted,refused,accountUsed],[1,1,2n]);
  assert.equal((await f.pool.query('SELECT count(*) FROM billing_allowance_reservations')).rows[0].count,'2');
  assert.equal(await f.total('account_id=$1',[f.otherAccount]),0n);
 }finally{if(blocker){await blocker.query('ROLLBACK');blocker.release();}await f.close();}
});

test('foreign owners crossed installations and lost current ownership refuse without writes',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);
  for(const changed of [{accountId:f.foreignAccount},{venueId:f.foreignVenue},{venueId:f.otherVenue},{installationId:await f.installation(f.venues[1]!)}])await assert.rejects(f.reserve(changed),{code:'allowance_scope_not_found'});
  await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.accountId]);
  await assert.rejects(f.reserve(),{code:'allowance_scope_not_found'});
  await f.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.accountId]);
  await f.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[f.accountId]);
  await assert.rejects(f.reserve(),{code:'allowance_scope_not_found'});
  assert.equal(await f.total(),0n);assert.equal((await f.pool.query('SELECT count(*) FROM billing_allowance_reservations')).rows[0].count,'0');
 }finally{await f.close();}
});

test('reservation replay retains its original receipt and refuses changed immutable binding',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);const saved=await f.reserve();
  assert.deepEqual(await f.reserve({},f.peer),saved);
  for(const changed of [{accountId:f.otherAccount},{venueId:f.venues[1]!},{binding:'changed-body'},{units:2n}]){
   if('accountId' in changed){await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.accountId]);await f.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.otherAccount]);}
   await assert.rejects(f.reserve(changed),{code:'allowance_conflict'});
   if('accountId' in changed){await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.otherAccount]);await f.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.accountId]);}
  }
  assert.deepEqual(await f.reserve({},f.peer),saved);assert.equal(await f.total(),1n);
  const separate=await f.reserve({service:'address_lookup'});assert.notEqual(separate.id,saved.id);assert.equal(await f.total('service=$1',['address_lookup']),1n);
 }finally{await f.close();}
});

test('level transitions select a ceiling over one reservation history',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);await f.spend((await f.reserve()).id);await f.spend((await f.reserve({operationId:randomUUID()})).id);
  await assert.rejects(f.reserve({operationId:randomUUID()}),{code:'allowance_exhausted'});
  await set(f,'connected');assert.equal(await f.total('venue_id=$1',[f.input.venueId]),2n);
  const third=await f.reserve({operationId:randomUUID()});assert.equal(third.units,'1');
  await set(f,'registered');await assert.rejects(f.reserve({operationId:randomUUID()}),{code:'allowance_exhausted'});
  assert.equal(await f.total('account_id=$1',[f.accountId]),3n);
  await f.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1 AND organisation_id=$2',[f.accountId,f.scope.organisationId]);
  await f.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1 AND organisation_id=$2',[f.otherAccount,f.scope.organisationId]);
  const other=await f.reserve({operationId:randomUUID(),accountId:f.otherAccount});assert.equal(other.units,'1');
  assert.equal(await f.total('account_id=$1',[f.otherAccount]),1n);
 }finally{await f.close();}
});

test('current trial and method facts change translation limits without refilling held units',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);
  await f.store.transition(f.scope,event(),{type:'start_trial',venueId:f.input.venueId,level:'connected',on:f.today});
  const held=await f.reserve({service:'content_translation',units:2n});assert.equal(held.state,'held');
  await assert.rejects(f.reserve({service:'content_translation',units:1n,operationId:randomUUID()}),{code:'allowance_exhausted'});
  await f.store.execute(f.scope,event(),{type:'set_method',method:{id:randomUUID(),kind:'card',provider:'sumup',providerAccountId:'synthetic',customerId:'synthetic',methodId:'synthetic',mandateId:null}});
  const extra=await f.reserve({service:'content_translation',units:4n,operationId:randomUUID()});assert.equal(extra.units,'4');
  await f.store.execute(f.scope,event(),{type:'set_method',method:null});
  await assert.rejects(f.reserve({service:'content_translation',units:1n,operationId:randomUUID()}),{code:'allowance_exhausted'});
  assert.equal(await f.total('service=$1',['content_translation']),6n);
 }finally{await f.close();}
});

test('reservation insertion failure rolls back service effects and its monthly debit together',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);
  await f.pool.query("CREATE FUNCTION allowance_insert_refusal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic-allowance-insert' USING ERRCODE='P0001'; END $$");
  await f.pool.query('CREATE TRIGGER allowance_insert_refusal BEFORE INSERT ON billing_allowance_reservations FOR EACH ROW EXECUTE FUNCTION allowance_insert_refusal()');
  await assert.rejects(transaction(f.pool,async client=>{
   await client.query("UPDATE organisations SET name='must roll back' WHERE id=$1",[f.scope.organisationId]);
   return f.methods.reserveAllowance(client,f.input);
  }),{code:'P0001',message:'synthetic-allowance-insert'});
  assert.equal((await f.pool.query('SELECT name FROM organisations WHERE id=$1',[f.scope.organisationId])).rows[0].name,null);
  assert.equal(await f.total(),0n);
  await f.pool.query('DROP TRIGGER allowance_insert_refusal ON billing_allowance_reservations');
  assert.equal((await f.reserve()).units,'1');assert.equal(await f.total(),1n);
 }finally{await f.close();}
});

test('allowance admission rejects malformed units and production scope before writing',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);
  for(const changed of [{units:0n},{units:-1n},{units:9223372036854775808n},{service:'transactional_email' as const,units:2n},{operationId:'bad-id'},{binding:''}])await assert.rejects(f.reserve(changed),{code:'invalid_allowance_input'});
  await assert.rejects(f.reserve({venueId:f.production,installationId:await f.installation(f.production)}),{code:'allowance_scope_not_found'});
  assert.equal(await f.total(),0n);
 }finally{await f.close();}
});

test('a saved older month replays without debiting the current month',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);const id=randomUUID();
  await f.pool.query(`INSERT INTO billing_allowance_reservations(id,account_id,organisation_id,legal_business_id,venue_id,installation_id,service,operation_id,binding,units,month,revision,state)
   VALUES($1,$2,$3,$4,$5,$6,'transactional_email',$7,$8,1,'2020-01-01',1,'spent')`,[id,f.accountId,f.scope.organisationId,f.scope.legalBusinessId,f.input.venueId,f.input.installationId,f.input.operationId,f.input.binding]);
  assert.deepEqual(await f.reserve(),{id,month:'2020-01-01',revision:1,units:'1',state:'spent'});
  assert.equal((await f.reserve({operationId:randomUUID()})).month,f.today.slice(0,7)+'-01');
  assert.equal(await f.total("month='2020-01-01'"),1n);assert.equal(await f.total('month=$1',[f.today.slice(0,7)+'-01']),1n);
 }finally{await f.close();}
});

test('retained reservations allow owner removal and refuse its later replay',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);const held=await f.reserve();
  await f.pool.query('DELETE FROM organisation_memberships WHERE account_id=$1',[f.accountId]);
  await assert.rejects(f.reserve(),{code:'allowance_scope_not_found'});
  assert.equal((await f.pool.query('SELECT id FROM billing_allowance_reservations')).rows[0].id,held.id);
  assert.equal(await f.total(),1n);
 }finally{await f.close();}
});

test('a replacement installation has its own operation receipt and shares the venue budget',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);const original=await f.reserve(),replacement=randomUUID();
  await transaction(f.pool,async client=>{
   await client.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1',[f.input.installationId,replacement]);
   await client.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[replacement,f.input.venueId,replacement]);
  });
  const next=await f.reserve({installationId:replacement});assert.notEqual(next.id,original.id);assert.equal(next.month,original.month);
  assert.deepEqual(await f.reserve({installationId:replacement}),next);assert.equal(await f.total('venue_id=$1',[f.input.venueId]),2n);
  await assert.rejects(f.reserve({installationId:replacement,operationId:randomUUID()}),{code:'allowance_exhausted'});
  assert.equal((await f.pool.query('SELECT count(*) FROM billing_allowance_reservations')).rows[0].count,'2');
 }finally{await f.close();}
});

async function translationJob(f:Awaited<ReturnType<typeof fixture>>,operationId:string,units=2){
 const id=randomUUID();
 await f.pool.query(`INSERT INTO translation_jobs(id,installation_id,venue_id,operation_id,job_sha256,job_bytes,total,provider,model,prompt_version)
  VALUES($1,$2,$3,$4,$5,1,$6,'openai','gpt-6-luna','translate-all-v1')`,[id,f.input.installationId,f.input.venueId,operationId,'b'.repeat(64),units]);
 return id;
}

test('held translation release needs the matching never-started job and refunds once',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);await set(f,'connected');
  const held=await f.reserve({service:'content_translation',units:2n});
  const release=()=>transaction(f.pool,c=>f.methods.releaseUnstartedAllowance(c,held.id));
  await assert.rejects(release(),{code:'allowance_conflict'});
  const job=await translationJob(f,f.input.operationId,1);
  await assert.rejects(release(),{code:'allowance_conflict'});
  await f.pool.query('UPDATE translation_jobs SET total=2 WHERE id=$1',[job]);
  assert.deepEqual(await release(),{...held,state:'released'});
  assert.deepEqual(await release(),{...held,state:'released'});assert.equal(await f.total(),0n);
  await assert.rejects(f.spend(held.id),{code:'allowance_conflict'});
 }finally{await f.close();}
});

test('spent and observed translation attempts retain their debit and first timestamp',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);await set(f,'connected');
  const held=await f.reserve({service:'content_translation',units:2n});await translationJob(f,f.input.operationId);
  const attempt=(at:string)=>transaction(f.pool,c=>f.methods.recordAllowanceAttempt(c,held.id,at));
  await assert.rejects(attempt('2026-11-01T00:00:00.000Z'),{code:'allowance_conflict'});
  assert.deepEqual(await f.spend(held.id),{...held,state:'spent'});assert.deepEqual(await f.spend(held.id),{...held,state:'spent'});
  await assert.rejects(transaction(f.pool,c=>f.methods.releaseUnstartedAllowance(c,held.id)),{code:'allowance_conflict'});
  await assert.rejects(attempt('invalid'),{code:'invalid_allowance_input'});
  await attempt('2026-11-01T00:00:00.000Z');await attempt('2026-11-01T00:00:01.000Z');
  assert.equal((await f.pool.query('SELECT attempted_at FROM billing_allowance_reservations WHERE id=$1',[held.id])).rows[0].attempted_at.toISOString(),'2026-11-01T00:00:00.000Z');
  assert.equal(await f.total(),2n);
 }finally{await f.close();}
});

test('translation release waits for its job before locking the reservation',async()=>{
 const f=await fixture();let blocker:PoolClient|undefined,pending:Promise<Reservation>|undefined;
 try{
  await f.config.publish(TEST_ALLOWANCES);await set(f,'connected');
  const held=await f.reserve({service:'content_translation',units:2n}),job=await translationJob(f,f.input.operationId);
  blocker=await f.pool.connect();await blocker.query('BEGIN');await blocker.query('SELECT id FROM translation_jobs WHERE id=$1 FOR UPDATE',[job]);
  const pid=Number((await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  pending=transaction(f.peer,c=>f.methods.releaseUnstartedAllowance(c,held.id));
  const until=performance.now()+5000;let waiting=false;
  do{waiting=(await f.admin.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))",[f.schema+'_peer',pid])).rowCount===1;if(!waiting)await setImmediate();}while(!waiting&&performance.now()<until);
  assert.equal(waiting,true,'the release must reach its locked job');
  await transaction(f.pool,c=>c.query('SELECT id FROM billing_allowance_reservations WHERE id=$1 FOR UPDATE NOWAIT',[held.id]));
  await blocker.query('ROLLBACK');assert.equal((await pending).state,'released');
 }finally{if(blocker){await blocker.query('ROLLBACK');blocker.release();}await pending;await f.close();}
});

test('SQL preserves reservation identity ownership whole units and monotone state',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);const held=await f.reserve();
  const insert='INSERT INTO billing_allowance_reservations(id,account_id,organisation_id,legal_business_id,venue_id,installation_id,service,operation_id,binding,units,month,revision,state) ';
  const select='SELECT gen_random_uuid(),account_id,organisation_id,legal_business_id,venue_id,installation_id,service,gen_random_uuid(),binding,units,month,revision,state FROM billing_allowance_reservations WHERE id=$1';
  await assert.rejects(f.pool.query(insert+select.replace('gen_random_uuid(),binding','operation_id,binding'),[held.id]),{code:'23505'});
  for(const quantity of ['0','-1','1.5','2','9223372036854775808'])await assert.rejects(f.pool.query(insert+select.replace('binding,units,month',`binding,${quantity},month`),[held.id]),{code:'23514'});
  const translation=select.replace('service,gen_random_uuid()',"'content_translation',gen_random_uuid()");
  for(const quantity of ['1.5','9223372036854775808'])await assert.rejects(f.pool.query(insert+translation.replace('binding,units,month',`binding,${quantity},month`),[held.id]),{code:'23514'});
  const client=await f.pool.connect();try{
   await client.query('BEGIN');
   const maximum=await client.query(insert+translation.replace('binding,units,month','binding,9223372036854775807,month')+' RETURNING units',[held.id]);
   assert.equal(maximum.rows[0].units,'9223372036854775807');
  }finally{await client.query('ROLLBACK');client.release();}
  await assert.rejects(f.pool.query(insert+select.replace('organisation_id,legal_business_id,venue_id,installation_id,service,gen_random_uuid()',`organisation_id,legal_business_id,'${f.foreignVenue}'::uuid,installation_id,service,gen_random_uuid()`),[held.id]),{code:'23503'});
  for(const sql of ["UPDATE billing_allowance_reservations SET binding='other'","UPDATE billing_allowance_reservations SET month='2020-01-01'","DELETE FROM billing_allowance_reservations"])await assert.rejects(f.pool.query(sql),{code:'55000'});
  await f.spend(held.id);
  for(const state of ['held','released'])await assert.rejects(f.pool.query('UPDATE billing_allowance_reservations SET state=$1',[state]),{code:'55000'});
  await assert.rejects(f.pool.query("UPDATE billing_allowance_reservations SET state='invalid'"),{code:'23514'});
 }finally{await f.close();}
});

// Removing the monotone-state guard would refund two units already spent.
test('persisted spent translation units cannot be refunded by a state update',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);await set(f,'connected');
  const held=await f.reserve({service:'content_translation',units:2n});await f.spend(held.id);
  const refusal=await f.pool.query("UPDATE billing_allowance_reservations SET state='released' WHERE id=$1",[held.id]).then(()=>undefined,error=>error);
  assert.equal(await f.total(),2n,'spent units must remain charged after an attempted refund');
  assert.equal(refusal?.code,'55000');
  assert.equal((await f.pool.query('SELECT state FROM billing_allowance_reservations WHERE id=$1',[held.id])).rows[0].state,'spent');
 }finally{await f.close();}
});

// Without the post-wait clock read, the exhausted November pot would refuse valid December work.
test('a month-end bucket wait uses the new database month and configuration without refilling history',async()=>{
 const f=await fixture(),holder=await f.peer.connect(),client=await f.pool.connect();
 const query=client.query.bind(client);let pending:Promise<Reservation>|undefined;
 try{
  await f.config.publish(TEST_ALLOWANCES);
  await f.config.publish({...TEST_ALLOWANCES,revision:2,effectiveFrom:'2026-12-01',limits:{...TEST_ALLOWANCES.limits,registered:{...TEST_ALLOWANCES.limits.registered,transactional_email:'1'}}});
  await f.pool.query('CREATE TABLE allowance_fixture_clock(day date NOT NULL)');await f.pool.query("INSERT INTO allowance_fixture_clock VALUES('2026-11-30')");
  for(let n=0;n<2;n++)await f.pool.query(`INSERT INTO billing_allowance_reservations(id,account_id,organisation_id,legal_business_id,venue_id,installation_id,service,operation_id,binding,units,month,revision,state)
   VALUES($1,$2,$3,$4,$5,$6,'transactional_email',$7,'retained-november',1,'2026-11-01',1,'spent')`,[randomUUID(),f.accountId,f.scope.organisationId,f.scope.legalBusinessId,f.input.venueId,f.input.installationId,randomUUID()]);
  // Replace only the clock boundary; every transaction, ownership read and lock still uses PostgreSQL.
  client.query=(async(text:any,args:any)=>text==="SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day"?query('SELECT day::text AS day FROM allowance_fixture_clock'):query(text,args)) as typeof client.query;
  await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext($1))',['allowance-account:'+f.accountId+':transactional_email:2026-11-01']);
  const pid=Number((await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  await client.query('BEGIN');pending=f.methods.reserveAllowance(client,f.input);void pending.catch(()=>{});
  let waiting=false;const until=performance.now()+5000;
  do{waiting=!!(await f.peer.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.schema,pid])).rowCount;if(!waiting)await setImmediate();}while(!waiting&&performance.now()<until);
  assert.equal(waiting,true,'admission must reach the real old-month bucket lock');
  await f.peer.query("UPDATE allowance_fixture_clock SET day='2026-12-01'");await holder.query('COMMIT');
  const admitted=await pending;await client.query('COMMIT');
  assert.deepEqual([admitted.month,admitted.revision,admitted.units],['2026-12-01',2,'1']);
  assert.equal(await f.total("month='2026-11-01'"),2n);assert.equal(await f.total("month='2026-12-01'"),1n);
 }finally{await holder.query('ROLLBACK');await pending?.catch(()=>{});await client.query('ROLLBACK');client.query=query;client.release();holder.release();await f.close();}
});

async function liveInstallation(f:Awaited<ReturnType<typeof fixture>>){
 const business=randomUUID(),venueId=randomUUID(),installationId=randomUUID();
 await f.pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[business,f.scope.organisationId]);
 await f.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'production')",[venueId,f.scope.organisationId,business]);
 await f.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[installationId,venueId,installationId]);
 return {business,venueId,installationId};
}

test("a live restaurant's email is recorded without a billing row",async()=>{
 const f=await fixture();try{
  const {business,...live}=await liveInstallation(f);
  await transaction(f.pool,allowances.publishLiveMailAllowance);
  const held=await f.reserve(live,f.pool,{liveMail:true});
  assert.deepEqual(held,{id:held.id,month:f.today.slice(0,7)+'-01',revision:1,units:'1',state:'held'});
  assert.equal((await f.pool.query('SELECT count(*) FROM billing_businesses WHERE legal_business_id=$1',[business])).rows[0].count,'0');
 }finally{await f.close();}
});

test('live email opens no other service',async()=>{
 const f=await fixture();try{
  const {business,...live}=await liveInstallation(f);
  await transaction(f.pool,allowances.publishLiveMailAllowance);
  await assert.rejects(f.reserve({...live,service:'address_lookup'},f.pool,{liveMail:true}),{code:'allowance_exhausted'});
  assert.equal(await f.total(),0n);
 }finally{await f.close();}
});

test('live email admits no practice restaurant',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);
  await assert.rejects(f.reserve({},f.pool,{liveMail:true}),{code:'allowance_scope_not_found'});
  assert.equal(await f.total(),0n);
 }finally{await f.close();}
});

test('live and practice emails are counted apart',async()=>{
 const f=await fixture();try{
  await f.config.publish(TEST_ALLOWANCES);
  const live={venueId:f.production,installationId:await f.installation(f.production)};
  await f.pool.query(`INSERT INTO relay_grants(id,installation_id,account_id,organisation_id,venue_id,environment,public_key,management_origin,consent_version,revision,enabled,expires_at,origin_verified_until)
   VALUES($1,$2,$3,$4,$5,'production','key','https://manage.example.test','live-v1',1,true,'9999-12-31','9999-12-31')`,[randomUUID(),live.installationId,f.accountId,f.scope.organisationId,live.venueId]);
  const sendLive=()=>f.reserve({...live,operationId:randomUUID()},f.pool,{liveMail:true}),sendPractice=()=>f.reserve({operationId:randomUUID()});
  await sendLive();await sendLive();
  await assert.rejects(sendLive(),{code:'allowance_exhausted'});
  await sendPractice();await sendPractice();
  await assert.rejects(sendPractice(),{code:'allowance_exhausted'});
  assert.equal(await f.total('venue_id=$1',[live.venueId]),2n);assert.equal(await f.total('venue_id=$1',[f.input.venueId]),2n);
 }finally{await f.close();}
});

test('publishing the live number twice, or after another version, changes nothing',async()=>{
 const versions=async(f:Awaited<ReturnType<typeof fixture>>)=>(await f.pool.query('SELECT to_jsonb(v) AS row FROM billing_allowance_versions v ORDER BY revision')).rows;
 const f=await fixture();try{
  await Promise.all([f.pool,f.peer].map(pool=>transaction(pool,allowances.publishLiveMailAllowance)));
  const number='9223372036854775807',level={transactional_email:number,address_lookup:'0',sms:'0',content_translation:'0',rota_solver:'0'};
  assert.deepEqual(await f.config.effective('2026-01-01'),{revision:1,effectiveFrom:'2026-01-01',limits:{registered:level,connected:level,hosted:level},unpaidTrial:{content_translation:'0',rota_solver:'0'}});
  const published=await versions(f);assert.equal(published.length,1);
  await transaction(f.pool,allowances.publishLiveMailAllowance);
  assert.deepEqual(await versions(f),published);
 }finally{await f.close();}
 const other=await fixture();try{
  await other.config.publish(TEST_ALLOWANCES);const published=await versions(other);
  await transaction(other.pool,allowances.publishLiveMailAllowance);
  assert.deepEqual(await versions(other),published);
 }finally{await other.close();}
});
