import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AuthenticatorController} from '../src/authenticator-controller.ts';
import {captureSetupPairingLink, changeSetupRecord, keepSetupLocale, openSetupLink, provedToken, setupRecord, storeSetupPairingLink} from '../src/links.ts';
import {translations} from '../src/locale.ts';

const hour = 3_600_000, day = 86_400_000;
const link = {requestId: '12345678-1234-4234-8234-123456789abc', state: 's'.repeat(43), codeChallenge: 'c'.repeat(43)};
const opened = new URL('https://cloud.example/login?' + new URLSearchParams({request_id: link.requestId, state: link.state,
  code_challenge: link.codeChallenge, code_challenge_method: 'S256'}));
const reloaded = new URL('https://cloud.example/login');

/** As main.ts does, before any page opens. */
const follow = (url: URL) => openSetupLink(url) ? captureSetupPairingLink(new URL('/connect-box', url)) : undefined;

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
  assert.deepEqual(follow(opened), {link, endsAt});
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
  const {endsAt} = follow(opened)!;
  assert.deepEqual(captureSetupPairingLink(new URL('https://cloud.example/forgot-password')), {link, endsAt});
  assert.deepEqual(captureSetupPairingLink(reloaded), {link, endsAt});
  assert.equal(captureSetupPairingLink(new URL('https://cloud.example/account')), undefined);
  assert.equal(captureSetupPairingLink(reloaded), undefined);
});

test('the page that saves a new password shows nothing of the request but keeps it for the sign-in, and forgets the emailed code', t => {
  tab(t);
  const {endsAt} = follow(opened)!, reset = new URL('https://cloud.example/reset-password');
  changeSetupRecord({token: 't'.repeat(43), step: 'proved'});
  assert.equal(provedToken(), 't'.repeat(43));
  assert.equal(captureSetupPairingLink(reset), undefined);
  assert.deepEqual(captureSetupPairingLink(reloaded), {link, endsAt});
  assert.equal(provedToken(), undefined);
});

test('with tab storage blocked the link opens no page of a box', t => {
  tab(t, true);
  assert.equal(openSetupLink(opened), false);
  assert.equal(captureSetupPairingLink(reloaded), undefined);
});

test("only the box's own link on the sign-in page is one", t => {
  tab(t);
  for (const path of ['/signup', '/connect-box', '/account']) assert.equal(openSetupLink(new URL(path + opened.search, opened)), false);
  assert.equal(setupRecord(), undefined);
  assert.equal(openSetupLink(opened), true);
  assert.equal(openSetupLink(reloaded), false);
  assert.deepEqual(captureSetupPairingLink(reloaded)?.link, link, 'the plain sign-in page leaves the box alone');
});

const more = {box: 'box-cfac', email: 'ana@example.test', locale: 'es', token: 't'.repeat(43), step: 'proved'} as const;
const after = (values: Record<string, string>, from = opened) => new URL('#' + new URLSearchParams(values), from);
const other = new URL(opened);
other.searchParams.set('request_id', '87654321-1234-4234-8234-123456789abc');

test("the box's link brings its name, the email and the language, and nothing else", t => {
  tab(t);
  const {box, email, locale} = more, now = Date.now();
  const captured = follow(after({box, email, lang: locale, token: more.token, email_token: more.token, step: 'proved', resendAt: '9'}))!;
  assert.deepEqual([captured.link, captured.endsAt >= now + hour], [link, true]);
  assert.deepEqual(setupRecord(), {...link, expiresAt: captured.endsAt, box, email, locale});
  assert.equal(openSetupLink(after({box: 'box-0000', email, lang: locale}, new URL('https://cloud.example/login'))), false);
  assert.equal(setupRecord()?.box, box, 'a page after the # alone changes nothing');
});

