import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {after,before,test} from 'node:test';
import {Pool} from 'pg';
import {EmailOutbox,EmailWorker} from '../src/email-outbox.ts';
import {transaction} from '../src/transaction.ts';
import {lockMailScope} from '../src/recipient-suppression.ts';
import {createSmtpAccountMailer} from '../src/smtp-mailer.ts';
import {config,keys as recipientKeys} from './fixtures/mail-attempt.ts';
import {smtpConfig,tlsSmtp} from './fixtures/ses-smtp.ts';
import {migrate} from '../src/migrate.ts';

const url=process.env.TEST_DATABASE_URL;
if(!url)throw new Error('Run through scripts/test-postgres.mjs');
const schema=`email_shutdown_${randomUUID().replaceAll('-','')}`;
const admin=new Pool({connectionString:url,statement_timeout:3000});
const pool=new Pool({connectionString:url,application_name:schema,options:`-c search_path=${schema}`,statement_timeout:3000});
const connection=new URL(url);
connection.searchParams.set('options',`-c search_path=${schema}`);
const children=new Set<ReturnType<typeof worker>>();

before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{
  for(const child of children){child.process.kill('SIGKILL');await child.exited;}
  await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();
});

const keys={test:randomBytes(32).toString('hex')};

function worker(){
  const name=`email_signal_${randomUUID()}`;
  const cli=new URL('../src/email-worker-cli.ts',import.meta.url);
  // beforeExit observes natural drain; a forced successful exit bypasses it.
  const source=`
    process.once('beforeExit',code=>console.log(JSON.stringify({drained:true,code})));
    await import(${JSON.stringify(cli.href)});
  `;
  const child=spawn(process.execPath,['--input-type=module','-e',source],{
    env:{PATH:process.env.PATH,DATABASE_URL:connection.href,PGAPPNAME:name,
      NODE_ENV:'test',CLOUD_MAIL_TRANSPORT:'local',CLOUD_EMAIL_ACTIVE_KEY_ID:'test',
      CLOUD_EMAIL_KEYS:JSON.stringify(keys)},
    stdio:['ignore','pipe','pipe'],
  });
  let stdout='',stderr='',exitedAt:number|null=null;
  child.once('exit',()=>{exitedAt=performance.now();});
  child.stdout.on('data',chunk=>{stdout+=chunk;});
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  const exited=new Promise<{code:number|null;signal:NodeJS.Signals|null}>((resolve,reject)=>{
    child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));
  });
  const result={process:child,name,exited,exitTime:()=>exitedAt,output:()=>({stdout,stderr})};
  children.add(result);void exited.then(()=>children.delete(result));
  return result;
}

async function sessions(child:ReturnType<typeof worker>){
  return (await admin.query('SELECT state,wait_event_type,query FROM pg_stat_activity WHERE application_name=$1',[child.name])).rows;
}

async function until(check:()=>Promise<boolean>,child:ReturnType<typeof worker>){
  const deadline=performance.now()+6000;
  while(performance.now()<deadline){
    if(await check())return;
    assert.equal(child.process.exitCode,null,`worker exited early: ${child.output().stderr}`);
    assert.equal(child.process.signalCode,null,'worker was terminated before the database observation');
    await delay(20);
  }
  assert.fail('email worker did not reach the expected database state');
}

async function finish(child:ReturnType<typeof worker>){
  const timer=setTimeout(()=>child.process.kill('SIGKILL'),6000);
  try{
    assert.deepEqual(await child.exited,{code:0,signal:null},'the command must finish normally after shutdown');
    assert.deepEqual(child.output(),{stdout:'{"drained":true,"code":0}\n',stderr:''},'shutdown must reach natural event-loop drain');
    assert.deepEqual(await sessions(child),[],'shutdown must close every worker database connection');
  }finally{clearTimeout(timer);}
}

async function dispose(child:ReturnType<typeof worker>){
  if(children.has(child)){child.process.kill('SIGKILL');await child.exited;}
}

