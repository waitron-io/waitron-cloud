import {portalResponse,portalSecurityHeaders} from '../../../packages/account-http/src/portal.ts';
import {closeAccountSettings, openNavigation} from './open-account-menu.ts';
import {translations} from '../src/locale.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,type Browser,type BrowserContextOptions,type Page} from 'playwright';
import axe from 'axe-core';

const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
const bundle=await build({stdin:{contents:`import {applyTokens} from '@waitron-io/ui-core/tokens';import {PortalApp} from './src/app.ts';applyTokens(document.body);window.app=new PortalApp(document.querySelector('#portal'));`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const sdk=`window.mounts=0;window.unmounts=0;window.SumUpCard={mount(options){window.mounts++;window.cardOptions=options;window.cardReply=options.onResponse;const frame=document.createElement('iframe');frame.title='Synthetic provider card';frame.src='https://gateway.sumup.com/synthetic-frame';document.getElementById(options.id).append(frame);return {submit(){window.submitted=true;},unmount(){window.unmounts++;frame.remove();}};}};`;
async function localContext(browser:Browser,options:BrowserContextOptions){
 const context=await browser.newContext({...options,serviceWorkers:'block',offline:true});
 await context.route('**/*',async route=>{
  await route.abort();
  assert.fail('Unexpected billing request to '+new URL(route.request().url()).origin);
 });
 return context;
}
async function localPage(browser:Browser,options:BrowserContextOptions={}){
 return (await localContext(browser,options)).newPage();
}
async function fixture(page:Page,ordinary=false,expectedVenue=first,offer?:'trial'|'ended'|'pay-trial'){
 let selected:'card'|'direct_debit'|null=offer?null:'direct_debit',setup:unknown=null,verifyState='pending',starts=0,verifies=0,charges=0,enrolled=true,freshUntil:string|null='2099-01-01T00:00:00Z';
 const writes:unknown[]=[];
 let stopping=false,finished=false,chosen=false,lostReply=false,decline=false,profile={legalName:'Test business',address:'Venue street',taxNumber:'B12345674'};
 await page.route('https://portal.test/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0]!.text});
  if(path==='/app.css')return route.fulfill({contentType:'text/css',body:styles});
  if(path==='/account/billing'||path==='/account/billing/paid-plan')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="portal" class="portal"></div><script src="/app.js"></script>'});
  if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
  if(path.endsWith('/action-proof'))return route.fulfill({json:{methods:enrolled?['passkey','recovery']:['email'],freshUntil}});
  if(path.endsWith('/action-proof/factor')){freshUntil='2099-01-01T00:00:00Z';return route.fulfill({status:204});}
  if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
  if(path.endsWith('/billing/start'))charges++;
  if(offer&&(path.endsWith('/billing/stop')||path.endsWith('/billing/keep'))){
   assert.deepEqual(route.request().postDataJSON(),{venueId:first});
   stopping=path.endsWith('/billing/stop');
  }
  if(offer&&['stop','keep','read','tax/save','start'].some(action=>path.endsWith('/billing/'+action))){
   if(path.endsWith('/save')||path.endsWith('/start')){
    const body=route.request().postDataJSON();writes.push(body);
    if(path.endsWith('/save'))profile={legalName:body.legalName,address:body.address,taxNumber:body.taxNumber};
    else {chosen=!decline;if(lostReply)return route.abort();}
   }
   return route.fulfill({json:{venues:[{venueId:second,venueName:'Lake',level:'registered',trial:null,canStartTrial:false},{venueId:first,venueName:'River',canStartTrial:false,planChosen:chosen&&!stopping&&!finished,dueNowCents:offer==='trial'?0:1210,
    ...offer==='pay-trial'&&!chosen?{quotedLastDay:'2027-02-01'}:{},
    ...offer==='pay-trial'&&chosen?{firstPayment:{state:'succeeded',grossCents:1210},lastPaidDay:'2027-02-01',stoppingOn:stopping?'2027-02-01':undefined}:{},
    ...offer!=='ended'?{level:'connected',trial:{level:'connected',startedOn:'2026-12-03',endsOn:'2027-01-02',state:'active',extended:false},lastTrialWeek:true}
     :{level:chosen&&!finished?'connected':'registered',trial:null,
       lastPaidDay:chosen?'2027-01-31':undefined,stoppingOn:stopping&&!finished?'2027-01-31':undefined,
       stoppedLastDay:finished?'2027-01-31':undefined,endedTrialLastDay:'2026-12-01',...chosen||decline&&charges?{firstPayment:{grossCents:1210,state:chosen?'succeeded':'failed'}}:{}},
    taxProfile:profile,connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},paymentMethods:{selected,setup,...selected?{lastFour:selected==='card'?'7316':'6094'}:{}}}]}});
  }
  if(path.endsWith('/billing/read'))return route.fulfill({json:{venues:[first,second].map(venueId=>({venueId,level:'connected',trial:null,canStartTrial:false,...ordinary?{}:{planChosen:true,connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},paymentMethods:{selected,setup,lastFour:selected==='card'?'7316':'6094'}}}))}});
  if(path.endsWith('/method/start')){
   starts++;const body=route.request().postDataJSON();assert.deepEqual(body,{venueId:expectedVenue,kind:body.kind});
   setup={kind:body.kind,state:'pending'};
   return route.fulfill({json:body.kind==='card'?{checkoutId:'synthetic-'+starts}:{url:'https://checkout.stripe.com/c/pay/synthetic'}});
  }
  if(path.endsWith('/method/verify')){
   verifies++;assert.deepEqual(route.request().postDataJSON(),{venueId:expectedVenue});
   if(verifyState==='refused')return route.fulfill({status:403,json:{error:'proof_required'}});
   if(verifyState==='verified')selected=(setup as {kind:'card'|'direct_debit'}).kind;
   if(setup&&verifyState==='verified')setup={...(setup as object),state:verifyState};return route.fulfill({json:{state:verifyState}});
  }
  return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
 });
 await page.route('https://gateway.sumup.com/**',route=>route.fulfill({contentType:route.request().resourceType()==='script'?'text/javascript':'text/html',body:route.request().resourceType()==='script'?sdk:'<!doctype html><title>Synthetic card fields</title><p>Provider test fields</p>'}));
 await page.route('https://checkout.stripe.com/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Synthetic mandate</title><p>Provider test mandate</p><a href="https://portal.test/account/billing">Return</a>'}));
 return {writes,finish(){finished=true;},set lost(value:boolean){lostReply=value;},set decline(value:boolean){decline=value;},set venue(id:string){expectedVenue=id;},set enrolled(value:boolean){enrolled=value;},set fresh(value:boolean){freshUntil=value?'2099-01-01T00:00:00Z':null;},set pending(kind:'card'|'direct_debit'){setup={kind,state:'pending'};},set state(value:string){verifyState=value;},get charges(){return charges;},get starts(){return starts;},get verifies(){return verifies;}};
}
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: test payment panel preserves a method through pending and failed card setup`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await localPage(browser,{locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(5000);const server=await fixture(page);
  await page.goto('https://portal.test/account/billing');
  const panel=page.getByRole('region',{name:locale==='en'?'Payment method':'Método de pago',exact:true});await panel.waitFor();
  const card=panel.getByRole('button',{name:locale==='en'?'Switch to card':'Usar tarjeta',exact:true});
  const refresh=panel.getByRole('button',{name:locale==='en'?'Check again':'Comprobar de nuevo',exact:true});
  await card.focus();await page.keyboard.press('Enter');await panel.locator('iframe').waitFor();
  assert.equal(await page.evaluate(()=>(window as any).cardOptions.locale),locale==='en'?'en-GB':'es-ES');
  assert.equal(await page.evaluate(()=>(window as any).cardOptions.showSubmitButton),false);
  await panel.getByRole('button',{name:locale==='en'?'Save card':'Guardar tarjeta',exact:true}).click();
  assert.equal(await page.evaluate(()=>(window as any).submitted),true);
  await page.evaluate(()=>(window as any).cardReply('success'));
  await refresh.waitFor();assert.equal(await page.evaluate(()=>(window as any).app.billing.methodState),'pending');
  assert.equal(await panel.locator('iframe').count(),1);assert.equal(await page.evaluate(()=>(window as any).app.billing.venue.paymentMethods.selected),'direct_debit');
  assert.equal(await panel.getByRole('status').filter({hasText:locale==='en'?'Your card is not confirmed yet.':'Tu tarjeta aún no está confirmada.'}).count(),1);
  if(process.env.BILLING_METHOD_RECEIPT_DIR){await mkdir(process.env.BILLING_METHOD_RECEIPT_DIR,{recursive:true});await panel.screenshot({path:process.env.BILLING_METHOD_RECEIPT_DIR+'/pending-'+locale+'-'+theme+'-'+width+'.png'});}
  server.state='failed';await refresh.click();await page.waitForFunction(()=>(window as any).app.billing.methodState==='failed');assert.equal(await panel.locator('iframe').count(),0);
  assert.equal(await page.evaluate(()=>(window as any).app.billing.venue.paymentMethods.selected),'direct_debit');
  await card.click();await panel.locator('iframe').waitFor();server.state='verified';await page.evaluate(()=>(window as any).cardReply('success',{token:'untrusted-browser-value'}));
  await page.waitForFunction(()=>(window as any).app.billing.venue.paymentMethods.selected==='card');assert.equal(await panel.locator('iframe').count(),0);assert.equal(server.starts,2);assert.equal(server.verifies,3);
  assert.equal(await page.evaluate(()=>(window as any).unmounts),2);
  assert.equal(server.charges,0);
  await panel.getByText(locale==='en'?'Card ··7316':'Tarjeta ··7316',{exact:true}).waitFor();
  await panel.getByRole('button',{name:locale==='en'?'Change card':'Cambiar tarjeta'}).click();
  await panel.locator('iframe').waitFor();
  await panel.getByRole('button',{name:locale==='en'?'Cancel':'Cancelar'}).click();
  assert.equal(await panel.locator('iframe').count(),0);
  assert.ok(await panel.getByRole('button',{name:locale==='en'?'Change card':'Cambiar tarjeta'}).evaluate(el=>el.matches(':focus')));
  assert.equal(server.verifies,3);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>(await (window as any).axe.run(document)).violations)).map((v:any)=>({id:v.id,nodes:v.nodes.map((n:any)=>n.target)})),[]);
  if(process.env.BILLING_METHOD_RECEIPT_DIR){await mkdir(process.env.BILLING_METHOD_RECEIPT_DIR,{recursive:true});await panel.screenshot({path:`${process.env.BILLING_METHOD_RECEIPT_DIR}/${locale}-${theme}-${width}.png`});}
  server.pending='direct_debit';server.state='pending';
  await page.reload();
  await panel.getByRole('status').filter({hasText:locale==='en'?'Until then, we use your card.':'Mientras tanto, usamos tu tarjeta.'}).waitFor();
  assert.ok(await panel.getByRole('button',{name:locale==='en'?'Switch to direct debit':'Usar domiciliación'}).isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.BILLING_METHOD_RECEIPT_DIR)await panel.screenshot({path:process.env.BILLING_METHOD_RECEIPT_DIR+'/debit-'+locale+'-'+theme+'-'+width+'.png'});
 }finally{await browser.close();}
});

for(const [locale,button,instruction] of [
 ['en','Switch to card','Turn on “Save for future payments”, so that we can take the payment each month.'],
 ['es','Usar tarjeta','Activa «Guardar para pagos futuros» para que podamos cobrar el pago de cada mes.'],
] as const)test(`${locale}: the card consent instruction appears immediately above the open form`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await localPage(browser,{locale,viewport:{width:390,height:1000}});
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
  const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(5000);
  const server=await fixture(page);await page.goto('https://portal.test/account/billing');
  await page.getByRole('button',{name:'Switch to card',exact:true}).click();
  const frame=page.locator('billing-card iframe');await frame.waitFor();
  await page.evaluate(()=>(window as any).cardReply('invalid',{error_code:'INVALID',message:'Submitted invalid data'}));
  await page.waitForLoadState('networkidle');
  assert.equal(server.verifies,0);
  assert.ok(await page.getByText('Direct debit ··6094',{exact:true}).isVisible());
  assert.ok(await frame.isVisible());
 }finally{await browser.close();}
});

for(const boundary of ['venue','account','pagehide'] as const)test(`card widget is removed on ${boundary} and its old callback cannot verify`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await localPage(browser);page.setDefaultTimeout(5000);const server=await fixture(page);await page.goto('https://portal.test/account/billing');await page.getByRole('button',{name:'Switch to card',exact:true}).click();await page.locator('billing-card iframe').waitFor();
  await page.evaluate(boundary=>{const app=(window as any).app;if(boundary==='venue')app.billing.select('22222222-2222-4222-8222-222222222222');else if(boundary==='account'){app.billing.account('other');app.draw();}else window.dispatchEvent(new PageTransitionEvent('pagehide'));},boundary);
  assert.equal(await page.evaluate(()=>(window as any).unmounts),1);await page.evaluate(()=>(window as any).cardReply('success',{}));await page.waitForLoadState('networkidle');assert.equal(server.verifies,0);assert.equal(await page.locator('billing-card iframe').count(),0);
 }finally{await browser.close();}
});

test('a late script load cannot mount a card after the account changes',async()=>{
 const browser=await chromium.launch({headless:true});let release!:()=>void;const delayed=new Promise<void>(resolve=>release=resolve);try{
  const page=await localPage(browser);page.setDefaultTimeout(5000);await fixture(page);let requested!:()=>void;const requesting=new Promise<void>(resolve=>requested=resolve);
  await page.route('https://gateway.sumup.com/**/sdk.js',async route=>{requested();await delayed;await route.fulfill({contentType:'text/javascript',body:sdk});});
  await page.goto('https://portal.test/account/billing');await page.getByRole('button',{name:'Switch to card',exact:true}).click();await requesting;
  await page.evaluate(()=>{const app=(window as any).app;app.billing.account('other');app.draw();});release();await page.waitForLoadState('networkidle');assert.equal(await page.evaluate(()=>(window as any).mounts),0);assert.equal(await page.locator('billing-card iframe').count(),0);
 }finally{release();await browser.close();}
});

test('a failed provider script can be retried only by starting a fresh setup',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await localPage(browser);page.setDefaultTimeout(5000);const server=await fixture(page);let scripts=0;
  await page.route('https://gateway.sumup.com/**/sdk.js',route=>++scripts===1?route.abort():route.fulfill({contentType:'text/javascript',body:sdk}));
  await page.goto('https://portal.test/account/billing');const start=page.getByRole('button',{name:'Switch to card',exact:true});await start.click();await page.getByRole('alert').filter({hasText:'Request unsuccessful, please try again.'}).waitFor();
  await start.click();await page.locator('billing-card iframe').waitFor();assert.equal(server.starts,2);assert.equal(scripts,2);
 }finally{await browser.close();}
});

test('a reopened card still tears down on the next pagehide after a history return',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await localPage(browser);page.setDefaultTimeout(5000);const server=await fixture(page);await page.goto('https://portal.test/account/billing');
  await page.getByRole('button',{name:'Switch to card',exact:true}).click();await page.locator('billing-card iframe').waitFor();await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));
  assert.equal(await page.evaluate(()=>(window as any).unmounts),1);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await page.waitForFunction(()=>{const b=(window as any).app.billing;return b.loaded&&!b.busy;});
  assert.equal(server.verifies,1);
  await page.getByRole('button',{name:'Switch to card',exact:true}).click();await page.locator('billing-card iframe').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));assert.equal(await page.evaluate(()=>(window as any).unmounts),2);assert.equal(await page.locator('billing-card iframe').count(),0);
  await page.evaluate(()=>(window as any).cardReply('success',{}));await page.waitForLoadState('networkidle');assert.equal(server.verifies,1);
 }finally{await browser.close();}
});

test('Stripe return checks the second venue once and keeps the previous debit until confirmed',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
  const server=await fixture(page,false,second);
  await page.goto('https://portal.test/account/billing');
  await page.locator('#billing-venue').selectOption(second);
  await page.getByRole('button',{name:'Change direct debit',exact:true}).click();
  await page.waitForURL('https://checkout.stripe.com/c/pay/synthetic');
  await page.getByRole('link',{name:'Return'}).click();
  await page.getByText('Your direct debit is not confirmed yet. Until then, we use your current direct debit.').waitFor();
  assert.equal(await page.locator('#billing-venue').inputValue(),second);
  assert.equal(server.verifies,1);
  server.venue=first;server.state='verified';
  await page.reload();
  await page.getByRole('button',{name:'Change direct debit'}).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.getByText(/not confirmed yet/).count(),0);
  assert.equal(server.verifies,2);assert.equal(server.starts,1);assert.equal(server.charges,0);
 }finally{await browser.close();}
});
test('navigation away from Billing discards an in-flight Stripe redirect',async()=>{
 const browser=await chromium.launch({headless:true});let release!:()=>void;const delayed=new Promise<void>(resolve=>release=resolve);try{
  const page=await localPage(browser);page.setDefaultTimeout(5000);await fixture(page);let entered!:()=>void;const waiting=new Promise<void>(resolve=>entered=resolve);
  await page.route('**/api/account/billing/method/start',async route=>{entered();await delayed;await route.fulfill({json:{url:'https://checkout.stripe.com/c/pay/late'}});});
  await page.goto('https://portal.test/account/billing');await page.getByRole('button',{name:'Change direct debit',exact:true}).click();await waiting;
  await page.evaluate(()=>(window as any).app.navigate('/login'));release();await page.waitForLoadState('networkidle');assert.equal(page.url(),'https://portal.test/login');
 }finally{release();await browser.close();}
});

test('each venue choice checks a pending method once and only a fresh Stripe return reports failure',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
  const server=await fixture(page);server.pending='direct_debit';server.state='failed';
  await page.goto('https://portal.test/account/billing');await page.waitForLoadState('networkidle');
  assert.equal(server.verifies,1);
  const failure=page.getByText('Your direct debit was not saved.',{exact:true});
  assert.equal(await failure.count(),0);
  server.venue=second;
  const checked=page.waitForResponse('**/billing/method/verify');
  await page.locator('#billing-venue').selectOption(second);await checked;
  assert.equal(server.verifies,2);assert.equal(await failure.count(),0);
  await page.getByRole('button',{name:'Change direct debit'}).click();
  await page.getByRole('link',{name:'Return'}).click();
  await failure.waitFor();assert.equal(server.verifies,3);
  server.state='refused';
  await page.getByRole('button',{name:'Change direct debit'}).click();
  await page.getByRole('link',{name:'Return'}).click();
  await failure.waitFor();
  server.venue=first;
  await page.reload();await page.waitForLoadState('networkidle');
  assert.equal(await page.getByText(translations.en.billingFailedDebit,{exact:true}).count(),0);
  assert.ok(await page.getByText('Direct debit ··6094',{exact:true}).isVisible());
 }finally{await browser.close();}
});

test('a different signed-in owner does not inherit the Stripe venue or its failure message',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
  const server=await fixture(page,false,second);
  await page.goto('https://portal.test/account/billing');
  await page.locator('#billing-venue').selectOption(second);
  await page.getByRole('button',{name:'Change direct debit'}).click();
  await page.waitForURL('https://checkout.stripe.com/c/pay/synthetic');
  await page.route('**/api/account/session',route=>route.fulfill({json:{accountId:'other',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}}));
  server.venue=first;server.state='failed';
  await page.getByRole('link',{name:'Return'}).click();
  await page.locator('#billing-venue').waitFor();await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('#billing-venue').inputValue(),first);
  assert.equal(await page.getByText('Your direct debit was not saved.').count(),0);
 }finally{await browser.close();}
});

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: saved-setup refusals keep the payment panel and name the unsaved card`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await localPage(browser,{locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
  const server=await fixture(page),c=translations[locale];await page.goto('https://portal.test/account/billing');
  const panel=page.getByRole('region',{name:c.billingMethodsTitle,exact:true});
  for(const code of ['proof_required','enrollment_required']){
   await panel.getByRole('button',{name:c.billingAddCard,exact:true}).click();await panel.locator('iframe').waitFor();
   await page.route('**/api/account/billing/method/verify',route=>route.fulfill({status:403,json:{error:code}}));
   await panel.getByRole('button',{name:c.billingSaveCard,exact:true}).click();
   await page.evaluate(()=>(window as any).cardReply('success'));
   await panel.getByText(locale==='en'?'Your card was not saved.':'No se ha guardado tu tarjeta.',{exact:true}).waitFor();
   const refusal=panel.locator('wt-form-actions').filter({has:page.getByRole('button',{name:c.billingAddCard,exact:true})}).getByRole('alert');
   assert.equal(await refusal.count(),1);
   assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
   if(code==='enrollment_required')await page.evaluate(async()=>(window as any).app.actionProof.load());
   await panel.getByText(locale==='en'?'Your card was not saved.':'No se ha guardado tu tarjeta.',{exact:true}).waitFor();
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

test('payment limits appear beside the add buttons and take focus',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await localPage(browser);page.setDefaultTimeout(3000);await fixture(page);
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

for(const failure of ['proof','after code'])test('Billing focuses the failed action: '+failure,async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await localPage(browser);page.setDefaultTimeout(4000);
 const server=await fixture(page),c=translations.en;
 await page.goto('https://portal.test/account/billing');
 const button=page.getByRole('button',{name:c.billingAddCard,exact:true});
 await button.waitFor();
 const endpoint=failure==='proof'?'action-proof':'billing/method/start';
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

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: starting a payment setup asks for enrollment and proof before contacting the provider`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await localPage(browser,{locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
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
  await capture('enroll');await panel.getByRole('link',{name:c.accountSettings,exact:true}).click();await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).pathname,'/account/settings');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'account-security-heading');
  server.enrolled=true;
  await closeAccountSettings(page, c);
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


test('cancelling direct debit returns to Billing without a separate backup check',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 const server=await fixture(page),c=translations.en;
 await page.route('**/api/account/action-proof',route=>route.fulfill({json:{methods:['app'],freshUntil:null}}));
 await page.goto('https://portal.test/account/billing');
 const backup=page.locator('.action-proof wt-input[name=actionProofCode] input');
 assert.equal(await backup.count(),0);
 const debit=page.getByRole('button',{name:c.billingChangeDebit,exact:true});
 await debit.click();
 await page.locator('.action-window wt-input[name=actionProofCode] input').waitFor();
 assert.equal(await page.locator('wt-input[name=actionProofCode]').count(),1);
 await page.keyboard.press('Escape');
 assert.equal(await backup.count(),0);
 assert.ok(await debit.evaluate(button=>button.matches(':focus')));
 assert.equal(server.starts,0);
});

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
test('Billing offer after the trial '+locale+' '+theme+' '+width,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale,colorScheme:theme,viewport:{width,height:960}});page.setDefaultTimeout(3000);
 await fixture(page,false,first,'ended');
 await page.goto('https://portal.test/account/billing');await page.locator('#billing-venue').selectOption(first);
 const plan=page.locator('#connected-trial'),c=translations[locale];
 await plan.getByRole('button',{name:c.billingMove}).waitFor();
 assert.deepEqual(await plan.locator('.billing-offer strong').allTextContents(),[locale==='en'?'Connected, paid plan':'Connected, plan de pago']);
 assert.deepEqual(await plan.locator('dt').allTextContents(),[c.billingPrice]);
 assert.match(await plan.innerText(),/12[.,]10/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const dir=process.env.BILLING_METHOD_RECEIPT_DIR;
 if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:dir+'/ended-'+locale+'-'+theme+'-'+width+'.png',fullPage:true});}
});

for(const offer of ['trial','ended'] as const)test('Paid plan from '+offer+' saves only on the last press',async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(2500);
 const server=await fixture(page,false,first,offer);
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await page.goto('https://portal.test/account/billing');
 const move=button('Move to the paid plan');
 await page.locator('#billing-venue').selectOption(first);
 await move.click();
 await page.waitForURL('**/account/billing/paid-plan');
 await page.reload();
 await page.getByRole('heading',{name:'Move to the paid plan'}).waitFor();
 assert.equal(await page.getByText('First payment',{exact:true}).count(),0);
 await page.goBack();
 await page.evaluate(()=>{history.replaceState(null,'','/account/venues');history.pushState(null,'','/account/billing');});
 await move.click();
 const stepStyle=()=>page.getByText(/^Step [12] of 2$/).evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).fontWeight]);
 const firstStyle=await stepStyle();
 assert.equal(await page.locator('.billing-answers').evaluate(el=>getComputedStyle(el).rowGap),'8px');
 await button('Card').click();await page.locator('iframe').waitFor();
 await button('Back').click();
 assert.ok(await button('Card').evaluate(el=>el.matches(':focus')));
 await button('Card').click();await button('Save card').click();
 assert.equal(await page.evaluate(()=>(window as any).submitted),true);
 server.state='verified';await page.evaluate(()=>(window as any).cardReply('success'));
 const address=page.locator('wt-input[name=billingTax-address] input');
 assert.equal(await address.inputValue(),'Venue street');
 assert.deepEqual(await stepStyle(),firstStyle);
 assert.equal(await page.locator('dd').first().evaluate(el=>getComputedStyle(el).textAlign),'end');
 assert.equal(await page.evaluate(()=>document.activeElement?.tagName),'H1');
 if(offer==='ended')assert.equal(await page.locator('#billing-tax-form').evaluate(el=>getComputedStyle(el).paddingBottom),'0px');
 await address.fill('Office street');await button('Back').click();
 await page.getByText('Card ··7316',{exact:true}).waitFor();
 assert.ok(await button('Switch to direct debit').isVisible());
 await button('Continue').click();assert.equal(await address.inputValue(),'Office street');
 assert.deepEqual(server.writes,[]);
 await button(offer==='trial'?'Start paid plan':'Pay €12.10 and start').click();
 await page.waitForURL('**/account/billing');
 await page.getByRole('status').filter({hasText:offer==='trial'?'Your choice has been saved.':'We have taken €12.10.'}).waitFor();
 assert.deepEqual(server.writes,[{venueId:first,legalName:'Test business',address:'Office street',taxNumber:'B12345674'},{venueId:first,dueNowCents:offer==='trial'?'0':'1210'}]);
 assert.equal(server.charges,1);
 assert.equal(await page.getByRole('status').locator('dashboard-status-dot[tone=success]').count(),1);
 assert.equal(await move.count(),0);
 await page.reload();await page.locator('#billing-venue').selectOption(first);await button('Change card').waitFor();
 assert.equal(await page.getByText('Your choice has been saved.',{exact:true}).count(),offer==='trial'?1:0);
 assert.equal(await page.getByText('You are on the paid plan.',{exact:true}).count(),0);
 await page.locator('#connected-trial').getByText('Price',{exact:true}).waitFor();
 if(offer==='ended'){
  const stop=async()=>{
   await button('Cancel paid plan').click();
   await page.locator('.action-window [data-confirm]').click();
   await button('Keep paid plan').waitFor();
  };
  await stop();await button('Keep paid plan').click();await stop();
  server.finish();await page.reload();await page.locator('#billing-venue').selectOption(first);
  const plan=page.locator('#connected-trial');
  assert.match(await plan.innerText(),/The paid plan ended on 31\sJan\s2027. Your tills keep working/);
  assert.doesNotMatch(await plan.innerText(),/free trial|Paid until|First payment|Next payment|Next try|Download backups until|Backups deleted by|Keep paid plan|Cancel paid plan/i);
  assert.equal(await move.count(),1);
  assert.equal(server.charges,1);
 }
 await page.goBack();assert.equal(new URL(page.url()).pathname,'/account/venues');
});

for(const trial of [false,true])test('a first debit starts service without claiming the money was taken, trial '+trial,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 const server=await fixture(page,false,first,trial?'pay-trial':'ended');
 await page.goto('https://portal.test/account/billing');await page.locator('#billing-venue').selectOption(first);
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await button('Move to the paid plan').click();await button('Direct debit').click();
 await page.getByText('Return').click();await button('Check again').waitFor();
 server.state='verified';await button('Check again').click();
 await page.route('**/billing/start',route=>route.fulfill({json:{venues:[{
  venueId:first,level:'connected',trial:trial?{level:'connected',startedOn:'2026-12-03',endsOn:'2027-01-02',state:'active',extended:false}:null,canStartTrial:false,planChosen:true,
  paymentMethods:{selected:'direct_debit',setup:null,lastFour:'6094'},debitSentOn:'2027-01-01',
  debitLastDay:'2027-01-31',firstPayment:{grossCents:1210,state:'pending'}
 }]}}));
 await button('Pay €12.10 and start').click();await page.getByText('Payment sent',{exact:true}).waitFor();
 assert.deepEqual(await page.locator('.billing-done').allInnerTexts(),['You are on the paid plan.']);
 if(trial){
  await button('Cancel paid plan').click();
  assert.match(await page.locator('.action-window').innerText(),/The plan ends on 31\sJan\s2027 if this payment goes through/);
  assert.match(await page.locator('.action-window').innerText(),/If the bank refuses it, you keep the rest of your free trial/);
  return;
 }
 if(process.env.BILLING_METHOD_RECEIPT_DIR)await page.screenshot({path:process.env.BILLING_METHOD_RECEIPT_DIR+'/debit-start.png',fullPage:true});
});

for(const lost of [false,true])test('Paid plan from Stripe keeps the address on refusal, lost reply '+lost,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(2500);
 const server=await fixture(page,false,first,'ended');
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await page.goto('https://portal.test/account/billing');await page.locator('#billing-venue').selectOption(first);
 await button('Move to the paid plan').click();await button('Direct debit').click();
 await page.getByText('Return').click();
 await button('Check again').waitFor();assert.equal(server.verifies,1);
 await button('Back').click();
 assert.ok(await button('Direct debit').evaluate(el=>el.matches(':focus')));
 await button('Direct debit').click();
 await page.getByText('Return').click();await button('Check again').waitFor();
 server.state='verified';await button('Check again').click();
 const address=page.locator('wt-input[name=billingTax-address] input');
 await address.fill('Office street');
 if(lost){
  await page.route('**/billing/tax/save',route=>route.abort(),{times:1});
  await button('Pay €12.10 and start').click();
  const alert=page.locator('#billing-tax-form').getByRole('alert');
  assert.equal(await alert.innerText(),'Request unsuccessful, please try again.');
  assert.equal(await address.inputValue(),'Office street');assert.equal(server.charges,0);
 }
 server.decline=true;
 server.lost=lost;
 await button('Pay €12.10 and start').click();
 await page.getByRole('alert').filter({hasText:'The payment did not go through'}).waitFor();
 assert.equal(await address.inputValue(),'Office street');
 assert.equal(server.charges,1);
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('billing-debit')),null);
});

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
test('Paid plan from the last week fits '+locale+' '+theme+' '+width,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale,colorScheme:theme,viewport:{width,height:960}});page.setDefaultTimeout(3000);
 const server=await fixture(page,false,first,'pay-trial'),c=translations[locale];
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 const capture=async (step:string)=>{
  await page.mouse.move(0,0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(await page.evaluate(async()=>(await (window as any).axe.run(document)).violations.map((v:any)=>v.id)),[]);
  const dir=process.env.BILLING_METHOD_RECEIPT_DIR;
  if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:dir+'/'+step+'-'+locale+'-'+theme+'-'+width+'.png',fullPage:true});}
 };
 await page.goto('https://portal.test/account/billing');await page.evaluate(axe.source);
 await page.locator('#billing-venue').selectOption(first);await button(c.billingMove).waitFor();
 const plan=page.locator('#connected-trial');
 assert.deepEqual(await plan.locator('dt').allTextContents(),[c.billingLastDay,c.billingAfter]);
 assert.match(await plan.innerText(),/12[.,]10/);
 assert.ok((await plan.innerText()).includes(c.billingWithoutPlan.split('{day}')[0]!));
 assert.ok((await plan.innerText()).includes(locale==='en'?'and you pay nothing':'y no pagas nada'));
 await capture('last-week');await button(c.billingMove).click();
 await button(c.billingMethodCard).waitFor();await capture('method');
 await button(c.billingMethodCard).click();await button(c.billingSaveCard).click();
 server.state='verified';await page.evaluate(()=>(window as any).cardReply('success'));
 const pay=button(locale==='en'?'Pay €12.10 and start':'Pagar 12,10 € y empezar');
 await pay.waitFor();await capture('tax');
 assert.deepEqual(await page.locator('.billing-summary dt').allTextContents(),[c.billingMethodsTitle,c.billingLastDay,c.billingPaidUntil]);
 assert.match(await page.locator('.billing-summary').innerText(),locale==='en'?/1\sJan\s2027.*1\sFeb\s2027/s:/1\sene\s2027.*1\sfeb\s2027/s);
 await pay.click();await plan.waitFor();
 const receipt=page.getByRole('status').filter({hasText:c.billingDone});
 assert.match(await receipt.first().innerText(),locale==='en'?/We have taken €12.10/:/Hemos cobrado 12,10\s€/);
 const paidLabel=locale==='en'?'Connected, paid plan':'Connected, plan de pago';
 assert.equal(await plan.locator('.billing-head b').innerText(),paidLabel);
 await capture('done');
 assert.deepEqual((await plan.locator('dt').allTextContents()).slice(0,2),[c.billingLastDay,c.billingPaidUntil]);
 await button(locale==='en'?'Cancel paid plan':'Cancelar el plan de pago').click();
 const dialog=page.locator('.action-window');
 assert.match(await dialog.innerText(),locale==='en'?/You have paid until 1\sFeb\s2027/:/Has pagado hasta el 1\sfeb\s2027/);
 await dialog.getByText(locale==='en'?'Cancel the paid plan of River?':'¿Cancelar el plan de pago de River?',{exact:true}).waitFor();
 await capture('stop');
 await dialog.locator('[data-confirm]').click();await button(c.billingKeep).waitFor();
 assert.match(await plan.innerText(),locale==='en'?/The paid plan ends on 1\sFeb\s2027/:/El plan de pago termina el 1\sfeb\s2027/);
 assert.equal(await button(c.billingMove).count(),0);
 assert.equal(await plan.locator('.billing-head b').innerText(),paidLabel);
 await capture('stopped');
 await button(c.billingKeep).click();await button(c.billingStop).waitFor();
 assert.equal(server.charges,1);
 await page.locator('.billing-tax wt-disclosure').getByRole('button').first().click();
 await page.locator('#billing-tax-save').waitFor();
 await page.locator('.billing-tax wt-disclosure').evaluate(async el=>{await new Promise(requestAnimationFrame);await Promise.allSettled(el.shadowRoot!.getAnimations().map(a=>a.finished));});
 const gap=await page.locator('#billing-tax-save').evaluate(el=>el.closest('wt-card')!.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom);
 assert.ok(gap>=15,'Space below Save: '+gap);
 await capture('09e');await page.locator('wt-input[name=billingTax-address] input').fill('Market street');await capture('09g');
});

test('A saved paid-plan link cannot switch owners or fall back to a different venue',async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 await fixture(page);
 const venue={venueId:first,venueName:'River',level:'registered',trial:null,canStartTrial:false,endedTrialLastDay:'2026-12-01',
  planChosen:false,dueNowCents:1210,paymentMethods:{selected:null,setup:null},taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'}};
 const price={currency:'EUR',netCents:1000,grossCents:1210};
 let priced=true,enabled=true,multiple=false;
 await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[...multiple?[{...venue,venueId:second,connectedPrice:price}]:[],{...venue,...enabled?{}:{paymentMethods:undefined},...priced?{connectedPrice:price}:{}}]}}));
 const billing='https://portal.test/account/billing';
 await page.goto(billing);
 const move=page.getByRole('button',{name:'Move to the paid plan',exact:true});
 for(const state of [{billingOwner:'other',billingVenue:first},{billingOwner:'owner',billingVenue:second}]){
  await move.waitFor();
  await page.evaluate(value=>history.replaceState(value,'','/account/billing/paid-plan'),state);
  await page.reload();await page.locator('#connected-trial, .billing-methods').first().waitFor();
  assert.equal(page.url(),billing);
 }
 await move.click();await page.getByRole('button',{name:'Card',exact:true}).waitFor();
 priced=false;await page.reload();await page.locator('#connected-trial').waitFor();
 assert.equal(page.url(),billing);assert.equal(await move.count(),0);
 priced=true;multiple=true;await page.goto(billing+'/paid-plan');
 await page.locator('#connected-trial, .billing-methods').first().waitFor();
 assert.equal(page.url(),billing);
 multiple=false;enabled=false;await page.goto(billing+'/paid-plan');await page.locator('#connected-trial').waitFor();
 assert.equal(page.url(),billing);assert.equal(await move.count(),0);
});

for(const sibling of [false,true])test('A pending card is not a paid plan until confirmation for '+(sibling?'another venue':'this venue'),async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 await fixture(page,false,first,'ended');
 const row={venueId:first,venueName:'River',level:'registered',trial:null,canStartTrial:false,endedTrialLastDay:'2026-12-01',
  connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},paymentMethods:{selected:'card',setup:null,lastFour:'7316'},
  taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'}};
 let state:string|undefined;
 await page.route(/\/billing\/(read|tax\/save|start)$/,route=>{
  if(route.request().url().endsWith('/start'))state='pending';
  return route.fulfill({json:{venues:[{...row,paymentPending:sibling&&state==='pending'?true:undefined,dueNowCents:sibling&&state!=='failed'?0:1210,planChosen:state==='pending'||sibling&&state==='failed',firstPayment:state&&!sibling?{grossCents:1210,state}:undefined}]}});
 });
 await page.goto('https://portal.test/account/billing');
 const move=page.getByRole('button',{name:'Move to the paid plan'});
 await move.click();await page.getByRole('button',{name:sibling?'Start paid plan':'Pay €12.10 and start'}).click();
 await page.locator('#connected-trial').waitFor();
 assert.equal(await page.getByText('You are on the paid plan.',{exact:true}).count(),0);
 assert.equal(await move.count(),0);
 if(sibling){
  const saved=page.getByText('Payment pending.',{exact:true});
  await saved.waitFor();await page.reload();await saved.waitFor();
  assert.equal(await page.getByRole('status').locator('dashboard-status-dot[tone=warning]').count(),1);
  state='failed';await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await move.click();await page.getByRole('button',{name:'Pay €12.10 and start'}).waitFor();
  return;
 }
 await page.getByText('Payment pending.',{exact:true}).waitFor();
 state='failed';await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await move.waitFor();await page.getByText(/The payment did not go through/).waitFor();
 assert.equal(await page.locator('#connected-trial').getByRole('alert').count(),1);
});

test('Back from payment methods leaves one Billing entry in browser history',async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 await fixture(page,false,first,'trial');
 const billing='https://portal.test/account/billing';
 await page.goto(billing);
 await page.locator('#billing-venue').selectOption(first);
 await page.evaluate(()=>{history.replaceState(null,'','/account/venues');history.pushState(null,'','/account/billing');});
 await page.getByRole('button',{name:'Move to the paid plan'}).click();
 await page.getByRole('button',{name:'Back',exact:true}).click();
 await page.waitForURL(billing);
 await page.goBack();
 assert.equal(new URL(page.url()).pathname,'/account/venues');
});

test('Start keeps the amount pressed across tax save and asks again after a price change',async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 await fixture(page,false,first,'ended');
 const starts:string[]=[];
 let due=1210;
 await page.route(/\/billing\/(read|tax\/save|start)$/,route=>{
  const request=route.request();
  if(request.url().endsWith('/save'))due=2420;
  if(request.url().endsWith('/start')){
   starts.push(request.postDataJSON().dueNowCents);
   if(starts.length===1)return route.fulfill({status:409,json:{error:'conflict'}});
  }
  return route.fulfill({json:{venues:[{venueId:first,level:starts.length===2?'connected':'registered',planChosen:true,
   trial:null,canStartTrial:false,endedTrialLastDay:'2026-12-01',dueNowCents:due,
   connectedPrice:{currency:'EUR',netCents:due===1210?1000:2000,grossCents:due},paymentMethods:{selected:'card',setup:null},
   taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'}}]}});
 });
 await page.goto('https://portal.test/account/billing');
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await button('Move to the paid plan').click();
 await button('Pay €12.10 and start').click();
 await page.getByText('The amount due has changed.',{exact:true}).waitFor();
 assert.deepEqual(starts,['1210']);
 await button('Pay €24.20 and start').click();
 await page.getByText('You are on the paid plan.',{exact:true}).waitFor();
 assert.deepEqual(starts,['1210','2420']);
});

for(const interrupted of [true,false])test(interrupted?'retry a debit check without starting another setup':'return later to the same pending debit',async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(2500);
 const server=await fixture(page,false,first,'ended');
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await page.goto('https://portal.test/account/billing');await page.locator('#billing-venue').selectOption(first);
 await button('Move to the paid plan').click();await button('Direct debit').click();
 if(interrupted)await page.route('**/method/verify',route=>route.fulfill({status:503,json:{error:'temporarily_unavailable'}}),{times:1});
 await page.getByText('Return').click();
 if(interrupted){
  await page.getByText('Your direct debit could not be checked.').waitFor();
  assert.ok(await button('Direct debit').isVisible());
  await button('Try again').click();
 }
 await button('Check again').waitFor();
 assert.equal(await page.locator('.billing-pending').innerText(),'Your direct debit is not confirmed yet. You can close this page and come back later.');
 assert.equal(server.verifies,1);
 server.state='verified';
 await page.reload();
 await page.locator('wt-input[name=billingTax-address] input').waitFor();
 assert.equal(server.starts,1);assert.equal(server.verifies,2);
});

test('a saved choice after trial can Start when another venue already paid',async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(2500);
 await fixture(page,false,first,'ended');
 let started=false;
 await page.route(/\/billing\/(read|tax\/save|start)$/,route=>{
  if(route.request().url().endsWith('/start')){
   assert.equal(route.request().postDataJSON().dueNowCents,'0');started=true;
  }
  return route.fulfill({json:{venues:[{
  venueId:first,venueName:'River',level:started?'connected':'registered',trial:null,canStartTrial:false,endedTrialLastDay:'2026-12-01',
  connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},paymentMethods:{selected:'card',setup:null,lastFour:'7316'},
  taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'},planChosen:true,dueNowCents:0,
  firstPayment:{state:'succeeded',grossCents:1210}
 }]}});});
 await page.goto('https://portal.test/account/billing');await page.locator('#connected-trial').waitFor();
 assert.equal(await page.getByText('Payment pending.',{exact:true}).count(),0);
 await page.getByRole('button',{name:'Move to the paid plan'}).click();
 await page.getByRole('button',{name:'Start paid plan'}).click();
 await page.getByText('You are on the paid plan.',{exact:true}).waitFor();
 assert.equal(await page.getByText(/We have taken/).count(),0);
});

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
test(`${locale} ${theme} ${width}: Refresh distinguishes a refused debit after service from an immediate refusal`,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale,colorScheme:theme,viewport:{width,height:900}});page.setDefaultTimeout(3000);
 await fixture(page,false,first,'ended');
 let state='pending',started=true,retrying=false;
 await page.route('**/billing/read',route=>route.fulfill({json:{venues:[{
  venueId:first,venueName:'River',level:state==='pending'&&!retrying?'connected':'registered',planChosen:state==='pending',
  trial:null,canStartTrial:false,endedTrialLastDay:'2026-12-01',dueNowCents:state==='pending'?0:1210,
  connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},paymentMethods:{selected:'direct_debit',setup:null,lastFour:'6094'},
  taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'},
  debitLastDay:state==='pending'?'2027-03-17':undefined,debitSentOn:state==='pending'?'2027-02-18':undefined,firstPayment:{grossCents:1210,state},planEnded:state==='failed'&&started?true:undefined
 }]}}));
 await page.goto('https://portal.test/account/billing');
 const c=translations[locale],move=page.getByRole('button',{name:c.billingMove});
 await page.locator('#connected-trial').waitFor();
 assert.equal(await move.count(),0);
 const plan=page.locator('#connected-trial');
 assert.equal(await plan.getByText(locale==='en'?'Payment sent':'Pago enviado',{exact:true}).count(),1);
 assert.equal(await plan.locator('time[datetime="2027-02-18"]').count(),1);
 assert.equal(await plan.getByRole('button',{name:c.billingStop,exact:true}).count(),1);
 assert.equal(await page.getByText(c.billingPaymentPending,{exact:true}).count(),0);
 if(process.env.BILLING_METHOD_RECEIPT_DIR)await page.screenshot({path:`${process.env.BILLING_METHOD_RECEIPT_DIR}/sent-${locale}-${theme}-${width}.png`,fullPage:true});
 state='failed';
 await page.getByRole('button',{name:c.refreshSentReports,exact:true}).click();
 await move.waitFor();
 assert.equal(await plan.locator('time[datetime="2027-02-18"]').count(),0);
 const alert=page.locator('#connected-trial').getByRole('alert');
 assert.equal(await alert.innerText(),locale==='en'?'The payment did not go through, so the paid plan has ended.':'El pago no se ha realizado y el plan de pago ha terminado.');
 if(process.env.BILLING_METHOD_RECEIPT_DIR)await page.screenshot({path:`${process.env.BILLING_METHOD_RECEIPT_DIR}/ended-${locale}-${theme}-${width}.png`,fullPage:true});
 started=false;await page.reload();await move.waitFor();
 assert.equal(await alert.innerText(),c.billingNotPaid);
 retrying=true;state='pending';await page.reload();await plan.waitFor();
 assert.equal(await page.getByText(c.billingPaymentPending,{exact:true}).count(),1);
 if(process.env.BILLING_METHOD_RECEIPT_DIR)await page.screenshot({path:`${process.env.BILLING_METHOD_RECEIPT_DIR}/retry-${locale}-${theme}-${width}.png`,fullPage:true});
});

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
for(const kind of ['trial','paid','shared','debit','trial-debit','trial-shared'] as const)test('Cancel paid plan and return to '+kind+' '+locale+' '+theme+' '+width,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale,colorScheme:theme,viewport:{width,height:900}});page.setDefaultTimeout(2500);
 await fixture(page);
 const c=translations[locale],dir=process.env.BILLING_METHOD_RECEIPT_DIR;
 const picture=async(step:string)=>{
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(dir)await page.screenshot({animations:'disabled',path:`${dir}/${step}-${kind}-${locale}-${theme}-${width}.png`,fullPage:true});
 };
 let unavailable=false,finished=false,stopped=false,refuse=kind==='paid';
 const writes:string[]=[];
 await page.route('**/billing/{read,stop,keep}',route=>{
  const action=route.request().url().split('/').at(-1)!;
  if(action!=='read'){
   assert.deepEqual(route.request().postDataJSON(),{venueId:first});
   if(refuse){refuse=false;return route.fulfill({status:409,json:{error:'conflict'}});}
   writes.push(action);stopped=action==='stop';
   if(kind==='shared'&&stopped)return route.abort();
  }
  return route.fulfill({json:{venues:[{venueId:first,venueName:'River',planChangeUnavailable:unavailable?true:undefined,level:finished?'registered':'connected',canStartTrial:false,planChosen:!stopped&&!finished,
   trial:null,dueNowCents:0,connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},
   paymentMethods:{selected:'direct_debit',setup:null,lastFour:'6094'},taxProfile:{legalName:'Test business',address:'Office',taxNumber:'B12345674'},
   ...kind.startsWith('trial-')?{trial:{level:'connected',startedOn:'2026-12-03',endsOn:'2027-01-02',state:'active',extended:false},lastTrialWeek:true,
    ...kind==='trial-shared'?{sharedLastDay:'2027-02-01'}:{debitSentOn:'2027-01-01',debitLastDay:'2027-02-01',firstPayment:{state:'pending',grossCents:1210}}}
   :kind==='trial'?{trial:{level:'connected',startedOn:'2027-01-02',endsOn:'2027-02-01',state:'active',extended:false},lastTrialWeek:true}
    :stopped&&!unavailable?{stoppingOn:'2027-01-31'}:{},
   ...kind==='debit'?{debitSentOn:'2027-01-01',debitLastDay:'2027-01-31',firstPayment:{state:'pending',grossCents:1210}}
    :kind==='paid'?{lastPaidDay:'2027-01-31',firstPayment:{state:'succeeded',grossCents:1210}}:finished?{stoppedLastDay:'2027-01-31',endedTrialLastDay:'2026-12-01'}:kind==='shared'?{sharedLastDay:'2027-01-31'}:{}
  }]}});
 });
 await page.goto('https://portal.test/account/billing');
 const plan=page.locator('#connected-trial'),dialog=page.locator('.action-window');
 await plan.waitFor();
 if(kind==='trial-debit')assert.equal(await plan.locator('.billing-head b').innerText(),locale==='en'?'Connected, free trial':'Connected, periodo gratuito');
 if(kind==='trial-shared'||kind==='paid'||kind==='shared')assert.equal(await plan.locator('.billing-head b').innerText(),locale==='en'?'Connected, paid plan':'Connected, plan de pago');
 const stop=plan.getByRole('button',{name:c.billingStop,exact:true});
 assert.equal(await stop.count(),1);
 await stop.click();
 await dialog.getByRole('button',{name:c.connectAppBack,exact:true}).click();
 assert.deepEqual(writes,[]);
 await stop.click();
 if(kind.startsWith('trial-')){
  await page.mouse.move(0,0);await picture('question');
  assert.match(await dialog.innerText(),locale==='en'?/1\sFeb\s2027/:/1\sfeb\s2027/);
  assert.ok((await dialog.innerText()).includes(c.billingStopEffect));
  if(kind==='trial-shared')assert.match(await dialog.innerText(),locale==='en'?/The paid plan ends on/:/El plan de pago termina el/);
  return;
 }
 await dialog.getByText(locale==='en'?/31\sJan\s2027/:/31\sene\s2027/).first().waitFor();
 if(kind==='debit')await dialog.getByText(locale==='en'?/If the bank refuses it/:/Si el banco la rechaza/).waitFor();
 if(kind==='paid')assert.match(await dialog.innerText(),locale==='en'?/everything works until then/:/todo funciona hasta entonces/);
 if(kind==='trial')assert.match(await dialog.innerText(),locale==='en'?/you pay nothing/:/no pagas nada/);
 else assert.match(await dialog.innerText(),locale==='en'?/sales and invoices/:/ventas y facturas/);
 if(kind==='debit')assert.match(await dialog.innerText(),locale==='en'?/payment of 1\sJan\s2027 is on its way/:/pago del 1\sene\s2027 está en curso/);
 await picture('question');
 if(kind==='paid'){
  await dialog.locator('[data-confirm]').click();
  await dialog.getByText(c.requestFailed,{exact:true}).waitFor();
  await dialog.getByText(/River/).first().waitFor();
  await picture('refused-stop');
 }
 await dialog.locator('[data-confirm]').click();
 await dialog.waitFor({state:'hidden'});
 assert.deepEqual(writes,['stop']);
 await plan.getByRole('button',{name:kind==='trial'?c.billingMove:c.billingKeep,exact:true}).waitFor();
 await picture('stopped');
 if(kind==='trial'){
  assert.equal(await plan.locator('time[datetime="2027-01-31"]').count(),1);
  return;
 }
 if(kind==='debit')await plan.getByText(locale==='en'?/If the bank refuses it/:/Si el banco la rechaza/).waitFor();
 for(const label of [c.billingPrice,c.billingPaidUntil,c.billingIncludes])assert.equal(await plan.getByText(label,{exact:true}).count(),0);
 const keep=plan.getByRole('button',{name:c.billingKeep,exact:true});
 if(kind==='paid'){
  refuse=true;await keep.click();
  await plan.getByText(c.requestFailed,{exact:true}).waitFor();
  await picture('refused-keep');
 }
 await keep.click();await stop.waitFor();
 assert.equal(await page.evaluate(()=>document.activeElement?.tagName),'H1');
 assert.deepEqual(writes,['stop','keep']);
 await picture('kept');
 if(kind==='debit'){
  await stop.click();await dialog.locator('[data-confirm]').click();await keep.waitFor();
  unavailable=true;refuse=true;await keep.click();
  await keep.waitFor({state:'hidden'});
  assert.equal(await stop.count(),0);
  assert.equal(await plan.getByText(c.requestFailed,{exact:true}).count(),1);
  assert.deepEqual(writes,['stop','keep','stop']);
  await picture('expired-keep');
 }
 if(kind==='shared'){
  await stop.click();await dialog.locator('[data-confirm]').click();
  await plan.getByRole('button',{name:c.billingKeep,exact:true}).waitFor();
  finished=true;stopped=false;await page.reload();await plan.waitFor();
  assert.match(await plan.innerText(),locale==='en'?/The paid plan ended on 31\sJan\s2027/:/El plan de pago terminó el 31\sene\s2027/);
  await picture('ended');
 }
});

test('a trial card awaiting bank approval cannot be stopped or started again',async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 await fixture(page);
 await page.route('**/billing/read',route=>route.fulfill({json:{venues:[{
  venueId:first,level:'connected',trial:{level:'connected',startedOn:'2026-12-03',endsOn:'2027-01-02',state:'active',extended:false},
  lastTrialWeek:true,canStartTrial:false,planChosen:true,dueNowCents:0,connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},
  taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'},
  paymentMethods:{selected:'card',setup:null,lastFour:'7316'},firstPayment:{grossCents:1210,state:'pending'}
 }]}}));
 await page.goto('https://portal.test/account/billing');
 await page.getByText('Payment pending.',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/Cancel paid plan|Move to the paid plan/}).count(),0);
 assert.equal(await page.getByRole('region',{name:'Payment method'}).count(),0);
 await page.getByRole('button',{name:'Refresh',exact:true}).waitFor();
});

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
for(const mode of (locale==='en'&&theme==='light'&&width===390?['close','iframe','browser','unavailable']:['close','unavailable']))
test('bank form closes and reopens without charging twice '+locale+' '+theme+' '+width+' '+mode,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const context=await localContext(browser,{locale,colorScheme:theme,viewport:{width,height:844}});
 const bankStep={mechanism:mode==='browser'?['browser']:['iframe','browser'],method:'POST',redirect_url:'https://portal.test/account/billing/bank-return',url:'https://eu-test.oppwa.com/challenge',payload:{token:'test + &'}};
 let starts=0,reads=0,approved=false,refused=false;
 const posts:string[]=[];
 let release!:()=>void;const ready=new Promise<void>(resolve=>release=resolve);
 await context.route(bankStep.url,async route=>{
  if(mode==='close'&&width===390)await ready;
  const request=route.request();assert.equal(request.frame().parentFrame(),mode==='browser'?null:page.mainFrame());posts.push(request.method()+' '+request.url()+' '+request.postData());
  return route.fulfill({contentType:'text/html',body:'<!doctype html><p>Synthetic bank</p><a href="https://portal.test/account/billing/bank-return?reference=test">Approve</a>'});
 });
 const page=await context.newPage();page.setDefaultTimeout(3000);
 await fixture(page);
 const c=translations[locale],button=(name:string)=>page.getByRole('button',{name,exact:true});
 await page.route('https://portal.test/account/billing/bank-return*',async route=>{
  const response=portalResponse(new Request(route.request().url()),new Map(),true);
  await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
 });
 await page.route('https://portal.test/account/billing',route=>route.fulfill({headers:portalSecurityHeaders(true),contentType:'text/html',
  body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="portal" class="portal"></div><script src="/app.js"></script>'}));
 await page.route(/\/billing\/(read|tax\/save|start)$/,route=>{
  if(route.request().url().endsWith('/start'))starts++;
  if(route.request().url().endsWith('/read'))reads++;
  return route.fulfill({json:{venues:[{venueId:first,venueName:'River',level:'connected',canStartTrial:false,lastTrialWeek:true,
   trial:{level:'connected',startedOn:'2026-12-03',endsOn:'2027-01-02',state:'active',extended:false},
   planChosen:!!starts&&!refused,dueNowCents:starts&&!refused?0:1210,connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},
   paymentMethods:{selected:'card',setup:null,lastFour:'7316'},taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'},
   firstPayment:starts?{grossCents:1210,...approved?{state:'succeeded'}:refused?{state:'failed'}:{state:'pending',bankStep:mode==='unavailable'?'unavailable':bankStep}}:undefined}]}});
 });
 await page.goto('https://portal.test/account/billing');
 await button(c.billingMove).click();await button(locale==='en'?'Pay €12.10 and start':'Pagar 12,10 € y empezar').click();
 const dir=process.env.BILLING_METHOD_RECEIPT_DIR;
 const picture=async(step:string)=>{
  await page.mouse.move(0,0);
  if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:dir+'/'+step+'-'+locale+'-'+theme+'-'+width+'.png',fullPage:true});}
 };
 if(mode==='unavailable'){
  await page.getByText(c.requestFailed,{exact:true}).waitFor();
  assert.equal(await button(c.billingMove).count(),0);
  await picture('unavailable');
  assert.equal(await page.locator('#connected-trial > wt-form-actions').getByRole('alert').count(),1);
  assert.equal(await page.locator('wt-form-actions').getByRole('alert').count(),1);
  refused=true;await button(c.refreshSentReports).click();
  await button(c.billingMove).waitFor();
  await picture('refused');
  assert.equal(posts.length,0);assert.equal(starts,1);return;
 }
 if(mode!=='close'){
  const bank=mode==='browser'?page:page.frameLocator('iframe');
  await bank.getByText('Synthetic bank').waitFor();
  approved=true;
  await bank.getByText('Approve').click();
  await page.getByText(c.billingDone,{exact:false}).waitFor();
  assert.equal(starts,1);assert.equal(posts.length,1);assert.equal(reads,2);return;
 }
 const form=page.frameLocator('iframe').getByText('Synthetic bank');
 const waiting=page.locator('wt-modal').getByText(c.wait,{exact:true});
 if(width===390){
  try{await waiting.waitFor();}finally{release();}
 }
 for(const step of ['bank','reopened']){
  await form.waitFor();
  assert.equal(await waiting.isVisible(),false);
  assert.equal(await page.locator('iframe').evaluate(element=>getComputedStyle(element).backgroundColor),'rgb(255, 255, 255)');
  assert.equal(await page.locator('wt-modal [part=body]').evaluate(body=>body.scrollHeight-body.clientHeight),0);
  const frame=(await page.locator('iframe').boundingBox())!;
  const gap=(await page.locator('wt-modal wt-form-actions wt-button').boundingBox())!.y-frame.y-frame.height;
  assert.ok(gap>=0&&gap<60,'Space below the bank form '+gap);
  if(step==='bank')await picture(step);
  if(step==='reopened'&&width===390){
   await form.evaluate(element=>element.style.height='1500px');
   await page.frameLocator('iframe').getByText('Approve').scrollIntoViewIfNeeded();
   assert.ok(await form.evaluate(element=>element.ownerDocument.documentElement.scrollTop>0));
   assert.equal((await page.locator('iframe').boundingBox())!.y,frame.y);
   await picture('tall-bank');
  }
  approved=step==='reopened'&&width===390;
  const before=reads;
  await page.locator('wt-modal').getByRole('button',{name:c.close,exact:true}).last().click();
  await form.waitFor({state:'detached'});
  if(step==='bank'){
   await page.getByText(c.billingPaymentPending,{exact:true}).waitFor();
   const confirm=button(locale==='en'?'Confirm payment':'Confirmar pago');
   const box=(await confirm.boundingBox())!;
   assert.ok((await page.locator('#connected-trial').locator('..').boundingBox())!.y>box.y+box.height);
   assert.equal(await page.locator('#connected-trial .billing-head b').innerText(),locale==='en'?'Connected, free trial':'Connected, periodo gratuito');
   await picture('pending');await confirm.click();
  }else{
   if(!approved){
    await button(locale==='en'?'Confirm payment':'Confirmar pago').waitFor();
    approved=true;
    await button(c.refreshSentReports).click();
   }
   await page.getByText(c.billingDone,{exact:false}).waitFor();
   assert.equal(await page.locator('#connected-trial .billing-head b').innerText(),locale==='en'?'Connected, paid plan':'Connected, plan de pago');
  }
  assert.equal(reads,before+(step==='reopened'&&width!==390?2:1));
 }
 assert.equal(starts,1);
 assert.deepEqual(posts,Array(2).fill('POST https://eu-test.oppwa.com/challenge token=test+%2B+%26'));
});

for(const prior of [true,false])test('a trial venue can pay when the other venue’s debit fails, prior refusal '+prior,async t=>{
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await localPage(browser,{locale:'en'});page.setDefaultTimeout(3000);
 await fixture(page);
 let pending=true;
 await page.route('**/billing/read',route=>route.fulfill({json:{venues:[{
  venueId:first,level:'connected',trial:{level:'connected',startedOn:'2026-12-03',endsOn:'2027-01-02',state:'active',extended:false},
  firstPayment:prior?{grossCents:1210,state:'failed'}:undefined,
  lastTrialWeek:true,canStartTrial:false,planChosen:true,dueNowCents:pending?0:1210,...pending?{paymentPending:true}:{},
  connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210},taxProfile:{legalName:'Test business',address:'Venue street',taxNumber:'B12345674'},
  paymentMethods:{selected:'card',setup:null,lastFour:'7316'}
 }]}}));
 await page.goto('https://portal.test/account/billing');await page.locator('#connected-trial').waitFor();
 const move=page.getByRole('button',{name:'Move to the paid plan'});
 assert.equal(await move.count(),0);
 pending=false;
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await move.click();
 await page.getByRole('button',{name:'Pay €12.10 and start'}).waitFor();
});
