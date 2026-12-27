import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {AsyncLocalStorage} from 'node:async_hooks';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {createHash, createHmac, randomUUID} from 'node:crypto';
import {request} from 'node:https';
import {setTimeout as timerDelay} from 'node:timers/promises';
import {verifierIdentityScope, checkVerifierChild} from '../deploy/test-cloud/test-fixtures/integration-verifier-ownership.mjs';
import {inspectIntegrationAuthorisedRecovery} from '../deploy/test-cloud/test-fixtures/integration-recovery-evidence.mjs';
import {inspectIntegrationContinuousRecovery} from '../deploy/test-cloud/test-fixtures/integration-continuous-recovery-evidence.mjs';
import {rollbackRefusalDiagnostic} from '../deploy/test-cloud/test-fixtures/integration-renewal.mjs';
import {captureIntegrationSource, checkIntegrationSource, measureIntegrationFiles} from '../deploy/test-cloud/test-fixtures/integration-source.mjs';
import {parseCapacityVolumeReadings} from '../deploy/test-cloud/test-fixtures/integration-capacity.mjs';
import {createResourceObservationCollector, readProtectedContainerStates} from '../deploy/test-cloud/test-fixtures/integration-resource-observations.mjs';
import {createTestCloudWithdrawalReceipt} from '../deploy/test-cloud/test-fixtures/integration-withdrawal-receipt.mjs';
import {readIntegrationInventory} from '../deploy/test-cloud/test-fixtures/integration-inventory.mjs';
import {probeIntegrationAssets, integrationAssetSummary} from '../deploy/test-cloud/test-fixtures/integration-asset-probe.mjs';
import {captureWaitronSource} from '../deploy/test-cloud/test-fixtures/integration-waitron-source.mjs';
import {probeWaitronSource} from '../deploy/test-cloud/test-fixtures/integration-waitron-source-probe.mjs';
import {withFixedIntegrationProject} from '../deploy/test-cloud/test-fixtures/integration-fixed-project.mjs';
import {selectIntegrationVerificationTarget} from '../deploy/test-cloud/test-fixtures/integration-verification-target.mjs';
import {checkSnapshotGrantRefusal} from '../deploy/test-cloud/test-fixtures/integration-snapshot-exposure.mjs';
import {mailDateTime} from '../packages/registration/src/mail-dates.ts';
import {servicesOrigin, servicesNamespace, servicesStoreHost} from '../deploy/kubernetes/services.mjs';
import {createP1Budget, measureP1Check, untilRemote} from './p1-observer.mjs';
import {completeCleanup, cleanupTestCloudResources, integrationOwnershipOverride} from './test-cloud-cleanup.mjs';
export {completeCleanup};

const root = fileURLToPath(new URL('../', import.meta.url));
const composeOrigin = 'https://waitron.local:3000', defaultWaitronRevision = '8eed667ab0586a3144ed7911b57cf50fcb3b0766', historicalWaitronRevision = 'ec91a9e34d2daba146f4ee61850ea4136ad5cfb7';
const exitWaitronRevision = '7db730462e733b409cd62cd54a3734eb2075368f';
const digest = /^sha256:[a-f0-9]{64}$/;
const cancellation = new AsyncLocalStorage();
const runSignal = () => cancellation.getStore()?.cleanup ? undefined : cancellation.getStore()?.signal;
const delay = ms => timerDelay(ms, undefined, {signal: runSignal()});

export function parseIntegrationJson(text) {
  try {return JSON.parse(text);} catch {throw Error('integration.invalid_json');}
}

export function requestIntegrationApi({signal, budget, ...options}, body, download, onHeaders) {
  const requestSignal = AbortSignal.any([runSignal(), signal, ...(signal ? [AbortSignal.timeout(5000)] : [])].filter(Boolean));
  const kind = budget && {
    '/api/account/login': 'login',
    '/api/account/signup/request': 'signup-request',
    '/api/account/signup/complete': 'signup-complete',
  }[options.path];
  if (kind) requestSignal.throwIfAborted();
  const recordStatus = kind && budget.attempt(kind, kind === 'login' ? body.email : undefined);
  return new Promise((resolve, reject) => {
    const req = request({...options, signal: requestSignal, method: body === undefined ? 'GET' : 'POST'}, res => {
      recordStatus?.(res.statusCode);
      onHeaders?.(res.statusCode, res.headers);
      if (download && res.statusCode === 200) {
        const chunks = []; let bytes = 0;
        res.on('data', chunk => {bytes += chunk.length; if (bytes > 16 * 1024 * 1024) req.destroy(Error('integration.response_large')); else chunks.push(chunk);});
        res.once('error', reject);
        res.once('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks, bytes)}));
        return;
      }
      let text = '';
      res.on('data', part => {text += part; if (text.length > 65536) req.destroy(Error('integration.response_large'));});
      res.once('error', reject); res.once('end', () => {
        try {resolve({status: res.statusCode, headers: res.headers, body: text ? parseIntegrationJson(text) : null});} catch (error) {reject(error);}
      });
    });
    req.once('error', reject); req.setTimeout(download ? 30_000 : signal ? 5000 : 10000, () => req.destroy(Error('integration.api_timeout')));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const publicSessionCodes = new Set(['session_expired', 'unauthenticated', 'enrollment_required',
  'forbidden', 'rate_limited', 'temporarily_unavailable']);

export function createMeasuredSessionProbe(api, browser) {
  let expiresAt = null;
  const probe = async (signal, activity, record) => {
    const started = performance.now();
    const budget = 5000;
    const probeSignal = AbortSignal.any([runSignal(), signal, AbortSignal.timeout(budget)].filter(Boolean));
    let status = null, node = 'unknown', publicCode = null, receivedAt = 0;
    let firstStatus = null, retryAfter = null, failure = null;
    const path = activity ? '/api/account/session/activity' : '/api/account/session';
    const read = async () => {
      status = null; node = 'unknown'; publicCode = null;
      const atMs = performance.now();
      const attempt = {atMs, durationMs: null, status: null};
      if (!probeSignal.aborted) record?.(attempt);
      try {
        const reply = await api(path, activity ? {} : undefined, browser, undefined, undefined, probeSignal, false, (code, headers) => {
          receivedAt = performance.now();
          status = code;
          const value = headers['x-waitron-test-account-node'];
          if (typeof value === 'string' && value.length <= 253 &&
            value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) node = value;
        });
        status = reply.status;
        if (publicSessionCodes.has(reply.body?.error)) publicCode = reply.body.error;
        return reply;
      } finally {
        attempt.status = status;
        attempt.durationMs = performance.now() - atMs;
      }
    };
    try {
      let reply = await read();
      if (!activity && reply.status === 503 && reply.body?.error === 'temporarily_unavailable') {
        const header = reply.headers?.['retry-after'] ?? '';
        const seconds = /^\d+$/.test(header);
        const retryDate = Date.parse(header), serverDate = Date.parse(reply.headers?.date ?? '');
        const delayMs = seconds ? Number(header) * 1000 : retryDate - (Number.isFinite(serverDate) ? serverDate : Date.now());
        const now = performance.now();
        const wait = Math.ceil(delayMs - (now - receivedAt));
        if (wait > 0 && now + wait < started + budget) {
          await timerDelay(wait, undefined, {signal: probeSignal});
          assert.ok(performance.now() < started + budget, 'p1.session_timeout');
          firstStatus = reply.status;
          retryAfter = seconds ? String(Number(header)) : new Date(retryDate).toUTCString();
          reply = await read();
        }
      }
      assert.ok(performance.now() < started + budget, 'p1.session_timeout');
      assert.equal(status, 200, activity ? 'p1.session_activity' : 'p1.session');
      const deadline = reply.body?.expiresAt;
      const timestamp = typeof deadline === 'string' ? Date.parse(deadline) : NaN;
      const reported = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
      if (activity) assert.ok(reported, 'p1.session_deadline');
      if (firstStatus) assert.ok(reported && (!expiresAt || reported === expiresAt), 'p1.session_deadline');
      expiresAt = reported ?? expiresAt;
      return {status, expiresAt: reported};
    } catch (error) {
      const code = error?.code;
      failure = 'Error';
      if (code === 'ABORT_ERR') failure = error.cause?.name === 'TimeoutError' ? 'ETIMEDOUT' : 'AbortError';
      else if (error?.message === 'integration.api_timeout') failure = 'ETIMEDOUT';
      else if (error instanceof assert.AssertionError) failure = 'AssertionError';
      else if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code)) failure = code;
      throw error;
    } finally {
      if (failure || firstStatus) {
        const elapsedMs = Math.round(performance.now() - started);
        process.stderr.write('D621 session probe ' + JSON.stringify({at: Date.now(), elapsedMs, status, node,
          expiresAt, code: publicCode, error: failure, ...(firstStatus && {firstStatus, retryAfter})}) + '\n');
      }
    }
  };
  const session = (signal, _fresh, record) => probe(signal, false, record);
  session.activity = signal => probe(signal, true);
  return session;
}


export function streamCommandDiagnostic(text) {
  const names=['shape','venueId','installationId','sourceNodeId','streamId','generation','recoverableAt','observation','identity',
    'nativeStreaming','signedPointerVerified','retainedSnapshotUnchanged','noSupersession','noActivation','observer','snapshot'];
  const found=/integration\.stream_([A-Za-z0-9_]+)/.exec(text)?.[1];
  return names.includes(found) ? ':integration.stream_'+found : '';
}

export function streamStartCommandDiagnostic(text, code, signal) {
  const names = ['ERR_ASSERTION', 'ENOENT', 'EACCES', 'EROFS', 'ERR_MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED',
    'SQLITE_ERROR', 'ECONNREFUSED', 'ETIMEDOUT', 'integration.fixture_refused', 'integration.refusal_timeout',
    'integration.local_login', 'integration.local_fresh_sign_in', 'integration.local_start', 'TimeoutError',
    'cloud.unavailable', 'cloud.state_invalid', 'cloud.failed', 'cloud.request_invalid', 'cloud.request_unavailable',
    'cloud.not_primary', 'cloud.not_configured', 'cloud.binding_conflict', 'cloud.busy', 'authorization.not_permitted'];
  const found = names.filter(name => text.includes(name));
  const status = /integration\.local_start:http=([1-5]\d{2})\b/.exec(text)?.[1];
  return ':exit=' + code + ':signal=' + (signal ?? 'none') + ':stderr=' + (found.join(',') || 'redacted') + (status ? ':http=' + status : '');
}

// Docker failures expose fixed phases; successful structured replies still require private parsing.
function command(args, input = '', phase = args[0], env = {}) {
  const signal = runSignal();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, {cwd: root, env: {...process.env, ...env}, stdio: ['pipe', 'pipe', 'pipe']});
    let output = '', diagnostic = '', diagnosticSize = 0, size = 0, invalid = false;
    const timer = setTimeout(() => {invalid = true; child.kill('SIGKILL');}, 120000);
    const stop = () => {invalid = true; child.kill('SIGTERM');};
    signal?.addEventListener('abort', stop, {once: true});
    child.stdout.on('data', part => {size += part.length; if (size > 2 * 1024 * 1024) stop(); else output += part;});
    child.stderr.on('data', part => {size += part.length; diagnosticSize += part.length; if (size > 2 * 1024 * 1024) stop(); else if (phase === 'client-diagnostics') output += part; else if (phase === 'client-paid-remote' || phase === 'verification-target-read') diagnostic=(diagnostic+part).slice(-8192); else if (phase === 'snapshot-inspect-stream' || phase === 'client-rollback-refresh' || phase === 'client-build' || phase === 'client-stream-start' || phase === 'client-start') diagnostic=(diagnostic+part).slice(-4096);});
    child.stdin.on('error', () => {});
    child.once('error', () => {invalid = true;});
    child.once('close', (code, childSignal) => {
      clearTimeout(timer); signal?.removeEventListener('abort', stop);
      if (invalid || code !== 0) {
        const error = new Error('integration.command_failed:' + phase + streamCommandDiagnostic(diagnostic) + (phase === 'client-stream-start' || phase === 'client-start' ? streamStartCommandDiagnostic(diagnostic, code, childSignal) : '') + (phase === 'client-rollback-refresh' ? rollbackRefusalDiagnostic(diagnostic) : '') + (phase === 'client-build' && /legacy builder/i.test(diagnostic) && /buildx/i.test(diagnostic) ? ':integration.client_build_used_legacy_builder' : ''));
        // These fixture phases use synthetic venues or verifier metadata; retain stderr without command input or stdout.
        if (phase === 'client-paid-remote' || phase === 'verification-target-read') error.diagnostic = {phase, exitCode: code, signal: childSignal,
          stderr: diagnostic, stderrTruncated: diagnosticSize > 8192};
        reject(error);
      }
      else resolve(output.trim());
    });
    child.stdin.end(input);
  });
}
export {command as integrationCommand};
const lines = text => text.split(/\s+/).filter(Boolean);

export async function runTestCloudCombined({image, waitronImage, protectedContainerIds = [], waitronCheckout} = {}) {
  const receipt = await runTestCloudClients({image, waitronImage, protectedContainerIds, waitronCheckout,
    paidContinuousRecovery: true, freeRemote: true, paidRemote: true,
    measureCapacity: true, measureIntegration: true, schemaRollback: true, sourceProvenance: true});
  receipt.withdrawal = createTestCloudWithdrawalReceipt(receipt);
  return receipt;
}

export async function runTestCloudFixedProject({image, waitronImage, protectedContainerIds = [], waitronCheckout} = {}) {
  const receipt = await runTestCloudClients({image, waitronImage, protectedContainerIds, waitronCheckout,
    fixedProject: true, paidContinuousRecovery: true, freeRemote: true, paidRemote: true,
    measureCapacity: true, measureIntegration: true, schemaRollback: true, sourceProvenance: true});
  receipt.withdrawal = createTestCloudWithdrawalReceipt(receipt);
  return receipt;
}

export async function runTestCloudPairedExpiry({image, waitronImage, protectedContainerIds = [], waitronCheckout} = {}) {
  const receipt = await runTestCloudClients({image, waitronImage, protectedContainerIds, waitronCheckout,
    paidContinuousRecovery: true, freeRemote: true, paidRemote: true,
    measureCapacity: true, measureIntegration: true, schemaRollback: true, sourceProvenance: true, pairedExpiry: true});
  receipt.withdrawal = createTestCloudWithdrawalReceipt(receipt);
  return receipt;
}

export async function runTestCloudFixedPairedExpiry({image, waitronImage, protectedContainerIds = [], waitronCheckout} = {}) {
  const receipt = await runTestCloudClients({image, waitronImage, protectedContainerIds, waitronCheckout,
    fixedProject: true, paidContinuousRecovery: true, freeRemote: true, paidRemote: true,
    measureCapacity: true, measureIntegration: true, schemaRollback: true, sourceProvenance: true, pairedExpiry: true});
  receipt.withdrawal = createTestCloudWithdrawalReceipt(receipt);
  return receipt;
}