// Signals must retain active claims until completion; idle commands must drain naturally.
for(const signal of ['SIGINT','SIGTERM'] as const){
  test(`${signal} stops the idle email command and closes its real database pool`,async()=>{
    const child=worker();
    try{
      await until(async()=>{
        const rows=await sessions(child);
        return rows.length===4&&rows.every(row=>row.state==='idle'&&row.query==='COMMIT');
      },child);
      assert.equal(child.process.kill(signal),true);
      await finish(child);
      assert.equal((await pool.query('SELECT count(*) FROM email_outbox')).rows[0].count,'0');
    }finally{await dispose(child);}
  });

  test(`${signal} retains four blocked email connections for one second and exits after lock release`,async()=>{
    const lock=await pool.connect();
    let child:ReturnType<typeof worker>|undefined;
    try{
      await lock.query('BEGIN');await lock.query('LOCK TABLE email_outbox IN ACCESS EXCLUSIVE MODE');
      child=worker();
      const active=child;
      await until(async()=>{
        const rows=await sessions(active);
        return rows.length===4&&rows.every(row=>row.state==='active'&&row.wait_event_type==='Lock'&&row.query.includes('SELECT * FROM email_outbox'));
      },active);
      assert.equal(child.process.kill(signal),true);
      await delay(1000);
      assert.equal(child.process.exitCode,null,'shutdown must await active database claims');
      assert.equal(child.process.signalCode,null,'shutdown must retain active database claims');
      assert.equal(child.exitTime(),null,'the process must remain live for the full one-second hold');
      assert.equal((await sessions(child)).length,4,'all blocked claims remain owned until lock release');
      const releasedAt=performance.now();
      await lock.query('ROLLBACK');
      await finish(child);
      assert.ok(child.exitTime()!>=releasedAt,'command exit must follow database lock release');
      assert.equal((await pool.query('SELECT count(*) FROM email_outbox')).rows[0].count,'0');
    }finally{
      await lock.query('ROLLBACK');lock.release();
      if(child)await dispose(child);
    }
  });
}

