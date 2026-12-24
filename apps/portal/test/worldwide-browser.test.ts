import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright';
import {worldwideDatabase, consolePort} from '../../../packages/account-http/test/worldwide-fixture.ts';
import {ConsoleAuth, initializeConsole} from '../../../packages/account-http/src/worldwide/auth.ts';
import {startConsole, loadConsoleAssets} from '../../../packages/account-http/src/worldwide/server-cli.ts';
import {CountryReadiness} from '../../../packages/account-http/src/worldwide/countries.ts';
import {addVirtualAuthenticator} from './fixtures.ts';
test('admin enrols and signs in with a real passkey, reads readiness, and signs out',async t => {
  const db = await worldwideDatabase(); t.after(() => db.close()); await initializeConsole(db.pool);
  const port = await consolePort(); const origin = `http://localhost:${port}`;
  const auth = new ConsoleAuth(db.pool,origin); const secret = await auth.admin('create','Console admin');
  const sent: unknown[] = [];
  const options = {auth,countries:new CountryReadiness({ES:'https://es.example.test'},async () => new Response('{"status":"ready"}')),
    rateKey:randomBytes(32).toString('hex'),port,assets:await loadConsoleAssets(new URL('../dist',import.meta.url).pathname),
    async dispatchRelease(release: unknown) {
      sent.push(release);
      return 'https://github.com/waitron-io/waitron-cloud/actions/runs/123';
    },
  };
  const running = await startConsole(options);
  t.after(() => running.close()); const browser = await chromium.launch({headless:true}); t.after(() => browser.close());
  const context = await browser.newContext(); const page = await context.newPage();
  const authenticator = await addVirtualAuthenticator(context,page); t.after(() => authenticator.close());
  async function visuals(screen: string) {
    if (!process.env.CONSOLE_VISUAL_DIR) return;
    for (const language of ['en','es']) for (const theme of ['light','dark'] as const) for (const width of [390,1280]) {
      await page.getByRole('combobox',{name:/^(Language|Idioma)$/}).selectOption(language); await page.emulateMedia({colorScheme:theme}); await page.setViewportSize({width,height:900});
      await page.screenshot({path:`${process.env.CONSOLE_VISUAL_DIR}/${screen}-${language}-${theme}-${width}.png`,fullPage:true});
    }
    await page.getByRole('combobox',{name:/^(Language|Idioma)$/}).selectOption('en');
  }
  await page.goto(origin); assert.equal(await page.getByRole('heading',{name:'Admin sign-in',exact:true}).count(),1);
  const deploy = page.getByRole('button',{name:'Start deployment',exact:true});
  assert.equal(await deploy.count(),0);
  await page.getByRole('combobox',{name:'Language'}).selectOption('es');
  assert.doesNotMatch(await page.locator('main').innerText(), /\bpasskeys?\b/i);
  await page.getByRole('combobox',{name:'Idioma'}).selectOption('en');
  await visuals("signin");
  await page.getByLabel('Enrolment secret',{exact:true}).fill(secret!);
  await page.getByLabel('Enrolment secret',{exact:true}).press('Enter');
  await page.getByRole('heading',{name:'Country readiness',exact:true}).waitFor({timeout:5000});
  assert.match(await page.locator('main').innerText(),/Spain[\s\S]*Ready/);
  await visuals("health");
  assert.equal(await deploy.count(),1);
  await page.getByLabel('Country',{exact:true}).selectOption('es');
  const releaseSha = 'a'.repeat(40);
  await page.getByLabel('Release commit SHA',{exact:true}).fill(releaseSha);
  let submitKeepsFocus = false;
  await page.route('**/api/console/deploy', async route => {
    submitKeepsFocus = await deploy.evaluate(button => button === document.activeElement);
    await route.fulfill({status:429,json:{error:'rate_limited'}});
  }, {times:1});
  await deploy.focus();
  await deploy.press('Space');
  const refusal = page.getByRole('form',{name:'Start deployment'}).getByRole('alert');
  await refusal.waitFor({timeout:5000});
  assert.deepEqual([submitKeepsFocus,await refusal.innerText()],[true,'Deployment request refused.']);
  assert.ok(await deploy.evaluate(button => button === document.activeElement));
  await visuals('deployment-refused');
  await page.getByLabel('Release commit SHA',{exact:true}).press('Enter');
  const status = page.getByRole('status');
  const run = status.getByRole('link',{name:'View GitHub run'});
  await run.waitFor({timeout:5000});
  assert.match(await status.innerText(),/Request sent/);
  assert.equal(await run.getAttribute('href'),'https://github.com/waitron-io/waitron-cloud/actions/runs/123');
  assert.deepEqual(sent,[{country:'es',release_sha:releaseSha}]);
  await visuals('deployment-sent');
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await page.getByRole('heading',{name:'Admin sign-in',exact:true}).waitFor();
  await page.getByRole('button',{name:'Sign in with passkey',exact:true}).click();
  await page.getByRole('heading',{name:'Country readiness',exact:true}).waitFor({timeout:5000});
  assert.equal((await db.pool.query('SELECT count(*) FROM console_passkeys')).rows[0].count,'1');
  await page.reload(); await page.getByRole('heading',{name:'Country readiness',exact:true}).waitFor({timeout:5000});
});
