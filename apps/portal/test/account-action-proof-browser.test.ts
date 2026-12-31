import {openAccountSettings} from './open-account-menu.ts';
import {windowButton} from './action-window-button.ts';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {hashSecret,createSession,encryptFactorSecret} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import axe from 'axe-core';
import {openProofWindow,actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {startPortalFixture,completeBrowserEmail,addVirtualAuthenticator,mailFor} from './fixtures.ts';
import {translations} from '../src/locale.ts';
test('Account checks email, passkey, app and recovery inside the requested action',async()=>{
 const locale='es' as const,colorScheme='light',width=390;
 const keys={activeKeyId:'test',keys:{test:'07'.repeat(32)}},rule={limit:1000,windowSeconds:60};
 const f=await startPortalFixture(undefined,undefined,{keys,policy:{loginLifetimeMs:300000,pendingLifetimeMs:300000,challengeAttempts:10,enrolmentAttempts:10,loginAccount:rule,completeIp:rule,completeAccount:rule,completeChallenge:rule,manageIp:rule,manageAccount:rule}});
 const context=await f.browser.newContext({locale,colorScheme,viewport:{width,height:900}}),page=await context.newPage(),virtual=await addVirtualAuthenticator(context,page),c=translations[locale];
 const id=randomUUID(),email=`proof-${id}@example.test`,password='Synthetic action proof password';page.setDefaultTimeout(7000);
 try{
  await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[id]);await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash) VALUES($1,$2,$3)',[id,email,await hashSecret(password)]);
  await page.goto(f.origin+`/login#lang=${locale}`);await page.locator('input[name=email]').fill(email);await page.locator('input[name=password]').fill(password);await page.locator('#submit').click();await completeBrowserEmail(f,page,email,locale);await openAccountSettings(page, c);
  assert.equal(await page.locator('.action-proof').count(),0,'the Account page has no separate identity section');
  await page.getByRole('button',{name:c.factorEnable,exact:true}).focus();await page.keyboard.press('Enter');
  const dialog=page.locator('.action-window');await page.getByRole('dialog').waitFor();
  assert.equal(await page.locator('input[name=passkeyPassword],input[name=factorPassword]').count(),0);

  await windowButton(page,c.actionProofEmail).click();await dialog.locator('input[name=actionProofCode]').waitFor();await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run('.action-window')).violations),[]);
  const queued=f.db.outbox.open((await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='sign_in_check' ORDER BY created_at DESC LIMIT 1")).rows[0]);assert.equal(queued.locale,locale,'security proof email follows the selected language');
  await f.drainMail();const message=await mailFor(email,'Tu código de verificación de Waitron Cloud');const code=message.match(/^([0-9]{6})$/m)?.[1];assert.ok(code);await dialog.locator('input[name=actionProofCode]').fill(code);await windowButton(page,c.factorVerify).click({trial:true});await dialog.locator('input[name=actionProofCode]').press('Enter');await dialog.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.activeElement?.getAttribute('name')==='factorConfirmation');
  await page.locator('.factor-secret').waitFor();await page.getByRole('button',{name:c.factorCancel,exact:true}).click();await page.locator('.factor-secret').waitFor({state:'hidden'});
  await page.locator('#factor-enable').click();await page.locator('.factor-secret').waitFor();
  // Only this tab's Add handler can clear its unfinished setup while the dialog holds focus.
  await page.locator('#passkey-add').dispatchEvent('click');await page.getByText(c.passkeyAdded,{exact:true}).waitFor();
  assert.equal(await page.locator('.factor-secret').count(),0,'adding the passkey ends the unfinished setup');
  assert.equal((await f.db.pool.query('SELECT action_proved_at IS NOT NULL AS fresh FROM cloud_sessions WHERE account_id=$1 AND ended_at IS NULL',[id])).rows[0].fresh,true,'adding a key preserves this session window');
  await f.db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '11 minutes' WHERE account_id=$1",[id]);await page.reload();
  await page.getByRole('button',{name:c.factorRegenerate,exact:true}).click();
  const confirm=windowButton(page,c.factorAddCodes);
  await page.route('**/api/account/action-proof/passkey/verify',route=>route.fulfill({status:403,json:{error:'proof_required'}}));
  await confirm.click();await dialog.locator('[role=alert]').waitFor();
  assert.equal(await page.locator('.passkeys [role=alert]').count(),0,'proof refusal belongs to its shared prompt');
  await page.unroute('**/api/account/action-proof/passkey/verify');
  await windowButton(page,c.actionProofPasskey).click();await page.locator('.factor-codes').waitFor();
  assert.equal(await page.locator('.factor-codes code').count(),10);
  const saved=await page.locator('.factor-codes code').allTextContents(),secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',generation=randomUUID();
  await f.db.pool.query(`INSERT INTO cloud_authenticator_factors(account_id,version,secret_generation,secret_envelope) VALUES($1,1,$2,$3)
   ON CONFLICT(account_id) DO UPDATE SET version=1,secret_generation=excluded.secret_generation,secret_envelope=excluded.secret_envelope`,[id,generation,encryptFactorSecret(secret,keys,{accountId:id,version:1,purpose:'active'})]);
  const actor=await transaction(f.db.pool,client=>createSession(client,id));
  await context.addCookies([{name:'cloud_session',value:actor.token,url:f.origin,httpOnly:true},{name:'cloud_csrf',value:actor.csrfToken,url:f.origin}]);
  await page.goto(f.origin+`/account/settings#lang=${locale}`);
  await page.evaluate(()=>{navigator.credentials.get=async()=>{throw new DOMException('Cancelled','NotAllowedError');};});
  await page.locator('#edit-authenticator').click();
  const replace=async(code:string)=>{
   await page.getByRole('button',{name:c.factorReplace,exact:true}).click();
   await windowButton(page,c.useProofCode).click();
   const field=dialog.locator('input[name=actionProofCode]');
   await field.fill(code);await windowButton(page,c.factorVerify).click({trial:true});await field.press('Enter');
   await page.locator('.factor-secret').waitFor();
  };
  await replace(actionTestTotp(secret));
  await page.getByRole('button',{name:c.factorCancel,exact:true}).click();
  await page.locator('.factor-secret').waitFor({state:'hidden'});
  await f.db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '11 minutes' WHERE account_id=$1",[id]);
  await replace(saved[0]!);
  assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_sessions WHERE account_id=$1 AND ended_at IS NULL',[id])).rows[0].count,'1');

 }finally{await virtual.close();await context.close();await f.close();}
});