for (const [field, name, bad] of [
  ['box', 'box', ['box-CFAC', 'box-cfa', 'box-cfacd', 'xbox-cfac', 'box-cfac\n', '<b>box-cfac</b>', '']],
  ['email', 'email', ['ana', 'ana@example', '<b>ana</b>@example.test', '']],
  ['locale', 'lang', ['fr', 'EN', '']],
] as const) for (const value of bad)
  test(`a link whose ${name} is ${JSON.stringify(value)} loses only that`, t => {
    tab(t);
    const {box, email, locale} = more, {endsAt} = follow(after({box, email, lang: locale, [name]: value}))!;
    const kept: Partial<ReturnType<typeof setupRecord>> = {...link, expiresAt: endsAt, box, email, locale};
    delete kept![field];
    assert.deepEqual(setupRecord(), kept);
  });

test('a value that comes twice in the link is dropped', t => {
  tab(t);
  follow(new URL(after({box: more.box, email: more.email}) + '&box=box-0000&email=eva%40example.test'));
  assert.deepEqual([setupRecord()?.box, setupRecord()?.email], [undefined, undefined]);
});

test('a stored field that is not as the page writes it is dropped alone, and without the request nothing is left', t => {
  tab(t);
  const now = 1_000_000, whole = {...link, expiresAt: now + hour, ...more, resendAt: now + 30_000};
  t.mock.timers.enable({apis: ['Date'], now});
  const store = (change: object) => { sessionStorage.setItem('cloud.setupPairing', JSON.stringify({...whole, ...change})); };
  store({});
  assert.deepEqual(setupRecord(), whole);
  for (const [field, value] of [['box', 7], ['email', {}], ['locale', 'fr'], ['token', 'short'], ['step', 'done'], ['resendAt', 'soon']] as const) {
    store({[field]: value});
    const kept: Partial<typeof whole> = {...whole};
    delete kept[field];
    assert.deepEqual(setupRecord(), kept, field);
  }
  for (const change of [{requestId: 'x'}, {state: 'x'}, {codeChallenge: 'x'}, {expiresAt: 'x'}]) {
    store(change);
    assert.equal(setupRecord(), undefined);
  }
});

test('the wait for another code is never read as more than 60 seconds', t => {
  tab(t);
  t.mock.timers.enable({apis: ['Date'], now: 10 * hour});
  follow(opened);
  changeSetupRecord({resendAt: 10 * hour + 45_000});
  assert.equal(setupRecord()?.resendAt, 10 * hour + 45_000);
  t.mock.timers.setTime(9 * hour);
  assert.equal(setupRecord()?.resendAt, 9 * hour + 60_000, 'the clock went back');
});

test('the same request again changes nothing, its end included', t => {
  tab(t);
  t.mock.timers.enable({apis: ['Date'], now: 1_000_000});
  const {box, email, token, step} = more, endsAt = 1_000_000 + hour;
  follow(after({box, email, lang: 'es'}));
  changeSetupRecord({token, step});
  t.mock.timers.setTime(1_000_000 + 50 * 60_000);
  assert.deepEqual(follow(after({box: 'box-0000', email: 'eva@example.test', lang: 'en'})), {link, endsAt});
  assert.deepEqual(setupRecord(), {...link, expiresAt: endsAt, box, email, locale: 'es', token, step});
  keepSetupLocale();
  assert.deepEqual(follow(after({lang: 'es'})), {link, endsAt}, 'nor the language that the person picked');
  assert.equal(setupRecord()?.locale, undefined);
});

for (const field of ['request_id', 'state', 'code_challenge'])
  test(`a link with another ${field} starts a record of its own`, t => {
    tab(t);
    t.mock.timers.enable({apis: ['Date'], now: 1_000_000});
    follow(after({box: more.box, email: more.email, lang: 'es'}));
    changeSetupRecord({token: more.token, step: 'proved', resendAt: 1_030_000});
    t.mock.timers.setTime(2_000_000);
    const second = new URL(opened);
    second.searchParams.set(field, field === 'request_id' ? other.searchParams.get(field)! : 'z'.repeat(43));
    const query = second.searchParams;
    follow(after({box: 'box-0000'}, second));
    assert.deepEqual(setupRecord(), {requestId: query.get('request_id'), state: query.get('state'), codeChallenge: query.get('code_challenge'),
      expiresAt: 2_000_000 + hour, box: 'box-0000'});
  });

