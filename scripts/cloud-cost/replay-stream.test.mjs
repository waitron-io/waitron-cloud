import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Server } from 'node:net';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { workerFailureTrace } from './worker-diagnostic.mjs';
const require = createRequire(new URL('../../packages/backups/package.json', import.meta.url));
const sdk = require('@aws-sdk/client-s3');
const module = await import('./replay-stream.mjs').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url === new URL('./replay-stream.mjs', import.meta.url).href) return {};
  throw error;
});
const bad = { message: 'Invalid cloud cost replay stream' };

test('replayStreamReportsFunctionalWitnessesFromCompletedUploadAndSQLiteRestore', { timeout: 10000 }, async t => {
  const f = await fixture(t), run = await open(t, f);
  const result = await run.finish({ expectedSales: 1 });
  assert.deepEqual(result.functional, { startupUpload: true, restore: true });
  assert.deepEqual(result.restored, { sales: 1, integrity: true });
  clean(f);
});

// Signalling a writer with a settled keep-alive socket can reset the audited listener.
test('replay retires settled storage sockets before signalling the writer', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'reset-on-stop'), run = await open(t, f);
  await bothUploadsSettled(f);
  const result = await run.finish({ expectedSales: 1 });
  assert.deepEqual(result.restored, { sales: 1, integrity: true });
  assert.equal(result.stream.status, 'measured');
  assert.equal(result.stream.requests.reconciled, true);
  assert.deepEqual(result.native, { version: '0.5.17', writerStarts: 1, phaseRestarts: 0 });
  clean(f);
});

test('replay cancellation retires settled sockets before collecting its writer', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'reset-on-stop'), run = await open(t, f);
  await bothUploadsSettled(f); await run.close();
  assert.deepEqual(await run.closeResources(), { measurementValid: true });
  clean(f);
});

for (const operation of ['finish', 'close', 'cancel-finish']) test(`a frozen keep-alive writer cannot extend the ${operation} collection budget`, { timeout: 12000 }, async t => {
  const f = await fixture(t, 'reset-on-stop'), run = await open(t, f);
  await bothUploadsSettled(f);
  const entries = JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources;
  const writer = entries.find(row => row.kind === 'stream-process' && row.state === 'started' && row.operation === 'replicate');
  assert.ok(writer);
  process.kill(writer.pid, 'SIGSTOP');
  let frozen = false;
  for (let n = 0; n < 100 && !frozen; n++) {
    frozen = execFileSync('ps', ['-p', String(writer.pid), '-o', 'stat='], { encoding: 'utf8' }).includes('T');
    if (!frozen) await wait(5);
  }
  assert.equal(frozen, true);
  const began = performance.now();
  if (operation === 'finish') await assert.rejects(run.finish({ expectedSales: 1 }), bad);
  else if (operation === 'close') await run.close();
  else {
    let closing;
    const refused = assert.rejects(run.finish({ expectedSales: 1 }), bad);
    const cancel = setTimeout(() => { closing = run.close().catch(() => {}); }, 1200);
    try { await refused; assert.ok(closing); await closing; }
    finally { clearTimeout(cancel); }
  }
  assert.ok(performance.now() - began < 3000, 'the existing two-second force-stop budget includes the new peer drain');
  clean(f);
});

