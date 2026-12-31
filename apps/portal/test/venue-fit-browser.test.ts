import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {chromium, type Browser, type Page} from 'playwright';
import {openScene, scenes, type SceneName} from './venue-pages.ts';
import {openAccountSettings} from './open-account-menu.ts';

let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });
const names = Object.keys(scenes) as SceneName[];

/** What a person cannot read, reach or press on the page as it stands. */
const faults = (page: Page) => page.evaluate(() => {
  const wrong = new Set<string>(), all: Element[] = [];
  const walk = (root: ParentNode) => { for (const element of root.querySelectorAll('*')) { all.push(element); if (element.shadowRoot) walk(element.shadowRoot); } };
  walk(document);
  const parent = (element: Element): Element | null => element.assignedSlot ?? element.parentElement ?? ((element.getRootNode() as ShadowRoot).host ?? null);
  const shown = (element: Element) => element.checkVisibility({visibilityProperty: true, opacityProperty: true});
  if (document.documentElement.scrollWidth > innerWidth) wrong.add('the page scrolls sideways');
  for (const element of all) {
    if (!shown(element) || element.closest('svg, option')) continue;
    for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE && node.textContent!.trim() && element.tagName !== 'STYLE') {
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect(), said = node.textContent!.trim().replace(/\s+/g, ' ').slice(0, 50);
      if (!text.width) continue;
      const seen = getComputedStyle(element).textOverflow === 'ellipsis' ? element.getBoundingClientRect() : text;
      if (seen.left < -1 || seen.right > innerWidth + 1) wrong.add(`"${said}" runs off the page`);
      let bounds = text;
      for (let box: Element | null = element; box; box = parent(box)) {
        const style = getComputedStyle(box), rect = box.getBoundingClientRect();
        // The business in the header ends in an ellipsis when its name is too long, and Waitron's own bar for ticked rows shortens the word after the number. So does its field with the label inside an empty box.
        if (box.matches('html, body, .business, .field-label-text') || (box.getRootNode() as ShadowRoot).host?.matches('wt-selecting-header')) break;
        if (['auto', 'scroll'].includes(style.overflowY) && (box.getRootNode() as ShadowRoot).host?.matches('wt-modal')) {
          const top = rect.top + box.clientTop - box.scrollTop;
          if (bounds.top < top - 1 || bounds.bottom > top + box.scrollHeight + 1 ||
              bounds.left < rect.left - 1 || bounds.right > rect.right + 1) wrong.add(`"${said}" runs outside its panel`);
          // The dialog clips the panel, whose content can scroll past its edges.
          bounds = rect;
        }
        if ([style.overflowX, style.overflowY].some(value => ['hidden', 'clip'].includes(value)) && (bounds.left < rect.left - 1 || bounds.right > rect.right + 1 || bounds.top < rect.top - 1 || bounds.bottom > rect.bottom + 1)) wrong.add(`"${said}" is cut by ${box.tagName}`);
      }
    }
    if (element.matches('button, a[href], select, summary, input:not([type=hidden]), textarea') && !element.matches('p a, dd a, li > a:not(nav a), .picking input')) {
      const rect = element.matches('.tick input') ? element.closest('label')!.getBoundingClientRect() : element.getBoundingClientRect();
      const name = (element.getAttribute('aria-label') ?? element.textContent!.trim()) || element.getAttribute('name') || element.tagName;
      if (rect.height < 43.5 || rect.width < 43.5) wrong.add(`${name.slice(0, 50)} is only ${Math.round(rect.width)} × ${Math.round(rect.height)} to press`);
      const icon = element.querySelector('wt-icon')?.getBoundingClientRect();
      if (icon?.width && (icon.left < rect.left - .5 || icon.right > rect.right + .5 || icon.top < rect.top - .5 || icon.bottom > rect.bottom + .5)) wrong.add(`the sign of ${name.slice(0, 50)} is larger than its button`);
    }
  }
  let level = 0;
  const headings = all.filter(element => element.matches('h1, h2, h3, h4, h5, h6') && shown(element)).map(element => Number(element.tagName[1]));
  for (const next of headings) { if (next > level + 1) wrong.add(`a heading ${next} follows a heading ${level}`); level = next; }
  if (headings.filter(value => value === 1).length !== 1) wrong.add('the page has not one main title');
  return [...wrong];
});

