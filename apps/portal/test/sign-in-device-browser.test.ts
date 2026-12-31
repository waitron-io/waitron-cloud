import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {translations} from '../src/locale.ts';

const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const origin = 'https://portal.test', now = Date.parse('2026-12-30T14:25:00.000Z');
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString(), expiresAt = at(30);
const signedInAt: Record<string, string> = {1: '08:10', 2: '10:42', 3: '12:05', 4: '13:31'};
// A sign-in runs out 30 minutes after its last use.
const session = (digit: string, minutes: number, device?: string) => ({id: digit.repeat(8) + '-1111-4111-8111-111111111111', current: digit === '1',
  createdAt: `2026-12-30T${signedInAt[digit]}:00.000Z`, lastUsedAt: at(-minutes), expiresAt: at(30 - minutes), ...(device && {device})});
const markup = '<img src=x onerror="document.title=1">/iphone';

async function openSessions(sessions: object[], {locale = 'en' as 'en' | 'es', theme = 'light' as 'light' | 'dark', width = 390, touchPoints = 0} = {}) {
  const browser = await chromium.launch({headless: true});
  const page = await browser.newPage({locale, colorScheme: theme, reducedMotion: 'reduce', timezoneId: 'Europe/Madrid', viewport: {width, height: 900}});
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(now);
  await page.addInitScript(points => { Object.defineProperty(Navigator.prototype, 'maxTouchPoints', {configurable: true, get: () => points}); }, touchPoints);
  const sent: (string | undefined)[] = [];
  const account = {accountId: 'owner', email: 'ana@example.test', expiresAt};
  const replies: Record<string, object> = {'/session': account, '/session/activity': account, '/sessions': {sessions}, '/passkeys': {passkeys: []}, '/installations': {installations: []},
    '/authenticator': {active: false, version: 0, recoveryCodesRemaining: 0, available: true}, '/alerts': {enabled: false, locale}, '/owner-transfers': {organisations: [], offers: []},
    '/businesses': {countryCode: 'ES', organisations: [], canStartOrganisation: true, businesses: []}};
  await page.route(origin + '/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/account/')) {
      const response = portalResponse(new Request(request.url()), assets, false, false, undefined, false);
      return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
    }
    sent.push(request.headers()['x-waitron-multi-touch']);
    const reply = replies[path.slice('/api/account'.length)];
    return reply ? route.fulfill({json: reply}) : route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
  });
  await page.goto(origin + '/account/settings');
  await page.locator('.sessions summary').click();
  await page.locator('.session-list li').first().waitFor();
  await page.waitForLoadState('networkidle');
  return {browser, page, sent, c: translations[locale]};
}

const words = {en: ['This device', 'Signed-in devices', 'Sign out', 'Safari on an iPhone', 'Samsung Internet on an Android device', 'Chrome on a Mac', 'Unknown device',
    'Signed in Today', 'Last used Today', 'Expires Today'],
  es: ['Este dispositivo', 'Dispositivos con sesión iniciada', 'Cerrar sesión', 'Safari en un iPhone', 'Samsung Internet en un dispositivo Android', 'Chrome en un Mac', 'Dispositivo desconocido',
    'Inicio de sesión Hoy', 'Último uso Hoy', 'Caduca Hoy']};

