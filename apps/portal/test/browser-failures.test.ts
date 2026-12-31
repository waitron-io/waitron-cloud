import {closeAccountSettings, openAccountMenu} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import { test } from 'node:test';
import {contextSignIn, startPortalFixture } from './fixtures.ts';
import {translations} from '../src/locale.ts';
test('pending requests, language changes, resend cooldown and Retry-After do not duplicate writes', async () => {
  const f = await startPortalFixture();
  try {
    const page = await f.browser.newPage(); page.setDefaultTimeout(3000); await page.clock.install();
    let calls=0; let release: (() => void) | undefined;
    await page.route('**/signup/request', async route => {
      calls++;
      if (calls === 1) { await new Promise<void>(resolve => {release=resolve;}); await route.fulfill({status:202,json:{status:'accepted'}}); }
      else await route.fulfill({status:429,headers:{'Retry-After':'90'},json:{error:'rate_limited'}});
    });
    await page.goto(`${f.origin}/signup`); await page.getByLabel('Email', {exact:false}).fill('owner@example.test');
    await Promise.all([page.waitForRequest('**/signup/request'), page.getByRole('button',{name:'Continue',exact:true}).click()]);
    await page.locator('#submit').evaluate((el: HTMLElement) => {el.click();el.click();});
    await page.getByLabel('Language').selectOption('es');
    assert.equal(await page.getByLabel('Correo electrónico').inputValue(),'owner@example.test');
    assert.equal(calls,1); release?.();
    await page.getByRole('heading',{name:'Revisa tu correo'}).waitFor();
    assert.ok(await page.getByRole('button',{name:'Reenviar correo'}).isDisabled());
    await page.clock.fastForward(60_000);
    assert.ok(await page.getByRole('button',{name:'Reenviar correo'}).isDisabled());
    await page.clock.fastForward(241_000);
    await page.getByRole('button',{name:'Reenviar correo'}).click();
    await page.getByText('Demasiadas solicitudes.', {exact: true}).waitFor();
    await page.clock.runFor(61_000); assert.ok(await page.getByRole('button',{name:'Reenviar correo'}).isDisabled());
    assert.equal(calls,2); await page.clock.runFor(30_000);
    assert.ok(await page.getByRole('button',{name:'Reenviar correo'}).isEnabled()); assert.equal(calls,2);
  } finally { await f.close(); }
});
test('blocked storage, legacy links, reload and duplicate tokens keep secrets out of later requests', async () => {
  const f = await startPortalFixture();
  try {
    const page = await f.browser.newPage({locale:'es-ES'}); page.setDefaultTimeout(3000);
    await page.addInitScript(() => {Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked');}});});
    const token='a'.repeat(43); const seen: {url:string;referrer:string}[]=[];
    page.on('request',req=>seen.push({url:req.url(),referrer:req.headers()['referer']??''}));
    await page.goto(`${f.origin}/signup?token=${token}`);
    await page.getByLabel('Nueva contraseña').waitFor();
    await page.getByLabel('Idioma').selectOption('en');
    assert.equal(page.url(),`${f.origin}/signup`);
    assert.ok(seen.slice(1).every(req=>!req.url.includes(token)&&!req.referrer.includes(token)));
    await page.reload(); await page.getByLabel('Correo electrónico').waitFor();
    assert.ok(await page.getByText(/vuelve a abrir su enlace/).isVisible());
    await page.goto(`${f.origin}/signup#token=${token}&token=${token}`);
    await page.getByText(/Este enlace no está disponible/).waitFor();
    assert.equal(await page.locator('input[name=password]').count(),0);
    assert.equal(new URL(page.url()).hash,'');
  } finally { await f.close(); }
});
test('a lost login response cannot be mistaken for the already signed-in account', async () => {
  const f = await startPortalFixture();
  try {
    const page=await f.browser.newPage(); page.setDefaultTimeout(3000);
    await page.route('**/api/account/session',route=>route.fulfill({json:{accountId:'original-account',expiresAt:new Date(Date.now()+600_000).toISOString()}}));
    await page.route('**/api/account/login',route=>route.abort('failed'));
    await Promise.all([page.waitForResponse('**/api/account/session'),page.goto(`${f.origin}/login`)]);
    await page.getByLabel('Email').fill('another@example.test'); await page.locator('input[name=password]').fill('another long password');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByText('This service is temporarily unavailable.', {exact: true}).waitFor();
    assert.ok(await page.getByRole('heading',{name:'Sign in',exact:true}).isVisible());
  } finally { await f.close(); }
});
test('session unavailability honors Retry-After and remains distinct from signed out', async () => {
  const f=await startPortalFixture();
  try {
    const page=await f.browser.newPage();page.setDefaultTimeout(3000);await page.clock.install();let reads=0;
    await page.route('**/api/account/session',route=>{reads++;return route.fulfill({status:503,headers:{'Retry-After':'60'},json:{error:'temporarily_unavailable'}});});
    await page.goto(`${f.origin}/account`);await page.getByText('We could not check your session.', {exact: true}).waitFor();
    assert.ok(await page.getByRole('button',{name:'Try again',exact:true}).isDisabled());
    assert.equal(new URL(page.url()).pathname,'/account');
    await page.clock.runFor(61_000);assert.equal(reads,1);
    await Promise.all([page.waitForResponse('**/api/account/session'),page.getByRole('button',{name:'Try again',exact:true}).click()]);assert.equal(reads,2);
  } finally {await f.close();}
});

test('an expired session explains the sign-in redirect in both languages', async () => {
  const f = await startPortalFixture();
  try {
    for (const locale of ['en', 'es'] as const) {
      const page = await f.browser.newPage({locale}); page.setDefaultTimeout(3000); let reads = 0;
      await page.route('**/api/account/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/session')) {
          reads++;
          return route.fulfill(reads === 1
            ? {json: {accountId: 'owner', expiresAt: new Date(Date.now() + 600_000).toISOString()}}
            : {status: 401, json: {error: 'session_expired'}});
        }
        if (path.endsWith('/sessions')) return route.fulfill({json: {sessions: []}});
        if (path.endsWith('/passkeys')) return route.fulfill({json: {passkeys: []}});
        if (path.endsWith('/translation-consent')) return route.fulfill({json:{consents:[]}});
        if (path.endsWith('/alerts')) return route.fulfill({json: {enabled: false, locale}});
        if (path.endsWith('/installations')) return route.fulfill({json: {installations: []}});
        return route.continue();
      });
      await page.goto(`${f.origin}/account/settings`);
      await page.getByRole('heading', {name: locale === 'en' ? 'Account security' : 'Seguridad de la cuenta', exact: true}).waitFor();
      await Promise.all([page.waitForResponse('**/api/account/session'), page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))]);
      await page.getByText(locale === 'en'
        ? 'Your session has expired.'
        : 'Tu sesión ha caducado.', {exact: true}).waitFor();
      assert.ok(await page.getByLabel(locale === 'en' ? 'Email' : 'Correo electrónico').isVisible());
      assert.equal(new URL(page.url()).pathname, '/login');
      await page.close();
    }
  } finally { await f.close(); }
});

