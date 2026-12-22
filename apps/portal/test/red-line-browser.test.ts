import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {after, before, test} from 'node:test';
import {build} from 'esbuild';
import {chromium, type Browser, type Page} from 'playwright';
import {translations, type Copy, type Locale} from '../src/locale.ts';

const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const token = 'a'.repeat(43);
type Text = {[K in keyof Copy]: Copy[K] extends string ? K : never}[keyof Copy];
type Reply = {status: number; json: unknown};
const unavailable: Reply = {status: 503, json: {error: 'temporarily_unavailable'}};
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(() => browser.close());

async function open(path: string, locale: Locale, replies: Record<string, Reply> = {}, width = 390) {
  const page = await browser.newPage({locale, viewport: {width, height: 844}});
  page.setDefaultTimeout(4000);
  await page.route('https://portal.test/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**', route => {
    const endpoint = new URL(route.request().url()).pathname.replace('/api/account', '');
    return route.fulfill(endpoint === '/session' ? {status: 401, json: {error: 'credentials_invalid'}} : replies[endpoint] ?? unavailable);
  });
  await page.goto('https://portal.test' + path);
  await page.addStyleTag({content: styles});
  await page.addScriptTag({content: bundle.outputFiles[0]!.text});
  return page;
}
const focused = (page: Page) => page.evaluate(() => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element?.getAttribute('name') ?? element?.className ?? null;
});
async function assertRedLine(page: Page, message: string) {
  const line = page.locator('.form-message');
  await line.waitFor();
  assert.deepEqual((await line.allTextContents()).map(text => text.trim()), [message]);
  assert.equal(await page.getByRole('alert').count(), 1);
  assert.equal(await line.locator('svg').count(), 1, 'the warning sign stands beside the sentence');
  assert.equal(await focused(page), 'form-message');
  const look = await line.evaluate(element => {
    const row = (element.getRootNode() as ShadowRoot).host, button = row.querySelector('wt-button')!;
    return {weight: getComputedStyle(element).fontWeight, start: element.getBoundingClientRect().left - row.getBoundingClientRect().left,
      gap: button.getBoundingClientRect().top - element.getBoundingClientRect().bottom};
  });
  assert.deepEqual({weight: look.weight, start: Math.round(look.start), gap: Math.round(look.gap)}, {weight: '600', start: 0, gap: 12});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

const forms: {path: string; button: Text; errors: [string, Text][]; valid: Record<string, string>; endpoint: string}[] = [
  {path: '/login', button: 'login', errors: [['email', 'emailError'], ['password', 'requiredPassword']], valid: {email: 'owner@example.test', password: 'a long password'}, endpoint: '/login'},
  {path: '/signup', button: 'continue', errors: [['email', 'emailError']], valid: {email: 'owner@example.test'}, endpoint: '/signup/request'},
  {path: '/forgot-password', button: 'sendReset', errors: [['email', 'emailError']], valid: {email: 'owner@example.test'}, endpoint: '/password-reset/request'},
  {path: '/reset-password#token=' + token, button: 'savePassword', errors: [['password', 'passwordHelp']], valid: {password: 'a long owner password'}, endpoint: '/password-reset/complete'},
];
for (const locale of ['en', 'es'] as const) for (const width of [390, 1280]) for (const form of forms)
  test(`${locale} ${width}: ${form.path.split('#')[0]} marks empty fields only, and puts a refusal on the red line`, async () => {
    const c = translations[locale], page = await open(form.path, locale, {}, width);
    try {
      const submit = page.getByRole('button', {name: c[form.button], exact: true});
      await submit.click();
      for (const [name, message] of form.errors) {
        const field = page.locator(`wt-input[name=${name}]`);
        assert.equal(await field.getByText(c[message], {exact: true}).count(), 1);
        const input = field.locator('input');
        assert.equal(await input.getAttribute('aria-invalid'), 'true');
        assert.equal(await input.evaluate((element, text) => (element.getAttribute('aria-describedby') ?? '').split(' ')
          .some(id => (element.getRootNode() as ShadowRoot).getElementById(id)?.textContent?.trim() === text), c[message]), true,
          'a screen reader reads the message with the field');
      }
      assert.equal(await focused(page), form.errors[0]![0]);
      assert.equal(await page.locator('.form-message, wt-form-error-summary').count(), 0, 'a short form has no line above its buttons');
      for (const [name, value] of Object.entries(form.valid)) await page.locator(`input[name=${name}]`).fill(value);
      await submit.click();
      await assertRedLine(page, c.unavailable);
    } finally { await page.close(); }
  });

for (const locale of ['en', 'es'] as const) {
  for (const [code, message] of [['signup_rate_limited', 'signupConnectionLimited'], ['signup_domain_limited', 'signupDomainLimited'], ['browser_check_failed', 'browserCheckFailed']] as const)
    test(`${locale}: sign-up shows ${code} on the red line`, async () => {
      const completing = code === 'signup_domain_limited', c = translations[locale];
      const page = await open('/signup' + (completing ? '#token=' + token : ''), locale, {[completing ? '/signup/complete' : '/signup/request']: {status: code === 'browser_check_failed' ? 400 : 429, json: {error: code}}});
      try {
        await page.locator(`input[name=${completing ? 'password' : 'email'}]`).fill(completing ? 'a long owner password' : 'owner@example.test');
        await page.getByRole('button', {name: completing ? c.create : c.continue, exact: true}).click();
        await assertRedLine(page, c[message]);
      } finally { await page.close(); }
    });

  test(`${locale}: a missing sign-in code marks its field and takes the focus`, async () => {
    const c = translations[locale];
    const page = await open('/login', locale, {'/login': {status: 202, json: {factorRequired: true, challengeToken: token, expiresAt: '2099-01-01T00:00:00.000Z'}}});
    try {
      await page.locator('input[name=email]').fill('owner@example.test');
      await page.locator('input[name=password]').fill('a long password');
      await page.getByRole('button', {name: c.login, exact: true}).click();
      await page.locator('input[name=factorProof]').waitFor();
      await page.getByRole('button', {name: c.factorVerify, exact: true}).click();
      await page.locator('wt-input[name=factorProof]').getByText(c.factorCodeRequired, {exact: true}).waitFor();
      assert.equal(await focused(page), 'factorProof');
      assert.equal(await page.locator('.form-message').count(), 0);
      await page.locator('input[name=factorProof]').fill('123456');
      await page.getByRole('button', {name: c.factorVerify, exact: true}).click();
      await page.locator('.form-message').waitFor();
      assert.equal(await page.locator('.form-message').count(), 1);
    } finally { await page.close(); }
  });

  test(`${locale}: a failed password-reset step for a lost sign-in method uses the red line`, async () => {
    const c = translations[locale], page = await open('/reset-password#token=' + token, locale);
    try {
      await page.getByRole('button', {name: c.ownerRecoveryLost, exact: true}).click();
      const line = page.locator('.form-message');
      await line.waitFor();
      assert.equal(await line.count(), 1);
      assert.equal(await page.getByRole('alert').count(), 1);
    } finally { await page.close(); }
  });
}