// The child performs real HTTP/SQLite I/O; the separate storage endpoint inventories its bytes.
async function fixture(t, mode = 'normal', { holdAfterStop = false, interruptQueuedUpload = false } = {}) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'cost-replay-stream-')));
  const source = join(parent, 'source'), root = join(parent, 'owned');
  for (const path of [source, root]) mkdirSync(path, { mode: 0o700 });
  const token = randomBytes(32).toString('hex'), journal = { token, path: join(root, 'journal.json') };
  writeFileSync(join(root, '.cloud-cost-owner'), token, { mode: 0o600 });
  writeFileSync(journal.path, JSON.stringify({ schemaVersion: 1, source, root, ownershipToken: token }), { mode: 0o600 });
  writeFileSync(join(root, 'unrelated'), 'keep', { mode: 0o600 });
  const database = join(root, 'venue.db'); const db = new DatabaseSync(database);
  db.exec('CREATE TABLE sales(id INTEGER PRIMARY KEY CHECK(id>0)); INSERT INTO sales VALUES(1)');
  if (mode === 'empty') db.exec('DELETE FROM sales'); db.close();
  let stored, uploaded = 0, releaseUpload, heldResponse, releaseInventory, inventoryHeld, wrongInventory = false;
  const heldUpload = new Promise(resolve => { heldResponse = resolve; });
  const heldInventory = new Promise(resolve => { inventoryHeld = resolve; });
  let interrupted, cutoffRead = false, lostReads = 0; const connections = new Set();
  let readCompleted; const firstRead = new Promise(resolve => { readCompleted = resolve; });
  const provider = createServer((req, res) => {
    const url = new URL(req.url, 'http://local'), parts = [];
    req.on('data', chunk => parts.push(chunk)); req.on('end', () => {
      if (req.method === 'PUT') {
        stored = Buffer.concat(parts); uploaded++;
        if (interruptQueuedUpload && req.headers['x-fixture-after-stop'] === 'yes') {
          interrupted = { request: req, response: res };
          res.writeHead(200, { 'content-length': '4' }); res.write('x');
        } else if (holdAfterStop && req.headers['x-fixture-after-stop'] === 'yes') {
          heldResponse();
        } else if (['held-upload','held-fast-stop','held-invalid'].includes(mode) && uploaded === 2) {
          releaseUpload = () => mode === 'held-invalid' ? res.destroy() : res.end(); heldResponse();
        } else res.end();
      }
      else if (url.searchParams.has('versioning')) {
        if (mode === 'held-opening') {
          releaseInventory = () => res.end('<VersioningConfiguration/>'); inventoryHeld();
        } else res.end('<VersioningConfiguration/>');
      }
      else if (url.searchParams.has('uploads')) res.end('<ListMultipartUploadsResult><IsTruncated>false</IsTruncated></ListMultipartUploadsResult>');
      else if (url.searchParams.get('list-type') === '2') res.end('<ListBucketResult><IsTruncated>false</IsTruncated>'
        + (stored ? `<Contents><Key>stream.ltx</Key><Size>${stored.length + (wrongInventory ? 1 : 0)}</Size></Contents>` : '') + '</ListBucketResult>');
      else {
        if (cutoffRead && req.method === 'GET') { cutoffRead = false; lostReads++; res.destroy(); return; }
        if (mode === 'read-before-upload' && req.method === 'GET')
          res.once('finish', () => readCompleted(performance.now()));
        res.end(stored ?? Buffer.alloc(0));
      }
    });
  });
  provider.on('connection', socket => { connections.add(socket); socket.once('close', () => connections.delete(socket)); });
  provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
  t.after(() => { provider.closeAllConnections(); return new Promise(resolve => provider.close(resolve)); });
  const binary = join(root, 'synthetic-writer');
  const text = `#!${process.execPath}
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { request, Agent } from 'node:http';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
const mode = ${JSON.stringify(mode)}, interruptQueuedUpload = ${JSON.stringify(interruptQueuedUpload)};
if (process.argv[2] === 'version') { process.stdout.write(mode === 'version' ? 'OTHER' : '0.5.17'); process.exit(0); }
console.log('PRIVATE_CHILD_STDOUT_CANARY'); console.error('PRIVATE_CHILD_STDERR_CANARY');
if (process.env.PRIVATE_STREAM_ENV) process.exit(73);
const c = JSON.parse(readFileSync(process.argv[process.argv.indexOf('-config') + 1], 'utf8')).dbs[0];
let serial = Promise.resolve(), stopping = false, terminationRequested = false;
const agent = new Agent({keepAlive:true}), sockets = new Set();
let uploadsStarted = 0;
const send = async (method, bytes) => {
  // Hold later queued work until the real idle handoff signals this generated writer.
  if (interruptQueuedUpload && method === 'PUT' && ++uploadsStarted > 2)
    while (!terminationRequested) await new Promise(resolve => setTimeout(resolve, 10));
  return new Promise((resolve, reject) => {
  const r = request(c.replica.endpoint + '/' + c.replica.bucket + '/stream.ltx', { method, agent: mode === 'reset-on-stop' ? agent : false, headers: {
    'content-length': bytes.length, 'amz-sdk-invocation-id': randomUUID(), 'amz-sdk-request': 'attempt=1; max=1',
    'x-fixture-after-stop': terminationRequested ? 'yes' : 'no',
  } }, res => {
    if (interruptQueuedUpload && terminationRequested) {
      res.once('data', bytes => { writeFileSync(c.path + '.interrupted-reply', bytes); process.exit(0); }); return;
    }
    const chunks=[]; res.on('data', b=>chunks.push(b)); res.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  r.on('socket', socket => { sockets.add(socket); socket.once('close',()=>sockets.delete(socket)); });
  r.on('error', reject); r.end(bytes);
  });
};
if (process.argv[2] === 'restore') {
  const bytes = await send('GET', Buffer.alloc(0));
  const output = process.argv[process.argv.indexOf('-o')+1];
  writeFileSync(output, mode === 'corrupt' ? 'not sqlite' : bytes);
  if(mode === 'integrity') { const db=new DatabaseSync(output); db.exec('PRAGMA ignore_check_constraints=ON; UPDATE sales SET id=-1'); db.close(); }
  process.exit(mode === 'restore' ? 17 : 0);
}
if (mode === 'exit') process.exit(19);
if (mode === 'hangup') process.kill(process.pid, 'SIGHUP');
let uploadsCompleted = 0;
const upload = () => { if (!stopping) serial = serial.then(()=>send('PUT',readFileSync(c.path))).then(()=>{
  if (mode === 'reset-on-stop' && ++uploadsCompleted === 2) writeFileSync(c.path + '.uploads-complete', 'ready');
}).catch(()=>process.exit(18)); };
if (mode === 'read-then-exit') { await send('GET', Buffer.alloc(0)); process.exit(19); }
if (mode === 'read-before-upload') {
  await send('GET', Buffer.alloc(0));
  writeFileSync(c.path + '.read-complete', 'ready');
  while (!existsSync(c.path + '.allow-upload')) await new Promise(resolve => setTimeout(resolve, 10));
}
// The successful-close control has exactly one startup and one held upload.
let scheduledUploads = 0;
const nextUpload = () => { if (!['held-fast-stop','reset-on-stop'].includes(mode) || interruptQueuedUpload || scheduledUploads < 2) { scheduledUploads++; upload(); } };
nextUpload(); const timer=setInterval(nextUpload,50);
process.once('SIGTERM',()=>{
  terminationRequested = true;
  if(mode === 'writing-hang') return;
  if(mode === 'hang') { process.kill(process.pid, 'SIGSTOP'); return; }
  if(mode === 'held-fast-stop') { if (!interruptQueuedUpload) process.exit(0); return; }
  if(mode === 'reset-on-stop') {
    stopping=true; clearInterval(timer); serial.then(()=>{
      for(const socket of sockets) socket.resetAndDestroy();
      setTimeout(()=>process.exit(0),25);
    }); return;
  }
  stopping=true; clearInterval(timer); serial.then(()=>process.exit(mode === 'stop' ? 23 : 0));
});
`;
  writeFileSync(binary, text, { mode: 0o700 });
  t.after(async () => {
    // Fault experiments may omit collection; recover only recorded children with this fixture's executable.
    const entries = JSON.parse(readFileSync(journal.path, 'utf8')).localResources ?? [];
    for (const entry of entries.filter(e => e.kind === 'stream-process' && e.state === 'started')) {
      if (entries.some(e => e.kind === 'stream-process' && e.state === 'collected' && e.pid === entry.pid)) continue;
      let args;
      try { args = execFileSync('ps', ['-p', String(entry.pid), '-o', 'args='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; }
      if (args.includes(binary)) {
        process.kill(entry.pid, 'SIGKILL');
        for (let n = 0; n < 100; n++) { try { process.kill(entry.pid, 0); } catch { break; } await wait(10); }
      }
    }
    rmSync(parent, { recursive: true });
  });
  return { source, root, journal, database, binary, binarySha256: createHash('sha256').update(text).digest('hex'),
    target: `http://127.0.0.1:${provider.address().port}`, sdk, bucket: 'synthetic-replay-stream', versioned: false,
    misreportInventory: () => { wrongInventory = true; },
    uploaded: () => uploaded, stored: () => stored, heldUpload, releaseUpload: () => releaseUpload(),
    heldInventory, releaseInventory: () => releaseInventory(), firstRead,
    interruptedUpload: () => interrupted && { afterStop: interrupted.request.headers['x-fixture-after-stop'] === 'yes',
      requestComplete: interrupted.request.complete, responseFinished: interrupted.response.writableFinished },
    cutoffNextRead: () => { cutoffRead = true; }, lostReads: () => lostReads,
    connections: () => connections.size, connectionsClosed: () => Promise.all([...connections].map(socket => once(socket, 'close'))) };
}
async function open(t, f) {
  assert.equal(typeof module.openReplayStream, 'function', 'run and collect the native writer around phase measurements');
  const began = performance.now(), trace = [];
  let run;
  try {
    run = await module.openReplayStream({ ...f, onDiagnostic: event => {
      if (trace.length < 32) trace.push(event);
      return f.onDiagnostic?.(event);
    } });
  } catch (error) {
    // Only the closed worker trace schema may reach CI; reporting cannot replace the refusal.
    try { t.diagnostic('replay-opening-refusal ' + JSON.stringify({
      elapsedMilliseconds: Math.min(1000000000, Math.max(0, Math.round(performance.now() - began))),
      trace: workerFailureTrace(trace),
    })); } catch { /* Retain the original failure when diagnostic output is unavailable. */ }
    throw error;
  }
  t.after(() => run.close().catch(error => assert.equal(error.message, bad.message))); return run;
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function upload(f, prior = 0, phase = 'initial') { for (let i = 0; i < 100 && f.uploaded() <= prior; i++) await wait(20); assert.ok(f.uploaded() > prior, 'Expected a new '+phase+' upload'); }
// The 'reset-on-stop' writer has consumed both replies and schedules no more uploads.
async function bothUploadsSettled(f) {
  for (let i = 0; i < 100 && !existsSync(f.database + '.uploads-complete'); i++) await wait(20);
  assert.equal(existsSync(f.database + '.uploads-complete'), true);
  assert.equal(f.uploaded(), 2);
}
function clean(f) {
  assert.equal(existsSync(join(f.root, 'native-stream')), false);
  assert.equal(existsSync(f.database), true); assert.equal(readFileSync(join(f.root, 'unrelated'), 'utf8'), 'keep');
  const entries = JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources;
  for (const e of entries?.filter(e => e.kind === 'stream-process' && e.state === 'started') ?? []) {
    assert.throws(() => process.kill(e.pid, 0), { code: 'ESRCH' }, 'collect exact native children');
    assert.ok(entries.some(done => done.kind === 'stream-process' && done.state === 'collected' && done.pid === e.pid));
  }
}

// Dropping phase transitions, inventory checks, restore counts or child collection breaks this journey.
test('replayStreamKeepsOneWriterAcrossPhasesAndRestoresAllExpectedSales', async t => {
  const f = await fixture(t); process.env.PRIVATE_STREAM_ENV = 'PRIVATE_ENV_CANARY';
  t.after(() => { delete process.env.PRIVATE_STREAM_ENV; });
  const run = await open(t, f); await upload(f);
  const startup = await run.setPhase('workload'); assert.deepEqual(startup, { phase: 'workload' });
  const db = new DatabaseSync(f.database); db.exec('INSERT INTO sales VALUES(2)'); db.close();
  await upload(f, f.uploaded(), 'workload'); await run.setPhase('idle'); await upload(f, f.uploaded(), 'idle');
  await run.setPhase('verification'); await upload(f, f.uploaded(), 'verification');
  const result = await run.finish({ expectedSales: 2 });
  assert.deepEqual(result.restored, { sales: 2, integrity: true });
  assert.equal(result.stream.status, 'measured'); assert.equal(result.stream.requests.reconciled, true);
  assert.equal(result.stream.storage.objects.bytes, 8192);
  for (const phase of ['startup', 'workload', 'idle', 'verification', 'restore']) {
    assert.ok(result.stream.phases.some(row => row.phase === phase && row.elapsedSeconds > 0));
    assert.ok(result.stream.requests.accounting.requests.some(row => row.phase === phase));
  }
  assert.deepEqual(result.native, { version: '0.5.17', writerStarts: 1, phaseRestarts: 0 });
  assert.deepEqual(result.cleanup, { processes: 0, privateRoots: 0 });
  assert.equal(/PRIVATE_|\/|stream\.ltx|synthetic-/.test(JSON.stringify(result)), false);
  assert.deepEqual(await run.finish({ expectedSales: 2 }), result); await run.close(); clean(f);
});

for (const mode of ['restore', 'corrupt', 'integrity', 'stop', 'exit', 'hang']) test(`replayStreamRefusesNativeFailureAndCollectsOnlyOwnedState_${mode}`, async t => {
  const f = await fixture(t, mode);
  if (mode === 'exit') {
    let unexpected;
    try { await assert.rejects(async () => { unexpected = await module.openReplayStream(f); }, bad); }
    finally { await unexpected?.close(); }
    clean(f); return;
  }
  const run = await open(t, f); await upload(f);
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
  await run.close(); clean(f);
});

test('replayStreamRefusesMissingSalesInAnOtherwiseValidRestoredDatabase', async t => {
  const f = await fixture(t), run = await open(t, f); await upload(f);
  await assert.rejects(run.finish({ expectedSales: 2 }), bad); clean(f);
});

test('replayStreamCancellationClosesNativeChildrenAndListeners', async t => {
  const f = await fixture(t), abort = new AbortController(), run = await open(t, { ...f, signal: abort.signal });
  await upload(f); abort.abort(); await run.close(); clean(f);
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
});

// Binary integrity, local destination and fresh owned state must be checked before child launch.
for (const change of ['hash', 'version', 'endpoint', 'database', 'occupied', 'symlink', 'aborted'])
  test(`replayStreamRefusesUnsafeAdmission_${change}`, async t => {
    const f = await fixture(t, change === 'version' ? 'version' : 'normal');
    if (change === 'hash') f.binarySha256 = '0'.repeat(64);
    if (change === 'endpoint') f.target = 'https://s3.amazonaws.com';
    if (change === 'database') f.database = join(f.source, 'missing.db');
    if (change === 'occupied') mkdirSync(join(f.root, 'native-stream'), { mode: 0o700 });
    if (change === 'symlink') symlinkSync(f.source, join(f.root, 'native-stream'));
    if (change === 'aborted') { const abort = new AbortController(); abort.abort(); f.signal = abort.signal; }
    assert.equal(typeof module.openReplayStream, 'function');
    let unexpected;
    try { await assert.rejects(async () => { unexpected = await module.openReplayStream(f); }, bad); }
    finally { await unexpected?.close(); }
    if (['hash', 'database', 'endpoint', 'aborted'].includes(change))
      assert.equal(JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources, undefined, 'unsafe input cannot launch a child');
    assert.equal(readFileSync(join(f.root, 'unrelated'), 'utf8'), 'keep');
    if (['occupied', 'symlink'].includes(change)) assert.equal(existsSync(join(f.root, 'native-stream')), true);
  });

test('replayStreamSuppressesNativeOutputAndPrivateInheritedEnvironment', async () => {
  const child = spawn(process.execPath, ['--test', '--test-name-pattern=^replayStreamKeepsOneWriterAcrossPhasesAndRestoresAllExpectedSales$',
    new URL(import.meta.url).pathname], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH } });
  const parts = []; child.stdout.on('data', b => parts.push(b)); child.stderr.on('data', b => parts.push(b));
  const [code] = await once(child, 'close');
  assert.equal(code, 0, Buffer.concat(parts).toString());
  assert.match(Buffer.concat(parts).toString(), /[ℹ#] tests 1\b/);
  assert.match(Buffer.concat(parts).toString(), /[ℹ#] pass 1\b/);
  assert.equal(/PRIVATE_(CHILD|ENV)/.test(Buffer.concat(parts).toString()), false);
});

for (const next of ['startup', 'restore', 'cleanup', 'unknown']) test(`replayStreamRefusesOutOfOrderPhase_${next}`, async t => {
  const f = await fixture(t), run = await open(t, f); await upload(f);
  await assert.rejects(run.setPhase(next), bad); clean(f);
});

for (const expectedSales of [0, -1, 1.5, 100001, '1']) test(`replayStreamRefusesInvalidExpectedSales_${expectedSales}`, async t => {
  const f = await fixture(t), run = await open(t, f); await upload(f);
  await assert.rejects(run.finish({ expectedSales }), bad); clean(f);
});

test('replayStreamRefusesChangedExecutableBeforeTheNextLaunch', async t => {
  const f = await fixture(t), run = await open(t, f); await upload(f);
  writeFileSync(f.binary, readFileSync(f.binary, 'utf8') + '\n// changed executable, still valid\n');
  await assert.rejects(run.finish({ expectedSales: 1 }), bad); clean(f);
});

test('replayStreamRefusesAnEmptyReplayEvenWhenRestoreAlsoContainsZeroSales', async t => {
  const f = await fixture(t, 'empty'), run = await open(t, f); await upload(f);
  await assert.rejects(run.finish({ expectedSales: 0 }), bad); clean(f);
});

function observeReplayListeners(t) {
  const listeners = [], listen = Server.prototype.listen;
  t.mock.method(Server.prototype, 'listen', function (...args) {
    const listener = { server: this };
    listeners.push(listener);
    // Keep the original port for cases where opening refuses and closes the server before returning.
    this.once('listening', () => { listener.port = this.address().port; });
    return Reflect.apply(listen, this, args);
  });
  t.after(async () => {
    for (const { server } of listeners) server.closeAllConnections();
    await Promise.all(listeners.map(({ server }) => new Promise(resolve => server.close(resolve))));
  });
  return listeners;
}

function replayListener(listeners, url) {
  const port = Number(new URL(url).port);
  const matches = listeners.filter(listener => listener.port === port);
  assert.equal(matches.length, 1, 'identify the original replay listener');
  return matches[0].server;
}

// Observe the real deadline's abort without changing its timing or any other timer.
function observeDeadline(t) {
  const realTimeout = globalThis.setTimeout, realAbort = AbortController.prototype.abort;
  let firing = false, expired = false;
  t.mock.method(AbortController.prototype, 'abort', function (...args) {
    const result = Reflect.apply(realAbort, this, args);
    if (firing && this.signal.aborted) expired = true;
    return result;
  });
  t.mock.method(globalThis, 'setTimeout', (callback, milliseconds, ...args) => {
    if (milliseconds !== 700) return realTimeout(callback, milliseconds, ...args);
    return realTimeout(() => {
      firing = true;
      try { callback(...args); } finally { firing = false; }
    }, milliseconds);
  });
  return () => expired;
}

// Opening consumes the whole-run budget and may refuse before a writer is ready.
test('replayStreamRealClockDeadlineRefusesDuringOpeningOrBeforeACompleteLookingResultCanEscape', async t => {
  const f = await fixture(t), original = readFileSync(f.database), began = performance.now();
  const listeners = observeReplayListeners(t);
  const expired = observeDeadline(t);
  let run, endpoint;
  const observedSdk = { ...sdk, S3Client: class extends sdk.S3Client {
    constructor(options) { super(options); endpoint = options.endpoint; }
  } };
  try { run = await open(t, { ...f, sdk: observedSdk, windowSeconds: 0.7 }); }
  catch (error) {
    assert.equal(error.message, bad.message);
    assert.equal(expired(), true, 'the real deadline must fire before accepting an opening refusal');
    assert.ok(performance.now() - began >= 700, 'an early opening failure is not a deadline refusal');
  }
  if (run) {
    await upload(f); await wait(800);
    assert.equal(expired(), true, 'the real deadline must fire before accepting a finish refusal');
    await assert.rejects(run.finish({ expectedSales: 1 }), bad); await run.close();
  }
  clean(f);
  assert.deepEqual(readFileSync(f.database), original, 'deadline collection preserves the source database');
  assert.equal(typeof endpoint, 'string');
  assert.equal(replayListener(listeners, endpoint).listening, false, 'collect the real administration listener');
});

// Hold only the 0.7-second callback until a real writer is ready; all other timers remain real.
test('replayStreamDeadlineStopsTheWriterBeforeACompleteLookingResultCanEscape', { timeout: 10000 }, async t => {
  const f = await fixture(t), original = readFileSync(f.database), realTimeout = globalThis.setTimeout;
  const listeners = observeReplayListeners(t);
  let expire;
  t.mock.method(globalThis, 'setTimeout', (callback, milliseconds, ...args) => {
    if (milliseconds !== 700) return realTimeout(callback, milliseconds, ...args);
    const timer = realTimeout(() => {}, milliseconds);
    expire = () => { clearTimeout(timer); callback(...args); };
    return timer;
  });
  const run = await open(t, { ...f, windowSeconds: 0.7 });
  await upload(f);
  const writers = JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources
    .filter(entry => entry.kind === 'stream-process' && entry.state === 'started' && entry.operation === 'replicate');
  assert.equal(writers.length, 1); process.kill(writers[0].pid, 0);
  const endpoint = JSON.parse(readFileSync(join(f.root, 'native-stream/stream.json'), 'utf8')).dbs[0].replica.endpoint;
  const writerListener = replayListener(listeners, endpoint);
  assert.equal(typeof expire, 'function', 'the unchanged 0.7-second deadline must be armed');
  expire();
  for (let n = 0; n < 500 && existsSync(join(f.root, 'native-stream')); n++)
    await new Promise(resolve => realTimeout(resolve, 10));
  // Check before finish or close, which would otherwise hide missing deadline collection.
  clean(f);
  assert.equal(writerListener.listening, false, 'collect the real writer listener');
  await assert.rejects(run.finish({ expectedSales: 1 }), bad); await run.close(); clean(f);
  assert.deepEqual(readFileSync(f.database), original, 'deadline collection preserves the source database');
});

test('replayStreamCleanupRefusesAReplacedScratchDirectory', async t => {
  const f = await fixture(t), run = await open(t, f); await upload(f);
  const scratch = join(f.root, 'native-stream'); renameSync(scratch, join(f.root, 'saved-stream'));
  mkdirSync(scratch, { mode: 0o700 }); writeFileSync(join(scratch, 'unrelated'), 'keep replacement', { mode: 0o600 });
  await assert.rejects(run.close(), bad);
  assert.equal(readFileSync(join(scratch, 'unrelated'), 'utf8'), 'keep replacement');
  const entries = JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources;
  for (const e of entries.filter(e => e.kind === 'stream-process' && e.state === 'started'))
    assert.throws(() => process.kill(e.pid, 0), { code: 'ESRCH' });
});

// Closing the measurement listener before the signalled writer drains its upload breaks collection.
for (const reason of ['cancel', 'deadline']) test(`replayStreamDrainsAnAdmittedUploadBeforeCollectingTheSession_${reason}`, { timeout: 10000 }, async t => {
  const f = await fixture(t, 'held-upload'), controller = new AbortController();
  const listeners = observeReplayListeners(t);
  const began = performance.now();
  const run = await open(t, { ...f, signal: controller.signal, windowSeconds: 5 });
  const endpoint = JSON.parse(readFileSync(join(f.root, 'native-stream/stream.json'), 'utf8')).dbs[0].replica.endpoint;
  const writerListener = replayListener(listeners, endpoint);
  await f.heldUpload;
  if (reason === 'cancel') controller.abort();
  else await wait(Math.max(0, 5100 - (performance.now() - began)));
  f.releaseUpload();
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
  await run.close(); await run.close(); clean(f);
  assert.equal(writerListener.listening, false, 'collect the real writer listener');
});

// A session acquired after cancellation must still be closed by the replay that owns it.
for (const reason of ['cancel', 'deadline']) test(`replayStreamCollectsASessionStillOpeningAt_${reason}`, { timeout: 10000 }, async t => {
  const f = await fixture(t, 'held-opening'), controller = new AbortController();
  const listeners = observeReplayListeners(t);
  let adminUrl;
  const observedSdk = { ...sdk, S3Client: class extends sdk.S3Client {
    constructor(options) { super(options); adminUrl = options.endpoint; }
  } };
  const opening = module.openReplayStream({ ...f, sdk: observedSdk, signal: controller.signal,
    windowSeconds: reason === 'deadline' ? 0.7 : 5 });
  const refused = assert.rejects(opening, bad);
  await f.heldInventory;
  if (reason === 'cancel') controller.abort();
  else await wait(800);
  f.releaseInventory();
  await refused;
  assert.equal(replayListener(listeners, adminUrl).listening, false, 'collect the real session listener even when it opens after cancellation');
  clean(f);
  assert.equal(JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources, undefined, 'never admit a native child after cancellation');
});


// A native child may exit immediately on SIGTERM while its admitted HTTP request is still active.
test('cancellationDrainsAnAdmittedUploadBeforeSignallingAFastExitingWriter',async t=>{
  const f=await fixture(t,'held-fast-stop'),abort=new AbortController();
  const run=await open(t,{...f,signal:abort.signal});
  await f.heldUpload;abort.abort();
  const closed=run.close().then(()=>true,()=>false);
  await wait(150);f.releaseUpload();
  assert.equal(await closed,true,'collect the writer after its admitted request finishes');
  assert.equal(f.uploaded(), 2, 'the successful-close fixture admits no work after its held upload');
  clean(f);
});


// Collect the real writer and listeners after a later upload receives only part of its reply.
test('cancellationCollectsTheFastExitingWriterAfterAnInterruptedLaterUpload', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'held-fast-stop', { interruptQueuedUpload: true }), abort = new AbortController(), trace = [];
  const listeners = observeReplayListeners(t);
  let adminUrl;
  const observedSdk = { ...sdk, S3Client: class extends sdk.S3Client {
    constructor(options) { super(options); adminUrl = options.endpoint; }
  } };
  const run = await open(t, { ...f, sdk: observedSdk, signal: abort.signal, onDiagnostic: event => trace.push(event) });
  const writerUrl = JSON.parse(readFileSync(join(f.root, 'native-stream/stream.json'), 'utf8')).dbs[0].replica.endpoint;
  assert.notEqual(replayListener(listeners, writerUrl), replayListener(listeners, adminUrl),
    'exercise distinct writer and administration listeners');
  await f.heldUpload; abort.abort();
  const collected = run.closeResources();
  await wait(150); f.releaseUpload();
  assert.deepEqual(await collected, { measurementValid: false });
  assert.equal(f.uploaded(), 3, 'retain the admitted upload and the later interrupted upload');
  assert.equal(existsSync(f.database + '.interrupted-reply'), true, 'the writer observes the partial reply before exiting');
  assert.equal(readFileSync(f.database + '.interrupted-reply', 'utf8'), 'x');
  assert.deepEqual(f.interruptedUpload(), { afterStop: true, requestComplete: true, responseFinished: false });
  assert.deepEqual(trace.filter(event => event.kind === 'native' && event.operation === 'replicate')
    .map(({ code, signal }) => ({ code, signal })), [{ code: 0, signal: null }], 'the writer exits itself before forced collection');
  await assert.rejects(run.finish({ expectedSales: 1 }), bad, 'interrupted cancellation cannot publish measurement');
  assert.equal(listeners.length, 3, 'exercise the administration, observer and writer-facing listeners');
  for (const { server } of listeners) assert.equal(server.listening, false, 'collect every real session listener');
  await f.connectionsClosed();
  assert.equal(f.connections(), 0, 'collect all connections to the real backend');
  clean(f);
  const entries = JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources;
  const started = entries.filter(e => e.kind === 'stream-process' && e.state === 'started');
  assert.deepEqual(started.map(e => e.operation), ['version', 'replicate'], 'never launch restore after cancellation');
  assert.deepEqual(entries.filter(e => e.kind === 'stream-process' && e.state === 'collected').map(e => e.pid),
    started.map(e => e.pid), 'collect every owned child exactly once');
});


// A failed writer still refuses completion even after its interrupted accounting becomes nonblocking.
test('failedNativeWriterStillReportsCollectedOwnedResourcesWithoutQualifyingEvidence',async t=>{
  const f=await fixture(t,'held-invalid'),run=await open(t,f);
  await f.heldUpload;f.releaseUpload();await wait(100);
  assert.equal(typeof run.closeResources,'function','resource collection must be distinct from valid measurement');
  assert.deepEqual(await run.closeResources(),{measurementValid:false});
  await run.close();
  await assert.rejects(run.finish({expectedSales:1}),bad);
  clean(f);
});

test('resourceCollectionCannotReportSuccessForAReplacedStreamRoot',async t=>{
  const f=await fixture(t),run=await open(t,f);await upload(f);
  const scratch=join(f.root,'native-stream');renameSync(scratch,join(f.root,'saved-stream'));
  mkdirSync(scratch,{mode:0o700});writeFileSync(join(scratch,'sentinel'),'keep',{mode:0o600});
  assert.equal(typeof run.closeResources,'function');
  await assert.rejects(run.closeResources(),bad);
  assert.equal(readFileSync(join(scratch,'sentinel'),'utf8'),'keep');
});

// Losing native exit evidence or the refusing stage makes the next paced failure untraceable.
for (const [mode, stage, code] of [['restore', 'restore', 17], ['integrity', 'restore-integrity', 0]])
  test('replayStreamReportsSanitisedNativeFailureBeforeCleanup_' + mode, async t => {
    const f = await fixture(t, mode), trace = [];
    const run = await open(t, { ...f, onDiagnostic: event => trace.push(event) });
    await upload(f);
    await assert.rejects(run.finish({ expectedSales: 1 }), bad);
    clean(f);
    assert.ok(trace.some(event => event.kind === 'stream-refusal' && event.stage === stage), JSON.stringify(trace));
    assert.ok(trace.some(event => event.kind === 'native' && event.operation === 'restore'
      && event.code === code && event.signal === null && event.stderrBytes > 0), JSON.stringify(trace));
    assert.equal(JSON.stringify(trace).includes('PRIVATE_'), false);
  });

// An observer must never interrupt collection or replace the measurement's refusal.
test('replayStreamCollectsResourcesWhenTheDiagnosticObserverThrows', async t => {
  const f = await fixture(t, 'restore');
  const run = await open(t, { ...f, onDiagnostic: event => {
    if (event.kind === 'stream-refusal') throw Error('PRIVATE_OBSERVER_CANARY');
  } });
  await upload(f);
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
  clean(f);
});

test('replayStreamPreservesTraceForAnUnlistedNativeSignal', async t => {
  const f = await fixture(t, 'hangup'), trace = [];
  await assert.rejects(module.openReplayStream({ ...f, onDiagnostic: event => trace.push(event) }), bad);
  clean(f);
  assert.ok(trace.some(event => event.kind === 'native' && event.operation === 'replicate' && event.signal === 'other'), JSON.stringify(trace));
  const { workerFailureTrace } = await import('./worker-diagnostic.mjs');
  assert.deepEqual(workerFailureTrace(trace), trace);
});

test('replayStreamContainsAsynchronousDiagnosticObserverRejections', async t => {
  const f = await fixture(t, 'restore');
  const run = await open(t, { ...f, onDiagnostic: async () => { throw Error('PRIVATE_ASYNC_CANARY'); } });
  await upload(f); await assert.rejects(run.finish({ expectedSales: 1 }), bad); clean(f);
});

// A completed read must not admit workload before any startup upload has succeeded.
test('replayStreamReadinessWaitsForAnUploadAfterAnInitialRead', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'read-before-upload');
  let run;
  const opening = module.openReplayStream(f).then(value => { run = value; return value; });
  try {
    for (let i = 0; i < 200 && !existsSync(f.database + '.read-complete'); i++) await wait(10);
    assert.equal(existsSync(f.database + '.read-complete'), true, 'complete the child read before testing readiness');
    await wait(50);
    assert.equal(run, undefined, 'a read alone cannot prove the startup upload required by admission');
    writeFileSync(f.database + '.allow-upload', 'ready');
    await opening;
    await run.setPhase('workload'); await run.setPhase('idle'); await run.setPhase('verification');
    const result = await run.finish({ expectedSales: 1 });
    assert.ok(result.stream.requests.accounting.requests.some(row => row.phase === 'startup'
      && row.operation === 'put' && row.successful > 0));
    assert.deepEqual(result.restored, { sales: 1, integrity: true });
  } finally {
    writeFileSync(f.database + '.allow-upload', 'ready');
    await (await opening).close();
  }
  clean(f);
});

