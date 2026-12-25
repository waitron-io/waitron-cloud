import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, writeFile, rmdir, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const load = () => import('./test-cloud-integration.mjs').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url?.endsWith('/test-cloud-integration.mjs')) return {};
  throw error;
});

test('client proof refuses mutable image references before creating resources', async () => {
  const {runTestCloudClients} = await load();
  assert.equal(typeof runTestCloudClients, 'function', 'The genuine client proof is not implemented');
  for (const options of [{}, {image: 'cloud:latest', waitronImage: 'waitron:latest'}, {image: 'sha256:' + 'a'.repeat(64), waitronImage: 'waitron:latest'}]) {
    await assert.rejects(runTestCloudClients(options), /integration\.image_invalid/);
  }
});

test('protected inventory permits another lane to finish its temporary containers', async () => {
  const {checkProtectedContainers} = await load();
  assert.equal(typeof checkProtectedContainers, 'function', 'Protected inventory comparison is not implemented');
  const permanent = 'a'.repeat(64), temporary = 'b'.repeat(64);
  assert.equal(checkProtectedContainers([permanent + ' true 2026-10-20', temporary + ' true 2026-10-23'], [permanent + ' true 2026-10-20'], [permanent]), true);
  for (const after of [[], [permanent + ' false 2026-10-20'], [permanent + ' true 2026-10-23']]) assert.throws(() => checkProtectedContainers([permanent + ' true 2026-10-20'], after, [permanent]), /integration\.protected_container_changed/);
  assert.throws(() => checkProtectedContainers([], [], [permanent]), /integration\.protected_container_missing/);
});

test('malformed private replies fail without including their contents', async () => {
  const {parseIntegrationJson} = await load();
  assert.equal(typeof parseIntegrationJson, 'function', 'Private reply decoding is not implemented');
  assert.deepEqual(parseIntegrationJson('{"status":"ready"}'), {status: 'ready'});
  assert.throws(() => parseIntegrationJson('{"token":"PRIVATE_ACCOUNT_CANARY"}trailing'), error => {
    assert.equal(error.message, 'integration.invalid_json');
    assert.equal(String(error.stack).includes('PRIVATE_ACCOUNT_CANARY'), false);
    return true;
  });
});

test('one failed owned cleanup cannot leave other removable resources behind', async () => {
  const {completeCleanup} = await load();
  assert.equal(typeof completeCleanup, 'function', 'Independent cleanup is not implemented');
  const root = await mkdtemp(join(tmpdir(), 'cloud-client-cleanup-'));
  try {
    await mkdir(join(root, 'busy')); await writeFile(join(root, 'busy', 'data'), 'fixture'); await mkdir(join(root, 'removable'));
    await assert.rejects(completeCleanup([
      {phase: 'busy', run: () => rmdir(join(root, 'busy'))},
      {phase: 'removable', run: () => rmdir(join(root, 'removable'))},
    ]), {message: 'integration.cleanup_failed:busy'});
    await assert.rejects(stat(join(root, 'removable')), {code: 'ENOENT'});
    assert.equal((await stat(join(root, 'busy', 'data'))).isFile(), true);
  } finally {await rm(root, {recursive: true, force: true});}
});

function backupsPage(hidden) {
  const pressed = [];
  const file = {
    isVisible: async () => !hidden,
    async waitFor({state}) {if (state === 'visible' && hidden) throw Error('still hidden');},
  };
  return {file, pressed, page: {
    locator: selector => selector === '[data-point="point-1"]' ? file : undefined,
    getByRole: (role, {name, exact}) => ({first: () => ({async click() {
      pressed.push([role, name, exact]); hidden = false;
    }})}),
  }};
}

test('an older backup is reached by pressing Older backups', async () => {
  const {showExitFile} = await load();
  const {page, file, pressed} = backupsPage(true);
  assert.deepEqual(await showExitFile(page, 'point-1', true), {file, olderBackupsPressed: true});
  assert.deepEqual(pressed, [['button', 'Older backups', true]]);
});

test('the newest backup is shown without pressing Older backups', async () => {
  const {showExitFile} = await load();
  const {page, file, pressed} = backupsPage(false);
  assert.deepEqual(await showExitFile(page, 'point-1', false), {file, olderBackupsPressed: false});
  assert.deepEqual(pressed, []);
});

test('a backup in the wrong place stops the rehearsal instead of skipping the button', async () => {
  const {showExitFile} = await load();
  for (const older of [true, false]) {
    const {page, pressed} = backupsPage(!older);
    await assert.rejects(showExitFile(page, 'point-1', older), /integration\.exit_file_place/);
    assert.deepEqual(pressed, []);
  }
});

const wrongCode = {status: 401, body: {error: 'credentials_invalid'}};
async function signInWith({codes, replies, noMail = Error('integration.mail_missing'), signal}) {
  const {createObserverLogin} = await load();
  const inbox = codes.map((code, index) => ({ID: 'mail-' + index, MessageID: '<' + String(index).repeat(36) + '@example.test>',
    Text: 'Code\n' + code + '\nThis single-use code expires on 22 Dec 2026 at 12:04 (Central European Time).'}));
  const sent = [];
  let challenges = 0;
  const login = createObserverLogin({email: 'observer@example.test', password: 'synthetic', mailbox: async () => ({messages: []}),
    async readMail(_email, seen) {
      const message = inbox.find(({ID}) => !seen.has(ID));
      if (!message) throw noMail;
      return message;
    },
    async api(path, body) {
      if (path === '/api/account/login') return {status: 202, body: {emailRequired: true,
        challengeToken: 'challenge-' + ++challenges, expiresAt: '2026-12-22T11:04:40.000Z'}};
      sent.push([body.challengeToken, body.code]);
      return replies[body.code] ?? wrongCode;
    }});
  return {reply: await login(signal), sent};
}

