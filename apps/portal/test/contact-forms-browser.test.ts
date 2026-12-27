import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {chromium, type Browser, type Page, type Route} from 'playwright';
import {contactPortalAssets, loadPortalAssets, portalResponse, turnstilePortalAssets} from '../../../packages/account-http/src/portal.ts';
import {readRecord} from './setup-record-fixture.ts';
import {interceptTurnstile, startTurnstilePortalFixture} from './turnstile-fixture.ts';

const site = 'https://portal.test', contactEmail = 'legal@example.test', address = 'https://menu.example.test/bar/lunch?a=1&b=ñ';
const company = {name: 'Synthetic SL', address: '1 Synthetic Street', taxNumber: 'B00000000', registerEntry: 'Synthetic register, page 1'};
const failed = 'Request unsuccessful, please try again.';
const linked = (menu: string, lang = 'en') => `/report#menu=${encodeURIComponent(menu)}&lang=${lang}`;
type Settings = {locale?: string; width?: number; turnstile?: boolean; config?: Partial<Parameters<typeof contactPortalAssets>[1]>; reply?: (route: Route, sent: number) => unknown; prepare?: (page: Page) => unknown};
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(() => browser.close());

/** The real build and the server's own page and headers; only the answer to a sent form is made up. */
async function open(path: string, {locale = 'en-GB', width = 390, turnstile = false, config = {contactEmail}, reply = accepted(), prepare}: Settings = {}) {
  const page = await browser.newPage({locale, viewport: {width, height: 844}});
  page.setDefaultTimeout(4000);
  const settings = {production: false, ...config, ...(turnstile ? {turnstile: {siteKey: 'test-site', secretKey: 'test-secret'}} : {})};
  const {assets, forms} = contactPortalAssets(await loadPortalAssets(new URL('../dist', import.meta.url).pathname), settings);
  const requests: string[] = [], sent: Record<string, unknown>[] = [], console: string[] = [];
  page.on('console', message => console.push(message.text()));
  page.on('pageerror', error => console.push(error.message));
  await page.route(`${site}/**`, async route => {
    const request = route.request(), url = new URL(request.url());
    requests.push(`${request.method()} ${url.pathname}`);
    if (request.method() === 'POST') { sent.push(request.postDataJSON()); return reply(route, sent.length); }
    if (url.pathname.startsWith('/api/')) return route.fulfill({status: 401, json: {error: 'unauthenticated'}});
    const response = portalResponse(new Request(url), assets, false, false, turnstile ? turnstilePortalAssets(assets, 'test-site') : undefined, false, forms);
    return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
  });
  await prepare?.(page);
  await page.goto(site + path);
  await page.locator('h1').waitFor();
  return {page, requests, sent, console};
}
function accepted(more: object = {}) { return (route: Route) => route.fulfill({status: 202, json: {status: 'accepted', ...more}}); }
const field = (page: Page, name: string) => page.getByRole('textbox', {name, exact: true});
const tick = (page: Page, name: RegExp) => page.getByRole('checkbox', {name});
const send = (page: Page) => page.getByRole('button', {name: 'Send', exact: true});
const line = (page: Page) => page.locator('.form-message');
const focused = (page: Page) => page.evaluate(() => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element?.getAttribute('name') ?? (element?.className || element?.tagName);
});
async function fillReport(page: Page) {
  await field(page, 'Web address').fill(address);
  await field(page, 'What is illegal, and why?').fill('The photo is mine.\nI never allowed it.');
  await field(page, 'Name').fill('Synthetic Guest');
  await field(page, 'Email').fill(' guest@example.test ');
  await tick(page, /good faith/).check();
}
async function fillContact(page: Page) {
  await field(page, 'Message').fill('Where is the invoice?');
  await field(page, 'Email').fill('guest@example.test');
}