for (const locale of ['en', 'es'] as const) for (const [size, width, text] of [['phone', 390, 100], ['narrow phone', 320, 100], ['desktop', 1280, 100], ['phone with text at twice the size', 390, 200]] as const)
  test(`${locale}: every page can be read, reached and pressed (${size})`, async () => {
    const wrong: Record<string, string[]> = {};
    for (const name of names) {
      const {page} = await openScene(browser, name, {locale, width, text});
      const found = await faults(page);
      if (name === 'account') {
        await page.locator('#sessions-heading').click({timeout: 3000});
        await page.locator('.session-list li').first().waitFor({timeout: 3000});
        await page.locator('#alerts-tab').click();
        await page.locator('#alerts-tab-panel wt-button[aria-controls]').click();
        await page.locator('#alert-language').waitFor({timeout: 3000});
        found.push(...await faults(page));
      }
      if (found.length) wrong[name] = found;
      await page.close();
    }
    assert.deepEqual(wrong, {});
  });

for (const locale of ['en', 'es'] as const) for (const width of [390, 320, 1280])
  test(`${locale}: the top bar and both menus grow with the browser's text and still fit (${width} wide)`, async () => {
    for (const name of ['menu', 'person'] as const) {
      const {page} = await openScene(browser, name, {locale, width, text: 200});
      const small = await page.locator('.account-bar .business, .account-nav:popover-open a, .account-nav:not([popover]) a, #account-menu:popover-open :is(strong, a, label, select, button)').evaluateAll(all =>
        all.filter(e => e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 28).map(e => e.textContent!.trim() + ' ' + getComputedStyle(e).fontSize));
      assert.deepEqual({small, faults: await faults(page)}, {small: [], faults: []}, name);
      if (width < 1280 || name === 'person') assert.equal(await page.locator(':popover-open').count(), 1);
      await page.close();
    }
  });

test('no page below a venue starts with an empty strip in its card', async () => {
  const gaps: Record<string, number> = {};
  for (const name of ['backups', 'backups-none', 'remote', 'remote-blocked', 'remote-stopped', 'details', 'translation', 'reports', 'diagnostics', 'remove'] as const) {
    const {page} = await openScene(browser, name);
    const selector = name.startsWith('remote') ? '.public-addresses > wt-card:first-child'
      : name === 'reports' ? '.sent-reports wt-card' : '.installation > wt-card';
    gaps[name] = await page.locator(selector).evaluate(card => {
      const words = document.createTreeWalker(card, NodeFilter.SHOW_TEXT), range = document.createRange();
      while (words.nextNode()) {
        range.selectNodeContents(words.currentNode);
        const text = range.getBoundingClientRect();
        if (words.currentNode.textContent!.trim() && text.height)
          return Math.round((words.currentNode.parentElement!.closest('wt-button')?.getBoundingClientRect() ?? text).top - card.getBoundingClientRect().top);
      }
      return Infinity;
    });
    await page.close();
  }
  assert.deepEqual(Object.entries(gaps).filter(([, gap]) => gap > 24), []);
});

for (const name of ['first-none', 'first-one', 'first-two', 'backups', 'remote', 'history'] as const)
  test(`Refresh keeps the keyboard once the page is read again: ${name}`, async () => {
    const {page, c} = await openScene(browser, name);
    const refresh = page.getByRole('button', {name: name === 'history' ? c.refreshSentReports : c.refreshStatus, exact: true});
    await refresh.focus();
    const answered = page.waitForResponse(name === 'history' ? '**/security-audit/read' : '**/installations');
    await page.keyboard.press('Enter');
    await answered;
    await page.waitForFunction(() => document.activeElement?.matches('.restaurant-title wt-button'), undefined, {timeout: 3000});
    await page.close();
  });

