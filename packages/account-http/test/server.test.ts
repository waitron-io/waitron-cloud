import assert from 'node:assert/strict';
import { after, before, beforeEach, test, type TestContext } from 'node:test';
import { request, type ClientRequest } from 'node:http';
import { connect, createServer, type Socket } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {mkdir,readdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { generateKeyPairSync,randomBytes,randomUUID,sign } from 'node:crypto';
import {createSession,encryptFactorSecret,hashSecret} from '@waitron-cloud/identity';
import {recoveryCodeHash} from '../../registration/src/password-login.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { startAccountServer } from '../src/server.ts';
import {migrationNames,createLeaseIssuer,encodeMachine,transaction} from '@waitron-cloud/registration';
import {connectedVenue} from '../../translation/test/fixtures.ts';
import {RemoteAccessStore} from '../../remote-access/src/placement.ts';
import {guestMenuAuthority} from '@waitron-cloud/remote-access/guest-menu';
import {guestMenuFixture} from '../../remote-access/test/fixtures/guest-menu.ts';
import { database } from './fixtures.ts';
import {amazon,arn,onlyAwsSettings} from '../../backups/test/fixtures/amazon.ts';
let db: Awaited<ReturnType<typeof database>>;
before(async () => {db = await database();});
after(async () => {await db.close();});
beforeEach(async () => {await db.pool.query('TRUNCATE account_rate_limits, email_outbox, signup_requests CASCADE');});
const config = () => ({portalOrigin: 'http://localhost', production: false, rateKey: db.rateKey, trustedProxyIps: [] as string[]});
const portalAssets = new Map([
  ['/index.html', {body: Buffer.from('<!doctype html><title>Cloud</title>'), contentType: 'text/html; charset=utf-8'}],
  ['/app.js', {body: Buffer.from('/* portal */'), contentType: 'text/javascript; charset=utf-8'}],
  ['/app.css', {body: Buffer.from('body {}'), contentType: 'text/css; charset=utf-8'}],
]);
async function host(trustedProxyIps: string[] = [], withPortal = false) {
  const running = await startAccountServer({pool: db.pool, outbox: db.outbox, config: {...config(), trustedProxyIps}, port: 0,
    ...(withPortal ? {portalAssets} : {})});
  const address = running.server.address(); assert.ok(address && typeof address !== 'string');
  return {...running, port: address.port};
}
function send(port: number, path = '/session', body?: string, headers: Record<string, string> = {}, end = true) {
  let req: ClientRequest;
  const result = new Promise<{status: number; headers: import('node:http').IncomingHttpHeaders; body: string}>((resolve, reject) => {
    req = request({host: '127.0.0.1', port, path: `/api/account${path}`, method: body === undefined ? 'GET' : 'POST', headers: {host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', ...headers}}, res => {
      let text = ''; res.on('data', chunk => {text += chunk;});
      res.on('end', () => resolve({status: res.statusCode!, headers: res.headers, body: text})); res.on('error', reject);
    });
    req.on('error', reject); if (body !== undefined) req.write(body); if (end) req.end();
  });
  // Aborted clients are deliberate fixtures; consume their rejection even before awaiting it.
  void result.catch(() => {});
  return {result, abort() {req.destroy();}};
}
function health(port:number,path:'/api/health/live'|'/api/health/ready'){
 let req:ClientRequest;
 const result=new Promise<{status:number;body:string}>((resolve,reject)=>{
  req=request({host:'127.0.0.1',port,path,headers:{host:'localhost'}},response=>{
   let body='';response.on('data',chunk=>{body+=chunk;});response.on('end',()=>resolve({status:response.statusCode!,body}));response.on('error',reject);
  });
  req.on('error',reject);req.end();
 });
 void result.catch(()=>{});return {result,abort(){req.destroy();}};
}
async function until(check: () => Promise<boolean>, ms = 5000) {
  const deadline = Date.now() + ms;
  while (!await check()) {if (Date.now() >= deadline) throw new Error('Condition timed out'); await delay(20);}
}
async function queued() {return Number((await db.pool.query('SELECT count(*) FROM email_outbox')).rows[0].count);}
test('real host bounds streamed bodies and recovers without queuing mail', async () => {
  const running = await host();
  try {
    const response = await send(running.port, '/signup/request', `{"email":"${'x'.repeat(17000)}"}`).result;
    assert.equal(response.status, 413); assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(await queued(), 0); assert.equal((await send(running.port).result).status, 401);
  } finally {await running.close();}
});
test('a declared oversized body is refused before the client finishes sending it', async () => {
  const running = await host();
  const pending = send(running.port, '/signup/request', '{', {'content-length': '16385'}, false);
  try {
    const started = performance.now();
    const response = await pending.result;
    assert.equal(response.status, 413);
    assert.ok(performance.now() - started < 2000, 'response waited for the incomplete request body');
    assert.equal(await queued(), 0);
    assert.equal((await send(running.port).result).status, 401);
  } finally {pending.abort(); await running.close();}
});
test('stalled bodies expire, aborted clients release slots, and admission is bounded', async () => {
  const running = await host(); const pending: ReturnType<typeof send>[] = [];
  try {
    for (let i = 0; i < 8; i++) pending.push(send(running.port, '/signup/request', '{', {}, false));
    await until(async () => Number((await db.pool.query('SELECT sum(attempts) AS n FROM account_rate_limits')).rows[0].n) >= 8);
    const busy = await send(running.port).result;
    assert.equal(busy.status, 503); assert.equal(busy.headers['retry-after'], '1');
    pending[0]!.abort();
    await until(async () => (await send(running.port).result).status === 401);
    assert.equal((await pending[1]!.result).status, 408);
    assert.equal(await queued(), 0); assert.equal((await send(running.port).result).status, 401);
  } finally {for (const item of pending) item.abort(); await running.close();}
});
test('one slow readiness probe cannot fill admission and liveness remains available',async()=>{
 const running=await host(),locker=await db.secondPool.connect(),probes:ReturnType<typeof health>[]=[];
 let ordinaryStatus=0,liveStatus=0;let results:{status:number;body:string}[]=[];
 try{
  await locker.query('BEGIN');await locker.query('LOCK TABLE schema_migrations IN ACCESS EXCLUSIVE MODE');
  for(let index=0;index<8;index++)probes.push(health(running.port,'/api/health/ready'));
  await until(async()=>Number((await db.secondPool.query("SELECT count(*)::integer AS count FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'SELECT count(*)::integer AS count FROM schema_migrations%'",[db.schema])).rows[0].count)>=1);
  ordinaryStatus=(await send(running.port).result).status;
  const live=await health(running.port,'/api/health/live').result;
  liveStatus=live.status;assert.deepEqual(JSON.parse(live.body),{status:'live'});
 }finally{
  await locker.query('ROLLBACK');locker.release();
  results=await Promise.all(probes.map(item=>item.result));
  await running.close();
 }
 assert.equal(ordinaryStatus,401);assert.equal(liveStatus,200);
 assert.deepEqual(results.map(result=>result.status).sort(),[200,503,503,503,503,503,503,503]);
});
test('header size and receive deadlines are enforced over raw TCP', async () => {
  const running = await host();
  async function raw(data: string) {
    const socket = connect(running.port, '127.0.0.1'); let response = '';
    socket.on('data', chunk => {response += chunk;}); socket.on('error', () => {});
    const deadline = setTimeout(() => socket.destroy(), 8000);
    const closed = once(socket, 'close'); socket.write(data); await closed; clearTimeout(deadline); return response;
  }
  try {
    const oversized = await raw(`GET /api/account/session HTTP/1.1\r\nHost: localhost\r\nX-Large: ${'x'.repeat(9000)}\r\n\r\n`);
    assert.match(oversized, /^HTTP\/1.1 431/); assert.match(oversized, /Cache-Control: no-store/i); assert.match(oversized, /Referrer-Policy: no-referrer/i);
    const started = Date.now();
    assert.match(await raw('GET /api/account/session HTTP/1.1\r\nHost: local'), /^HTTP\/1.1 408/);
    assert.ok(Date.now() - started < 7500);
    assert.equal((await send(running.port).result).status, 401);
  } finally {await running.close();}
});
test('real socket proxy configuration rejects ambiguous forwarding and duplicate cookies', async () => {
  const running = await host(['127.0.0.1']);
  try {
    for (const value of ['', '127.1', '1.2.3.4, 5.6.7.8']) assert.equal((await send(running.port, '/session', undefined, {'x-forwarded-for': value}).result).status, 400);
    assert.equal((await send(running.port, '/session', undefined, {'x-forwarded-for': '1.2.3.4'}).result).status, 401);
    assert.equal((await send(running.port, '/session', undefined, {'x-forwarded-for': '1.2.3.4', cookie: 'cloud_session=one; cloud_session=two'}).result).status, 400);
  } finally {await running.close();}
});
function cli(overrides: NodeJS.ProcessEnv = {}, databaseUrl = process.env.TEST_DATABASE_URL!, lifetimeMs = 20000) {
  const url = new URL(databaseUrl); url.searchParams.set('options', `-c search_path=${db.schema}`);
  const child = spawn(process.execPath, [new URL('../src/server-cli.ts', import.meta.url).pathname], {env: {...process.env,
    DATABASE_URL: url.href, CLOUD_EMAIL_ACTIVE_KEY_ID: 'test', CLOUD_EMAIL_KEYS: JSON.stringify(db.keys),
    CLOUD_HTTP_RATE_KEY: db.rateKey, CLOUD_PORTAL_ORIGIN: 'http://localhost', CLOUD_HTTP_PORT: '0', CLOUD_HTTP_HOST: '127.0.0.1',
    NODE_ENV: 'test', CLOUD_HTTP_TRUSTED_PROXY_IPS: '', ...overrides}, stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = ''; let stderr = '';
  child.stdout.on('data', chunk => {stdout += chunk;}); child.stderr.on('data', chunk => {stderr += chunk;});
  const exited = once(child, 'exit').then(([code, signal]) => ({code, signal, stdout, stderr}));
  const deadline = setTimeout(() => child.kill('SIGKILL'), lifetimeMs);
  void exited.finally(() => clearTimeout(deadline));
  return {child, exited, diagnostics: () => stderr, async ready() {
    await until(async () => stdout.includes('\n') || child.exitCode !== null);
    assert.equal(child.exitCode, null, stderr); return JSON.parse(stdout.trim()).port as number;
  }, async stop() {child.kill('SIGTERM'); return exited;}};
}
const fastTimer = `const interval=globalThis.setInterval;
  globalThis.setInterval=(callback,ms,...args)=>interval(callback,ms===60000?20:ms,...args);`;
const fastCleanup = {NODE_OPTIONS:`--import=data:text/javascript;base64,${Buffer.from(fastTimer).toString('base64')}`};
test('the account CLI clears the device name after sign-out', async () => {
  const accountId = randomUUID();
  await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [accountId]);
  await transaction(db.pool, client => createSession(client, accountId));
  const running = cli(fastCleanup);
  try {
    await running.ready();
    await db.pool.query("UPDATE cloud_sessions SET signed_in_on='safari/iphone', ended_at=clock_timestamp() WHERE account_id=$1", [accountId]);
    await until(async () => (await db.pool.query('SELECT signed_in_on FROM cloud_sessions WHERE account_id=$1', [accountId])).rows[0]?.signed_in_on === null);
  } finally { await running.stop(); }
});

test('the account CLI deletes newly expired demo installations without a separate worker', async () => {
  const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const {venueId,installationId,accountId} = await connectedVenue(db,issuer,'http://localhost');
  await db.pool.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=clock_timestamp()+interval '1 month',
    display_name='Synthetic demo',setup_address='["Synthetic address"]' WHERE id=$1`,[venueId,accountId]);
  await db.pool.query('CREATE TABLE demo_cleanup_blocker (installation_id uuid REFERENCES installations(id))');
  await db.pool.query('INSERT INTO demo_cleanup_blocker VALUES($1)',[installationId]);
  const running = cli({...fastCleanup,CLOUD_DEMO_PAIRING:'false'});
  try {
    const port = await running.ready();
    await db.pool.query('UPDATE venues SET demo_expires_at=clock_timestamp() WHERE id=$1',[venueId]);
    await until(async () => running.diagnostics().split("code: '23503'").length >= 3);
    const diagnostics = running.diagnostics();
    assert.ok(diagnostics.includes(venueId));
    assert.ok(diagnostics.includes('demo_cleanup_blocker_installation_id_fkey'));
    assert.ok(!diagnostics.includes('violates foreign key constraint'));
    assert.equal((await db.pool.query('SELECT 1 FROM installations WHERE id=$1',[installationId])).rowCount,1);
    await db.pool.query('DELETE FROM demo_cleanup_blocker');
    await until(async () => !(await db.pool.query('SELECT 1 FROM installations WHERE id=$1',[installationId])).rowCount);
    assert.equal((await health(port,'/api/health/ready').result).status,200);
  } finally {
    const outcome = await running.stop();
    await db.pool.query('DROP TABLE demo_cleanup_blocker');
    assert.equal(outcome.code,0,outcome.stderr);
  }
});
test('the account CLI sends the backup warning, and its failure and the other clean-up do not stop each other', async () => {
  const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const {venueId,installationId,accountId} = await connectedVenue(db,issuer,'http://localhost'),copy = randomUUID();
  await db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','alarm','local')",[venueId,installationId]);
  await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'synthetic')",[venueId]);
  await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)',[copy,venueId,installationId]);
  await db.pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification)
    VALUES($1,$2,$3,1,'snapshot','alarm',repeat('a',64),1,clock_timestamp(),'daily',$1,'{}','failed')`,[copy,venueId,installationId]);
  await db.pool.query("ALTER TABLE email_outbox ADD CONSTRAINT refuse_alarm CHECK(kind<>'operator_notice')");
  const running = cli({...fastCleanup,CLOUD_OPERATOR_ACCOUNT_ID:accountId});
  try {
    await running.ready();
    await until(async () => running.diagnostics().includes('Backup warning failed\n'));
    await db.pool.query("INSERT INTO account_rate_limits(key,attempts,expires_at) VALUES(repeat('f',64),1,'-infinity')");
    await until(async () => !(await db.pool.query("SELECT 1 FROM account_rate_limits WHERE key=repeat('f',64)")).rowCount);
    await db.pool.query('ALTER TABLE address_lookup_calls RENAME TO address_lookup_calls_away');
    await until(async () => running.diagnostics().includes('Address lookup cleanup failed\n'));
    await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT refuse_alarm');
    await until(async () => !!(await db.pool.query("SELECT 1 FROM email_outbox WHERE kind='operator_notice'")).rowCount);
  } finally {
    const outcome = await running.stop();
    await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS refuse_alarm; ALTER TABLE IF EXISTS address_lookup_calls_away RENAME TO address_lookup_calls');
    await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[installationId]);
    assert.equal(outcome.code,0,outcome.stderr);
  }
});
test('the account CLI sends the stopped backup warning, and its failure does not stop the daily one', async () => {
  const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const {venueId,installationId,accountId,organisationId} = await connectedVenue(db,issuer,'http://localhost'),copy = randomUUID();
  await db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='retained_snapshots'",[installationId]);
  await db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','stopped','local')",[venueId,installationId]);
  await db.pool.query(`INSERT INTO backup_key_versions(venue_id,version,sealed,created_at) VALUES($1,1,'synthetic',clock_timestamp()-interval '10 days')`,[venueId]);
  await db.pool.query(`INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at) VALUES($1,$2,$3,1,clock_timestamp()-interval '4 days')`,[copy,venueId,installationId]);
  await db.pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification)
    VALUES($1,$2,$3,1,'snapshot','stopped',repeat('a',64),1,clock_timestamp()-interval '4 days','daily',$1,'{}','failed')`,[copy,venueId,installationId]);
  await db.pool.query(`INSERT INTO security_audit_events(occurred_at,organisation_id,venue_id,event_type,actor_kind,actor_id,subject_kind,subject_id,source_id)
    VALUES(clock_timestamp()-interval '25 hours',$1,$2,'installation.credentials_renewed','installation',$3,'installation',$3,$4)`,[organisationId,venueId,installationId,randomUUID()]);
  await db.pool.query("DELETE FROM account_rate_limits; DELETE FROM email_outbox WHERE kind='operator_notice'");
  await db.pool.query('ALTER TABLE backup_locations ADD CONSTRAINT refuse_stopped CHECK(stopped_told_at IS NULL)');
  const queued = async () => (await db.pool.query("SELECT 1 FROM email_outbox WHERE kind='operator_notice'")).rowCount;
  const running = cli({...fastCleanup,CLOUD_OPERATOR_ACCOUNT_ID:accountId});
  try {
    await running.ready();
    await until(async () => running.diagnostics().includes('Stopped backup warning failed\n'));
    await until(async () => await queued() === 1);
    await db.pool.query('ALTER TABLE backup_locations DROP CONSTRAINT refuse_stopped');
    await until(async () => await queued() === 2);
    assert.ok((await db.pool.query('SELECT stopped_told_at FROM backup_locations WHERE venue_id=$1',[venueId])).rows[0].stopped_told_at);
  } finally {
    const outcome = await running.stop();
    await db.pool.query('ALTER TABLE backup_locations DROP CONSTRAINT IF EXISTS refuse_stopped');
    await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[installationId]);
    assert.equal(outcome.code,0,outcome.stderr);
  }
});
test('the account CLI replaces a terminated idle database connection without restarting', async () => {
  const tag = 'account-' + randomUUID();
  const running = cli({PGAPPNAME: tag});
  try {
    const port = await running.ready();
    const idle = await db.pool.query(
      "SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND state = 'idle'", [tag]);
    assert.equal(idle.rowCount, 1);
    const {rows} = await db.pool.query('SELECT pg_terminate_backend($1) AS terminated', [idle.rows[0].pid]);
    assert.equal(rows[0].terminated, true);
    await until(async () => running.diagnostics().includes('Account server database connection failed'));
    assert.equal((await health(port, '/api/health/ready').result).status, 200);
    const replacement = await db.pool.query('SELECT pid FROM pg_stat_activity WHERE application_name = $1', [tag]);
    assert.equal(replacement.rowCount, 1);
    assert.notEqual(replacement.rows[0].pid, idle.rows[0].pid);
  } finally {
    await running.stop();
  }
  const outcome = await running.exited;
  assert.equal(outcome.code, 0, outcome.stderr);
});

test('the account CLI replies before the client deadline when a fresh database connection stalls', async () => {
  const accountId = randomUUID();
  await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [accountId]);
  const session = await transaction(db.pool, client => createSession(client, accountId));
  const headers = {cookie: 'cloud_session=' + session.token};
  const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
  const upstreamPort = Number(databaseUrl.port), upstreamHost = databaseUrl.hostname;
  const sockets = new Set<Socket>();
  let stall = false, receivedHandshake = false;
  const proxy = createServer(client => {
    sockets.add(client);
    client.once('close', () => sockets.delete(client));
    client.on('error', () => client.destroy());
    if (stall) {
      client.once('data', () => {receivedHandshake = true;});
      return;
    }
    const upstream = connect(upstreamPort, upstreamHost);
    sockets.add(upstream);
    upstream.on('error', () => upstream.destroy());
    upstream.once('close', () => {sockets.delete(upstream); client.destroy();});
    client.once('close', () => upstream.destroy());
    client.pipe(upstream).pipe(client);
  });
  await once(proxy.listen(0, '127.0.0.1'), 'listening');
  const address = proxy.address();
  assert.ok(address && typeof address !== 'string');
  databaseUrl.hostname = '127.0.0.1';
  databaseUrl.port = String(address.port);
  const running = cli({}, databaseUrl.href, 28000);
  try {
    const port = await running.ready();
    const read = () => send(port, '/session', undefined, headers).result;
    assert.equal((await read()).status, 200);
    stall = true;
    for (const socket of sockets) socket.destroy();
    await until(async () => running.diagnostics().includes('Account server database connection failed'));

    const started = performance.now();
    const unavailable = await read();
    const elapsedMs = Math.round(performance.now() - started);
    assert.ok(receivedHandshake, 'the account process tried a new PostgreSQL connection');
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers['retry-after'], '1');
    assert.deepEqual(JSON.parse(unavailable.body), {error: 'temporarily_unavailable'});

    stall = false;
    assert.equal((await read()).status, 200);
    assert.ok(elapsedMs < 4000, `unavailable response took ${elapsedMs} ms`);
  } finally {
    for (const socket of sockets) socket.destroy();
    await running.stop();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
  }
});

test('account readiness finishes when PostgreSQL stops answering an established connection', async () => {
  const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
  const upstreamPort = Number(databaseUrl.port), upstreamHost = databaseUrl.hostname;
  const sockets = new Set<Socket>();
  let unanswered = false, dropped = false;
  const proxy = createServer(client => {
    const upstream = connect(upstreamPort, upstreamHost);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => socket.destroy());
      socket.once('close', () => {sockets.delete(socket); client.destroy(); upstream.destroy();});
    }
    client.pipe(upstream);
    upstream.on('data', chunk => {
      if (unanswered) dropped = true;
      else client.write(chunk);
    });
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const address = proxy.address();
  assert.ok(address && typeof address !== 'string');
  databaseUrl.hostname = '127.0.0.1';
  databaseUrl.port = String(address.port);
  const running = cli({}, databaseUrl.href, 28000);
  try {
    const port = await running.ready();
    assert.equal((await health(port, '/api/health/ready').result).status, 200);
    unanswered = true;
    const probe = health(port, '/api/health/ready');
    const timer = new AbortController();
    try {
      const status = await Promise.race([
        probe.result.then(result => result.status), delay(24000, 'no HTTP response', {signal: timer.signal}),
      ]);
      assert.ok(dropped, 'PostgreSQL sent a response that the connection never delivered');
      assert.equal(status, 503);
    } finally {timer.abort(); probe.abort();}
  } finally {
    for (const socket of sockets) socket.destroy();
    await running.stop();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
  }
});

test('CLI fails closed with fixed diagnostics for invalid settings', async t => {
  const directory=await mkdtemp(join(tmpdir(),'cloud-metrics-cli-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const corpus=join(directory,'passwords.sha256');await writeFile(corpus,'33'.repeat(32)+'\n');
  const production={NODE_ENV:'production',CLOUD_PORTAL_ORIGIN:'https://example.invalid',CLOUD_COMPROMISED_PASSWORD_CORPUS:corpus};
  const metricsOff=cli({...production,CLOUD_LOCAL_REQUEST_METRICS:'0'});
  try{await metricsOff.ready();}finally{const outcome=await metricsOff.stop();assert.equal(outcome.code,0,outcome.stderr);}
  for (const overrides of [{CLOUD_HTTP_RATE_KEY: ''}, {CLOUD_EMAIL_KEYS: 'private-secret'}, {CLOUD_HTTP_TRUSTED_PROXY_IPS: '*'},
    {NODE_ENV: 'production'}, {DATABASE_URL: ''}, {CLOUD_HTTP_PORT: '-1'}, {CLOUD_PORTAL_ASSETS_DIR: '/missing-cloud-portal-build'},
    {CLOUD_LOCAL_REQUEST_METRICS:'private-invalid'}, {...production,CLOUD_LOCAL_REQUEST_METRICS:'1'}]) {
    const outcome = await cli(overrides).exited;
    assert.equal(outcome.code, 1); assert.equal(outcome.stdout, '');
    assert.equal(outcome.stderr, 'Account server failed; check database, migrations and configuration\n');
  }
});
for (const migration of migrationNames.slice(6)) {
test(`CLI fails closed when migration ${migration} is absent`, async () => {
  const saved = await db.pool.query('DELETE FROM schema_migrations WHERE name = $1 RETURNING *', [migration]);
  try {assert.equal((await cli().exited).code, 1); assert.equal((await db.pool.query('SELECT count(*) FROM schema_migrations WHERE name = $1', [migration])).rows[0].count, '0');}
  finally {await db.pool.query('INSERT INTO schema_migrations(name, digest) VALUES ($1, $2)', [saved.rows[0].name, saved.rows[0].digest]);}
});
}
test('CLI rejects malformed installation issuer trust without exposing its value',async()=>{
 const privateKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 for(const overrides of [{CLOUD_INSTALLATION_ISSUER_KEY:privateKey,CLOUD_INSTALLATION_TRUSTED_KEYS:'["private-trust-sentinel"]'},{CLOUD_INSTALLATION_ISSUER_KEY:'',CLOUD_INSTALLATION_TRUSTED_KEYS:'[]'}]){
  const outcome=await cli(overrides).exited;
  assert.equal(outcome.code,1);assert.equal(outcome.stdout,'');assert.equal(outcome.stderr,'Account server failed; check database, migrations and configuration\n');
 }
});
test('CLI shutdown and restart preserve committed work and shared request limits', async () => {
  let running = cli();
  try {
    let port = await running.ready();
    const interrupted = send(port, '/signup/request', JSON.stringify({email: 'restart@example.test'}));
    await until(async () => await queued() === 1); interrupted.abort();
    const exit = await running.stop(); assert.equal(exit.code, 0); assert.equal(exit.stderr, '');
    running = cli(); port = await running.ready();
    const draining = send(port, '/signup/request', JSON.stringify({email: 'drain@example.test'}));
    await until(async () => await queued() === 2);
    const shutdown = running.stop();
    assert.equal((await draining.result).status, 202); assert.equal((await shutdown).code, 0);
    running = cli(); port = await running.ready();
    for (let i = 0; i < 3; i++) assert.equal((await send(port, '/signup/request', JSON.stringify({email: 'restart@example.test'})).result).status, 202);
    assert.equal(await queued(), 2); assert.equal((await send(port, '/signup/request', JSON.stringify({email: 'restart@example.test'})).result).status, 429);
    assert.equal((await running.stop()).code, 0);
  } finally {if (running.child.exitCode === null) await running.stop();}
});

test('shutdown stops admission and bounds the socket drain while database work remains pending', async () => {
  const running = await host(); const locker = await db.secondPool.connect();
  let closing: Promise<void> | undefined;
  try {
    await locker.query('BEGIN'); await locker.query('LOCK TABLE account_rate_limits IN ACCESS EXCLUSIVE MODE');
    const blocked = send(running.port);
    await until(async () => (await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock' AND query LIKE 'INSERT INTO account_rate_limits%'", [db.schema])).rowCount! > 0);
    const started = Date.now(); closing = running.close();
    assert.equal(running.close(), closing);
    await closing; assert.ok(Date.now() - started >= 9500); assert.ok(Date.now() - started < 12000);
    await assert.rejects(blocked.result);
  } finally {await locker.query('ROLLBACK'); locker.release(); await (closing ?? running.close());}
});
test('an in-flight portal request keeps host validation and receives the translated shutdown page', async () => {
  async function duringShutdown(hostname: string) {
    const running = await host([], true); let closing: Promise<void> | undefined;
    // Begin draining after Node admits the request but before the application listener handles it.
    running.server.prependOnceListener('request', () => {closing = running.close();});
    const response = await new Promise<{status: number; headers: import('node:http').IncomingHttpHeaders; body: string}>((resolve, reject) => {
      const req = request({host: '127.0.0.1', port: running.port, path: '/missing', headers: {host: hostname, 'accept-language': 'es', connection: 'close'}}, res => {
        let body = ''; res.on('data', chunk => {body += chunk;});
        res.on('end', () => resolve({status: res.statusCode!, headers: res.headers, body})); res.on('error', reject);
      });
      req.on('error', reject); req.end();
    });
    await (closing ?? running.close()); return response;
  }
  const approved = await duringShutdown('localhost');
  assert.equal(approved.status, 503); assert.match(approved.body, /Servicio no disponible/);
  assert.equal(approved.headers['retry-after'], '1');
  const rejected = await duringShutdown('other.example.test');
  assert.equal(rejected.status, 403); assert.doesNotMatch(rejected.body, /Waitron Cloud/);
});
test('connection resets during parser rejection do not crash the CLI or leak diagnostics', async () => {
  const running = cli();
  try {
    const port = await running.ready();
    await Promise.all(Array.from({length: 50}, () => new Promise<void>(resolve => {
      const socket = connect(port, '127.0.0.1');
      const deadline = setTimeout(() => socket.destroy(), 2000);
      socket.on('error', () => {}); socket.on('close', () => {clearTimeout(deadline); resolve();});
      socket.on('connect', () => socket.write(`GET /api/account/session HTTP/1.1\r\nHost: localhost\r\nX-Sentinel: private-header-${'x'.repeat(9000)}\r\n\r\n`, () => {
        if (!socket.destroyed) socket.resetAndDestroy();
      }));
    })));
    assert.equal((await send(port).result).status, 401);
    const outcome = await running.stop(); assert.equal(outcome.code, 0); assert.equal(outcome.stderr, '');
  } finally {if (running.child.exitCode === null) await running.stop();}
});
function backupSettings(){
 return {CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),CLOUD_BACKUP_ENDPOINT:'https://store.test',CLOUD_BACKUP_REGION:'local',CLOUD_BACKUP_ACCESS_KEY:'operator-secret',CLOUD_BACKUP_SECRET_KEY:'private-secret',CLOUD_BACKUP_AUTHORITY:JSON.stringify({issuer:'https://issuer.test',audience:'backup',keyId:'test',privateKey:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).toString(),roles:{capture:'capture',stream:'stream',restore:'restore'}})};
}
test('CLI exposes only encrypted export with configured staging and requires a session',async t=>{
 const root=await mkdtemp(join(tmpdir(),'cloud-export-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const body=JSON.stringify({venueId:randomUUID(),pointId:randomUUID()});
 const key=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 for(const configured of [false,true]){
  const settings={...backupSettings(),CLOUD_INSTALLATION_ISSUER_KEY:key,CLOUD_BACKUP_STAGE_ROOT:root};
  const stage=join(root,'exit-download');
  if(configured)await mkdir(stage);
  if(configured&&process.platform!=='linux'){
   const refused=await cli(settings).exited;
   assert.equal(refused.code,1);assert.match(refused.stderr,/requires Linux flock/);
   assert.deepEqual(await readdir(root),['exit-download']);continue;
  }
  const server=cli(configured?settings:{});
  try{
   const port=await server.ready();
   assert.equal((await send(port,'/backups/export',body).result).status,configured?401:404);
   assert.equal((await send(port,'/backups/download-key',body).result).status,404);
   if(configured){
    assert.deepEqual(await readdir(root),[]);
    await mkdir(stage);
    const second=cli(settings);
    try {assert.equal((await second.exited).code,73);assert.deepEqual(await readdir(root),['exit-download'])}
    finally {if(second.child.exitCode===null)await second.stop()}
   }
  }finally{await server.stop()}
 }
});
test('CLI identifies the missing installation issuer without logging backup secrets',async()=>{
 const outcome=await cli({CLOUD_INSTALLATION_ISSUER_KEY:'',...backupSettings()}).exited;
 assert.equal(outcome.code,1);assert.equal(outcome.stdout,'');assert.equal(outcome.stderr,'Account server requires CLOUD_INSTALLATION_ISSUER_KEY when backup capture is configured\n');
});

test('staff exchange CLI requires explicit configuration and an installation issuer',async()=>{
 for(const overrides of [{CLOUD_STAFF_CERTIFICATES:'yes'},{CLOUD_STAFF_CERTIFICATES:'1',CLOUD_INSTALLATION_ISSUER_KEY:''}]){
  const running=cli(overrides);try{const result=await Promise.race([running.exited,delay(5000).then(()=>{throw Error('invalid staff configuration started a server');})]);assert.equal(result.code,1);assert.equal(result.stdout,'');}finally{if(running.child.exitCode===null)await running.stop();}
 }
 const key=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 for(const value of ['0','1']){const running=cli({CLOUD_STAFF_CERTIFICATES:value,CLOUD_INSTALLATION_ISSUER_KEY:key});try{const port=await running.ready();assert.equal((await health(port,'/api/health/ready').result).status,200);
  const status=await new Promise<number>((resolve,reject)=>{const req=request({host:'127.0.0.1',port,path:'/api/installations/staff-certificate-status',method:'POST',headers:{host:'localhost','content-type':'application/json'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode!));});req.on('error',reject);req.end('{}');});
  assert.equal(status,value==='1'?400:503);
 }finally{assert.equal((await running.stop()).code,0);}}
});

test('CLI factor configuration survives restart, uses its own keys and emits no secrets in diagnostics',async()=>{
 const accountId=randomUUID(),email=`factor-${accountId}@example.test`,password='A distinct factor password',generation=randomUUID();
 const keys={activeKeyId:'factor',keys:{factor:randomBytes(32).toString('hex')}};
 const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',code=randomBytes(16).toString('hex').toUpperCase();
 await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);
 await db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash) VALUES($1,$2,$3)',[accountId,email,await hashSecret(password)]);
 await db.pool.query('INSERT INTO cloud_authenticator_factors(account_id,version,secret_generation,secret_envelope) VALUES($1,1,$2,$3)',
  [accountId,generation,encryptFactorSecret(secret,keys,{accountId,version:1,purpose:'active'})]);
 await db.pool.query('INSERT INTO cloud_factor_recovery_codes(account_id,factor_version,secret_generation,code_hash) VALUES($1,1,$2,$3)',[accountId,generation,recoveryCodeHash(accountId,1,code)]);
 const policy={loginLifetimeMs:300000,pendingLifetimeMs:300000,challengeAttempts:5,enrolmentAttempts:5,
  loginAccount:{limit:20,windowSeconds:300},completeIp:{limit:20,windowSeconds:300},completeAccount:{limit:20,windowSeconds:300},
  completeChallenge:{limit:1,windowSeconds:300},manageIp:{limit:20,windowSeconds:300},manageAccount:{limit:20,windowSeconds:300}};
 const env={CLOUD_FACTOR_ACTIVE_KEY_ID:'factor',CLOUD_FACTOR_KEYS:JSON.stringify(keys.keys),CLOUD_FACTOR_POLICY:JSON.stringify(policy)};
 let running=cli(env),token='';
 try {
  let port=await running.ready();
  const start=await send(port,'/login',JSON.stringify({email,password})).result;
  assert.equal(start.status,202);assert.equal(start.headers['set-cookie'],undefined);assert.equal(start.headers['cache-control'],'no-store');
  token=JSON.parse(start.body).challengeToken;
  const bad=await send(port,'/login/factor',JSON.stringify({challengeToken:token,proof:{kind:'recovery',code:'f'.repeat(32)}})).result;
  assert.equal(bad.status,401);assert.deepEqual(JSON.parse(bad.body),{error:'credentials_invalid'});
  let ended=await running.stop();assert.equal(ended.code,0);assert.equal(ended.stderr,'');assert.match(ended.stdout,/^\{"status":"listening","port":\d+\}\n$/);
  running=cli(env);port=await running.ready();
  const blocked=await send(port,'/login/factor',JSON.stringify({challengeToken:token,proof:{kind:'recovery',code}})).result;
  assert.equal(blocked.status,429);assert.equal(blocked.headers['set-cookie'],undefined);
  ended=await running.stop();assert.equal(ended.code,0);assert.equal(ended.stderr,'');
  running=cli({...env,CLOUD_FACTOR_KEYS:'private-factor-configuration-sentinel'});port=await running.ready();
  const outage=await send(port,'/login',JSON.stringify({email,password})).result;
  assert.equal(outage.status,503);assert.deepEqual(JSON.parse(outage.body),{error:'temporarily_unavailable'});assert.equal(outage.headers['set-cookie'],undefined);
  const plainId=randomUUID(),plainEmail=`plain-${plainId}@example.test`;
  await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[plainId]);
  await db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash) VALUES($1,$2,$3)',[plainId,plainEmail,await hashSecret(password)]);
  assert.equal((await send(port,'/login',JSON.stringify({email:plainEmail,password})).result).status,202);
  ended=await running.stop();assert.equal(ended.code,0);assert.equal(ended.stderr,'');assert.match(ended.stdout,/^\{"status":"listening","port":\d+\}\n$/);
 }finally{if(running.child.exitCode===null)await running.stop();}
});

test('translation CLI defaults off, enables only with an issuer, and refuses other flag values',async()=>{
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 for(const overrides of [{CLOUD_TRANSLATION:'private-translation-sentinel',CLOUD_INSTALLATION_ISSUER_KEY:issuerKey},{CLOUD_TRANSLATION:'1',CLOUD_INSTALLATION_ISSUER_KEY:''}]){
  const running=cli(overrides);
  try{
   const outcome=await running.exited;assert.equal(outcome.code,1);assert.equal(outcome.stdout,'');
   assert.equal(outcome.stderr,'Account server failed; check database, migrations and configuration\n');
  }finally{if(running.child.exitCode===null)await running.stop();}
 }
 for(const flag of [undefined,'0','1']){
  const running=cli({CLOUD_TRANSLATION:flag,CLOUD_INSTALLATION_ISSUER_KEY:issuerKey});
  try{
   const port=await running.ready();
   const response=await new Promise<{status:number;body:string}>((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path:'/api/installations/translation-status',method:'POST',headers:{host:'localhost','content-type':'application/json'}},res=>{
     let body='';res.on('data',chunk=>body+=chunk);res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode!,body}));
    });req.on('error',reject);req.end('{}');
   });
   assert.equal(response.status,flag==='1'?401:503);assert.deepEqual(JSON.parse(response.body),{error:flag==='1'?'invalid_proof':'temporarily_unavailable'});
   const outcome=await running.stop();assert.equal(outcome.code,0);assert.equal(outcome.stderr,'');
  }finally{if(running.child.exitCode===null)await running.stop();}
 }
});

test('CLI refuses malformed test plan flags before opening a listener',async()=>{
 for(const value of ['private-plan-sentinel','2','']){
  const running=cli({CLOUD_TEST_SERVICE_PLANS:value});
  try{const outcome=await Promise.race([running.exited,new Promise<never>((_resolve,reject)=>running.child.stdout.once('data',()=>reject(Error('invalid test plan mode started a server'))))]);assert.equal(outcome.code,1);assert.equal(outcome.stdout,'');assert.equal(outcome.stderr,'Account server failed; check database, migrations and configuration\n');}
  finally{if(running.child.exitCode===null)await running.stop();}
 }
});

test('CLI names a missing company setting, and warns in production when all are missing beside a contact address',async t=>{
 const partial=await cli({CLOUD_COMPANY_NAME:'private-company'}).exited;
 assert.deepEqual([partial.code,partial.stdout,partial.stderr],[1,'','CLOUD_COMPANY_ADDRESS is empty but other company settings are set\n']);
 const directory=await mkdtemp(join(tmpdir(),'cloud-company-cli-'));t.after(()=>rm(directory,{recursive:true}));
 const corpus=join(directory,'passwords.sha256');await writeFile(corpus,'33'.repeat(32)+'\n');
 const names=['CLOUD_COMPANY_NAME','CLOUD_COMPANY_ADDRESS','CLOUD_COMPANY_TAX_NUMBER','CLOUD_COMPANY_REGISTER_ENTRY'];
 const warning=`The contact page is off; these settings are empty: ${names.join(', ')}\n`;
 for(const [settings,warned] of [[{},false],[{CLOUD_CONTACT_EMAIL:'contact@example.test'},true],
  [{CLOUD_CONTACT_EMAIL:'contact@example.test',...Object.fromEntries(names.map(name=>[name,'Synthetic']))},false]] as const){
  const running=cli({NODE_ENV:'production',CLOUD_PORTAL_ORIGIN:'https://example.invalid',CLOUD_COMPROMISED_PASSWORD_CORPUS:corpus,...settings});
  try{await running.ready();}finally{
   const {stderr}=await running.stop();assert.equal(stderr.includes(warning),warned);
   assert.ok(stderr.includes('Turnstile is disabled for account email requests and public forms\n'));
  }
 }
});

test('CLI diagnoses production guest menu startup failures before opening a listener',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'cloud-menu-cli-'));t.after(()=>rm(directory,{recursive:true}));
 const corpus=join(directory,'passwords.sha256');await writeFile(corpus,'33'.repeat(32)+'\n');
 const production={NODE_ENV:'production',CLOUD_PORTAL_ORIGIN:'https://example.invalid',CLOUD_COMPROMISED_PASSWORD_CORPUS:corpus};
 for(const overrides of [
  {...production,CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID:'invalid'},
  {...production,CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID:''},
  {CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID:randomUUID()},
 ]){
  const running=cli({DATABASE_URL:'postgresql://unused@127.0.0.1:1/unused',...overrides});
  try{
   const outcome=await Promise.race([running.exited,new Promise<never>((_resolve,reject)=>
    running.child.stdout.once('data',()=>reject(Error('invalid production menu setting started a server'))))]);
   assert.equal(outcome.code,1);
   assert.equal(outcome.stdout,'');
   assert.equal(outcome.stderr,'CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID must be a lowercase UUID in production with existing plans\n');
  }finally{if(running.child.exitCode===null)await running.stop();}
 }
 const busy=createServer();
 t.after(()=>{if(busy.listening)busy.close();});
 const bindCode=await new Promise<string>(resolve=>{
  busy.once('error',(error:NodeJS.ErrnoException)=>resolve(error.code??''));
  busy.listen(3445,'10.79.0.3',()=>resolve('EADDRINUSE'));
 });
 assert.match(bindCode,/^EADDR(INUSE|NOTAVAIL)$/);
 const running=cli({...production,CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID:randomUUID()});
 try{
  const outcome=await Promise.race([running.exited,new Promise<never>((_resolve,reject)=>
   running.child.stdout.once('data',()=>reject(Error('unavailable private address started an account server'))))]);
  assert.equal(outcome.code,1);
  assert.equal(outcome.stdout,'');
  assert.ok(outcome.stderr.includes(`Account server could not bind the private guest menu reader (${bindCode})\n`));
 }finally{if(running.child.exitCode===null)await running.stop();}
});

test('production tunnel CLI requires explicit pilot, cell and issuer',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'cloud-tunnel-cli-'));t.after(()=>rm(directory,{recursive:true}));
 const corpus=join(directory,'passwords.sha256');await writeFile(corpus,'33'.repeat(32)+'\n');
 const production={NODE_ENV:'production',CLOUD_PORTAL_ORIGIN:'https://example.invalid',CLOUD_COMPROMISED_PASSWORD_CORPUS:corpus};
 const off=cli(production);
 try{
  const port=await off.ready();
  const response=await new Promise<{status:number;body:string}>((resolve,reject)=>{
   const req=request({host:'127.0.0.1',port,path:'/api/installations/tunnel-provision',method:'POST',
    headers:{host:'example.invalid'}},res=>{
    let body='';res.on('data',chunk=>body+=chunk);res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode!,body}));
   });req.on('error',reject);req.end();
  });
  assert.equal(response.status,503);assert.deepEqual(JSON.parse(response.body),{error:'temporarily_unavailable'});
 }finally{if(off.child.exitCode===null)await off.stop();}
 const pilot={CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID:randomUUID()},cell={CLOUD_PRODUCTION_TUNNEL_CELL_ID:randomUUID()};
 const namedBox={CLOUD_NAMED_TEST_BOX_INSTALLATION_ID:randomUUID()};
 const sameCell=randomUUID(),customer={CLOUD_CUSTOMER_MENU_CELLS:randomUUID()};
 for(const [overrides,diagnostic] of [
  [{...production,...pilot,CLOUD_PRODUCTION_TUNNEL_CELL_ID:'invalid'},/CLOUD_PRODUCTION_TUNNEL_CELL_ID.*UUID/],
  [{...production,...pilot,CLOUD_PRODUCTION_TUNNEL_CELL_ID:'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB'},/CLOUD_PRODUCTION_TUNNEL_CELL_ID.*lowercase UUID/],
  [{...production,...cell},/CLOUD_PRODUCTION_TUNNEL_CELL_ID.*CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID/],
  [{...cell,...pilot},/CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID must be a lowercase UUID in production with existing plans/],
  [{...production,...cell,...pilot,CLOUD_TEST_SERVICE_PLANS:'1'},/CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID must be a lowercase UUID in production with existing plans/],
  [{...production,...cell,...pilot},/CLOUD_INSTALLATION_ISSUER_KEY.*production tunnel/],
  [{...production,...namedBox},/CLOUD_NAMED_TEST_BOX_INSTALLATION_ID.*CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID.*CLOUD_PRODUCTION_TUNNEL_CELL_ID/],
  [{...production,...pilot,...namedBox},/CLOUD_NAMED_TEST_BOX_INSTALLATION_ID.*CLOUD_PRODUCTION_TUNNEL_CELL_ID/],
  [{...production,...pilot,...cell,CLOUD_NAMED_TEST_BOX_INSTALLATION_ID:'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB'},/CLOUD_NAMED_TEST_BOX_INSTALLATION_ID.*lowercase UUID/],
  [{...namedBox,...cell,...pilot},/CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID.*production with existing plans/],
  [{...production,...namedBox,...cell,...pilot,CLOUD_TEST_SERVICE_PLANS:'1'},/CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID.*production with existing plans/],
  [{...production,...namedBox,...cell,...pilot},/CLOUD_INSTALLATION_ISSUER_KEY.*production tunnel/],
  [{...production,CLOUD_CUSTOMER_MENU_CELLS:'invalid'},/CLOUD_CUSTOMER_MENU_CELLS.*one.*UUID/],
  [{...production,...customer,...pilot},/CLOUD_CUSTOMER_MENU_CELLS.*one.*UUID/],
  [{...production,...customer,...cell},/CLOUD_CUSTOMER_MENU_CELLS.*one.*UUID/],
  [{...production,...customer,...namedBox},/CLOUD_NAMED_TEST_BOX_INSTALLATION_ID.*CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID/],
  [{...production,...customer,...pilot,...cell,...namedBox},/CLOUD_CUSTOMER_MENU_CELLS.*one.*UUID/],
  [{...production,CLOUD_CUSTOMER_MENU_CELLS:`${sameCell},${randomUUID()}`},/CLOUD_CUSTOMER_MENU_CELLS.*one.*UUID/],
  [{...production,CLOUD_PREPARATION_GO_LIVE:'true'},/CLOUD_PREPARATION_GO_LIVE.*CLOUD_CUSTOMER_MENU_CELLS/],
  [{...production,...pilot,...cell,CLOUD_PREPARATION_GO_LIVE:'true'},/CLOUD_PREPARATION_GO_LIVE.*CLOUD_CUSTOMER_MENU_CELLS/],
  [{...production,...customer,CLOUD_PREPARATION_GO_LIVE:'yes'},/CLOUD_PREPARATION_GO_LIVE.*CLOUD_CUSTOMER_MENU_CELLS/],
  [{...production,CLOUD_BOX_MOVES:'true'},/CLOUD_BOX_MOVES.*CLOUD_CUSTOMER_MENU_CELLS/],
  [{...production,...pilot,...cell,CLOUD_BOX_MOVES:'true'},/CLOUD_BOX_MOVES.*CLOUD_CUSTOMER_MENU_CELLS/],
  [{...production,...customer,CLOUD_BOX_MOVES:'yes'},/CLOUD_BOX_MOVES.*CLOUD_CUSTOMER_MENU_CELLS/],
 ] as const){
  const running=cli(overrides);
  try{
   const outcome=await Promise.race([running.exited,new Promise<never>((_resolve,reject)=>
    running.child.stdout.once('data',()=>reject(Error('invalid production tunnel started an account server'))))]);
   assert.equal(outcome.code,1);assert.equal(outcome.stdout,'');assert.match(outcome.stderr,diagnostic);
  }finally{if(running.child.exitCode===null)await running.stop();}
 }
});

test('production account starts and closes the private guest menu listener',async t=>{
 const options={pool:db.pool,outbox:db.outbox,config:{...config(),portalOrigin:'https://example.invalid',production:true},
  planMode:'existing' as const,port:0,guestMenuAuthorityBind:{host:'127.0.0.1',port:0}};
 const off=await startAccountServer(options);
 try{assert.equal(off.guestMenuAuthorityPort,undefined);}finally{await off.close();}
 const running=await startAccountServer({...options,productionGuestMenuVenueId:randomUUID()});
 t.after(()=>running.close());
 assert.ok(running.guestMenuAuthorityPort);
 const url=`http://127.0.0.1:${running.guestMenuAuthorityPort}/guest-menu/${randomUUID()}/${randomUUID()}`;
 assert.equal((await fetch(url)).status,404);
 await running.close();
 await assert.rejects(fetch(url));
});