test('a menu link fills in the address and the language, leaves the address bar, and asks the server for nothing else', async () => {
  const {page, requests} = await open(linked(address, 'es'));
  try {
    assert.equal(await field(page, 'Dirección web').inputValue(), address);
    assert.equal(page.url(), `${site}/report`);
    assert.equal(await page.title(), 'Denunciar contenido ilegal · Waitron Cloud');
    await field(page, 'Nombre').fill('Synthetic Guest');
    await page.getByRole('combobox', {name: 'Idioma'}).selectOption('en');
    assert.equal(await field(page, 'Web address').inputValue(), address);
    assert.equal(await field(page, 'Name').inputValue(), 'Synthetic Guest');
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.deepEqual(requests, ['GET /report', 'GET /app.css', 'GET /app.js'].sort((a, b) => requests.indexOf(a) - requests.indexOf(b)));
    await page.reload(); await page.locator('h1').waitFor();
    assert.equal(await field(page, 'Web address').inputValue(), '', 'a reload starts again, in the language the person chose');
  } finally { await page.close(); }
});

test('a language picked on the contact page replaces the one that a waiting box sent, and leaves the rest of its record', async () => {
  const {locale, ...rest} = {requestId: '11111111-1111-4111-8111-111111111111', state: 's'.repeat(43), codeChallenge: 'c'.repeat(43), expiresAt: Date.now() + 3_600_000,
    box: 'box-cfac', email: 'ana@example.test', locale: 'es'};
  const {page} = await open('/contact', {locale: 'es-ES'});
  try {
    await page.evaluate(record => sessionStorage.setItem('cloud.setupPairing', record), JSON.stringify({...rest, locale}));
    await page.getByRole('combobox', {name: 'Idioma'}).selectOption('en');
    await page.getByRole('heading', {level: 1, name: 'Contact Waitron', exact: true}).waitFor();
    assert.deepEqual([await page.evaluate(() => localStorage.getItem('cloud.locale')), await readRecord(page)], ['en', rest]);
  } finally { await page.close(); }
});

for (const path of ['/contact', '/report'])
  test(`${path} keeps the box that waits in the tab, and forgets its emailed code`, async () => {
    const box = {requestId: '11111111-1111-4111-8111-111111111111', state: 's'.repeat(43), codeChallenge: 'c'.repeat(43), expiresAt: Date.now() + 3_600_000,
      box: 'box-cfac', email: 'ana@example.test', locale: 'es'};
    const {page} = await open(path);
    try {
      await page.evaluate(record => sessionStorage.setItem('cloud.setupPairing', record), JSON.stringify({...box, token: 't'.repeat(43), step: 'proved', resendAt: Date.now() + 30_000}));
      await page.reload();
      await page.locator('h1').waitFor();
      assert.deepEqual(await readRecord(page), box);
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await page.locator('h1').waitFor();
      assert.equal(await readRecord(page), null, 'without a box nothing is kept');
    } finally { await page.close(); }
  });

test('a report without a link starts empty in the browser’s language', async () => {
  const {page} = await open('/report', {locale: 'es-ES'});
  try { assert.equal(await field(page, 'Dirección web').inputValue(), ''); } finally { await page.close(); }
});

const words = {
  en: {
    '/report': ['Report illegal content', 'Your report goes to Waitron, not to the restaurant.', 'Web address', 'What is illegal, and why?', 'It involves sexual abuse of children', 'Name and email are then optional.',
      'Name', 'Email', 'I believe in good faith that this report is accurate and complete', 'We use these details only to handle your report.', 'Send', 'Contact Waitron'],
    '/contact': ['Contact Waitron', 'For authorities, customers and anyone else.', contactEmail, 'We read English and Spanish.', 'Send a message', 'Message', 'Email', 'We use these details only to answer you.', 'Send',
      'Company details', '[Company name]', '[Address]', '[Tax number]', '[Company register entry]', 'Report illegal content'],
  },
  es: {
    '/report': ['Denunciar contenido ilegal', 'Tu denuncia llega a Waitron, no al restaurante.', 'Dirección web', '¿Qué es ilegal y por qué?', 'Se trata de abuso sexual de menores', 'En ese caso, el nombre y el correo son opcionales.',
      'Nombre', 'Correo electrónico', 'Creo de buena fe que esta denuncia es exacta y completa', 'Usamos estos datos solo para tramitar tu denuncia.', 'Enviar', 'Contactar con Waitron'],
    '/contact': ['Contactar con Waitron', 'Para autoridades, clientes y cualquier otra persona.', contactEmail, 'Leemos español e inglés.', 'Enviar un mensaje', 'Mensaje', 'Correo electrónico', 'Usamos estos datos solo para responderte.', 'Enviar',
      'Datos de la empresa', '[Nombre de la empresa]', '[Dirección]', '[NIF]', '[Datos del Registro Mercantil]', 'Denunciar contenido ilegal'],
  },
};
test('both pages say the approved words and nothing more', async () => {
  for (const [locale, pages] of Object.entries(words)) for (const [path, expected] of Object.entries(pages)) {
    const {page} = await open(path, {locale});
    try {
      const shown = await page.evaluate(() => {
        const texts: string[] = [];
        const read = (node: Node) => {
          if (node instanceof HTMLElement && node.matches('header, style, svg, [aria-hidden=true]')) return;
          if (node.nodeType === Node.TEXT_NODE && node.textContent!.trim()) texts.push(node.textContent!.trim());
          for (const child of node instanceof Element && node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes) read(child);
          if (node instanceof Element && node.shadowRoot) for (const child of node.childNodes) read(child);
        };
        read(document.body);
        return texts;
      });
      assert.deepEqual(shown, expected, `${locale} ${path}`);
    } finally { await page.close(); }
  }
});

