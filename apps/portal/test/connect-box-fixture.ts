import type {Page} from 'playwright';
import {translations, type Locale} from '../src/locale.ts';
import {holdPasskeys} from './connect-password-fixture.ts';
import {writeRecord} from './setup-record-fixture.ts';
import {setup} from './setup-request-fixture.ts';
import {interceptTurnstile} from './turnstile-fixture.ts';

export const ana = 'ana@example.test';
export const button = (page: Page, name: string) => page.getByRole('button', {name, exact: true});
export const emailField = (page: Page) => page.locator('input[name=email]');
/** The box's link, and then the page that nothing leads to yet. */
export async function openBox(page: Page, link: string, shown: Record<string, string> = {box: 'box-cfac', email: ana}) {
  await writeRecord(page, new URL(link).origin, undefined);
  await page.goto(link + '#' + new URLSearchParams(shown));
  await page.locator('h1').waitFor();
  await page.goto(new URL(link).origin + '/connect-box');
  await emailField(page).waitFor();
}
/** `02` for a waiting box, on a device that can use passkeys. */
export async function atBox(t: Parameters<typeof setup>[0], {locale = 'en' as Locale, browserCheck = false} = {}) {
  const kit = await setup(t, {locale, browserCheck}), opened = await kit.open(), request = await kit.start();
  await holdPasskeys(t, opened.context, opened.page);
  if (browserCheck) await interceptTurnstile(opened.page);
  await openBox(opened.page, request.authorizationUrl);
  opened.calls.length = 0;
  return {...kit, ...opened, ...request, c: translations[locale]};
}
export const asks = (page: Page) => {
  const sent: Record<string, unknown>[] = [];
  page.on('request', request => { if (request.url().endsWith('/email-code/request')) sent.push(request.postDataJSON()); });
  return sent;
};