test('the production tunnel checks guest readiness at startup and joins the check on shutdown',{timeout:6000},async()=>{
 const venueId=randomUUID(),cellId=randomUUID();
 const issuer=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 const scope={mode:'production' as const,venueId,cellId};
 const options={pool:db.pool,outbox:db.outbox,config:{...config(),portalOrigin:'https://example.invalid',production:true},
  port:0,guestMenuAuthorityBind:{host:'127.0.0.1',port:0},productionGuestMenuVenueId:venueId,
  leaseIssuer:createLeaseIssuer(issuer)};
 let releaseCheck!:()=>void,noticeAbort!:()=>void;
 const finish=new Promise<void>(resolve=>{releaseCheck=resolve;});
 const draining=new Promise<void>(resolve=>{noticeAbort=resolve;});
 let calls=0;
 const dependencies={
  checkGuestReadiness:async (_pool:typeof db.pool,actual:{venueId:string;cellId:string},signal:AbortSignal)=>{
   calls++;
   assert.deepEqual({venueId:actual.venueId,cellId:actual.cellId},{venueId,cellId});
   if(calls===1)return;
   signal.addEventListener('abort',noticeAbort,{once:true});
   await finish;
  },
  wait:async (ms:number)=>assert.equal(ms,60000),
 };
 const off=await startAccountServer({...options,tunnelProvision:{installationId:randomUUID(),cellId}},dependencies);
 await off.close();
 assert.equal(calls,0);
 const running=await startAccountServer({...options,tunnelProvision:scope},dependencies);
 try{
  await until(async()=>calls===2,2500);
  let closed=false;
  const httpClosed=once(running.server,'close');
  const closing=running.close().then(()=>{closed=true;});
  await draining;
  await httpClosed;
  await delay(0);
  assert.equal(closed,false);
  releaseCheck();
  await closing;
  assert.equal(calls,2);
 }finally{releaseCheck();await running.close();}
});

