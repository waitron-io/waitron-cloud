import {openAccountSettings} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {createSession} from '@waitron-cloud/identity';
import {RegistrationStore,transaction} from '@waitron-cloud/registration';
import axe from 'axe-core';
import {completeBrowserEmail,startPortalFixture} from './fixtures.ts';
import {setGuestMenuBlocked} from '../../../packages/remote-access/src/guest-menu.ts';
import {guestMenuFixture,startGuestMenuTrial} from '../../../packages/remote-access/test/fixtures/guest-menu.ts';
import {translations} from '../src/locale.ts';

for(const locale of ['en','es'] as const)for(const colorScheme of ['light','dark'] as const)for(const width of [390,1280])test(`guest sharing ${locale} ${colorScheme} ${width}`,async()=>{
 const portal=await startPortalFixture(undefined,undefined,undefined,undefined,false,true);
 try{
  const f=await guestMenuFixture(portal.db);
  await startGuestMenuTrial(portal.db.pool,{...f.owner,venueId:f.venueId});
  const page=await portal.browser.newPage({locale,colorScheme,viewport:{width,height:900}});page.setDefaultTimeout(5000);
  const c=translations[locale];await page.goto(portal.origin+'/login');await page.getByLabel(c.email).fill(f.email);await page.locator('input[name=password]').fill(f.password);
  await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(portal,page,f.email,locale);
  await openAccountSettings(page, c);
  await page.goto(portal.origin+'/account/venues/'+f.venueId+'/remote-access');
  const region=page.getByRole('region',{name:locale==='en'?'Guest menu':'Carta para clientes',exact:true});
  await page.locator('.remote-setup [role=status]:visible').first().waitFor();
  await page.locator('[id^=guest-menu-status-]').waitFor({state:'attached'});
  assert.equal(await region.count(),0);
  assert.equal(await region.getByRole('link').count(),0);
  await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>await window.axe.run(document))).violations,[]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:new URL(`../dist/guest-${locale}-${colorScheme}-${width}-allowed.png`,import.meta.url).pathname});
  assert.equal(await region.getByRole('button').count(),0);
  await transaction(portal.db.pool,client=>setGuestMenuBlocked(client,f.venueId,true));
  await page.reload();
  const enable=region.getByRole('button',{name:locale==='en'?'Share again':'Volver a compartir',exact:true});await enable.waitFor();
  await region.screenshot({path:new URL(`../dist/guest-${locale}-${colorScheme}-${width}-blocked.png`,import.meta.url).pathname});
  await page.reload();await page.getByRole('heading',{level:1,name:c.remoteAccess,exact:true}).waitFor();await enable.waitFor();await enable.click();
  const off=page.getByText(c.guestMenuAllowed,{exact:true});
  await off.waitFor();
  assert.equal(await off.evaluate(element=>element===document.activeElement),true);
  assert.equal(await page.getByRole('button',{name:locale==='en'?'Close details':'Cerrar detalles',exact:true}).count(),0);
  await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.installationId]);
  const refresh=page.getByRole('button',{name:c.refreshStatus,exact:true});
  await refresh.click();
  await page.getByText(c.accessStopped,{exact:true}).waitFor();
  await page.locator('.remote-setup input').first().waitFor({state:'detached'});
  assert.equal(await page.getByText(c.accessStopped,{exact:true}).count(),1);
  assert.equal(await page.getByText(c.remoteRevoked,{exact:true}).count(),0,'the page says once that Cloud access stopped');
  assert.equal(await page.locator('.remote-setup input').count(),0);
  assert.equal(await page.getByRole('button',{name:c.remoteSetup,exact:true}).count(),0);
  await page.locator('.installation').screenshot({path:new URL(`../dist/guest-${locale}-${colorScheme}-${width}-revoked-entry.png`,import.meta.url).pathname});
  assert.equal(await region.getByRole('button').count(),0);
  await transaction(portal.db.pool,client=>setGuestMenuBlocked(client,f.venueId,true));
  await refresh.click();
  await enable.waitFor();
  await region.getByText(locale==='en'?'Menu sharing stopped':'Carta sin compartir',{exact:true}).waitFor();
  await page.reload();
  await page.getByText(c.accessStopped,{exact:true}).waitFor();
  await enable.waitFor();
 }finally{await portal.close();}
});