test('email verification continues the Add request once', async () => {
  const f = await startPortalFixture();
  const context = await f.browser.newContext({locale: 'en'});
  const page = await context.newPage(), virtual = await addVirtualAuthenticator(context, page);
  const id = randomUUID(), email = `add-${id}@example.test`;
  page.setDefaultTimeout(7000);
  try {
    await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [id]);
    await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash) VALUES($1,$2,$3)',
      [id, email, await hashSecret('Synthetic password for Add')]);
    const actor = await transaction(f.db.pool, client => createSession(client, id));
    await context.addCookies([{name: 'cloud_session', value: actor.token, url: f.origin}, {name: 'cloud_csrf', value: actor.csrfToken, url: f.origin}]);
    await page.goto(f.origin + '/account/settings');
    await page.getByRole('button', {name: 'Add a passkey', exact: true}).focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('.action-window');
    await page.getByRole('dialog', {name: translations.en.actionProofTitle}).waitFor();
    await page.waitForFunction(() => document.activeElement?.matches('.action-window [data-email]'));
    await windowButton(page, translations.en.actionProofEmail).click();
    const input = dialog.locator('input[name=actionProofCode]');
    await input.waitFor();
    await f.drainMail();
    const code = (await mailFor(email, 'Your Waitron Cloud verification code')).match(/^([0-9]{6})$/m)?.[1];
    assert.ok(code);
    await input.fill(code === '000000' ? '111111' : '000000');
    await windowButton(page,translations.en.factorVerify).click({trial:true});await input.press('Enter');
    await dialog.locator('wt-input[name=actionProofCode]').getByText(translations.en.connectCodeWrong, {exact: true}).waitFor();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('name')==='actionProofCode');
    assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_passkeys WHERE account_id=$1', [id])).rows[0].count, '0');
    await dialog.getByRole('button', {name: /^Send a new code in \d+ s$/}).waitFor();
    await input.fill(code);
    await input.press('Enter');
    await page.getByText('Your passkey was added.', {exact: true}).waitFor();
    await page.waitForFunction(() => document.activeElement?.id === 'passkey-feedback');
    assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_passkeys WHERE account_id=$1', [id])).rows[0].count, '1');
  } finally { await virtual.close(); await context.close(); await f.close(); }
});

