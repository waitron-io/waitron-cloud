import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,type Page} from 'playwright';
import {translations} from '../src/locale.ts';
const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
const bundle=await build({stdin:{contents:`import {applyTokens} from '@waitron-io/ui-core/tokens';import {PortalApp} from './src/app.ts';applyTokens(document.body);window.app=new PortalApp(document.querySelector('#portal'));`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
async function fixture(page:Page,ordinary=false){
 await page.route('https://portal.test/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0]!.text});
  if(path==='/app.css')return route.fulfill({contentType:'text/css',body:styles});
  if(path==='/account/billing')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="portal" class="portal"></div><script src="/app.js"></script>'});
  if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
  if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
  if(path.endsWith('/billing/read'))return route.fulfill({json:{venues:[first,second].map(venueId=>({venueId,level:'connected',trial:null,canStartTrial:false,...ordinary?{}:{planChosen:true,paymentMethods:{selected:'direct_debit',setup:{kind:'card',state:'pending'}}}}))}});
  return route.fulfill({status:503,headers:{'retry-after':'1'},json:{error:'temporarily_unavailable'}});
 });
}
for(const ordinary of [true,false])test((ordinary?'ordinary billing discovery':'a saved debit and pending card')+' neither shows payment controls nor downloads a provider script',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(5000);
 await fixture(page,ordinary);
 const requests:string[]=[];
 page.on('request',request=>{if(request.url().endsWith('/billing/method/verify'))requests.push(request.url());});
 for(const host of ['gateway.sumup.com','checkout.stripe.com']){
  await page.route('https://'+host+'/**',route=>{requests.push(route.request().url());return route.abort();});
 }
 await page.goto('https://portal.test/account/billing');
 const section=page.getByRole('region',{name:translations.en.billingTitle,exact:true});
 await section.getByText('Connected',{exact:true}).waitFor();
 assert.equal(await section.getByText(translations.en.billingIncludes,{exact:true}).count(),1);
 assert.equal(await page.getByRole('region',{name:translations.en.billingMethodsTitle}).count(),0);
 assert.equal(await page.locator('billing-card').count(),0);
 assert.equal(await page.getByRole('button',{name:translations.en.billingAddCard,exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:translations.en.billingChangeDebit,exact:true}).count(),0);
 await page.waitForLoadState('networkidle');
 assert.deepEqual(requests,[]);
});

test('trial feedback stays beside Start without payment controls',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(3000);await fixture(page);
  await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[{venueId:first,level:'registered',trial:null,canStartTrial:true,paymentMethods:{selected:null,setup:null}}]}}));
  await page.route('**/api/account/billing/start-trial',route=>route.fulfill({status:429,headers:{'retry-after':'1'},json:{error:'rate_limited'}}));
  await page.goto('https://portal.test/account/billing');await page.getByRole('button',{name:translations.en.billingStart,exact:true}).click();
  await page.getByRole('alert').filter({hasText:translations.en.limited}).waitFor();
  await page.getByRole('status').filter({hasText: /^You can try again in/}).waitFor();
  const refusal=page.locator('wt-form-actions:has(#connected-trial-start)').getByRole('alert');
  assert.equal(await refusal.count(),1);
  assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
  assert.equal(await page.getByRole('region',{name:translations.en.billingMethodsTitle,exact:true}).count(),0);
 }finally{await browser.close();}
});

test('a failed trial start keeps the offer and focuses the refusal after reloading',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({locale:'es'});page.setDefaultTimeout(3000);await fixture(page);
 await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[{venueId:first,level:'registered',trial:null,canStartTrial:true}]}}));
 await page.route('**/api/account/billing/start-trial',route=>route.fulfill({status:503,headers:{'retry-after':'1'},json:{error:'temporarily_unavailable'}}));
 await page.goto('https://portal.test/account/billing');
 const start=page.locator('#connected-trial-start');
 await start.click();
 const refusal=page.locator('wt-form-actions:has(#connected-trial-start)').getByRole('alert');
 await refusal.waitFor();
 assert.equal(await refusal.innerText(),translations.es.requestFailed);
 assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
 assert.ok(await start.isEnabled());
});