export function checkProtectedContainers(before, after, ids) {
  for (const id of ids) {
    const row = before.find(value => value.startsWith(id + ' '));
    assert.ok(row, 'integration.protected_container_missing');
    assert.ok(after.includes(row), 'integration.protected_container_changed');
  }
  return true;
}

export function assertAmazonBinding(target, phases = ['before', 'after']) {
  assert.ok(target?.type === 'amazon' && /^d618-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(target.cluster) &&
    target.context === target.cluster && phases.includes(target.phase) && target.address === '10.77.0.1' &&
    Array.isArray(target.instances) && target.instances.length === 3 && new Set(target.instances).size === 3 &&
    target.instances.every(id => /^i-[a-f0-9]{17}$/.test(id)) &&
    JSON.stringify(target.nodes) === JSON.stringify(['-control-plane', '-worker', '-worker2'].map(suffix => target.cluster + suffix)),
    'kubernetes.amazon_binding');
}

export function readSignupToken(text, origin) {
  const prefix = origin + '/signup#';
  const link = text.split(/\s+/).find(value => value.startsWith(prefix));
  const token = new URLSearchParams(link?.slice(prefix.length)).get('token');
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(token ?? ''), 'integration.signup_mail');
  return token;
}

export function authenticatorCode(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  assert.ok(/^[A-Z2-7]+$/.test(secret), 'integration.authenticator_secret');
  const bits = [...secret].map(letter => alphabet.indexOf(letter).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}

const sessionCookies = reply => reply.headers['set-cookie'].map(value => value.split(';')[0]).join('; ');
export function browserSession(reply) {
  const cookie = sessionCookies(reply);
  const csrf = /__Host-cloud_csrf=([^;]+)/.exec(cookie)?.[1];
  assert.ok(csrf, 'integration.session_csrf');
  return {cookie, 'x-csrf-token': csrf};
}

async function completeServicesConnectionProof({api, mailbox, readMail, email, password, login}) {
  const browser = browserSession(login);
  const seen = new Set((await mailbox()).messages?.map(message => message.ID));
  const challenge = await api('/api/account/action-proof/email', {}, browser);
  assert.equal(challenge.status, 200, 'integration.action_proof_requested');
  const message = await readMail(email, seen);
  const code = /^\d{6}$/m.exec(message.Text)?.[0];
  assert.ok(code, 'integration.action_proof_email');
  const proof = await api('/api/account/action-proof/email/verify', {challengeToken: challenge.body.challengeToken, code}, browser);
  assert.equal(proof.status, 204, 'integration.action_proof_verified');

  const begun = await api('/api/account/authenticator/begin', {}, browser);
  assert.equal(begun.status, 200, 'integration.authenticator_begin');
  const {pendingToken, secret} = begun.body;
  const activated = await api('/api/account/authenticator/activate', {pendingToken, code: authenticatorCode(secret)}, browser);
  assert.equal(activated.status, 200, 'integration.authenticator_activated');
  const [signInCode, actionCode] = activated.body.recoveryCodes;
  assert.ok(signInCode && actionCode, 'integration.authenticator_recovery_codes');

  const relogin = await api('/api/account/login', {email, password});
  assert.equal(relogin.status, 202, 'integration.authenticator_required');
  assert.equal(relogin.body.factorRequired, true, 'integration.authenticator_required');
  const confirmed = await api('/api/account/login/factor', {challengeToken: relogin.body.challengeToken,
    proof: {kind: 'recovery', code: signInCode}});
  assert.equal(confirmed.status, 200, 'integration.authenticator_sign_in');
  const enrolledBrowser = browserSession(confirmed);
  const authorised = await api('/api/account/action-proof/factor', {kind: 'recovery', code: actionCode}, enrolledBrowser);
  assert.equal(authorised.status, 204, 'integration.connection_proof');
  return enrolledBrowser;
}

export async function showExitFile(page, pointId, older) {
  const file = page.locator(`[data-point="${pointId}"]`);
  await file.waitFor({state: 'attached'});
  assert.equal(await file.isVisible(), !older, 'integration.exit_file_place');
  if (!older) return {file, olderBackupsPressed: false};
  await page.getByRole('button', {name: 'Older backups', exact: true}).first().click();
  await file.waitFor({state: 'visible'});
  return {file, olderBackupsPressed: true};
}

async function saveExitFile({origin, port, session, pointId, rangeSize, archive = false, masterKeyName, older = false}) {
  const {chromium} = createRequire(new URL('../apps/portal/package.json', import.meta.url))('playwright');
  const {hostname} = new URL(origin);
  const browser = await chromium.launch({args: [`--host-resolver-rules=MAP ${hostname} 127.0.0.1:${port}`, '--no-proxy-server']});
  try {
    // This disposable proxy uses a private test CA already checked by the HTTPS client.
    const context = await browser.newContext({locale: 'en', ignoreHTTPSErrors: true});
    await context.addCookies(session.cookie.split('; ').map(cookie => {
      const index = cookie.indexOf('=');
      const name = cookie.slice(0, index);
      return {url: origin, name, value: cookie.slice(index + 1), secure: true, httpOnly: name === '__Host-cloud_session'};
    }));
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const response = await page.goto(origin + '/account/venues');
    assert.equal(response.status(), 200, 'integration.exit_portal');
    const {file, olderBackupsPressed} = await showExitFile(page, pointId, older);
    const requests = new Map();
    if (archive || rangeSize) {
      page.on('request', request => {
        const route = new URL(request.url()).pathname;
        if (archive ? /^\/api\/account\/backups\/(export|download)/.test(route) : route.startsWith('/api/account/backups/download-range/'))
          requests.set(request, {route: route.split('/').at(-1), at: performance.now()});
      });
      page.on('response', response => {
        const record = requests.get(response.request());
        if (record) Object.assign(record, {status: response.status(), responseAt: performance.now(), length: Number(response.headers()['content-length'])});
      });
    }
    const clickedAt = performance.now();
    const [download] = await Promise.all([page.waitForEvent('download', {timeout: archive ? 90_000 : 60_000}),
      file.locator(archive ? '[data-download="download"]' : '[data-download="download-database"]').click()]);
    const downloadMs = performance.now() - clickedAt;
    const stamp = archive && new Date(archive.capturedAt).toISOString().replace(/[-:]/g, '').slice(0, 15);
    assert.equal(download.suggestedFilename(), archive
      ? `waitron-${stamp}Z-${archive.sourceNodeId}-${pointId}.backup.enc` : `waitron-backup-${pointId}.venue.db`);
    let rangeTransfer;
    if (!archive && rangeSize) {
      const trace = [...requests.values()];
      const stage = trace[0], release = trace.at(-1), replies = trace.slice(1, -1);
      assert.deepEqual([stage?.route, stage?.status, release?.route, release?.status], ['start', 200, 'release', 204]);
      assert.deepEqual(replies.map(reply => [reply.route, reply.status]),
        Array.from({length: Math.ceil(rangeSize / (4 * 1024 ** 2))}, () => ['read', 206]));
      // The worker sends the next request after consuming the previous body. A terminated worker may drop Playwright's completion event.
      rangeTransfer = {stageMs: stage.responseAt - stage.at,
        longestReplyMs: Math.max(...replies.map((reply, index) => (trace[index + 2].at - reply.at))),
        transferMs: release.responseAt - clickedAt, downloadMs};
    }
    const filename = await download.path();
    if (archive) {
      await page.getByText(masterKeyName,{exact:true}).waitFor();
      const [checksum] = await Promise.all([page.waitForEvent('download'),
        file.locator('[data-download="download-manifest"]').click()]);
      assert.equal(checksum.suggestedFilename(), `waitron-backup-${pointId}.manifest.json`);
      const [reply] = requests.values();
      const exportTransfer = {requests: [...requests].map(([req, row]) => [req.method(), row.route, row.status]),
        firstByteMs: reply.responseAt - reply.at, contentLength: reply.length};
      return {bytes: await readFile(filename), manifest: parseIntegrationJson(await readFile(await checksum.path(),'utf8')), exportTransfer, olderBackupsPressed};
    }
    const {DatabaseSync} = await import('node:sqlite');
    const database = new DatabaseSync(filename, {readOnly: true});
    try {
      const [{integrity_check: sqliteIntegrity}] = database.prepare('PRAGMA integrity_check').all();
      const bytes = await readFile(filename);
      return {sqliteIntegrity, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), olderBackupsPressed, ...(rangeTransfer && {rangeTransfer})};
    } finally { database.close(); }
  } finally { await browser.close(); }
}

async function proveExitDownload({api, browser, request, directory, openSaved, masterKeyId, masterKeyName, online, origin, port, ranged = false}) {
  const {venueId, pointId, archive} = request;
  const body = {venueId, pointId};
  const archivePath = join(directory, 'exit.backup.enc'), keyPath = join(directory, 'exit.key');
  const manifestPath = join(directory, 'exit.manifest.json');
  const browserFile = {origin, port, session: browser, pointId, rangeSize: ranged ? archive.bytes : undefined};
  const archiveSave = await saveExitFile({...browserFile, archive: request, masterKeyName});
  if (ranged) assert.equal((await api('/api/account/backups/download', body, browser)).status, 413);
  for (const [path, saveTo, type] of [
    ...(ranged ? [] : [['download', archivePath, 'application/octet-stream']]), ['download-key', keyPath, 'text/plain; charset=utf-8'],
    ['download-manifest', manifestPath, 'application/json'],
  ]) {
    const response = await api('/api/account/backups/' + path, body, browser);
    assert.equal(response.status, 200, 'integration.exit_' + path);
    assert.equal(response.headers['content-type'], type);
    assert.equal(response.headers['cache-control'], 'no-store');
    await writeFile(saveTo, response.body, {mode: 0o600});
  }
  const cloudKey = (await readFile(keyPath, 'utf8')).trim();
  if (!ranged) {
    const source = await readFile(archivePath);
    assert.equal(createHash('sha256').update(source).digest('hex'), archive.sha256, 'integration.exit_stored_digest');
    assert.equal(source.length, archive.bytes);
  }
  assert.deepEqual(parseIntegrationJson(await readFile(manifestPath, 'utf8')), {
    archiveManifestVersion: archive.manifestVersion, capturedAt: request.capturedAt, archiveSha256: archive.sha256, laterChanges: 'unknown',
  });
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(cloudKey), 'integration.exit_cloud_key');
  const sha256 = createHash('sha256').update(archiveSave.bytes).digest('hex');
  const opened = await openSaved(archiveSave.bytes, cloudKey);
  assert.equal(opened.sourceSha256, archive.sha256);
  assert.equal(opened.savedSha256, sha256);
  assert.equal(opened.masterKeyId, masterKeyId);
  assert.equal(archiveSave.manifest.archiveVersion, 2);
  assert.equal(archiveSave.manifest.archiveSha256, sha256);
  assert.equal(archiveSave.manifest.capturedAt, request.capturedAt);
  assert.equal(archiveSave.manifest.masterKeyId, masterKeyId);
  const database = await saveExitFile(browserFile);
  assert.equal(database.sha256, opened.databaseSha256, 'integration.exit_browser_matches_verified_database');
  await online();
  return {sha256, bytes: archiveSave.bytes.length, archiveVersion: 2, masterKeyId, sourceSha256: opened.sourceSha256,
    offline: true, boxOnline: true, database, exportTransfer: archiveSave.exportTransfer};
}

export async function captureInboxWitness(readInbox, signal) {
  const id = (await readInbox('messages', signal)).messages?.[0]?.ID;
  assert.ok(typeof id === 'string' && id.length, 'integration.inbox_witness_missing');
  return async limit => {
    const message = await readInbox('message/' + encodeURIComponent(id), limit);
    assert.equal(message.ID, id, 'integration.inbox_witness_changed');
    return true;
  };
}

export async function readOutsideSignupMail(readMail, recipient, origin, signal, recordWorker = false) {
  const message = await untilRemote(limit => readMail(recipient, new Set(), limit), 90_000, signal, 'outside_signup_mail');
  const token = readSignupToken(message.Text, origin);
  if (!recordWorker) return token;
  assert.ok(message.Username, 'integration.outside_mail_worker');
  return {token, worker: message.Username};
}

export function createOutsideSignupProbe({api, readMail, recipient, origin, password}) {
  let confirmation, completionUnanswered = false;
  return async signal => {
    if (!confirmation) {
      const requested = await api('/api/account/signup/request', {email: recipient}, {}, undefined, undefined, signal);
      assert.equal(requested.status, 202, 'integration.fault_mail_request');
      confirmation = await readOutsideSignupMail(readMail, recipient, origin, signal, true);
    }
    // The one-use link also protects the daily account allowance if the reply is lost after commit.
    const {token, worker} = confirmation;
    const completed = await api('/api/account/signup/complete', {token, password}, {}, undefined, undefined, signal)
      .catch(error => {completionUnanswered = true; throw error;});
    if (completionUnanswered && completed.status === 400 && completed.body?.error === 'link_unavailable') {
      const failure = 'integration.fault_signup_unacknowledged';
      process.stderr.write(failure + '\n');
      throw Error(failure);
    }
    assert.equal(completed.status, 201, 'integration.fault_signup_complete');
    return {worker};
  };
}

export async function readOutsideRetainedBackup(read, signal) {
  signal.throwIfAborted();
  try {return await read();}
  catch (error) {
    if (!/^\s*Error: (?:backup\.cancelled|Connection terminated due to connection timeout)\s*$/m.test(error.message)) throw error;
    signal.throwIfAborted();
    process.stderr.write('Outside rehearsal retained backup inspection timed out, retrying once\n');
    return read();
  }
}

export async function measureOutsideRetainedState({original, inspect, routeWitness}, signal) {
  const [{storage, keys}, route] = await Promise.all([
    readOutsideRetainedBackup(() => inspect(original, 'inspect-machine-stop-snapshot'), signal), routeWitness(signal),
  ]);
  return {storage, keys, route};
}

export async function prepareInterruptedBackup({capture, startHeld, inspectClaim, verify}, node, signal) {
  const point = await capture();
  const held = await startHeld(point, node, signal);
  const original = await inspectClaim(point, signal);
  const first = original?.attempts?.find(row => row.claimId === held.claimId && row.scope === held.scope);
  assert.ok(held.node === node && first && original.claimId === first.claimId && original.status === 'running' &&
    original.verification === 'pending' && original.nowMs < first.cutoffMs, 'integration.worker_claim_original');
  return async signal => {
    await untilRemote(async limit => {
      const row = await inspectClaim(point, limit);
      return row?.claimId === original.claimId && row.status === 'running' && row.verification === 'pending' &&
        row.leaseMs === original.leaseMs && row.nowMs >= row.leaseMs;
    }, 390_000, signal, 'worker_claim_expiry');
    const {node: replacementNode, restore} = await verify(point, signal);
    const recovered = await inspectClaim(point, signal);
    const next = recovered?.attempts?.find(row => row.id === restore.attemptId && row.scope === restore.controllerScope);
    assert.ok(next && recovered.jobId === original.jobId && next.claimId !== original.claimId &&
      replacementNode && replacementNode !== node, 'integration.worker_claim_replacement');
    return {node, replacementNode, jobId: original.jobId, replacementJobId: recovered.jobId,
      pointId: point.pointId, sha256: point.sha256, claimId: original.claimId, replacementClaimId: next.claimId,
      claimedMs: original.leaseMs - 360_000, expiresMs: original.leaseMs, reclaimedMs: next.createdMs, restore};
  };
}

