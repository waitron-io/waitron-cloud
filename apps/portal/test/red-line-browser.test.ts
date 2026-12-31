import {openAccountMenu, openBusiness} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {after, before, test} from 'node:test';
import {build} from 'esbuild';
import {chromium, type Browser, type BrowserContext, type Page} from 'playwright';
import {addVirtualAuthenticator} from './fixtures.ts';
import {translations, type Copy, type Locale} from '../src/locale.ts';

const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 const app = new PortalApp(document.querySelector('#portal'));
 window.alertsSettled = () => !app.alerts.pending && !!app.alerts.error;
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const token = 'a'.repeat(43);
type Text = {[K in keyof Copy]: Copy[K] extends string ? K : never}[keyof Copy];
type Reply = {status: number; json: unknown};
type Replies = Record<string, Reply | Promise<Reply>>;
const unavailable: Reply = {status: 503, json: {error: 'temporarily_unavailable'}};
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(() => browser.close());

async function open(path: string, locale: Locale, replies: Replies = {}, width = 390, context?: BrowserContext) {
  const page = await (context ? context.newPage() : browser.newPage({locale, viewport: {width, height: 844}}));
  page.setDefaultTimeout(4000);
  // Linux offers no passkeys of its own, and the page asks once as it loads.
  if (context) await addVirtualAuthenticator(context, page);
  await page.route('https://portal.test/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**', async route => {
    const endpoint = new URL(route.request().url()).pathname.replace('/api/account', '');
    return route.fulfill(await replies[endpoint] ?? (endpoint === '/session' ? {status: 401, json: {error: 'credentials_invalid'}} : unavailable));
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
async function assertRedLine(page: Page, message: string, button?: string) {
  const line = page.locator('.form-message');
  await line.filter({hasText: message}).waitFor();
  if (button) assert.equal(await page.locator('wt-form-actions').filter({has: page.locator('.form-message')})
    .getByRole('button', {name: button, exact: true}).count(), 1, 'the refusal sits in the row of the button that was pressed');
  assert.deepEqual((await line.allTextContents()).map(text => text.trim()), [message]);
  assert.equal(await page.getByRole('alert').count(), 1);
  assert.equal(await line.locator('svg').count(), 1, 'the warning sign stands beside the sentence');
  // After a lost or failed sign-in the sentence shows first, and the focus follows once the session is checked.
  for (let tries = 0; tries < 40 && await focused(page) !== 'form-message'; tries++) await page.waitForTimeout(50);
  assert.equal(await focused(page), 'form-message');
  const look = await line.evaluate(element => {
    const row = (element.getRootNode() as ShadowRoot).host, button = row.querySelector('wt-button, button')!;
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
      await assertRedLine(page, c.factorLoginUncertain, c.login);
    } finally { await page.close(); }
  });

  test(`${locale}: a failed password-reset step for a lost sign-in method uses the red line`, async () => {
    const c = translations[locale], page = await open('/reset-password#token=' + token, locale);
    try {
      await page.getByRole('button', {name: c.ownerRecoveryLost, exact: true}).click();
      const line = page.locator('.form-message');
      await line.waitFor();
      assert.deepEqual((await line.allTextContents()).map(text => text.trim()), [c.ownerRecoveryUnavailable]);
      assert.equal(await page.getByRole('alert').count(), 1);
      assert.equal(await focused(page), 'form-message');
    } finally { await page.close(); }
  });
}

const id = '10000000-0000-4000-8000-000000000001', later = '2099-01-01T00:00:00.000Z';
const ok = (json: unknown): Reply => ({status: 200, json});
const signedIn = () => ({'/session': ok({accountId: 'owner', expiresAt: later}), '/session/activity': ok({accountId: 'owner', expiresAt: later})});
function transferAccount(): Replies {
  const organisations = [{id, name: 'Luna', canRegister: true}];
  const businesses = [{id, organisationId: id, legalName: 'Luna SL', taxNumber: null, countryCode: 'ES'}];
  return {...signedIn(), '/owner-transfers': ok({organisations, offers: []}),
    '/businesses': ok({organisations, businesses, canStartOrganisation: false, countryCode: 'ES'})};
}
const business = {organisationId: id, legalBusinessId: id, organisationName: 'Bar Luna', legalBusinessName: 'Luna SL', countryCode: 'ES'};
const other = {...business, legalBusinessId: '10000000-0000-4000-8000-000000000002', legalBusinessName: 'Sol SL'};
const boxRequest = {requestId: id, venueId: id, environment: 'test', expiresAt: later, state: 'awaiting_cloud'};
const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).click();
async function assertFieldError(page: Page, name: string, message: string) {
  const field = page.locator(`wt-input[name=${name}]`);
  await field.locator('[data-error]').getByText(message, {exact: true}).waitFor();
  assert.equal(await field.locator('input').getAttribute('aria-invalid'), 'true');
  assert.equal(await focused(page), name);
  assert.equal(await page.locator('.form-message').count(), 0, 'a field fault has no red line');
}

for (const locale of ['en', 'es'] as const) {
  const c = translations[locale];

  for (const [method, add, check, failure, endpoint] of [
    ['passkeys', c.passkeyAdd, c.passkeyRefresh, c.passkeyUnavailable, '/passkeys/registration/options'],
    ['authenticator', c.factorEnable, c.factorRefresh, c.factorUnavailable, '/authenticator/begin'],
  ] as const)
    for (const width of [390, 1280]) test(`${locale} ${width}: a failed ${method} check and retry focus the error beside Retry`, async () => {
      const replies: Replies = {...signedIn(), '/action-proof': ok({methods: ['email'], freshUntil: later}),
        '/passkeys': ok({passkeys: []}), '/authenticator': ok({active: false, version: 1, available: true, recoveryCodesRemaining: 0}),
        [endpoint]: {status: 400, json: {error: 'invalid_input'}}};
      const context = await browser.newContext({locale, viewport: {width, height: 844}});
      try {
        const page = await open('/account/settings', locale, replies, width, context);
        const section = page.locator('.' + method);
        await press(page, add);
        await section.getByRole('button', {name: check, exact: true}).waitFor();
        const action = section.locator('wt-form-actions').filter({has: page.getByRole('button', {name: add, exact: true})});
        await action.locator('[data-error]:focus').filter({hasText: c.requestFailed}).waitFor();
        assert.ok(await action.getByRole('button', {name: add, exact: true}).evaluate(button => button.getBoundingClientRect().bottom <= innerHeight), 'the button stays in view with its error');
        const retry = page.getByRole('button', {name: c.retry, exact: true});
        const line = section.locator('wt-form-actions').filter({has: retry}).locator('[data-error]:focus');
        replies['/' + method] = unavailable;
        await press(page, check);
        await section.getByRole('alert').filter({hasText: failure}).waitFor();
        assert.equal(await line.count(), 1);
        replies['/' + method] = {status: 403, json: {error: 'forbidden'}};
        await section.getByRole('button', {name: c.retry, exact: true}).click();
        await section.getByRole('alert').filter({hasText: c.staffHistoryUnverified}).waitFor();
        assert.equal(await line.count(), 1);
      } finally { await context.close(); }
    });

  for (const endpoint of ['/owner-transfers', '/businesses']) test(`${locale}: a failed transfer refresh (${endpoint}) focuses the error below the Business title`, async () => {
    const replies: Replies = transferAccount();
    replies['/installations'] = ok({installations: []});
    replies['/owner-transfers'] = ok({organisations: [{id, name: 'Luna'}], offers: [{
      id, organisationId: id, organisationName: 'Luna', businessNames: ['Luna SL'], incoming: false,
      senderEmail: 'owner@example.test', recipientEmail: 'next@example.test', expiresAt: later, state: 'pending',
    }]});
    const page = await open('/account/business', locale, replies);
    try {
      const section = page.locator('#account-businesses');
      await page.locator('#transfer-business').waitFor();
      replies[endpoint] = unavailable;
      await press(page, c.refreshSentReports);
      await section.getByRole('alert').filter({hasText: endpoint === '/businesses' ? c.businessReadFailed : c.transferReadFailed}).waitFor();
      assert.equal(await section.locator('[role=alert]:focus').count(), 1);
    } finally { await page.close(); }
  });

  test(`${locale}: a refused recovery password is marked under its field`, async () => {
    const replies: Record<string, Reply> = {'/owner-recovery/begin': ok({requestId: id, state: 'choose', venues: [], emailRecovery: {state: 'ready', readyAt: later}})};
    const page = await open('/reset-password#token=' + token, locale, replies);
    try {
      await press(page, c.ownerRecoveryLost);
      const input = page.locator('input[name=ownerRecoveryPassword]');
      await input.waitFor();
      await press(page, c.ownerRecoveryComplete);
      await assertFieldError(page, 'ownerRecoveryPassword', c.passwordHelp);
      await input.fill('a'.repeat(1025));
      assert.equal(await input.getAttribute('aria-invalid'), 'false');
      await press(page, c.ownerRecoveryComplete);
      await assertFieldError(page, 'ownerRecoveryPassword', c.passwordLong);
      replies['/owner-recovery/email-complete'] = {status: 400, json: {error: 'password_compromised'}};
      await input.fill('a long owner password');
      await press(page, c.ownerRecoveryComplete);
      await assertFieldError(page, 'ownerRecoveryPassword', c.passwordCompromised);
      delete replies['/owner-recovery/email-complete'];
      await input.fill('another long owner password');
      await press(page, c.ownerRecoveryComplete);
      await assertRedLine(page, c.ownerRecoveryUnavailable, c.ownerRecoveryComplete);
    } finally { await page.close(); }
  });

  test(`${locale}: a refused password save leaves no line behind when account recovery starts`, async () => {
    const page = await open('/reset-password#token=' + token, locale);
    try {
      await page.locator('input[name=password]').fill('a long owner password');
      await press(page, c.savePassword);
      await assertRedLine(page, c.unavailable, c.savePassword);
      await press(page, c.ownerRecoveryLost);
      await page.locator('.form-message').filter({hasText: c.ownerRecoveryUnavailable}).waitFor();
      assert.deepEqual((await page.locator('.form-message').allTextContents()).map(text => text.trim()), [c.ownerRecoveryUnavailable]);
      assert.equal(await focused(page), 'form-message');
    } finally { await page.close(); }
  });

  test(`${locale}: box approval and email recovery each show their own refusal`, async () => {
    const page = await open('/reset-password#token=' + token, locale, {'/owner-recovery/begin': ok({requestId: id, state: 'choose',
      venues: [{installationId: id, venueId: id, organisationName: 'Bar Luna', businessName: 'Luna SL'}], emailRecovery: {state: 'available'}})});
    try {
      await press(page, c.ownerRecoveryLost);
      for (const button of [c.emailRecoveryStart, c.ownerRecoverySelect, c.emailRecoveryStart]) {
        await press(page, button);
        await page.waitForFunction(() => !document.querySelector('wt-button[loading]'));
        await assertRedLine(page, c.ownerRecoveryUnavailable, button);
      }
    } finally { await page.close(); }
  });

  for (const [path, field] of [['/connect', 'pairingCode'], ['/recover', 'recoveryCode']] as const)
    test(`${locale}: a refused sign-out on ${path} takes the focus from a code that is still wrong`, async () => {
      const page = await open(`${path}#request=${id}`, locale, {...signedIn(), '/pairing/businesses': ok({businesses: [business]}), '/installations': ok({installations: []})});
      try {
        await press(page, c.pairInspect);
        await assertFieldError(page, field, c.pairCodeError);
        await press(page, c.signout);
        await assertRedLine(page, c.logoutFailed, c.signout);
        await page.locator(`input[name=${field}]`).fill('12345678');
        await press(page, c.pairInspect);
        await assertRedLine(page, c.unavailable, c.pairInspect);
        await press(page, c.signout);
        await assertRedLine(page, c.logoutFailed, c.signout);
      } finally { await page.close(); }
    });

  test(`${locale}: a business list that fails to load shows its refusal beside Try again`, async () => {
    const page = await open('/connect#request=' + id, locale, signedIn());
    try {
      await page.locator('.form-message').filter({hasText: c.unavailable}).waitFor();
      await press(page, c.signout);
      await assertRedLine(page, c.logoutFailed, c.signout);
      await press(page, c.retry);
      await assertRedLine(page, c.unavailable, c.retry);
    } finally { await page.close(); }
  });

  for (const state of ['no businesses', 'approved'] as const) test(`${locale}: a refused sign-out with ${state} stays beside Sign out`, async () => {
    const page = await open('/connect#request=' + id, locale, {...signedIn(), '/pairing/businesses': ok({businesses: state === 'approved' ? [business] : []}),
      '/pairing/inspect': ok({...boxRequest, ...business, state: 'awaiting_local'})});
    try {
      if (state === 'approved') {
        await page.locator('input[name=pairingCode]').fill('12345678');
        await press(page, c.pairInspect);
      }
      await page.getByText(state === 'approved' ? c.pairApproved : c.pairNoBusinesses, {exact: true}).waitFor();
      await press(page, c.signout);
      await assertRedLine(page, c.logoutFailed, c.signout);
    } finally { await page.close(); }
  });

  test(`${locale}: an approval that needs a sign-in method takes the focus`, async () => {
    const page = await open('/connect#request=' + id, locale, {...signedIn(), '/pairing/businesses': ok({businesses: [business]}),
      '/pairing/inspect': ok(boxRequest), '/action-proof': ok({methods: ['email'], freshUntil: null})});
    try {
      await page.locator('input[name=pairingCode]').fill('12345678');
      await press(page, c.pairInspect);
      await press(page, c.pairApprove);
      await assertRedLine(page, c.pairEnrollment + ' ' + c.accountSettings, c.pairApprove);
    } finally { await page.close(); }
  });

  test(`${locale}: a missing business choice has the red line of an invalid field`, async () => {
    const page = await open('/connect#request=' + id, locale, {...signedIn(), '/pairing/businesses': ok({businesses: [business, other]}), '/pairing/inspect': ok(boxRequest)});
    try {
      await page.locator('input[name=pairingCode]').fill('12345678');
      await press(page, c.pairInspect);
      const choice = page.locator('select[name=legalBusinessId]');
      const look = () => choice.evaluate(element => {
        const danger = document.body.appendChild(document.createElement('i'));
        danger.style.color = 'var(--wt-color-danger)';
        const style = getComputedStyle(element), red = getComputedStyle(danger).color;
        danger.remove();
        return {red: style.boxShadow.includes(red), line: style.boxShadow.replace(red, 'danger'), height: element.getBoundingClientRect().height};
      });
      await choice.waitFor();
      await choice.focus();
      const before = await look();
      assert.equal(before.red, false);
      await press(page, c.pairApprove);
      await page.locator('#business-error').getByText(c.pairChoice, {exact: true}).waitFor();
      assert.deepEqual(await look(), {red: true, line: 'danger 0px -2px 0px 0px inset', height: before.height});
      assert.equal(await focused(page), 'legalBusinessId');
      await choice.selectOption(other.legalBusinessId);
      assert.deepEqual(await look(), before);
    } finally { await page.close(); }
  });

  for (const passkeyFirst of [false, true]) test(`${locale}: password and passkey refusals each sit in their own row, passkey ${passkeyFirst ? 'first' : 'second'}`, async () => {
    const context = await browser.newContext({locale, viewport: {width: 390, height: 844}});
    try {
      if (passkeyFirst) await context.addInitScript(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
      const page = await open('/login', locale, {}, 390, context);
      await page.locator('input[name=email]').fill('owner@example.test');
      await page.locator('input[name=password]').fill('a long password');
      if (passkeyFirst) {
        await page.locator('.form-message').filter({hasText: c.passkeyUnavailable}).waitFor();
        assert.equal(await focused(page), 'password', 'the attempt the page makes by itself leaves the focus alone');
      }
      await press(page, c.passkeySignIn);
      await assertRedLine(page, c.passkeyUnavailable, c.passkeySignIn);
      await press(page, c.login);
      await assertRedLine(page, c.unavailable, c.login);
      await press(page, c.passkeySignIn);
      await assertRedLine(page, c.passkeyUnavailable, c.passkeySignIn);
      assert.equal(await page.locator('.passkey-signin wt-button').evaluate(button => button.getBoundingClientRect().width
        === button.closest('.passkey-signin')!.getBoundingClientRect().width), true, 'the button keeps its full width');
    } finally { await context.close(); }
  });
}

function held() {
  let release!: (reply: Reply) => void;
  const reply = new Promise<Reply>(resolve => { release = resolve; });
  return {reply, release};
}
/** What the box's own link leaves in the tab. */
const waitingBox = () => JSON.stringify({requestId: id, state: token, codeChallenge: token, expiresAt: Date.now() + 3_600_000});
const passkeyOptions = ok({ceremonyId: id, options: {challenge: 'YWJj', rpId: 'portal.test', userVerification: 'required'}});
/** A page whose passkey prompt always answers, so the server's replies decide the sign-in. */
async function openPasskeyLogin(path: string, locale: Locale, replies: Replies, record?: string) {
  const context = await browser.newContext({locale, viewport: {width: 390, height: 844}});
  await context.addInitScript(() => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    navigator.credentials.get = async () => ({id: 'AQID', rawId: bytes, type: 'public-key', getClientExtensionResults: () => ({}),
      response: {clientDataJSON: bytes, authenticatorData: bytes, signature: bytes}}) as unknown as Credential;
  });
  if (record) await context.addInitScript(value => sessionStorage.setItem('cloud.setupPairing', value), record);
  const page = await open(path, locale, replies, 390, context);
  return {page, context};
}

for (const locale of ['en', 'es'] as const) {
  const c = translations[locale];

  for (const emailRecovery of [undefined, {state: 'box_required'}]) test(`${locale}: account recovery with nothing to offer links to a new request, email ${emailRecovery?.state ?? 'absent'}`, async () => {
    const page = await open('/reset-password#token=' + token, locale, {'/owner-recovery/begin': ok({requestId: id, state: 'choose', venues: [], ...(emailRecovery && {emailRecovery})})});
    try {
      await press(page, c.ownerRecoveryLost);
      await page.getByText(c.ownerRecoveryUnavailable, {exact: true}).waitFor();
      assert.equal(await page.getByRole('link', {name: c.requestLink, exact: true}).getAttribute('href'), '/forgot-password');
    } finally { await page.close(); }
  });

  test(`${locale}: a passkey the server refuses is not called an ended session`, async () => {
    const {page, context} = await openPasskeyLogin('/login', locale, {'/passkeys/authentication/options': passkeyOptions,
      '/passkeys/authentication/verify': {status: 401, json: {error: 'credentials_invalid'}}});
    try {
      await press(page, c.passkeySignIn);
      await assertRedLine(page, locale === 'en' ? 'This passkey was not accepted.' : 'No se ha aceptado esta llave de acceso.', c.passkeySignIn);
    } finally { await context.close(); }
  });

  for (const step of ['options', 'verify'] as const) test(`${locale}: a passkey ${step} failure leaves someone typing where they are`, async () => {
    const wait = held();
    const {page, context} = await openPasskeyLogin('/login', locale, {'/passkeys/authentication/options': passkeyOptions, ['/passkeys/authentication/' + step]: wait.reply});
    try {
      const sent = page.waitForRequest('**/passkeys/authentication/' + step);
      await press(page, c.passkeySignIn);
      await sent;
      await page.locator('input[name=email]').pressSequentially('own');
      wait.release(unavailable);
      const message = step === 'options' ? c.passkeyUnavailable : c.passkeySignInUncertain;
      await page.locator('.passkey-signin .form-message').filter({hasText: message}).waitFor();
      // The verify step reads the session again before its last draw.
      await page.waitForFunction(() => !document.querySelector('.passkey-signin wt-button[loading]'));
      await page.waitForTimeout(100);
      assert.equal(await focused(page), 'email');
      await page.keyboard.type('er');
      assert.equal(await page.locator('input[name=email]').inputValue(), 'owner');
    } finally { await context.close(); }
  });

  test(`${locale}: a refusal to return to the box sits by the button that asked`, async () => {
    const replies = {'/passkeys/authentication/options': passkeyOptions, '/passkeys/authentication/verify': ok({accountId: 'owner'})};
    const first = await openPasskeyLogin('/connect-box', locale, replies, waitingBox());
    try {
      const {page} = first;
      await press(page, c.pairSetupBack);
      await assertRedLine(page, c.requestFailed, c.pairSetupBack);
      await press(page, c.passkeySignIn);
      // The passkey was accepted, so only the return is left to press.
      await assertRedLine(page, c.requestFailed, c.retry);
      await press(page, c.pairSetupBack);
      await assertRedLine(page, c.requestFailed, c.pairSetupBack);
    } finally { await first.context.close(); }
    const {page, context} = await openPasskeyLogin('/login', locale, replies, waitingBox());
    try {
      await press(page, c.pairSetupBack);
      await assertRedLine(page, c.requestFailed, c.pairSetupBack);
      await page.locator('input[name=email]').fill('owner@example.test');
      await page.locator('input[name=password]').fill('a long password');
      await press(page, c.continue);
      await assertRedLine(page, c.requestFailed, c.continue);
    } finally { await context.close(); }
  });

  test(`${locale}: a found recovery request keeps one refusal, in the row that was pressed`, async () => {
    const found = {requestId: id, state: 'awaiting_owner', expiresAt: later, operationId: null, operation: null};
    const replies: Replies = {...signedIn(), '/installations': ok({installations: []}), '/recovery/inspect': ok(found)};
    const page = await open('/recover#request=' + id, locale, replies);
    try {
      await page.locator('input[name=recoveryCode]').fill('12345678');
      await press(page, c.pairInspect);
      await page.getByRole('button', {name: c.retry, exact: true}).waitFor();
      delete replies['/recovery/inspect'];
      await press(page, c.retry);
      await assertRedLine(page, c.unavailable, c.recoveryCheckRequest);
      await press(page, c.signout);
      await assertRedLine(page, c.logoutFailed, c.signout);
      await press(page, c.retry);
      await assertRedLine(page, c.unavailable, c.recoveryCheckRequest);
    } finally { await page.close(); }
  });

  test(`${locale}: cancelling a recovery after a refused sign-out keeps one refusal`, async () => {
    const operation = {id, venueId: id, pointId: null, source: {kind: 'continuous', recoverableAt: later, sourceNodeId: id}, mode: 'failure', status: 'pending', expiresAt: later};
    const page = await open('/recover#request=' + id, locale, {...signedIn(), '/installations': ok({installations: []}),
      '/recovery/inspect': ok({requestId: id, state: 'approved', expiresAt: later, operationId: id, operation}),
      '/recovery/close': {status: 409, json: {error: 'approval_required'}}});
    try {
      await page.locator('input[name=recoveryCode]').fill('12345678');
      await press(page, c.pairInspect);
      await page.getByRole('button', {name: c.recoveryCancel, exact: true}).waitFor();
      await press(page, c.signout);
      await assertRedLine(page, c.logoutFailed, c.signout);
      await press(page, c.recoveryCancel);
      await page.locator('p[role=alert]').getByText(c.recoveryApprovalRequired, {exact: true}).waitFor();
      assert.equal(await page.getByRole('alert').count(), 1);
    } finally { await page.close(); }
  });

  test(`${locale}: approving again after the identity check lapsed clears the old refusal`, async () => {
    const replies: Replies = {...signedIn(), '/pairing/businesses': ok({businesses: [business]}), '/pairing/inspect': ok(boxRequest),
      '/pairing/approve': {status: 404, json: {error: 'pairing_unavailable'}}, '/action-proof': ok({methods: ['app'], freshUntil: later})};
    const page = await open('/connect#request=' + id, locale, replies);
    try {
      await page.locator('input[name=pairingCode]').fill('12345678');
      await press(page, c.pairInspect);
      await press(page, c.pairApprove);
      await assertRedLine(page, c.pairUnavailable, c.pairApprove);
      replies['/action-proof'] = ok({methods: ['app'], freshUntil: null});
      await press(page, c.pairApprove);
      await page.getByRole('dialog', {name: c.pairApproveProof, exact: true}).waitFor();
      assert.equal(await page.locator('.form-message').count(), 0);
    } finally { await page.close(); }
  });

  test(`${locale}: a late box check leaves the focus on the page opened since`, async () => {
    const wait = held();
    const page = await open('/connect#request=' + id, locale, {...signedIn(), '/pairing/businesses': ok({businesses: [business]}), '/pairing/inspect': wait.reply});
    try {
      await page.locator('input[name=pairingCode]').fill('12345678');
      const sent = page.waitForRequest('**/pairing/inspect'), answered = page.waitForResponse('**/pairing/inspect');
      await press(page, c.pairInspect);
      await sent;
      await page.locator('.brand').click();
      await page.waitForURL('**/account');
      await openAccountMenu(page);await page.locator('header select').focus();
      wait.release(ok(boxRequest));
      await (await answered).finished();
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'SELECT');
    } finally { await page.close(); }
  });

  for (const [step, button] of [['begin', c.ownerRecoveryLost], ['email-start', c.emailRecoveryStart], ['select', c.ownerRecoverySelect]] as const)
    test(`${locale}: a late ${step} reply leaves the focus on the page opened since`, async () => {
      const wait = held();
      const page = await open('/reset-password#token=' + token, locale, {'/owner-recovery/begin': ok({requestId: id, state: 'choose',
        venues: [{installationId: id, venueId: id, organisationName: 'Bar Luna', businessName: 'Luna SL'}], emailRecovery: {state: 'available'}}),
        ['/owner-recovery/' + step]: wait.reply});
      try {
        if (step !== 'begin') await press(page, c.ownerRecoveryLost);
        const sent = page.waitForRequest('**/owner-recovery/' + step), answered = page.waitForResponse('**/owner-recovery/' + step);
        await press(page, button);
        await sent;
        await page.locator('.brand').click();
        const email = page.locator('input[name=email]');
        await email.focus();
        wait.release(unavailable);
        await (await answered).finished();
        await page.waitForTimeout(100);
        assert.equal(await focused(page), 'email');
      } finally { await page.close(); }
    });
}

