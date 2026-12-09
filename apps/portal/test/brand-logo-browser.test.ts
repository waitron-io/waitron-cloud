import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import {chromium, type Browser, type Locator, type Page} from 'playwright';
import {startPortalFixture} from './fixtures.ts';
import {translations, type Locale} from '../src/locale.ts';
import {worldwideDatabase, consolePort} from '../../../packages/account-http/test/worldwide-fixture.ts';
import {ConsoleAuth} from '../../../packages/account-http/src/worldwide/auth.ts';
import {startConsole, loadConsoleAssets} from '../../../packages/account-http/src/worldwide/server-cli.ts';
import {CountryReadiness} from '../../../packages/account-http/src/worldwide/countries.ts';

async function assertHeaderLogo(browser: Browser, url: string, heading: (page: Page, locale: Locale) => Locator) {
  for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
    const where = `${url} ${locale} ${colorScheme} ${width}`;
    const page = await browser.newPage({locale, colorScheme, viewport: {width, height: 800}}); page.setDefaultTimeout(4000);
    try {
      await page.goto(url); await heading(page, locale).waitFor();
      const link = page.getByRole('link', {name: 'Waitron Cloud', exact: true});
      assert.equal(await link.count(), 1, where);
      assert.equal(await link.getByRole('img', {name: 'Waitron Cloud', exact: true}).count(), 1, where);
      assert.equal((await link.textContent())?.trim(), '', `${where}: the link shows the logo, not words`);
      const paint = await page.evaluate(() => {
        const svg = document.querySelector('a.brand svg')!;
        const box = svg.getBoundingClientRect();
        const language = document.querySelector('header .language')!.getBoundingClientRect();
        return {
          ink: getComputedStyle(svg.querySelector('.ink')!).fill,
          text: getComputedStyle(document.body).color,
          height: box.height, right: box.right, languageLeft: language.left,
          fits: document.documentElement.scrollWidth <= innerWidth,
        };
      });
      assert.equal(paint.ink, paint.text, `${where}: ink`);
      assert.ok(paint.height >= 18, `${where}: the logo is ${paint.height}px tall`);
      assert.ok(paint.right <= paint.languageLeft, `${where}: the logo runs into the language choice`);
      assert.ok(paint.fits, `${where}: the page is wider than the screen`);
    } finally { await page.close(); }
  }
}

test('the portal’s header link is the Waitron Cloud logo, in the theme’s ink, beside the language choice', async () => {
  const f = await startPortalFixture();
  try {
    await assertHeaderLogo(f.browser, f.origin + '/login', (page, locale) =>
      page.locator('wt-card').getByRole('heading', {level: 1, name: translations[locale].login, exact: true}));
  } finally { await f.close(); }
});

test('the console’s header link is the Waitron Cloud logo, in the theme’s ink, beside the language choice', async () => {
  const db = await worldwideDatabase();
  try {
    const port = await consolePort(); const origin = `http://localhost:${port}`;
    const running = await startConsole({
      auth: new ConsoleAuth(db.pool, origin), rateKey: randomBytes(32).toString('hex'), port,
      countries: new CountryReadiness({ES: 'https://es.example.test'}, async () => new Response('{"status":"ready"}')),
      assets: await loadConsoleAssets(new URL('../dist', import.meta.url).pathname),
    });
    try {
      const browser = await chromium.launch({headless: true});
      try {
        const signIn = {en: 'Admin sign-in', es: 'Acceso de administración'};
        await assertHeaderLogo(browser, origin + '/', (page, locale) =>
          page.getByRole('heading', {level: 1, name: signIn[locale], exact: true}));
      } finally { await browser.close(); }
    } finally { await running.close(); }
  } finally { await db.close(); }
});
