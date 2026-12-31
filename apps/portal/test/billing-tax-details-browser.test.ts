import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {mkdir} from 'node:fs/promises';
import axe from 'axe-core';
import {createSession} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import {startPortalFixture} from './fixtures.ts';
import {translations} from '../src/locale.ts';

const cases=(['en','es'] as const).flatMap(locale=>(['light','dark'] as const).flatMap(theme=>[390,1280].map(width=>({locale,theme,width,accountId:randomUUID(),organisationId:randomUUID(),businessId:randomUUID(),venueId:randomUUID()}))));
for(const item of cases)test(item.locale+' '+item.theme+' '+item.width+': only paid plans can edit and reload tax details through the account API',async()=>{
 const {locale,theme,width,accountId,businessId}=item,c=translations[locale];
 const fixture=await startPortalFixture(undefined,undefined,undefined,undefined,false,undefined,undefined,{accountIds:[accountId]});
 let context:Awaited<ReturnType<typeof fixture.browser.newContext>>|undefined;
 try{
  const session=await transaction(fixture.db.pool,async client=>{
   await client.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);
   await client.query('INSERT INTO cloud_credentials(account_id,email,email_verified_at) VALUES($1,$2,clock_timestamp())',[accountId,'tax-'+accountId+'@example.test']);
   await client.query('INSERT INTO organisations(id) VALUES($1)',[item.organisationId]);
   await client.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[businessId,item.organisationId]);
   await client.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[accountId,item.organisationId]);
   await client.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[item.venueId,item.organisationId,businessId]);
   return createSession(client,accountId);
  });
  context=await fixture.browser.newContext({locale,colorScheme:theme,viewport:{width,height:1000}});
  await context.addCookies([{name:'cloud_session',value:session.token,url:fixture.origin,httpOnly:true},{name:'cloud_csrf',value:session.csrfToken,url:fixture.origin}]);
  const page=await context.newPage();page.setDefaultTimeout(5000);
  const read=page.waitForResponse('**/api/account/billing/read');
  await page.goto(fixture.origin+'/account/billing');
  const [venue]=(await (await read).json()).venues;
  assert.deepEqual(venue.taxProfile,{legalName:null,address:null,taxNumber:null});
  await page.getByRole('button',{name:c.billingBegin,exact:true}).waitFor();
  assert.equal(await page.getByRole('form',{name:c.billingTaxTitle,exact:true}).count(),0);
  assert.equal(await page.getByRole('textbox',{name:c.billingTaxNumber,exact:true}).count(),0);
  // Supply the paid state only. The account server still validates, saves and reads the fields.
  await page.route(/\/billing\/(read|tax\/save)$/,async route=>{
   const response=await route.fetch();
   if(!response.ok())return route.fulfill({response});
   const json=await response.json();
   Object.assign(json.venues[0],{level:'connected',canStartTrial:false,planChosen:true,paymentMethods:{selected:'card',setup:null}});
   await route.fulfill({response,json});
  });
  const expand=async()=>page.getByRole('button',{name:new RegExp(c.billingTaxTitle)}).click();
  await page.reload();await expand();
  const cards=await page.locator('main wt-card').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect()));
  assert.ok(cards[1]!.top>cards[0]!.bottom,'the two cards have a visible gap');
  const form=page.getByRole('form',{name:c.billingTaxTitle,exact:true}),name=form.getByRole('textbox',{name:c.billingTaxName,exact:true}),address=form.getByRole('textbox',{name:c.billingTaxAddress,exact:true}),number=form.getByRole('textbox',{name:c.billingTaxNumber,exact:true});
  await form.waitFor().catch(async error=>{console.error(JSON.stringify({case:{locale,theme,width},trace:fixture.trace.slice(-20),body:await page.locator('body').innerText()}));throw error;});assert.equal(await name.getAttribute('aria-invalid'),'false');
  await name.fill('Draft');await name.fill('');await address.fill('One street');
  await form.getByRole('button',{name:c.billingTaxSave,exact:true}).click();
  assert.equal(await name.getAttribute('aria-invalid'),'true');
  assert.equal(await name.evaluate(element=>element.getRootNode() instanceof ShadowRoot&&(element.getRootNode() as ShadowRoot).activeElement===element),true);
  assert.equal(await form.getByText(c.billingTaxFieldInvalid.replace("{limit}","200"),{exact:true}).count(),0);
  assert.equal((await fixture.db.pool.query('SELECT name FROM legal_businesses WHERE id=$1',[businessId])).rows[0].name,null);
  if(process.env.BILLING_TAX_RECEIPT_DIR){await mkdir(process.env.BILLING_TAX_RECEIPT_DIR,{recursive:true});await page.screenshot({animations:'disabled',fullPage:true,path:process.env.BILLING_TAX_RECEIPT_DIR+'/refused-'+locale+'-'+theme+'-'+width+'.png'});}
  assert.equal(await number.getAttribute('aria-invalid'),'true');
  const save=form.getByRole('button',{name:c.billingTaxSave,exact:true});
  assert.ok(await save.isDisabled());
  await name.fill('Synthetic café');assert.ok(await save.isDisabled());await address.fill('Synthetic street 1');await number.fill('B12345674');
  await number.fill('12345678A');await number.press('Enter');
  await form.getByText(locale==='en'?'This tax number is not valid.':'Este número fiscal no es válido.',{exact:true}).waitFor();
  assert.equal(await number.getAttribute('aria-invalid'),'true');
  assert.ok(await number.evaluate(element=>element.matches(':focus')));
  assert.equal(await address.inputValue(),'Synthetic street 1');
  if(process.env.BILLING_TAX_RECEIPT_DIR)await page.screenshot({animations:'disabled',fullPage:true,path:process.env.BILLING_TAX_RECEIPT_DIR+'/number-'+locale+'-'+theme+'-'+width+'.png'});
  await number.fill('B12345674');
  const savePath=fixture.origin+'/api/account/billing/tax/save';
  await page.route(savePath,route=>route.fulfill({status:409,json:{error:'duplicate_tax_number'}}),{times:1});
  await save.click();
  const duplicate=form.getByRole('alert');
  await duplicate.waitFor();
  assert.equal((await duplicate.innerText()).trim(),locale==='en'?'Another business in your account already uses this tax ID.':'Otro negocio de tu cuenta ya usa este NIF.');
  assert.equal(await number.inputValue(),'B12345674');
  await page.route(savePath,route=>route.continue({postData:'{"venueId":'}),{times:1});
  await form.getByRole('button',{name:c.billingTaxSave,exact:true}).click();
  await page.getByRole('alert').filter({hasText:/could not read the request|no se ha podido leer la solicitud/i}).waitFor();
  const refusal=form.locator('wt-form-actions').filter({has:page.locator('#billing-tax-save')}).getByRole('alert');
  assert.equal(await refusal.count(),1,'a refused tax save appears beside Save');
  assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
  if(process.env.BILLING_TAX_RECEIPT_DIR)await page.screenshot({animations:'disabled',fullPage:true,path:process.env.BILLING_TAX_RECEIPT_DIR+'/save-'+locale+'-'+theme+'-'+width+'.png'});
  assert.equal(await form.locator('[aria-invalid="true"]').count(),0);
  assert.equal(await name.inputValue(),'Synthetic café');
  assert.equal(await address.inputValue(),'Synthetic street 1');
  assert.equal(await number.inputValue(),'B12345674');
  await form.getByRole('button',{name:c.billingTaxSave,exact:true}).focus();await page.keyboard.press('Enter');
  await form.getByRole('status').filter({hasText:c.billingTaxSaved}).waitFor();
  assert.deepEqual((await fixture.db.pool.query('SELECT name,billing_address,tax_number,country_code FROM legal_businesses WHERE id=$1',[businessId])).rows,[{name:'Synthetic café',billing_address:'Synthetic street 1',tax_number:'B12345674',country_code:'ES'}]);
  await page.reload();await expand();await form.waitFor();assert.equal(await name.inputValue(),'Synthetic café');assert.equal(await address.inputValue(),'Synthetic street 1');assert.equal(await number.inputValue(),'B12345674');
  await number.fill('12345678Z');await number.press('Enter');
  await form.getByRole('status').filter({hasText:c.billingTaxSaved}).waitFor();
  assert.equal((await fixture.db.pool.query('SELECT tax_number FROM legal_businesses WHERE id=$1',[businessId])).rows[0].tax_number,'12345678Z');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>(await (window as any).axe.run(document)).violations)).map((value:any)=>({id:value.id,nodes:value.nodes.map((node:any)=>node.target)})),[]);
  await form.evaluate(element=>element.scrollIntoView({block:'center'}));
  if(process.env.BILLING_TAX_RECEIPT_DIR){await mkdir(process.env.BILLING_TAX_RECEIPT_DIR,{recursive:true});await page.screenshot({animations:'disabled',fullPage:true,path:process.env.BILLING_TAX_RECEIPT_DIR+'/'+locale+'-'+theme+'-'+width+'.png'});}
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));assert.equal(await form.count(),0);
 }finally{await context?.close();await fixture.close();}
});
