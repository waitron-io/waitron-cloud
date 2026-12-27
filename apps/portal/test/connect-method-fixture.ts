import assert from 'node:assert/strict';
import type {Page} from 'playwright';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations} from '../src/locale.ts';
import {addVirtualAuthenticator} from './fixtures.ts';
import {setup, type SetupFixture} from './setup-request-fixture.ts';

export const c = translations.en, minute = 60_000;
export type Opened = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['open']>>;
export const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).click();
export const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true}).waitFor();
export const count = async (f: SetupFixture, table: string, where = 'true') =>
  (await f.db.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n;
export const apps = (f: SetupFixture) => count(f, 'cloud_authenticator_factors', 'secret_envelope IS NOT NULL');
export const emails = (f: SetupFixture) => count(f, 'email_outbox', "kind='sign_in_check'");
export const unused = (f: SetupFixture, minutes: number) =>
  f.db.pool.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp()-$1*interval '1 minute'", [minutes]);

export async function device(t: {after(fn: () => Promise<void>): void}, {context, page}: Opened) {
  const authenticator = await addVirtualAuthenticator(context, page);
  t.after(() => authenticator.close());
}
/** Signs in with the password and the emailed code, which leads to the first method. */
export async function reachFirstMethod(kit: Awaited<ReturnType<typeof setup>>, {page}: Opened) {
  const request = await kit.start();
  await page.goto(request.authorizationUrl);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
  await kit.signIn(page);
  await heading(page, c.connectTitle);
  await page.getByRole('button', {name: c.connectUseApp, exact: true, disabled: false}).waitFor();
  return request;
}
/** The page that offers the first passkey or app. */
export async function atFirstMethod(t: Parameters<typeof setup>[0]) {
  const kit = await setup(t), opened = await kit.open();
  await device(t, opened);
  const {requestId} = await reachFirstMethod(kit, opened);
  return {...kit, ...opened, requestId};
}
export const redLines = async (page: Page) =>
  (await page.locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
export const field = (page: Page, name: string) => page.locator(`wt-input[name=${name}]`);
export const focused = (page: Page, name: string) => page.locator(`input[name=${name}]`).evaluate(input => input.matches(':focus'));
/** A code that the page's key does not give. */
export async function fillWrongAppCode(page: Page) {
  const right = actionTestTotp((await page.locator('.factor-secret').textContent())!);
  await page.locator('input[name=factorConfirmation]').fill(right.replace(/^./, first => String((Number(first) + 1) % 10)));
}
export async function fillAppCode(page: Page) {
  await heading(page, c.connectAppTitle);
  const secret = await page.locator('.factor-secret').textContent();
  assert.ok(secret);
  await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(secret));
  return secret;
}