async function placeNamedTestMenu(subnet:number){
 const box=await guestMenuFixture(db);
 const key=()=>randomBytes(32).toString('base64');
 const cellId=randomUUID(),remote=new RemoteAccessStore(db.pool);
 await remote.createCell({id:cellId,country:'ES',provider:'aws',environment:'test',suffix:`named-box-account-${subnet}.example.test`,
  subnet,publicKey:key(),endpoint:'gateway.example.test:51820'});
 await remote.provision(box.installationId,cellId,key());
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 return {box,cellId,issuerKey};
}

test('a tunnel pin alone leaves the test menu off on a production account',async t=>{
 const {box,cellId,issuerKey}=await placeNamedTestMenu(24);
 const running=await startAccountServer({pool:db.pool,outbox:db.outbox,
  config:{...config(),portalOrigin:'https://example.invalid',production:true},planMode:'existing',
  leaseIssuer:createLeaseIssuer(issuerKey),productionGuestMenuVenueId:box.venueId,
  tunnelProvision:{installationId:box.installationId,cellId},
  guestMenuAuthorityBind:{host:'127.0.0.1',port:0},port:0});
 t.after(()=>running.close());
 const response=await fetch(`http://127.0.0.1:${running.guestMenuAuthorityPort}/guest-menu/${box.venueId}/${box.installationId}`);
 assert.equal(response.status,404);
});