for(const locale of ['en','es'] as const)for(const colorScheme of ['light','dark'] as const)for(const width of [390,1280])test(`guest menu trial guidance ${locale} ${colorScheme} ${width}`,async()=>{
 const accountId=randomUUID(),orgId=randomUUID(),businessId=randomUUID();
 const portal=await startPortalFixture(undefined,undefined,undefined,undefined,false,true,undefined,{accountIds:[accountId]});
 try{
  const session=await transaction(portal.db.pool,async client=>{
   await client.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);
   await client.query('INSERT INTO cloud_credentials(account_id,email,email_verified_at) VALUES($1,$2,clock_timestamp())',[accountId,accountId+'@example.test']);
   await client.query('INSERT INTO organisations(id) VALUES($1)',[orgId]);
   await client.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[businessId,orgId]);
   await client.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[accountId,orgId]);
   return createSession(client,accountId);
  });
  const registration=new RegistrationStore(portal.db.pool),binding={operationId:randomUUID(),installationKey:'synthetic-key',venueId:'',environment:'test',organisationId:orgId,legalBusinessId:businessId} as const;
  await registration.start(binding);await registration.approveCloud(binding,accountId);await registration.approveLocal(binding,randomUUID());
  const {venueId}=await registration.complete(binding);
  await portal.db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",
   ['00000000-0000-4000-8000-000000000001',orgId,businessId]);
  const context=await portal.browser.newContext({locale,colorScheme,viewport:{width,height:900}});
  await context.addCookies([{name:'cloud_session',value:session.token,url:portal.origin,httpOnly:true},{name:'cloud_csrf',value:session.csrfToken,url:portal.origin}]);
  const page=await context.newPage();page.setDefaultTimeout(5000);
  const c=translations[locale];
  await page.goto(portal.origin+'/account/venues/'+venueId+'/remote-access');
  const region=page.getByRole('region',{name:c.guestMenuTitle,exact:true});
  await region.getByRole('status').getByText(locale==='en'?'Guest menus come with the Connected plan.':'El plan Connected incluye las cartas para clientes.',{exact:true}).waitFor();
  assert.equal(await region.locator('a[href*="/m/"]').count(),0);
  assert.equal(await region.getByRole('button',{name:c.guestMenuEnable,exact:true}).count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await region.screenshot({path:new URL(`../dist/guest-${locale}-${colorScheme}-${width}-trial.png`,import.meta.url).pathname});
  await region.getByRole('button',{name:c.billingStart,exact:true}).click();
  await page.getByRole('button',{name:locale==='en'?'Start free trial':'Iniciar periodo gratuito',exact:true}).waitFor();
  assert.equal(await page.getByLabel(c.billingVenue,{exact:true}).inputValue(),venueId);
 }finally{await portal.close();}
});

for (const locale of ['en','es'] as const) for (const colorScheme of ['light','dark'] as const) for (const width of [390,1280]) {
 test(`live guest menu block ${locale} ${colorScheme} ${width}`,async()=>{
  const portal=await startPortalFixture(undefined,undefined,undefined,undefined,false,true);
  try{
   const f=await guestMenuFixture(portal.db);
   await startGuestMenuTrial(portal.db.pool,{...f.owner,venueId:f.venueId});
   const page=await portal.browser.newPage({locale,colorScheme,viewport:{width,height:900}});page.setDefaultTimeout(5000);
   const c=translations[locale];
   await page.goto(portal.origin+'/login');
   await page.getByLabel(c.email).fill(f.email);
   await page.locator('input[name=password]').fill(f.password);
   await page.getByRole('button',{name:c.login,exact:true}).click();
   await completeBrowserEmail(portal,page,f.email,locale);
   await openAccountSettings(page, c);
   await page.goto(portal.origin+'/account/venues/'+f.venueId+'/remote-access');
   const menu=page.getByRole('region',{name:c.guestMenuTitle,exact:true});
   await page.locator('[id^=guest-menu-status-]').waitFor({state:'attached'});
   assert.equal(await menu.count(),0);
   assert.equal(await menu.getByRole('link').count(),0);
   assert.equal(await menu.getByRole('button').count(),0);
   await transaction(portal.db.pool,client=>setGuestMenuBlocked(client,f.venueId,true));
   await page.reload();
   const allow=menu.getByRole('button',{name:c.guestMenuEnable,exact:true});
   await allow.waitFor();
   await menu.screenshot({path:new URL(`../dist/live-guest-${locale}-${colorScheme}-${width}.png`,import.meta.url).pathname});
   await allow.focus();
   await allow.press('Enter');
   await allow.waitFor({state:'detached'});
   await page.getByText(c.guestMenuAllowed,{exact:true}).waitFor();
   await page.evaluate(axe.source);
   assert.deepEqual((await page.evaluate(async()=>await window.axe.run(document))).violations,[]);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await portal.close();}
 });
}
