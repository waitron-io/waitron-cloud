import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium, type Page} from 'playwright';
import axe from 'axe-core';
import {translations} from '../src/locale.ts';

const requestId = '10000000-0000-4000-8000-000000000001';
const venueId = '';
const businesses = [
  {organisationId: '20000000-0000-4000-8000-000000000001', legalBusinessId: '30000000-0000-4000-8000-000000000001', organisationName: 'Café Sol', legalBusinessName: 'Sol SL', countryCode: 'ES'},
  {organisationId: '20000000-0000-4000-8000-000000000002', legalBusinessId: '30000000-0000-4000-8000-000000000002', organisationName: 'Bar Luna', legalBusinessName: 'Luna SL', countryCode: 'ES'},
];
const view = {requestId, venueId, environment: 'test', state: 'awaiting_cloud', expiresAt: '2099-01-01T00:00:00Z'};
const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app = new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

async function start(page: Page, single = false, pairing: Omit<typeof view, 'environment'> & {environment: string; venueName?: string; preparation?: true} = view, offered = single ? [businesses[0]!] : businesses) {
  const writes: {path: string; body: unknown}[] = [];
  let failure: {status: number; error: string} | undefined;
  let freshUntil:string|null='2099-01-01T00:00:00Z';
  let methods=['passkey','recovery'];
  await page.route('https://portal.test/connect', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/account', '');
    if (path === '/session' || path === '/session/activity') return route.fulfill({json: {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'}});
    if(path==='/action-proof')return route.fulfill({json:{methods,freshUntil}});
    if(path==='/action-proof/factor'){freshUntil='2099-01-01T00:00:00Z';return route.fulfill({json:{}});}
    if (path === '/pairing/businesses') return route.fulfill({json: {businesses: offered}});
    if (request.method() === 'POST') writes.push({path, body: request.postDataJSON()});
    if (path === '/pairing/inspect') return route.fulfill({json: pairing});
    if (path === '/pairing/approve') {
      if (failure) return route.fulfill({status: failure.status, json: {error: failure.error}});
      const chosen = businesses.find(b => b.legalBusinessId === request.postDataJSON().legalBusinessId)!;
      return route.fulfill({json: {...pairing, ...chosen, state: 'awaiting_local'}});
    }
    return route.fulfill({status: 503, json: {error: 'unavailable'}});
  });
  await page.goto(`https://portal.test/connect#request=${requestId}`);
  await page.addStyleTag({content: styles}); await page.addScriptTag({content: bundle.outputFiles[0]!.text});
  await page.locator('wt-input[name=pairingCode] input').waitFor();
  return {writes, approvals:()=>writes.filter(w=>w.path==='/pairing/approve').length, proof:(fresh:string|null,enrolled=true)=>{freshUntil=fresh;methods=enrolled?['app','recovery']:['email'];}, fail: (value: typeof failure) => {failure = value;}};
}

for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
  test(`${locale} ${theme} ${width}: choosing a business clears the choose-a-business message`, async () => {
    const browser = await chromium.launch({headless: true});
    try {
      const page = await browser.newPage({locale, colorScheme: theme, viewport: {width, height: 1000}}); page.setDefaultTimeout(4000);
      const c = translations[locale], api = await start(page);
      const code = page.locator('wt-input[name=pairingCode] input');
      await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
      await page.locator('wt-input[name=pairingCode]').getByText(c.pairCodeError, {exact: true}).waitFor();
      assert.equal(await page.getByRole('alert').count(), 0, 'the message shows under the field only');
      assert.deepEqual(api.writes, [], 'a blank code is refused locally');
      await code.fill('12345678'); await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
      const choice = page.locator('select[name=legalBusinessId]'), approve = page.getByRole('button', {name: c.pairApprove, exact: true});
      await choice.waitFor(); assert.equal(await choice.inputValue(), '');
      assert.equal(await page.locator('.venue-id').textContent(),locale==='en'?'New venue':'Nuevo local');
      await approve.click(); await page.locator('#business-error').filter({hasText: c.pairChoice}).waitFor();
      assert.equal(await page.getByRole('alert').count(), 0, 'the message shows under the choice only');
      assert.equal(await choice.evaluate(element => element === document.activeElement), true, 'the choice takes focus');
      assert.equal(api.writes.length, 1, 'approval without a business sends no request');
      assert.equal(await choice.getAttribute('aria-invalid'), 'true');
      assert.equal(await page.locator('#business-error').textContent(), c.pairChoice);
      await choice.selectOption('');
      assert.equal(await choice.getAttribute('aria-invalid'), 'true', 'an empty choice has not resolved the error');
      await choice.selectOption(businesses[0]!.legalBusinessId);
      assert.equal(await choice.inputValue(), businesses[0]!.legalBusinessId);
      assert.equal(await choice.getAttribute('aria-invalid'), 'false');
      assert.equal(await page.locator('#business-error').textContent(), '');
      assert.equal(await page.getByRole('alert').count(), 0, 'resolved feedback adds no alert');
      assert.equal(api.writes.length, 1, 'choosing does not approve');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.PAIRING_CHOICE_RECEIPT_DIR) {
        await mkdir(process.env.PAIRING_CHOICE_RECEIPT_DIR, {recursive: true});
        await page.screenshot({path: `${process.env.PAIRING_CHOICE_RECEIPT_DIR}/${locale}-${theme}-${width}.png`, fullPage: true});
      }
      api.proof(null,false);await approve.click();
      await page.getByRole('alert').filter({hasText:c.pairEnrollment}).getByRole('link',{name:c.accountSecurity,exact:true}).waitFor();
      assert.equal(api.approvals(),0);
      if(process.env.PAIRING_CHOICE_RECEIPT_DIR)await page.screenshot({path:`${process.env.PAIRING_CHOICE_RECEIPT_DIR}/${locale}-${theme}-${width}-enroll.png`,fullPage:true});
      await page.getByRole('link',{name:c.accountSecurity,exact:true}).click();
      await page.getByRole('heading',{name:c.account,exact:true}).waitFor();
      await page.goBack();await page.getByRole('alert').filter({hasText:c.pairEnrollment}).getByRole('link',{name:c.accountSecurity,exact:true}).waitFor();
      api.proof(null);await approve.click();
      const dialog=page.locator('.action-window');
      await dialog.getByRole('dialog',{name:locale==='en'?'Verify it’s you to approve this venue':'Verifica que eres tú para aprobar este local'}).waitFor();
      await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run(document)).violations),[]);
      assert.equal(api.approvals(),0,'fresh proof precedes Cloud approval');
      if(process.env.PAIRING_CHOICE_RECEIPT_DIR)await page.screenshot({path:`${process.env.PAIRING_CHOICE_RECEIPT_DIR}/${locale}-${theme}-${width}-proof.png`,fullPage:true});
      const field=dialog.locator('wt-input[name=actionProofCode] input');
      await field.fill('123456');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'detached'});
      assert.equal(api.approvals(),0);
      for (const [status, error, expected] of [
        [403, 'permission_denied', c.pairPermission],
        [404, 'pairing_unavailable', c.pairUnavailable],
        [503, 'unavailable', c.pairUncertain],
      ] as const) {
        api.fail({status, error}); await approve.click();
        if(status===403){
          await field.waitFor();
          assert.equal(await field.inputValue(),'');
          await field.fill('11111111222222223333333344444444');
          await dialog.locator('[data-confirm]:not([aria-disabled=true])').getByRole('button',{name:c.factorVerify,exact:true}).click();
        }
        await page.getByRole('alert').filter({hasText: expected}).waitFor();
        assert.equal(api.approvals(),status===403?1:status===404?2:3);
        const before: number = api.writes.length;
        await choice.selectOption(await choice.inputValue() === businesses[0]!.legalBusinessId ? businesses[1]!.legalBusinessId : businesses[0]!.legalBusinessId);
        assert.equal(await page.getByRole('alert').filter({hasText: expected}).count(), 1, 'business edits preserve server refusals and uncertainty');
        assert.equal(await choice.getAttribute('aria-invalid'), 'false');
        assert.equal(api.writes.length, before);
      }
      await page.evaluate(() => {const app = (window as any).app; app.pairing.codeError = true; app.pairing.error = 'pairCodeError'; app.draw();});
      await choice.selectOption(businesses[1]!.legalBusinessId);
      assert.equal(await page.locator('wt-input[name=pairingCode]').getByText(c.pairCodeError, {exact: true}).count(), 1);
      assert.equal(await code.getAttribute('aria-invalid'), 'true', 'business edits do not clear a code error');
      await choice.selectOption(''); await approve.click();
      await page.locator('#business-error').filter({hasText: c.pairChoice}).waitFor();
      const before: number = api.writes.length;
      await choice.selectOption(businesses[1]!.legalBusinessId);
      assert.equal(await page.getByRole('alert').count(), 0);
      assert.equal(await page.locator('#business-error').textContent(), '');
      assert.equal(api.writes.length, before);
      api.fail(undefined); api.proof(null); await approve.click();
      await field.fill('123456');
      await dialog.locator('[data-confirm]:not([aria-disabled=true])').getByRole('button',{name:c.factorVerify,exact:true}).click();
      await page.getByText(c.pairApproved, {exact: true}).waitFor();
      assert.equal(api.approvals(),4);
      assert.deepEqual(api.writes.at(-1), {path: '/pairing/approve', body: {requestId, code: '12345678', organisationId: businesses[1]!.organisationId, legalBusinessId: businesses[1]!.legalBusinessId}});
      assert.deepEqual(await page.locator('dt, dd').allTextContents(), locale === 'en'
        ? ['Venue ID', 'New venue', 'Test venue', 'Business', 'Luna SL']
        : ['ID del local', 'Nuevo local', 'Local de pruebas', 'Negocio', 'Luna SL']);
      const accountLink = page.getByRole('link', {name: locale === 'en' ? 'Your venues' : 'Tus locales'});
      assert.equal(await accountLink.getAttribute('href'), '/account');
      if (process.env.PAIRING_CHOICE_RECEIPT_DIR) await page.screenshot({
        path: `${process.env.PAIRING_CHOICE_RECEIPT_DIR}/${locale}-${theme}-${width}-approved.png`, fullPage: true,
      });
      await page.close();
    } finally { await browser.close(); }
  });

  test(`${locale} ${theme} ${width}: an existing venue can be approved after choosing the wrong business`,async()=>{
    const browser=await chromium.launch({headless:true});
    try{
      const c=translations[locale];
      const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});
      page.setDefaultTimeout(4000);
      const api=await start(page,false,{...view,venueId:'40000000-0000-4000-8000-000000000001',venueName:'Bar Luna'});
      await page.locator('wt-input[name=pairingCode] input').fill('12345678');
      await page.getByRole('button',{name:c.pairInspect,exact:true}).click();
      const choice=page.locator('select[name=legalBusinessId]'),approve=page.getByRole('button',{name:c.pairApprove,exact:true});
      await choice.selectOption(businesses[0]!.legalBusinessId);
      assert.equal(await page.locator('.venue-id').textContent(),'40000000-0000-4000-8000-000000000001');
      api.fail({status:403,error:'venue_in_other_business'});await approve.click();
      const reason=locale==='en'?'This venue belongs to a different business.':'Este local pertenece a otro negocio.';
      await page.getByText(reason,{exact:true}).waitFor();
      assert.equal(await page.locator('#business-error').textContent(),reason);
      assert.equal(await choice.getAttribute('aria-invalid'),'true');
      assert.ok(await choice.evaluate(el=>el.matches(':focus')));
      if(process.env.PAIRING_CHOICE_RECEIPT_DIR)await page.screenshot({path:`${process.env.PAIRING_CHOICE_RECEIPT_DIR}/${locale}-${theme}-${width}-wrong.png`,fullPage:true});
      await choice.selectOption(businesses[1]!.legalBusinessId);
      assert.equal(await page.locator('#business-error').textContent(),'');
      assert.equal(await choice.getAttribute('aria-invalid'),'false');
      api.fail(undefined);await approve.click();await page.getByText(c.pairApproved,{exact:true}).waitFor();
      assert.deepEqual(api.writes.at(-1),{path:'/pairing/approve',body:{requestId,code:'12345678',organisationId:businesses[1]!.organisationId,legalBusinessId:businesses[1]!.legalBusinessId}});
    } finally { await browser.close(); }
  });
}