for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280])
  test(`${locale} ${theme} ${width}: every signed-in device has a name`, async () => {
    const {browser, page} = await openSessions([session('1', 0, 'chrome/mac'), session('2', 12, 'safari/iphone'), session('3', 18, 'samsung/android'), session('4', 26)], {locale, theme, width});
    try {
      const [thisDevice, heading, signOut, iphone, android, mac, unknown, signedIn, lastUsed, expires] = words[locale];
      assert.equal(await page.locator('.sessions #sessions-heading').innerText(), heading);
      assert.equal(await page.locator('.sessions summary .fact-value').innerText(), locale === 'en' ? '4 devices' : '4 dispositivos');
      const rows = page.locator('.session-list li');
      await page.locator('#alert-language').waitFor({state: 'attached'});
      assert.equal(await page.getByText(translations[locale].unavailable, {exact: true}).count(), 0);
      const lines = (await rows.allInnerTexts()).map(row => row.split('\n').map(line => line.trim()).filter(Boolean));
      assert.deepEqual(lines[0]!.slice(0, 2), [thisDevice, mac]);
      assert.deepEqual(lines.slice(1).map(row => row[0]), [iphone, android, unknown]);
      assert.deepEqual(lines.map(row => row.filter(line => /\d/.test(line))), [['09:10', '15:25', '15:55'], ['11:42', '15:13', '15:43'], ['13:05', '15:07', '15:37'], ['14:31', '14:59', '15:29']]
        .map(([start, last, end]) => [`${signedIn} ${start}`, `${lastUsed} ${last}`, `${expires} ${end}`]));
      const layout = await rows.evaluateAll(items => items.map(item => {
        const box = item.getBoundingClientRect(), {borderTopWidth, borderTopStyle} = getComputedStyle(item);
        const name = item.querySelector('strong')!.getBoundingClientRect(), text = item.querySelector('.security-details')!.getBoundingClientRect();
        const button = item.querySelector('wt-button')!.getBoundingClientRect();
        return {line: borderTopStyle === 'none' ? 0 : parseFloat(borderTopWidth), top: box.top, bottom: box.bottom, name: name.top, text: text.bottom, button: button.top, end: Math.max(text.bottom, button.bottom)};
      }));
      if (process.env.SIGN_IN_DEVICE_RECEIPT_DIR) console.log(locale, theme, width, JSON.stringify(layout));
      assert.deepEqual(layout.map(row => row.line), [0, 1, 1, 1]);
      for (const [index, row] of layout.slice(1).entries()) {
        const before = layout[index]!, above = row.top - before.end, below = row.name - row.top - row.line;
        assert.ok(above >= 12 && Math.abs(above - below) <= 1, `${above} above the line, ${below} below it`);
        assert.ok(before.button - before.text < row.name - before.end, 'Sign out stands nearer its own device');
      }
      assert.equal(await page.locator('.sessions').getByText(thisDevice!, {exact: true}).count(), 1);
      const buttons = rows.locator('wt-button');
      assert.deepEqual((await buttons.allInnerTexts()).map(text => text.trim()), Array(4).fill(signOut));
      for (const [index, name] of [thisDevice, iphone, android, unknown].entries())
        assert.equal(await rows.nth(index).getByRole('button', {name: `${signOut} · ${name}`, exact: true}).count(), 1, name);
      assert.doesNotMatch(await page.locator('.sessions').innerText(), /\w+\/\w+[a-z]|30 min|12 h/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.SIGN_IN_DEVICE_RECEIPT_DIR) {
        await mkdir(process.env.SIGN_IN_DEVICE_RECEIPT_DIR, {recursive: true});
        await page.locator('.sessions').scrollIntoViewIfNeeded();
        await page.screenshot({path: `${process.env.SIGN_IN_DEVICE_RECEIPT_DIR}/${locale}-${width}-${theme}.png`, fullPage: true});
      }
    } finally { await browser.close(); }
  });

for (const [locale, own, twin, other] of [
  ['en', 'Sign out · This device', 'Sign out · Safari on an iPhone · Signed in Today', 'Sign out · Chrome on a Mac'],
  ['es', 'Cerrar sesión · Este dispositivo', 'Cerrar sesión · Safari en un iPhone · Inicio de sesión Hoy', 'Cerrar sesión · Chrome en un Mac']] as const)
  test(`${locale}: only two buttons with the same name add when they signed in to the spoken button`, async () => {
    const {browser, page} = await openSessions([session('1', 0, 'chrome/mac'), session('2', 12, 'safari/iphone'), session('3', 18, 'safari/iphone'), session('4', 26, 'chrome/mac')], {locale});
    try {
      const buttons = page.locator('.session-list li').getByRole('button');
      assert.equal(await buttons.count(), 4);
      for (const [index, name] of [own, `${twin} 11:42`, `${twin} 13:05`, other].entries())
        assert.equal(await page.locator('.session-list li').nth(index).getByRole('button', {name, exact: true}).count(), 1, name);
    } finally { await browser.close(); }
  });

test('an unknown code or markup shows only the unknown device', async () => {
  const {browser, page} = await openSessions([session('1', 0, markup), session('2', 5, 'opera/mac'), session('3', 9, markup)]);
  try {
    const list = page.locator('.session-list');
    assert.equal(await list.getByText('Unknown device', {exact: true}).count(), 3);
    assert.equal(await list.locator('img').count(), 0);
    assert.doesNotMatch(await list.innerHTML(), /onerror|opera/);
    assert.notEqual(await page.title(), '1');
  } finally { await browser.close(); }
});

for (const [touchPoints, header] of [[0, undefined], [1, undefined], [2, 'true'], [5, 'true']] as const)
  test(`with ${touchPoints} touch points every account request ${header ? 'says' : 'leaves out'} more than one`, async () => {
    const {browser, sent} = await openSessions([session('1', 0)], {touchPoints});
    try {
      assert.ok(sent.length > 3);
      assert.deepEqual([...new Set(sent)], [header]);
    } finally { await browser.close(); }
  });