// Cancellation while waiting for the first upload still collects the recorded writer.
test('replayStreamCancellationCollectsAWriterThatOnlyCompletedARead', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'read-before-upload'), controller = new AbortController();
  const opening = module.openReplayStream({ ...f, signal: controller.signal });
  const refused = assert.rejects(opening, bad);
  try {
    for (let i = 0; i < 200 && !existsSync(f.database + '.read-complete'); i++) await wait(10);
    assert.equal(existsSync(f.database + '.read-complete'), true);
  } finally { controller.abort(); await refused; }
  clean(f);
});

// Upload readiness and the minimum startup observation must share the first-transfer clock.
test('replayStreamOverlapsTheStartupObservationWithWaitingForItsFirstUpload', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'read-before-upload');
  const opening = module.openReplayStream({ ...f, startupSeconds: 2, windowSeconds: 3.2 });
  let release;
  try {
    const firstReadAt = await f.firstRead;
    release = setTimeout(() => writeFileSync(f.database + '.allow-upload', 'ready'), 1500);
    const run = await opening;
    assert.ok(performance.now() - firstReadAt >= 2000, 'observe the full startup minimum after a completed native transfer');
    const result = await run.finish({ expectedSales: 1 });
    assert.deepEqual(result.restored, { sales: 1, integrity: true });
    assert.ok(result.stream.phases[0].elapsedSeconds >= 2);
  } finally {
    clearTimeout(release); writeFileSync(f.database + '.allow-upload', 'ready');
    await opening.then(run => run.close(), () => {});
  }
  clean(f);
});