async function productionCli(t:TestContext){
 const directory=await mkdtemp(join(tmpdir(),'cloud-production-cli-'));t.after(()=>rm(directory,{recursive:true}));
 const corpus=join(directory,'passwords.sha256'),portFile=join(directory,'reader-port');
 await writeFile(corpus,'33'.repeat(32)+'\n');
 // The private address belongs to the deployment network. Use a disposable loopback socket here.
 const bindLoopback=Buffer.from(`
  import {Server} from 'node:net';
  import {writeFileSync} from 'node:fs';
  const listen=Server.prototype.listen;
  Server.prototype.listen=function(port,host,...args){
   if(port===${guestMenuAuthority.port}&&host===${JSON.stringify(guestMenuAuthority.host)}){
    this.once('listening',()=>writeFileSync(${JSON.stringify(portFile)},String(this.address().port)));
    return listen.call(this,0,'127.0.0.1',...args);
   }
   return listen.call(this,port,host,...args);
  };
 `).toString('base64');
 const nodeOptions=[process.env.NODE_OPTIONS,`--import=data:text/javascript;base64,${bindLoopback}`].filter(Boolean).join(' ');
 return {portFile,production:{NODE_ENV:'production',NODE_OPTIONS:nodeOptions,
  CLOUD_PORTAL_ORIGIN:'https://example.invalid',CLOUD_COMPROMISED_PASSWORD_CORPUS:corpus}};
}

