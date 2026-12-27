import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {recordMail} from '../src/billing-allowances.ts';
import {migrate} from '../src/migrate.ts';
import {readRelayConfiguration,relayConnected,reserveRelay,type RelayIntent,type RelayReservationInput} from '../src/relay-connection.ts';
import {RelayControl} from '../src/relay-control.ts';
import {transaction} from '../src/transaction.ts';
import {migrationRelease} from './fixtures/migration-release.ts';
import {setRecoveryScope} from './fixtures/recovery-scope.ts';
import {emailOff,emailOn,handOver,losses,whileOwnerLocked,type Box,type Fixture} from './fixtures/relay-connection.ts';
import {fixture} from './fixtures/relay-worker.ts';

const address='https://caja.local';

async function connection(t:test.TestContext){
 const f=await fixture();t.after(()=>f.close());
 const box=async(kind:'preparation'|null='preparation',environment='test')=>{
  const made=await f.venue();
  await f.pool.query('UPDATE venues SET venue_kind=$2,environment=$3 WHERE id=$1',[made.grant.venueId,kind,environment]);
  await f.pool.query('UPDATE installations SET management_origin=$2 WHERE id=$1',[made.installation,address]);
  return made;
 };
 return {f,box,...calls(f)};
}
function calls(f:Fixture){
 const input=({installation}:Pick<Box,'installation'>,change:Partial<RelayReservationInput>={}):RelayReservationInput=>
  ({installationId:installation,grantId:installation,grantRevision:1,messageId:randomUUID(),binding:'body',...change});
 const reserve=(message:RelayReservationInput,intent:RelayIntent)=>transaction(f.pool,client=>reserveRelay(client,message,intent));
 const answer=(box:Pick<Box,'installation'>,sending=true)=>transaction(f.pool,client=>readRelayConfiguration(client,box.installation,sending));
 const connected=(box:Pick<Box,'installation'>)=>transaction(f.pool,client=>relayConnected(client,box.installation));
 const records=async(messageId:string)=>(await f.pool.query(`SELECT
  (SELECT count(*)::int FROM relay_reservations WHERE message_id=$1) AS admitted,
  (SELECT count(*)::int FROM billing_allowance_reservations WHERE operation_id=$1) AS monthly`,[messageId])).rows[0];
 return {input,reserve,answer,connected,records};
}
const once={admitted:1,monthly:1},none={admitted:0,monthly:0};
const unavailable={name:'RelayError',code:'grant_unavailable'},off={version:1,grant:null};

test('a connected practice box and a live box send with nothing agreed',async t=>{
 const c=await connection(t);
 for(const box of [await c.box(),await c.box(null,'production')]){
  assert.deepEqual(await c.answer(box),emailOn(box.installation));
  assert.equal(await c.connected(box),true);
  for(const [intent,paid] of [['free-submit',false],['paid-submit',true]] as const){
   const message=c.input(box),known={accountId:box.account,venueId:box.grant.venueId,paid};
   assert.deepEqual(await c.reserve(message,intent),{...known,replay:false,managementOrigin:address});
   assert.deepEqual(await c.records(message.messageId),once);
   for(const again of [intent,'status','handoff'] as const)assert.deepEqual(await c.reserve(message,again),{...known,replay:true},again);
   assert.deepEqual(await c.records(message.messageId),once);
  }
 }
});

for(const [name,lose] of Object.entries(losses))test(`a box sends nothing after ${name}`,async t=>{
 const c=await connection(t),box=await c.box(),waiting=c.input(box);
 await c.reserve(waiting,'free-submit');
 await lose(c.f,box);
 assert.deepEqual(await c.answer(box),off);
 assert.equal(await c.connected(box),false);
 for(const intent of ['handoff','status','free-submit'] as const)await assert.rejects(c.reserve(waiting,intent),unavailable,intent);
 for(const intent of ['free-submit','paid-submit'] as const){
  const message=c.input(box);
  await assert.rejects(c.reserve(message,intent),unavailable,intent);
  assert.deepEqual(await c.records(message.messageId),none);
 }
});

test('a new email needs the box’s own number, revision 1 and a known address',async t=>{
 const c=await connection(t),box=await c.box(),other=await c.box(null,'production');
 for(const change of [{grantId:other.installation},{grantId:randomUUID()},{grantRevision:2}]){
  const message=c.input(box,change);
  await assert.rejects(c.reserve(message,'free-submit'),unavailable);
  assert.deepEqual(await c.records(message.messageId),none);
 }
 await c.f.pool.query('UPDATE installations SET management_origin=NULL WHERE id=$1',[box.installation]);
 assert.deepEqual(await c.answer(box),emailOn(box.installation));
 await assert.rejects(c.reserve(c.input(box),'free-submit'),unavailable);
});

