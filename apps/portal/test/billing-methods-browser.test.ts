import {openNavigation} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,type Page} from 'playwright';
import axe from 'axe-core';
import {translations} from '../src/locale.ts';
const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
const bundle=await build({stdin:{contents:`import {applyTokens} from '@waitron-io/ui-core/tokens';import {PortalApp} from './src/app.ts';applyTokens(document.body);window.app=new PortalApp(document.querySelector('#portal'));`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const sdk=`window.mounts=0;window.unmounts=0;window.SumUpCard={mount(options){window.mounts++;window.cardOptions=options;window.cardReply=options.onResponse;const frame=document.createElement('iframe');frame.title='Synthetic provider card';frame.src='https://gateway.sumup.com/synthetic-frame';document.getElementById(options.id).append(frame);return {unmount(){window.unmounts++;frame.remove();}};}};`;
async function fixture(page:Page,ordinary=false){
 let selected:'card'|'direct_debit'|null='direct_debit',setup:unknown=null,verifyState='pending',starts=0,verifies=0,enrolled=true,freshUntil:string|null='2099-01-01T00:00:00Z';
 await page.route('https://portal.test/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0]!.text});
  if(path==='/app.css')return route.fulfill({contentType:'text/css',body:styles});
  if(path==='/account/billing')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="portal" class="portal"></div><script src="/app.js"></script>'});
  if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
  if(path.endsWith('/action-proof'))return route.fulfill({json:{methods:enrolled?['passkey','recovery']:['email'],freshUntil}});
  if(path.endsWith('/action-proof/factor')){freshUntil='2099-01-01T00:00:00Z';return route.fulfill({status:204});}
  if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
  if(path.endsWith('/billing/read'))return route.fulfill({json:{venues:[first,second].map(venueId=>({venueId,level:'connected',trial:null,canStartTrial:false,...ordinary?{}:{paymentMethods:{selected,setup}}}))}});
  if(path.endsWith('/method/start')){
   starts++;const body=route.request().postDataJSON();assert.deepEqual(body,{venueId:first,kind:body.kind});
   setup={kind:body.kind,state:'pending'};
   return route.fulfill({json:body.kind==='card'?{checkoutId:'synthetic-'+starts}:{url:'https://checkout.stripe.com/c/pay/synthetic'}});
  }
  if(path.endsWith('/method/verify')){
   verifies++;assert.deepEqual(route.request().postDataJSON(),{venueId:first});
   if(verifyState==='verified')selected=(setup as {kind:'card'|'direct_debit'}).kind;
   if(setup)setup={...(setup as object),state:verifyState};return route.fulfill({json:{state:verifyState}});
  }
  return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
 });
 await page.route('https://gateway.sumup.com/**',route=>route.fulfill({contentType:route.request().resourceType()==='script'?'text/javascript':'text/html',body:route.request().resourceType()==='script'?sdk:'<!doctype html><title>Synthetic card fields</title><p>Provider test fields</p>'}));
 await page.route('https://checkout.stripe.com/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Synthetic mandate</title><p>Provider test mandate</p><a href="https://portal.test/account/billing">Return</a>'}));
 return {set enrolled(value:boolean){enrolled=value;},set fresh(value:boolean){freshUntil=value?'2099-01-01T00:00:00Z':null;},set pending(kind:'card'|'direct_debit'){setup={kind,state:'pending'};},set state(value:string){verifyState=value;},get starts(){return starts;},get verifies(){return verifies;}};
}
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: test payment panel preserves a method through pending and failed card setup`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(5000);const server=await fixture(page);
  await page.goto('https://portal.test/account/billing');
  const panel=page.getByRole('region',{name:locale==='en'?'Test payment method':'Método de pago de prueba',exact:true});await panel.waitFor();
  const card=panel.getByRole('button',{name:locale==='en'?'Add or switch test card':'Añadir o cambiar tarjeta de prueba',exact:true});
  const refresh=panel.getByRole('button',{name:locale==='en'?'Check saved method':'Consultar método guardado',exact:true});
  await card.focus();await page.keyboard.press('Enter');await panel.locator('iframe').waitFor();
  assert.equal(await page.evaluate(()=>(window as any).cardOptions.locale),locale==='en'?'en-GB':'es-ES');
  await refresh.click();await page.waitForFunction(()=>(window as any).app.billing.methodState==='pending');
  assert.equal(await panel.locator('iframe').count(),1);assert.equal(await page.evaluate(()=>(window as any).app.billing.venue.paymentMethods.selected),'direct_debit');
  if(process.env.BILLING_METHOD_RECEIPT_DIR){await mkdir(process.env.BILLING_METHOD_RECEIPT_DIR,{recursive:true});await panel.screenshot({path:process.env.BILLING_METHOD_RECEIPT_DIR+'/pending-'+locale+'-'+theme+'-'+width+'.png'});}
  server.state='failed';await refresh.click();await page.waitForFunction(()=>(window as any).app.billing.methodState==='failed');assert.equal(await panel.locator('iframe').count(),0);
  assert.equal(await page.evaluate(()=>(window as any).app.billing.venue.paymentMethods.selected),'direct_debit');
  await card.click();await panel.locator('iframe').waitFor();server.state='verified';await page.evaluate(()=>(window as any).cardReply('success',{token:'untrusted-browser-value'}));
  await page.waitForFunction(()=>(window as any).app.billing.venue.paymentMethods.selected==='card');assert.equal(await panel.locator('iframe').count(),0);assert.equal(server.starts,2);assert.equal(server.verifies,3);
  assert.equal(await page.evaluate(()=>(window as any).unmounts),2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>(await (window as any).axe.run(document)).violations)).map((v:any)=>({id:v.id,nodes:v.nodes.map((n:any)=>n.target)})),[]);
  if(process.env.BILLING_METHOD_RECEIPT_DIR){await mkdir(process.env.BILLING_METHOD_RECEIPT_DIR,{recursive:true});await panel.screenshot({path:`${process.env.BILLING_METHOD_RECEIPT_DIR}/${locale}-${theme}-${width}.png`});}
 }finally{await browser.close();}
});

for(const [locale,button,instruction] of [
 ['en','Add or switch test card','To save your card for monthly payments, turn on “Save for future payments”.'],
 ['es','Añadir o cambiar tarjeta de prueba','Para guardar tu tarjeta para los pagos mensuales, activa «Guardar para pagos futuros».'],
] as const)test(`${locale}: the card consent instruction appears immediately above the open form`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,viewport:{width:390,height:1000}});
  page.setDefaultTimeout(3000);await fixture(page);await page.goto('https://portal.test/account/billing');
  const start=page.getByRole('button',{name:button,exact:true});
  await start.waitFor();assert.equal(await page.getByText(instruction,{exact:true}).count(),0);
  await start.click();await page.locator('billing-card iframe').waitFor();
  const guidance=page.getByText(instruction,{exact:true});
  await guidance.waitFor();
  assert.equal(await guidance.evaluate(element=>element.nextElementSibling?.localName),'billing-card');
 }finally{await browser.close();}
});

test('a widget refusal keeps the card form and earlier method without verifying',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale:'en'});page.setDefaultTimeout(5000);
  const server=await fixture(page);await page.goto('https://portal.test/account/billing');
  await page.getByRole('button',{name:'Add or switch test card',exact:true}).click();
  const frame=page.locator('billing-card iframe');await frame.waitFor();
  await page.evaluate(()=>(window as any).cardReply('invalid',{error_code:'INVALID',message:'Submitted invalid data'}));
  await page.waitForLoadState('networkidle');
  assert.equal(server.verifies,0);
  assert.ok(await page.getByText('Saved method: Direct debit',{exact:true}).isVisible());
  assert.ok(await frame.isVisible());
 }finally{await browser.close();}
});

test('Stripe test redirect returns to Billing and verifies the saved setup without a browser reference',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);const server=await fixture(page);await page.goto('https://portal.test/account/billing');
  await page.getByRole('button',{name:'Add or switch test direct debit',exact:true}).click();await page.waitForURL('https://checkout.stripe.com/c/pay/synthetic');server.state='verified';
  await page.getByRole('link',{name:'Return',exact:true}).click();await page.waitForURL('https://portal.test/account/billing');
  await page.getByRole('button',{name:'Check saved method',exact:true}).click();await page.waitForFunction(()=>(window as any).app.billing.venue.paymentMethods.setup.state==='verified');assert.equal(server.starts,1);assert.equal(server.verifies,1);
 }finally{await browser.close();}
});
for(const boundary of ['venue','account','pagehide'] as const)test(`card widget is removed on ${boundary} and its old callback cannot verify`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);const server=await fixture(page);await page.goto('https://portal.test/account/billing');await page.getByRole('button',{name:'Add or switch test card',exact:true}).click();await page.locator('billing-card iframe').waitFor();
  await page.evaluate(boundary=>{const app=(window as any).app;if(boundary==='venue')app.billing.select('22222222-2222-4222-8222-222222222222');else if(boundary==='account'){app.billing.account('other');app.draw();}else window.dispatchEvent(new PageTransitionEvent('pagehide'));},boundary);
  assert.equal(await page.evaluate(()=>(window as any).unmounts),1);await page.evaluate(()=>(window as any).cardReply('success',{}));await page.waitForLoadState('networkidle');assert.equal(server.verifies,0);assert.equal(await page.locator('billing-card iframe').count(),0);
 }finally{await browser.close();}
});

test('ordinary billing discovery neither shows payment controls nor downloads a provider script',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);await fixture(page,true);let requests=0;page.on('request',request=>{if(new URL(request.url()).hostname==='gateway.sumup.com')requests++;});await page.goto('https://portal.test/account/billing');await page.getByRole('region',{name:translations.en.billingTitle,exact:true}).waitFor();assert.equal(await page.locator('billing-card').count(),0);assert.equal(await page.getByRole('button',{name:'Add or switch test card',exact:true}).count(),0);assert.equal(requests,0);
 }finally{await browser.close();}
});

test('a late script load cannot mount a card after the account changes',async()=>{
 const browser=await chromium.launch({headless:true});let release!:()=>void;const delayed=new Promise<void>(resolve=>release=resolve);try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);await fixture(page);let requested!:()=>void;const requesting=new Promise<void>(resolve=>requested=resolve);
  await page.route('https://gateway.sumup.com/**/sdk.js',async route=>{requested();await delayed;await route.fulfill({contentType:'text/javascript',body:sdk});});
  await page.goto('https://portal.test/account/billing');await page.getByRole('button',{name:'Add or switch test card',exact:true}).click();await requesting;
  await page.evaluate(()=>{const app=(window as any).app;app.billing.account('other');app.draw();});release();await page.waitForLoadState('networkidle');assert.equal(await page.evaluate(()=>(window as any).mounts),0);assert.equal(await page.locator('billing-card iframe').count(),0);
 }finally{release();await browser.close();}
});

test('a failed provider script can be retried only by starting a fresh setup',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);const server=await fixture(page);let scripts=0;
  await page.route('https://gateway.sumup.com/**/sdk.js',route=>++scripts===1?route.abort():route.fulfill({contentType:'text/javascript',body:sdk}));
  await page.goto('https://portal.test/account/billing');const start=page.getByRole('button',{name:'Add or switch test card',exact:true});await start.click();await page.getByRole('alert').filter({hasText:'We could not confirm the setup.'}).waitFor();
  await start.click();await page.locator('billing-card iframe').waitFor();assert.equal(server.starts,2);assert.equal(scripts,2);
 }finally{await browser.close();}
});

test('navigation away from Billing discards an in-flight Stripe redirect',async()=>{
 const browser=await chromium.launch({headless:true});let release!:()=>void;const delayed=new Promise<void>(resolve=>release=resolve);try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);await fixture(page);let entered!:()=>void;const waiting=new Promise<void>(resolve=>entered=resolve);
  await page.route('**/api/account/billing/method/start',async route=>{entered();await delayed;await route.fulfill({json:{url:'https://checkout.stripe.com/c/pay/late'}});});
  await page.goto('https://portal.test/account/billing');await page.getByRole('button',{name:'Add or switch test direct debit',exact:true}).click();await waiting;
  await page.evaluate(()=>(window as any).app.navigate('/login'));release();await page.waitForLoadState('networkidle');assert.equal(page.url(),'https://portal.test/login');
 }finally{release();await browser.close();}
});

test('a reopened card still tears down on the next pagehide after a history return',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);const server=await fixture(page);await page.goto('https://portal.test/account/billing');
  await page.getByRole('button',{name:'Add or switch test card',exact:true}).click();await page.locator('billing-card iframe').waitFor();await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));
  assert.equal(await page.evaluate(()=>(window as any).unmounts),1);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await page.waitForFunction(()=>(window as any).app.billing.loaded);
  await page.getByRole('button',{name:'Add or switch test card',exact:true}).click();await page.locator('billing-card iframe').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));assert.equal(await page.evaluate(()=>(window as any).unmounts),2);assert.equal(await page.locator('billing-card iframe').count(),0);
  await page.evaluate(()=>(window as any).cardReply('success',{}));await page.waitForLoadState('networkidle');assert.equal(server.verifies,0);
 }finally{await browser.close();}
});

for(const locale of ['en','es'] as const)test(`${locale}: an unverified setup read gives a neutral refresh instruction without claiming provider progress`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({locale});page.setDefaultTimeout(5000);const server=await fixture(page);server.pending='card';await page.goto('https://portal.test/account/billing');
  await page.getByText(locale==='en'?'Setup is not confirmed. Check the saved method before starting again. Your previous method stays selected.':'La configuración no está confirmada. Consulta el método guardado antes de volver a empezar. El anterior sigue seleccionado.',{exact:true}).waitFor();
  assert.equal(server.verifies,0);assert.equal(server.starts,0);
 }finally{await browser.close();}
});


for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: starting a payment setup asks for enrollment and proof before contacting the provider`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
  const server=await fixture(page),c=translations[locale];server.enrolled=false;server.fresh=false;
  await page.goto('https://portal.test/account/billing');
  const panel=page.getByRole('region',{name:c.billingMethodsTitle,exact:true});
  const start=panel.getByRole('button',{name:c.billingAddCard,exact:true});await start.click();
  await panel.getByText(c.pairEnrollment,{exact:true}).waitFor();await page.waitForLoadState('networkidle');assert.equal(server.starts,0);
  const capture=async(state:string)=>{
   await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await (window as any).axe.run(document)).violations),[]);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   if(process.env.BILLING_METHOD_RECEIPT_DIR){await mkdir(process.env.BILLING_METHOD_RECEIPT_DIR,{recursive:true});await page.screenshot({path:`${process.env.BILLING_METHOD_RECEIPT_DIR}/proof-${locale}-${theme}-${width}-${state}.png`,fullPage:true});}
  };
  assert.equal(await panel.locator('[data-error] a[href="/account/settings"]').count(),1);
  await capture('enroll');await panel.getByRole('link',{name:c.accountSecurity,exact:true}).click();await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).pathname,'/account/settings');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'account-security-heading');
  server.enrolled=true;
  await openNavigation(page, c);
  await page.getByRole('navigation',{name:c.accountNav}).getByRole('link',{name:c.billing,exact:true}).click();
  await panel.getByText(c.pairEnrollment,{exact:true}).waitFor({state:'hidden'});await start.click();
  const step=page.locator('.action-window');
  await step.getByRole('dialog',{name:c.verifyPaymentMethod}).waitFor();await page.waitForLoadState('networkidle');assert.equal(server.starts,0);
  assert.equal(await page.locator('.action-proof').count(),0);
  assert.equal(await panel.getByRole('alert').count(),0,'an initial proof prompt is not a verification failure');
  const useCode=step.getByRole('button',{name:c.useProofCode,exact:true});
  if(await useCode.isVisible())await useCode.click();
  const field=step.locator('wt-input[name=actionProofCode] input');
  await field.fill('11111111222222223333333344444444');
  await capture('prompt');
  assert.equal(await field.inputValue(),'11111111222222223333333344444444');
  assert.equal(server.starts,0);
  await step.locator('[data-confirm]:not([aria-disabled=true])').getByRole('button',{name:c.factorVerify,exact:true}).click();
  await panel.locator('iframe').waitFor();assert.equal(server.starts,1);
  assert.equal(await step.count(),0);await capture('ready');
 }finally{await browser.close();}
});