for (const locale of ['en', 'es'] as const) for (const recovery of [false, true]) {
  test(`${locale}: password eye on ${recovery ? 'owner recovery' : 'password reset'} at double text size`, async () => {
    const c = translations[locale];
    const page = await open('/reset-password#token=' + token, locale, {
      '/owner-recovery/begin': ok({requestId: id, state: 'choose', venues: [], emailRecovery: {state: 'ready', readyAt: later}}),
    });
    try {
      if (recovery) await press(page, c.ownerRecoveryLost);
      await page.addStyleTag({content: 'html { font-size: 200% }'});
      const field = page.locator(recovery ? 'wt-input[name=ownerRecoveryPassword]' : 'wt-input[name=password]');
      const input = field.locator('input');
      const show = field.getByRole('button', {name: c.show, exact: true});
      await show.waitFor();
      const labelFits = () => field.getByText(c.newPassword, {exact: true}).evaluate(async label => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return label.clientWidth > 0 && label.scrollWidth <= label.clientWidth;
      });
      assert.ok(await labelFits());
      await input.fill('a long test password');
      assert.ok(await labelFits());
      assert.equal((await show.textContent())?.trim(), '');
      await show.click();
      assert.equal(await input.getAttribute('type'), 'text');
      assert.equal(await field.getByRole('status').innerText(), c.shown);
      await press(page, c.hide);
      assert.equal(await input.getAttribute('type'), 'password');
      assert.equal(await field.getByRole('status').innerText(), c.hidden);
      assert.equal(await input.inputValue(), 'a long test password');
    } finally { await page.close(); }
  });
}

