import {openAccountSettings} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import axe from 'axe-core';
import type {Page} from 'playwright';
import {RegistrationStore,SignupStore} from '@waitron-cloud/registration';
import {RemoteAccessStore} from '../../../packages/remote-access/src/placement.ts';
import {completeBrowserEmail,prepareBrowserActionWindow,startPortalFixture} from './fixtures.ts';
import {translations} from '../src/locale.ts';
for(const {locale,replyDelayMs} of [{locale:'en',replyDelayMs:0},{locale:'es',replyDelayMs:0},{locale:'en',replyDelayMs:4500}] as const)test(`${locale} owner changes remote DNS at phone width and reconciles a lost reply${replyDelayMs?' after delayed fault injection':''}`,async t=>{
 let page:Page|undefined;const started=Date.now();const events:unknown[]=[];
 const record=(event:unknown)=>{if(events.length<60)events.push({afterMs:Date.now()-started,event});};
 let assigned='';const f=await startPortalFixture(undefined,async name=>name==='staff.cafe.example'?[assigned]:[]);try{
  const email='remote@example.test',password='A long enough owner password',signup=new SignupStore(f.db.pool,f.db.outbox);await signup.request(email);const mail=f.db.outbox.open((await f.db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
  const owner=await signup.complete(mail.token,{password,organisationName:'Café Sol',legalBusinessName:'Sol SL',countryCode:'ES'}),r=new RegistrationStore(f.db.pool),b={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};await r.start(b);await r.approveCloud(b,owner.accountId);await r.approveLocal(b,randomUUID());const v=await r.complete(b);
  const store=new RemoteAccessStore(f.db.pool),cell={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'local.example.test',subnet:7,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.example.test:51820'};await store.createCell(cell);assigned=(await store.provision(v.installationId,cell.id,randomBytes(32).toString('base64'))).staffHostname;
  const context=await f.browser.newContext({locale,viewport:{width:375,height:812},colorScheme:locale==='en'?'light':'dark'});page=await context.newPage();page.setDefaultTimeout(4000);const c=translations[locale];
  page.on('request',request=>{const path=new URL(request.url()).pathname;if(path.startsWith('/api/account/remote-access/'))record({request:path});});
  page.on('response',response=>{const path=new URL(response.url()).pathname;if(path.startsWith('/api/account/remote-access/'))record({response:path,status:response.status()});});
  page.on('requestfailed',request=>{const path=new URL(request.url()).pathname;if(path.startsWith('/api/account/remote-access/'))record({failed:path,error:request.failure()?.errorText});});
  page.on('pageerror',error=>record({pageError:error.name}));
  await page.goto(f.origin+'/login');await page.getByLabel(c.email).fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(f,page,email,locale);
  await openAccountSettings(page, c);
  await page.goto(f.origin+'/account/venues/'+v.venueId+'/remote-access');
  await prepareBrowserActionWindow(f,context,owner.accountId);
  const section=page.getByRole('region',{name:locale==='en'?'Remote access':'Acceso remoto',exact:true});await section.waitFor();
  const openDomain=section.getByRole('button',{name:c.remoteCustom,exact:true});
  await openDomain.click();
  const dialog=page.locator('wt-modal.action-window');
  const input=page.getByRole('textbox',{name:locale==='en'?'Address on your domain':'Dirección en tu dominio',exact:true});await input.fill('staff.cafe.example');
  await page.getByRole('button',{name:locale==='en'?'Continue':'Continuar',exact:true}).click();await dialog.locator('dd span').filter({hasText:/^staff\.cafe\.example$/}).waitFor();
  assert.equal(await dialog.getByText('CNAME',{exact:true}).count(),1);
  await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run(document)).violations),[]);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(!replyDelayMs){
   for(const width of [390,1280])for(const colorScheme of ['light','dark'] as const){
    await page.setViewportSize({width,height:812});await page.emulateMedia({colorScheme});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:new URL(`../dist/remote-${locale}-${colorScheme}-${width}.png`,import.meta.url).pathname,fullPage:true});
   }
   await page.setViewportSize({width:375,height:812});await page.emulateMedia({colorScheme:locale==='en'?'light':'dark'});
  }
  if(!replyDelayMs){
   const question=dialog.filter({has:page.locator('.remote-confirmation')});
   const cancel=question.getByRole('button',{name:c.connectAppBack,exact:true});
   assert.equal(await question.locator('wt-button[slot=cancel]').evaluate(el=>{
    const range=document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
   }),1,'Back fits on one line');
   await cancel.click();
   await question.waitFor({state:'detached'});
   assert.equal(await input.inputValue(),'staff.cafe.example');
   const review=dialog.getByRole('button',{name:c.remoteReview,exact:true});
   assert(await input.evaluate(button=>button.matches(':focus')));
   await review.click();
   await question.locator('.remote-confirmation').waitFor();
   assert.equal((await page.requests()).filter(request=>request.url().endsWith('/remote-access/apply')).length,0);
  }
  const confirm=page.getByRole('button',{name:locale==='en'?'Check and use':'Comprobar y usar',exact:true});await confirm.click();await section.getByText(locale==='en'?'Address saved. It will work when setup is finished.':'Dirección guardada. Funcionará cuando termine la configuración.',{exact:true}).waitFor();
  assert.equal((await f.db.pool.query("SELECT hostname FROM remote_hostnames WHERE venue_id=$1 AND kind='staff'",[v.venueId])).rows[0].hostname,'staff.cafe.example');
  await section.locator('.remote-setup > [role=status] > p').first().waitFor();
  assert.equal(await input.count(),0);
  await section.getByRole('button',{name:c.addressStop.replace('{a}','staff.cafe.example'),exact:true}).click();
  const goBack=dialog.getByRole('button',{name:c.addressStopConfirm,exact:true});
  // The UI deadline starts after the fixture drops the committed reply, not while it is still forwarding it.
  let finishInjection!:(status:number)=>void;
  const injectedStatus=new Promise<number>(resolve=>{finishInjection=resolve;});
  // Keep interception active through the status read that starts as soon as apply rejects.
  await page.route('**/api/account/remote-access/apply',async route=>{
   try{
    record('lost-reply fetch started');const response=await route.fetch();record({lostReplyStatus:response.status()});
    if(replyDelayMs)await delay(replyDelayMs);
    await route.abort('failed');record('lost-reply aborted');finishInjection(response.status());
   }catch(error){record({injectionError:error instanceof Error?error.name:'unknown'});finishInjection(0);}
  });
  const injectionTimeout=setTimeout(()=>{record('lost-reply injection timed out');finishInjection(0);},30_000);
  try{await goBack.click();assert.equal(await injectedStatus,200,'the lost reply must follow a successful committed apply');}
  finally{clearTimeout(injectionTimeout);}
  await section.getByText(locale==='en'?'Address saved. It will work when setup is finished.':'Dirección guardada. Funcionará cuando termine la configuración.',{exact:true}).waitFor();
  await page.unroute('**/api/account/remote-access/apply');
  await openDomain.click();
  assert.equal(await input.inputValue(),'');
  await dialog.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  assert.equal((await f.db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'2');
  // Refresh reads the list as well. The list from before the change keeps the page open, so the refused settings show.
  const listed=await page.evaluate(async()=>(await fetch('/api/account/installations')).text());
  await page.route('**/api/account/installations',route=>route.fulfill({contentType:'application/json',body:listed}));
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false');await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();await section.getByRole('alert').waitFor();
  assert.equal(await openDomain.count(),0);assert.equal(await input.count(),0);
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=true');await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await openDomain.click();await input.waitFor();
  await dialog.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  await page.unroute('**/api/account/installations');
  await f.db.pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[v.installationId]);
  await f.db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='remote_access'",[v.installationId]);
  await f.db.pool.query("INSERT INTO installation_observations(installation_id,service,revision,health,observed_at) SELECT id,'remote_access',configuration_revision,'healthy',clock_timestamp() FROM installations WHERE id=$1",[v.installationId]);
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();await section.getByRole('link',{name:assigned,exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('.remote-setup a').length===0);await section.getByRole('status').getByText(c.remoteUnknown,{exact:true}).waitFor();
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false');await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();await section.waitFor({state:'detached'});assert.equal(new URL(page.url()).pathname,'/account/venues/'+v.venueId);
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=true');await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await page.locator('main a[href$="/remote-access"]').click();
  await openDomain.click();await input.waitFor();assert.equal(await page.getByRole('button',{name:c.remoteSetup,exact:true}).count(),0);

 }catch(error){
  // Keep the request sequence and current screen when a browser wait fails; omit cookies and bodies.
  t.diagnostic(JSON.stringify({locale,replyDelayMs,events,screen:await page?.locator('.remote-setup').textContent({timeout:1000}).catch(()=>null)}));
  throw error;
 }finally{await f.close();}
});
