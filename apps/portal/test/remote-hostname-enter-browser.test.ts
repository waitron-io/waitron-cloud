import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const id = '12345678-1234-4234-8234-123456789abc';
const view = {installationId: id, revision: 1, revoked: false,
  names: {staff: {assigned: 'staff.venue.example', current: 'staff.venue.example'}, public: {assigned: 'venue.example', current: 'venue.example'}},
  service: {state: 'provisioning', health: 'unknown', observedAt: null, validUntil: null}};
const dns = {installationId: id, kind: 'staff', hostname: 'staff.cafe.example', records: [
  {type: 'CNAME', name: 'staff.cafe.example', value: 'staff.venue.example'}]};

for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
  const handlerCases = locale === 'en' && theme === 'light' && width === 390 ? ['ordinary', 'delayed', 'missing'] as const : ['ordinary'] as const;
  for (const handler of handlerCases) test(handler === 'missing' ? `${locale} ${theme} ${width}: missing DNS handler observation times out` : `${locale} ${theme} ${width}: Enter in the hostname field reviews it without applying${handler === 'ordinary' ? '' : ` (${handler} handler)`}`, async t => {
    const browser = await chromium.launch({headless: true});
    let releaseDns = () => {};
    try {
      const page = await browser.newPage({locale, colorScheme: theme, viewport: {width, height: 1000}});
      page.setDefaultTimeout(3000);
      const c = translations[locale], dnsRequests: unknown[] = [], applyRequests: unknown[] = [];
      let limited = false;
      const dnsHeld = new Promise<void>(resolve => {releaseDns = resolve;});
      await page.route('https://portal.test/account/venues/'+id+'/remote-access', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
      await page.route('**/api/account/**', async route => {
        const request = route.request(), endpoint = new URL(request.url()).pathname.replace('/api/account', '');
        if(endpoint==='/action-proof')return route.fulfill({json:{methods:['passkey','recovery'],freshUntil:'2099-01-01T00:00:00Z'}});
        if (endpoint === '/session' || endpoint === '/session/activity') return route.fulfill({json: {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'}});
        if (endpoint === '/installations') return route.fulfill({json: {installations: [{installationId: id, venueId: id, organisationId: id, legalBusinessId: id, environment: 'test', revision: 1, revokedAt: null, lastContactAt: null, leaseExpiresAt: null, canRevoke: true,
          services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'unconfigured', health: 'unknown', failure: null, observedAt: null}))}]}});
        if (endpoint === '/remote-access/status') return route.fulfill({json: view});
        if (endpoint === '/remote-access/dns') {
          if (handler === 'missing') return route.fulfill({json: dns});
          if (handler === 'delayed' && dnsRequests.length === 0) await new Promise(resolve => setTimeout(resolve, 100));
          dnsRequests.push(request.postDataJSON());
          if (limited) return route.fulfill({status: 429, headers: {'Retry-After': '60'}, json: {error: 'rate_limited'}});
          await dnsHeld;
          return route.fulfill({json: dns});
        }
        if (endpoint === '/remote-access/apply') {
          applyRequests.push(request.postDataJSON());
          return route.fulfill({json: {...view, revision: 2, names: {...view.names, staff: {...view.names.staff, current: dns.hostname}}}});
        }
        return route.fulfill({status: 503, json: {error: 'unavailable'}});
      });
      await page.goto('https://portal.test/account/venues/'+id+'/remote-access'); await page.addStyleTag({content: styles}); await page.addScriptTag({content: bundle.outputFiles[0]!.text});
      await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
      const section = page.locator('wt-modal.action-window'), field = section.locator('wt-input[name=remoteHostname]'), input = field.locator('input');
      const review = section.getByRole('button', {name: c.remoteReview, exact: true});
      const confirmation = section.filter({has:page.locator('.remote-confirmation')});
      if (width === 390 && theme === 'dark') assert.equal(await section.locator('#remote-review').evaluate(el => {
        const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects().length;
      }), 1, 'phone action fits on one line');
      await input.fill('staff.cafe.example');
      const reviewRequested = Promise.all([page.waitForRequest(request => request.url().endsWith('/remote-access/dns')), t.waitFor(() => {
        assert.equal(dnsRequests.length, 1, 'the DNS route handler must record the first review');
      }, {timeout: 3000}), input.press('Enter')]);
      if (handler === 'missing') {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await assert.rejects(Promise.race([reviewRequested, new Promise<void>(resolve => {timer = setTimeout(resolve, 4000);})]), /waitFor\(\) timed out/);
        } finally {clearTimeout(timer);}
        return;
      }
      await reviewRequested;
      assert.deepEqual(dnsRequests, [{installationId: id, kind: 'staff', hostname: 'staff.cafe.example'}]);
      assert.equal(await input.isDisabled(), true);
      await input.dispatchEvent('keydown', {key: 'Enter'});
      assert.equal(dnsRequests.length, 1, 'Enter cannot repeat a pending review');
      assert.deepEqual(applyRequests, []);
      releaseDns();
      await confirmation.locator('.remote-confirmation').waitFor();
      await confirmation.locator('dd span').filter({hasText:/^staff\.cafe\.example$/}).waitFor();
      assert.equal(await confirmation.getByText('CNAME', {exact: true}).count(), 1);
      const title = locale === 'en' ? 'Add this record at your domain provider' : 'Añade este registro en tu proveedor de dominio';
      assert.equal(await section.getByRole('dialog', {name: title, exact: true}).count(), 1);
      assert.equal(await section.getByRole('heading').count(), 1);
      assert.equal(await section.locator('wt-form-actions').evaluate(row=>row.parentElement?.assignedSlot?.name),'footer');
      assert.ok(await confirmation.getByRole('button',{name:c.connectAppBack,exact:true}).evaluate(el=>el.matches(':focus')));
      if (handler === 'ordinary' && width === 390 && theme === 'light') {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        const copyName = confirmation.getByRole('button', {name: c.venueDnsCopyName, exact: true});
        await copyName.click();
        await confirmation.getByText(c.venueDnsCopied, {exact: true}).waitFor();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'staff.cafe.example');
        await confirmation.getByRole('button', {name: c.venueDnsCopyTarget, exact: true}).click();
        await t.waitFor(async () => assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'staff.venue.example'));
        await page.evaluate(() => {navigator.clipboard.writeText = () => Promise.reject(new Error('Denied'));});
        await copyName.click();
        await confirmation.getByText(c.connectCopyFailed, {exact: true}).waitFor();
        assert.equal(await confirmation.getByText(c.venueDnsCopied, {exact: true}).count(), 0);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.REMOTE_ENTER_RECEIPT_DIR) {
        await mkdir(process.env.REMOTE_ENTER_RECEIPT_DIR, {recursive: true});
        await page.screenshot({path: `${process.env.REMOTE_ENTER_RECEIPT_DIR}/${locale}-${theme}-${width}${handler === 'ordinary' ? '' : `-${handler}`}.png`, fullPage: true});
      }
      await confirmation.getByRole('button',{name:c.connectAppBack,exact:true}).click();
      assert.ok(await input.evaluate(el=>el.matches(':focus')));
      await Promise.all([page.waitForResponse(response => response.url().endsWith('/remote-access/dns')), input.press('Enter')]);
      await confirmation.locator('.remote-confirmation').waitFor();
      assert.equal(dnsRequests.length, 2, 'Enter reviews again after Back');
      assert.deepEqual(applyRequests, [], 'Enter never applies a reviewed change');
      const confirm = confirmation.getByRole('button', {name: c.remoteConfirm, exact: true});
      if (width === 390 && theme === 'dark') {
        for (const button of [confirmation.locator('wt-form-actions wt-button:not([slot])')]) assert.equal(await button.evaluate(el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        }), 1, 'phone action fits on one line');
      }
      await page.route('**/remote-access/apply', route => route.abort(), {times: 1});
      let duringRead = '';
      await page.route('**/remote-access/status', async route => {
        duringRead = (await confirmation.allTextContents()).join(' ');
        await route.fallback();
      }, {times: 1});
      await Promise.all([page.waitForResponse(response => response.url().endsWith('/remote-access/status')), confirm.click()]);
      assert.match(duringRead, /staff\.cafe\.example/);
      await section.getByRole('alert').waitFor();
      assert.equal(await confirmation.getByText('staff.venue.example', {exact: true}).count(), 1);
      assert.equal(await confirmation.locator('dd span').filter({hasText:/^staff\.cafe\.example$/}).textContent(), dns.hostname);
      assert.equal(await confirmation.getByRole('alert').innerText(), c.requestFailed);
      assert.deepEqual(applyRequests, [], 'reading unchanged settings never repeats the save');
      await page.route('**/remote-access/apply', route => route.fulfill({status: 400, json: {error: 'dns_not_verified'}}), {times: 1});
      await confirm.click();
      await section.getByRole('alert').filter({hasText: c.remoteDnsWait}).waitFor();
      assert.equal(await confirmation.getByText('staff.venue.example', {exact: true}).count(), 1);
      assert.ok(await confirmation.getByRole('alert').evaluate(line => line.matches(':focus')));
      await confirm.click();
      await page.locator('.remote-setup').getByText(c.remoteSaved, {exact: true}).waitFor();
      assert.deepEqual(applyRequests, [{installationId: id, kind: 'staff', hostname: 'staff.cafe.example', expectedRevision: '1'}]);
      await page.locator('#remote-kind').selectOption('public');
      await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
      await input.fill('https://staff.example.es/path'); await input.press('Enter');
      await field.getByText(c.remoteInvalid, {exact: true}).waitFor();
      assert.equal(await input.getAttribute('aria-invalid'), 'true');
      assert.equal(dnsRequests.length, 2, 'malformed input is refused before DNS');
      assert.equal(await confirmation.count(), 0);
      limited = true;
      await input.fill('staff.other.example'); await input.press('Enter');
      await section.getByRole('alert').filter({hasText: c.limited}).waitFor();
      assert.equal(await input.isDisabled(), true);
      assert.equal(await review.isDisabled(), true);
      await input.dispatchEvent('keydown', {key: 'Enter'});
      assert.equal(dnsRequests.length, 3, 'Enter cannot bypass a server wait');
      assert.equal(applyRequests.length, 1);
    } finally { releaseDns(); await browser.close(); }
  });
}
