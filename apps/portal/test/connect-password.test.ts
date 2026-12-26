import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {accountRequest} from '../src/api.ts';
import {captureEmailProof, captureSetupPairingLink, forgetSetupPairingLink} from '../src/links.ts';

const token = 't'.repeat(43), email = 'ana@example.test';
const box = 'https://cloud.example/login?' + new URLSearchParams({request_id: '12345678-1234-4234-8234-123456789abc',
  state: 's'.repeat(43), code_challenge: 'c'.repeat(43), code_challenge_method: 'S256'});
const after = (values: Record<string, string>) => '#' + new URLSearchParams(values);
const proved = after({email_token: token});

function tab(t: TestContext) {
  const items = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {configurable: true, value: {getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); }, removeItem: (key: string) => { items.delete(key); }}});
  t.after(() => { Reflect.deleteProperty(globalThis, 'sessionStorage'); });
  return {kept: () => [...items.values()].join(' ')};
}
/** Reads an address in the order the page does. */
function open(address: string) {
  const url = new URL(address);
  return captureEmailProof(url, !!captureSetupPairingLink(url));
}

test('a proved token opens with a live request, and a reload finds it again', t => {
  const {kept} = tab(t);
  assert.equal(open(box + proved), token);
  assert.equal(open('https://cloud.example/login'), token);
  assert.equal(kept().includes(token), true);
});

test('an address beside the token is neither read nor kept', t => {
  const {kept} = tab(t);
  assert.equal(open(box + after({email_token: token, email})), token);
  assert.equal(kept().includes(email), false);
});

for (const [name, address] of [
  ['no request', 'https://cloud.example/login' + proved],
  ['another page', 'https://cloud.example/signup' + proved],
  ['a short token', box + after({email_token: 'short'})],
  ['no token', box + after({email})],
  ['two tokens', `${box}${proved}&email_token=${token}`],
  ['the token in the query', box + '&email_token=' + token],
] as const)
  test(`${name} opens nothing and keeps nothing`, t => {
    const {kept} = tab(t);
    assert.equal(open(address), undefined);
    assert.equal(kept().includes(token), false);
  });

for (const [name, leave] of [
  ['another page', () => open('https://cloud.example/account')],
  ['a new link from the box', () => open(box)],
  ['a bad link in the same tab', () => open(box + after({email_token: 'short'}))],
  ['forgetting the request', () => forgetSetupPairingLink()],
] as const)
  test(`the tab forgets the token on ${name}`, t => {
    const {kept} = tab(t);
    open(box + proved);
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