test('the password eye resets on a new visit even if the field was empty', async () => {
  const page = await open('/login', 'en');
  try {
    const input = page.locator('input[name=password]');
    await press(page, translations.en.show);
    assert.equal(await input.getAttribute('type'), 'text');
    await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate')));
    assert.equal(await input.getAttribute('type'), 'password');
  } finally { await page.close(); }
});

test('a late alert refusal leaves the keyboard in the transfer address', async () => {
  const replies: Replies = transferAccount();
  const page = await open('/account/settings/alerts', 'en', replies);
  try {
    const load = page.locator('#alerts-tab-panel').getByRole('button', {name: translations.en.retry, exact: true});
    const row = page.locator('#alerts-tab-panel wt-form-actions');
    await row.locator('[data-error]').waitFor();
    const wait = held();
    replies['/alerts'] = wait.reply;
    await Promise.all([page.waitForRequest('**/api/account/alerts'), load.click()]);
    await press(page, translations.en.close);
    await openBusiness(page, translations.en);
    await page.locator('#transfer-business').click();
    const field = page.locator('input[name=ownerTransferEmail]');
    await field.fill('new.owner@e');
    wait.release(unavailable);
    await page.waitForFunction('window.alertsSettled()');
    await page.keyboard.type('xample.test');
    assert.equal(await field.inputValue(), 'new.owner@example.test');
  } finally { await page.close(); }
});

