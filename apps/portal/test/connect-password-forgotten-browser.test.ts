import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page} from 'playwright';
import type {Copy} from '../src/locale.ts';
import {mailFor} from './fixtures.ts';
import {returned} from './setup-request-fixture.ts';
import {atKnownAccount, chosen, codeEntered, forgot, forgotten, heading, onlyInRecord, press} from './connect-password-fixture.ts';

for (const [name, leave, path] of [
  ['another address', (page: Page, c: Copy) => press(page, c.changeEmail), '/connect-box'],
  ['a forgotten password', forgot, '/forgot-password'],
] as const)
  test(`${name} leads to its page, and the token is forgotten and the address stays in the record alone`, async t => {
    const {f, page, token, email, c} = await atKnownAccount(t, {passkey: true});
    await leave(page, c);
    await page.waitForURL(f.origin + path);
    await page.locator('input[name=email]').waitFor();
    await onlyInRecord(page, token, email);
    assert.equal(await page.locator('input[name=email]').inputValue(), email);
    await page.goto(f.origin + '/login');
    await page.locator('input[name=password]').waitFor();
    await press(page, c.pairSetupBack);
    await returned(page);
    await forgotten(page, f.origin, email);
  });

for (const locale of ['en', 'es'] as const)
  test(`${locale}: a forgotten password keeps the waiting box and fills in the address, which is sent only when asked`, async t => {
    const {f, page, calls, email, signIn, c} = await atKnownAccount(t, {}, locale);
    const sent: string[] = [];
    page.on('request', request => { sent.push(decodeURIComponent(`${request.url()} ${request.headers().referer} ${request.postData()}`)); });
    calls.length = 0;
    await forgot(page, c);
    await heading(page, c.forgot);
    assert.equal(await page.locator('input[name=email]').inputValue(), email);
    assert.equal(page.url(), f.origin + '/forgot-password');
    await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual([calls, sent.filter(request => request.includes(email))], [[], []]);
    await press(page, c.sendReset);
    await heading(page, c.checkEmail);
    // Nothing sends the owner of a waiting box to a sign-up any more.
    assert.equal(await page.locator('main a').count(), 1);
    assert.deepEqual([calls, sent.filter(request => request.includes(email)).length], [['/password-reset/request'], 1]);
    await page.getByRole('link', {name: c.login, exact: true}).click();
    await heading(page, c.pairSetupSignIn);
    await signIn(page);
    await heading(page, c.connectTitle);
  });

test('the page for a forgotten password can still cancel and return to the box, also after a reload', async t => {
  const {page, requestId, c} = await atKnownAccount(t);
  await forgot(page, c);
  await heading(page, c.forgot);
  await page.reload();
  await press(page, c.pairSetupBack);
  const back = await returned(page);
  assert.deepEqual([back.get('error'), back.get('request_id')], ['access_denied', requestId]);
});

test('a password reset from its email in the same tab leads back to the sign-in of the waiting box', async t => {
  const {f, page, email, c} = await atKnownAccount(t);
  await forgot(page, c);
  await press(page, c.sendReset);
  await heading(page, c.checkEmail);
  await f.drainMail();
  const link = (await mailFor(email, 'Reset your Waitron Cloud password', f.mailEvidence)).match(/http:\/\/localhost:[^\s]+/)?.[0];
  assert.ok(link);
  await page.goto(link);
  await heading(page, c.reset);
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
  await page.locator('input[name=password]').fill(chosen);
  await press(page, c.savePassword);
  await page.getByText(c.resetReady, {exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
  await page.getByRole('link', {name: c.login, exact: true}).click();
  await page.locator('input[name=password]').waitFor();
  assert.equal(await page.locator('h1').textContent(), c.pairSetupSignIn);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
});

test('without a waiting box the page for a forgotten password starts empty and offers no way back to one', async t => {
  const {f, page, c} = await codeEntered(t);
  await page.goto(f.origin + '/login');
  await forgot(page, c);
  await heading(page, c.forgot);
  assert.equal(await page.locator('input[name=email]').inputValue(), '');
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
});
