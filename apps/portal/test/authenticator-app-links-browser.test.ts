import {layoutPair} from './layout.ts';
import {openAccountSettings} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {test} from 'node:test';
import axe from 'axe-core';
import type {Page} from 'playwright';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations} from '../src/locale.ts';
import {addVirtualAuthenticator, prepareBrowserActionWindow} from './fixtures.ts';
import {returned, setup} from './setup-request-fixture.ts';

const line = {
  en: 'No app yet? Google Authenticator: App Store · Google Play',
  es: '¿Aún no tienes una? Google Authenticator: App Store · Google Play',
};
const newTab = {en: '(opens in a new tab)', es: '(se abre en una pestaña nueva)'};
const stores = [
  {name: 'App Store', url: 'https://apps.apple.com/app/google-authenticator/id388497605'},
  {name: 'Google Play', url: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2'},
];
async function look(page: Page, name: string) {
  await page.evaluate(axe.source);
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.map(v => v.id)), [], name);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  const dir = process.env.APP_LINKS_SHOTS;
  if (!dir) return;
  await mkdir(dir, {recursive: true});
  await page.screenshot({path: `${dir}/${name}.png`, fullPage: true});
}

for (const where of ['connect', 'account', 'required'] as const) for (const locale of ['en', 'es'] as const)
  test(`the ${where} page links to an authenticator app in both stores, and its key stays (${locale})`, async t => {
    const c = translations[locale], kit = await setup(t, {locale, requireEnrollment: where === 'required'}), {page, context} = await kit.open();
    if (where === 'connect') {
      // Without passkeys, as on a Linux runner, this page opens the app by itself and shows no button.
      const authenticator = await addVirtualAuthenticator(context, page);
      t.after(() => authenticator.close());
    }
    const asked: string[] = [];
    await context.route(/^https:\/\/([^/]+\.)?(apple|google|gstatic|googleapis)\.com\//, route => {
      asked.push(route.request().url());
      return route.fulfill({contentType: 'text/plain', body: 'Store'});
    });
    await page.goto(where === 'connect' ? (await kit.start()).authorizationUrl : `${kit.f.origin}/login`);
    await kit.signIn(page);
    if (where !== 'connect') {
      if (where !== 'required') await openAccountSettings(page, c);
      await page.locator('#factor-enable').waitFor();
      await prepareBrowserActionWindow(kit.f, page);
    }
    assert.equal(await page.getByRole('link', {name: /App Store|Google Play/}).count(), 0);
    await page.getByRole('button', {name: where === 'connect' ? c.connectUseApp : c.factorEnable, exact: true, disabled: false}).click();
    const key = await page.locator('.factor-secret').textContent();
    assert.ok(key);

    const help = page.locator('p', {hasText: 'Google Authenticator'});
    assert.equal((await help.innerText()).replace(/\s+/g, ' ').trim(), line[locale]);
    assert.deepEqual(asked, []);
    for (const {name, url} of stores) {
      const link = page.getByRole('link', {name: `Google Authenticator: ${name} ${newTab[locale]}`, exact: true});
      assert.deepEqual([await link.innerText(), await link.getAttribute('href'), await link.getAttribute('rel')], [name, url, 'noopener noreferrer']);
      const box = await link.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, JSON.stringify(box));
      const [store] = await Promise.all([context.waitForEvent('page'), link.click()]);
      await store.waitForURL(url);
      assert.equal(await store.evaluate(() => window.opener), null);
      await store.close();
    }
    assert.deepEqual(asked, stores.map(({url}) => url));
    assert.equal(await page.locator('.factor-secret').textContent(), key);

    for (const [width, colorScheme] of [[390, 'light'], [1280, 'light'], [390, 'dark'], [1280, 'dark']] as const) {
      await page.setViewportSize({width, height: 900});
      await page.emulateMedia({colorScheme});
      assert.equal(await help.getByRole('link').count(), 2);
      const storeLink = (name: string) => help.getByRole('link', {name: `Google Authenticator: ${name}`});
      const [apple, google] = await layoutPair(storeLink('App Store'), storeLink('Google Play'));
      assert.equal(apple.y, google.y, `both links on one line at ${width}`);
      await look(page, `${where}-${locale}-${width}-${colorScheme}`);
    }
    await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(key));
    await page.getByRole('button', {name: where === 'connect' ? c.continue : c.factorActivate, exact: true}).click();
    await page.getByRole('heading', {name: c.factorCodesTitle, exact: true}).waitFor();
    if (where !== 'connect') return;
    await page.getByRole('button', {name: c.factorCodesSaved, exact: true}).click();
    assert.ok((await returned(page)).get('code'));
  });