test('a malformed link forgets everything', t => {
  tab(t);
  follow(after({box: more.box, email: more.email}));
  assert.equal(openSetupLink(new URL('https://cloud.example/login?request_id=x')), false);
  assert.equal(sessionStorage.getItem('cloud.setupPairing'), null);
});

test('the page for a new account forgets the box', t => {
  tab(t);
  follow(opened);
  assert.equal(captureSetupPairingLink(new URL('https://cloud.example/signup')), undefined);
  assert.equal(sessionStorage.getItem('cloud.setupPairing'), null);
});

for (const path of ['/forgot-password', '/reset-password'])
  test(`${path} keeps the box and forgets the emailed code and its wait`, t => {
    tab(t);
    const {box, email, locale, token} = more, {endsAt} = follow(after({box, email, lang: locale}))!;
    changeSetupRecord({token, step: 'code', resendAt: Date.now() + 30_000});
    captureSetupPairingLink(new URL(path, opened));
    assert.deepEqual(setupRecord(), {...link, expiresAt: endsAt, box, email, locale});
  });

for (const path of ['/connect-box', '/login'])
  test(`${path} keeps the whole record`, t => {
    tab(t);
    follow(after({box: more.box}));
    changeSetupRecord({token: more.token, step: 'code', resendAt: Date.now() + 30_000});
    const before = sessionStorage.getItem('cloud.setupPairing');
    assert.deepEqual(captureSetupPairingLink(new URL(path, reloaded))?.link, link);
    assert.equal(sessionStorage.getItem('cloud.setupPairing'), before);
  });

test('a corrected end changes the end alone, even where the clock had made the record look old', t => {
  tab(t);
  t.mock.timers.enable({apis: ['Date'], now: 1_000_000});
  follow(after({box: more.box, email: more.email}));
  changeSetupRecord({token: more.token, step: 'code'});
  t.mock.timers.setTime(1_000_000 + 30 * day);
  storeSetupPairingLink(link, Date.now() + 60_000);
  assert.deepEqual(setupRecord(), {...link, expiresAt: Date.now() + 60_000, box: more.box, email: more.email, token: more.token, step: 'code'});
});

test('a corrected end of a request that the tab has replaced or forgotten changes nothing', t => {
  tab(t);
  follow(opened);
  follow(after({box: more.box}, other));
  const before = setupRecord();
  assert.equal(before?.requestId, other.searchParams.get('request_id'));
  storeSetupPairingLink(link, Date.now() + 60_000);
  assert.deepEqual(setupRecord(), before);
  captureSetupPairingLink(new URL('https://cloud.example/account'));
  storeSetupPairingLink(link, Date.now() + 60_000);
  assert.equal(sessionStorage.getItem('cloud.setupPairing'), null);
});

test('nothing is kept without a request, and only an entered code opens its pages', t => {
  tab(t);
  changeSetupRecord({email: more.email});
  assert.equal(setupRecord(), undefined);
  follow(opened);
  changeSetupRecord({token: more.token});
  assert.equal(provedToken(), undefined);
  changeSetupRecord({step: 'code'});
  assert.equal(provedToken(), undefined);
  changeSetupRecord({step: 'proved'});
  assert.equal(provedToken(), more.token);
});

test('an authenticator sign-in for a request someone else took says the request is unavailable', async () => {
  const controller = new AuthenticatorController(() => {},
    async () => ({ok: false, status: 400, code: 'pairing_unavailable', retryAfterMs: 0}));
  controller.challenge = {factorRequired: true, challengeToken: 'A'.repeat(43), expiresAt: '2030-01-01T00:00:00.000Z'};
  controller.proofCode = '123456';
  assert.equal(await controller.completeLogin(link), false);
  assert.equal(controller.error, 'connectTaken');
});

test('no sentence of the first page or the password page says how long a request lasts', () => {
  for (const c of Object.values(translations))
    for (const sentence of [c.pairSetupSignIn, c.connectBox, c.connectHaveAccount, c.passkeySignIn, c.connectUsePassword, c.forgot, c.pairSetupBack, c.connectTaken])
      assert.doesNotMatch(sentence, /\d|minut|hour|hora/i);
});
