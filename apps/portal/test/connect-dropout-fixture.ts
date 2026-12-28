import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Page} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import type {Copy} from '../src/locale.ts';
import {press} from './connect-password-fixture.ts';
import {password as fixturePassword, type SetupFixture} from './setup-request-fixture.ts';

export const failedReturn = (page: Page) => page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/authorize'));
/** The next return to the box gets no answer. */
export const dropReturn = (page: Page, times = 1) => page.route('**/pairing/authorize', route => route.abort(), {times});
/** Cloud answers the passkey, but the page never sees the answer. */
export const losePasskeyAnswer = (page: Page) =>
  page.route('**/passkeys/authentication/verify', async route => { await route.fetch(); await route.abort(); }, {times: 1});
export async function reloadWithoutSession(page: Page, times?: number) {
  await page.route('**/api/account/session', route => route.abort(), {times});
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/api/account/session'));
  await page.reload();
  await failed;
}
/** Another account in the same browser's reach, with the same password as the fixture's. */
export async function otherAccount(f: SetupFixture) {
  const other = {id: randomUUID(), email: `other-${randomUUID()}@example.test`};
  await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [other.id]);
  await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,$3,clock_timestamp())', [other.id, other.email, await hashSecret(fixturePassword)]);
  return other;
}
/** On the password page of a waiting box. */
export async function logIn(page: Page, c: Copy, email: string, password = fixturePassword) {
  await page.getByLabel(c.email).fill(email);
  await page.locator('input[name=password]').fill(password);
  await press(page, c.continue);
}
export const redLineFocused = (page: Page) => page.waitForFunction(() => document.activeElement?.shadowRoot?.activeElement?.hasAttribute('data-error'));
export const tooMany = (seconds: number) => ({status: 429, headers: {'retry-after': String(seconds)}, json: {error: 'rate_limited'}});
/** The person comes back to this tab, and the page asks again who is signed in. */
export const lookAgain = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
/** The page hears who is signed in now. */
export async function hearSession(page: Page, how: () => Promise<unknown> = () => lookAgain(page), status = 200) {
  const [heard] = await Promise.all([page.waitForResponse('**/api/account/session'), how()]);
  assert.equal(heard.status(), status);
  await page.waitForTimeout(300);
}
