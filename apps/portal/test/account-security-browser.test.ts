import {windowButton} from './action-window-button.ts';
import {closeAccountSettings, openAccountMenu} from './open-account-menu.ts';
import {prepareBrowserActionWindow} from './fixtures.ts';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Request} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import {contextSignIn,addVirtualAuthenticator, startPortalFixture, mailFor} from './fixtures.ts';
import {translations} from '../src/locale.ts';
import {failPortalWait,portalTrace} from './portal-trace.ts';

const password = 'A real account security password';
const rule={limit:1000,windowSeconds:60};
const policy={loginLifetimeMs:300000,pendingLifetimeMs:300000,challengeAttempts:5,enrolmentAttempts:5,
  loginAccount:rule,completeIp:rule,completeAccount:rule,completeChallenge:rule,manageIp:rule,manageAccount:rule};

test('password and verified email changes work in both languages, themes and widths',async t=>{
  const f=await startPortalFixture(undefined,undefined,{keys:null,policy});
  try{for(const locale of ['en','es'] as const)for(const colorScheme of ['light','dark'] as const)for(const width of [390,1280]){
    await f.db.pool.query('DELETE FROM account_rate_limits');
    const email=`credentials-${randomUUID()}@example.test`,next=`changed-${randomUUID()}@example.test`,id=randomUUID(),c=translations[locale];
    await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[id]);
    await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,$3,clock_timestamp())',[id,email,await hashSecret(password)]);
    const context=await f.browser.newContext({locale,colorScheme,viewport:{width,height:900}});
    try{
      assert.equal((await contextSignIn(f,context,email,password)).status(),200);
      const page=await context.newPage();page.setDefaultTimeout(5000);page.on('response',r=>{if(r.status()>=400)t.diagnostic(`${locale} ${colorScheme} ${width}: ${new URL(r.url()).pathname} ${r.status()}`);});await page.goto(`${f.origin}/account/settings#lang=${locale}`);
      await page.locator('#edit-email').click();
      await page.locator('wt-input[name=newAccountEmail]').waitFor();
      await prepareBrowserActionWindow(f,page);
      if(locale==='en'&&colorScheme==='light'&&width===390){
        await page.keyboard.press('Escape');
        await page.locator('#edit-password').click();
        const field=page.locator('wt-input[name=newAccountPassword]'),input=field.locator('input');
        await input.fill('Too short');
        await page.locator('#change-password').click();
        await field.getByText(c.passwordHelp,{exact:true}).waitFor();
        assert.equal(await input.evaluate(el=>el.matches(':focus')),true);
        assert.equal(await input.inputValue(),'Too short');
        assert.equal(await page.locator('.action-window').count(),0);
        await page.route('**/api/account/security/password',route=>route.fulfill({status:400,json:{error:'password_compromised'}}),{times:1});
        await input.fill('Synthetic compromised password');
        await page.locator('#change-password').click();
        await field.getByText(c.passwordCompromised,{exact:true}).waitFor();
        await page.waitForFunction(()=>document.activeElement?.getAttribute('name')==='newAccountPassword');
        assert.equal(await input.inputValue(),'Synthetic compromised password');
        await input.fill('');
        assert.equal(await input.getAttribute('aria-invalid'),'false');
        await page.keyboard.press('Escape');
        await page.locator('#edit-email').click();
        let locked=false;
        await page.route('**/api/account/security/email',async route=>{
          locked=await page.locator('#edit-email button').isDisabled() && await page.locator('#edit-password button').isEnabled();
          await route.fulfill({status:403,json:{error:'forbidden'}});
        },{times:1});
        await page.getByLabel(c.newEmail,{exact:true}).fill(next);
        await page.locator('#change-email').click();
        await page.locator('#email-fields wt-form-actions [data-error]:focus').filter({hasText:c.staffHistoryUnverified}).waitFor();
        assert.equal(locked,true,'the email step cannot fold while saving');
        assert.equal(await page.getByLabel(c.newEmail,{exact:true}).inputValue(),next);
        await page.locator('#email-fields [slot=cancel]').click();
        await page.locator('#edit-email').click();
        assert.equal(await page.locator('#email-fields').getByRole('alert').count(),0);
        assert.equal(await page.getByLabel(c.newEmail,{exact:true}).inputValue(),'');
      }
      await page.getByLabel(c.newEmail,{exact:true}).fill(next);await page.getByLabel(c.newEmail,{exact:true}).press('Enter');
      await page.getByText(c.emailChangeSent,{exact:true}).waitFor();await f.drainMail();
      await page.locator('#email-fields').getByRole('button',{name:c.close,exact:true}).click();
      await page.locator('#edit-email').click();
      assert.equal(await page.getByText(c.emailChangeSent,{exact:true}).count(),0);
      await page.keyboard.press('Escape');
      const mail=await mailFor(next,locale==='en'?'Verify your new Waitron Cloud email':'Verifica tu nuevo correo de Waitron Cloud',f.mailEvidence);
      const link=mail.match(/https?:\/\/\S+\/account#change=[A-Za-z0-9_-]{43}&lang=\w+/)?.[0];assert.ok(link);
      const trace=portalTrace(page);
      const confirm=page.getByRole('button',{name:c.emailChangeVerify,exact:true});
      const holdReads=locale==='en'&&colorScheme==='dark'&&width===1280;
      let releaseSession!:()=>void,releaseList!:()=>void;
      const heldSession=new Promise<void>(resolve=>{releaseSession=resolve;});
      const heldList=new Promise<void>(resolve=>{releaseList=resolve;});
      try {
        if(holdReads){
          // From the open first page the link changes only the part after #, so the page stays signed in while it reads again.
          await page.goto(f.origin+'/account');await page.getByRole('heading',{level:1,name:c.connect,exact:true}).waitFor();
          await page.route('**/api/account/session',async route=>{await heldSession;await route.continue();},{times:1});
          await page.route('**/api/account/sessions',async route=>{await heldList;await route.continue();},{times:1});
        }
        trace.stage('open email verification link');
        await page.goto(link);await confirm.waitFor();
        assert.equal(new URL(page.url()).hash,'');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        if(holdReads){
          assert.equal(await confirm.isDisabled(),true,'confirmation waits for the session check');
          const listRequested=page.waitForRequest('**/api/account/sessions');
          releaseSession();
          await listRequested;
          assert.equal(await confirm.isDisabled(),true,'confirmation waits for the session list');
          releaseList();
        }
        await page.screenshot({path:new URL(`../dist/credential-change-${locale}-${colorScheme}-${width}.png`,import.meta.url).pathname,fullPage:true});
        trace.stage('confirm new email');
        if(holdReads){
          await page.route('**/api/account/security/email/verify',async route=>{
            assert.ok((await route.fetch()).ok());
            assert.equal(await confirm.getAttribute('aria-busy'),'true');
            await route.abort();
          },{times:1});
        }
        await confirm.click();
        trace.stage('wait for sign-in heading');
        await page.getByRole('heading',{name:c.login,exact:true}).waitFor();
        if(holdReads)await page.getByText(c.credentialChangeUncertain,{exact:true}).waitFor();
      } catch(error) {
        await failPortalWait(page,trace,`changed-email sign-in ${locale} ${colorScheme} ${width}`,error,details=>t.diagnostic(details));
      } finally {
        releaseSession();
        releaseList();
      }
      assert.equal((await contextSignIn(f,context,next,password)).status(),200);await page.goto(`${f.origin}/account/settings#lang=${locale}`);
      const checkCode=locale==='en'&&colorScheme==='light'&&width===390;
      if(!checkCode)await prepareBrowserActionWindow(f,page);
      const lost=locale==='es'&&colorScheme==='dark'&&width===390;
      const replay=locale==='en'&&colorScheme==='dark'&&width===390;
      // Keep interception active through the session read that follows the lost reply.
      if(lost||replay)await page.route('**/api/account/security/password',async route=>{
        assert.ok((await route.fetch()).ok());
        // A browser can repeat the POST on a new connection after losing the first response.
        if(replay)await route.continue();
        else await route.abort();
      });
      await page.locator('#edit-password').click();
      await page.getByLabel(c.newPassword,{exact:true}).fill('A changed synthetic password');
      await page.getByLabel(c.newPassword,{exact:true}).press('Enter');
      if(lost||replay)await page.getByText(c.credentialChangeUncertain,{exact:true}).waitFor();
      if(checkCode){
        await windowButton(page,c.actionProofEmail).click();
        const codeField=page.locator('.action-window input[name=actionProofCode]');
        await codeField.waitFor();await f.drainMail();
        const code=(await mailFor(next,'Your Waitron Cloud verification code',f.mailEvidence)).match(/^([0-9]{6})$/m)?.[1];
        assert.ok(code);await codeField.fill(code);await windowButton(page,c.factorVerify).click({trial:true});await codeField.press('Enter');
        await page.getByText(c.passwordChanged,{exact:true}).waitFor();
        const old=await context.request.post(f.origin+'/api/account/login',{headers:{origin:f.origin},data:{email:next,password,locale}});
        assert.equal(old.status(),401);
      }
      await page.getByRole('heading',{name:c.login,exact:true}).waitFor();
      assert.equal((await contextSignIn(f,context,next,'A changed synthetic password')).status(),200);
    }finally{await context.close();}
  }}finally{await f.close();}
});

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
test('account security is clear in both languages at phone and desktop widths', async () => {
  const f = await startPortalFixture(undefined,undefined,{keys:null,policy});
  try {
    for (const [locale, colorScheme, viewport, label] of [
      ['en', 'light', {width: 1280, height: 900}, 'desktop-light'],
      ['en', 'dark', {width: 390, height: 812}, 'phone-dark'],
      ['es', 'light', {width: 390, height: 812}, 'phone-light'],
      ['es', 'dark', {width: 1280, height: 900}, 'desktop-dark'],
    ] as const) {
      const account = {id: randomUUID(), email: `security-${locale}-${label}-${randomUUID()}@example.test`};
      await f.db.pool.query('INSERT INTO cloud_accounts (id) VALUES ($1)', [account.id]);
      await f.db.pool.query('INSERT INTO cloud_credentials (account_id, email, password_hash) VALUES ($1, $2, $3)',
        [account.id, account.email, await hashSecret(password)]);
      await f.db.pool.query('INSERT INTO cloud_passkey_users (account_id, user_handle) VALUES ($1, $2)', [account.id, randomBytes(32)]);
      await f.db.pool.query(`INSERT INTO cloud_passkeys
        (id, account_id, credential_id, public_key, counter, transports, device_type, backed_up, created_at, last_used_at)
        VALUES ($1, $2, $3, $4, 1, $5, 'multiDevice', true, clock_timestamp() - interval '2 hours', clock_timestamp() - interval '1 hour')`,
      [randomUUID(), account.id, randomBytes(32).toString('base64url'), randomBytes(64), ['internal']]);
      const context = await f.browser.newContext({locale, colorScheme, viewport});
      const other = await f.browser.newContext({locale, userAgent: iphone});
      try {
        for (const target of [context, other]) {
          const login = await target.request.post(`${f.origin}/api/account/login`,
            {headers: {origin: f.origin}, data: {email: account.email, password,locale}});
          assert.equal(login.status(),202);assert.equal((await target.cookies()).some(cookie=>cookie.name==='cloud_session'),false);
          const challenge=await login.json() as {emailRequired:boolean;challengeToken:string};assert.equal(challenge.emailRequired,true);
          await f.drainMail();const message=await mailFor(account.email,locale==='en'?'Your Waitron Cloud verification code':'Tu código de verificación de Waitron Cloud',f.mailEvidence);
          const code=message.match(/^([0-9]{6})$/m)?.[1];assert.ok(code);
          assert.equal((await target.request.post(`${f.origin}/api/account/login/email`,{headers:{origin:f.origin},data:{challengeToken:challenge.challengeToken,code}})).status(),200);
        }
        const page = await context.newPage(); page.setDefaultTimeout(5000);
        const c = translations[locale];
        await page.goto(`${f.origin}/account/settings#lang=${locale}`);
        await page.getByRole('heading', {name: c.accountSecurity, exact: true}).waitFor();
        await page.locator('.sessions summary').click();
        await page.locator('.session-list li').first().waitFor();
        assert.equal(await page.locator('.session-list li').count(), 2);
        await page.getByText(c.currentSession, {exact: true}).waitFor();
        await page.getByText(locale === 'en' ? 'Safari on an iPhone' : 'Safari en un iPhone', {exact: true}).waitFor();
        await page.getByText(c.sessionLastUsed, {exact: true}).first().waitFor();
        await page.locator('.passkey-list li').waitFor();
        assert.equal(await page.locator('.passkey-list li').count(), 1);
        await page.locator('.passkey-list').getByText(c.passkeyLastUsed, {exact: true}).waitFor();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({path: new URL(`../dist/account-security-${locale}-${label}.png`, import.meta.url).pathname, fullPage: true});
      } finally {
        await context.close();
        await other.close();
      }
    }
  } finally { await f.close(); }
});

