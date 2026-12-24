import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import type {Pool} from 'pg';
import {migrate,migrationNames} from '../src/migrate.ts';
import {transaction} from '../src/transaction.ts';
import {fixture} from './fixtures/relay-worker.ts';

const previous=(pool:Pool)=>transaction(pool,async client=>{
 await client.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
 for(const name of migrationNames.slice(0,migrationNames.indexOf('125_backup_stopped_notice.sql'))){
  const sql=await readFile(new URL('../migrations/'+name,import.meta.url),'utf8');await client.query(sql);
  await client.query('INSERT INTO schema_migrations(name,digest) VALUES($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
 }
});

for(const [writer,first,second] of [
 ['a backup alarm that then queues an email','SELECT venue_id FROM backup_locations',"UPDATE email_outbox SET status='pending' WHERE false"],
 ['an email worker that is claiming a message','SELECT id FROM email_outbox LIMIT 1 FOR UPDATE SKIP LOCKED',"UPDATE email_outbox SET status='processing' WHERE false"],
] as const)test(`migration 125 waits for ${writer}, without a deadlock`,async()=>{
 const f=await fixture(previous),client=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  await client.query('BEGIN');await client.query(first);
  const {rows:[{pid}]}=await client.query('SELECT pg_backend_pid() AS pid');
  pending=migrate(f.pool).then(()=>'migrated',error=>error.code);
  const until=performance.now()+4000;let blocked=false;
  while(!blocked&&performance.now()<until){
   blocked=(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.schema,pid])).rowCount!==0;
   if(!blocked)await delay(10);
  }
  assert.ok(blocked,'the migration waits');
  const wrote=await client.query(second).then(()=>'wrote',error=>error.code);
  await client.query(wrote==='wrote'?'COMMIT':'ROLLBACK');
  assert.deepEqual([wrote,await pending],['wrote','migrated']);
 }finally{await client.query('ROLLBACK');await pending;client.release();await f.close();}
});