for (const scenario of ['lost reply', 'refused', 'navigation', 'standalone', 'retry'] as const) {
  test(`Add continuation after passkey verification: ${scenario}`, async () => {
    const f = await startPortalFixture();
    const context = await f.browser.newContext({locale: 'en'});
    const page = await context.newPage(), virtual = await addVirtualAuthenticator(context, page);
    let replacement: Awaited<ReturnType<typeof addVirtualAuthenticator>> | undefined;
    const id = randomUUID();
    const verifyPath = '/action-proof/passkey/verify';
    page.setDefaultTimeout(7000);
    try {
      await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [id]);
      await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash) VALUES($1,$2,$3)',
        [id, `passkey-${id}@example.test`, await hashSecret('Synthetic password for proof')]);
      const actor = await transaction(f.db.pool, client => createSession(client, id));
      await context.addCookies([{name: 'cloud_session', value: actor.token, url: f.origin}, {name: 'cloud_csrf', value: actor.csrfToken, url: f.origin}]);
      const expire = () => f.db.pool.query('UPDATE cloud_sessions SET action_proved_at=NULL WHERE account_id=$1', [id]);
      const fresh = () => openProofWindow(f.db.pool, actor.token);
      const added = page.getByText('Your passkey was added.', {exact: true});
      const add = page.getByRole('button', {name: 'Add a passkey', exact: true});
      await fresh();
      await page.goto(f.origin + '/account/settings');
      await add.click();
      await added.waitFor();
      await expire();
      if (scenario === 'standalone') await page.route('**/api/account/session**', async route => {
        const response = await route.fetch();
        await route.fulfill({response, json: {...await response.json(), enrollmentRequired: true}});
      });
      await page.reload();
      let enrollments = 0;
      const trace: string[] = [];
      page.on('response', response => {
        const path = new URL(response.url()).pathname;
        if (path.includes('/action-proof') || path.includes('/passkeys/registration')) trace.push(`${response.status()} ${path}`);
      });
      page.on('requestfailed', request => {
        const path = new URL(request.url()).pathname;
        if (path.includes('/action-proof') || path.includes('/passkeys/registration')) trace.push(`${request.failure()?.errorText} ${path}`);
      });
      page.on('request', request => {
        if (new URL(request.url()).pathname === '/api/account/passkeys/registration/options') enrollments++;
      });
      if (scenario === 'lost reply') {
        await page.route(`**/api/account${verifyPath}`, async route => {
          const response = await route.fetch();
          assert.equal(response.status(), 204);
          await route.abort('connectionreset');
        });
        await page.route('**/api/account/passkeys/registration/options', async route => {
          await virtual.close();
          replacement = await addVirtualAuthenticator(context, page);
          await route.continue();
        });
      }
      if (scenario === 'refused') await page.route(`**/api/account${verifyPath}`, async route => {
        await fresh();
        await route.fulfill({status: 403, json: {error: 'proof_required'}});
      });
      if (scenario === 'navigation') await page.route(`**/api/account${verifyPath}`, async route => {
        const response = await route.fetch();
        await page.evaluate(() => { void history.pushState(null, '', '/account/settings'); dispatchEvent(new PopStateEvent('popstate')); });
        await route.fulfill({response});
      });
      if (scenario === 'retry') await page.route('**/api/account/passkeys/registration/options', async route => {
        const response = await route.fetch();
        await virtual.close();
        await page.evaluate(() => {
          navigator.credentials.create = async () => { throw new DOMException('No authenticator', 'NotAllowedError'); };
        });
        await route.fulfill({response});
      });
      const navigated = scenario === 'navigation' ? page.waitForResponse('**/api/account' + verifyPath) : undefined;
      if (scenario === 'standalone') await page.getByRole('button', {name: 'Use a passkey', exact: true}).click();
      else await add.click();
      if (scenario === 'lost reply') {
        await added.waitFor().catch(async error => {
          console.error('Passkey continuation', {
            trace, proof: await page.locator('.action-window').allInnerTexts(), passkeys: await page.locator('.passkeys').innerText(),
          });
          throw error;
        });
        assert.equal(enrollments, 1);
      } else if (scenario === 'retry') {
        assert.equal(await page.locator('.passkeys [role=status]').innerText(), 'Your passkey was not added.');
        await page.waitForFunction(() => document.activeElement?.id === 'passkey-add');
        assert.equal(enrollments, 1);
      } else {
        if (scenario === 'standalone') await page.getByText('Identity verified.', {exact: true}).waitFor();
        if (navigated) { await navigated; await page.locator('.action-window').waitFor({state:'detached'}); }
        if (scenario === 'refused') {
          await page.locator('.action-window [role=alert]').waitFor();
          await windowButton(page, translations.en.billingBackupCancel).click();
        }
        await add.waitFor();
        assert.equal((await f.db.pool.query('SELECT action_proved_at IS NOT NULL AS fresh FROM cloud_sessions WHERE account_id=$1 AND ended_at IS NULL',[id])).rows[0].fresh,true);
        assert.equal(enrollments, 0);
      }
      const saved = await f.db.pool.query('SELECT count(*) FROM cloud_passkeys WHERE account_id=$1', [id]);
      assert.equal(saved.rows[0].count, scenario === 'lost reply' ? '2' : '1');
    } finally { await replacement?.close(); await virtual.close(); await context.close(); await f.close(); }
  });
}