for (const startupSeconds of [-1, NaN, 301, '2'])
  test('replayStreamRefusesInvalidStartupObservation_' + startupSeconds, async t => {
    const f = await fixture(t, 'read-then-exit'); let run;
    try {
      await assert.rejects(async () => { run = await module.openReplayStream({ ...f, startupSeconds }); }, bad);
      assert.equal(JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources, undefined);
    } finally { await run?.close(); }
  });

// Early native exit must cancel the concurrent observation, not leave its timer alive.
test('replayStreamEarlyExitCollectsItsStartupObservation', async t => {
  const f = await fixture(t, 'read-then-exit');
  await assert.rejects(module.openReplayStream({ ...f, startupSeconds: 30, windowSeconds: 2 }), bad);
  clean(f);
});

test('replayStreamEarlyExitLeavesNoStartupTimerKeepingTheProcessAlive', () => {
  const child = spawnSync(process.execPath, ['--test',
    '--test-name-pattern=^replayStreamEarlyExitCollectsItsStartupObservation$', new URL(import.meta.url).pathname],
    { env: { PATH: process.env.PATH }, timeout: 8000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(child.status, 0, child.stderr + child.stdout);
  assert.match(child.stdout, /[ℹ#] tests 1\b/);
  assert.match(child.stdout, /[ℹ#] pass 1\b/);
});

// A hung writer must stay alive without introducing a second, interrupted-transfer fault.
test('hungWriterIsCollectedWithoutAnUnrelatedInterruptedUpload', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'hang', { holdAfterStop: true }), trace = [];
  const run = await open(t, { ...f, onDiagnostic: event => trace.push(event) });
  await upload(f); await wait(150);
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
  await run.close(); clean(f);
  assert.ok(trace.some(event => event.kind === 'native' && event.operation === 'replicate'
    && event.signal === 'SIGKILL'), JSON.stringify(trace));
});

// Continuing to write is a separate fault: interrupted accounting must remain refused.
test('forcedCollectionOfAStillWritingChildCannotQualifyInterruptedAccounting', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'writing-hang', { holdAfterStop: true });
  const run = await open(t, f);
  await upload(f); await wait(150);
  const refused = assert.rejects(run.finish({ expectedSales: 1 }), bad);
  await f.heldUpload; await refused;
  await assert.rejects(run.close(), bad);
  assert.deepEqual(await run.closeResources(), { measurementValid: false });
  clean(f);
});

// Control only this deadline; transport polling and native child timers keep their real clocks.
function deadlineClock(t) {
  const realTimeout = globalThis.setTimeout;
  let expire;
  t.mock.method(globalThis, 'setTimeout', (callback, milliseconds, ...args) => {
    const timer = realTimeout(callback, milliseconds, ...args);
    if (milliseconds === 4010) expire = () => { clearTimeout(timer); callback(...args); };
    return timer;
  });
  return () => expire?.();
}
test('replayStreamWholeRunDeadlineIncludesOpeningAndCollectsBeforeRefusal', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'held-opening');
  const expire = deadlineClock(t);
  const opening = module.openReplayStream({ ...f, windowSeconds: 4.01 });
  await f.heldInventory;
  expire();
  f.releaseInventory();
  let unexpected;
  try { await assert.rejects(async () => { unexpected = await opening; }, bad); }
  finally { await unexpected?.close(); }
  clean(f);
});