test('a repeat, a status question and the handoff need the email that was accepted',async t=>{
 const c=await connection(t),box=await c.box(),other=await c.box(),message=c.input(box);
 for(const intent of ['status','handoff'] as const)await assert.rejects(c.reserve(message,intent),unavailable,intent);
 await c.reserve(message,'free-submit');
 const conflict={name:'RelayError',code:'message_conflict'};
 for(const intent of ['free-submit','status','handoff'] as const)
  for(const change of [{binding:'other'},{grantId:other.installation},{grantRevision:2}])
   await assert.rejects(c.reserve({...message,...change},intent),conflict,intent+JSON.stringify(change));
 await assert.rejects(c.reserve(message,'paid-submit'),conflict);
 await assert.rejects(c.reserve({...message,installationId:other.installation},'handoff'),unavailable);
});

test('a monthly record that is missing or does not match refuses the email',async t=>{
 const c=await connection(t),box=await c.box(),other=await c.box(),{pool}=c.f;
 const {legal_business_id:legalBusinessId}=(await pool.query('SELECT legal_business_id FROM venues WHERE id=$1',[box.grant.venueId])).rows[0];
 const orphan=c.input(box);
 await transaction(pool,client=>recordMail(client,{accountId:box.account,organisationId:box.organisation,legalBusinessId,
  venueId:box.grant.venueId,installationId:box.installation,operationId:orphan.messageId,binding:orphan.binding}));
 await assert.rejects(c.reserve(orphan,'free-submit'),{name:'AllowanceError',code:'allowance_conflict'});
 const free=c.input(box),paid=c.input(box);
 await c.reserve(free,'free-submit');await c.reserve(paid,'paid-submit');
 await pool.query('ALTER TABLE billing_allowance_reservations DISABLE TRIGGER USER');
 for(const change of ["binding='other'","binding='body',state='held'",`state='spent',account_id='${other.account}'`]){
  await pool.query(`UPDATE billing_allowance_reservations SET ${change} WHERE operation_id=$1`,[free.messageId]);
  for(const intent of ['free-submit','status','handoff'] as const)await assert.rejects(c.reserve(free,intent),{code:'allowance_conflict'},change);
 }
 await pool.query('DELETE FROM billing_allowance_reservations');
 for(const message of [free,paid])for(const intent of ['status','handoff'] as const)
  await assert.rejects(c.reserve(message,intent),{code:'allowance_unavailable'},intent);
});

test('a new owner agreed while a send waits on the account keeps the restaurant sending',async t=>{
 const c=await connection(t);
 for(const intent of ['free-submit','handoff'] as const){
  const box=await c.box(),next=(await c.box()).account,message=c.input(box);
  if(intent==='handoff')await c.reserve(message,'free-submit');
  await whileOwnerLocked(c.f,box,()=>transaction(c.f.pool,async client=>{
   const known={accountId:next,venueId:box.grant.venueId,paid:false};
   assert.deepEqual(await reserveRelay(client,message,intent),intent==='handoff'?{...known,replay:true}:{...known,replay:false,managementOrigin:address});
   // Accounts are locked first, so the owner found before must be free again.
   const free=(id:string)=>c.f.pool.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR UPDATE SKIP LOCKED',[id]);
   assert.equal((await free(box.account)).rowCount,1);
   assert.equal((await free(next)).rowCount,0);
  }),holder=>handOver(holder,box,next));
  assert.deepEqual(await c.records(message.messageId),once);
  for(const again of ['free-submit','status','handoff'] as const)assert.equal((await c.reserve(message,again)).replay,true);
  // Both records keep the account they were made with.
  const kept=intent==='handoff'?box.account:next;
  assert.deepEqual((await c.f.pool.query(`SELECT account_id FROM relay_reservations WHERE message_id=$1
   UNION ALL SELECT account_id FROM billing_allowance_reservations WHERE operation_id=$1`,[message.messageId])).rows,[{account_id:kept},{account_id:kept}]);
 }
});

test('an owner whose account was recovered for another business keeps the restaurant sending',async t=>{
 const c=await connection(t),box=await c.box(),other=await c.box();
 await setRecoveryScope(c.f.pool,box.account,other.organisation);
 assert.deepEqual(await c.answer(box),emailOn(box.installation));
 assert.equal((await c.reserve(c.input(box),'free-submit')).replay,false);
});

