import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {after,before,test} from 'node:test';
import {Pool} from 'pg';
import {SMTPServer} from 'smtp-server';
import type {Socket} from 'node:net';
import {EmailOutbox} from '../src/email-outbox.ts';
import {migrate} from '../src/migrate.ts';
import {transaction} from '../src/transaction.ts';
import {smtpConfig,tlsSmtp} from './fixtures/ses-smtp.ts';

const url=process.env.TEST_DATABASE_URL;
if(!url)throw new Error('Run through scripts/test-postgres.mjs');
const schema=`email_disconnect_stop_${randomUUID().replaceAll('-','')}`;
const admin=new Pool({connectionString:url,statement_timeout:3000});
const pool=new Pool({connectionString:url,options:`-c search_path=${schema}`,statement_timeout:3000});
const connection=new URL(url);
connection.searchParams.set('options',`-c search_path=${schema}`);
const keys={test:randomBytes(32).toString('hex')};
const outbox=new EmailOutbox({activeKeyId:'test',keys});

before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});

// Losing the SMTP acknowledgement must retain retryable mail while shutdown drains.
for(const signal of ['SIGINT','SIGTERM'] as const){
  test(`${signal} waits one second for SMTP connection loss, records a delayed retry and drains naturally without later mail`,async(t)=>{
    await pool.query('DELETE FROM email_outbox');
    let disconnect:(()=>void)|undefined;
    const messages:{to:string[];raw:string}[]=[];
    const sockets=new Set<Socket>();
    let connections=0,disconnects=0;
    const smtp=new SMTPServer({authOptional:true,disabledCommands:['AUTH','STARTTLS'],logger:false,
      onData(stream,session,_callback){
        const chunks:Buffer[]=[];
        stream.on('data',chunk=>chunks.push(chunk));
        stream.on('end',()=>{
          messages.push({to:session.envelope.rcptTo.map(to=>to.address),raw:Buffer.concat(chunks).toString()});
          disconnect=()=>{
            disconnect=undefined;
            assert.equal(sockets.size,1,'destroy only the owned message connection');
            disconnects++;
            for(const socket of sockets)socket.destroy();
          };
        });
      },
    });
    smtp.server.on('connection',socket=>{connections++;sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
    t.after(async()=>{
      for(const socket of sockets)socket.destroy();
      if(smtp.server.listening)await new Promise<void>(resolve=>smtp.close(resolve));
    });
    await new Promise<void>((resolve,reject)=>{smtp.once('error',reject);smtp.listen(0,'127.0.0.1',resolve);});
    const address=smtp.server.address();assert.ok(address&&typeof address!=='string');
    const first=await transaction(pool,client=>outbox.enqueue(client,'password_changed',{email:'first@example.test'}));
    const name=`email_disconnect_signal_${randomUUID()}`;
    const cli=new URL('../src/email-worker-cli.ts',import.meta.url);
    // beforeExit observes work draining; a forced successful exit bypasses it.
    const source=`
      process.once('beforeExit',code=>console.log(JSON.stringify({drained:true,code})));
      await import(${JSON.stringify(cli.href)});
    `;
    const child=spawn(process.execPath,['--input-type=module','-e',source],{
      env:{PATH:process.env.PATH,DATABASE_URL:connection.href,PGAPPNAME:name,NODE_ENV:'test',
        CLOUD_MAIL_TRANSPORT:'local',MAILPIT_SMTP_PORT:String(address.port),
        CLOUD_EMAIL_ACTIVE_KEY_ID:'test',CLOUD_EMAIL_KEYS:JSON.stringify(keys)},
      stdio:['ignore','pipe','pipe'],
    });
    let stdout='',stderr='',exitAt:number|null=null;
    child.stdout.on('data',chunk=>{stdout+=chunk;});child.stderr.on('data',chunk=>{stderr+=chunk;});
    child.once('exit',()=>{exitAt=performance.now();});
    const exited=new Promise<{code:number|null;signal:NodeJS.Signals|null}>((resolve,reject)=>{
      child.once('error',reject);child.once('close',(code,exitSignal)=>resolve({code,signal:exitSignal}));
    });
    let closed=false;void exited.then(()=>{closed=true;});
    const sessions=async()=> (await admin.query('SELECT state FROM pg_stat_activity WHERE application_name=$1',[name])).rows;
    const row=async(id:string)=>(await pool.query('SELECT status,attempts,failures,payload,key_id,claim_id,lease_until,finished_at,last_error,available_at FROM email_outbox WHERE id=$1',[id])).rows[0];
    const watchdog=setTimeout(()=>child.kill('SIGKILL'),10000);
    try{
      const deadline=performance.now()+6000;
      while(!disconnect&&performance.now()<deadline){
        assert.equal(child.exitCode,null,`worker exited before SMTP handoff: ${stderr}`);
        assert.equal(child.signalCode,null);
        await delay(20);
      }
      assert.ok(disconnect,'the real local transport must submit a complete SMTP message');
      assert.equal((await row(first)).status,'processing');
      assert.equal(child.kill(signal),true);
      await delay(1000);
      assert.equal(exitAt,null,'command must remain live throughout the one-second SMTP hold');
      assert.equal(child.exitCode,null);assert.equal(child.signalCode,null);
      assert.ok((await sessions()).length>0,'database sessions remain while delivery is pending');
      const held=await row(first);
      assert.equal(held.status,'processing');assert.equal(held.attempts,1);assert.equal(held.failures,0);
      assert.notEqual(held.payload,null);assert.notEqual(held.claim_id,null);assert.notEqual(held.lease_until,null);
      assert.equal(held.finished_at,null,'held delivery must not be recorded as finished');
      const later=await transaction(pool,client=>outbox.enqueue(client,'password_changed',{email:'later@example.test'}));
      const beforeDisconnect:Date=(await pool.query('SELECT clock_timestamp() AS now')).rows[0].now;
      const disconnectedAt=performance.now();disconnect();
      assert.deepEqual(await exited,{code:0,signal:null});
      assert.ok(exitAt!>=disconnectedAt,'command exit must follow SMTP connection loss');
      assert.ok(exitAt!-disconnectedAt<2000,'connection loss must drain before the five-second SMTP inactivity timeout');
      assert.deepEqual({stdout,stderr},{stdout:'{"drained":true,"code":0}\n',stderr:''},'shutdown must reach natural event-loop drain');
      assert.deepEqual(await sessions(),[],'no worker database session remains after exit');
      assert.equal(disconnects,1);assert.equal(connections,1,'shutdown must not reconnect to deliver later mail');
      assert.equal(messages.length,1);assert.deepEqual(messages[0]!.to,['first@example.test']);
      assert.match(messages[0]!.raw,/Subject: /);
      const afterExit:Date=(await pool.query('SELECT clock_timestamp() AS now')).rows[0].now;
      const retried=await row(first);
      assert.equal(retried.status,'pending');assert.equal(retried.attempts,1);assert.equal(retried.failures,1);
      assert.deepEqual(retried.payload,held.payload);assert.equal(retried.key_id,'test');
      assert.equal(retried.claim_id,null);assert.equal(retried.lease_until,null);assert.equal(retried.finished_at,null);
      assert.equal(retried.last_error,'delivery_failed');
      assert.ok(retried.available_at.getTime()>=beforeDisconnect.getTime()+30000,'retry must wait the full first-failure delay');
      assert.ok(retried.available_at.getTime()<=afterExit.getTime()+30000,'first retry must not be deferred beyond its existing delay');
      const pending=await row(later);
      assert.equal(pending.status,'pending');assert.equal(pending.attempts,0);assert.equal(pending.failures,0);
      assert.notEqual(pending.payload,null);assert.equal(pending.claim_id,null);assert.equal(pending.finished_at,null);
      assert.equal((await pool.query('SELECT count(*) FROM email_outbox')).rows[0].count,'2');
    }finally{
      clearTimeout(watchdog);
      if(!closed){child.kill('SIGKILL');await exited;}
    }
  });
}

for(const production of [true,false])test(production
  ?'SIGTERM drains a silent production SMTP handoff after recording a delivery timeout'
  :'SIGTERM drains a silent local capture handoff within its socket timeout',async(t)=>{
  await pool.query('DELETE FROM email_outbox');
  const recipients:string[][]=[];
  // The server holds its reply past the watchdog so only the client can time out the delivery.
  const smtp=await tlsSmtp({...(production?{}:{secure:false,authOptional:true,disabledCommands:['AUTH','STARTTLS']}),socketTimeout:35000,onData(stream,session,_callback){
    stream.resume();
    stream.once('end',()=>recipients.push(session.envelope.rcptTo.map(to=>to.address)));
  }});
  t.after(()=>smtp.close());
  const first=await transaction(pool,client=>outbox.enqueue(client,'password_changed',{email:'first@example.test'}));
  const name=`email_silent_signal_${randomUUID()}`;
  const cli=new URL('../src/email-worker-cli.ts',import.meta.url);
  const source=`
    process.once('beforeExit',code=>console.log(JSON.stringify({drained:true,code})));
    await import(${JSON.stringify(cli.href)});
  `;
  const child=spawn(process.execPath,['--input-type=module','-e',source],{
    env:{PATH:process.env.PATH,DATABASE_URL:connection.href,PGAPPNAME:name,
      CLOUD_EMAIL_ACTIVE_KEY_ID:'test',CLOUD_EMAIL_KEYS:JSON.stringify(keys),
      ...(production?{NODE_ENV:'production',CLOUD_MAIL_TRANSPORT:'smtp',CLOUD_SMTP_HOST:smtpConfig.host,
        CLOUD_SMTP_PORT:String(smtp.port),CLOUD_SMTP_USER:smtpConfig.user,CLOUD_SMTP_PASSWORD:smtpConfig.password,
        CLOUD_MAIL_FROM:smtpConfig.from,CLOUD_PORTAL_ORIGIN:smtpConfig.portalOrigin,NODE_EXTRA_CA_CERTS:smtp.certPath}
        :{NODE_ENV:'test',CLOUD_MAIL_TRANSPORT:'local',MAILPIT_SMTP_PORT:String(smtp.port)})},
    stdio:['ignore','pipe','pipe'],
  });
  let stdout='',stderr='',exitAt=0;
  child.stdout.on('data',chunk=>{stdout+=chunk;});
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  child.once('exit',()=>{exitAt=performance.now();});
  const exited=new Promise<{code:number|null;signal:NodeJS.Signals|null}>((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',(code,signal)=>resolve({code,signal}));
  });
  const row=async(id:string)=>(await pool.query(
    'SELECT status,attempts,failures,payload,key_id,claim_id,lease_until,finished_at,last_error,available_at FROM email_outbox WHERE id=$1',[id])).rows[0];
  let watchdog:ReturnType<typeof setTimeout>|undefined;
  try{
    const startupDeadline=performance.now()+6000;
    while(!recipients.length&&performance.now()<startupDeadline){
      assert.equal(child.exitCode,null,`worker exited before SMTP handoff: ${stderr}`);
      assert.equal(child.signalCode,null);
      await delay(20);
    }
    assert.deepEqual(recipients,[['first@example.test']],'the relay must receive the complete first message');
    const held=await row(first);
    assert.equal(held.status,'processing');
    assert.notEqual(held.payload,null);
    const beforeStop:Date=(await pool.query('SELECT clock_timestamp() AS now')).rows[0].now;
    const stoppedAt=performance.now();
    assert.equal(child.kill('SIGTERM'),true);
    watchdog=setTimeout(()=>child.kill('SIGKILL'),22000);
    await delay(1000);
    assert.equal(exitAt,0,'the worker must keep waiting for the relay after SIGTERM');
    assert.equal(smtp.activeConnections,1,'the relay must keep the first connection open during the hold');
    const later=await transaction(pool,client=>outbox.enqueue(client,'password_changed',{email:'later@example.test'}));
    const result=await exited;
    t.diagnostic(`Worker exited ${Math.round(exitAt-stoppedAt)} ms after SIGTERM`);
    assert.deepEqual(result,{code:0,signal:null},'worker must exit before the 22-second shutdown watchdog');
    assert.deepEqual({stdout,stderr},{stdout:'{"drained":true,"code":0}\n',stderr:''});
    assert.deepEqual((await admin.query('SELECT state FROM pg_stat_activity WHERE application_name=$1',[name])).rows,[]);
    const afterExit:Date=(await pool.query('SELECT clock_timestamp() AS now')).rows[0].now;
    const retried=await row(first);
    if(production)assert.equal(retried.last_error,'delivery_timeout');
    else assert.ok(['delivery_failed','delivery_timeout'].includes(retried.last_error));
    assert.equal(retried.status,'pending');
    assert.equal(retried.attempts,1);
    assert.equal(retried.failures,1);
    assert.deepEqual(retried.payload,held.payload);
    assert.equal(retried.key_id,'test');
    assert.equal(retried.claim_id,null);
    assert.equal(retried.lease_until,null);
    assert.equal(retried.finished_at,null);
    assert.ok(retried.available_at.getTime()>=beforeStop.getTime()+30000);
    assert.ok(retried.available_at.getTime()<=afterExit.getTime()+30000);
    const pending=await row(later);
    assert.equal(pending.status,'pending');
    assert.equal(pending.attempts,0);
    assert.equal(pending.failures,0);
    assert.notEqual(pending.payload,null);
    assert.equal(pending.claim_id,null);
    assert.equal(pending.finished_at,null);
    assert.equal(smtp.connections,1,'shutdown must not reconnect to deliver later mail');
    assert.deepEqual(recipients,[['first@example.test']]);
    assert.ok(exitAt-stoppedAt<10000,'worker must exit inside the 10-second stop allowance');
  }finally{
    clearTimeout(watchdog);
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    await exited;
  }
});