test('replayStreamIdleDeadlineCollectsWithoutAnotherCallerOperation', { timeout: 10000 }, async t => {
  const f = await fixture(t), realTimeout = globalThis.setTimeout;
  const listeners = observeReplayListeners(t);
  const expire = deadlineClock(t);
  const run = await open(t, { ...f, windowSeconds: 4.01 });
  await run.setPhase('workload'); await run.setPhase('idle');
  const endpoint = JSON.parse(readFileSync(join(f.root, 'native-stream/stream.json'), 'utf8')).dbs[0].replica.endpoint;
  const writerListener = replayListener(listeners, endpoint);
  expire();
  for (let n = 0; n < 500 && existsSync(join(f.root, 'native-stream')); n++)
    await new Promise(resolve => realTimeout(resolve, 10));
  // Check before finish/close: either would otherwise hide missing deadline collection.
  clean(f);
  assert.equal(writerListener.listening, false, 'collect the real writer listener');
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
});

// A refusal before open returns must identify the last stage without exposing fixture data.
test('replayStreamOpeningRefusalReportsItsStageAfterSlowStorageSetup', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'held-opening'), messages = [], expired = observeDeadline(t);
  t.mock.method(t, 'diagnostic', message => messages.push(message));
  const opening = open(t, { ...f, windowSeconds: 0.7 });
  const refused = assert.rejects(opening, bad);
  await f.heldInventory;
  await wait(800);
  f.releaseInventory();
  await refused;
  assert.equal(expired(), true, 'the real deadline must fire before accepting delayed-setup refusal');
  clean(f);
  assert.equal(JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources, undefined,
    'the whole-run deadline must prevent native admission after delayed setup');
  assert.equal(messages.length, 1, 'report the opening refusal once');
  assert.ok(messages[0].startsWith('replay-opening-refusal '));
  const report = JSON.parse(messages[0].slice('replay-opening-refusal '.length));
  assert.deepEqual(Object.keys(report).sort(), ['elapsedMilliseconds', 'trace']);
  assert.ok(Number.isSafeInteger(report.elapsedMilliseconds) && report.elapsedMilliseconds >= 700);
  assert.deepEqual(report.trace, [
    { kind: 'stream', stage: 'measurement-open' },
    { kind: 'stream-refusal', stage: 'measurement-open' },
  ]);
  for (const privateValue of [f.source, f.root, f.journal.token, f.bucket])
    assert.equal(messages[0].includes(privateValue), false);
});