export async function measureOutsideBackup({original, capture, verify, inspect}, signal, stopped) {
  let evidence = original.workerVerification;
  if (stopped) {
    const point = await capture();
    assert.notEqual(point.pointId, original.pointId, 'integration.fault_backup_not_new');
    evidence = await verify(point);
  }
  const saved = await readOutsideRetainedBackup(() => inspect(original), signal);
  assert.deepEqual(saved, {retainedSnapshotUnchanged: true}, 'integration.fault_snapshot_changed');
  return {...evidence, retained: true};
}

export function checkSignedBackupReservations(replies) {
  assert.ok(replies[0]?.status === 200 && replies[0].uploadMethod === 'signed-put', 'integration.signed_backup_first_reserve');
  assert.ok(replies.every(reply => reply.status !== 200 || reply.uploadMethod === 'signed-put'), 'integration.signed_backup_unsigned_reserve');
  const reserve503s = replies.filter(reply => reply.status === 503).length;
  assert.equal(reserve503s, 0, 'integration.signed_backup_reserve_503');
  return {uploadMethod: 'signed-put', reserves: replies.length, reserve503s};
}

export async function measureOutsideColdBackup({original, capture, verify, inspect, recordFailures = false}, signal) {
  const failures = recordFailures ? [] : undefined;
  const retainedPointId = await measureP1Check(failures, signal, 'integration.cold_backup_retained', async () => {
    assert.deepEqual(await readOutsideRetainedBackup(() => inspect(original), signal), {retainedSnapshotUnchanged: true},
      'integration.cold_backup_retained');
    return original.pointId;
  });
  const restored = await measureP1Check(failures, signal, 'integration.cold_backup_restore', async () => {
    const point = await capture();
    assert.notEqual(point.pointId, original.pointId, 'integration.cold_backup_not_new');
    const evidence = await verify(point);
    assert.ok(evidence.status === 'passed' && evidence.childAbsent && evidence.attemptId &&
      evidence.attemptId !== original.workerVerification.attemptId, 'integration.cold_backup_restore');
    return {...evidence, pointId: point.pointId};
  });
  return {...restored, ...(retainedPointId && {retainedPointId}), ...(failures && {failures})};
}

export async function runTestCloudClients(options = {}) {
  assert.ok(!options.paidExitDownload || (options.paidVerification && !options.kubernetes), 'integration.exit_download_scope');
  const waitronTunnelImage = options.waitronTunnelImage ??
    (options.stockholmGatewayMachineLoss ? process.env.TEST_CLOUD_INTEGRATION_WAITRON_TUNNEL_IMAGE : undefined);
  if (waitronTunnelImage !== undefined) {
    assert.ok(options.stockholmRemote === true && options.stockholmGatewayMachineLoss === true, 'integration.waitron_tunnel_scope');
    assert.ok(typeof waitronTunnelImage === 'string' && digest.test(waitronTunnelImage), 'integration.waitron_tunnel_image');
    options = {...options, waitronTunnelImage};
  }
  assert.ok(!options.stockholmGatewayMachineLoss || options.stockholmRemote === true, 'integration.stockholm_machine_loss_scope');
  if (options.services || options.stockholmRemote || options.stockholmBaseline) {
    assert.ok(!options.stockholmGatewayMachineLoss || typeof options.kubernetes?.stockholmRemote?.machineLoss === 'function',
      'integration.stockholm_machine_loss_binding');
    const k = options.kubernetes, remote = options.stockholmRemote, baseline = options.stockholmBaseline;
    const mode = baseline ? 'stockholm_baseline' : remote ? 'stockholm_remote' : 'services';
    assert.ok(baseline || (!k?.stopServices && !k?.restartServices), 'integration.services_binding');
    assert.ok(!['paidSnapshot', 'paidRecovery', 'paidAuthorisedRecovery', 'paidStream', 'paidContinuousRecovery',
      'freeRemote', 'paidRemote', 'cloudRollback', 'measureCapacity', 'measureIntegration',
      'schemaRollback', 'pairedExpiry', 'fixedProject'].some(key => options[key]) && !(remote && (options.services || options.paidVerification)) &&
      !(baseline && (remote || options.services || options.paidVerification)), 'integration.' + mode + '_scope');
    if (baseline && k?.amazon) assertAmazonBinding(k.amazon, ['baseline']);
    const ownedCluster = baseline && k?.amazon ? k.amazon.cluster === k.cluster : /^d621-[a-f0-9]{32}$/.test(k?.cluster ?? '');
    const accountRoute = baseline ? /^172\.30\.250\.\d{1,3}$/.test(k?.proxyIp ?? '') &&
      k.proxyIp === k.stockholmRemote?.gatewayIp && k.port === 3000 && Number.isInteger(k.mailPort) && k.mailPort > 0 && k.mailPort <= 65535 &&
      (!k.stopServices || typeof k.stopServices === 'function' && (!k.amazon || k.amazon.measuredStops === true)) &&
      (!k.restartServices || typeof k.restartServices === 'function' && typeof k.stopServices === 'function') :
      /^172\.30\.250\.\d{1,3}$/.test(k?.proxyIp ?? '') && Number.isInteger(k.port) && Number.isInteger(k.mailPort);
    const verifier = ['start', 'identity', 'docker', 'running', 'stop', 'exitCode']
      .every(name => typeof k?.verifier?.[name] === 'function');
    const serviceRoles = baseline ? verifier && typeof k?.stockholmRemote?.peerTraffic === 'function' :
      remote ? typeof k?.stockholmRemote?.handover === 'function' && typeof k.stockholmRemote.projected === 'function' && !k.verifier :
        !k?.stockholmRemote && verifier;
    assert.ok(ownedCluster && accountRoute && serviceRoles && k.network === k.cluster && (baseline || !k.amazon) &&
      k.namespace === servicesNamespace && k.account === 'kube-account' && !k.remote &&
      typeof k.ca === 'string' && typeof k.mailAuthorization === 'string' &&
      typeof k.storeCa === 'string' && typeof k.exec === 'function', 'integration.' + mode + '_binding');
    options = {...options, services: true, paidVerification: !remote};
  } else if (options.kubernetes) {
    const k = options.kubernetes;
    if (k.amazon) assertAmazonBinding(k.amazon);
    const ownedTarget = k.amazon ? k.cluster === k.amazon.cluster && k.network === k.amazon.cluster : /^d620-[a-f0-9-]+$/.test(k.cluster) && k.network === 'kind';
    assert.ok(ownedTarget && k.namespace === 'default' && k.account === 'kube-account' &&
      ['account', 'ca', 'network', 'proxyIp'].every(key => typeof k[key] === 'string' && k[key].length > 0) &&
      Number.isInteger(k.port) && Number.isInteger(k.mailPort) && typeof k.exec === 'function' &&
      typeof k.remote?.worker === 'function', 'integration.kubernetes_binding');
    assert.ok(!options.paidSnapshot && !options.paidRecovery && !options.paidAuthorisedRecovery && !options.paidStream && !options.paidContinuousRecovery &&
      !options.measureCapacity && !options.measureIntegration && !options.cloudRollback && !options.schemaRollback &&
      !options.fixedProject && !options.pairedExpiry, 'integration.kubernetes_scope');
    if (k.amazon?.observer || k.observe) assert.ok(options.paidVerification && options.paidRemote && typeof k.observe === 'function', 'integration.observer_binding');
    if (options.paidVerification) assert.ok(['start', 'identity', 'docker', 'running', 'stop', 'exitCode']
      .every(name => typeof k.verifier?.[name] === 'function'), 'integration.kubernetes_binding');
  }
  if (!digest.test(options.image) || !digest.test(options.waitronImage)) throw Error('integration.image_invalid');
  const revision = options.services ? options.verificationTarget?.runtime?.revision ?? '' :
    process.env.TEST_CLOUD_INTEGRATION_WAITRON_REVISION ?? (options.paidExitDownload ? exitWaitronRevision : defaultWaitronRevision);
  assert.match(revision, /^[a-f0-9]{40}$/, 'integration.waitron_revision_invalid');
  if (options.paidExitDownload) assert.equal(revision, exitWaitronRevision, 'integration.exit_waitron_revision');
  const stop = new AbortController(), shutdown = () => stop.abort(Error('integration.cancelled'));
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  try {
    return await cancellation.run({signal: AbortSignal.any([stop.signal, options.kubernetes?.signal].filter(Boolean))}, async () => {
      try {
        const checkout = options.waitronCheckout ?? process.env.TEST_CLOUD_INTEGRATION_WAITRON_CHECKOUT;
        if (options.sourceProvenance) assert.ok(typeof checkout === 'string' && checkout.length > 0, 'integration.waitron_checkout_required');
        const waitronSource = options.sourceProvenance ? await captureWaitronSource(checkout, revision) : undefined;
        stop.signal.throwIfAborted();
        const result = options.fixedProject ? await withFixedIntegrationProject({docker: command,
          run: project => runClients({...options, revision}, project, waitronSource)}) : await runClients({...options, revision}, undefined, waitronSource);
        stop.signal.throwIfAborted();
        return result;
      } catch (error) {
        if (stop.signal.aborted && error.name === 'AbortError') throw stop.signal.reason;
        throw error;
      }
    });
  } finally {process.removeListener('SIGINT', shutdown); process.removeListener('SIGTERM', shutdown);}
}

