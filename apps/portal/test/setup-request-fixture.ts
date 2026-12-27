import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomBytes, randomUUID} from 'node:crypto';
import type {BrowserContext, Page} from 'playwright';
import {SetupPairingStore, SignupStore} from '@waitron-cloud/registration';
import {emailLoginPolicy} from '../../../packages/account-http/test/fixtures.ts';
import {translations, type Copy, type Locale} from '../src/locale.ts';
import {completeBrowserEmail, startPortalFixture} from './fixtures.ts';
import {siteverify} from './turnstile-fixture.ts';

export const password = 'A synthetic setup owner password';
export const redirectUri = 'https://box.example.test/cloud/pairing/callback';

/** An account with only a password, and a box that can ask to be connected. */
export async function setup(t: {after(fn: () => Promise<void>): void}, {requireEnrollment = false, locale = 'en' as Locale, browserCheck = false} = {}) {
  const c = translations[locale];
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const f = await startPortalFixture(undefined, undefined,
    {keys: {activeKeyId: 'browser', keys: {browser: 'ac'.repeat(32)}}, policy: emailLoginPolicy},
    undefined, requireEnrollment, undefined, undefined, undefined, undefined, {publicKey, redirectUri}, browserCheck ? siteverify : undefined);
  t.after(() => f.close());
  const email = `hour-${randomUUID()}@example.test`, signup = new SignupStore(f.db.pool, f.db.outbox);
  await signup.request(email);
  const mail = f.db.outbox.open((await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='verification'")).rows[0]);
  assert.ok('token' in mail);
  await signup.complete(mail.token, {password, organisationName: 'Café Sol', legalBusinessName: 'Sol SL', countryCode: 'ES'});
  async function start() {
    const requestId = randomUUID(), state = randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url');
    const {authorizationUrl} = await new SetupPairingStore(f.db.pool).start({origin: f.origin, requestId, publicKey,
      issuedAt: Date.now(), action: 'start', args: [redirectUri, state, createHash('sha256').update(verifier).digest('base64url')]});
    /** What Cloud answers the box when it brings the code. */
    const redeem = (code: string) => new SetupPairingStore(f.db.pool).redeem({origin: f.origin, requestId, publicKey,
      issuedAt: Date.now(), action: 'redeem', args: [code, verifier]}, {publicKey, redirectUri});
    return {requestId, authorizationUrl, redeem};
  }
  const expire = (requestId: string) => f.db.pool.query(`UPDATE setup_pairing_attempts
    SET started_at=started_at-interval '1 hour',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`, [requestId]);
  async function open(context?: BrowserContext) {
    context ??= await f.browser.newContext({locale});
    const page = await context.newPage(), calls: string[] = [];
    page.setDefaultTimeout(8000);
    page.on('request', request => { if (request.method() === 'POST') calls.push(new URL(request.url()).pathname.replace('/api/account', '')); });
    await page.route('https://box.example.test/**', route => route.fulfill({contentType: 'text/plain', body: 'Waitron'}));
    return {context, page, calls};
  }
  /** With the password: from the box's link, or on the page that already asks for one. */
  async function signIn(page: Page) {
    await sendLogin(page, c, email);
    await completeBrowserEmail(f, page, email, locale);
  }
  return {f, email, start, expire, open, signIn};
}
/** From the page that the box's link opens. */
export async function toPassword(page: Page, c: Copy) {
  await page.getByRole('button', {name: c.connectUsePassword, exact: true}).click();
  await page.locator('input[name=password]').waitFor();
}
export async function sendLogin(page: Page, c: Copy, email: string, value = password) {
  await page.getByLabel(c.email).waitFor();
  if (new URL(page.url()).pathname === '/connect-box') await toPassword(page, c);
  await page.getByLabel(c.email).fill(email);
  await page.locator('input[name=password]').fill(value);
  const boxWaits = await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count();
  await page.getByRole('button', {name: boxWaits ? c.continue : c.login, exact: true}).click();
}
/** The code in the last email of a waiting box. */
export async function emailedCode(f: SetupFixture) {
  const {rows} = await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='email_code' ORDER BY created_at DESC LIMIT 1");
  return (f.db.outbox.open(rows[0]) as {code: string}).code;
}
export async function returned(page: Page) {
  await page.waitForURL(redirectUri + '?**');
  return new URL(page.url()).searchParams;
}

export type SetupFixture = Awaited<ReturnType<typeof startPortalFixture>>;