for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280])
  test(`${locale} ${theme} ${width}: a venue that is already live is named as the reason`, async () => {
    const browser = await chromium.launch({headless: true});
    try {
      const page = await browser.newPage({locale, colorScheme: theme, viewport: {width, height: 1000}}); page.setDefaultTimeout(4000);
      const c = translations[locale], api = await start(page, true, {...view, venueId: '40000000-0000-4000-8000-000000000001'});
      await page.locator('wt-input[name=pairingCode] input').fill('12345678');
      await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
      api.fail({status: 403, error: 'venue_went_live'});
      await page.getByRole('button', {name: c.pairApprove, exact: true}).click();
      await page.getByText(locale === 'en' ? 'This venue is already live.' : 'Este local ya está en vivo.', {exact: true}).waitFor();
      assert.equal(await page.getByText(c.pairPermission, {exact: true}).count(), 0);
      if (process.env.PAIRING_CHOICE_RECEIPT_DIR) await page.screenshot({
        path: `${process.env.PAIRING_CHOICE_RECEIPT_DIR}/${locale}-${theme}-${width}-live.png`, fullPage: true,
      });
    } finally { await browser.close(); }
  });

for (const locale of ['en', 'es'] as const) test(`${locale}: a single business still approves without a choice list`, async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({locale}); page.setDefaultTimeout(4000);
    await page.clock.install({time: new Date('2026-12-29T10:00:00Z')});
    await page.clock.pauseAt(new Date('2026-12-29T10:01:00Z'));
    const existingVenueId = '40000000-0000-4000-8000-000000000001', venueName = 'Café Sol';
    const c = translations[locale], api = await start(page, true, {...view, venueId: existingVenueId, venueName});
    const details = page.locator('.pairing-details');
    const nameLabel = details.getByText(locale === 'en' ? 'Venue name' : 'Nombre del local', {exact: true});
    await page.locator('wt-input[name=pairingCode] input').fill('12345678');
    await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
    await page.getByRole('button', {name: c.pairApprove, exact: true}).waitFor();
    assert.equal(await page.locator('dt').filter({hasText: c.pairBusiness}).locator('+ dd').textContent(), 'Sol SL');
    assert.equal(await nameLabel.locator('+ dd').textContent(), venueName);
    assert.equal(await details.locator('.venue-id').textContent(), existingVenueId);
    await page.getByRole('button', {name: c.pairApprove, exact: true}).click();
    await page.getByText(c.pairApproved, {exact: true}).waitFor();
    assert.equal(await page.locator('select[name=legalBusinessId]').count(), 0);
    assert.equal(await nameLabel.locator('+ dd').textContent(), venueName);
    assert.equal(await details.locator('.venue-id').textContent(), existingVenueId);
    assert.deepEqual(api.writes, [{path: '/pairing/inspect', body: {requestId, code: '12345678'}}, {path: '/pairing/approve', body: {requestId, code: '12345678', organisationId: businesses[0]!.organisationId, legalBusinessId: businesses[0]!.legalBusinessId}}]);
  } finally { await browser.close(); }
});

