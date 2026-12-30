import {openAccountSettings} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import type {BrowserContext, Page} from 'playwright';
import {createAccountRecoveryCodes} from '../../../packages/registration/src/account-recovery-codes.ts';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations, type Copy, type Locale} from '../src/locale.ts';
import {addVirtualAuthenticator, contextSignIn, prepareBrowserActionWindow} from './fixtures.ts';
import {emailedCode, password as fixturePassword, setup, type SetupFixture} from './setup-request-fixture.ts';
import {outsideRecord, readRecord, writeRecord} from './setup-record-fixture.ts';
import type {SetupRecord} from '../src/links.ts';

export const chosen = 'A password chosen after the code';
export const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true}).waitFor();

export const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).click();
export const forgot = (page: Page, c: Copy) => page.getByRole('link', {name: c.forgot, exact: true}).click();
export const redLines = async (page: Page) =>
  (await page.locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
export const spend = 'UPDATE cloud_email_codes SET consumed_at=clock_timestamp()';
/** Every place in the tab that could still hold the token or the email. */
export const kept = (page: Page) => page.evaluate(() => [location.href, JSON.stringify(history.state), ...Object.values(sessionStorage), ...Object.values(localStorage)].join(' '));

/** The token is gone, and the address is in the record alone. */
export async function onlyInRecord(page: Page, token: string, email: string) {
  assert.deepEqual([(await kept(page)).includes(token), (await readRecord(page))?.email, (await outsideRecord(page)).includes(email)], [false, email, false]);
}
/** Once the box is forgotten, the address is nowhere in the tab. */
export async function forgotten(page: Page, origin: string, email: string) {
  await page.goto(origin + '/app.css');
  assert.equal((await kept(page)).includes(email), false);
}

/** The box's link, and openProved, which opens the page that a right emailed code leads to. The account in the fixture has only a password. */
export async function codeEntered(t: Parameters<typeof setup>[0], {account = false, locale = 'en' as Locale, enter = true, address = 'ana@example.test'} = {}) {
  const kit = await setup(t, {locale}), {f} = kit, c = translations[locale];
  const email = account ? kit.email : address;
  async function link() {
    const {authorizationUrl, requestId, redeem} = await kit.start(), query = new URL(authorizationUrl).searchParams;
    const setupPairing = {requestId, state: query.get('state')!, codeChallenge: query.get('code_challenge')!};
    const post = async (path: string, body: object) => {
      const reply = await fetch(`${f.origin}/api/account/email-code/${path}`, {method: 'POST',
        headers: {origin: f.origin, 'content-type': 'application/json'}, body: JSON.stringify({...body, setupPairing})});
      assert.ok(reply.ok, await reply.clone().text());
      return reply.json();
    };
    const {token} = await post('request', {email, locale}) as {token: string};
    if (enter) await post('check', {token, code: await emailedCode(f)});
    const openProved = async (page: Page, more: Partial<SetupRecord> = {}) => {
      await writeRecord(page, f.origin, {...setupPairing, expiresAt: Date.now() + 3_600_000, email, token, step: enter ? 'proved' : 'code', ...more});
      await page.goto(f.origin + '/login');
    };
    /** As in a new tab: the link of a request that this tab already holds changes nothing. */
    const openLink = async (page: Page) => {
      await writeRecord(page, f.origin, undefined);
      await page.goto(authorizationUrl);
      assert.equal((await readRecord(page))?.token, undefined);
    };
    return {token, requestId, redeem, url: authorizationUrl, openProved, openLink};
  }
  const opened = await kit.open(), first = await link();
  return {...kit, ...opened, ...first, email, accountEmail: kit.email, c, link};
}

export const count = async (f: SetupFixture, table: string, where = 'true') =>
  (await f.db.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n;
export const passwordField = (page: Page) => page.locator('wt-input[name=password]');
export const passwordFocused = (page: Page) =>
  page.waitForFunction(() => document.querySelector('wt-input[name=password]')?.shadowRoot?.activeElement?.matches('input'));
export async function sendPassword(page: Page, c: Copy, value = chosen) {
  await page.locator('input[name=password]').fill(value);
  await press(page, c.continue);
}
/** A browser without passkeys, such as CI's, starts the first method with the app and never offers a passkey to sign in with. */
export async function holdPasskeys(t: Parameters<typeof setup>[0], context: BrowserContext, page: Page) {
  const device = await addVirtualAuthenticator(context, page);
  t.after(() => device.close());
}
/** `04`: the address has no account yet. */
export async function atNewPassword(t: Parameters<typeof setup>[0], locale: Locale = 'en') {
  const kit = await codeEntered(t, {locale}), {context, page, openProved, c} = kit;
  await holdPasskeys(t, context, page);
  await openProved(page);
  await heading(page, c.connectCreateTitle);
  return kit;
}

/** Cloud answers the password, but neither its answer nor its cookies arrive. */
export async function loseAnswer(f: SetupFixture, page: Page, lost: 'whole' | 'behind a failing service', status: number) {
  if (lost === 'whole') f.loseAccountReply('/email-code/password');
  else await page.route('**/email-code/password', async route => {
    const {method, headers, postData} = {method: route.request().method(), headers: route.request().headers(), postData: route.request().postData()};
    assert.equal((await fetch(route.request().url(), {method, headers: {...headers, origin: f.origin}, body: postData})).status, status);
    await route.fulfill({status: 502, body: ''});
  }, {times: 1});
}
export const losses = ['whole', 'behind a failing service'] as const;

type Methods = {passkey?: boolean; app?: boolean; codes?: boolean};
/** The address has an account. The device holds its passkey, when it has one. No page of the box is open yet. */
export async function knownAccount(t: Parameters<typeof setup>[0], {passkey = false, app = false, codes = false}: Methods = {}, locale: Locale = 'en') {
  const kit = await codeEntered(t, {account: true, locale}), {f, context, page, email, c} = kit;
  await holdPasskeys(t, context, page);
  let saved: string[] = [], secret = '';
  if (passkey || app) {
    assert.equal((await contextSignIn(f, context, email, fixturePassword, locale)).status(), 200);
    await page.goto(`${f.origin}/account/settings`);
    await openAccountSettings(page, c);
    if (passkey) {
      await prepareBrowserActionWindow(f, page);
      await press(page, c.passkeyAdd);
      await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
    }
    if (app) {
      await prepareBrowserActionWindow(f, page);
      await press(page, c.factorEnable);
      secret = (await page.locator('.factor-secret').textContent())!;
      await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(secret));
      await press(page, c.factorActivate);
      await heading(page, c.factorCodesTitle);
      saved = await page.locator('.factor-codes code').allTextContents();
    }
    await context.clearCookies();
  }
  if (codes) {
    const client = await f.db.pool.connect();
    try { saved = await createAccountRecoveryCodes(client, (await client.query('SELECT account_id FROM cloud_credentials WHERE email=$1', [email])).rows[0].account_id); }
    finally { client.release(); }
  }
  const mails = await count(f, 'email_outbox');
  kit.calls.length = 0;
  return {...kit, codes: saved, secret, mails};
}
/** `12`: the page after the emailed code, for that account. */
export async function atKnownAccount(...options: Parameters<typeof knownAccount>) {
  const kit = await knownAccount(...options);
  await kit.openProved(kit.page);
  await heading(kit.page, kit.c.connectKnownTitle);
  return kit;
}
export const buttons = (page: Page) => page.locator('main wt-button').evaluateAll(all => all.map(button => [button.textContent!.trim(), button.getAttribute('variant')]));
/** For an account with a passkey: any other shows the password field at once. */
export async function usePassword(page: Page, c: Copy, value = fixturePassword) {
  await press(page, c.connectUsePassword);
  await sendPassword(page, c, value);
}
