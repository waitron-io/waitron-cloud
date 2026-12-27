import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import axe from 'axe-core';
import type {Page} from 'playwright';
import {translations, type Copy, type Locale} from '../src/locale.ts';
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
/** Both languages, both themes and both widths, each in a context of its own. check looks at one state of the page, and takes its picture into CONNECT_BOX_PICTURES when that is set. */
export async function everyLook(t: Parameters<typeof setup>[0], kit: Awaited<ReturnType<typeof setup>>, visit: (page: Page, c: Copy, check: (name: string) => Promise<void>) => Promise<void>) {
  const output = process.env.CONNECT_BOX_PICTURES;
  if (output) await mkdir(output, {recursive: true});
  for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
    const {context, page} = await kit.open(await kit.f.browser.newContext({locale, colorScheme, viewport: {width, height: width === 390 ? 844 : 800}}));
    await holdPasskeys(t, context, page);
    await visit(page, translations[locale], async name => {
      if (output) await page.screenshot({path: `${output}/${name}-${locale}-${width}-${colorScheme}.png`});
      await page.evaluate(axe.source);
      assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.map(({id}) => id)), [], `${name} ${locale} ${colorScheme} ${width}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
    await context.close();
  }
}
