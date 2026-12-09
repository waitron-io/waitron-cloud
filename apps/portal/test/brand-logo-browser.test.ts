import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startPortalFixture} from './fixtures.ts';

test('the header link is the Waitron Cloud logo, in the theme’s ink, beside the language choice', async () => {
  const f = await startPortalFixture();
  try {
    for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
      const where = `${locale} ${colorScheme} ${width}`;
      const page = await f.browser.newPage({locale, colorScheme, viewport: {width, height: 800}});
      await page.goto(f.origin + '/login'); await page.locator('wt-card').waitFor();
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
      await page.close();
    }
  } finally { await f.close(); }
});
