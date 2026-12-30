import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {translations} from '../src/locale.ts';

const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const origin = 'https://portal.test', expiresAt = '2026-12-30T20:10:00.000Z';
const session = (digit: string, minutes: number, device?: string) => ({id: digit.repeat(8) + '-1111-4111-8111-111111111111', expiresAt, current: digit === '1',
  createdAt: '2026-12-30T08:10:00.000Z', lastUsedAt: new Date(Date.parse('2026-12-30T14:25:00.000Z') - minutes * 60_000).toISOString(), ...(device && {device})});
const markup = '<img src=x onerror="document.title=1">/iphone';

async function openSessions(sessions: object[], {locale = 'en' as 'en' | 'es', theme = 'light' as 'light' | 'dark', width = 390, touchPoints = 0} = {}) {
  const browser = await chromium.launch({headless: true});
  const page = await browser.newPage({locale, colorScheme: theme, reducedMotion: 'reduce', timezoneId: 'Europe/Madrid', viewport: {width, height: 900}});
  page.setDefaultTimeout(5000);
  await page.addInitScript(points => { Object.defineProperty(Navigator.prototype, 'maxTouchPoints', {configurable: true, get: () => points}); }, touchPoints);
  const sent: (string | undefined)[] = [];
  const account = {accountId: 'owner', email: 'ana@example.test', expiresAt};
  const replies: Record<string, object> = {'/session': account, '/session/activity': account, '/sessions': {sessions}, '/passkeys': {passkeys: []}, '/installations': {installations: []},
    '/authenticator': {active: false, version: 0, recoveryCodesRemaining: 0, available: true}, '/alerts': {enabled: false, locale}, '/owner-transfers': {organisations: [], offers: []},
    '/businesses': {organisations: [], canStartOrganisation: true, businesses: []}};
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

const words = {en: ['This device', 'Signed-in devices', 'Sign out', 'Safari on an iPhone', 'Samsung Internet on an Android device', 'Chrome on a Mac', 'Unknown device'],
  es: ['Este dispositivo', 'Dispositivos con sesión iniciada', 'Cerrar sesión', 'Safari en un iPhone', 'Samsung Internet en un dispositivo Android', 'Chrome en un Mac', 'Dispositivo desconocido']};

for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280])
  test(`${locale} ${theme} ${width}: every signed-in device has a name`, async () => {
    const {browser, page} = await openSessions([session('1', 0, 'chrome/mac'), session('2', 12, 'safari/iphone'), session('3', 18, 'samsung/android'), session('4', 26)], {locale, theme, width});
    try {
      const [thisDevice, heading, signOut, iphone, android, mac, unknown] = words[locale];
      assert.equal(await page.locator('.sessions summary').innerText(), heading);
      const rows = page.locator('.session-list li');
      const lines = (await rows.allInnerTexts()).map(row => row.split('\n').map(line => line.trim()).filter(Boolean));
      assert.deepEqual(lines[0]!.slice(0, 2), [thisDevice, mac]);
      assert.deepEqual(lines.slice(1).map(row => row[0]), [iphone, android, unknown]);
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