for (const [mode, stage, operation, code, signal] of [
  ['version', 'version', 'version', 0, null],
  ['exit', 'replicate', 'replicate', 19, null],
  ['hangup', 'replicate', 'replicate', null, 'other'],
]) test('replayStreamOpeningRefusalReportsCollectedNativeEvidence_' + mode, async t => {
  const f = await fixture(t, mode), messages = [];
  t.mock.method(t, 'diagnostic', message => messages.push(message));
  await assert.rejects(open(t, f), bad);
  clean(f);
  assert.equal(messages.length, 1);
  const report = JSON.parse(messages[0].slice('replay-opening-refusal '.length));
  assert.ok(report.trace.some(event => event.kind === 'stream-refusal' && event.stage === stage));
  assert.ok(report.trace.some(event => event.kind === 'native' && event.operation === operation
    && event.code === code && event.signal === signal));
  for (const privateValue of [f.root, f.journal.token, 'PRIVATE_CHILD_STDOUT_CANARY', 'PRIVATE_CHILD_STDERR_CANARY'])
    assert.equal(messages[0].includes(privateValue), false);
});

test('replayStreamOpeningRefusalSurvivesDiagnosticOutputFailure', async t => {
  const f = await fixture(t, 'version');
  t.mock.method(t, 'diagnostic', () => { throw Error('PRIVATE_REPORTER_FAILURE'); });
  await assert.rejects(open(t, f), bad);
  clean(f);
});