test('lost session-revoke replies reconcile the list and current-session state', async () => {
  const f = await startPortalFixture();
  try {
    const account = {id: randomUUID(), email: `security-reconcile-${randomUUID()}@example.test`};
    await f.db.pool.query('INSERT INTO cloud_accounts (id) VALUES ($1)', [account.id]);
    await f.db.pool.query('INSERT INTO cloud_credentials (account_id, email, password_hash) VALUES ($1, $2, $3)',
      [account.id, account.email, await hashSecret(password)]);
    const context = await f.browser.newContext({locale: 'en'});
    const other = await f.browser.newContext({locale: 'en', userAgent: iphone});
    try {
      for (const target of [context, other]) {
        const login = await contextSignIn(f,target,account.email,password);
        assert.equal(login.status(), 200);
      }
      const page = await context.newPage(); page.setDefaultTimeout(5000);
      const c = translations.en;
      await page.goto(`${f.origin}/account/settings`);
      await page.locator('.sessions summary').click();
      await page.getByText('Safari on an iPhone', {exact: true}).waitFor();
      f.loseAccountReply('/sessions/revoke');
      await page.locator('.session-list li').filter({hasText: 'Safari on an iPhone'}).getByRole('button', {name: `${c.signout} · Safari on an iPhone`, exact: true}).click();
      await page.getByText(c.sessionRevoked, {exact: true}).waitFor();
      assert.equal(await page.locator('.session-list li').count(), 1);
      assert.equal((await other.request.get(`${f.origin}/api/account/session`)).status(), 401);

      f.loseAccountReply('/sessions/revoke');
      await page.getByRole('button', {name: `${c.signout} · ${c.currentSession}`, exact: true}).click();
      await page.getByRole('heading', {name: c.login, exact: true}).waitFor();
    } finally {
      await context.close();
      await other.close();
    }
  } finally { await f.close(); }
});