test('a generic unauthenticated response does not claim the session expired', async () => {
  const f = await startPortalFixture();
  try {
    const page = await f.browser.newPage(); page.setDefaultTimeout(3000);
    await page.route('**/api/account/session', route => route.fulfill({status: 401, json: {error: 'unauthenticated'}}));
    await page.goto(`${f.origin}/account`);
    await page.getByRole('heading', {name: 'Sign in', exact: true}).waitFor();
    assert.ok(await page.getByLabel('Email').isVisible());
    assert.equal(await page.getByText('Your session has expired.').count(), 0);
  } finally { await f.close(); }
});

test('logout failures remain visible until a successful retry confirms sign-out',async()=>{
  const f=await startPortalFixture();
  try {
    const page=await f.browser.newPage();page.setDefaultTimeout(3000);let attempts=0;
    await page.route('**/api/account/session',route=>route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+600_000).toISOString()}}));
    await page.route('**/api/account/session/activity',route=>route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+600_000).toISOString()}}));
    await page.route('**/api/account/sessions',route=>route.fulfill({json:{sessions:[{id:'12345678-1234-4234-8234-123456789abc',createdAt:'2026-01-01T00:00:00.000Z',lastUsedAt:'2026-01-01T00:01:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z',current:true}]}}));
    await page.route('**/api/account/passkeys',route=>route.fulfill({json:{passkeys:[]}}));
    await page.route('**/api/account/translation-consent',route=>route.fulfill({json:{consents:[]}}));
    await page.route('**/api/account/alerts',route=>route.fulfill({json:{enabled:false,locale:'en'}}));
    await page.route('**/api/account/installations',route=>route.fulfill({json:{installations:[]}}));
    await page.route('**/api/account/logout',route=>{attempts++;return route.fulfill(attempts===1?{status:503,json:{error:'temporarily_unavailable'}}:{status:204});});
    await page.goto(`${f.origin}/account/settings`);await page.getByRole('heading', {name: 'Account security', exact: true}).waitFor();
    await closeAccountSettings(page, translations.en); await openAccountMenu(page);const signOut=page.getByRole('button',{name:'Sign out',exact:true});
    const [failedLogout]=await Promise.all([page.waitForResponse('**/api/account/logout'),signOut.click()]);
    assert.equal(failedLogout.status(),503);
    await page.getByText('We could not sign you out.', {exact: true}).waitFor();
    assert.equal(await page.getByText('You have signed out.').count(),0);assert.equal(attempts,1);
    const [successfulLogout]=await Promise.all([page.waitForResponse('**/api/account/logout'),signOut.click()]);
    assert.equal(successfulLogout.status(),204);
    await page.getByText('You have signed out.').waitFor();assert.equal(attempts,2);
  } finally {await f.close();}
});
test('sign-out stays disabled until authenticator startup settles',async()=>{
 const f=await startPortalFixture(),releases:(()=>void)[]=[];
 try{
  for(const locale of ['en','es'] as const)for(const colorScheme of ['light','dark'] as const)for(const width of [390,1280]){
   const context=await f.browser.newContext({locale,colorScheme,viewport:{width,height:900}}),page=await context.newPage(),c=translations[locale];page.setDefaultTimeout(3000);
   let entered!:()=>void,release!:()=>void,attempts=0;const started=new Promise<void>(r=>entered=r),held=new Promise<void>(r=>release=r);releases.push(release);
   await page.route('**/api/account/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/authenticator')){entered();await held;return route.fulfill({json:{active:false,version:0,recoveryCodesRemaining:0,available:true}});}
    if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+600_000).toISOString()}});
    if(path.endsWith('/sessions'))return route.fulfill({json:{sessions:[{id:'12345678-1234-4234-8234-123456789abc',createdAt:'2026-01-01T00:00:00.000Z',lastUsedAt:'2026-01-01T00:01:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z',current:true}]}});
    if(path.endsWith('/passkeys'))return route.fulfill({json:{passkeys:[]}});
    if(path.endsWith('/translation-consent'))return route.fulfill({json:{consents:[]}});
    if(path.endsWith('/alerts'))return route.fulfill({json:{enabled:false,locale}});
    if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
    if(path.endsWith('/logout')){attempts++;return route.fulfill({status:204});}
    return route.continue();
   });
   await page.goto(f.origin+'/account/settings');await started;
   await page.locator('.sessions summary').click();
   await page.getByText(c.currentSession,{exact:true}).waitFor();
   const signOut=page.locator('#account-menu wt-button').filter({hasText:c.signout}).locator('button');
   assert.equal(await signOut.isDisabled(),true);assert.equal(attempts,0);
   if(process.env.CLOUD_LOGOUT_SHOTS){await mkdir(process.env.CLOUD_LOGOUT_SHOTS,{recursive:true});await page.screenshot({path:`${process.env.CLOUD_LOGOUT_SHOTS}/${locale}-${colorScheme}-${width}.png`,fullPage:true});}
   const settled=page.waitForResponse('**/api/account/authenticator');release();await settled;
   await signOut.and(page.locator(':enabled')).waitFor({state:'attached'});
   await closeAccountSettings(page, c);await openAccountMenu(page);
   const [response]=await Promise.all([page.waitForResponse('**/api/account/logout'),signOut.click()]);assert.equal(response.status(),204);assert.equal(attempts,1);
   await page.getByText(c.signedOut,{exact:true}).waitFor();await context.close();
  }
 }finally{for(const release of releases)release();await f.close();}
});
test('email requests have the same accepted screen and real invalid links offer recovery',async()=>{
  const f=await startPortalFixture();
  try {
    const page=await f.browser.newPage();page.setDefaultTimeout(3000);
    for(const path of ['/signup','/forgot-password']) {
      await page.goto(f.origin+path);await page.getByLabel('Email').fill('unknown@example.test');
      await page.locator('#submit').click();await page.getByRole('heading',{name:'Check your email'}).waitFor();
      assert.ok(await page.getByText('If this address can receive a link, it will arrive shortly. Check your spam folder too.').isVisible());
    }
    await page.goto(`${f.origin}/reset-password#token=${'z'.repeat(43)}`);await page.locator('input[name=password]').fill('A long unused password');
    await page.getByRole('button',{name:'Save new password',exact:true}).click();await page.getByText(/This link is unavailable/).waitFor();
    assert.ok(await page.getByRole('link',{name:'Request a new link',exact:true}).isVisible());
    await page.getByRole('link',{name:'Sign in',exact:true}).click();await page.goBack();await page.getByText('The link from your email is missing.',{exact:true}).waitFor();
  } finally {await f.close();}
});

