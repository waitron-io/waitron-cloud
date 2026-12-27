import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {accountRequest} from '../src/api.ts';
import {captureSetupPairingLink, changeSetupRecord, forgetEmailProof, forgetSetupPairingLink, openSetupLink, provedToken} from '../src/links.ts';

const token = 't'.repeat(43), email = 'ana@example.test';
const box = 'https://cloud.example/login?' + new URLSearchParams({request_id: '12345678-1234-4234-8234-123456789abc',
  state: 's'.repeat(43), code_challenge: 'c'.repeat(43), code_challenge_method: 'S256'});
const after = (values: Record<string, string>) => '#' + new URLSearchParams(values);

function tab(t: TestContext) {
  const items = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {configurable: true, value: {getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); }, removeItem: (key: string) => { items.delete(key); }}});
  t.after(() => { Reflect.deleteProperty(globalThis, 'sessionStorage'); });
  return {kept: () => [...items.values()].join(' ')};
}
/** Reads an address as the portal does: the box's own link passes on to /connect-box. */
function open(address: string) {
  const url = new URL(address);
  return captureSetupPairingLink(openSetupLink(url) ? new URL('/connect-box', url) : url) && provedToken();
}
function prove() {
  open(box);
  changeSetupRecord({token, step: 'proved'});
}

test('an entered code opens with a live request, and a reload finds it again', t => {
  const {kept} = tab(t);
  prove();
  assert.equal(open('https://cloud.example/login'), token);
  assert.equal(open('https://cloud.example/login'), token);
  assert.equal(kept().includes(token), true);
});

for (const [name, address] of [
  ['an email_token in the link', box + after({email_token: token})],
  ['an email_token beside an address', box + after({email_token: token, email})],
  ['an email_token without a request', 'https://cloud.example/login' + after({email_token: token})],
  ['an email_token on another page', 'https://cloud.example/signup' + after({email_token: token})],
  ['a token under the name of the record', box + after({token, step: 'proved'})],
  ['no token', box + after({email})],
  ['two tokens', `${box}${after({email_token: token})}&email_token=${token}`],
  ['the token in the query', box + '&email_token=' + token],
] as const)
  test(`${name} opens nothing, and no token is kept`, t => {
    const {kept} = tab(t);
    assert.equal(open(address), undefined);
    assert.equal(kept().includes(token), false);
  });

test('a short token in the record opens nothing', t => {
  tab(t);
  open(box);
  changeSetupRecord({token: 'short', step: 'proved'});
  assert.equal(open('https://cloud.example/login'), undefined);
});

for (const [name, leave] of [
  ['another page', () => open('https://cloud.example/account')],
  ["another box's link", () => open(box.replace('12345678', '87654321'))],
  ['a bad link in the same tab', () => open(box + '&email_token=short')],
  ['forgetting the request', () => forgetSetupPairingLink()],
  ['using it', () => forgetEmailProof()],
] as const)
  test(`the tab forgets the token on ${name}`, t => {
    const {kept} = tab(t);
    prove();
    assert.equal(kept().includes(token), true);
    leave();
    assert.equal(kept().includes(token), false);
  });

const reply = (t: TestContext, status: number, body: unknown) =>
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), {status}));
const unexpected = {ok: false, status: 503, code: 'unexpected_response', retryAfterMs: 0};
const step = {challengeToken: 'A'.repeat(43), expiresAt: '2030-01-01T00:00:00.000Z'};
for (const [path, status, body] of [
  ['check', 200, {email, account: false}], ['check', 200, {email, account: true, passkey: false}], ['check', 200, {email, account: true, passkey: true}],
  ['password', 201, {accountId: 'new', setupTied: false}], ['password', 200, {accountId: 'old', setupTied: true}],
  ['password', 200, {accountId: 'old', setupTied: false}], ['password', 202, {factorRequired: true, ...step}],
  ['password', 202, {recoveryRequired: true, ...step}],
] as const)
  test(`the page accepts ${status} ${JSON.stringify(body)} from ${path}`, async t => {
    reply(t, status, body);
    assert.deepEqual(await accountRequest('/email-code/' + path, {}), {ok: true, value: body});
  });
for (const [path, status, body] of [
  ['check', 200, {}], ['check', 200, {email, account: true}], ['check', 200, {email, account: false, passkey: true}], ['check', 202, {email, account: false}],
  ['check', 200, {account: false}], ['check', 200, {account: true, passkey: true}], ['check', 200, {email: '<b>ana</b>@example.test', account: false}], ['check', 200, {email: 7, account: false}],
  ['password', 201, {accountId: 'new', setupTied: true}], ['password', 201, {accountId: 'new'}], ['password', 200, {accountId: ''}],
  ['password', 202, {emailRequired: true, ...step}], ['password', 202, {factorRequired: true}], ['request', 202, {token}],
] as const)
  test(`the page refuses ${status} ${JSON.stringify(body)} from ${path}`, async t => {
    reply(t, status, body);
    assert.deepEqual(await accountRequest('/email-code/' + path, {}), unexpected);
  });

for (const [path, status, code, passes] of [
  ['/email-code/check', 400, 'email_code_ended', true], ['/email-code/check', 400, 'email_code_invalid', true],
  ['/email-code/password', 400, 'email_code_ended', true], ['/email-code/password', 429, 'signup_rate_limited', true],
  ['/email-code/password', 429, 'signup_domain_limited', true], ['/login', 400, 'email_code_ended', false],
  ['/email-code/password', 400, 'signup_domain_limited', false], ['/email-code/check', 429, 'signup_rate_limited', false],
] as const)
  test(`${status} ${code} from ${path} ${passes ? 'reaches the page' : 'is not expected there'}`, async t => {
    reply(t, status, {error: code});
    const result = await accountRequest(path, {});
    assert.equal(!result.ok && result.code, passes ? code : 'unexpected_response');
  });