for (const locale of ['en', 'es'] as const) test(`${locale}: an operator page says that the identity was not verified until it has been`, async () => {
  const operator = randomUUID(), f = await startPortalFixture(undefined, undefined, undefined, undefined, false, false, {id: operator, venues: true});
  const words = locale === 'en' ? 'Your identity could not be verified.' : 'No se ha podido verificar tu identidad.';
  const page = await f.browser.newPage({locale}), c = translations[locale], venue = {id: randomUUID(), name: 'Café Sol', stopped: false}, late = '2099-01-01T00:00:00.000Z';
  page.setDefaultTimeout(7000);
  let fresh: string | null = late;
  try {
    await page.route('**/api/account/**', route => {
      const path = new URL(route.request().url()).pathname.replace('/api/account', '');
      // Cloud finds the ten minutes over just as the change arrives.
      if (['/operator/actions/requests', '/operator/venues/address-lookup'].includes(path)) { fresh = null; return route.fulfill({status: 403, json: {error: 'proof_required'}}); }
      if (path === '/action-proof/factor') { fresh = late; return route.fulfill({status: 204}); }
      const json = {'/session': {accountId: operator, expiresAt: late}, '/session/activity': {accountId: operator, expiresAt: late}, '/action-proof': {methods: ['app'], freshUntil: fresh},
        '/operator/actions': {actions: [{id: 'machine_drain', policy: 'ask-first', available: false}], requests: [], operatorVenues: true}, '/operator/venues/read': {venues: [venue]}}[path];
      return route.fulfill(json ? {json} : {status: 503, json: {error: 'unavailable'}});
    });
    for (const [path, press] of [['/operator/actions', '#cloud-proposal #submit'], [`/operator/venues#venue=${venue.id}`, '#operator-venue-switch']] as const) {
      fresh = late;
      await page.goto(f.origin + path); await page.locator(press).click();
      const line = page.locator('main [role=alert]').getByText(words, {exact: true});
      await line.waitFor();
      await page.locator('.action-proof input[name=actionProofCode]').fill('123456');
      await page.getByRole('button', {name: c.factorTotp, exact: true}).click();
      await line.waitFor({state: 'detached'});
    }
  } finally { await page.close(); await f.close(); }
});