test('an owner removed for good while a send waits on the account is refused',async t=>{
 const c=await connection(t),box=await c.box(),message=c.input(box);
 await assert.rejects(whileOwnerLocked(c.f,box,()=>c.reserve(message,'free-submit'),
  holder=>holder.query('DELETE FROM organisation_memberships WHERE organisation_id=$1',[box.organisation])),unavailable);
 assert.deepEqual(await c.records(message.messageId),none);
});

test('a send holds every row it was judged on until it commits',async t=>{
 const c=await connection(t),box=await c.box();
 await transaction(c.f.pool,async client=>{
  await reserveRelay(client,c.input(box),'free-submit');
  for(const [table,column,id] of [['cloud_accounts','id',box.account],['cloud_credentials','account_id',box.account],
   ['organisation_memberships','account_id',box.account],['venues','id',box.grant.venueId],['installations','id',box.installation]])
   assert.equal((await c.f.pool.query(`SELECT 1 FROM ${table} WHERE ${column}=$1 FOR NO KEY UPDATE SKIP LOCKED`,[id])).rowCount,0,table);
 });
});

test('a rollback leaves nothing, and a client without a transaction is refused',async t=>{
 const c=await connection(t),box=await c.box(),message=c.input(box);
 await assert.rejects(transaction(c.f.pool,async client=>{
  assert.equal((await reserveRelay(client,message,'free-submit')).replay,false);
  throw Error('undone');
 }),/undone/);
 assert.deepEqual(await c.records(message.messageId),none);
 const client=await c.f.pool.connect();
 try{await assert.rejects(reserveRelay(client,message,'free-submit'),{name:'RelayError',code:'transaction_required'});}
 finally{client.release();}
 assert.deepEqual(await c.records(message.messageId),none);
});

test('the answer is off while the switch is stopped, and empty where nothing is set up to send',async t=>{
 const c=await connection(t),box=await c.box(),control=new RelayControl(c.f.pool);
 assert.deepEqual(await c.answer(box,false),off);
 await control.stop();
 assert.deepEqual(await c.answer(box),emailOff(box.installation));
 assert.deepEqual(await c.answer(box,false),off);
 await control.resume();
 assert.equal((await c.answer(box)).grant?.enabled,true);
});

test('release 131 keeps each box’s address, and its waiting email under the number it was sent with',async t=>{
 const release=await migrationRelease(131);t.after(()=>release.close());
 const f=await fixture(release);t.after(()=>f.close());
 const c=calls(f),box=await f.venue();
 const {messageId}=await box.submit();
 const before=await f.row(messageId);

 await migrate(f.pool);

 assert.deepEqual(await f.row(messageId),before);
 assert.deepEqual((await f.pool.query('SELECT management_origin FROM installations')).rows,[{management_origin:'https://manage.example.test'}]);
 const waiting={installationId:box.installation,grantId:box.grant.id,grantRevision:1,messageId,binding:before.binding};
 for(const intent of ['free-submit','status','handoff'] as const)assert.equal((await c.reserve(waiting,intent)).replay,true,intent);
 assert.deepEqual(await c.records(messageId),{admitted:1,monthly:0});
 await assert.rejects(c.reserve(c.input(box,{grantId:box.grant.id}),'free-submit'),unavailable);
 assert.equal((await c.reserve(c.input(box),'free-submit')).replay,false);
});

test('the upgrade waits for an account write that then asks for the restaurant',async t=>{
 const release=await migrationRelease(131);t.after(()=>release.close());
 const f=await fixture(release),box=await f.venue(),writer=await f.pool.connect();let upgrade:Promise<unknown>|undefined;
 try{
  await writer.query('BEGIN');await writer.query('UPDATE cloud_accounts SET recovery_enrollment_required=true WHERE id=$1',[box.account]);
  const {rows:[{pid}]}=await writer.query('SELECT pg_backend_pid() AS pid');
  upgrade=migrate(f.pool).then(()=>'migrated',error=>error);
  let blocked=false;
  for(const until=performance.now()+4000;!blocked&&performance.now()<until;await delay(10))
   blocked=(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.schema,pid])).rowCount!==0;
  assert.ok(blocked,'the upgrade waits for the account write');
  const asked=await writer.query('SELECT id FROM venues WHERE id=$1 FOR SHARE',[box.grant.venueId]).then(()=>'asked',error=>error.code);
  await writer.query(asked==='asked'?'COMMIT':'ROLLBACK');
  assert.deepEqual([asked,await upgrade],['asked','migrated']);
  assert.deepEqual((await f.pool.query('SELECT recovery_enrollment_required FROM cloud_accounts WHERE id=$1',[box.account])).rows,[{recovery_enrollment_required:true}]);
 }finally{await writer.query('ROLLBACK');await upgrade;writer.release();await f.close();}
});
