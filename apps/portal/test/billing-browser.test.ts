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
  const c=translations[locale];let starts=0,reads=0,schedules=0;
  const fresh='2099-01-01T00:00:00.000Z';
  const needsProof=theme==='light'&&width===390;
  let freshUntil:string|null=needsProof?null:fresh;
  const dates={effectiveEndAt:'2026-12-07T00:00:00.000Z',deadlineAt:'2027-03-07T00:00:00.000Z'};
  const hosted='33333333-3333-4333-8333-333333333333',usedTrial='44444444-4444-4444-8444-444444444444';
  const free='55555555-5555-4555-8555-555555555555';
  const registered={level:'registered',trial:null as unknown,canStartTrial:true};
  const connectedPrice={currency:'EUR',netCents:1000,grossCents:1210};
  let venues=[
   {venueId:first,venueName:'Juniper Café',...registered},
   {venueId:second,venueName:'Juniper Café',...registered,connectedPrice},
   {venueId:hosted,...registered,level:'hosted',canStartTrial:false,connectedPrice},
   {venueId:usedTrial,...registered,canStartTrial:false,connectedPrice},
   {venueId:free,venueName:'Café Roble',...registered,connectedPrice:{...connectedPrice,netCents:0,grossCents:0}},
  ];
  await page.route('https://portal.test/account/billing',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
   if(path.endsWith('/action-proof'))return route.fulfill({json:{methods:['app','recovery'],freshUntil}});
   if(path.endsWith('/action-proof/factor')){freshUntil=fresh;return route.fulfill({status:204});}
   if(path.endsWith('/billing/read')){reads++;return route.fulfill({json:{venues}});}
   if(path.endsWith('/billing/start-trial')){
    starts++;assert.deepEqual(route.request().postDataJSON(),{venueId:second});
    venues=venues.map(v=>v.venueId===second?{...v,level:'connected',canStartTrial:false,trial:{level:'connected',startedOn:'2026-11-07',endsOn:'2026-12-07',state:'active',extended:false},backupEnd:{...dates,scheduled:false}}:v);
    return route.fulfill({json:{venues}});
   }
   if(path.endsWith('/billing/schedule-test-backup-end')){
    schedules++;assert.deepEqual(route.request().postDataJSON(),{venueId:second,trialEndsOn:'2026-12-07'});
    if(needsProof&&schedules===1){freshUntil=null;return route.fulfill({status:403,json:{error:'proof_required'}});}
    return route.fulfill({json:{venueId:second,...dates}});
   }
   return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/billing');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  const section=page.getByRole('region',{name:c.billingTitle,exact:true});await section.waitFor();
  const price=section.getByText(locale==='en'?'€10.00/month + VAT (€12.10)':'10,00 €/mes + IVA (12,10 €)',{exact:true});
  const timing=section.getByText(locale==='en'
   ?'In live service, we charge your saved payment method when your business’s first paid venue finishes its trial. Without one, the venue returns to Registered.'
   :'En el servicio real, cobramos con tu método de pago guardado al terminar la prueba del primer local de pago de tu empresa. Sin él, el local vuelve a Registered.',{exact:true});
  assert.equal(await price.count(),0);
  assert.equal(await timing.count(),0);
  const venueChoice=section.getByRole('combobox',{name:c.billingVenue,exact:true});
  assert.deepEqual(await venueChoice.locator('option').allTextContents(),[
   'Juniper Café · 11111111','Juniper Café · 22222222',
   `${c.venueTitle} · 33333333`,`${c.venueTitle} · 44444444`,'Café Roble',
  ]);

  for(const venueId of [hosted,usedTrial]){
   await venueChoice.selectOption(venueId);
   await section.getByText(venueId,{exact:true}).waitFor();
   await section.getByText(c.billingIneligible,{exact:true}).waitFor();
   assert.equal(await price.count(),0);
   assert.equal(await timing.count(),0);
  }
  await venueChoice.selectOption(free);
  await section.getByText(locale==='en'?'€0.00/month + VAT (€0.00)':'0,00 €/mes + IVA (0,00 €)',{exact:true}).waitFor();
  assert.equal(await timing.count(),0);
  await venueChoice.selectOption(second);
  await price.waitFor();
  await timing.waitFor();
  if(width===390)for(const label of [c.billingRefresh,c.billingStart]){
   const lines=await page.locator('wt-button').filter({hasText:label}).first().evaluate(el=>{
    const range=document.createRange();range.selectNodeContents(el);return range.getClientRects().length;
   });
   assert.equal(lines,1,label);
  }
  const start=section.getByRole('button',{name:c.billingStart,exact:true});await start.focus();await page.keyboard.press('Enter');
  await section.locator('time').waitFor();assert.equal(starts,1);assert.equal(reads,1);
  await price.waitFor();
  await timing.waitFor();
  assert.equal(await section.locator('time').getAttribute('datetime'),'2026-12-06');
  assert.equal(await section.locator('time').textContent(),locale==='en'?'6 Dec 2026':'6 dic 2026');
  assert.equal(await section.getByRole('button',{name:c.billingStart,exact:true}).count(),0);
  await section.getByRole('button',{name:c.billingRefresh,exact:true}).click();await page.waitForFunction(()=>(window as any).app.billing.pending===false);
  assert.equal(reads,2);assert.equal(starts,1);assert.equal(await section.locator('time').getAttribute('datetime'),'2026-12-06');
  const schedule=section.getByRole('button',{name:locale==='en'?'Schedule end of test backups':'Programar el fin de las copias de prueba',exact:true});
  await schedule.click();
  const dialog=page.locator('.action-window');
  const confirm=dialog.getByRole('button',{name:locale==='en'?'Confirm schedule':'Confirmar fechas',exact:true});
  await confirm.waitFor();assert.equal(schedules,0);
  assert.equal(await dialog.locator('dd').first().evaluate(el=>getComputedStyle(el).fontWeight),'700');
  await dialog.getByText(c.billingBackupFixed,{exact:true}).waitFor();
  await dialog.getByText('Juniper Café · 22222222',{exact:true}).waitFor();
  for(const value of Object.values(dates))assert.match((await dialog.locator(`time[datetime="${value}"]`).textContent())??'',/\b0{1,2}:00 UTC$/);
  await dialog.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  await dialog.waitFor({state:'detached'});
  assert.equal(schedules,0);
  await schedule.click();
  if(needsProof){
   await confirm.waitFor();
   await page.evaluate(([other,original])=>{const billing=(window as any).app.billing;billing.select(other);billing.select(original);},[first,second]);
   await dialog.waitFor({state:'detached'});
   assert.equal(schedules,0);
   await schedule.click();
  }
  if(locale==='en'&&theme==='dark'&&width===390){
   await page.route('**/api/account/billing/schedule-test-backup-end',route=>route.abort(),{times:1});
   await page.route('**/api/account/billing/read',route=>route.abort(),{times:1});
   await confirm.click();
   await section.getByRole('alert').waitFor();
   await page.waitForFunction(()=>document.querySelector('#connected-trial wt-form-actions')?.shadowRoot?.activeElement?.hasAttribute('data-error'));
   assert.equal(await schedule.count(),0);
   await section.getByRole('button',{name:c.billingRefresh,exact:true}).click();
   await schedule.click();await confirm.waitFor();
  }
  if(process.env.BILLING_RECEIPT_DIR){await mkdir(process.env.BILLING_RECEIPT_DIR,{recursive:true});await confirm.scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.BILLING_RECEIPT_DIR}/${locale}-${theme}-${width}-confirm.png`,fullPage:true});}
  await confirm.click();
  if(needsProof)for(const attempts of [0,1]){
   const field=dialog.locator('wt-input[name=actionProofCode] input');
   await field.waitFor();
   await dialog.getByRole('dialog',{name:c.billingBackupProof}).waitFor();
   if(process.env.BILLING_RECEIPT_DIR&&!attempts)await page.screenshot({path:`${process.env.BILLING_RECEIPT_DIR}/${locale}-${theme}-${width}-verify.png`});
   assert.equal(schedules,attempts);
   const expired=attempts?undefined:page.waitForResponse(response=>response.url().endsWith('/billing/schedule-test-backup-end')&&response.status()===403);
   await field.fill('11111111222222223333333344444444');
   await dialog.locator('[data-confirm]:not([aria-disabled=true])').getByRole('button',{name:c.factorVerify,exact:true}).click();
   await expired;
  }
  await section.getByText(locale==='en'?'End of test backups scheduled':'Fin de las copias de prueba programado',{exact:true}).waitFor();
  assert.equal(schedules,needsProof?2:1);assert.equal(await schedule.count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>(await (window as any).axe.run(document)).violations)).map((v:any)=>({id:v.id,nodes:v.nodes.map((n:any)=>n.target)})),[]);
  if(process.env.BILLING_RECEIPT_DIR){await mkdir(process.env.BILLING_RECEIPT_DIR,{recursive:true});await section.screenshot({path:`${process.env.BILLING_RECEIPT_DIR}/${locale}-${theme}-${width}.png`});}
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
    const start=page.getByRole('link',{name:'Start free trial',exact:true});
    await start.click();
    await page.waitForURL('**/account/billing');
    assert.equal(started,undefined);
    assert.equal(await page.getByRole('combobox',{name:'Venue',exact:true}).inputValue(),second);
    const submission=page.waitForResponse('**/billing/start-trial');
    await page.getByRole('button',{name:'Start free trial',exact:true}).click();
    await submission;
    assert.deepEqual(started,{venueId:second});
  } finally { await browser.close(); }
});

for(const status of [403,503])test(`unavailable trial chooser ${status} adds no refused-account panel`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();page.setDefaultTimeout(4000);
  await page.route('https://portal.test/account/billing',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/session'))return route.fulfill({json:{accountId:'ordinary',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[]}});
   return route.fulfill({status:path.endsWith('/billing/read')?status:503,json:{error:path.endsWith('/billing/read')&&status===403?'permission_denied':'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/billing');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  await page.waitForFunction(()=>{const billing=(window as any).app.billing;return billing.loadAttempted&&!billing.pending;});
  assert.equal(await page.getByRole('region',{name:translations.en.billingTitle,exact:true}).count(),0);
  await page.getByText('We could not load billing details.',{exact:true}).waitFor();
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
