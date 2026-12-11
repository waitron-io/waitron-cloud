import {prepareConnectionProof} from '../../../packages/registration/test/fixtures/action-proof.ts';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {test} from 'node:test';
import axe from 'axe-core';
import {PairingStore,SetupPairingStore,SignupStore} from '@waitron-cloud/registration';
import {addVirtualAuthenticator,startPortalFixture,completeBrowserEmail,mailFor,prepareBrowserActionWindow} from './fixtures.ts';
import {translations} from '../src/locale.ts';

test('a demo box returns to setup after portal signup and a fresh passkey sign-in', async () => {
  const f = await startPortalFixture(undefined, undefined, undefined, undefined, false, false, undefined,
    undefined, undefined, {demo: true});
  try {
    const keys = generateKeyPairSync('ed25519');
    const publicKey = keys.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
    const redirect = 'https://box.example.test/cloud/pairing/callback';
    const requestId = randomUUID(), state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    async function box(action: string, args: unknown[]) {
      const bytes = Buffer.from(JSON.stringify(['waitron-cloud-pair-demo-v1', f.origin, action, requestId, publicKey, 'test', Date.now(), args]));
      const response = await fetch(`${f.origin}/api/pairing/${action}`, {method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({payload: bytes.toString('base64url'), signature: sign(null, bytes, keys.privateKey).toString('base64url')})});
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      return body;
    }
    const {authorizationUrl} = await box('start', [redirect, state, challenge]);
    const context = await f.browser.newContext({locale: 'en'});
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const authenticator = await addVirtualAuthenticator(context, page);
    try {
      const c = translations.en, email = `demo-${randomUUID()}@example.test`, password = 'A real café account password';
      const login = await page.goto(authorizationUrl);
      assert.equal(login?.status(), 200);
      await page.getByRole('link', {name: c.signup, exact: true}).click();
      await page.getByLabel(c.email).fill(email);
      await page.getByRole('button', {name: c.continue, exact: true}).click();
      await page.getByRole('heading', {name: c.checkEmail}).waitFor();
      await f.drainMail();
      const mail = await mailFor(email, 'Verify your Waitron Cloud email', f.mailEvidence);
      const signupLink = mail.match(/http:\/\/[^\s]+\/signup#token=[^\s]+/)?.[0];
      assert.ok(signupLink);
      const verificationTab = await context.newPage();
      await verificationTab.goto(signupLink);
      await verificationTab.locator('input[name=password]').fill(password);
      await verificationTab.getByRole('button', {name: c.create, exact: true}).click();
      await verificationTab.getByText(c.signupReady).waitFor();
      await verificationTab.close();
      await page.getByRole('link', {name: c.login, exact: true}).click();
      await page.getByLabel(c.email).fill(email);
      await page.locator('input[name=password]').fill(password);
      await page.locator('input[name=password]').press('Enter');
      await completeBrowserEmail(f, page, email);
      await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
      await page.getByRole('button', {name: c.actionProofEmail, exact: true}).click();
      const proofField = page.locator('input[name=actionProofCode]');
      await proofField.waitFor();
      await f.drainMail();
      const proofMail = await mailFor(email, 'Your Waitron Cloud verification code', f.mailEvidence);
      const proofCode = proofMail.match(/^([0-9]{6})$/m)?.[1];
      assert.ok(proofCode);
      await proofField.fill(proofCode);
      await proofField.press('Enter');
      await page.route(`${redirect}?**`, route => route.fulfill({contentType: 'text/plain', body: 'Waitron'}));
      await page.getByRole('button', {name: c.passkeySignIn, exact: true}).click();
      await page.waitForURL(`${redirect}?**`);
      const callback = new URL(page.url());
      assert.equal(callback.searchParams.get('state'), state);
      assert.equal(callback.searchParams.get('request_id'), requestId);
      assert.equal((await box('redeem', [callback.searchParams.get('code'), verifier])).state, 'account_bound');
      const result = await box('complete', ['ES', 'Demo Café', ['Calle Sol 9', '', '28001', 'Madrid', 'Madrid'], 'Waitron Demo S.L.']);
      assert.equal(result.state, 'complete');
    } finally { await authenticator.close(); }
  } finally { await f.close(); }
});
for(const locale of ['en','es'] as const)test(`${locale} connection requires code, Cloud approval and a separate local completion`,async()=>{
  const f=await startPortalFixture();
  try{
    const email=`pair-${randomUUID()}@example.test`,password='A real café owner password';
    const signup=new SignupStore(f.db.pool,f.db.outbox);await signup.request(email);
    const row=(await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='verification'")).rows[0];const payload=f.db.outbox.open(row);assert.ok('token' in payload);
    const owner=await signup.complete(payload.token,{password,organisationName:'Café Sol',legalBusinessName:'Sol SL',countryCode:'ES'});
    const requestId=randomUUID(),code='12345678',venueName='Café <strong>Sol</strong>';
    await new PairingStore(f.db.pool).start({origin:f.origin,action:'start',requestId,publicKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',code,organisationId:'',legalBusinessId:'',issuedAt:Date.now(),venueName});
    const initialColorScheme=locale==='es'?'dark':'light';
    const context=await f.browser.newContext({locale,viewport:{width:375,height:812},colorScheme:initialColorScheme});const page=await context.newPage();page.setDefaultTimeout(5000);const c=translations[locale];
    const venueDetails=page.locator('.pairing-details');
    const venueLabel=locale==='es'?'Nombre del local':'Venue name';
    async function checkVenue(phase:string){
      const nameLabel=venueDetails.getByText(venueLabel,{exact:true});
      await nameLabel.waitFor();
      assert.equal(await nameLabel.locator('+ dd').textContent(),venueName);
      assert.equal(await venueDetails.locator('.venue-id').textContent(),c.pairNewVenue);
      for(const width of [390,1280])for(const colorScheme of ['light','dark'] as const){
        await page.setViewportSize({width,height:812});
        await page.emulateMedia({colorScheme});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.screenshot({path:new URL(`../dist/pairing-${phase}-${locale}-${colorScheme}-${width}.png`,import.meta.url).pathname,fullPage:true});
      }
      await page.setViewportSize({width:375,height:812});
      await page.emulateMedia({colorScheme:initialColorScheme});
    }
    const urls:string[]=[];page.on('request',r=>urls.push(r.url()));
    const linkedCode = locale === 'en' ? `&code=${code}` : '';
    await page.goto(`${f.origin}/connect#request=${requestId}${linkedCode}`);await page.getByRole('heading',{name:c.login,exact:true}).waitFor();
    assert.ok(!page.url().includes(requestId));
    if (linkedCode) {
      await page.reload();
      await page.getByRole('heading', {name: c.login, exact: true}).waitFor();
    }
    await page.getByLabel(c.email).fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(f,page,email,locale);
    await page.getByRole('heading',{name:c.connect,exact:true}).waitFor();
    const codeField = page.getByRole('textbox', {name: c.pairCode, exact: true});
    assert.equal(await codeField.inputValue(), '');
    assert.equal(urls.filter(url => url.endsWith('/pairing/inspect')).length, 0);
    await page.getByRole('textbox',{name:c.pairCode,exact:true}).fill('00000000');await page.getByRole('button',{name:c.pairInspect,exact:true}).click();await page.getByText(c.pairUnavailable).waitFor();
    assert.equal((await f.db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
    await page.getByRole('textbox',{name:c.pairCode,exact:true}).fill(code);
    await page.getByLabel(c.language,{exact:true}).selectOption(locale==='en'?'es':'en');
    assert.equal(await page.locator('input[name=pairingCode]').inputValue(),code);
    await page.getByLabel(translations[locale==='en'?'es':'en'].language,{exact:true}).selectOption(locale);
    await page.getByRole('button',{name:c.pairInspect,exact:true}).click();await checkVenue('inspect');
    assert.equal((await f.db.pool.query('SELECT cloud_account_id FROM pairing_requests')).rows[0].cloud_account_id,null);
    assert.ok(await page.getByText('Sol SL',{exact:true}).isVisible());
    await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=> (await window.axe.run(document)).violations),[]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const token=(await context.cookies()).find(cookie=>cookie.name==='cloud_session')!.value;
    await prepareConnectionProof(f.db.pool,owner.accountId,token);
    let approvals=0;await page.route('**/pairing/approve',async route=>{approvals++;const reply=await route.fetch();if(approvals===1)await route.abort('failed');else await route.fulfill({response:reply});});
    await page.getByRole('button',{name:c.pairApprove,exact:true}).click();await page.getByText(c.pairUncertain).waitFor();
    await page.getByRole('button',{name:c.pairApprove,exact:true}).click();await page.getByText(c.pairApproved).waitFor();
    await checkVenue('approved');
    const approved=(await f.db.pool.query('SELECT * FROM pairing_requests')).rows[0];
    assert.equal(approved.cloud_account_id,owner.accountId);assert.equal(approved.result,null);
    assert.equal((await f.db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
    assert.ok(urls.every(url=>!url.includes(requestId)&&!url.includes(code)));
    await page.getByRole('button',{name:c.signout,exact:true}).click();await page.getByText(c.signedOut).waitFor();
    let businessLoads=0;await page.route('**/pairing/businesses',route=>++businessLoads===1?route.fulfill({status:503,json:{error:'unavailable'}}):route.continue());
    await page.getByLabel(c.email).fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(f,page,email,locale);
    await page.getByText(c.unavailable,{exact:true}).waitFor();assert.equal(await page.getByText(c.sessionUnavailable,{exact:true}).count(),0);
    await page.getByRole('button',{name:c.retry,exact:true}).click();
    await page.getByRole('textbox',{name:c.pairCode,exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:c.pairCode,exact:true}).inputValue(),'');
    await page.route('**/pairing/inspect',route=>route.fulfill({status:429,headers:{'retry-after':'60'},json:{error:'rate_limited'}}));
    await page.getByRole('textbox',{name:c.pairCode,exact:true}).fill(code);await page.getByRole('button',{name:c.pairInspect,exact:true}).click();
    await page.getByText(c.limited,{exact:false}).waitFor();
    await page.getByRole('button',{name:c.signout,exact:true}).click();await page.getByText(c.signedOut).waitFor();
    await page.reload();await page.getByRole('heading',{name:c.login,exact:true}).waitFor();
    await page.getByLabel(c.email).fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(f,page,email,locale);
    await page.getByRole('heading', {name: c.connect, exact: true}).waitFor();
    assert.equal(await codeField.inputValue(), '');
    assert.equal(await page.getByText(c.pairMissing).count(), 0);
    await page.goto(`${f.origin}/account`);
    await page.goto(`${f.origin}/connect`);await page.getByText(c.pairMissing).waitFor();
  }finally{await f.close();}
});

test('a linked code checks the venue once after sign-in and leaves approval to the owner', async () => {
  const f = await startPortalFixture();
  try {
    const email = `pair-link-${randomUUID()}@example.test`, password = 'A real café owner password';
    const signup = new SignupStore(f.db.pool, f.db.outbox);
    await signup.request(email);
    const row = (await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='verification'")).rows[0];
    const payload = f.db.outbox.open(row);
    assert.ok('token' in payload);
    await signup.complete(payload.token, {password, organisationName: 'Café Sol', legalBusinessName: 'Sol SL', countryCode: 'ES'});
    const requestId = randomUUID(), code = '01234567', venueName = 'Café Luna';
    await new PairingStore(f.db.pool).start({origin: f.origin, action: 'start', requestId,
      publicKey: generateKeyPairSync('ed25519').publicKey.export({type: 'spki', format: 'der'}).toString('base64url'),
      venueId: '', environment: 'test', code, organisationId: '', legalBusinessId: '', issuedAt: Date.now(), venueName});
    const page = await f.browser.newPage({locale: 'en'});
    page.setDefaultTimeout(5000);
    const c = translations.en;
    const requests: string[] = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`${f.origin}/connect#request=${requestId}&code=${code}`);
    await page.getByRole('heading', {name: c.login, exact: true}).waitFor();
    assert.equal(new URL(page.url()).hash, '');
    assert.deepEqual(await page.evaluate(() => history.state), {pairingRequestId: requestId});
    assert.equal(requests.filter(url => url.endsWith('/pairing/inspect')).length, 0);
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill(password);
    await page.getByRole('button', {name: c.login, exact: true}).click();
    await completeBrowserEmail(f, page, email, 'en');
    await page.getByRole('button', {name: c.pairApprove, exact: true}).waitFor();
    assert.equal(await page.locator('.pairing-details').getByText(venueName, {exact: true}).isVisible(), true);
    assert.equal(requests.filter(url => url.endsWith('/pairing/inspect')).length, 1);
    assert.equal(requests.filter(url => url.endsWith('/pairing/approve')).length, 0);
    assert.equal((await f.db.pool.query('SELECT cloud_account_id FROM pairing_requests WHERE id=$1', [requestId])).rows[0].cloud_account_id, null);
    assert.ok(requests.every(url => !url.includes(requestId) && !url.includes(code)));

    await page.reload();
    await page.getByRole('heading', {name: c.connect, exact: true}).waitFor();
    const codeField = page.getByRole('textbox', {name: c.pairCode, exact: true});
    assert.equal(await codeField.inputValue(), '');
    assert.equal(requests.filter(url => url.endsWith('/pairing/inspect')).length, 1);
    assert.equal(requests.filter(url => url.endsWith('/pairing/approve')).length, 0);
    await codeField.fill(code);
    await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
    await page.locator('.pairing-details').getByText(venueName, {exact: true}).waitFor();
    assert.equal(requests.filter(url => url.endsWith('/pairing/inspect')).length, 2);

    // Replace the address on the occupied entry so the malformed link meets its stored ID.
    await page.evaluate(() => history.replaceState({...history.state, fixtureMarker: true}, '', '/connect#request=bad'));
    await page.reload();
    await page.getByText(c.pairMissing).waitFor();
    assert.deepEqual(await page.evaluate(() => history.state), {fixtureMarker: true});
    assert.equal(new URL(page.url()).hash, '');
    await page.reload();
    await page.getByText(c.pairMissing).waitFor();
  } finally { await f.close(); }
});


for (const locale of ['en', 'es'] as const) test(`${locale} setup pairing returns in the same tab only after fresh passkey sign-in`, async t => {
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const redirectUri = 'https://box.example.test/cloud/pairing/callback';
  const f = await startPortalFixture(undefined, undefined, undefined, undefined, false, undefined, undefined,
    undefined, undefined, {publicKey, redirectUri});
  try {
    const email = `paired-${randomUUID()}@example.test`, password = 'A real café owner password';
    const signup = new SignupStore(f.db.pool, f.db.outbox);
    await signup.request(email);
    const payload = f.db.outbox.open((await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='verification'")).rows[0]);
    assert.ok('token' in payload);
    await signup.complete(payload.token, {password, organisationName: 'Café Sol', legalBusinessName: 'Sol SL', countryCode: 'ES'});
    const context = await f.browser.newContext({locale});
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const authenticator = await addVirtualAuthenticator(context, page);
    t.after(() => authenticator.close());
    const c = translations[locale];
    await page.goto(f.origin + '/login');
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill(password);
    await page.getByRole('button', {name: c.login, exact: true}).click();
    await completeBrowserEmail(f, page, email, locale);
    await page.getByText(c.accountIntro, {exact: true}).waitFor();
    await prepareBrowserActionWindow(f, page);
    await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
    await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
    const earlierSession = await context.cookies();
    await context.clearCookies();

    const store = new SetupPairingStore(f.db.pool);
    const requestId = randomUUID(), state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const base = {origin: f.origin, requestId, publicKey, issuedAt: Date.now()};
    const start = await store.start({...base, action: 'start', args: [redirectUri, state, challenge]});
    await page.goto(start.authorizationUrl);
    assert.equal(new URL(page.url()).search, '');
    const heading = page.getByRole('heading', {name: locale === 'en' ? 'Connect Waitron' : 'Conectar Waitron', exact: true});
    await heading.waitFor();
    for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({width, height: 812});
      await page.emulateMedia({colorScheme});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({path: new URL(`../dist/setup-pairing-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname});
    }
    await page.route('https://box.example.test/**', route => route.fulfill({contentType: 'text/plain', body: 'Waitron'}));
    const authorizePath = '**/api/account/pairing/authorize';
    await page.route(authorizePath, route => route.fulfill({status: 403, json: {error: 'permission_denied'}}));
    await page.getByRole('button', {name: c.passkeySignIn, exact: true}).click();
    const refusal = page.getByText(c.pairUnavailable, {exact: true});
    await refusal.waitFor();
    const refreshed = page.waitForResponse('**/api/account/session');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await (await refreshed).finished();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.ok(await refusal.isVisible());
    await page.unroute(authorizePath);
    await page.goto(start.authorizationUrl);
    await page.waitForURL('https://box.example.test/cloud/pairing/callback?**');
    assert.equal(context.pages().length, 1);
    const originalReturn = new URL(page.url());
    assert.equal(originalReturn.searchParams.get('state'), state);
    const originalCode = originalReturn.searchParams.get('code');
    assert.ok(originalCode);

    const forwarded = await f.browser.newContext({locale});
    await forwarded.addCookies(earlierSession);
    const otherTab = await forwarded.newPage();
    const denied = otherTab.waitForResponse('**/api/account/pairing/authorize');
    assert.equal((await otherTab.goto(start.authorizationUrl))?.status(), 200);
    assert.equal((await denied).status(), 403);
    await otherTab.getByRole('button', {name: c.passkeySignIn, exact: true}).waitFor();
    assert.equal(otherTab.url(), f.origin + '/login');
    await forwarded.close();

    await f.db.pool.query('UPDATE setup_pairing_attempts SET code_expires_at=clock_timestamp() WHERE id=$1', [requestId]);
    await page.goto(start.authorizationUrl);
    await page.waitForURL('https://box.example.test/cloud/pairing/callback?**');
    const code = new URL(page.url()).searchParams.get('code')!;
    assert.notEqual(code, originalCode);
    const setup = {publicKey, redirectUri};
    const redeemed = await store.redeem({...base, action: 'redeem', args: [code, verifier]}, setup);
    assert.equal(redeemed.state, 'account_bound');
    const finished = await store.complete({...base, action: 'complete',
      args: ['ES', 'Café Luna', ['Calle Luna 8', '', '28001', 'Madrid', ''], 'B12345678', 'Luna SL']}, setup, 'ES');
    assert.equal(finished.state, 'complete');
  } finally { await f.close(); }
});


for (const locale of ['en', 'es'] as const) test(`${locale} verified signup returns to setup after enrollment and fresh passkey sign-in`, async () => {
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const redirectUri = 'https://box.example.test/cloud/pairing/callback';
  const f = await startPortalFixture(undefined, undefined, undefined, undefined, locale === 'es',
    undefined, undefined, undefined, undefined, {publicKey, redirectUri});
  const context = await f.browser.newContext({locale}), page = await context.newPage();
  const authenticator = await addVirtualAuthenticator(context, page);
  page.setDefaultTimeout(5000);
  try {
    const c = translations[locale], email = `setup-signup-${randomUUID()}@example.test`;
    const password = 'A synthetic setup owner password';
    const requestId = randomUUID(), state = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(randomBytes(32)).digest('base64url');
    const store = new SetupPairingStore(f.db.pool);
    const start = await store.start({origin: f.origin, requestId, publicKey, version: 5,
      issuedAt: Date.now(), action: 'start', args: [redirectUri, state, challenge]});
    async function look(step: string) {
      for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
        await page.setViewportSize({width, height: 812});
        await page.emulateMedia({colorScheme});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.evaluate(axe.source);
        assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.map(v => v.id)), []);
        await page.screenshot({fullPage: true, path: new URL(`../dist/setup-signup-${step}-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname});
      }
    }
    const paths: string[] = [];
    page.on('request', request => paths.push(new URL(request.url()).pathname));
    await page.goto(start.authorizationUrl);
    await page.getByRole('link', {name: c.signup, exact: true}).click();
    await page.getByLabel(c.email).fill(email);
    await page.getByRole('button', {name: c.continue, exact: true}).click();
    await page.getByRole('heading', {name: c.checkEmail, exact: true}).waitFor();
    assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 1,
      'signup must keep the way back to the box');
    await look('verify');
    await f.drainMail();
    const mail = await mailFor(email, locale === 'en' ? 'Verify your Waitron Cloud email' : 'Verifica tu correo de Waitron Cloud', f.mailEvidence);
    const verification = mail.match(/http:\/\/[^\s]+\/signup#token=[^\s]+/)?.[0];
    assert.ok(verification);
    const otherTab = await context.newPage();
    await otherTab.goto(verification);
    await otherTab.getByRole('heading', {name: c.completeSignup, exact: true}).waitFor();
    assert.equal(await otherTab.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
    const signupPage = locale === 'en' ? page : otherTab;
    if (signupPage === page) await page.goto(verification);
    await signupPage.getByRole('heading', {name: c.completeSignup, exact: true}).waitFor();
    assert.ok(!new URL(signupPage.url()).hash, 'the verification token must be scrubbed');
    assert.equal(await signupPage.locator('input[name=legalBusinessName]').count(), 0);
    await signupPage.locator('input[name=password]').fill(password);
    if (signupPage === page) await look('complete');
    await signupPage.getByRole('button', {name: c.create, exact: true}).click();
    await signupPage.getByText(c.signupReady, {exact: true}).waitFor();
    await otherTab.close();
    await page.getByRole('link', {name: c.login, exact: true}).click();
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill(password);
    await page.getByRole('button', {name: c.login, exact: true}).click();
    await completeBrowserEmail(f, page, email, locale);
    const enrollment = page.getByRole('heading', {name: c.enrollmentRequiredTitle, exact: true});
    await enrollment.waitFor();
    await page.reload();
    await enrollment.waitFor();
    await page.getByRole('button', {name: c.passkeyAdd, exact: true}).waitFor();
    await look('enrollment');
    await prepareBrowserActionWindow(f, page);
    await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
    await page.getByRole('button', {name: c.passkeySignIn, exact: true}).waitFor();
    assert.equal(paths.filter(path => path === '/api/account/pairing/authorize').length, 0);
    await page.route('https://box.example.test/**', route => route.fulfill({body: 'Waitron'}));
    await page.getByRole('button', {name: c.passkeySignIn, exact: true}).click();
    await page.waitForURL('https://box.example.test/cloud/pairing/callback?**');
    const returned = new URL(page.url()).searchParams;
    assert.equal(returned.get('request_id'), requestId);
    assert.equal(returned.get('state'), state);
    assert.match(returned.get('code') ?? '', /^[A-Za-z0-9_-]{43}$/);
    assert.equal(context.pages().length, 1);
  } finally { await authenticator.close(); await f.close(); }
});


test('signing out during setup returns a cancellation to the box', async () => {
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const redirectUri = 'https://box.example.test/cloud/pairing/callback';
  const f = await startPortalFixture(undefined, undefined, undefined, undefined, false,
    undefined, undefined, undefined, undefined, {publicKey, redirectUri});
  try {
    const c = translations.en, email = `setup-signout-${randomUUID()}@example.test`, password = 'A synthetic setup owner password';
    const signup = new SignupStore(f.db.pool, f.db.outbox);
    await signup.request(email);
    const mail = f.db.outbox.open((await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='verification'")).rows[0]);
    assert.ok('token' in mail);
    await signup.complete(mail.token, {password, organisationName: 'Café Sol', legalBusinessName: 'Café Sol', countryCode: 'ES'});
    const requestId = randomUUID(), state = randomBytes(32).toString('base64url');
    const start = await new SetupPairingStore(f.db.pool).start({origin: f.origin, requestId, publicKey, version: 5,
      issuedAt: Date.now(), action: 'start', args: [redirectUri, state, randomBytes(32).toString('base64url')]});
    const page = await f.browser.newPage({locale: 'en'});
    page.setDefaultTimeout(5000);
    await page.route('https://box.example.test/**', route => route.fulfill({body: 'Waitron'}));
    await page.goto(start.authorizationUrl);
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill(password);
    await page.getByRole('button', {name: c.login, exact: true}).click();
    await completeBrowserEmail(f, page, email);
    await page.route('**/api/account/pairing/cancel',
      route => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}), {times: 1});
    await page.getByRole('button', {name: c.signout, exact: true}).click();
    await page.getByText(c.signedOut, {exact: true}).waitFor();
    assert.equal((await page.context().cookies()).some(cookie => cookie.name === 'cloud_session'), false);
    await page.getByRole('button', {name: c.pairSetupBack, exact: true}).click();
    await page.waitForURL(redirectUri + '?**');
    const returned = new URL(page.url()).searchParams;
    assert.equal(returned.get('request_id'), requestId);
    assert.equal(returned.get('error'), 'access_denied');
  } finally { await f.close(); }
});