test('the web address stays on one line and grows with a long address', async () => {
  const {page} = await open('/report');
  try {
    const input = field(page, 'Web address'), height = async () => (await input.boundingBox())!.height;
    const short = await height();
    await input.fill('https://a.test/lunch');
    await input.press('Home'); await input.press('Enter');
    assert.equal(await input.inputValue(), 'https://a.test/lunch');
    await input.pressSequentially('x');
    assert.equal(await input.inputValue(), 'xhttps://a.test/lunch', 'the cursor stays where it was');
    await input.fill(`https://a.test/\r\n${'long/'.repeat(30)}\nend`);
    assert.equal(await input.inputValue(), `https://a.test/${'long/'.repeat(30)}end`);
    assert.ok(await height() > short);
  } finally { await page.close(); }
});

test('Send with missing fields names each, counts them, and stays pale until they are right', async () => {
  const {page, sent} = await open(linked(address));
  try {
    assert.equal(await send(page).isEnabled(), true);
    await field(page, 'Web address').fill(' '); await send(page).click();
    for (const message of ['Enter the web address.', 'Enter what is illegal, and why.', 'Enter your name.', 'Enter a valid email address.', 'This statement is required.'])
      assert.equal(await page.getByText(message, {exact: true}).count(), 1, message);
    assert.equal(await line(page).innerText(), '5 fields are not valid.');
    assert.equal(await focused(page), 'address');
    assert.equal(await send(page).isEnabled(), false);
    const faith = tick(page, /good faith/);
    assert.equal(await faith.getAttribute('aria-invalid'), 'true');
    assert.equal(await faith.evaluate(input => document.getElementById(input.getAttribute('aria-describedby')!)!.textContent), 'This statement is required.');
    await fillReport(page);
    assert.equal(await line(page).count(), 0); assert.equal(await send(page).isEnabled(), true);
    await field(page, 'Name').fill('');
    assert.equal(await line(page).innerText(), '1 field is not valid.');
    assert.deepEqual(sent, []);
  } finally { await page.close(); }
});

test('a report of child abuse needs no name or email, but refuses a wrong email', async () => {
  const {page, sent} = await open(linked(address));
  try {
    const stars = page.locator('wt-input [data-required]');
    assert.equal(await stars.count(), 2);
    const children = tick(page, /^It involves sexual abuse of children$/);
    assert.equal(await children.evaluate(input => document.getElementById(input.getAttribute('aria-describedby')!)!.textContent), 'Name and email are then optional.');
    await children.check();
    assert.equal(await stars.count(), 0);
    await field(page, 'What is illegal, and why?').fill('Synthetic');
    await tick(page, /good faith/).check();
    await field(page, 'Email').fill('guest'); await send(page).click();
    assert.equal(await focused(page), 'email'); assert.deepEqual(sent, []);
    await field(page, 'Email').fill(''); await send(page).click();
    await page.getByRole('heading', {name: 'Report sent', exact: true}).waitFor();
    assert.deepEqual(sent, [{address, explanation: 'Synthetic', childAbuse: true, goodFaith: true, locale: 'en'}]);
    assert.equal(await page.getByText('A person will read it.', {exact: true}).count(), 1);
    assert.equal(await page.getByRole('link', {name: 'Back to menu'}).count(), 0);
  } finally { await page.close(); }
});