for(const scheduled of [false,true])test('Billing hides operator backup dates and controls, scheduled='+scheduled,async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({locale:'en'});page.setDefaultTimeout(3000);
 await fixture(page);const c=translations.en;
 const backupEnd={scheduled,effectiveEndAt:'2026-12-07T00:00:00.000Z',deadlineAt:'2027-03-07T00:00:00.000Z'};
 await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[{venueId:first,...scheduled?{venueName:'Juniper Café'}:{},level:'connected',trial:null,canStartTrial:false,backupEnd}]}}));
 await page.goto('https://portal.test/account/billing');
 await page.getByText(c.billingConnected,{exact:true}).waitFor();
 assert.equal(await page.getByText(first,{exact:true}).count(),0);
 assert.equal(await page.getByText('Juniper Café',{exact:true}).count(),scheduled?1:0);
 assert.equal(await page.getByRole('region',{name:c.billingTitle}).getByText('Juniper Café',{exact:true}).count(),0);
 assert.equal(await page.getByText(/test backups/i).count(),0);
 assert.equal(await page.locator('time[datetime="'+backupEnd.deadlineAt+'"]').count(),0);
});

test('Billing focuses the failed read',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(4000);
 await fixture(page);const c=translations.en;
 await page.goto('https://portal.test/account/billing');
 const button=page.getByRole('button',{name:c.refreshSentReports,exact:true});
 await button.waitFor();
 await page.route('**/api/account/billing/read',route=>route.fulfill({status:503,headers:{'retry-after':'1'},json:{error:'temporarily_unavailable'}}));
 await button.click();
 await page.getByRole('alert').waitFor();
 const alert=page.getByRole('alert');
 assert.equal(await alert.innerText(),'Billing could not be loaded.');
 assert.ok(await alert.evaluate(line=>line.matches(':focus')));
 const chooser=page.locator('#billing-venue');
 assert.ok(await chooser.isEnabled());
 const box=await chooser.boundingBox(),notice=await alert.boundingBox();
 assert.ok(box&&notice&&box.y+box.height<=notice.y);
 await chooser.focus();await chooser.selectOption(second);
 assert.equal(await alert.innerText(),'Billing could not be loaded.');
 assert.ok(await chooser.evaluate(el=>el.matches(':focus')));
 assert.equal(await chooser.inputValue(),second);
 assert.equal(await page.getByText('Connected',{exact:true}).count(),1);
 await page.unroute('**/api/account/billing/read');
 await page.getByRole('button',{name:'Try again',exact:true}).click();
 await alert.waitFor({state:'hidden'});
 assert.equal(await alert.count(),0);
});

test('Refresh leaves the keyboard on the link the person moved to',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(3000);await fixture(page);
 await page.goto('https://portal.test/account/billing');
 const refresh=page.getByRole('button',{name:'Refresh',exact:true});await refresh.waitFor();
 let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});
 await page.route('**/api/account/billing/read',async route=>{await promise;await route.fulfill({status:503,headers:{'retry-after':'1'},json:{error:'temporarily_unavailable'}});});
 await refresh.click();
 const link=page.getByRole('navigation').getByRole('link',{name:'Business',exact:true}).first();
 try{await link.focus();}finally{resolve();}
 await page.getByRole('alert').waitFor();
 assert.ok(await link.evaluate(el=>el.matches(':focus')));
});

test('a lost Start reply shows the confirmed trial, then the last week without a paid offer',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(3000);await fixture(page);
 let reads=0;
 const trial={level:'connected',startedOn:'2027-01-01',endsOn:'2027-01-31',state:'active',extended:false};
 await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[{venueId:first,connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},
  ...++reads===1?{level:'registered',trial:null,canStartTrial:true}:{level:'connected',trial,canStartTrial:false,...reads===3?{lastTrialWeek:true}:{}}}]}}));
 await page.route('**/api/account/billing/start-trial',route=>route.abort());
 await page.goto('https://portal.test/account/billing');
 await page.locator('#connected-trial-start').click();
 await page.locator('time').waitFor();
 assert.equal(await page.getByRole('alert').count(),0);
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await page.getByText('All this stops after 30 Jan 2027 and you pay nothing. Your tills keep working.',{exact:true}).waitFor();
 assert.equal(await page.getByText(/paid plan|VAT/).count(),0);
});

test('Billing keeps a rate limit visible when refreshing an empty list',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(4000);
 await fixture(page);
 await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[]}}));
 await page.goto('https://portal.test/account/billing');
 await page.getByText('You have no venues.',{exact:true}).waitFor();
 await page.route('**/api/account/billing/read',route=>route.fulfill({status:429,headers:{'retry-after':'20'},json:{error:'rate_limited'}}));
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await page.getByRole('alert').filter({hasText:translations.en.limited}).waitFor();
 await page.getByRole('status').filter({hasText:/You can try again in/}).waitFor();
 assert.equal(await page.getByRole('alert').filter({hasText:translations.en.limited}).count(),1);
});