test('observer sign-in reads past a delayed code from the same minute', async () => {
  const accepted = {status: 200, body: {}};
  const {reply, sent} = await signInWith({codes: ['111111', '222222'], replies: {222222: accepted}});
  assert.equal(reply, accepted);
  assert.deepEqual(sent, [['challenge-1', '111111'], ['challenge-1', '222222']]);
});

test('observer sign-in returns the last refusal when no other email arrives', async () => {
  const {reply, sent} = await signInWith({codes: ['111111'], replies: {}});
  assert.equal(reply, wrongCode);
  assert.equal(sent.length, 1);
});

test('observer sign-in reports a mailbox fault instead of the refusal before it', async () => {
  const noMail = new TypeError('mailbox failed');
  await assert.rejects(signInWith({codes: ['111111'], replies: {}, noMail}), error => error === noMail);
});

test('observer sign-in returns the refusal when its time runs out waiting for another email', async () => {
  const signal = AbortSignal.abort();
  const {reply} = await signInWith({codes: ['111111'], replies: {}, noMail: signal.reason, signal});
  assert.equal(reply, wrongCode);
});

test('observer sign-in stops after five refused codes', async () => {
  const {reply, sent} = await signInWith({codes: ['1', '2', '3', '4', '5', '6'].map(digit => digit.repeat(6)), replies: {}});
  assert.equal(reply, wrongCode);
  assert.equal(sent.length, 5);
});

test('observer sign-in returns any other refusal without trying another email', async () => {
  for (const other of [{status: 429, body: {error: 'rate_limited'}}, {status: 503, body: {error: 'temporarily_unavailable'}},
    {status: 401, body: {error: 'session_expired'}}]) {
    const {reply, sent} = await signInWith({codes: ['111111', '222222'], replies: {111111: other}});
    assert.equal(reply, other);
    assert.equal(sent.length, 1);
  }
});

// Removing signup, either real client, lease/configuration exchange or exact cleanup breaks this journey.
test('two demo Waitron venues pair free and paid signup accounts through trusted HTTPS', {
  skip: !process.env.TEST_CLOUD_INTEGRATION_IMAGE || !process.env.TEST_CLOUD_INTEGRATION_WAITRON_IMAGE,
  timeout: 300000,
}, async () => {
  const {runTestCloudClients} = await load();
  assert.equal(typeof runTestCloudClients, 'function', 'The genuine client proof is not implemented');
  const receipt = await runTestCloudClients({image: process.env.TEST_CLOUD_INTEGRATION_IMAGE, waitronImage: process.env.TEST_CLOUD_INTEGRATION_WAITRON_IMAGE, protectedContainerIds: JSON.parse(process.env.TEST_CLOUD_PROTECTED_CONTAINER_IDS ?? '[]')});
  assert.equal(receipt.kind, 'test-cloud-clients');
  assert.equal(receipt.completeIntegration, false);
  assert.equal(receipt.origin, 'https://waitron.local:3000');
  assert.equal(receipt.waitronHead, '8eed667ab0586a3144ed7911b57cf50fcb3b0766');
  assert.deepEqual(receipt.accountMail, {free: 'proved', paid: 'proved', transport: 'mailpit'});
  assert.deepEqual(receipt.clients, {status: 'proved', actions: ['pair', 'renew', 'configuration'], demoVenues: 2, restartIdentity: 'proved'});
  assert.deepEqual(receipt.tls, {untrustedRefused: true, wrongHostnameRefused: true});
  assert.deepEqual(receipt.freeSnapshot, {status: 'proved', httpStatus: 403, error: 'permission_denied', grantIssued: false});
  assert.deepEqual(receipt.organisations.map(value => value.plan), ['free', 'paid']);
  for (const key of ['organisationId', 'venueId', 'installationId', 'streamId', 'stateSha256']) assert.equal(new Set(receipt.organisations.map(value => value[key])).size, 2, key);
  for (const value of receipt.organisations) {
    assert.match(value.stateSha256, /^[a-f0-9]{64}$/);
    assert.equal(value.installationState, 'active');
    assert.equal(value.planRevision, value.plan === 'paid' ? 1 : 0);
  }
  assert.ok(Array.isArray(receipt.restarts), 'The proof must observe each actual container restart');
  assert.equal(receipt.restarts.length, 2);
  for (let i = 0; i < 2; i++) {
    assert.equal(receipt.restarts[i].installationId, receipt.organisations[i].installationId);
    assert.ok(Date.parse(receipt.restarts[i].after) > Date.parse(receipt.restarts[i].before));
  }
  assert.equal(receipt.cleanup.created.length > 0, true);
  assert.deepEqual(receipt.cleanup.removed, receipt.cleanup.created);
  assert.deepEqual(receipt.cleanup.remaining, []);
  assert.equal(receipt.protectedContainersUnchanged, true);
  const text = JSON.stringify(receipt);
  for (const forbidden of ['BEGIN PRIVATE', 'token=', 'password', 'privateKey', 'payload', 'signature', 'lease', 'csrf', 'code', 'cookie']) assert.equal(text.includes(forbidden), false, forbidden);
});

// Observation must preserve the original cookie and process through the final probe.