async function runClients({image, waitronImage, revision, verificationTarget, protectedContainerIds = [], waitronCheckout = process.env.TEST_CLOUD_INTEGRATION_WAITRON_CHECKOUT, paidSnapshot = false, paidVerification = false, paidExitDownload = false, ordinaryChecker = false, paidRecovery = false, paidAuthorisedRecovery = false, paidStream = false, paidContinuousRecovery = false, freeRemote = false, paidRemote = false, cloudRollback = false, measureCapacity = false, measureIntegration = false, schemaRollback = false, sourceProvenance = false, pairedExpiry = false, services = false, stockholmBaseline = false, stockholmGatewayMachineLoss = false, waitronTunnelImage, kubernetes}, fixedProject, waitronSource) {
  const origin = services ? servicesOrigin : composeOrigin;
  const {host: cloudHost, hostname: cloudHostname} = new URL(origin);
  measureCapacity ||= measureIntegration;
  paidStream ||= paidContinuousRecovery;
  paidAuthorisedRecovery ||= paidStream;
  paidRecovery ||= paidAuthorisedRecovery;
  const verifierImage = kubernetes?.verifierImage ?? waitronImage;
  if (!digest.test(image) || !digest.test(waitronImage) || !digest.test(verifierImage)) throw Error('integration.image_invalid');
  if (sourceProvenance) assert.ok(typeof waitronCheckout === 'string' && waitronCheckout.length > 0, 'integration.waitron_checkout_required');
  const source = sourceProvenance ? await captureIntegrationSource(root) : undefined;
  const runId = randomUUID(), project = fixedProject ?? 'waitron-cloud-test-integration-' + runId.slice(0, 8);
  let cleanupCheckpoint;
  const docker = async (args, input = '', phase, signal) => {
    try {
      if (kubernetes && args[0] === 'exec' && ['kube-account', 'kube-gateway'].includes(args[args[1] === '-i' ? 2 : 1])) {
        const offset = args[1] === '-i' ? 2 : 1;
        return kubernetes.exec(args[offset].slice(5), args.slice(offset + 1), input, AbortSignal.any([runSignal(), signal].filter(Boolean)));
      }
      const creating = ['volume', 'network'].includes(args[0]) && args[1] === 'create';
      if (creating) args = [...args.slice(0, 2), '--label', 'cloud.integration.owner=' + runId, ...args.slice(2)];
      const result = await command(args, input, phase, {TEST_CLOUD_IMAGE: image});
      if (creating) {
        const [row] = parseIntegrationJson(await command([args[0], 'inspect', result], '', 'created-resource-owner'));
        assert.equal(row.Labels['cloud.integration.owner'], runId, 'integration.resource_not_created');
        record(args[0], result);
      }
      return result;
    }
    finally {if (cleanupCheckpoint) await cleanupCheckpoint();}
  };
  const inventory = () => readIntegrationInventory({docker, protectedIds: protectedContainerIds});
  let exitScratch;
  if (paidExitDownload || ordinaryChecker) {
    const volume = process.env.TEST_CLOUD_EXIT_VERIFIER_VOLUME ?? '', stage = process.env.TEST_CLOUD_EXIT_STAGE ?? '';
    const accountStage = process.env.TEST_CLOUD_EXIT_ACCOUNT_STAGE ?? '';
    assert.match(volume, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,63}$/, 'integration.exit_scratch_volume');
    const [info] = parseIntegrationJson(await docker(['volume', 'inspect', volume]));
    const path = info.Options?.device ?? '';
    assert.equal(info.Labels?.['cloud.backup-verifier.scratch'], 'waitron-cloud-test-backup', 'integration.exit_scratch_owner');
    for (const directory of ordinaryChecker ? [path, stage] : [path, stage, accountStage]) assert.match(directory, /^\/[\w./-]+$/, 'integration.exit_scratch_path');
    assert.equal(new Set([path, stage, accountStage]).size, 3, 'integration.exit_scratch_shared');
    exitScratch = {volume, path, stage, accountStage};
    if (ordinaryChecker) {
      assert.equal(revision, exitWaitronRevision);
      const small = process.env.TEST_CLOUD_SMALL_VERIFIER_VOLUME;
      assert.match(small ?? '', /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,63}$/);
      const [disk] = parseIntegrationJson(await docker(['volume', 'inspect', small]));
      assert.equal(disk.Labels?.['cloud.backup-verifier.scratch'], 'waitron-cloud-test-backup');
      assert.match(disk.Options.device, /^\/[\w./-]+$/);
      exitScratch.control = ['--env', 'CLOUD_INTEGRATION_SMALL_VOLUME=' + small,
        '--mount', `type=bind,src=${disk.Options.device},dst=${disk.Options.device}`];
    }
  }
  // Initial inventory can refuse before owned cleanup begins, so allocate no host scratch yet.
  const before = await inventory();
  checkProtectedContainers(before, before, protectedContainerIds);
  const directory = await mkdtemp(join(tmpdir(), 'cloud-integration-run-'));
  const override = join(directory, 'proof.yaml'), clientTag = project + '-venue:local', recoveryTag = project + '-recovery:local';
  const owned = [], created = [], removed = [], venueCAs = new Map();
  let built = false, recoveryBuilt = false, started = false, result, cloudSource, cloudAssets, waitronAssets, waitronBaseSource, waitronClientSource;
  let verifierWorker, verifierStarted = false, verifierScope, capacityEvidence, nativeTarget;
  const prefix = ['compose', '--project-name', project, '--env-file', 'deploy/test-cloud/test.env', '-f', 'compose.yaml', '-f', 'deploy/test-cloud/compose.yaml', '-f', override];
  const compose = args => docker([...prefix, ...args], '', 'compose-' + args[0]);
  let hostCapacity, startupCapacity, capacityChronology;
  const record = (kind, id) => {if (!created.some(value => value.kind === kind && value.id === id)) created.push({kind, id, owner: runId});};
  const control = async (id, phase, choice) => parseIntegrationJson(await docker(['exec', '-i',
    ...(venueCAs.has(id) ? ['--env', 'NODE_EXTRA_CA_CERTS=' + venueCAs.get(id)] : []),
    id, 'node', '/proof/integration-control.mjs'], JSON.stringify({phase, choice}), 'client-' + phase));
  const verifierDocker = (...args) => kubernetes?.verifier ? kubernetes.verifier.docker(...args) : docker(...args);
  const readVerifierScope = async () => {
    if (!verifierWorker || !verifierStarted) return;
    const path = join(directory, 'verifier-identity.json');
    if (kubernetes) {verifierScope = verifierIdentityScope(await kubernetes.verifier.identity(), verifierImage); return;}
    await docker(['cp', verifierWorker + ':/run/backup-verifier/verifier-controller/identity.json', path], '', 'verifier-identity');
    const identity = parseIntegrationJson(await readFile(path, 'utf8'));
    verifierScope = verifierIdentityScope(identity, waitronImage);
  };
  const verifierChildren = async (scope = verifierScope) => {
    if (!scope) return [];
    const children = lines(await verifierDocker(['ps', '-aq', '--no-trunc', '--filter', 'label=cloud.backup-verifier.owner=waitron-cloud-test-backup', '--filter', 'label=cloud.backup-verifier.scope=' + scope]));
    for (const id of children) {
      assert.match(id, /^[a-f0-9]{64}$/);
      const [info] = parseIntegrationJson(await verifierDocker(['inspect', id]));
      checkVerifierChild(info, {id, image: verifierImage, scope});
    }
    return children;
  };
  // Recovery leaves the original stopped; measure its retained volume without restarting it.
  const measureVolumes = measureCapacity ? async names => {
    const id = await docker(['create', '--pull=never', '--label', 'cloud.integration.capacity=' + runId,
      '--network', 'none', '--read-only', '--user', '0:0', '--cap-drop', 'ALL', '--cap-add', 'DAC_OVERRIDE',
      '--security-opt', 'no-new-privileges', '--pids-limit', '16', '--memory', '32m', '--memory-swap', '32m',
      ...names.flatMap((name, i) => ['--mount', 'type=volume,src=' + name + ',dst=/capacity/' + i + ',readonly']),
      '--entrypoint', 'du', image, '-sk', '--', ...names.map((_, i) => '/capacity/' + i)], '', 'capacity-volume-create');
    owned.push(id); record('container', id);
    try {
      return parseCapacityVolumeReadings(names, await docker(['start', '--attach', id], '', 'capacity-volume-read'));
    }
    finally {
      await docker(['rm', '-f', id], '', 'capacity-volume-cleanup');
      owned.splice(owned.indexOf(id), 1);
      removed.push(created.find(value => value.kind === 'container' && value.id === id));
    }
  } : undefined;
  try {
    if (measureCapacity) {
      const {readHostCapacity} = await import('../deploy/test-cloud/test-fixtures/integration-capacity.mjs');
      const diskPath = await docker(['info', '--format', '{{.DockerRootDir}}'], '', 'capacity-data-filesystem');
      hostCapacity = {diskPath, baseline: await readHostCapacity({diskPath})};
      capacityChronology = createResourceObservationCollector({readHost: () => readHostCapacity({diskPath}),
        readProtected: () => readProtectedContainerStates({docker, ids: protectedContainerIds})});
      await capacityChronology.start();
    }
    let baseTag, clientImage;
    const prepare = async () => {
      if (source) {
        const reader = await readFile(new URL('../deploy/test-cloud/test-fixtures/integration-source.mjs', import.meta.url), 'utf8');
        const measure = reader + `
          try {
            let text = '';
            for await (const part of process.stdin) {text += part; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);}
            const input = JSON.parse(text); assert.deepEqual(Object.keys(input), ['files']);
            console.log(JSON.stringify(await measureIntegrationFiles(process.cwd(), input.files)));
          } catch {process.stderr.write('Integration image source refused\\n'); process.exitCode = 1;}`;
        const id = await docker(['create', '-i', '--pull=never', '--label', 'cloud.integration.owner=' + runId,
          '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
          '--memory', '128m', '--memory-swap', '128m', '--pids-limit', '32', '--workdir', '/app',
          '--entrypoint', 'node', image, '--input-type=module', '-e', measure], '', 'source-create');
        owned.push(id); record('container', id);
        const measured = parseIntegrationJson(await docker(['start', '-ai', id], JSON.stringify({files: source.files}), 'source-measure'));
        assert.deepEqual(measured, await measureIntegrationFiles(root, source.files), 'integration.image_source_mismatch');
        cloudSource = {head: source.head, tree: source.tree, image, dirty: false, ...measured};
        cloudAssets = integrationAssetSummary(await probeIntegrationAssets({docker, image, kind: 'cloud', runId,
          own: id => {owned.push(id); record('container', id);}}));
      }
      const [base] = parseIntegrationJson(await docker(['image', 'inspect', waitronImage]));
      assert.equal(base.Config.Labels?.['cloud.waitron-revision'], revision, 'integration.waitron_revision');
      if ((paidVerification || paidRecovery) && revision !== historicalWaitronRevision) {
        const id = await docker(['create', '--pull=never', '--label', 'cloud.integration.owner=' + runId,
          '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
          '--user', '1000:1000', '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '32',
          '--entrypoint', 'node', waitronImage, '--input-type=module', '-e',
          "import {currentBackupVerificationTarget} from '/waitron/apps/server/dist/backup-verification.js';console.log(JSON.stringify(currentBackupVerificationTarget()));"], '', 'verification-target-create');
        owned.push(id); record('container', id);
        nativeTarget = selectIntegrationVerificationTarget({revision,
          pinnedTarget: services ? verificationTarget : JSON.parse(await readFile(new URL('../deploy/backup-verifier/target.json', import.meta.url), 'utf8')),
          nativeTarget: parseIntegrationJson(await docker(['start', '-a', id], '', 'verification-target-read')),
          requireNativeMatch: services});
        assert.equal(await docker(['inspect', '--format', '{{.State.ExitCode}}', id]), '0');
      }
      if (waitronSource) waitronBaseSource = await probeWaitronSource({docker, image: waitronImage, source: waitronSource, expectedHead: revision, runId,
        own: id => {owned.push(id); record('container', id);}});
      baseTag = base.RepoTags?.[0]; assert.ok(baseTag, 'integration.waitron_tag');
      assert.equal(parseIntegrationJson(await docker(['image', 'inspect', baseTag]))[0].Id, waitronImage);
      await docker(['build', ...(ordinaryChecker ? ['--platform=linux/' + base.Architecture] : []), '--pull=false', '--build-arg', 'WAITRON_IMAGE=' + baseTag, '--build-arg', 'WITH_STREAM=' + (paidStream ? '1' : '0'), '--label', 'cloud.integration.owner=' + runId,
        '-f', 'deploy/test-cloud/test-fixtures/integration-venue.Dockerfile', '-t', clientTag, 'deploy/test-cloud/test-fixtures'], '', 'client-build');
      built = true;
      clientImage = parseIntegrationJson(await docker(['image', 'inspect', clientTag]))[0].Id;
      record('image', clientImage);
      if (waitronSource) waitronClientSource = await probeWaitronSource({docker, image: clientImage, source: waitronSource, expectedHead: revision, runId,
        own: id => {owned.push(id); record('container', id);}});
      if (source) waitronAssets = {...integrationAssetSummary(await probeIntegrationAssets({docker, image: clientImage, kind: 'waitron', runId,
        own: id => {owned.push(id); record('container', id);}})), baseImage: waitronImage};
      if (kubernetes) return;
      const limit = {limit: 20, windowSeconds: 60};
      const factorPolicy = JSON.stringify({loginLifetimeMs: 300000, pendingLifetimeMs: 900000,
        challengeAttempts: 5, enrolmentAttempts: 5, loginAccount: limit, completeIp: limit, completeAccount: limit,
        completeChallenge: limit, manageIp: limit, manageAccount: limit});
      await writeFile(override, `name: ${project}\nservices:\n  gateway-manifest:\n    environment:\n      CLOUD_TEST_SERVICE_PLANS: "${paidRemote ? 1 : 0}"\n  account:\n    environment:\n      CLOUD_TEST_SERVICE_PLANS: "1"\n${paidExitDownload ? `      CLOUD_FACTOR_POLICY: '${factorPolicy}'\n      CLOUD_EXIT_STAGE_ROOT: /run/backup-stage\n      CLOUD_EXIT_RANGE_DOWNLOADS: \"1\"\n    volumes:\n      - type: bind\n        source: ${exitScratch.accountStage}\n        target: /run/backup-stage\n        bind:\n          create_host_path: false\n` : ''}  storage:\n    environment:\n      CLOUD_TEST_SERVICE_PLANS: "1"\n    ports: !override ["127.0.0.1::8333"]\n  postgres:\n    ports: !override ["127.0.0.1::5432"]\n  mailpit:\n    ports: !override ["127.0.0.1::1025", "127.0.0.1::8025"]\n  proxy:\n    ports: !override ["127.0.0.1::3000"]\n  gateway:\n    ports: !override ["127.0.0.1::443", "127.0.0.1::51820/udp"]\n`, {mode: 0o600});
      const ownership = join(directory, 'ownership.json');
      const rendered = parseIntegrationJson(await compose(['--profile', '*', 'config', '--format', 'json']));
      await writeFile(ownership, JSON.stringify(integrationOwnershipOverride(rendered, runId)), {mode: 0o600});
      prefix.push('-f', ownership);
    };
    const start = () => {
      started = true;
      if (kubernetes) return;
      return compose(['up', '--no-build', '--pull', 'never', '--detach', '--wait', '--wait-timeout', '90']);
    };
    if (measureCapacity) {
      const {measureStartupCapacity, observeCapacity} = await import('../deploy/test-cloud/test-fixtures/integration-capacity.mjs');
      startupCapacity = await measureStartupCapacity({prepare, start,
        observe: () => capacityChronology.observe('startup', () => observeCapacity({docker, project, runId, waitronImage, startup: true, diskPath: hostCapacity.diskPath, measureVolumes,
          protectedUnchanged: async () => checkProtectedContainers(before, await inventory(), protectedContainerIds)})),
        stop: async () => {if (started) await compose(['stop', '--timeout', '10']);}});
    } else {await prepare(); await start();}
    let journeyStage = 'clients';
    const journey = async () => {
    const account = kubernetes?.account ?? await compose(['ps', '-q', 'account']);
    const network = kubernetes?.network ?? project + '_default';
    const ca = kubernetes?.ca ?? await docker(['exec', await compose(['ps', '-q', 'proxy']), 'cat', '/run/local-stack/lan/ca.pem']);
    assert.match(ca, /BEGIN CERTIFICATE/); assert.doesNotMatch(ca, /PRIVATE/);
    let port = kubernetes?.port ?? Number((await compose(['port', 'proxy', '3000'])).split(':').at(-1));
    const mailPort = kubernetes?.mailPort ?? Number((await compose(['port', 'mailpit', '8025'])).split(':').at(-1));
    const measured = Boolean(kubernetes?.stopServices);
    const budget = kubernetes?.observe || measured ?
      createP1Budget(undefined, kubernetes.signupRequestsPerHour, {sharedSignupWindow: measured}) : undefined;
    const api = (path, body, credentials = {}, trust = ca, servername = cloudHostname, signal, fresh = false, onHeaders) => {
      const download = paidExitDownload && /^\/api\/account\/backups\/download(?:-key|-manifest)?$/.test(path);
      return requestIntegrationApi({hostname: stockholmBaseline ? kubernetes.proxyIp : '127.0.0.1', port, servername, ca: trust, path, signal, budget,
        ...(fresh && {agent: false}), headers: {host: cloudHost, ...(body === undefined ? {} : {origin, 'content-type': 'application/json'}), ...credentials}},
      body, download, onHeaders);
    };
    if (stockholmBaseline) await untilRemote(async signal =>
      (await api('/api/health/ready', undefined, {}, ca, cloudHostname, signal)).status === 200,
    30_000, runSignal(), 'baseline_account_ready');
    else assert.equal((await api('/api/health/ready')).status, 200);
    await assert.rejects(api('/api/health/ready', undefined, {}, null), /certificate|issuer|verify/i);
    await assert.rejects(api('/api/health/ready', undefined, {}, ca, 'wrong.local'), /certificate|Hostname/i);
    const organisations = [], restarts = [], remoteClients = []; let freeSnapshot, publishedSnapshot, observedStream, continuousRecovery, freeRemoteEvidence, paidRemoteEvidence;
    const fetchInbox = (path, signal, authorization = kubernetes?.mailAuthorization) => {
      const limit = AbortSignal.any([AbortSignal.timeout(5000), ...[runSignal(), signal].filter(Boolean)]);
      return fetch(`http://127.0.0.1:${mailPort}/api/v1/${path}`, {signal: limit,
        ...(authorization ? {headers: {authorization}} : {})});
    };
    const readInbox = async (path, signal) => {
      const response = await fetchInbox(path, signal);
      if (services) assert.equal(response.status, 200, 'integration.inbox_read');
      return parseIntegrationJson(await response.text());
    };
    if (services) {
      const request = await fetchInbox('messages', undefined, '');
      assert.equal(request.status, 401, 'integration.inbox_requires_authentication');
      await request.body?.cancel();
    }
    const mailbox = signal => readInbox('messages', signal);
    const inboxWitness = signal => captureInboxWitness(readInbox, signal);
    const readMail = async (email, seen, signal) => {
      let message;
      for (let attempt = 0; attempt < 100; attempt++) {
        const inbox = await mailbox(signal);
        const found = inbox.messages?.find(value => !seen.has(value.ID) && value.To.some(to => to.Address === email));
        if (found) {message = {...await readInbox('message/' + found.ID, signal), ID: found.ID}; break;}
        await delay(100);
      }
      assert.ok(message, 'integration.mail_missing'); return message;
    };
    const signupAccount = async (email, password, signal) => {
      assert.equal((await api('/api/account/signup/request', {email}, {}, undefined, undefined, signal)).status, 202);
      const message = await readMail(email, new Set(), signal);
      const token = readSignupToken(message.Text, origin);
      const signup = await api('/api/account/signup/complete', {token, password}, {}, undefined, undefined, signal);
      assert.equal(signup.status, 201, 'integration.signup');
      return signup;
    };
    let repeatBackup, readBackups, observation, proveServiceStops;
    for (const plan of services ? ['paid'] : ['free', 'paid']) {
      const email = `integration-${plan}-${runId}@example.test`, password = 'Disposable account ' + randomUUID();
      await signupAccount(email, password);
      const login = await createObserverLogin({api, mailbox, readMail, email, password, rememberBrowser: true,
        ...(paidExitDownload && {onStage: ({stage, outcome}) => process.stderr.write(`Exit proof sign-in ${stage} ${outcome}\n`)})})();
      assert.equal(login.status, 200, 'integration.login');
      const registered = await api('/api/account/businesses', {legalName: plan + ' café SL',
        taxNumber: plan === 'free' ? 'B12345678' : 'B87654321', countryCode: 'ES'}, browserSession(login));
      assert.equal(registered.status, 200, 'integration.register_business');
      assert.equal(registered.body.businesses.length, 1, 'integration.first_business');
      const {id: legalBusinessId, organisationId} = registered.body.businesses[0];
      const browser = services || paidExitDownload ?
        await completeServicesConnectionProof({api, mailbox, readMail, email, password, login}) :
        browserSession(login);
      const sessionToken = /__Host-cloud_session=([^;]+)/.exec(browser.cookie)?.[1];
      assert.ok(sessionToken);
      const planResult = services ? undefined : parseIntegrationJson(await docker(['exec', '-i', account, 'node', 'deploy/test-cloud/test-fixtures/integration-account.mjs'], JSON.stringify({organisationId, plan,sessionToken}), 'plan'));
      const caFile = join(directory, 'ca.pem'); await writeFile(caFile, ca + '\n', {mode: 0o644});
      const storeCaFile = join(directory, 'store-ca.pem');
      if (services) await writeFile(storeCaFile, kubernetes.storeCa + '\n', {mode: 0o644});
      const stateVolume = await docker(['volume', 'create', '--label', 'com.docker.compose.project=' + project, project + '-' + plan + '-state']);
      record('volume', stateVolume);
      const captureSnapshot = (paidSnapshot || paidVerification || paidRecovery) && plan === 'paid';
      const venueRoot = captureSnapshot ? '/tmp/cloud-integration-state/cloud-integration-backup-' + runId + '/paid' : '/tmp/cloud-integration-state/' + plan;
      const id = await docker(['create', '--pull=never', '--label', 'cloud.integration.owner=' + runId, '--network', network,
        ...(kubernetes && !services ? ['--add-host', 'storage:' + kubernetes.proxyIp] : []),
        ...(stockholmBaseline ? ['--add-host', servicesStoreHost + ':' + kubernetes.proxyIp] : []),
        ...(waitronTunnelImage ? ['--add-host', 'host.docker.internal:127.0.0.1'] : []),
        '--add-host', cloudHostname + ':' + (paidStream && plan === 'paid' ? '127.0.0.1' : kubernetes?.proxyIp ?? '10.79.0.2'), '--memory', captureSnapshot ? '2240m' : '1024m', '--memory-swap', captureSnapshot ? '2240m' : '1024m', '--read-only', '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges', '--pids-limit', '128', '--user', '1000:1000', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m,mode=1777',
        '--mount', 'type=bind,src=' + caFile + ',dst=/proof/ca.pem,readonly', '--mount', 'type=volume,src=' + stateVolume + ',dst=/tmp/cloud-integration-state',
        ...(services ? ['--mount', 'type=bind,src=' + storeCaFile + ',dst=/proof/store-ca.pem,readonly',
          '--env', 'CLOUD_TEST_STORE_CA=/proof/store-ca.pem'] : []),
        '--env', 'CLOUD_TEST_ROOT=' + venueRoot, '--env', 'CLOUD_TEST_ORIGIN=' + origin,
        ...(revision !== historicalWaitronRevision ? ['--env', 'CLOUD_INTEGRATION_CURRENT_RECOVERY=1'] : []),
        ...(captureSnapshot ? ['--env', 'CLOUD_TEST_BACKUP_STATE=1'] : []),
        ...((paidExitDownload || ordinaryChecker) && plan === 'paid' ? ['--env', 'CLOUD_INTEGRATION_LARGE_EXIT=1'] : []),
        ...(paidStream && plan === 'paid' ? ['--env', 'CLOUD_TEST_STREAM=1', '--env', 'SSL_CERT_FILE=/proof/ca.pem'] : []),
        '--env', 'NODE_EXTRA_CA_CERTS=/proof/ca.pem', clientImage], '', 'client-create');
      owned.push(id); record('container', id);
      if (captureSnapshot) venueCAs.set(id, venueRoot + '/tls/ca.crt');
      await docker(['start', id]);
      const ready = async () => {
        for (let attempt = 0; attempt < 100; attempt++) {
          const running = await docker(['inspect', '--format', '{{.State.Running}}', id]);
          if (running !== 'true') {
            const logs = await docker(['logs', id], '', 'client-diagnostics');
            const codes = ['ENOENT', 'EACCES', 'EROFS', 'ERR_MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED', 'SQLITE_CANTOPEN', 'SQLITE_ERROR'].filter(value => logs.includes(value));
            const frames = [...logs.matchAll(/\/waitron\/[a-zA-Z0-9_./-]+:\d+:\d+/g)].map(value => value[0]);
            const named = [...logs.matchAll(/code: ['"]([a-z_]+\.[a-z_]+)['"]/g)].map(value => value[1]);
            throw Error('integration.client_exited:' + [...codes, ...named, ...frames.slice(0, 4)].join(','));
          }
          try {await control(id, 'ready'); return;} catch {await delay(100);}
        }
        throw Error('integration.client_not_ready');
      };
      await ready();
      const startedClient = await control(id, 'start');
      assert.equal(startedClient.environment, 'test');
      const choice = {requestId: startedClient.requestId, organisationId, legalBusinessId};
      const inspected = await api('/api/account/pairing/inspect', {requestId: choice.requestId, code: startedClient.code}, browser);
      assert.equal(inspected.status, 200);
      assert.equal(inspected.body.venueId, startedClient.venueId);
      assert.equal((await api('/api/account/pairing/approve', {...choice, code: startedClient.code}, browser)).status, 200);
      const checked = await control(id, 'check'); assert.equal(checked.organisationId, organisationId);
      const completed = await control(id, 'complete', choice); assert.equal(completed.state, 'complete');
      await control(id, 'refresh'); await control(id, 'refresh');
      const evidence = await control(id, 'evidence');
      if (plan === 'free') freeSnapshot = await control(id, 'snapshot-refusal');
      if (plan === 'free' && freeRemote) {
        const remotePhase = (phase, extra = {}) => docker(['exec', '-i', account, 'node', 'deploy/test-cloud/test-fixtures/integration-account.mjs'],
          JSON.stringify({phase, organisationId, installationId: evidence.registration.installationId, ...extra}), 'remote-' + phase);
        const prepared = parseIntegrationJson(await remotePhase('free-remote-prepare'));
        const {csr, ...refused} = await control(id, 'free-remote', prepared);
        assert.equal(refused.installationId, evidence.registration.installationId);
        const independent = parseIntegrationJson(await remotePhase('free-remote-inspect', {csr}));
        freeRemoteEvidence = {organisationId, ...refused, provision: prepared.provision, ...independent};
      }
      const persisted = parseIntegrationJson(await docker(['exec', '-i', account, 'node', 'deploy/test-cloud/test-fixtures/integration-account.mjs'],
        JSON.stringify({organisationId, installationId: evidence.registration.installationId}), 'persisted-binding'));
      assert.equal(persisted.venueId, evidence.registration.venueId); assert.equal(persisted.streamId, evidence.streamId);
      if (captureSnapshot) {
        const accountPhase = (phase, extra = {}) => docker(['exec', '-i', account, 'node', 'deploy/test-cloud/test-fixtures/integration-account.mjs'],
          JSON.stringify({phase, organisationId, installationId: evidence.registration.installationId, ...extra}), 'snapshot-' + phase);
        await accountPhase('provision-snapshot');
        await control(id, 'refresh');
        const recoveryAuthority = paidAuthorisedRecovery || paidExitDownload || ordinaryChecker ? await control(id, 'recovery-authority') : undefined;
        if (paidVerification || paidRecovery) assert.deepEqual(await control(id, 'verification-state'), {testCertificateInstalled: true});
        let captured = await control(id, 'snapshot-publish');
        const refused = services ? await control(id, 'snapshot-altered') : undefined;
        if (refused) {
          assert.equal(refused.refused, true);
          assert.deepEqual(parseIntegrationJson(await accountPhase('inspect-unpublished', refused)), {unpublished: true});
        }
        for (const [name, extra] of [
          ['stored-digest', {sha256: '0'.repeat(64)}],
          ['organisation-binding', {organisationId: organisations[0]?.organisationId ?? randomUUID()}],
          ['source-node-binding', {sourceNodeId: randomUUID()}],
        ]) await assert.rejects(accountPhase('inspect-snapshot', {...captured, ...extra}), undefined, 'integration.snapshot_control:' + name);
        const independent = parseIntegrationJson(await accountPhase('inspect-snapshot', captured));
        assert.equal(independent.independentStoredDigest, true);
        publishedSnapshot = {...captured, ...independent, organisationId, venueId: evidence.registration.venueId,
          installationId: evidence.registration.installationId, streamId: evidence.streamId, recovery: 'not-run'};
        if (paidVerification || paidRecovery) {
          journeyStage = 'verification';
          const acknowledged = []; let verificationConfigured = false;
          const verify = async (point = captured) => {
          const verification = {image: verifierImage, revision, nativeTarget};
          if (!verificationConfigured) {await accountPhase('configure-verification', verification); verificationConfigured = true;}
          if (kubernetes) {verifierWorker = await kubernetes.verifier.start(point.pointId, verification); verifierStarted = true;}
          else {
          const [accountInfo] = parseIntegrationJson(await docker(['inspect', account]));
          const configVolume = accountInfo.Mounts.find(value => value.Destination === '/run/local-stack').Name;
          const stateVolume = await docker(['volume', 'create', '--label', 'com.docker.compose.project=' + project, project + '-verifier-state']);
          record('volume', stateVolume);
          verifierWorker = await docker(['create', '--label', 'com.docker.compose.project=' + project,
            '--label', 'cloud.integration.owner=' + runId, '--network', network, '--memory', '256m', '--memory-swap', '256m',
            '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '128',
            '--tmpfs', '/tmp:rw,nosuid,nodev,size=96m,mode=1777', '--env', 'CLOUD_TEST_SERVICE_PLANS=1', '--env', 'CLOUD_VERIFIER_IMAGE=' + waitronImage,
            '--env', 'CLOUD_INTEGRATION_POINT_ID=' + point.pointId, '--env', 'CLOUD_INTEGRATION_WAITRON_REVISION=' + revision,
            ...(exitScratch?.control ?? []),
            ...(exitScratch ? ['--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER', '--env', 'CLOUD_INTEGRATION_EXIT_SCRATCH=' + exitScratch.volume,
              '--mount', `type=bind,src=${exitScratch.path},dst=${exitScratch.path}`,
              '--mount', `type=bind,src=${exitScratch.stage},dst=/run/exit-backup-stage`] : []),
            '--mount', 'type=volume,src=' + configVolume + ',dst=/run/local-stack,readonly',
            '--mount', 'type=volume,src=' + stateVolume + ',dst=/run/backup-verifier',
            '--mount', 'type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock',
            '--entrypoint', 'node', image, 'deploy/test-cloud/test-fixtures/integration-verifier.mjs'], '', 'verifier-create');
          owned.push(verifierWorker); record('container', verifierWorker);
          verifierStarted = true; await docker(['start', verifierWorker]);
          }
          let admission;
          for (let attempt = 0; attempt < 90; attempt++) {
            try {admission = parseIntegrationJson(await accountPhase('inspect-verification', {...point, ...verification})); break;}
            catch {
              assert.equal(kubernetes ? String(await kubernetes.verifier.running()) : await docker(['inspect', '--format', '{{.State.Running}}', verifierWorker]), 'true', 'integration.verifier_worker_exited');
              await delay(500);
            }
          }
          assert.ok(admission, 'integration.verification_not_admitted');
          await readVerifierScope(); assert.equal(admission.controllerScope, verifierScope);
          assert.deepEqual(await verifierChildren(), [], 'integration.verifier_child_remains');
          assert.equal(await verifierDocker(['ps', '-aq', '--no-trunc', '--filter', 'id=' + admission.childId]), '', 'integration.verifier_child_remains');
          record('container', admission.childId);
          removed.push(created.find(value => value.kind === 'container' && value.id === admission.childId));
          if (kubernetes) await kubernetes.verifier.stop(); else await docker(['stop', '--time', '15', verifierWorker], '', 'verifier-stop');
          assert.equal(kubernetes ? await kubernetes.verifier.exitCode() : await docker(['inspect', '--format', '{{.State.ExitCode}}', verifierWorker]), '0', 'integration.verifier_forced_shutdown');
          return {...admission, childAbsent: true, workerStoppedNaturally: true};
          };
          const verifyPublished = async () => {
            publishedSnapshot.workerVerification = await verify();
            publishedSnapshot.verification = 'verified';
            if (kubernetes?.observe) acknowledged.push({...captured, attemptId: publishedSnapshot.workerVerification.attemptId});
          };
          if (kubernetes?.observe) readBackups = () => accountPhase('inspect-retained-snapshot', {points: acknowledged});
          if (kubernetes?.observe) repeatBackup = signal => cancellation.run({...cancellation.getStore(),
            signal: AbortSignal.any([runSignal(), signal].filter(Boolean))}, async () => {
            await readBackups();
            captured = await control(id, 'snapshot-publish');
            const independent = parseIntegrationJson(await accountPhase('inspect-snapshot', captured));
            publishedSnapshot = {...publishedSnapshot, ...captured, ...independent};
            await verifyPublished(); await readBackups();
            return publishedSnapshot.workerVerification;
          });
          if (measureCapacity) {
            const {measureCapacityWindow, observeCapacity} = await import('../deploy/test-cloud/test-fixtures/integration-capacity.mjs');
            const measured = await measureCapacityWindow({
              observe: async phase => {
                if (verifierWorker && !verifierScope) {
                  const text = await docker(['logs', verifierWorker], '', 'capacity-controller-scope');
                  for (const line of text.split('\n')) {
                    let value; try {value = JSON.parse(line);} catch {continue;}
                    if (value.controllerScope) {assert.match(value.controllerScope, /^[a-f0-9-]{36}$/); verifierScope = value.controllerScope;}
                  }
                }
                return capacityChronology.observe(phase, () => observeCapacity({docker, project, runId, verifierScope, waitronImage, workerId: verifierWorker, diskPath: hostCapacity.diskPath, measureVolumes,
                  protectedUnchanged: async () => checkProtectedContainers(before, await inventory(), protectedContainerIds)}));
              },
              verify: verifyPublished,
              stop: async () => {if (verifierStarted) await docker(['stop', '--time', '15', verifierWorker], '', 'capacity-refusal-stop');},
            });
            capacityEvidence = {measurement: 'linux-cgroup-v2-including-tmpfs', diskMeasurement: 'docker-data-filesystem',
              shippingQualification: false, baseline: hostCapacity.baseline, startup: {samples: startupCapacity.samples}, samples: measured.samples};
          } else await verifyPublished();
          if (paidExitDownload) {
            journeyStage = 'exit-download';
            const request = parseIntegrationJson(await accountPhase('inspect-exit-download', {...captured, image:verifierImage, revision, nativeTarget}));
            const started = await docker(['inspect', '--format', '{{.State.StartedAt}}', id]);
            const {secret:masterKey,masterKeyId,name:masterKeyName}=recoveryAuthority;
            const openSaved = async (file, cloudKey) => {
              await docker(['exec','-i',id,'sh','-c','umask 077; cat > "$CLOUD_TEST_ROOT/exit-download.enc"'],file,'exit-copy-saved-file');
              return parseIntegrationJson(await docker(['exec','-i','--env','TSX_DISABLE_CACHE=1',id,'node','--permission',
                '--allow-fs-read=*','--allow-fs-write='+venueRoot,'--allow-worker','--allow-addons','--import','tsx','--input-type=module','-e',
                `import {proveIntegrationExitOpen} from '/proof/integration-recovery-authority.mjs';
                 let input=''; for await (const chunk of process.stdin) {input+=chunk;if(input.length>2048)throw Error('integration.exit_opener_input');}
                 console.log(JSON.stringify(await proveIntegrationExitOpen(process.env.CLOUD_TEST_ROOT, JSON.parse(input))));`],
              JSON.stringify({masterKey,masterKeyId,cloudKey}),'exit-open-saved-file'));
            };
            const online = async () => {
              await control(id, 'ready');
              assert.equal(await docker(['inspect', '--format', '{{.State.StartedAt}}', id]), started, 'integration.exit_box_restarted');
              assert.deepEqual((await control(id, 'evidence')).registration, evidence.registration);
            };
            const proof={api,browser,origin,port,online,openSaved,masterKeyId,masterKeyName};
            publishedSnapshot.exitDownload = await proveExitDownload({...proof,request,directory});
            journeyStage = 'exit-large-download';
            const large = await control(id, 'snapshot-large');
            await verify(large);
            const largeRequest = parseIntegrationJson(await accountPhase('inspect-exit-download', {...large, image:verifierImage, revision, nativeTarget}));
            const largeDirectory = await mkdtemp(join(directory, 'large-'));
            publishedSnapshot.largeExitDownload = await proveExitDownload({...proof,request:largeRequest,directory:largeDirectory,ranged:true});
            journeyStage = 'exit-recovery-window';
            const {expiryCheckedAt, cleanupFinishedAt, ...window} = parseIntegrationJson(await accountPhase('end-exit-download'));
            checkSnapshotGrantRefusal(await control(id, 'snapshot-refusal'));
            const {venueId, pointId} = request;
            const list = async expired => {
              const reply = await api('/api/account/backups/list', {venueId}, browser);
              assert.equal(reply.status, 200);
              assert.deepEqual(reply.body.exitRecovery, {...window, expired});
              assert.equal(reply.body.exitDownloadAvailable, expired ? undefined : true);
              return reply.body.points;
            };
            const files = [['download', 'exit.backup.enc'], ['download-key', 'exit.key'], ['download-manifest', 'exit.manifest.json']];
            const points = await list(false);
            assert.deepEqual(points.map(({id, verification, protection}) => ({id, verification, protection})), [
              {id: largeRequest.pointId, verification: 'verified', protection: 'fallback'},
              {id: pointId, verification: 'verified', protection: null},
            ]);
            assert.equal(points[1].capturedAt, request.capturedAt);
            assert.ok(Date.parse(points[1].expiresAt) < Date.parse(expiryCheckedAt), 'integration.exit_snapshot_ordinary_expiry');
            for (const [action, file] of files) {
              const reply = await api('/api/account/backups/' + action, {venueId, pointId}, browser);
              assert.equal(reply.status, 200, 'integration.exit_window_' + action);
              assert.ok(Buffer.isBuffer(reply.body) && reply.body.equals(await readFile(join(directory, file))),
                'integration.exit_window_saved_' + action);
            }
            // The larger backup is now the newest, so the page keeps this one under Older backups.
            const olderFile = {origin, port, session: browser, pointId, masterKeyName, older: true};
            const olderSave = await saveExitFile({...olderFile, archive: request});
            assert.equal(olderSave.manifest.archiveSha256, createHash('sha256').update(olderSave.bytes).digest('hex'));
            assert.equal(olderSave.manifest.capturedAt, request.capturedAt);
            assert.equal(olderSave.manifest.masterKeyId, masterKeyId);
            const olderDatabase = await saveExitFile(olderFile);
            assert.equal(olderDatabase.sha256, publishedSnapshot.exitDownload.database.sha256, 'integration.exit_older_database');
            const olderSavedAt = new Date().toISOString();
            await delay(Math.max(0, Date.parse(window.deadlineAt) - Date.now()) + 50);
            await list(true);
            for (const [action] of files) {
              const reply = await api('/api/account/backups/' + action, {venueId, pointId}, browser);
              assert.equal(reply.status, 410, 'integration.exit_expired_' + action);
              assert.deepEqual(reply.body, {error: 'unavailable'});
            }
            const retained = parseIntegrationJson(await accountPhase('inspect-retained-snapshot', {
              points: [{...captured, attemptId: publishedSnapshot.workerVerification.attemptId}],
            }));
            assert.deepEqual(retained, {retainedSnapshotUnchanged: true});
            publishedSnapshot.exitRecovery = {...window, expiryCheckedAt, cleanupFinishedAt, olderSnapshotRead: true,
              olderBackups: {pressed: olderSave.olderBackupsPressed, savedAt: olderSavedAt, bytes: olderSave.bytes.length, database: olderDatabase}, ...retained};
          }
          if (measured) {
            const original = publishedSnapshot;
            // The venue account uses an authenticator. A separate sign-in exercises email challenge delivery.
            const loginEmail = `integration-observer-${runId}@example.test`, loginPassword = 'Disposable observer ' + randomUUID();
            await signupAccount(loginEmail, loginPassword);
            const login = createObserverLogin({api, mailbox, readMail, email: loginEmail, password: loginPassword,
              replaceStranded: true, onStage: event => {
                process.stderr.write('D621 sign-in stage ' + JSON.stringify({at: Date.now(), ...event}) + '\n');
              }});
            let lastAcknowledged = original;
            const backupOperations = {
              capture: () => control(id, 'snapshot-publish'),
              async verify(point) {
                await accountPhase('inspect-snapshot', point);
                const workerVerification = await verify(point);
                lastAcknowledged = {...point, workerVerification};
                return workerVerification;
              },
              inspect: async (point, phase = 'inspect-retained-snapshot') => parseIntegrationJson(await accountPhase(phase, {
                points: [{...point, attemptId: point.workerVerification.attemptId}],
              })),
            };
            const withLimit = (signal, action) => cancellation.run({...cancellation.getStore(),
              signal: AbortSignal.any([runSignal(), signal].filter(Boolean))}, action);
            const reserveReplies = async () => (await docker(['exec', id, 'cat', venueRoot + '/exchanges.jsonl'], '', 'client-reserve-replies'))
              .split('\n').map(parseIntegrationJson).filter(row => row.path === '/api/installations/backup-reserve');
            const signedBackupReservations = async () => {
              const before = (await reserveReplies()).length;
              return async () => {
                const evidence = checkSignedBackupReservations((await reserveReplies()).slice(before));
                process.stderr.write('D621 fresh backup reservations ' + JSON.stringify(evidence) + '\n');
              };
            };
            let signupDuringStop;
            proveServiceStops = (remote, publication, cold, routeWitness) => observeRetainedClients({paid: {id}, browser, api, docker, control, login,
              remote: signal => remote(signal),
              signupMail: signal => signupDuringStop(signal),
              backup: (signal, stopped) => withLimit(signal, () => measureOutsideBackup({original, ...backupOperations}, signal, stopped)),
              observe: async probes => {
                budget.requireRoom(loginEmail);
                const spaceSignup = kubernetes.amazon ? undefined : (signal => withLimit(signal, async () => {
                  for (let wait = Math.ceil(budget.signupDelayMs()); wait > 0; wait = Math.ceil(budget.signupDelayMs())) {
                    process.stderr.write('D621 local signup spacing ' + wait + ' ms\n');
                    await delay(wait);
                  }
                  runSignal().throwIfAborted();
                }));
                const session = createMeasuredSessionProbe(api, browser), sessionActivity = session.activity;
                const serviceStops = await kubernetes.stopServices({...probes, session, sessionActivity,
                  prepareStop: node => {
                    const finish = budget.prepareStop(node, loginEmail);
                    signupDuringStop = createOutsideSignupProbe({api, readMail, origin,
                      recipient: 'integration-stop-' + randomUUID() + '@example.test', password: 'Disposable signup ' + randomUUID()});
                    return () => {signupDuringStop = undefined; finish();};
                  },
                  inboxWitness, publication, signedBackupReservations,
                  stateWitness: signal => withLimit(signal, () => measureOutsideRetainedState({original, ...backupOperations, routeWitness}, signal)),
                  ...(kubernetes.workerClaim && {prepareWorkerClaim: (node, signal) => withLimit(signal, () => prepareInterruptedBackup({
                    capture: backupOperations.capture,
                    inspectClaim: (point, limit) => withLimit(limit, async () => parseIntegrationJson(await accountPhase('inspect-worker-claim', point))),
                    async startHeld(point, holdOnNode, signal) {
                      const verifier = kubernetes.verifier;
                      await verifier.start(point.pointId, {image: verifierImage, revision, holdOnNode});
                      const childId = await untilRemote(() => verifier.heldChild(), 45_000, signal, 'worker_claim_held');
                      assert.match(childId, /^[a-f0-9]{64}$/);
                      const [child] = parseIntegrationJson(await verifier.docker(['inspect', childId]));
                      const scope = verifierIdentityScope(await verifier.identity(), verifierImage);
                      checkVerifierChild(child, {id: childId, image: verifierImage, scope});
                      assert.equal(child.State.Status, 'created', 'integration.worker_claim_child');
                      return {node: await verifier.placement(), scope,
                        claimId: child.Config.Labels['cloud.backup-verifier.claim']};
                    },
                    verify: (point, limit) => withLimit(limit, async () => {
                      const restore = await verify(point);
                      return {node: await kubernetes.verifier.placement(), restore};
                    }),
                  }, node, signal))}),
                }, spaceSignup);
                const coldRestart = kubernetes.restartServices && await kubernetes.restartServices({...probes, session, sessionActivity, inboxWitness, remote: cold.healthy,
                  outage: {...cold.outage, account: signal => api('/api/account/session', undefined, browser, ca, cloudHostname, signal, true)},
                  backupAfterRestart: signal => withLimit(signal, () => measureOutsideColdBackup({
                    ...backupOperations, original: lastAcknowledged, recordFailures: kubernetes.amazon?.measuredStops === true,
                  }, signal)),
                });
                return {serviceStops, ...(coldRestart && {coldRestart})};
              }});

          }
          if (refused) {
            assert.deepEqual(parseIntegrationJson(await accountPhase('inspect-unpublished', refused)), {unpublished: true});
          }
        }
        if (paidStream) {
          journeyStage = 'stream';
          const streamed = await control(id, 'stream-start');
          assert.equal(streamed.sourceNodeId, captured.sourceNodeId);
          assert.equal(streamed.streamId, evidence.streamId);
          assert.equal(streamed.nativeStreaming, true);
          const inspect = extra => accountPhase('inspect-stream', {...captured, ...streamed, attemptId: publishedSnapshot.workerVerification.attemptId, ...extra});
          for (const extra of [{sourceNodeId: randomUUID()}, {generation: 'another-generation'}, {recoverableAt: '2026-01-01T00:00:00.000Z'}]) await assert.rejects(inspect(extra));
          observedStream = parseIntegrationJson(await inspect({}));
        }
        if (paidRecovery) {
          await docker(['build', '--pull=false', '--build-arg', 'VERIFIER_IMAGE=' + (paidContinuousRecovery ? clientTag : baseTag),
            '--label', 'cloud.integration.owner=' + runId, '-f', 'deploy/test-cloud/test-fixtures/snapshot-recovery.Dockerfile',
            '-t', recoveryTag, 'deploy/test-cloud/test-fixtures'], '', 'recovery-build');
          recoveryBuilt = true;
          const recoveryImage = parseIntegrationJson(await docker(['image', 'inspect', recoveryTag]))[0].Id;
          record('image', recoveryImage);
          const target = await docker(['create', '--pull=never', '--label', 'cloud.integration.owner=' + runId,
            '--network', network, '--memory', '2240m', '--memory-swap', '2240m', '--read-only', '--cap-drop', 'ALL',
            '--security-opt', 'no-new-privileges', '--user', '1000:1000', '--pids-limit', '128',
            '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777',
            ...(revision !== historicalWaitronRevision ? ['--env', 'CLOUD_INTEGRATION_CURRENT_RECOVERY=1'] : []),
            ...(paidContinuousRecovery ? ['--mount', 'type=bind,src=' + caFile + ',dst=/proof/ca.pem,readonly', '--env', 'NODE_EXTRA_CA_CERTS=/proof/ca.pem'] : []),
            ...(paidAuthorisedRecovery ? ['--tmpfs', '/waitron/apps/server/node_modules/.vite-temp:rw,nosuid,nodev,size=16m,mode=1777',
              '--tmpfs', '/waitron/apps/server/node_modules/.vite:rw,nosuid,nodev,size=32m,mode=1777'] : []),
            '--entrypoint', 'node', recoveryImage,
            '-e', 'setInterval(()=>{},1000)'], '', 'recovery-create');
          owned.push(target); record('container', target); await docker(['start', target]);
          const targetPhase = async (phase, extra = {}) => parseIntegrationJson(await docker(['exec', '-i', target,
            'node', '/waitron/apps/server/dist/cloud-joint-proof.js'], JSON.stringify({phase, ...extra}), 'recovery-' + phase));
          const fallbackInput = {...captured, attemptId: publishedSnapshot.workerVerification.attemptId};
          const checkFallback = async phase => {
            const value = parseIntegrationJson(await accountPhase('inspect-snapshot-fallback', fallbackInput));
            assert.deepEqual(value, {streamObjects: 0, pointerRows: 0, retainedSnapshotUnchanged: true});
            publishedSnapshot.snapshotFallback.observations.push(phase);
          };
          if (paidContinuousRecovery) {
            journeyStage = 'continuous-recovery';
            const streamPhase = async (phase, extra = {}) => parseIntegrationJson(await docker(['exec', '-i', target,
              'node', '/waitron/apps/server/dist/cloud-continuous-target.js'], JSON.stringify({phase, ...extra}), 'continuous-' + phase));
            const requested = await streamPhase('start', {ca});
            const owner = async (action, extra = {}) => {
              const reply = await api('/api/account/recovery/' + action, {requestId: requested.requestId, code: requested.code, ...extra}, browser);
              assert.equal(reply.status, 200, 'integration.continuous_owner_' + action); return reply.body;
            };
            assert.equal((await owner('inspect')).state, 'awaiting_owner');
            const approved = await owner('approve', {source: 'continuous', venueId: observedStream.venueId,
              oldServerUnavailable: 'true', acceptDataLoss: 'true'});
            assert.equal(approved.operation.source.kind, 'continuous');
            assert.equal(approved.operation.source.sourceNodeId, observedStream.sourceNodeId);
            await docker(['stop', '--time', '10', id], '', 'continuous-source-stop');
            assert.equal(await docker(['inspect', '--format', '{{.State.Running}}', id]), 'false');
            const delivery = await streamPhase('read', {selected: observedStream, authority: recoveryAuthority});
            assert.equal(delivery.ownerApprovedKit, true);
            // Failed recovery checks may include bounded child diagnostics with known credentials redacted.
            const checked = parseIntegrationJson(await docker(['exec', '--workdir', '/waitron/apps/server', target,
              'node', '--input-type=module', '-e', `
                import {spawnSync} from 'node:child_process';import {readFileSync} from 'node:fs';
                const input=JSON.parse(readFileSync('/tmp/cloud-integration-stream-input.json','utf8'));
                const kit=JSON.parse(Buffer.from(input.kit.split(':')[1],'base64url').toString());
                const child=spawnSync('pnpm',['exec','vitest','run','src/cloud-paired-continuous-recovery.test.ts','--maxWorkers=1'],{encoding:'utf8',timeout:100000,maxBuffer:2*1024*1024});
                let output=(child.stdout??'')+'\\n'+(child.stderr??'');
                for(const secret of [input.kit,input.authority.secret,kit.recoveryKey,kit.bucket.secretAccessKey,kit.bucket.accessKeyId])output=output.replaceAll(secret,'[redacted]');
                const matches=[...output.matchAll(/CLOUD_PAIRED_CONTINUOUS_RECOVERY=(\\{[^\\n]+)$/gm)];
                const refused=[...output.matchAll(/CLOUD_CONTINUOUS_REFUSAL_STATE=(\\{[^\\n]+)$/gm)];
                console.log(JSON.stringify({exit:child.status,report:matches.length===1?JSON.parse(matches[0][1]):null,
                  diagnostic:child.status===0?null:output.slice(-5000)+'\\nREFUSAL_STATE='+(refused.length===1?refused[0][1]:'unavailable')}));
              `], '', 'continuous-ordinary-restore'));
            assert.equal(checked.exit, 0, 'integration.continuous_restore_failed:' + checked.diagnostic);
            assert.equal(await docker(['inspect', '--format', '{{.State.Running}}', id]), 'false');
            const inspect = desiredStatus => accountPhase('inspect-continuous-recovery', {...observedStream,
              requestId: requested.requestId, desiredStatus});
            const pending = parseIntegrationJson(await inspect('pending'));
            await owner('close');
            const closed = parseIntegrationJson(await inspect('closed'));
            continuousRecovery = inspectIntegrationContinuousRecovery({...checked.report, ownerApprovedKit: delivery.ownerApprovedKit,
              sourceStoppedDuringRead: true, noSupersession: pending.noSupersession, requestClosed: closed.cloudStatus === 'closed'}, observedStream);
            const fallback = parseIntegrationJson(await accountPhase('remove-test-stream', fallbackInput));
            assert.deepEqual(fallback, {streamObjects: 0, pointerRows: 0, retainedSnapshotUnchanged: true});
            publishedSnapshot.snapshotFallback = {...fallback, observations: ['before-snapshot-request']};
            // Start the snapshot fault matrix after the continuous client's 60-second IP window expires.
            await delay(61000);
          }
          journeyStage = 'snapshot-recovery';
          const request = await targetPhase('start', {ca});
          assert.equal(request.targetDigest, publishedSnapshot.workerVerification.targetDigest);
          // The unavailable source stays stopped during every recovery read and fiscal refusal.
          await docker(['stop', '--time', '10', id], '', 'recovery-source-stop');
          assert.equal(await docker(['inspect', '--format', '{{.State.Running}}', id]), 'false');
          const ownerPost = async (action, extra = {}) => {
            const response = await api('/api/account/recovery/' + action, {requestId: request.requestId, code: request.code, ...extra}, browser);
            assert.equal(response.status, 200, 'integration.owner_recovery_' + action);
            return response.body;
          };
          assert.equal((await ownerPost('inspect')).state, 'awaiting_owner');
          const choice = {source: 'snapshot', pointId: captured.pointId, oldServerUnavailable: 'true', acceptDataLoss: 'true'};
          const approved = await ownerPost('approve', choice);
          assert.equal(approved.state, 'approved'); assert.equal(approved.operation.pointId, captured.pointId);
          assert.deepEqual(await ownerPost('approve', choice), approved);
          const selected = {pointId: captured.pointId, digest: captured.sha256, bytes: captured.bytes};
          const delivered = await targetPhase('read-summary', selected);
          assert.equal(delivered.independentDigest, true); assert.equal(delivered.prePlacement, true);
          assert.equal(delivered.client, 'pinned-compiled-waitron'); assert.equal(delivered.targetDigest, request.targetDigest);
          assert.equal(delivered.sha256, captured.sha256); assert.equal(delivered.bytes, captured.bytes);
          if (paidContinuousRecovery) await checkFallback('after-snapshot-read');
          const refusals = await targetPhase('delivery-refusals', selected);
          assert.deepEqual(refusals, {alternateTargetRefused: true, damagedArchiveRefused: true, placementCalls: 0, restoredReports: 0, stateUnchanged: true});
          if (paidAuthorisedRecovery) {
            assert.equal(recoveryAuthority.sourceNodeId, captured.sourceNodeId);
            assert.equal(recoveryAuthority.streamId, evidence.streamId);
            // Archive bytes and the archive key stay in the target; the host forwards the separate recovery authority privately.
            const delivery = parseIntegrationJson(await docker(['exec', '-i', target, 'node', '--input-type=module', '-e', `
              import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {writeFileSync} from 'node:fs';
              let s='';for await(const b of process.stdin){s+=b;assert(s.length<16384);}const input=JSON.parse(s);
              const child=spawnSync(process.execPath,['/waitron/apps/server/dist/cloud-joint-proof.js'],{
                input:JSON.stringify({phase:'read',...input.selected}),encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024});
              assert.equal(child.status,0,'fixture.private_read_failed');const value=JSON.parse(child.stdout.trim());
              writeFileSync('/tmp/cloud-integration-authorised-input.json',JSON.stringify({delivery:value.privateDelivery,
                authority:input.authority,sha256:input.selected.digest,bytes:input.selected.bytes}),{mode:0o600});
              console.log(JSON.stringify({independentDigest:value.independentDigest,prePlacement:value.prePlacement}));
            `], JSON.stringify({selected, authority: recoveryAuthority}), 'authorised-private-delivery'));
            assert.equal(delivery.independentDigest, true); assert.equal(delivery.prePlacement, true);
          }
          const refusal = await targetPhase('restore-refusal', selected);
          assert.equal(refusal.ordinaryRestore, 'FISCAL_RESTORE'); assert.equal(refusal.activation, 'not_attempted');
          assert.equal(refusal.routeMoved, false); assert.equal(refusal.reportedRestored, false);
          assert.equal(await docker(['inspect', '--format', '{{.State.Running}}', id]), 'false');
          if (paidAuthorisedRecovery) {
            // Failed recovery checks may include bounded child diagnostics with known credentials redacted.
            const checked = parseIntegrationJson(await docker(['exec', '--workdir', '/waitron/apps/server', target,
              'node', '--input-type=module', '-e', `
                import {spawnSync} from 'node:child_process';import {readFileSync} from 'node:fs';
                const input=JSON.parse(readFileSync('/tmp/cloud-integration-authorised-input.json','utf8'));
                const child=spawnSync('pnpm',['exec','vitest','run','src/cloud-paired-authorised-recovery.test.ts','--maxWorkers=1'],{encoding:'utf8',timeout:100000,maxBuffer:2*1024*1024});
                let output=(child.stdout??'')+'\\n'+(child.stderr??'');
                for(const secret of [input.authority.secret,input.delivery.recoveryKey,input.delivery.archive])output=output.replaceAll(secret,'[redacted]');
                const matches=[...output.matchAll(/CLOUD_PAIRED_AUTHORISED_RECOVERY=(\\{[^\\n]+)$/gm)];
                console.log(JSON.stringify({exit:child.status,report:matches.length===1?JSON.parse(matches[0][1]):null,
                  diagnostic:child.status===0?null:output.slice(-6000)}));
              `], '', 'authorised-ordinary-restore'));
            assert.equal(checked.exit, 0, 'integration.authorised_restore_failed:' + checked.diagnostic);
            publishedSnapshot.authorisedRecovery = inspectIntegrationAuthorisedRecovery(checked.report,
              {sha256: captured.sha256, bytes: captured.bytes, sourceNodeId: captured.sourceNodeId, streamId: evidence.streamId});
            assert.equal(await docker(['inspect', '--format', '{{.State.Running}}', id]), 'false');
          }
          const independent = extra => accountPhase('inspect-recovery', {...captured, requestId: request.requestId,
            attemptId: publishedSnapshot.workerVerification.attemptId, targetDigest: request.targetDigest, ...extra});
          for (const extra of [{pointId: randomUUID()}, {attemptId: randomUUID()}, {sha256: '0'.repeat(64)}]) await assert.rejects(independent({desiredStatus: 'pending', ...extra}));
          const persisted = parseIntegrationJson(await independent({desiredStatus: 'pending'}));
          await ownerPost('close');
          assert.equal(parseIntegrationJson(await independent({desiredStatus: 'closed'})).cloudStatus, 'closed');
          if (paidContinuousRecovery) await checkFallback('after-snapshot-restore-and-close');
          publishedSnapshot.recovery = 'fiscal-authority-required';
          publishedSnapshot.ownerRecovery = {...persisted, client: delivered.client, independentDigest: delivered.independentDigest,
            prePlacement: delivered.prePlacement, refusals, ordinaryRestore: refusal.ordinaryRestore, activation: refusal.activation,
            routeMoved: refusal.routeMoved, reportedRestored: refusal.reportedRestored, sourceStoppedDuringRead: true, requestClosed: true};
        }
      }
      if (services) {
        let remote;
        if (kubernetes.stockholmRemote) {
          journeyStage = 'stockholm-remote';
          const {installationId, venueId} = evidence.registration;
          const {proveIntegrationPaidRemote} = await import('../deploy/test-cloud/test-fixtures/integration-paid-remote.mjs');
          remote = await proveIntegrationPaidRemote({docker, control, account, image, waitronTunnelImage, runId,
            paid: {id, stateVolume, venueRoot, organisationId, venueId, installationId},
            target: kubernetes.stockholmRemote, stockholm: {
              origin, signal: runSignal(), baseline: stockholmBaseline, machineLoss: stockholmGatewayMachineLoss,
              measureStops: proveServiceStops, coldRestart: Boolean(kubernetes.restartServices), revoke: signal => api('/api/account/installations/revoke', {installationId}, browser, ca, cloudHostname, signal),
            }, own: id => {owned.push(id); record('container', id);}});
          if (!stockholmBaseline) {
            result = {version: 1, kind: 'stockholm-cloud-remote', origin, waitronHead: revision, pairing: persisted, ...remote};
            return;
          }
        }
        const {serviceStops, coldRestart, ...remoteBaseline} = remote ?? {};
        const {workerClaim} = serviceStops?.find(leg => leg.workerClaim) ?? {};
        result = {version: 1, kind: 'stockholm-cloud-services', origin, waitronHead: revision,
          signup: true, signIn: true, emailActionProof: true, inboxRequiresAuthentication: true, pairing: persisted,
          backup: publishedSnapshot, alteredPublicationRefused: true, ...(stockholmBaseline && {remote: remoteBaseline}),
          ...(serviceStops && {serviceStops, probeAttempts: budget.attempts()}), ...(coldRestart && {coldRestart})};
        if (workerClaim) result.workerClaim = workerClaim;
        return;
      }
      const beforeRestart = await docker(['inspect', '--format', '{{.State.StartedAt}}', id]);
      await docker(['restart', '--time', '10', id]); await ready(); await control(id, 'refresh');
      const afterRestart = await docker(['inspect', '--format', '{{.State.StartedAt}}', id]);
      assert.ok(Date.parse(afterRestart) > Date.parse(beforeRestart), 'integration.restart_not_observed');
      const restarted = await control(id, 'evidence');
      assert.deepEqual(restarted.registration, evidence.registration); assert.equal(restarted.identitySha256, evidence.identitySha256);
      assert.equal(restarted.streamId, evidence.streamId);
      if (plan === 'paid' && paidRecovery) publishedSnapshot.ownerRecovery.sourceIdentityPreserved = true;
      restarts.push({installationId: evidence.registration.installationId, before: beforeRestart, after: afterRestart});
      organisations.push({plan, organisationId, venueId: evidence.registration.venueId, installationId: evidence.registration.installationId,
        streamId: evidence.streamId, stateSha256: restarted.stateSha256, installationState: restarted.installationState, planRevision: planResult.revision});
      remoteClients.push({id, stateVolume, venueRoot, ...organisations.at(-1), browser, email, password, recognisedCookie: sessionCookies(login).split('; ').find(value => value.startsWith('__Host-cloud_browser='))});
    }
    if (paidRemote) {
      journeyStage = 'remote-withdrawal';
      const {proveIntegrationPaidRemote} = await import('../deploy/test-cloud/test-fixtures/integration-paid-remote.mjs');
      const paid = remoteClients.find(value => value.plan === 'paid');
      paidRemoteEvidence = await proveIntegrationPaidRemote({docker, compose, control, account, target: kubernetes?.remote,
        paid: remoteClients.find(value => value.plan === 'paid'), free: remoteClients.find(value => value.plan === 'free'), image, runId, storageWithdrawal: paidStream,
        observe: kubernetes?.observe ? async remote => {
          observation = await observeRetainedClients({paid, browser: paid.browser, api, docker, control,
            login: createObserverLogin({api, mailbox, readMail, email: paid.email, password: paid.password, cookie: paid.recognisedCookie}),
            signup: signal => signupAccount(`integration-observer-${runId}@example.test`, 'Disposable signup ' + runId, signal),
            backup: repeatBackup, remote: signal => cancellation.run({...cancellation.getStore(), signal: AbortSignal.any([runSignal(), signal].filter(Boolean))}, async () => {await remote(signal); await readBackups();}), observe: probes => kubernetes.observe(probes, () => budget.requireRoom(paid.email))});
        } : undefined,
        own: id => {owned.push(id); record('container', id);}});
    }
    if (pairedExpiry) {
      journeyStage = 'snapshot-expiry';
      const {observePairedSnapshotExpiry} = await import('../deploy/test-cloud/test-fixtures/integration-paired-expiry.mjs');
      const withdrawal = createTestCloudWithdrawalReceipt({version: 1, kind: 'test-cloud-clients', completeIntegration: false,
        runId, image, cloudSource, organisations, paidSnapshot: publishedSnapshot, paidRemote: paidRemoteEvidence,
        paidStorageWithdrawal: paidRemoteEvidence.directStorage, paidSnapshotExposure: paidRemoteEvidence.snapshotExposure});
      const paid = remoteClients.find(value => value.plan === 'paid');
      const expired = await observePairedSnapshotExpiry({withdrawal, observe: async () => ({
        ...withdrawal.snapshot,
        ...await control(paid.id, 'snapshot-exposure', {downgradedAt: withdrawal.snapshot.downgradedAt}), status: 'expired'})});
      const {status, ...snapshotExposure} = expired.snapshot;
      paidRemoteEvidence.snapshotExposure = snapshotExposure;
    }
    let cloudRollbackEvidence, schemaRollbackEvidence;
    if (cloudRollback || schemaRollback) {
      journeyStage = 'rollback';
      const {proveIntegrationRollback, checkRollbackClient} = await import('../deploy/test-cloud/test-fixtures/integration-rollback.mjs');
      const exchanges = async client => parseIntegrationJson(await docker(['exec', client.id, 'node', '-e',
        "const fs=require('node:fs');const rows=fs.readFileSync(process.argv[1]+'/exchanges.jsonl','utf8').trim().split('\\n').map(JSON.parse);const count=path=>rows.filter(row=>row.path===path&&row.status===200).length;console.log(JSON.stringify({renewals:count('/api/installations/renew'),configurations:count('/api/installations/configuration')}));",
        client.venueRoot], '', 'rollback-client-exchanges'));
      const clients = [];
      const previous = await Promise.all(remoteClients.map(async client => ({client,
        evidence: await control(client.id, 'evidence'), exchanges: await exchanges(client)})));
      const proveRollback = schemaRollback ? (await import('../deploy/test-cloud/test-fixtures/integration-schema-rollback.mjs')).proveIntegrationSchemaRollback : proveIntegrationRollback;
      const evidence = await proveRollback({docker, compose, project, image, account,
        own: id => {owned.push(id); record('container', id);},
        readIdentity: async () => parseIntegrationJson(await docker(['exec', account, 'node', 'deploy/test-cloud/test-fixtures/integration-deployment-identity.mjs'], '', 'rollback-deployment-identity')),
        probe: async () => {
          // Docker assigns a new random loopback port when the stopped proxy starts again.
          port = Number((await compose(['port', 'proxy', '3000'])).split(':').at(-1));
          let ready = false;
          for (let attempt = 0; attempt < 100; attempt++) {
            try {if ((await api('/api/health/ready')).status === 200) {ready = true; break;}} catch {}
            await delay(100);
          }
          assert.equal(ready, true, 'integration.rollback_unavailable');
          for (const before of previous) {
            assert.deepEqual(await control(before.client.id, 'rollback-refresh'), {renewed: true});
            const after = await control(before.client.id, 'evidence');
            const counts = await exchanges(before.client);
            checkRollbackClient(before.evidence, after, before.exchanges, counts);
            clients.push({installationId: before.client.installationId, before: before.exchanges, after: counts, identityPreserved: true});
          }
        }});
      evidence.clients = clients;
      evidence.pairedClientsPreserved = clients.length;
      if (schemaRollback) schemaRollbackEvidence = evidence; else cloudRollbackEvidence = evidence;
    }
    for (const key of ['organisationId', 'venueId', 'installationId', 'streamId', 'stateSha256']) assert.equal(new Set(organisations.map(value => value[key])).size, 2, 'integration.distinct_' + key);
    result = {version: 1, kind: 'test-cloud-clients', runId, ...(fixedProject ? {project} : {}), completeIntegration: false, origin, waitronHead: revision, image, waitronImage,
      ...(cloudSource ? {cloudSource} : {}),
      ...(waitronBaseSource && waitronClientSource ? {waitronSource: {base: waitronBaseSource, client: waitronClientSource}} : {}),
      ...(cloudAssets && waitronAssets ? {assets: {cloud: cloudAssets, waitron: waitronAssets}} : {}),
      ...(kubernetes ? {kubernetes: {cluster: kubernetes.cluster, namespace: kubernetes.namespace}} : {}),
      ...(observation ? {p1: observation} : {}),
      accountMail: {free: 'proved', paid: 'proved', transport: 'mailpit'}, clients: {status: 'proved', actions: ['pair', 'renew', 'configuration'], demoVenues: 2, restartIdentity: 'proved'},
      tls: {untrustedRefused: true, wrongHostnameRefused: true}, organisations, freeSnapshot, restarts,
      ...(capacityEvidence ? {capacity: capacityEvidence} : {}), ...(publishedSnapshot ? {paidSnapshot: publishedSnapshot} : {}), ...(observedStream ? {paidStream: observedStream} : {}),
      ...(continuousRecovery ? {paidContinuousRecovery: continuousRecovery} : {}), ...(freeRemoteEvidence ? {freeRemote: freeRemoteEvidence} : {}),
      ...(paidRemoteEvidence ? {paidRemote: paidRemoteEvidence} : {}), ...(paidRemoteEvidence?.directStorage ? {paidStorageWithdrawal: paidRemoteEvidence.directStorage} : {}), ...(cloudRollbackEvidence ? {cloudRollback: cloudRollbackEvidence} : {}),
      ...(paidRemoteEvidence?.snapshotExposure ? {paidSnapshotExposure: paidRemoteEvidence.snapshotExposure} : {}),
      ...(schemaRollbackEvidence ? {schemaRollback: schemaRollbackEvidence} : {})};
    };
    if (measureIntegration) {
      const {measureIntegrationCapacity, observeCapacity} = await import('../deploy/test-cloud/test-fixtures/integration-capacity.mjs');
      const measured = await measureIntegrationCapacity({run: journey,
        observe: async () => ({stage: journeyStage,
          ...await capacityChronology.observe('integration', () => observeCapacity({docker, project, runId, verifierScope, waitronImage,
            workerId: verifierWorker, diskPath: hostCapacity.diskPath, measureVolumes,
            protectedUnchanged: async () => checkProtectedContainers(before, await inventory(), protectedContainerIds)}))}),
        stop: () => compose(['stop', '--timeout', '10'])});
      capacityEvidence.integration = {samples: measured.samples};
    } else await journey();
  } finally {
    await cancellation.run({...cancellation.getStore(), cleanup: true}, async () => {
    try {
      // Host cleanup owns the native clients; the owned kind node collects its separate verifier daemon.
      const cleanup = () => cleanupTestCloudResources({docker, project, runId, created, removed, owned, started,
        verifier: {worker: kubernetes ? undefined : verifierWorker, started: verifierStarted, readScope: readVerifierScope,
          children: verifierChildren},
        built, recoveryBuilt, clientTag, recoveryTag, inventory,
        protectedUnchanged: after => checkProtectedContainers(before, after, protectedContainerIds)});
      if (capacityChronology) {
        const {measureCleanupCapacity, observeCapacity} = await import('../deploy/test-cloud/test-fixtures/integration-capacity.mjs');
        const measured = await measureCleanupCapacity({
          observe: () => capacityChronology.observe('integration', () => observeCapacity({docker, project, runId, verifierScope, waitronImage,
            startup: true, cleanup: true, diskPath: hostCapacity.diskPath, measureVolumes,
            protectedUnchanged: async () => checkProtectedContainers(before, await inventory(), protectedContainerIds)})),
          run: async checkpoint => {
            cleanupCheckpoint = checkpoint;
            try {await cleanup();} finally {cleanupCheckpoint = undefined;}
          },
        });
        if (capacityEvidence) capacityEvidence.cleanup = {samples: measured.samples};
      } else await cleanup();
      if (result) {
        const order = values => values.sort((a, b) => (a.kind + ':' + a.id).localeCompare(b.kind + ':' + b.id));
        assert.deepEqual(order(removed), order(created));
        result.cleanup = {created, removed, remaining: []}; result.protectedContainersUnchanged = true;
      }
    } finally {await rm(directory, {recursive: true, force: true});}
    });
  }
  if (capacityEvidence) {
    const {readHostCapacity} = await import('../deploy/test-cloud/test-fixtures/integration-capacity.mjs');
    capacityEvidence.after = await readHostCapacity({diskPath: hostCapacity.diskPath});
    capacityEvidence.chronology = capacityChronology.snapshot();
    capacityEvidence.observations = await capacityChronology.finish();
  }
  if (source) await checkIntegrationSource(root, source);
  if (waitronSource) assert.deepEqual(await captureWaitronSource(waitronCheckout, revision), waitronSource, 'integration.waitron_source_changed');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assert.equal(process.argv.length, 2);
    const value = await runTestCloudClients({image: process.env.TEST_CLOUD_INTEGRATION_IMAGE, waitronImage: process.env.TEST_CLOUD_INTEGRATION_WAITRON_IMAGE,
      protectedContainerIds: JSON.parse(process.env.TEST_CLOUD_PROTECTED_CONTAINER_IDS ?? '[]')});
    process.stdout.write(JSON.stringify(value) + '\n');
  } catch {process.stderr.write('Test Cloud client integration failed\n'); process.exitCode = 1;}
}

export async function observeRetainedClients({observe, paid, browser, api, login, signup, signupMail, backup, remote, docker, control}) {
  const before = await control(paid.id, 'evidence');
  const started = await docker(['inspect', '--format', '{{.State.StartedAt}}', paid.id]);
  const result = await observe({
    session: async signal => {assert.equal((await api('/api/account/session', undefined, browser, undefined, undefined, signal)).status, 200, 'p1.session');},
    login: async signal => {assert.equal((await login(signal)).status, 200, 'p1.login');},
    signup: signupMail ?? (async signal => {assert.equal((await signup(signal)).status, 201, 'p1.signup');}),
    backup, remote,
  });
  assert.equal(await docker(['inspect', '--format', '{{.State.StartedAt}}', paid.id]), started, 'p1.venue_restarted');
  const after = await control(paid.id, 'evidence');
  for (const key of ['registration', 'identitySha256', 'streamId']) assert.deepEqual(after[key], before[key], 'p1.venue_state:' + key);
  return result;
}

export function createObserverLogin({api, mailbox, readMail, email, password, cookie, rememberBrowser = false, replaceStranded = false,
  now = () => performance.now(), onStage}) {
  const normalizeWhitespace = text => text.replace(/\s+/gu, ' ').trim();
  const trace = async (stage, action, details = {}) => {
    onStage?.({stage, outcome: 'started', ...details});
    try {
      const result = await action();
      onStage?.({stage, outcome: result.status ?? 'completed', ...details});
      return result;
    } catch (error) {
      const name = error?.name;
      onStage?.({stage, outcome: /^[A-Za-z]+Error$/.test(name) ? name : 'Error', ...details});
      throw error;
    }
  };
  let pending;
  return async signal => {
    // A worker can leave an undelivered challenge claimed for up to sixty seconds.
    if (replaceStranded && pending && now() - pending.started >= 60_000) pending = undefined;
    if (!pending) {
      const seen = new Set((await trace('mailbox-before-password', () => mailbox(signal))).messages?.map(message => message.ID));
      const reply = await trace('password', () =>
        api('/api/account/login', {email, password}, cookie ? {cookie} : {}, undefined, undefined, signal));
      if (reply.status === 200) return reply;
      assert.ok(reply.status === 202 && reply.body.emailRequired, 'p1.password_signin');
      const expiryLine = normalizeWhitespace('This single-use code expires on ' + mailDateTime(reply.body.expiresAt, 'en') + '.');
      pending = {seen, challengeToken: reply.body.challengeToken, started: now(), expiryLine};
    }
    const challenge = pending;
    const readMatchingMail = () => {
      const mailTrace = {skipped: 0};
      return trace('mail-delivered', async () => {
        for (;;) {
          const candidate = await readMail(email, challenge.seen, signal);
          if (candidate.Text.split('\n').some(line => normalizeWhitespace(line) === challenge.expiryLine)) return candidate;
          assert.ok(candidate.ID && !challenge.seen.has(candidate.ID), 'p1.signin_mail_id');
          challenge.seen.add(candidate.ID);
          mailTrace.skipped++;
        }
      }, mailTrace);
    };
    let message = await readMatchingMail();
    // Two challenges can have the same printed expiry. Only the endpoint can confirm a code, and a
    // wrong one leaves the challenge open for another. At most five are tried here.
    for (let attempt = 1; ; attempt++) {
      const code = /^\d{6}$/m.exec(message.Text)?.[0]; assert.ok(code, 'p1.signin_mail');
      const messageId = /^<?([a-f0-9-]{36}@[A-Za-z0-9.-]{1,253})>?$/.exec(message.MessageID)?.[1];
      const username = /^[a-z0-9][a-z0-9.-]{0,252}$/.test(message.Username ?? '') ? message.Username : undefined;
      pending = undefined;
      const reply = await trace('confirmation', () => api('/api/account/login/email',
        {challengeToken: challenge.challengeToken, code, ...(rememberBrowser ? {rememberBrowser} : {})}, {}, undefined, undefined, signal), {messageId, ...(username && {username})});
      if (reply.status !== 401 || reply.body?.error !== 'credentials_invalid' || attempt === 5) return reply;
      challenge.seen.add(message.ID);
      // Report the refusal, rather than the wait, when no other matching email arrives.
      try {message = await readMatchingMail();} catch (error) {
        if (error?.message === 'integration.mail_missing' || signal?.aborted) return reply;
        throw error;
      }
    }
  };
}