for (const locale of ['en', 'es'] as const) for (const [name, extra, mark] of [
  ['a venue in preparation', {preparation: true}, {en: 'Preparation', es: 'Preparación'}],
  ['a test venue', {}, {en: 'Test venue', es: 'Local de pruebas'}],
  ['an ordinary venue', {environment: 'production'}, undefined],
] as const) test(`${locale}: ${name} has ${mark ? 'one mark under its name' : 'no mark'}, before and after approval, and no group name shows`, async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({locale, viewport: {width: 390, height: 1000}}); page.setDefaultTimeout(4000);
    const c = translations[locale], venue = '40000000-0000-4000-8000-000000000001';
    await start(page, false, {...view, venueId: venue, venueName: 'Café Sol', ...extra});
    await page.locator('wt-input[name=pairingCode] input').fill('12345678');
    await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
    const choice = page.locator('select[name=legalBusinessId]'), facts = page.locator('.pairing-details').locator('dt, dd');
    await choice.waitFor();
    const named = [locale === 'en' ? 'Venue name' : 'Nombre del local', 'Café Sol', ...mark ? [mark[locale]] : [], locale === 'en' ? 'Venue ID' : 'ID del local', venue];
    assert.deepEqual(await facts.allTextContents(), named);
    assert.deepEqual(await choice.locator('option').allTextContents(), [c.pairChoice, 'Sol SL (ES)', 'Luna SL (ES)']);
    if (process.env.PAIRING_CHOICE_RECEIPT_DIR) await page.screenshot({
      path: `${process.env.PAIRING_CHOICE_RECEIPT_DIR}/${locale}-${'preparation' in extra ? 'preparation' : mark ? 'test' : 'ordinary'}-mark.png`, fullPage: true,
    });
    await choice.selectOption(businesses[1]!.legalBusinessId);
    await page.getByRole('button', {name: c.pairApprove, exact: true}).click();
    await page.getByText(c.pairApproved, {exact: true}).waitFor();
    assert.deepEqual(await facts.allTextContents(), [...named, locale === 'en' ? 'Business' : 'Negocio', 'Luna SL']);
  } finally { await browser.close(); }
});