test('production tunnel CLI serves the named test menu only when the explicit setting is present',async t=>{
 const {box,cellId,issuerKey}=await placeNamedTestMenu(25);
 const {portFile,production}=await productionCli(t);
 const settings={...production,
  CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID:box.venueId,CLOUD_PRODUCTION_TUNNEL_CELL_ID:cellId,
  CLOUD_INSTALLATION_ISSUER_KEY:issuerKey};
 for(const [installationId,status] of [[undefined,404],[box.installationId,204]] as const){
  const running=cli({...settings,CLOUD_NAMED_TEST_BOX_INSTALLATION_ID:installationId});
  try{
   await running.ready();
   const port=Number(await readFile(portFile,'utf8'));
   const response=await fetch(`http://127.0.0.1:${port}/guest-menu/${box.venueId}/${box.installationId}`);
   assert.equal(response.status,status);
  }finally{if(running.child.exitCode===null)await running.stop();}
 }
});

test('the account CLI accepts a signed go-live start only when the setting is true',{timeout:30000},async t=>{
 const box=await guestMenuFixture(db);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[box.venueId]);
 const {production}=await productionCli(t);
 const settings={...production,CLOUD_CUSTOMER_MENU_CELLS:randomUUID(),
  CLOUD_INSTALLATION_ISSUER_KEY:generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')};
 for(const [setting,status] of [[undefined,401],['false',401],['true',200]] as const){
  const running=cli({...settings,CLOUD_PREPARATION_GO_LIVE:setting});
  try{
   const port=await running.ready(),keys=generateKeyPairSync('ed25519');
   const bytes=Buffer.from(JSON.stringify(['waitron-cloud-pair-go-live-v1',production.CLOUD_PORTAL_ORIGIN,'start',randomUUID(),
    keys.publicKey.export({type:'spki',format:'der'}).toString('base64url'),'production',Date.now(),box.venueId,box.installationId,
    randomUUID(),randomBytes(32).toString('base64'),['78432165','Real box']]));
   const response=await new Promise<{status:number;body:string}>((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path:'/api/pairing/start',method:'POST',
     headers:{host:'example.invalid','content-type':'application/json'}},res=>{
     let body='';res.on('data',chunk=>body+=chunk);res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode!,body}));
    });req.on('error',reject);
    req.end(JSON.stringify({payload:bytes.toString('base64url'),signature:sign(null,bytes,keys.privateKey).toString('base64url')}));
   });
   assert.equal(response.status,status,`${setting}: ${response.body}`);
  }finally{if(running.child.exitCode===null)await running.stop();}
 }
});

