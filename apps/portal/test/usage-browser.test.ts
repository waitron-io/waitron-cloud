import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import axe from 'axe-core';
import {RegistrationStore,SignupStore} from '@waitron-cloud/registration';
import {completeBrowserEmail,startPortalFixture} from './fixtures.ts';
import {translations} from '../src/locale.ts';

for(const locale of ['en','es'] as const)test(`${locale} Venues neither reads nor displays usage across business changes`,async()=>{
 const f=await startPortalFixture();
 try{
  const email=`usage-${locale}@example.test`,password='A long enough owner password',signup=new SignupStore(f.db.pool,f.db.outbox);
  await signup.request(email);const mail=f.db.outbox.open((await f.db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
  const owner=await signup.complete(mail.token,{password,organisationName:'Café Sol',legalBusinessName:'Sol SL',countryCode:'ES'});
  const registrations=new RegistrationStore(f.db.pool);
  const install=async(organisationId:string,legalBusinessId:string)=>{
   const binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId,legalBusinessId};
   await registrations.start(binding);await registrations.approveCloud(binding,owner.accountId);await registrations.approveLocal(binding,randomUUID());return registrations.complete(binding);
  };
  const sol=await install(owner.organisationId,owner.legalBusinessId),otherOrganisation=randomUUID(),otherBusiness=randomUUID();
  await f.db.pool.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[otherOrganisation,'Zaragoza']);
  await f.db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Luna SL','ES')",[otherBusiness,otherOrganisation]);
  await f.db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[owner.accountId,otherOrganisation]);
  const luna=await install(otherOrganisation,otherBusiness);
  const context=await f.browser.newContext({locale,colorScheme:locale==='en'?'light':'dark',viewport:{width:390,height:844}}),page=await context.newPage();page.setDefaultTimeout(5000);const c=translations[locale];
  const reads:string[]=[];
  page.on('request',request=>{if(new URL(request.url()).pathname==='/api/account/usage/read')reads.push(request.url());});
  await page.goto(f.origin+'/login');await page.getByLabel(c.email).fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(f,page,email,locale);
  await page.waitForURL(f.origin+'/account');await page.goto(f.origin+'/account/venues');
  const checkNoUsage=async()=>{
   await page.waitForLoadState('networkidle');
   assert.deepEqual(reads,[]);
   assert.equal(await page.getByRole('heading',{name:locale==='en'?'Measured Cloud usage':'Uso medido de Cloud',exact:true}).count(),0);
   assert.equal(await page.getByRole('button',{name:locale==='en'?'Refresh measured usage':'Actualizar uso medido',exact:true}).count(),0);
  };
  await page.locator('main a[href$="/'+sol.venueId+'"]').waitFor();
  await checkNoUsage();
  for(const venue of [sol.venueId,luna.venueId]){
   await page.locator('main a[href$="/'+venue+'"]').click();
   await page.waitForURL(f.origin+'/account/venues/'+venue);
   await checkNoUsage();
   await page.goBack();
   await page.waitForURL(f.origin+'/account/venues');
  }
  await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run(document)).violations),[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:new URL(`../dist/usage-${locale}-phone.png`,import.meta.url).pathname,fullPage:true});
  await page.setViewportSize({width:1280,height:900});await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run(document)).violations),[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:new URL(`../dist/usage-${locale}-desktop.png`,import.meta.url).pathname,fullPage:true});
 }finally{await f.close();}
});