for(const [outcome,title] of [
  ['held','SIGTERM stops inside 10 seconds while the queued claim remains locked'],
  ['released','a queued claim released during shutdown stays pending'],
  ['cancelled','a database cancellation during stop is reported as a failure'],
] as const){
  test(title,async(t)=>{
    const outbox=new EmailOutbox({activeKeyId:'test',keys});
    const id=await transaction(pool,client=>outbox.enqueue(client,'password_changed',{email:'pending@example.test'}));
    const lock=await pool.connect();
    let child:ReturnType<typeof worker>|undefined;
    let watchdog:ReturnType<typeof setTimeout>|undefined;
    let lockReleased=false;
    try{
      await lock.query('BEGIN');
      await lock.query('LOCK TABLE email_outbox IN ACCESS EXCLUSIVE MODE');
      const active=child=worker();
      await until(async()=>{
        const rows=await sessions(active);
        return rows.length===4&&rows.every(row=>row.wait_event_type==='Lock'&&row.query.includes('SELECT * FROM email_outbox'));
      },active);
      const stoppedAt=performance.now();
      assert.equal(child.process.kill('SIGTERM'),true);
      watchdog=setTimeout(()=>active.process.kill('SIGKILL'),12000);
      if(outcome==='released'){
        await delay(1000);
        await lock.query('ROLLBACK');
        lockReleased=true;
      }
      if(outcome==='cancelled'){
        await delay(1000);
        const result=await admin.query("SELECT pg_cancel_backend(pid) AS cancelled FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[child.name]);
        assert.equal(result.rows.filter(row=>row.cancelled).length,4);
      }
      const exit=await child.exited;
      const elapsed=child.exitTime()!-stoppedAt;
      t.diagnostic(`Worker exited ${Math.round(elapsed)} ms after SIGTERM`);
      if(outcome==='held'){
        t.diagnostic(`${(await sessions(child)).length} sessions still visible with the lock held`);
        await delay(Math.max(0,10100-(performance.now()-stoppedAt)));
      }
      const cancel=outcome==='cancelled';
      assert.deepEqual(exit,{code:cancel?1:0,signal:null});
      assert.deepEqual(child.output(),{stdout:`{"drained":true,"code":${cancel?1:0}}\n`,stderr:cancel?'Email worker failed; check database, key and mail configuration\n':''});
      assert.ok(elapsed<10000,'worker must exit inside the 10-second stop allowance');
    }finally{
      clearTimeout(watchdog);
      if(child)await dispose(child);
      if(!lockReleased)await lock.query('ROLLBACK');
      lock.release();
    }
    for(let checks=0;checks<50&&(await sessions(child!)).length;checks++)await delay(20);
    assert.deepEqual(await sessions(child!),[]);
    const pending=await pool.query('DELETE FROM email_outbox WHERE id=$1 RETURNING status,attempts,claim_id',[id]);
    assert.deepEqual(pending.rows,[{status:'pending',attempts:0,claim_id:null}]);
  });
}

for(const holdAdmission of [false,true])test(holdAdmission
  ?'the drain deadline ends a blocked admission without sending'
  :'a stop after claim commit prevents a new provider attempt',async(t)=>{
  const stop=new AbortController(),drain=new AbortController();
  const outbox=new class extends EmailOutbox {
    override open(...args:Parameters<EmailOutbox['open']>){
      if(!holdAdmission)stop.abort();
      return super.open(...args);
    }
  }({activeKeyId:'test',keys});
  const smtp=await tlsSmtp();
  t.after(()=>smtp.close());
  const id=await transaction(pool,client=>outbox.enqueue(client,'password_changed',{email:'pending@example.test'}));
  const ses={config:config(),recipientKeys};
  const mailer=createSmtpAccountMailer({...smtpConfig,port:smtp.port},{ca:smtp.cert},ses.config);
  const account=new EmailWorker(pool,outbox,mailer,{ses});
  const lock=holdAdmission?await pool.connect():undefined;
  let work:Promise<boolean>|undefined;
  let lockReleased=false;
  try{
    if(lock){await lock.query('BEGIN');await lockMailScope(lock,ses.config.scope);}
    work=account.runOnce({stop:stop.signal,drain:drain.signal});
    if(lock){
      const deadline=performance.now()+2000;
      const pid=await Promise.race([work.then(()=>assert.fail('the worker ended before its admission was blocked')),(async()=>{
        while(performance.now()<deadline){
          const {rows:[blocked]}=await admin.query(`SELECT pid FROM pg_stat_activity WHERE application_name=$1
            AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock%'`,[schema]);
          if(blocked)return blocked.pid;
          await delay(20);
        }
        assert.fail('the committed claim must reach the provider scope lock');
      })()]);
      stop.abort();drain.abort();
      const watchdog=new AbortController();
      try{
        await Promise.race([work,delay(1000,undefined,{signal:watchdog.signal}).then(()=>assert.fail('the drain must end the admission before the statement timeout'))]);
      }finally{watchdog.abort();}
      await lock.query('ROLLBACK');
      lockReleased=true;
      const active=async()=>(await admin.query('SELECT pid FROM pg_stat_activity WHERE pid=$1',[pid])).rowCount;
      for(let checks=0;checks<50&&await active();checks++)await delay(20);
      assert.equal(await active(),0,'the abandoned admission backend must close after the lock is released');
    }else{
      await work;
      assert.equal(stop.signal.aborted,true,'the real claim must reach payload decoding');
    }
    const state=await pool.query('SELECT status,attempts,lease_until>clock_timestamp() AS leased FROM email_outbox WHERE id=$1',[id]);
    assert.deepEqual(state.rows,[{status:'processing',attempts:1,leased:true}]);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM mail_attempts WHERE queue_id=$1',[id])).rows[0].n,0);
    assert.equal(smtp.connections,0);
  }finally{
    if(lock){if(!lockReleased)await lock.query('ROLLBACK');lock.release();}
    await work?.catch(()=>{});
    await pool.query('DELETE FROM email_outbox WHERE id=$1',[id]);
  }
});

test('the drain deadline preserves a database error already returned before rollback',async(t)=>{
  const drain=new AbortController();
  let sawRollback!:()=>void,resumeRollback!:()=>void;
  const rollbackStarted=new Promise<void>(resolve=>{sawRollback=resolve;});
  const rollbackHeld=new Promise<void>(resolve=>{resumeRollback=resolve;});
  pool.once('acquire',client=>{
    const query=client.query.bind(client);
    t.mock.method(client,'query',async(sql:string)=>{
      if(sql==='ROLLBACK'){
        sawRollback();
        await rollbackHeld;
      }
      return query(sql);
    });
  });
  const work=transaction(pool,client=>client.query('SELECT 1/0'),{drain:drain.signal});
  try{
    await Promise.race([rollbackStarted,work]);
    drain.abort();
    await assert.rejects(work,{code:'22012'});
  }finally{resumeRollback();}
});