test('sign out remains available while a passkey prompt is open', async t => {
  const f = await startPortalFixture();
  try {
    const account = {id: randomUUID(), email: `security-pending-${randomUUID()}@example.test`};
    await f.db.pool.query('INSERT INTO cloud_accounts (id) VALUES ($1)', [account.id]);
    await f.db.pool.query('INSERT INTO cloud_credentials (account_id, email, password_hash) VALUES ($1, $2, $3)',
      [account.id, account.email, await hashSecret(password)]);
    const context = await f.browser.newContext({locale: 'en'});
    await context.addInitScript(() => {
      Object.defineProperty(navigator.credentials, 'create', {configurable: true, value: () => {
        (window as unknown as {accountSecurityPromptOpen: boolean}).accountSecurityPromptOpen = true;
        return new Promise(() => {});
      }});
    });
    try {
      const login = await contextSignIn(f,context,account.email,password);
      assert.equal(login.status(), 200);
      const page = await context.newPage(); page.setDefaultTimeout(5000);
      const pending = new Map<Request, string>(), trace: {path: string; phase: string; ms: number}[] = [];
      const started = performance.now();
      const paths = new Set(['/api/account/session', '/api/account/session/activity', '/api/account/authenticator',
        '/api/account/sessions', '/api/account/installations', '/api/account/alerts', '/api/account/passkeys',
        '/api/account/passkeys/registration/options']);
      const record = (request: Request, phase: string) => {
        const path = new URL(request.url()).pathname;
        if (!paths.has(path)) return;
        if (phase === 'request') pending.set(request, path); else pending.delete(request);
        trace.push({path, phase, ms: Math.round(performance.now() - started)});
        if (trace.length > 32) trace.shift();
      };
      page.on('request', request => record(request, 'request'));
      page.on('requestfinished', request => record(request, 'finished'));
      page.on('requestfailed', request => record(request, 'failed'));
      const authenticator = await addVirtualAuthenticator(context, page);
      const c = translations.en;
      try {
        await page.goto(`${f.origin}/account/settings`);
        const signOut = page.getByRole('button', {name: c.signout, exact: true});
        await page.locator('.sessions summary').click();
        // Startup work has its own sign-out guards; isolate the browser prompt after it settles.
        await page.locator('#account-menu wt-button').filter({hasText: c.signout}).locator('button:enabled').waitFor({state: 'attached'});

        const options = page.waitForResponse('**/passkeys/registration/options');
        await prepareBrowserActionWindow(f,page);await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
        assert.equal((await options).status(), 200);
        await page.waitForFunction(() => (window as unknown as {accountSecurityPromptOpen: boolean}).accountSecurityPromptOpen);
        const revokeCurrent = page.getByRole('button', {name: `${c.signout} · ${c.currentSession}`, exact: true});
        t.diagnostic(JSON.stringify({pending: [...pending.values()], trace}));
        assert.equal(await revokeCurrent.isDisabled(), false);
        await closeAccountSettings(page, c);
        await openAccountMenu(page);
        await signOut.and(page.locator(':enabled')).waitFor();
        assert.equal(await signOut.isDisabled(), false);
        await signOut.click();
        await page.getByRole('heading', {name: c.login, exact: true}).waitFor();
      } catch (error) {
        t.diagnostic(JSON.stringify({pending: [...pending.values()], trace}));
        throw error;
      } finally { await authenticator.close(); }
    } finally { await context.close(); }
  } finally { await f.close(); }
});
