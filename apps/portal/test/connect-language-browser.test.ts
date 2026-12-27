import assert from 'node:assert/strict';
import {test} from 'node:test';
import {translations} from '../src/locale.ts';
import {password as fixturePassword, setup, toPassword} from './setup-request-fixture.ts';
import {atKnownAccount, forgot, heading, press, sendPassword} from './connect-password-fixture.ts';

for (const [locale, title, link, passkey] of [
  ['en', 'You already have a Waitron Cloud account', 'Forgot your password?', 'With a passkey, next time you will sign in with your face, your fingerprint or the device PIN.'],
  ['es', 'Ya tienes cuenta en Waitron Cloud', '¿Has olvidado tu contraseña?', 'Con una llave de acceso, la próxima vez entrarás con tu cara, tu huella o el PIN del dispositivo.'],
] as const)
  test(`${locale}: the pages name the Waitron Cloud account and say what a passkey is`, async t => {
    const {page, c} = await atKnownAccount(t, {}, locale);
    assert.equal((await page.locator('h1').innerText()).replaceAll('\u00a0', ' '), title);
    assert.deepEqual(await page.locator('main').getByRole('link').allTextContents(), [link]);
    await sendPassword(page, c, fixturePassword);
    await page.getByText(passkey, {exact: true}).waitFor();
  });

for (const [browser, hash, shown] of [['ca-ES', '', 'es'], ['gl-ES', '', 'es'], ['eu-ES', '', 'es'], ['en-GB', '', 'en'], ['ca-ES', '#lang=en', 'en'], ['en-GB', '#lang=es', 'es']] as const)
  test(`a box that sends ${hash || 'no language'} opens ${shown} pages and emails in a ${browser} browser`, async t => {
    const {f, open, start} = await setup(t), {page} = await open(await f.browser.newContext({locale: browser}));
    const c = translations[shown];
    await page.goto((await start()).authorizationUrl + hash);
    await heading(page, c.pairSetupSignIn);
    assert.equal(await page.locator('html').getAttribute('lang'), shown);
    await toPassword(page, c);
    await forgot(page, c);
    await page.locator('input[name=email]').fill('ana@example.test');
    const asked = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/password-reset/request'));
    await press(page, c.sendReset);
    assert.equal((await asked).postDataJSON().locale, shown);
  });

for (const [browser, sent, other] of [['ca-ES', 'en', 'es'], ['en-GB', 'es', 'en']] as const) {
  const atBox = async (t: Parameters<typeof setup>[0], saved?: string) => {
    const {f, open, start} = await setup(t), {page} = await open(await f.browser.newContext({locale: browser}));
    const signIn = async (lang: 'en' | 'es') => {
      await heading(page, translations[lang].pairSetupSignIn);
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
    };
    const pick = (lang: string) => page.getByRole('combobox', {name: /^(Language|Idioma)$/}).selectOption(lang);
    if (saved) {
      await page.goto(f.origin + '/login');
      await page.evaluate(value => localStorage.setItem('cloud.locale', value), saved);
    }
    await page.goto((await start()).authorizationUrl + '#lang=' + sent);
    await signIn(sent);
    return {page, start, signIn, pick};
  };
  test(`the language ${sent} of a box stays after a reload in a ${browser} browser, and the next box does not inherit it`, async t => {
    const {page, start, signIn} = await atBox(t);
    await page.reload();
    await signIn(sent);
    await toPassword(page, translations[sent]);
    await forgot(page, translations[sent]);
    await page.getByRole('link', {name: translations[sent].login, exact: true}).click();
    await signIn(sent);
    await page.reload();
    await signIn(sent);
    await page.goto((await start()).authorizationUrl);
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  test(`the language ${sent} of a box stays after a reload where ${other} was picked before in a ${browser} browser`, async t => {
    const {page, signIn} = await atBox(t, other);
    await page.reload();
    await signIn(sent);
  });
  test(`a language picked by hand stays after a reload where the box sent ${sent}`, async t => {
    const {page, signIn, pick} = await atBox(t);
    await pick(other);
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  test(`a language picked on the page for a forgotten password stays on the sign-in where the box sent ${sent}`, async t => {
    const {page, signIn, pick} = await atBox(t);
    await toPassword(page, translations[sent]);
    await forgot(page, translations[sent]);
    await heading(page, translations[sent].forgot);
    await pick(other);
    await page.goBack();
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  if (sent !== 'es') continue;
  test('the language of an emailed link does not replace the one picked by hand on the sign-in of a box', async t => {
    const {page, signIn, pick} = await atBox(t);
    await toPassword(page, translations[sent]);
    await forgot(page, translations[sent]);
    await heading(page, translations[sent].forgot);
    await pick(other);
    await heading(page, translations[other].forgot);
    await page.goto(new URL(`/reset-password#token=${'A'.repeat(43)}&lang=es`, page.url()).href);
    await page.locator('html[lang=es]').waitFor({state: 'attached'});
    await page.goto(new URL('/login', page.url()).href);
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  test('the page for a new password opens in the language of a waiting box', async t => {
    const {page} = await atBox(t);
    await page.goto(new URL('/reset-password', page.url()).href);
    await heading(page, translations[sent].reset);
    assert.equal(await page.locator('html').getAttribute('lang'), sent);
  });
}