// Collapsing these boundaries hides whether a clean native exit preceded invalid accounting or cancellation.
for (const [fault, stage] of [
  ['idle', 'quiesce-stop-result'],
  ['stop', 'quiesce-stop-result'],
  ['cancel', 'quiesce-health'],
  ['inventory', 'quiesce-checkpoint'],
]) test('replayStreamNamesTheRefusingQuiesceBoundary_' + fault, { timeout: 10000 }, async t => {
  const f = await fixture(t, fault === 'idle' ? 'held-invalid' : fault === 'stop' ? 'stop' : 'normal');
  const abort = new AbortController(), trace = [];
  const run = await open(t, { ...f, signal: abort.signal, onDiagnostic: event => {
    trace.push(event);
    if (event.kind === 'native' && event.operation === 'replicate') {
      if (fault === 'cancel') abort.abort();
      if (fault === 'inventory') f.misreportInventory();
    }
  } });
  await upload(f);
  if (fault === 'idle') await f.heldUpload;
  const finishing = assert.rejects(run.finish({ expectedSales: 1 }), bad);
  if (fault === 'idle') f.releaseUpload();
  await finishing;
  clean(f);
  assert.ok(trace.some(event => event.kind === 'stream-refusal' && event.stage === stage), JSON.stringify(trace));
  const native = trace.find(event => event.kind === 'native' && event.operation === 'replicate');
  assert.equal(native.code, fault === 'stop' ? 23 : fault === 'idle' ? 18 : 0);
  assert.equal(native.signal, null);
  const entries = JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources;
  assert.deepEqual(entries.filter(e => e.kind === 'stream-process' && e.state === 'started').map(e => e.operation),
    ['version', 'replicate'], 'no restore begins after refused quiescence');
  assert.deepEqual(workerFailureTrace(trace), trace, 'the exact bounded trace survives worker admission');
  for (const secret of [f.source, f.root, f.journal.token, f.bucket, 'PRIVATE_'])
    assert.equal(JSON.stringify(trace).includes(secret), false);
});