test('a real legacy query-token recovery link is scrubbed before completing in Spanish', async () => {
  const f = await startPortalFixture();
  try {
    const {PasswordRecoveryStore, SignupStore} = await import('@waitron-cloud/registration');
    const email = `legacy-recovery-${randomUUID()}@example.test`; const original = 'An original café password';
    const signup = new SignupStore(f.db.pool, f.db.outbox);
    await signup.request(email);
    let row = (await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='verification' ORDER BY created_at DESC LIMIT 1")).rows[0];
    let message = f.db.outbox.open(row); assert.ok('token' in message);
    await signup.complete(message.token, {password: original, organisationName: 'Café Sol', legalBusinessName: 'Café Sol SL', countryCode: 'ES'});
    await f.db.pool.query('DELETE FROM email_outbox');
    await new PasswordRecoveryStore(f.db.pool, f.db.outbox).request(email, 'es');
    row = (await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='password_reset' ORDER BY created_at DESC LIMIT 1")).rows[0];
    message = f.db.outbox.open(row); assert.ok('token' in message); const token = message.token;
    const page = await f.browser.newPage(); page.setDefaultTimeout(3000);
    const requests: string[] = [];
    page.on('request', request => requests.push(request.url()));
    const navigation = await page.goto(`${f.origin}/reset-password?token=${token}&lang=es`); assert.ok(navigation);
    assert.equal(navigation.headers()['referrer-policy'], 'no-referrer');
    await page.getByRole('heading', {name: 'Elige una nueva contraseña'}).waitFor();
    assert.equal(page.url(), `${f.origin}/reset-password`);
    await page.locator('input[name=password]').fill('Una nueva contraseña de café');
    await page.getByRole('button', {name: 'Guardar nueva contraseña', exact: true}).click();
    await page.getByText('Tu contraseña ha cambiado y se han cerrado las sesiones existentes. Inicia sesión para continuar.').waitFor();
    assert.ok(requests.slice(1).every(request => !request.includes(token)));
    assert.equal((await contextSignIn(f,page.context(),email,'Una nueva contraseña de café','es')).status(), 200);
  } finally { await f.close(); }
});