for (const locale of ['en', 'es'] as const) test(`${locale}: only two businesses of one name and country also name their group`, async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({locale, viewport: {width: 390, height: 1000}}); page.setDefaultTimeout(4000);
    const c = translations[locale], [sol, luna] = businesses as [typeof businesses[0], typeof businesses[0]];
    const twin = {...luna, organisationName: 'Playa', legalBusinessName: 'Sol SL', legalBusinessId: '30000000-0000-4000-8000-000000000003'};
    const abroad = {...twin, organisationName: 'Porto', countryCode: 'PT', legalBusinessId: '30000000-0000-4000-8000-000000000004'};
    const api = await start(page, false, view, [sol, twin, luna, abroad]);
    await page.locator('wt-input[name=pairingCode] input').fill('12345678');
    await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
    const choice = page.locator('select[name=legalBusinessId]');
    await choice.waitFor();
    assert.deepEqual(await choice.locator('option').allTextContents(),
      [c.pairChoice, 'Café Sol · Sol SL (ES)', 'Playa · Sol SL (ES)', 'Luna SL (ES)', 'Sol SL (PT)']);
    await choice.selectOption({label: 'Playa · Sol SL (ES)'});
    assert.equal(await choice.inputValue(), twin.legalBusinessId);
    assert.equal(api.approvals(), 0);
  } finally { await browser.close(); }
});

