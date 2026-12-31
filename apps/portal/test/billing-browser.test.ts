import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import axe from 'axe-core';
import {translations} from '../src/locale.ts';

const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
const bundle=await build({stdin:{contents:`import {applyTokens} from '@waitron-io/ui-core/tokens';import {PortalApp} from './src/app.ts';applyTokens(document.body);window.app=new PortalApp(document.querySelector('#portal'));`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: account can start a trial without an installation`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,colorScheme:theme,timezoneId:'Europe/Madrid',viewport:{width,height:900}});page.setDefaultTimeout(4000);
  const c=translations[locale];let starts=0,reads=0;
  const dates={effectiveEndAt:'2026-12-07T00:00:00.000Z',deadlineAt:'2027-03-07T00:00:00.000Z'};
  const hosted='33333333-3333-4333-8333-333333333333',usedTrial='44444444-4444-4444-8444-444444444444';
  const free='55555555-5555-4555-8555-555555555555';
  const registered={level:'registered',trial:null as unknown,canStartTrial:true};
  const connectedPrice={currency:'EUR',netCents:1000,grossCents:1210};
  let venues=[
   {venueId:first,venueName:'Juniper Café',...registered},
   {venueId:second,venueName:'Juniper Café',...registered,connectedPrice},
   {venueId:hosted,...registered,level:'hosted',canStartTrial:false,connectedPrice},
   {venueId:usedTrial,...registered,canStartTrial:false,connectedPrice,endedTrialLastDay:'2028-02-29'},
   {venueId:free,venueName:'Café Roble',...registered,connectedPrice:{...connectedPrice,netCents:0,grossCents:0}},
  ];
  await page.route('https://portal.test/account/billing',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
   if(path.endsWith('/action-proof'))return route.fulfill({json:{methods:['app','recovery'],freshUntil:'2099-01-01T00:00:00.000Z'}});
   if(path.endsWith('/billing/read')){reads++;return route.fulfill({json:{venues}});}
   if(path.endsWith('/billing/start-trial')){
    starts++;assert.deepEqual(route.request().postDataJSON(),{venueId:second});
    venues=venues.map(v=>v.venueId===second?{...v,level:'connected',canStartTrial:false,trial:{level:'connected',startedOn:'2026-11-07',endsOn:'2026-12-07',state:'active',extended:false},backupEnd:{...dates,scheduled:false}}:v);
    return route.fulfill({json:{venues}});
   }
   return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/billing');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  const section=page.getByRole('region',{name:c.billingTitle,exact:true});await section.waitFor();
  const refresh=page.getByRole('main').getByRole('button',{name:locale==='en'?'Refresh':'Actualizar',exact:true});
  assert.equal(await refresh.count(),1);
  const title=await page.getByRole('heading',{level:1}).boundingBox();
  const control=await refresh.boundingBox();
  assert.ok(title&&control&&control.x>=title.x+title.width&&control.y<=title.y+title.height&&control.y+control.height>=title.y);
  const price=section.getByText(locale==='en'?'€10.00/month + VAT (€12.10)':'10,00 €/mes + IVA (12,10 €)',{exact:true});
  const timing=section.getByText(locale==='en'
   ?'In live service, we charge your saved payment method when your business’s first paid venue finishes its trial. Without one, the venue returns to Registered.'
   :'En el servicio real, cobramos con tu método de pago guardado al terminar la prueba del primer local de pago de tu empresa. Sin él, el local vuelve a Registered.',{exact:true});
  const services=section.getByText(locale==='en'?'Includes remote access, backups, guest menus and menu translation.':'Incluye acceso remoto, copias de seguridad, carta para clientes y traducción de la carta.',{exact:true});
  const offer=section.getByText(locale==='en'?'Try Connected free for 30 days':'Connected gratis durante 30 días',{exact:true});
  assert.equal(await offer.count(),1);
  assert.equal(await services.count(),1);
  assert.equal(await price.count(),0);
  assert.equal(await timing.count(),0);
  assert.equal(await section.getByText('Juniper Café',{exact:true}).count(),0);
  assert.equal(await section.getByRole('heading',{name:'Plan',exact:true}).count(),1);
  assert.equal(await section.getByText(locale==='en'?'Registered, free':'Registered, gratis',{exact:true}).count(),1);
  assert.equal(await section.getByRole('combobox').count(),0);
  const venueChoice=page.getByRole('combobox',{name:c.billingVenue,exact:true});
  assert.deepEqual(await venueChoice.locator('option').allTextContents(),[
   'Juniper Café · 11111111','Juniper Café · 22222222',
   `${c.venueTitle} · 33333333`,`${c.venueTitle} · 44444444`,'Café Roble',
  ]);

  for(const venueId of [hosted,usedTrial]){
   await venueChoice.selectOption(venueId);
   assert.equal(await venueChoice.inputValue(),venueId);
   assert.equal(await section.getByText(venueId,{exact:true}).count(),0);
   assert.equal(await offer.count(),0);
   assert.equal(await services.count(),0);
   if(venueId===hosted){
    assert.equal(await section.getByText('Hosted',{exact:true}).count(),1);
    assert.equal(await section.getByText(c.billingIneligible,{exact:true}).count(),0);
   }
   else {
    assert.equal(await section.getByText(locale==='en'?'The free trial of Connected ended on 29 Feb 2028. Your tills keep working.':'El periodo gratuito de Connected terminó el 29 feb 2028. Tus cajas siguen funcionando.',{exact:true}).count(),1);
    assert.equal(await section.getByRole('button',{name:locale==='en'?'Start free trial':'Iniciar periodo gratuito',exact:true}).count(),0);
   }
   assert.equal(await price.count(),0);
   assert.equal(await timing.count(),0);
  }
  await venueChoice.selectOption(free);
  await section.getByText(locale==='en'?'€0.00/month + VAT (€0.00)':'0,00 €/mes + IVA (0,00 €)',{exact:true}).waitFor();
  assert.equal(await timing.count(),0);
  await venueChoice.selectOption(second);
  await price.waitFor();
  assert.equal(await timing.count(),0);
  assert.equal(await services.count(),1);
  assert.equal(await section.getByText(locale==='en'?'No card needed. You pay nothing unless you move to the paid plan.':'Sin tarjeta. No pagas nada si no pasas al plan de pago.',{exact:true}).count(),1);
  if(width===390)for(const label of [locale==='en'?'Start free trial':'Iniciar periodo gratuito']){
   const lines=await page.locator('wt-button').filter({hasText:label}).first().evaluate(el=>{
    const range=document.createRange();range.selectNodeContents(el);return range.getClientRects().length;
   });
   assert.equal(lines,1,label);
  }
  const start=section.getByRole('button',{name:locale==='en'?'Start free trial':'Iniciar periodo gratuito',exact:true});await start.focus();await page.keyboard.press('Enter');
  await section.locator('time').waitFor();assert.equal(starts,1);assert.equal(reads,1);
  await price.waitFor();
  assert.equal(await timing.count(),0);
  assert.equal(await offer.count(),0);
  assert.equal(await services.count(),1);
  assert.equal(await section.getByText(locale==='en'?'You pay nothing unless you move to the paid plan.':'No pagas nada si no pasas al plan de pago.',{exact:true}).count(),1);
  assert.equal(await section.getByText(locale==='en'?'Connected, free trial':'Connected, periodo gratuito',{exact:true}).count(),1);
  assert.deepEqual(await section.locator('dt').allTextContents(),locale==='en'?['Last trial day','After the trial']:['Último día gratuito','Después']);
  assert.deepEqual(await section.locator('dd').allTextContents(),[locale==='en'?'6 Dec 2026':'6 dic 2026',await price.textContent()]);
  assert.equal(await section.locator('time').getAttribute('datetime'),'2026-12-06');
  assert.equal(await section.locator('time').textContent(),locale==='en'?'6 Dec 2026':'6 dic 2026');
  assert.equal(await section.getByRole('button',{name:locale==='en'?'Start free trial':'Iniciar periodo gratuito',exact:true}).count(),0);
  await refresh.click();await page.waitForFunction(()=>(window as any).app.billing.pending===false);
  assert.equal(reads,2);assert.equal(starts,1);assert.equal(await section.locator('time').getAttribute('datetime'),'2026-12-06');
  const schedule=section.getByRole('button',{name:locale==='en'?'Schedule end of test backups':'Programar el fin de las copias de prueba',exact:true});
  assert.equal(await schedule.count(),0);
  for(const value of Object.values(dates))assert.equal(await section.locator('time[datetime="'+value+'"]').count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>(await (window as any).axe.run(document)).violations)).map((v:any)=>({id:v.id,nodes:v.nodes.map((n:any)=>n.target)})),[]);
  if(process.env.BILLING_RECEIPT_DIR){await mkdir(process.env.BILLING_RECEIPT_DIR,{recursive:true});await page.screenshot({path:`${process.env.BILLING_RECEIPT_DIR}/${locale}-${theme}-${width}.png`});}
  venues=[];
  await refresh.click();
  const main=page.getByRole('main');
  await main.getByText(locale==='en'?'You have no venues.':'No tienes ningún local.',{exact:true}).waitFor();
  assert.equal(await main.getByRole('link',{name:c.venues,exact:true}).getAttribute('href'),'/account/venues');
  assert.equal(await section.count(),0);
  if(process.env.BILLING_RECEIPT_DIR)await page.screenshot({path:`${process.env.BILLING_RECEIPT_DIR}/empty-${locale}-${theme}-${width}.png`});
 }finally{await browser.close();}
});

test('Remote access offers an explicit trial for the eligible connected box', async () => {
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage({locale:'en'});
    page.setDefaultTimeout(3000);
    const services=['continuous_backup','remote_access','retained_snapshots'].map(service=>({
      service,state:'unconfigured',health:'unknown',failure:null,observedAt:null
    }));
    const installation=(venueId:string,revokedAt:string|null=null)=>({
      installationId:venueId,venueId,organisationId:first,legalBusinessId:first,environment:'test',
      revision:0,revokedAt,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,services
    });
    const usedTrial='33333333-3333-4333-8333-333333333333';
    const stopped='44444444-4444-4444-8444-444444444444';
    const connected='55555555-5555-4555-8555-555555555555';
    let started:unknown;
    await page.route('https://portal.test/account/venues/'+second+'/remote-access',route=>route.fulfill({
      contentType:'text/html',body:'<!doctype html><div id="portal" class="portal"></div>'
    }));
    await page.route('**/api/account/**',route=>{
      const endpoint=new URL(route.request().url()).pathname.slice('/api/account'.length);
      if(endpoint==='/session'||endpoint==='/session/activity')return route.fulfill({
        json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z',billingTrialAvailable:true}
      });
      if(endpoint==='/installations')return route.fulfill({json:{installations:[installation(second),installation(usedTrial),installation(stopped,'2026-11-19T00:00:00Z'),installation(connected)]}});
      const venues=[
        {venueId:first,level:'registered',trial:null,canStartTrial:true},
        {venueId:second,level:'registered',trial:null,canStartTrial:true},
        {venueId:usedTrial,level:'registered',trial:null,canStartTrial:false},
        {venueId:stopped,level:'registered',trial:null,canStartTrial:true},
        {venueId:connected,level:'connected',trial:null,canStartTrial:true}
      ];
      if(endpoint==='/billing/read')return route.fulfill({json:{venues}});
      if(endpoint==='/billing/start-trial'){
        started=route.request().postDataJSON();
        return route.fulfill({json:{venues}});
      }
      return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
    });
    await page.goto('https://portal.test/account/venues/'+second+'/remote-access');
    await page.addScriptTag({content:bundle.outputFiles[0]!.text});
    const start=page.getByRole('button',{name:'Start free trial',exact:true});
    const reread=page.waitForResponse('**/api/account/billing/read');
    await start.click();
    await page.waitForURL('**/account/billing');
    await reread;
    await page.waitForFunction(()=>!(window as any).app.billing.pending);
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'connected-trial-start');
    assert.equal(started,undefined);
    assert.equal(await page.getByRole('combobox',{name:'Venue',exact:true}).inputValue(),second);
    const submission=page.waitForResponse('**/billing/start-trial');
    await page.getByRole('button',{name:'Start free trial',exact:true}).click();
    await submission;
    assert.deepEqual(started,{venueId:second});
  } finally { await browser.close(); }
});

for(const status of [0,403,503])test(`Billing read ${status} offers only the available actions`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();page.setDefaultTimeout(4000);
  await page.route('https://portal.test/account/billing',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/session'))return route.fulfill({json:{accountId:'ordinary',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
   if(path.endsWith('/billing/read')&&!status)return route.abort();
   return route.fulfill({status:path.endsWith('/billing/read')?status:503,json:{error:path.endsWith('/billing/read')&&status===403?'permission_denied':'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/billing');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  await page.waitForFunction(()=>{const billing=(window as any).app.billing;return billing.loadAttempted&&!billing.pending;});
  assert.equal(await page.getByRole('region',{name:translations.en.billingTitle,exact:true}).count(),0);
  const main=page.getByRole('main');
  if(status===403){
   assert.equal(await main.getByText('This account cannot view billing.',{exact:true}).count(),1);
   assert.equal(await main.locator('.permission-actions a').getAttribute('href'),'/account/settings');
   assert.equal(await main.getByRole('button',{name:'Sign out',exact:true}).count(),1);
   assert.equal(await main.getByRole('button',{name:'Try again'}).count(),0);
   return;
  }
  assert.equal(await main.getByRole('alert').filter({hasText:status?'Billing could not be loaded.':'Can’t reach Waitron Cloud.'}).count(),1);
  assert.equal(await page.getByRole('button',{name:'Try again',exact:true}).isEnabled(),true);
 }finally{await browser.close();}
});

for(const hint of [undefined,false,'true'])test(`ordinary or malformed discovery ${JSON.stringify(hint)} never requests billing, including activity`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();page.setDefaultTimeout(4000);let reads=0,activities=0;
  await page.route('https://portal.test/account/billing',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/session')||path.endsWith('/session/activity')){
    if(path.endsWith('/activity'))activities++;
    return route.fulfill({json:{accountId:'ordinary',expiresAt:new Date(Date.now()+3600000).toISOString(),...(hint===undefined?{}:{billingTrialAvailable:hint})}});
   }
   if(path.endsWith('/billing/read'))reads++;
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
   return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/billing');await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  await page.waitForFunction(()=>['authenticated','unavailable'].includes((window as any).app.session.state.kind));
  if(hint===undefined){
   await page.waitForURL('https://portal.test/account');
   const activity=page.waitForResponse('**/session/activity');await page.keyboard.press('Tab');await activity;
  }
  await page.waitForLoadState('networkidle');
  assert.equal(reads,0);assert.equal(activities,hint===undefined?1:0);
  assert.equal(await page.getByRole('region',{name:translations.en.billingTitle,exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>(window as any).app.session.state.kind),hint===undefined?'authenticated':'unavailable');
 }finally{await browser.close();}
});

for(const retain of [false,true])test(`activity ${retain?'retains discovery':'fences a late billing read and allows one new read when discovery returns'}`,async()=>{
 const browser=await chromium.launch({headless:true});let release!:()=>void;
 const reply=new Promise<void>(resolve=>{release=resolve;});
 try{
  const page=await browser.newPage();page.setDefaultTimeout(4000);let reads=0,hint=true;
  await page.route('https://portal.test/account/billing',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+3600000).toISOString(),...(hint?{billingTrialAvailable:true}:{})}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
   if(path.endsWith('/billing/read')){reads++;if(reads===1)await reply;return route.fulfill({json:{venues:[{venueId:first,level:'registered',trial:null,canStartTrial:true}]}});}
   return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/billing');await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  await page.waitForFunction(()=>(window as any).app.billing.pending);
  hint=retain;const activity=page.waitForResponse('**/session/activity');await page.keyboard.press('Tab');await activity;
  await page.waitForFunction((expected)=>(window as any).app.session.state.billingTrialAvailable===expected,retain?true:undefined);
  release();await page.waitForLoadState('networkidle');
  const section=page.getByRole('region',{name:translations.en.billingTitle,exact:true});
  assert.equal(reads,1);assert.equal(await section.count(),retain?1:0);
  if(!retain){
   assert.deepEqual(await page.evaluate(()=>(window as any).app.billing.venues),[]);
   hint=true;await page.evaluate(()=>(window as any).app.session.check());
   await page.getByRole('navigation',{name:translations.en.accountNav}).getByRole('link',{name:'Billing',exact:true}).click();
   await section.waitFor();
   await page.waitForLoadState('networkidle');assert.equal(reads,2);
  }
 }finally{release();await browser.close();}
});
