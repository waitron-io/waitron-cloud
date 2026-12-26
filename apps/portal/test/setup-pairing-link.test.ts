import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AuthenticatorController} from '../src/authenticator-controller.ts';
import {captureEmailProof, captureSetupPairingLink} from '../src/links.ts';
import {translations} from '../src/locale.ts';

const hour = 3_600_000, day = 86_400_000;
const link = {requestId: '12345678-1234-4234-8234-123456789abc', state: 's'.repeat(43), codeChallenge: 'c'.repeat(43)};
const opened = new URL('https://cloud.example/login?' + new URLSearchParams({request_id: link.requestId, state: link.state,
  code_challenge: link.codeChallenge, code_challenge_method: 'S256'}));
const reloaded = new URL('https://cloud.example/login');

function tab(t: {after(fn: () => void): void}, blocked = false) {
  const items = new Map<string, string>(), refuse = () => { throw new DOMException('blocked', 'SecurityError'); };
  Object.defineProperty(globalThis, 'sessionStorage', {configurable: true, value: blocked
    ? {getItem: refuse, setItem: refuse, removeItem: refuse}
    : {getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); },
      removeItem: (key: string) => { items.delete(key); }}});
  t.after(() => { Reflect.deleteProperty(globalThis, 'sessionStorage'); });
}

test('a tab counts one hour from opening the request and keeps it a day longer, only to return it', t => {
  tab(t);
  t.mock.timers.enable({apis: ['Date'], now: 1_000_000});
  const endsAt = 1_000_000 + hour;
  assert.deepEqual(captureSetupPairingLink(opened), {link, endsAt});
  t.mock.timers.setTime(endsAt + 1);
  assert.deepEqual(captureSetupPairingLink(reloaded), {link, endsAt}, 'a reload does not extend it');
  t.mock.timers.setTime(endsAt + day - 1);
  assert.deepEqual(captureSetupPairingLink(reloaded), {link, endsAt});
  t.mock.timers.setTime(endsAt + day);
  assert.equal(captureSetupPairingLink(reloaded), undefined);
  t.mock.timers.setTime(endsAt);
  assert.equal(captureSetupPairingLink(reloaded), undefined, 'it is removed, not only hidden');
});

test('a reload keeps a request stored as {requestId, state, codeChallenge, expiresAt}', t => {
  tab(t);
  const expiresAt = Date.now() + 60_000;
  sessionStorage.setItem('cloud.setupPairing', JSON.stringify({...link, expiresAt}));
  assert.deepEqual(captureSetupPairingLink(reloaded), {link, endsAt: expiresAt});
});

test('the page for a forgotten password keeps the request, and the account page forgets it', t => {
  tab(t);
  const {endsAt} = captureSetupPairingLink(opened)!;
  assert.deepEqual(captureSetupPairingLink(new URL('https://cloud.example/forgot-password')), {link, endsAt});
  assert.deepEqual(captureSetupPairingLink(reloaded), {link, endsAt});
  assert.equal(captureSetupPairingLink(new URL('https://cloud.example/account')), undefined);
  assert.equal(captureSetupPairingLink(reloaded), undefined);
});

test('the page that saves a new password shows nothing of the request but keeps it for the sign-in, and forgets the emailed code', t => {
  tab(t);
  const {endsAt} = captureSetupPairingLink(opened)!, reset = new URL('https://cloud.example/reset-password');
  sessionStorage.setItem('cloud.emailProof', 't'.repeat(43));
  assert.equal(captureEmailProof(reset, !!captureSetupPairingLink(reset)), undefined);
  assert.deepEqual(captureSetupPairingLink(reloaded), {link, endsAt});
  assert.equal(captureEmailProof(reloaded, true), undefined);
});

test('with tab storage blocked the open page keeps the request and a reload is a plain sign-in page', t => {
  tab(t, true);
  assert.deepEqual(captureSetupPairingLink(opened)?.link, link);
  assert.equal(captureSetupPairingLink(reloaded), undefined);
});

test('an authenticator sign-in for a request someone else took says the request is unavailable', async () => {
  const controller = new AuthenticatorController(() => {},
    async () => ({ok: false, status: 400, code: 'pairing_unavailable', retryAfterMs: 0}));
  controller.challenge = {factorRequired: true, challengeToken: 'A'.repeat(43), expiresAt: '2030-01-01T00:00:00.000Z'};
  controller.proofCode = '123456';
  assert.equal(await controller.completeLogin(link), false);
  assert.equal(controller.error, 'connectTaken');
});

test('the page never shows how long a request lasts', () => {
  for (const copy of Object.values(translations)) assert.doesNotMatch(copy.pairSetupEmail, /\d|minut/i);
});