for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: saved-setup refusals keep the payment panel and name the unchanged method`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
  const server=await fixture(page),c=translations[locale];await page.goto('https://portal.test/account/billing');
  const panel=page.getByRole('region',{name:c.billingMethodsTitle,exact:true});
  for(const code of ['proof_required','enrollment_required']){
   await panel.getByRole('button',{name:c.billingAddCard,exact:true}).click();await panel.locator('iframe').waitFor();
   await page.route('**/api/account/billing/method/verify',route=>route.fulfill({status:403,json:{error:code}}));
   await panel.getByRole('button',{name:c.billingMethodRefresh,exact:true}).click();
   await panel.getByText(locale==='en'?'This setup can’t continue. Your previous method stays selected.':'Esta configuración no puede continuar. Se mantiene el método anterior.',{exact:true}).waitFor();
   const refusal=panel.locator('wt-form-actions').filter({has:page.getByRole('button',{name:c.billingMethodRefresh,exact:true})}).getByRole('alert');
   assert.equal(await refusal.count(),1);
   assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
   if(code==='enrollment_required')await page.evaluate(async()=>(window as any).app.actionProof.load());
   await panel.getByText(locale==='en'?'This setup can’t continue. Your previous method stays selected.':'Esta configuración no puede continuar. Se mantiene el método anterior.',{exact:true}).waitFor();
   await page.waitForLoadState('networkidle');
   assert.equal(server.starts,['proof_required','enrollment_required'].indexOf(code)+1,'no automatic new setup');
   assert.equal(await page.evaluate(()=>(window as any).app.billing.venue.paymentMethods.selected),'direct_debit');
   assert.equal(await panel.locator('iframe').count(),0);
   await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await (window as any).axe.run(document)).violations),[]);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   if(process.env.BILLING_METHOD_RECEIPT_DIR){await mkdir(process.env.BILLING_METHOD_RECEIPT_DIR,{recursive:true});await page.screenshot({path:`${process.env.BILLING_METHOD_RECEIPT_DIR}/refused-${locale}-${theme}-${width}-${code}.png`,fullPage:true});}
   await page.unroute('**/api/account/billing/method/verify');
  }
 }finally{await browser.close();}
});

test('trial feedback stays above payment-method controls',async()=>{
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
  assert.equal(await page.getByRole('region',{name:translations.en.billingMethodsTitle,exact:true}).getByRole('alert').count(),0);
 }finally{await browser.close();}
});

test('cancelling direct debit returns to Billing without a separate backup check',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({locale:'en'});page.setDefaultTimeout(3000);
 const server=await fixture(page),c=translations.en;
 await page.route('**/api/account/action-proof',route=>route.fulfill({json:{methods:['app'],freshUntil:null}}));
 await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[{
  venueId:first,level:'connected',trial:null,canStartTrial:false,paymentMethods:{selected:null,setup:null},
  backupEnd:{scheduled:false,effectiveEndAt:'2026-12-07T00:00:00.000Z',deadlineAt:'2027-03-07T00:00:00.000Z'}
 }]}}));
 await page.goto('https://portal.test/account/billing');
 const backup=page.locator('.action-proof wt-input[name=actionProofCode] input');
 assert.equal(await backup.count(),0);
 const debit=page.getByRole('button',{name:c.billingAddDebit,exact:true});
 await debit.click();
 await page.locator('.action-window wt-input[name=actionProofCode] input').waitFor();
 assert.equal(await page.locator('wt-input[name=actionProofCode]').count(),1);
 await page.keyboard.press('Escape');
 assert.equal(await backup.count(),0);
 assert.ok(await debit.evaluate(button=>button.matches(':focus')));
 assert.equal(server.starts,0);
});

test('payment limits appear beside the add buttons and take focus',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(3000);await fixture(page);
  await page.route('**/api/account/billing/method/start',route=>route.fulfill({status:429,json:{error:'rate_limited'}}));
  await page.goto('https://portal.test/account/billing');
  const card=page.getByRole('button',{name:translations.en.billingAddCard,exact:true});
  await card.click();
  await page.getByRole('alert').filter({hasText:translations.en.limited}).waitFor();
  const refusal=page.locator('wt-form-actions').filter({has:card}).getByRole('alert');
  assert.equal(await refusal.count(),1);
  assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
 }finally{await browser.close();}
});

test('a refused backup schedule focuses the reason beside the reopened scheduling button',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage();page.setDefaultTimeout(3000);await fixture(page);
  const backupEnd={scheduled:false,effectiveEndAt:'2026-12-07T00:00:00.000Z',deadlineAt:'2027-03-07T00:00:00.000Z'};
  await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[{venueId:first,level:'connected',trial:null,canStartTrial:false,backupEnd}]}}));
  await page.route('**/api/account/billing/schedule-test-backup-end',route=>route.fulfill({status:429,json:{error:'rate_limited'}}));
  await page.goto('https://portal.test/account/billing');
  await page.getByRole('button',{name:translations.en.billingBackupSchedule,exact:true}).click();
  await page.getByRole('button',{name:translations.en.billingBackupConfirm,exact:true}).click();
  await page.getByRole('alert').filter({hasText:translations.en.limited}).waitFor();
  const refusal=page.locator('wt-form-actions:has(#billing-backup-open)').getByRole('alert');
  assert.equal(await refusal.count(),1);
  assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
 }finally{await browser.close();}
});

test('email alone cannot verify a scheduled end to test backups',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({locale:'en'});page.setDefaultTimeout(3000);
 const server=await fixture(page),c=translations.en;
 server.enrolled=false;server.fresh=false;
 const backupEnd={scheduled:false,effectiveEndAt:'2026-12-07T00:00:00.000Z',deadlineAt:'2027-03-07T00:00:00.000Z'};
 await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[{venueId:first,level:'connected',trial:null,canStartTrial:false,backupEnd}]}}));
 await page.goto('https://portal.test/account/billing');
 await page.getByRole('button',{name:c.billingBackupSchedule,exact:true}).click();
 const dialog=page.locator('.action-window');
 await dialog.getByRole('alert').filter({hasText:c.pairEnrollment}).waitFor();
 assert.equal(await dialog.locator('[role=alert] a[href="/account/settings"]').count(),1);
 assert.equal(await dialog.getByRole('button',{name:c.billingBackupConfirm}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:c.actionProofEmail,exact:true}).count(),0);
 await page.getByRole('link',{name:c.accountSecurity,exact:true}).waitFor();
});

for(const failure of ['read','proof','after code'])test('Billing focuses the failed action: '+failure,async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();page.setDefaultTimeout(4000);
 const server=await fixture(page),c=translations.en;
 await page.goto('https://portal.test/account/billing');
 const button=page.getByRole('button',{name:failure==='read'?c.billingRefresh:c.billingAddCard,exact:true});
 await button.waitFor();
 const endpoint=failure==='read'?'billing/read':failure==='proof'?'action-proof':'billing/method/start';
 await page.route('**/api/account/'+endpoint,route=>route.fulfill({status:503,json:{error:'temporarily_unavailable'}}));
 server.fresh=false;
 await button.click();
 if(failure==='after code'){
  const step=page.locator('.action-window');
  await step.getByRole('dialog').waitFor();
  const useCode=step.getByRole('button',{name:c.useProofCode,exact:true});
  if(await useCode.isVisible())await useCode.click();
  await step.locator('wt-input[name=actionProofCode] input').fill('11111111222222223333333344444444');
  await step.locator('[data-confirm]').getByRole('button',{name:c.factorVerify,exact:true}).click();
 }
 await page.getByRole('alert').waitFor();
 assert.equal(await page.locator('wt-form-actions').filter({has:button}).locator('[data-error]:focus').count(),1);
});
