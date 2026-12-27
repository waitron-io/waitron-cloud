import type {Page} from 'playwright';
import type {Copy} from '../src/locale.ts';
import {press} from './connect-password-fixture.ts';
import {password as fixturePassword} from './setup-request-fixture.ts';

export const failedReturn = (page: Page) => page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/authorize'));
/** Cloud answers the passkey, but the page never sees the answer. */
export const losePasskeyAnswer = (page: Page) =>
  page.route('**/passkeys/authentication/verify', async route => { await route.fetch(); await route.abort(); }, {times: 1});
export async function reloadWithoutSession(page: Page, times?: number) {
  await page.route('**/api/account/session', route => route.abort(), {times});
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/api/account/session'));
  await page.reload();
  await failed;
}
/** On the password page of a waiting box. */
export async function logIn(page: Page, c: Copy, email: string, password = fixturePassword) {
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await press(page, c.continue);
}
export const redLineFocused = (page: Page) => page.waitForFunction(() => document.activeElement?.shadowRoot?.activeElement?.hasAttribute('data-error'));
export const tooMany = (seconds: number) => ({status: 429, headers: {'retry-after': String(seconds)}, json: {error: 'rate_limited'}});