test('a report is sent once, then forgotten, with a way back to its menu', async () => {
  let answer = () => {};
  const {page, sent, console} = await open('/report', {reply: route => { answer = () => void accepted({menuUrl: 'https://menu.example.test/bar/lunch'})(route); }});
  try {
    await fillReport(page); await field(page, 'Name').fill('Synthetic\tGuest');
    await send(page).click(); await page.locator('#submit[loading]').waitFor();
    await page.locator('#submit').evaluate(button => { (button as HTMLElement).click(); });
    answer();
    await page.getByRole('heading', {level: 1, name: 'Report sent', exact: true}).waitFor();
    assert.equal(await focused(page), 'H1');
    assert.deepEqual(sent, [{address, explanation: 'The photo is mine.\nI never allowed it.', childAbuse: false, goodFaith: true, locale: 'en', name: 'SyntheticGuest', email: 'guest@example.test'}]);
    assert.equal(await page.getByText('We will email you a receipt and our decision.', {exact: true}).count(), 1);
    assert.equal(await page.getByRole('link', {name: 'Back to menu', exact: true}).getAttribute('href'), 'https://menu.example.test/bar/lunch');
    assert.equal(await page.locator('wt-input, wt-textarea, input').count(), 0);
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length, history.state, location.href]), [0, 0, null, `${site}/report`]);
    assert.deepEqual(console, []);
  } finally { await page.close(); }
});

test('only an https menu address becomes a link', async () => {
  const {page} = await open('/report', {reply: accepted({menuUrl: 'javascript:alert(1)'})});
  try {
    await fillReport(page); await send(page).click();
    await page.getByRole('heading', {name: 'Report sent', exact: true}).waitFor();
    assert.equal(await page.locator('main a').count(), 0);
  } finally { await page.close(); }
});

test('a failed send says so, keeps what was typed and can be sent again', async () => {
  const refusals: ((route: Route) => unknown)[] = [
    route => route.fulfill({status: 400, json: {error: 'invalid_input'}}), route => route.fulfill({status: 503, headers: {'Retry-After': '30'}, json: {error: 'temporarily_unavailable'}}),
    route => route.fulfill({status: 502, body: '<html>'}), route => route.fulfill({status: 200, json: {}}), route => route.abort(), accepted()];
  const {page, sent} = await open('/report', {reply: (route, count) => refusals[count - 1]!(route)});
  try {
    await fillReport(page);
    for (let count = 1; count < refusals.length; count++) {
      await send(page).click();
      await page.waitForFunction(() => document.activeElement?.shadowRoot?.activeElement?.className === 'form-message');
      assert.equal(await line(page).innerText(), failed);
      assert.equal(await field(page, 'Name').inputValue(), 'Synthetic Guest');
      assert.equal(sent.length, count);
    }
    await send(page).click();
    await page.getByRole('heading', {name: 'Report sent', exact: true}).waitFor();
    assert.deepEqual(sent.at(-1), sent[0]);
  } finally { await page.close(); }
});

test('too many requests counts down before another send', async () => {
  let seconds = 900;
  const {page} = await open('/contact', {reply: route => route.fulfill({status: 429, headers: {'Retry-After': String(seconds)}, json: {error: 'rate_limited'}})});
  try {
    await fillContact(page); await send(page).click();
    await page.getByText('You can try again in 15 minutes.', {exact: true}).waitFor();
    assert.equal(await line(page).innerText(), 'Too many requests.');
    assert.equal(await send(page).isEnabled(), false);
    await page.reload(); seconds = 2;
    await fillContact(page); await send(page).click();
    await page.getByText(/^You can try again in [12] seconds?\.$/).waitFor();
    await page.locator('#submit:not([disabled])').waitFor();
  } finally { await page.close(); }
});