test('the account CLI answers planned and emergency box moves only when the setting is true',{timeout:30000},async t=>{
 const box=await guestMenuFixture(db,'production');
 const {production}=await productionCli(t);
 const settings={...production,CLOUD_CUSTOMER_MENU_CELLS:randomUUID(),
  CLOUD_INSTALLATION_ISSUER_KEY:generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')};
 const keys=generateKeyPairSync('ed25519'),body=JSON.stringify(['planned-handover-challenge',
  keys.publicKey.export({type:'spki',format:'der'}).toString('base64url')]);
 for(const [setting,planned,emergency] of [[undefined,503,404],['false',503,404],['true',200,401]] as const){
  const running=cli({...settings,CLOUD_BOX_MOVES:setting});
  try{
   const port=await running.ready();
   const post=(path:string)=>new Promise<number>((resolve,reject)=>{
    const payload=encodeMachine({origin:production.CLOUD_PORTAL_ORIGIN,action:'planned-handover',installationId:box.installationId,
     operationId:randomUUID(),issuedAt:Date.now(),lease:'',body});
    const req=request({host:'127.0.0.1',port,path:'/api/installations/'+path,method:'POST',
     headers:{host:'example.invalid','content-type':'application/json'}},res=>{res.resume();res.on('error',reject);res.on('end',()=>resolve(res.statusCode!));});
    req.on('error',reject);
    req.end(JSON.stringify({payload:payload.toString('base64url'),signature:sign(null,payload,keys.privateKey).toString('base64url')}));
   });
   assert.equal(await post('planned-handover/challenge'),planned,String(setting));
   // The body is signed for the other action, so an emergency move that is on refuses it.
   assert.equal(await post('emergency-handover'),emergency,String(setting));
  }finally{if(running.child.exitCode===null)await running.stop();}
 }
});

test('ordinary production account starts its private customer menu reader',async t=>{
 const key=()=>randomBytes(32).toString('base64');
 const box=await guestMenuFixture(db,'production'),production=randomUUID();
 const remote=new RemoteAccessStore(db.pool);
 await remote.createCell({id:production,country:'ES',provider:'aws',environment:'production',suffix:'customer-menu.example.test',
  subnet:28,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const placement=await remote.provision(box.installationId,production,key());
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 const configOptions={...config(),portalOrigin:'https://example.invalid',production:true};
 const options={pool:db.pool,outbox:db.outbox,config:configOptions,leaseIssuer:createLeaseIssuer(issuerKey),
  tunnelProvision:{mode:'customer' as const,cells:{cellId:production}},guestMenuAuthorityBind:{host:'127.0.0.1',port:0},port:0};
 const running=await startAccountServer(options);
 t.after(()=>running.close());
 assert.ok(running.guestMenuAuthorityPort);
 const url=`http://127.0.0.1:${running.guestMenuAuthorityPort}/guest-menu/${box.venueId}/${box.installationId}/${production}/${placement.publicHostname}`;
 assert.equal((await fetch(url)).status,204);
});

async function customerMenus(productionSubnet:number){
 const key=()=>randomBytes(32).toString('base64');
 const remote=new RemoteAccessStore(db.pool,'existing',undefined,true),cells={cellId:randomUUID()};
 const id=cells.cellId,environment='production',subnet=productionSubnet;
  await remote.createCell({id,country:'ES',provider:'aws',environment,suffix:`ready-${subnet}.example.test`,
   subnet,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const place=async(environment:'production'|'test',kind:'preparation'|null=null)=>{
  const box=await guestMenuFixture(db,environment);
  await db.pool.query('UPDATE venues SET venue_kind=$2 WHERE id=$1',[box.venueId,kind]);
  await remote.provision(box.installationId,cells.cellId,key());
  return box;
 };
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 return {cells,place,options:{pool:db.pool,outbox:db.outbox,config:{...config(),portalOrigin:'https://example.invalid',production:true},
  leaseIssuer:createLeaseIssuer(issuerKey),tunnelProvision:{mode:'customer' as const,cells},
  guestMenuAuthorityBind:{host:'127.0.0.1',port:0},port:0}};
}

test('ordinary menu settings check venues on one gateway, and one failure does not stop the next',{timeout:20000},async t=>{
 const {cells,place,options}=await customerMenus(60);
 const live=await place('production'),preparation=await place('test','preparation');
 await place('test');
 const revoked=await place('production'),replaced=await place('production');
 await db.pool.query('UPDATE installations SET revoked_at=now() WHERE id=$1',[revoked.installationId]);
 await db.pool.query('UPDATE installations SET superseded_by=$2,revoked_at=now() WHERE id=$1',[replaced.installationId,live.installationId]);
 const logged=t.mock.method(console,'error',()=>{});
 const passes:string[][]=[[]],waits:number[]=[];
 let nextPass!:()=>void;
 let active=0;
 const running=await startAccountServer(options,{
  checkGuestReadiness:async(_pool,{venueId,cellId,environment})=>{
   assert.equal(++active,1);
   await delay(1);
   active--;
   const pass=passes.at(-1)!;
   pass.push(`${venueId} ${cellId} ${environment}`);
   if(passes.length===1&&pass.length===1)throw Error(venueId);
  },
  wait:(ms,signal)=>new Promise<void>(resolve=>{
   waits.push(ms);
   nextPass=()=>{passes.push([]);resolve();};
   signal.addEventListener('abort',()=>resolve(),{once:true});
  }),
 });
 t.after(()=>running.close());
 const expected=[`${live.venueId} ${cells.cellId} production`,`${preparation.venueId} ${cells.cellId} test`];
 await until(async()=>waits.length===1);
 assert.deepEqual(passes[0]!.toSorted(),expected.toSorted());
 assert.deepEqual(logged.mock.calls.map(call=>call.arguments),[['Guest menu readiness check failed']]);

 const later=await place('test','preparation');
 nextPass();
 await until(async()=>waits.length===2);
 assert.deepEqual(passes[1]!.toSorted(),[...expected,`${later.venueId} ${cells.cellId} test`].toSorted());
 assert.deepEqual(waits,[60000,60000]);
 assert.equal(logged.mock.callCount(),1);
});

test('closing the server stops the ordinary menu checks between venues',{timeout:20000},async t=>{
 const {place,options}=await customerMenus(62);
 await place('production');await place('test','preparation');
 const logged=t.mock.method(console,'error',()=>{});
 let calls=0;
 const running=await startAccountServer(options,{checkGuestReadiness:async(_pool,_scope,signal)=>{
  calls++;
  if(!signal.aborted)await once(signal,'abort');
 }});
 t.after(()=>running.close());
 await until(async()=>calls===1);
 await running.close();
 assert.equal(calls,1);
 assert.equal(logged.mock.callCount(),0);
});

test('production account startup fails when its private guest menu bind is occupied',async t=>{
 const busy=createServer().listen(0,'127.0.0.1');
 t.after(()=>{busy.close();});
 await once(busy,'listening');
 const address=busy.address();assert.ok(address&&typeof address!=='string');
 const startup=startAccountServer({pool:db.pool,outbox:db.outbox,
  config:{...config(),portalOrigin:'https://example.invalid',production:true},port:0,
  productionGuestMenuVenueId:randomUUID(),guestMenuAuthorityBind:{host:'127.0.0.1',port:address.port}});
 await assert.rejects(startup.then(async running=>{await running.close();return running;}),error=>
  error instanceof Error&&error.message==='production_guest_menu_bind_failed'&&
  (error.cause as NodeJS.ErrnoException)?.code==='EADDRINUSE');
});

test('production account closes its private guest menu reader when the account bind fails',async t=>{
 const busy=createServer().listen(0,'127.0.0.1');
 t.after(()=>{busy.close();});
 await once(busy,'listening');
 const account=busy.address();assert.ok(account&&typeof account!=='string');
 const probe=createServer().listen(0,'127.0.0.1');
 await once(probe,'listening');
 const reader=probe.address();assert.ok(reader&&typeof reader!=='string');
 await new Promise<void>(resolve=>probe.close(()=>resolve()));
 await assert.rejects(startAccountServer({pool:db.pool,outbox:db.outbox,
  config:{...config(),portalOrigin:'https://example.invalid',production:true},port:account.port,
  productionGuestMenuVenueId:randomUUID(),guestMenuAuthorityBind:{host:'127.0.0.1',port:reader.port}}),{code:'EADDRINUSE'});
 const rebound=createServer().listen(reader.port,'127.0.0.1');
 t.after(()=>{rebound.close();});
 await once(rebound,'listening');
});

test('CLI forwards test plan mode to lifecycle and staff certificate boundaries',async()=>{
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'),issuer=createLeaseIssuer(issuerKey),v=await connectedVenue(db,issuer,'http://localhost'),remote=new RemoteAccessStore(db.pool),cellId=randomUUID();
 await remote.createCell({id:cellId,country:'ES',provider:'aws',environment:'test',suffix:'cli-plan.example.test',subnet:91,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.example.test:51820'});await remote.provision(v.installationId,cellId,randomBytes(32).toString('base64'));
 for(const flag of ['1',undefined,'0']){
  const running=cli({CLOUD_TEST_SERVICE_PLANS:flag,CLOUD_STAFF_CERTIFICATES:'1',CLOUD_INSTALLATION_ISSUER_KEY:issuerKey});
  try{
   const port=await running.ready(),post=(action:string,envelope:unknown)=>new Promise<{status:number;body:string}>((resolve,reject)=>{const req=request({host:'127.0.0.1',port,path:'/api/installations/'+action,method:'POST',headers:{host:'localhost','content-type':'application/json'}},res=>{let body='';res.on('data',value=>body+=value);res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode!,body}));});req.on('error',reject);req.end(JSON.stringify(envelope));});
   const renewed=await post('renew',v.proof('renew'));assert.equal(renewed.status,200);const service=JSON.parse(renewed.body).services.find((s:{service:string})=>s.service==='remote_access');assert.equal(service.state,flag==='1'?'unconfigured':'provisioning');if(flag==='1')assert.deepEqual(service.configuration,{});
   const status=await post('staff-certificate-status',v.proof('staff-certificate-status',{version:1,requestId:randomUUID()},randomUUID(),v.lease));assert.equal(status.status,flag==='1'?403:409);assert.deepEqual(JSON.parse(status.body),{error:flag==='1'?'permission_denied':'conflict'});
  }finally{assert.equal((await running.stop()).code,0);}
 }
});

test('slow Turnstile requests leave server slots for sign-in', async () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {resolve = done;});
  let verifying = 0;
  const running = await startAccountServer({pool: db.pool, outbox: db.outbox, port: 0,
    config: {...config(), turnstile: {siteKey: 'test-site', secretKey: 'test-secret'}},
    turnstileFetch: async () => {
      verifying++;
      if (verifying <= 4) await promise;
      return Response.json({success: false});
    }});
  const address = running.server.address(); assert.ok(address && typeof address !== 'string');
  const sendSignup = (path = '/signup/request') => send(address.port, path, JSON.stringify({email: 'guest@example.test', turnstileToken: 'proof'}));
  const pending = Array.from({length: 4}, () => sendSignup());
  try {
    await until(async () => verifying === 4, 1500);
    const attempts = () => db.pool.query(`SELECT attempts FROM account_rate_limits
      WHERE expires_at BETWEEN clock_timestamp() + interval '14 minutes' AND clock_timestamp() + interval '15 minutes'`);
    assert.deepEqual((await attempts()).rows, [{attempts: 4}]);
    const excess = await sendSignup('/%73ignup/request').result;
    assert.equal(excess.status, 503);
    assert.deepEqual(JSON.parse(excess.body), {error: 'browser_check_failed'});
    assert.deepEqual((await attempts()).rows, [{attempts: 4}], 'a busy reply does not spend a verification attempt');
    assert.equal((await send(address.port, '/login', JSON.stringify({email: 'guest@example.test', password: 'wrong password'})).result).status, 401);
    assert.equal(verifying, 4);
  } finally {
    resolve();
    await Promise.all(pending.map(item => item.result));
    await running.close();
  }
});

test('unfinished Turnstile uploads do not occupy verification slots', async () => {
  let verified = 0;
  const running = await startAccountServer({pool: db.pool, outbox: db.outbox, port: 0,
    config: {...config(), turnstile: {siteKey: 'test-site', secretKey: 'test-secret'}},
    turnstileFetch: async () => {verified++; return Response.json({success: false});}});
  const address = running.server.address(); assert.ok(address && typeof address !== 'string');
  const port = address.port;
  const incomplete = Array.from({length: 4}, () => send(port, '/signup/request', '{', {}, false));
  try {
    await until(async () => Number((await db.pool.query('SELECT sum(attempts) AS n FROM account_rate_limits')).rows[0].n) >= 4);
    const result = await send(port, '/signup/request', JSON.stringify({email: 'guest@example.test', turnstileToken: 'proof'})).result;
    assert.equal(result.status, 400);
    assert.deepEqual(JSON.parse(result.body), {error: 'browser_check_failed'});
    assert.equal(verified, 1);
  } finally {
    incomplete.forEach(request => request.abort());
    await running.close();
  }
});

const amazonBackups=(aws:Record<string,string>={}):NodeJS.ProcessEnv=>({...onlyAwsSettings(aws),
  CLOUD_INSTALLATION_ISSUER_KEY:generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'),
  CLOUD_BACKUP_MASTER_KEY:'a'.repeat(64),CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com',CLOUD_BACKUP_REGION:'eu-south-2',
  CLOUD_BACKUP_AUTHORITY:JSON.stringify({restoreRole:arn('restore')})});
const signInFailed=/^Account server could not sign in to Amazon for backup storage$/m;
test('with no Amazon role to be found the server serves and says so in one line',async()=>{
  const running=cli(amazonBackups());
  try{
    const port=await running.ready();
    assert.equal((await health(port,'/api/health/ready').result).status,200);
    await until(async()=>signInFailed.test(running.diagnostics()));
    assert.equal(running.diagnostics().split('backup storage').length,2,running.diagnostics());
  }finally{assert.equal((await running.stop()).code,0);}
});
test('with its Amazon role the server signs in once at start and logs nothing',async()=>{
  const fake=await amazon();
  try{
    fake.roles.set('api',{trust:{subject:'api'},rights:[]});
    const running=cli({...amazonBackups(fake.signInAs('api','api')),NODE_EXTRA_CA_CERTS:fake.caFile});
    try{await running.ready();await until(async()=>fake.asked.length>0);}
    finally{const outcome=await running.stop();assert.equal(outcome.code,0);assert.doesNotMatch(outcome.stderr,/Amazon/);}
    assert.deepEqual(fake.asked.map(({role})=>role),['api']);
  }finally{await fake.close();}
});
test('startup reports a real snapshot place without Cloud backup settings before serving',async()=>{
  const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const {venueId,installationId}=await connectedVenue(db,issuer,'http://localhost');
  await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[venueId]);
  await db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','real-venue','local')",[venueId,installationId]);
  const running=cli();
  try{await running.ready();assert.match(running.diagnostics(),/CLOUD_BACKUP/);}
  finally{await running.stop();await db.pool.query('DELETE FROM backup_locations WHERE venue_id=$1',[venueId]);}
});