// Omitting the collection marker leaves a stalled writer indistinguishable from an idle handoff.
test('replayStreamReportsChildCollectionWhileTheWriterIsStillUncollected', { timeout: 10000 }, async t => {
  const f = await fixture(t, 'hang'), trace = [];
  let waiting; const collectionStarted = new Promise(resolve => { waiting = resolve; });
  const run = await open(t, { ...f, onDiagnostic: event => {
    trace.push(event);
    if (event.kind === 'stream' && event.stage === 'quiesce-stop') waiting();
  } });
  let finished = false;
  const finishing = assert.rejects(run.finish({ expectedSales: 1 }), bad).then(() => { finished = true; });
  let timer;
  try {
    await Promise.race([collectionStarted, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('missing child-collection diagnostic')), 1000);
    })]);
    assert.equal(finished, false);
    assert.equal(trace.some(event => event.kind === 'native' && event.operation === 'replicate'), false);
    assert.deepEqual(trace.at(-1), { kind: 'stream', stage: 'quiesce-stop' });
  } finally { clearTimeout(timer); await finishing; }
  clean(f);
  assert.ok(trace.some(event => event.kind === 'native' && event.operation === 'replicate' && event.signal === 'SIGKILL'));
  assert.deepEqual(workerFailureTrace(trace), trace);
});

// Post-checkpoint admission must not be described as a storage-accounting failure.
test('replayStreamSeparatesRestoreAdmissionFromTheCompletedCheckpoint', async t => {
  const f = await fixture(t), abort = new AbortController(), trace = [];
  const run = await open(t, { ...f, signal: abort.signal, onDiagnostic: event => {
    trace.push(event);
    if (event.kind === 'stream' && event.stage === 'restore-admission') abort.abort();
  } });
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
  clean(f);
  assert.ok(trace.some(event => event.kind === 'stream-refusal' && event.stage === 'restore-admission'), JSON.stringify(trace));
  const entries = JSON.parse(readFileSync(f.journal.path, 'utf8')).localResources;
  assert.deepEqual(entries.filter(e => e.kind === 'stream-process' && e.state === 'started').map(e => e.operation),
    ['version', 'replicate']);
  assert.deepEqual(workerFailureTrace(trace), trace);
});

// Omitting the measurement callback erases the reason behind quiesce-checkpoint.
test('replayStreamForwardsCheckpointInventoryRefusalThroughWorkerAdmission', { timeout: 10000 }, async t => {
  const f = await fixture(t), trace = [];
  const run = await open(t, { ...f, onDiagnostic: event => {
    trace.push(event);
    if (event.kind === 'native' && event.operation === 'replicate') f.misreportInventory();
  } });
  await upload(f);
  await assert.rejects(run.finish({ expectedSales: 1 }), bad);
  assert.deepEqual(trace.filter(event => event.kind === 'measurement-refusal'),
    [{ kind: 'measurement-refusal', stage: 'checkpoint-inventory' }]);
  assert.deepEqual(workerFailureTrace(trace), trace);
  clean(f);
});

// An independent lost HTTP reply cannot suppress real SQLite validation or owned collection.
for (const fault of ['none', 'sales', 'corrupt', 'integrity', 'restore', 'inventory', 'ownership'])
  test('gappedCheckpointStillReachesRestore_' + fault, { timeout: 10000 }, async t => {
    const f = await fixture(t, ['corrupt', 'integrity', 'restore'].includes(fault) ? fault : 'normal');
    const trace = [], run = await open(t, { ...f, onDiagnostic: event => trace.push(event) });
    const url = JSON.parse(readFileSync(join(f.root, 'native-stream/stream.json'), 'utf8')).dbs[0].replica.endpoint;
    f.cutoffNextRead();
    await assert.rejects(fetch(url + '/' + f.bucket + '/stream.ltx', { headers: {
      'amz-sdk-invocation-id': '11111111-2222-4333-8444-000000000999', 'amz-sdk-request': 'attempt=1; max=1',
    } }), /fetch failed/);
    assert.equal(f.lostReads(), 1, 'discard an actual backend response independently of the writer');
    if (fault === 'inventory') f.misreportInventory();
    else if (fault === 'ownership') {
      const scratch = join(f.root, 'native-stream'); renameSync(scratch, join(f.root, 'saved-stream'));
      mkdirSync(scratch, { mode: 0o700 }); writeFileSync(join(scratch, 'sentinel'), 'keep');
    }
    if (fault === 'none') {
      let result;
      await assert.doesNotReject(async () => { result = await run.finish({ expectedSales: 1 }); },
        'gapped checkpoint must still reach real restore');
      assert.equal(result.stream.status, 'unknown');
      assert.ok(result.stream.gaps.includes('accounting:request-cutoff'));
      assert.equal(result.stream.requests.status, 'unknown');
      assert.deepEqual(result.restored, { sales: 1, integrity: true });
      assert.deepEqual(result.cleanup, { processes: 0, privateRoots: 0 });
      assert.ok(trace.some(event => event.kind === 'stream' && event.stage === 'restore-sales'));
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE|synthetic|127\.0\.0\.1|11111111/);
      assert.deepEqual(await run.closeResources(), { measurementValid: true });
    } else {
      await assert.rejects(run.finish({ expectedSales: fault === 'sales' ? 2 : 1 }), bad);
      if (fault === 'ownership') {
        assert.equal(readFileSync(join(f.root, 'native-stream/sentinel'), 'utf8'), 'keep');
        await assert.rejects(run.closeResources(), bad); return;
      }
      const stage = { sales: 'restore-sales', corrupt: 'restore-integrity', integrity: 'restore-integrity',
        restore: 'restore', inventory: 'quiesce-checkpoint' }[fault];
      assert.ok(trace.some(event => event.kind === 'stream-refusal' && event.stage === stage), JSON.stringify(trace));
      assert.deepEqual(await run.closeResources(), { measurementValid: false });
    }
    clean(f);
  });