test('a credential refusal keeps the sessions retry and focuses its own row', async () => {
  const page = await open('/account/settings', 'en', {...signedIn(), '/action-proof': ok({methods: ['email'], freshUntil: later})});
  try {
    const retry = page.locator('.sessions').getByRole('button', {name: translations.en.retry});
    await retry.waitFor();
    await page.locator('#edit-email').click();
    await page.locator('input[name=newAccountEmail]').fill('new@example.test');
    await page.locator('#change-email').click();
    await page.locator('.credential-settings').getByRole('alert').waitFor();
    assert.equal(await retry.count(), 1);
    const row = page.locator('wt-form-actions').filter({has: page.locator('#change-email')});
    assert.equal(await row.locator('[data-error]:focus').filter({hasText: translations.en.unavailable}).count(), 1);
  } finally { await page.close(); }
});

for (const action of ['registration', 'retry']) test('business refusal focuses the surviving row after ' + action, async () => {
  const page = await open('/account/business', 'en', {...signedIn(),
    '/businesses': action === 'retry' ? unavailable : ok({organisations: [{id, name: 'Group', canRegister: true}], businesses: [], canStartOrganisation: false, countryCode: 'ES'}),
  });
  try {
    const panel = page.locator('#account-businesses');
    const retry = panel.getByRole('button', {name: 'Try again'});
    if (action === 'registration') {
      await panel.locator('#add-business').click();
      await panel.locator('#business-name input').fill('New SL');
      await panel.locator('#business-tax-number input').fill('ES-9999');
      await page.route('**/api/account/businesses', route => route.fulfill({status:403,json:{error:'forbidden'}}), {times: 1});
      await panel.getByRole('form').getByRole('button', {name: 'Add business'}).click();
    } else await retry.click();
    await panel.locator('[role=alert]:focus').waitFor();
    assert.equal(await retry.count(), 1);
    if (action === 'registration') {
      await retry.click();
      await panel.locator('#add-business').waitFor();
      assert.equal(await panel.getByRole('dialog').count(), 0);
    }
  } finally { await page.close(); }
});

for (const method of ['passkeys', 'authenticator']) test('first enrollment refusal focuses the ' + method + ' action', async () => {
  const c = translations.en, context = await browser.newContext({locale: 'en'});
  try {
    const page = await open('/account/settings', 'en', {
      '/session/activity': ok({accountId: 'owner', expiresAt: later, enrollmentRequired: true}),
      '/session': ok({accountId: 'owner', expiresAt: later, enrollmentRequired: true}),
      '/action-proof': ok({methods: ['email'], freshUntil: later}),
      '/passkeys': ok({passkeys: []}), '/authenticator': ok({active: false, version: 1, available: true, recoveryCodesRemaining: 0}),
    }, 390, context);
    const section = page.locator('.' + method);
    const button = page.getByRole('button', {name: method === 'passkeys' ? c.passkeyAdd : c.factorEnable, exact: true});
    await button.click();
    await section.getByRole('alert').waitFor();
    await section.locator('wt-form-actions').filter({has: button}).locator('[data-error]:focus').waitFor();
  } finally { await context.close(); }
});
