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
 for(const name of migrationNames.slice(0,migrationNames.indexOf('122_contact_messages.sql'))){
  const sql=await readFile(new URL('../migrations/'+name,import.meta.url),'utf8');await client.query(sql);
  await client.query('INSERT INTO schema_migrations(name,digest) VALUES($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
 }
});

test('migration 122 waits for an email worker that is claiming a message, without a deadlock',async()=>{
 const f=await fixture(previous),worker=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  await worker.query('BEGIN');await worker.query('SELECT id FROM email_outbox LIMIT 1 FOR UPDATE SKIP LOCKED');
  const {rows:[{pid}]}=await worker.query('SELECT pg_backend_pid() AS pid');
  pending=migrate(f.pool).then(()=>'migrated',error=>error);
  const until=performance.now()+4000;let blocked=false;
  while(!blocked&&performance.now()<until){
   blocked=(await f.pool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.schema,pid])).rowCount!==0;
   if(!blocked)await delay(10);
  }
  assert.ok(blocked,'the migration waits for the worker');
  await worker.query("UPDATE email_outbox SET status='processing' WHERE false");
  await worker.query('COMMIT');
  assert.equal(await pending,'migrated');
 }finally{await worker.query('ROLLBACK');await pending;worker.release();await f.close();}
});