test('the keyboard follows a person into a page, back, out of a window and past a deletion', async () => {
  const at = (page: Page, selector: string, text: string) => page.locator(selector).filter({hasText: new RegExp('^' + text + '$')}).waitFor();
  const {page, c} = await openScene(browser, 'first-one');
  const main = page.getByRole('main');
  await main.getByRole('link', {name: /^Backups/}).press('Enter');
  await at(page, 'h1:focus', 'Backups');
  await page.goBack();
  await at(page, 'h1:focus', 'Café Sol');
  await main.getByRole('link', {name: /^Backups/}).press('Enter');
  await at(page, 'h1:focus', 'Backups');
  await main.getByRole('button', {name: c.selectFiles, exact: true}).press('Enter');
  await page.locator('.picking input').first().press('Space');
  await main.getByRole('button', {name: c.deleteFiles, exact: true}).press('Enter');
  const dialog = page.locator('wt-delete-dialog');
  await dialog.getByRole('button', {name: c.billingBackupCancel, exact: true}).press('Enter');
  await page.waitForFunction(() => document.activeElement?.matches('wt-selecting-header'));
  await main.getByRole('button', {name: c.deleteFiles, exact: true}).press('Enter');
  await dialog.getByRole('button', {name: c.deleteFiles, exact: true}).press('Enter');
  await page.getByText(c.fileDeleting, {exact: true}).waitFor();
  await page.waitForFunction(() => document.activeElement?.closest('main') && document.activeElement !== document.body);
  await main.getByRole('link', {name: 'Café Sol', exact: true}).press('Enter');
  await at(page, 'h1:focus', 'Café Sol');
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(locale + ': skip navigation and reach account actions', async () => {
  const {page, c} = await openScene(browser, 'first-one', {locale, width: 1280});
  const address = page.url();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', {name: locale === 'en' ? 'Skip to content' : 'Saltar al contenido'});
  assert.equal(await skip.count(), 1);
  assert.ok(await skip.evaluate(link => link.matches(':focus') && getComputedStyle(link).opacity === '1'));
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('main h1:focus').count(), 1);
  assert.equal(page.url(), address);
  await openAccountSettings(page, c);
  await page.locator('#edit-password').click();
  assert.ok((await page.locator('.credential-settings a[href="/forgot-password"]').boundingBox())!.height >= 44);
  const finish = (element: Element) => {
    const {backgroundColor, borderRadius, boxShadow} = getComputedStyle(element);
    return {backgroundColor, borderRadius, boxShadow};
  };
  await page.getByRole('tab', {name: c.emailAlerts}).click();
  await page.locator('#alerts-tab-panel').getByRole('button', {name: c.changeSetting}).click();
  const language=page.locator('#alert-language');
  const appearance=await language.evaluate(finish);
  await page.emulateMedia({forcedColors:'active'});
  assert.equal(await language.evaluate(el=>getComputedStyle(el).borderTopStyle),'solid');
  await page.emulateMedia({forcedColors:'none'});
  await page.goto(new URL('/account/business', address).href);
  await page.locator('#transfer-business').click();
  const dialog=page.locator('.action-window');
  await dialog.locator('input').blur();
  assert.deepEqual(await dialog.locator('wt-input .field').evaluate(finish), appearance);
  assert.equal(await dialog.locator('select').count(),0);
  await dialog.locator('input').fill('recipient@example.test');
  await dialog.getByRole('button',{name:c.continue,exact:true}).click();
  await dialog.getByText('Sol Hostelería SL',{exact:true}).waitFor();
  const intro=dialog.getByText(c.transferLoss,{exact:true});
  assert.ok(await intro.evaluate(p=>p.getBoundingClientRect().width<=720));
  const right = (e: Element) => Math.round(e.getBoundingClientRect().right);
  assert.equal(await dialog.getByRole('button',{name:c.transferSend}).evaluate(right),await intro.evaluate(right));
  await page.close();
});

test('remote addresses have room to tap', async () => {
  const {page} = await openScene(browser, 'remote');
  const addresses = page.locator('.remote-setup .fact-value a[href^="https://"]');
  assert.ok(await addresses.count());
  for (const link of await addresses.all()) assert.ok((await link.boundingBox())!.height >= 44);
  await page.close();
});

test('Enter registers in the chosen group when several qualify', async () => {
  const {page, c} = await openScene(browser, 'account');
  const organisations = ['First', 'Second'].map((name, index) => ({
    name, id: '10000000-0000-4000-8000-00000000000' + index, canRegister: true,
  }));
  const data = {organisations, countryCode: 'ES', businesses: [], canStartOrganisation: false};
  const writes: unknown[] = [];
  await page.route('**/api/account/businesses', route => {
    if (route.request().method() === 'POST') writes.push(route.request().postDataJSON());
    return route.fulfill({json: data});
  });
  await page.goto(new URL('/account/business', page.url()).href);
  const panel = page.locator('#account-businesses');
  await panel.getByRole('button', {name: c.businessRegister}).click();
  const add = panel.getByRole('form', {name: c.businessRegister});
  await add.locator('select:focus').waitFor();
  assert.equal(await panel.locator('form').count(), 1);
  const choice = add.getByRole('combobox');
  assert.deepEqual(await choice.locator('option:not([disabled])').allTextContents(),
    ['No businesses yet · 1', 'No businesses yet · 2']);
  const name = add.getByRole('textbox', {name: c.legalName});
  await name.fill('   ');
  await name.press('Enter');
  assert.ok(await name.evaluate(input => input.matches(':focus[aria-invalid=true]')));
  assert.equal(await add.locator('input[aria-invalid=true]').count(), 2);
  assert.ok(await add.getByRole('button', {name: c.businessRegister}).isDisabled());
  await name.fill('New SL');
  const tax = add.getByRole('textbox', {name: c.businessTaxNumber});
  await tax.fill('ES-9999');
  await tax.press('Enter');
  assert.ok(await choice.evaluate(el => el.matches(':focus:invalid')));
  assert.equal(await choice.getAttribute('aria-invalid'), 'true');
  assert.deepEqual(writes, []);
  await choice.selectOption(organisations[1]!.id);
  assert.equal(await choice.getAttribute('aria-invalid'), 'false');
  await tax.press('Enter');
  await panel.getByRole('status').waitFor();
  assert.equal(await add.count(), 0);
  assert.deepEqual(writes, [{organisationId: organisations[1]!.id, legalName: 'New SL', taxNumber: 'ES-9999', countryCode: 'ES'}]);
  await page.close();
});

test('account headings at the same level share a size', async () => {
  const {page} = await openScene(browser, 'account');
  for (const tag of ['h2', 'h3']) {
    const sizes = await page.locator('main ' + tag).evaluateAll(all => all.map(h => ({
      settings: !!h.closest('.account-settings'), size: getComputedStyle(h).fontSize,
    })));
    const settings = sizes.filter(h => h.settings).map(h => h.size);
    const venue = sizes.filter(h => !h.settings).map(h => h.size);
    assert.equal(new Set(settings).size, 1, settings.join(', '));
    assert.ok(new Set(venue).size <= 1, venue.join(', '));
  }
  await page.close();
});

test('skip closes the phone menu before focusing the heading', async () => {
  const {page} = await openScene(browser, 'menu');
  assert.equal(await page.locator('#account-nav:popover-open').count(), 1);
  await page.getByRole('link', {name: 'Skip to content'}).press('Enter');
  assert.equal(await page.locator('main h1:focus').count(), 1);
  await page.close();
});