test('each send carries a new browser check, and a failed check can be tried again', async () => {
  let blocked = true;
  const {page, sent} = await open('/contact', {turnstile: true, prepare: page => interceptTurnstile(page, {blocked: () => blocked}), reply: (route, count) =>
    count === 1 ? route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}) : count === 2 ? route.fulfill({status: 400, json: {error: 'browser_check_failed'}}) : accepted()(route)});
  try {
    const retry = page.getByRole('button', {name: 'Try again', exact: true}), check = page.getByRole('button', {name: 'Verify (stand-in)'});
    await line(page).filter({hasText: 'The browser check failed.'}).waitFor();
    await fillContact(page);
    assert.equal(await send(page).isEnabled(), false);
    blocked = false; await retry.click(); await check.click();
    assert.equal(await line(page).count(), 0);
    await send(page).click();
    await line(page).filter({hasText: failed}).waitFor();
    assert.equal(await send(page).isEnabled(), false, 'the first check is spent');
    await check.click(); await send(page).click();
    await line(page).filter({hasText: 'The browser check failed.'}).waitFor();
    await retry.click(); await check.click(); await send(page).click();
    await page.getByRole('heading', {name: 'Message sent', exact: true}).waitFor();
    const tokens = sent.map(body => String(body.turnstileToken));
    assert.equal(new Set(tokens).size, 3); assert.ok(tokens.every(token => /^contact-proof-\d+$/.test(token)));
  } finally { await page.close(); }
});

test('the contact page shows our details, and an empty form only the messages under its fields', async () => {
  const {page, sent} = await open('/contact', {config: {contactEmail, company}});
  try {
    const mail = page.getByRole('link', {name: contactEmail, exact: true});
    assert.equal(await mail.getAttribute('href'), `mailto:${contactEmail}`);
    assert.ok((await mail.boundingBox())!.height >= 44);
    assert.deepEqual((await page.locator('.company span').allTextContents()), Object.values(company));
    await send(page).click();
    assert.equal(await page.getByText('Enter a message.', {exact: true}).count(), 1);
    assert.equal(await page.getByText('Enter a valid email address.', {exact: true}).count(), 1);
    assert.equal(await line(page).count(), 0);
    assert.equal(await focused(page), 'message'); assert.equal(await send(page).isEnabled(), false);
    await fillContact(page); await send(page).click();
    await page.getByRole('heading', {level: 1, name: 'Message sent', exact: true}).waitFor();
    assert.equal(await focused(page), 'H1');
    const [above, below] = await page.locator('wt-card').evaluate(card => {
      const outer = card.getBoundingClientRect(), heading = card.querySelector('h1')!.getBoundingClientRect();
      return [heading.top - outer.top, outer.bottom - heading.bottom];
    });
    assert.ok(Math.abs(above! - below!) < 1, `${above} above the heading, ${below} below`);
    assert.deepEqual(sent, [{message: 'Where is the invoice?', email: 'guest@example.test', locale: 'en'}]);
  } finally { await page.close(); }
});

test('the portal links to each page only while it is served', async () => {
  for (const [config, expected] of [
    [{}, []], [{contactEmail, production: true}, ['Denunciar contenido ilegal']], [{contactEmail}, ['Denunciar contenido ilegal', 'Contactar con Waitron']],
  ] as const) {
    const {page} = await open('/login', {locale: 'es', config});
    try {
      const links = page.locator('footer a');
      assert.deepEqual(await links.allTextContents(), expected);
      if (!expected.length) assert.equal(await page.locator('footer').count(), 0);
      for (const link of await links.all()) assert.ok((await link.boundingBox())!.height >= 44);
      if (expected.length === 2) {
        await links.last().click();
        await page.getByRole('heading', {level: 1, name: 'Contactar con Waitron', exact: true}).waitFor();
        assert.equal(page.url(), `${site}/contact`);
      }
    } finally { await page.close(); }
  }
});

test('the real server takes a report from the built page and queues both emails', async () => {
  const fixture = await startTurnstilePortalFixture(contactEmail);
  try {
    const page = await fixture.browser.newPage({locale: 'en'}); page.setDefaultTimeout(5000);
    await interceptTurnstile(page, {automatic: true});
    await page.goto(fixture.origin + linked(address)); await fillReport(page);
    await send(page).click();
    await page.getByRole('heading', {name: 'Report sent', exact: true}).waitFor();
    assert.deepEqual((await fixture.db.pool.query('SELECT kind FROM email_outbox ORDER BY kind')).rows, [{kind: 'contact_message'}, {kind: 'report_receipt'}]);
  } finally { await fixture.close(); }
});