async function approveVenue(page: Page) {
  const c = translations.en;
  await page.locator('wt-input[name=pairingCode] input').fill('12345678');
  await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
  await page.getByRole('button', {name: c.pairApprove, exact: true}).click();
  await page.getByText(c.pairApproved, {exact: true}).waitFor();
  return c;
}

test('the approved page shows the box completing without a reload or another approval', async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({locale: 'en'});
    page.setDefaultTimeout(9000);
    const api = await start(page, true, {...view, expiresAt: new Date(Date.now()+600000).toISOString()});
    await page.clock.setFixedTime(new Date(Date.now()+660000));
    const c = await approveVenue(page);
    await page.route('**/api/account/pairing/inspect', route =>
      route.fulfill({json: {...view, ...businesses[0], state: 'complete'}}));
    await page.getByText(c.pairComplete, {exact: true}).waitFor();
    assert.equal(api.approvals(), 1);
  } finally { await browser.close(); }
});

test('a refused approval check removes the instruction to confirm on the box', async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({locale: 'en'});
    page.setDefaultTimeout(7000);
    await start(page, true);
    const c = await approveVenue(page);
    await page.route('**/api/account/pairing/inspect', route =>
      route.fulfill({status: 400, json: {error: 'pairing_unavailable'}}));
    await page.getByText(c.pairUnavailable, {exact: true}).waitFor();
    assert.equal(await page.getByText(c.pairApproved, {exact: true}).count(), 0);
    assert.equal(await page.getByRole('link', {name: c.installations, exact: true}).count(), 1);
    await page.evaluate(() => (window as any).app.logout());
    assert.equal(await page.getByText(c.pairApproved, {exact: true}).count(), 0);
  } finally { await browser.close(); }
});

test('space out later checks so two waiting pages can share the pairing allowance', async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({locale: 'en'});
    page.setDefaultTimeout(4000);
    await page.clock.install({time: new Date('2026-12-29T10:00:00Z')});
    await page.clock.pauseAt(new Date('2026-12-29T10:01:00Z'));
    await start(page, true);
    const c = await approveVenue(page);
    let checks = 0;
    await page.route('**/api/account/pairing/inspect', route =>
      route.fulfill({json: {...view, ...businesses[0], state: ++checks === 1 ? 'awaiting_local' : 'complete'}}));
    const first = page.waitForResponse('**/api/account/pairing/inspect');
    await page.clock.runFor(3000);
    await (await first).finished();
    await page.clock.runFor(5999);
    assert.equal(checks, 1);
    await page.clock.runFor(1);
    await page.getByText(c.pairComplete, {exact: true}).waitFor();
    assert.equal(checks, 2);
  } finally { await browser.close(); }
});

test('a refused approval asks again and changing business closes that check',async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({locale:'en'});page.setDefaultTimeout(4000);
    const api=await start(page,false),c=translations.en;
    await page.locator('wt-input[name=pairingCode] input').fill('12345678');
    await page.getByRole('button',{name:c.pairInspect,exact:true}).click();
    await page.locator('select[name=legalBusinessId]').selectOption(businesses[0]!.legalBusinessId);
    api.fail({status:403,error:'proof_required'});
    await page.route('**/api/account/pairing/approve',route=>{api.proof(null);return route.fallback();});
    await page.getByRole('button',{name:c.pairApprove,exact:true}).click();
    await page.locator('.action-window wt-input[name=actionProofCode] input').waitFor();
    await page.evaluate(other=>{const app=(window as any).app;app.pairing.selected=other;app.draw();},businesses[1]!.legalBusinessId);
    await page.locator('.action-window').waitFor({state:'detached'});
    assert.equal(api.approvals(),1);
  }finally{await browser.close();}
});
