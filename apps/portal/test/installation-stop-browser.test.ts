import {openNavigation} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const first='20000000-0000-4000-8000-000000000001',second='20000000-0000-4000-8000-000000000002';
const initial=[first,second].map((id,index)=>({
 installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'test',revision:0,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,
 overview:{organisationName:index?'Z second organisation':'A first organisation',businessName:'Fixture SL',venueName:index?'Second venue':'First venue',countryCode:'ES',latestSnapshotAt:null,verifiedSnapshotAt:null,charges:'now' as 'now'|'after_trial'|undefined},
 services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'unconfigured',health:'unknown',failure:null,observedAt:null})),
}));
const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app=new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: Account refresh reconciles the removal prompt`,async t=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:900}});page.setDefaultTimeout(4000);
  const stamp='2026-10-24T00:00:00.000Z';
  const initialRows=initial.map((row,index)=>({...row,revokedAt:index===0?stamp:null,portalRemovedAt:null as string|null}));
  let installations=initialRows,loseRemovalReply=false;const writes:unknown[]=[];
  const checkBilling=locale==='en'&&theme==='light'&&width===390;
  await page.route(/^https:\/\/portal\.test\/account\/(venues|billing)$/,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+3600000).toISOString(),billingTrialAvailable:true}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations}});
   if(path.endsWith('/billing/read')&&checkBilling)return route.fulfill({json:{venues:installations.filter(row=>!row.portalRemovedAt).map(row=>({
    venueId:row.venueId,venueName:row.overview.venueName,level:'registered',trial:null,canStartTrial:true,
   }))}});
   if(path.endsWith('/installations/remove')){
    const body=route.request().postDataJSON();
    writes.push(body);
    const row=installations.find(i=>i.installationId===body.installationId)!;
    const removed={...row,revokedAt:stamp,portalRemovedAt:stamp};
    installations=installations.map(i=>i===row?removed:i);
    if(loseRemovalReply)return route.abort();
    return route.fulfill({json:removed});
   }
   return route.fulfill({status:503,json:{error:'unavailable'}});
  });
  await page.goto('https://portal.test/account/venues');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  await page.waitForFunction(()=>(window as any).app.installations.loaded);
  const c=translations[locale],remove=(index:0|1)=>c.removeVenue.replace('{venue}',initial[index]!.overview.venueName),prompt=page.locator('.action-window');
  /** Opens the removal window and waits until the list that it reads again is back. */
  const open=async(index:0|1)=>{
   await page.getByRole('button',{name:remove(index),exact:true}).click();
   await prompt.getByRole('dialog').waitFor();await page.waitForFunction(()=>!(window as any).app.installations.pending);
  };
  const nav=page.getByRole('navigation',{name:c.accountNav});
  const billingChoice=page.getByRole('combobox',{name:c.billingVenue,exact:true});
  if(checkBilling){
   await openNavigation(page, c);
   await nav.getByRole('link',{name:c.billing,exact:true}).click();
   await billingChoice.waitFor();
   assert.deepEqual(await billingChoice.locator('option').evaluateAll(options=>options.map(option=>(option as HTMLOptionElement).value)),[first,second]);
   await openNavigation(page, c);
   await nav.getByRole('link',{name:c.venues,exact:true}).click();
  }
  await t.test('the removal window names the venue and Cancel removes nothing',async()=>{
   await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/remove'),first);
   const opener=page.getByRole('button',{name:remove(0),exact:true});
   await open(0);
   await page.getByRole('dialog',{name:locale==='en'?'Remove First venue?':'¿Quitar First venue?',exact:true}).waitFor();
   await prompt.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
   await prompt.waitFor({state:'detached'});
   assert.equal(await page.evaluate(()=>(window as any).app.installations.confirming),undefined);
   assert.deepEqual(writes,[]);
   assert.ok(await opener.isEnabled());
  });
  const words=locale==='en'?{
   help:'The venue disappears from your venues. Remote access, the online menu, printed QR codes and new Cloud backups stop working. You can keep selling. Backups already in Cloud are kept.',
   now:'Charges for this venue continue.',after_trial:'This venue will still be charged when its trial ends.',
  }:{
   help:'El local desaparece de tus locales. Dejan de funcionar el acceso remoto, la carta en línea, los códigos QR impresos y las nuevas copias en Cloud. Puedes seguir vendiendo. Las copias que ya están en Cloud se conservan.',
   now:'Los cobros de este local continúan.',after_trial:'Este local se cobrará igualmente cuando termine la prueba.',
  };
  const charged=(charges:'now'|'after_trial'|undefined)=>initialRows.map((row,index)=>index?row:{...row,overview:{...row.overview,charges}});
  const paragraphs=()=>prompt.locator('p').evaluateAll(items=>items.map(item=>item.textContent!.trim()));
  for(const charges of ['now','after_trial',undefined] as const)await t.test(`charges ${charges??'end'}: the removal window says so`,async()=>{
   installations=charged(charges);
   await page.evaluate(()=>(window as any).app.installations.load());
   await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/remove'),first);
   await open(0);
   assert.deepEqual(await paragraphs(),[words.help,...(charges?[words[charges]]:[])]);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await prompt.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
   await prompt.waitFor({state:'detached'});
   assert.deepEqual(writes,[]);
  });
  await t.test('an open removal window follows the venue when it starts to be charged',async()=>{
   installations=charged(undefined);
   await page.evaluate(()=>(window as any).app.installations.load());
   await open(0);
   assert.equal((await paragraphs()).includes(words.now),false);
   installations=charged('now');
   await page.evaluate(()=>(window as any).app.installations.load());
   await prompt.getByText(words.now,{exact:true}).waitFor();
   await prompt.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
   await prompt.waitFor({state:'detached'});
  });
  for(const change of ['permission','organisation','fallback','unchanged'] as const)await t.test(`${change}: only the still offered confirmation remains`,async()=>{
   installations=initialRows;
   await page.evaluate(async first=>{const controller=(window as any).app.installations;await controller.load();controller.selectOrganisation(first);},first);
   await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/remove'),first);
   await open(0);
   assert.equal(await prompt.count(),1);
   assert.match(await prompt.innerText(),locale==='en'?/Charges for this venue continue\b/:/Los cobros de este local continúan\b/);
   assert.doesNotMatch(await prompt.innerText(),locale==='en'?/Schedule any test backup dates in Billing first/:/Programa primero las fechas de las copias de prueba en Facturación/);
   assert.equal(await prompt.getByRole('button',{name:c.confirmRemove,exact:true}).isEnabled(),true);
   if(process.env.INSTALLATION_STOP_RECEIPT_DIR&&change==='permission'){
    await mkdir(process.env.INSTALLATION_STOP_RECEIPT_DIR,{recursive:true});
    await page.screenshot({path:`${process.env.INSTALLATION_STOP_RECEIPT_DIR}/${locale}-${theme}-${width}-before.png`,fullPage:true});
   }
   installations=initialRows.map((i,index)=>change==='permission'&&!index?{...i,canRevoke:false}:change==='organisation'?{...i,organisationId:index?first:second}:change==='fallback'?{...i,organisationId:second}:i);
   await page.evaluate(()=>(window as any).app.installations.load());
   assert.equal(await prompt.count(),change==='unchanged'?1:0);
   assert.equal(await page.evaluate(()=>(window as any).app.installations.confirming??null),change==='unchanged'?first:null);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(process.env.INSTALLATION_STOP_RECEIPT_DIR&&change==='permission')await page.screenshot({path:`${process.env.INSTALLATION_STOP_RECEIPT_DIR}/${locale}-${theme}-${width}-after.png`,fullPage:true});
   assert.deepEqual(writes,[]);
   if(change==='unchanged'){
    await prompt.getByRole('button',{name:c.confirmRemove,exact:true}).click();
    await page.waitForFunction(()=>!(window as any).app.installations.pending);
    assert.equal(await prompt.count(),0);
    assert.deepEqual(writes,[{installationId:first}]);
    assert.equal(await page.getByRole('link',{name:'First venue',exact:true}).count(),0);
    await page.evaluate(()=>(window as any).app.installations.load());
    assert.equal(await page.getByRole('link',{name:'First venue',exact:true}).count(),0);
   }
  });
  if(checkBilling){
   await openNavigation(page, c);
   await nav.getByRole('link',{name:c.billing,exact:true}).click();
   await page.getByRole('main').getByText('Second venue',{exact:true}).waitFor();
   assert.equal(await page.getByText(second,{exact:true}).count(),0);
   assert.equal(await billingChoice.count(),0);
   await openNavigation(page, c);
   await nav.getByRole('link',{name:c.venueTitle,exact:true}).click();
   loseRemovalReply=true;
   await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/remove'),second);
   await open(1);
   await prompt.getByRole('button',{name:c.confirmRemove,exact:true}).click();
   await prompt.waitFor({state:'detached'});
   assert.deepEqual(writes,[{installationId:first},{installationId:second}]);
   await page.getByRole('link',{name:'Second venue',exact:true}).waitFor({state:'hidden'});
   await page.getByText(c.removedVenuesElsewhere,{exact:true}).waitFor();
   assert.equal(await page.locator('main .venue-link,main .help').count(),0);
   await openNavigation(page, c);
   await nav.getByRole('link',{name:c.billing,exact:true}).click();
   await page.getByText(c.billingEmpty,{exact:true}).waitFor();
   assert.equal(await billingChoice.count(),0);
   await openNavigation(page, c);
   await nav.getByRole('link',{name:c.venueTitle,exact:true}).click();
   assert.equal(await page.getByText('Removed venues are still available in Recovery.',{exact:true}).count(),1);
  }
 }finally{await browser.close();}
});

/** The page behind Remove for the first venue, over a list that the test can change, hold or refuse. */
async function removal(charges?:'now'|'after_trial'){
 const browser=await chromium.launch({headless:true}),page=await browser.newPage({locale:'en',viewport:{width:390,height:900}});page.setDefaultTimeout(4000);
 const c=translations.en,row={...initial[0]!,portalRemovedAt:null as string|null,overview:{...initial[0]!.overview,charges}};
 const list:{reads:number;fails:boolean;limited?:boolean;held?:Promise<void>}={reads:0,fails:false},writes:unknown[]=[];
 await page.route('https://portal.test/account/venues/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
 await page.route('**/api/account/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
  if(path.endsWith('/installations')){
   list.reads++;await list.held;
   if(list.limited)return route.fulfill({status:429,headers:{'retry-after':'2'},json:{error:'rate_limited'}});
   return list.fails?route.fulfill({status:503,json:{error:'unavailable'}}):route.fulfill({json:{installations:[row]}});
  }
  if(path.endsWith('/installations/remove')){
   writes.push(route.request().postDataJSON());row.revokedAt=row.portalRemovedAt='2026-10-24T00:00:00.000Z' as any;
   return route.fulfill({json:row});
  }
  return route.fulfill({status:503,json:{error:'unavailable'}});
 });
 await page.goto('https://portal.test/account/venues/'+first+'/remove');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
 const opener=page.getByRole('button',{name:c.removeVenue.replace('{venue}','First venue'),exact:true}),prompt=page.locator('.action-window');
 await opener.waitFor();
 return {browser,page,c,row,list,writes,opener,prompt,confirm:prompt.getByRole('button',{name:c.confirmRemove,exact:true}),
  settled:()=>page.waitForFunction(()=>!(window as any).app.installations.pending&&!(window as any).app.action?.sending)};
}

test('opening the removal window reads the venue list again, and Remove waits for it',async()=>{
 const {browser,row,list,writes,opener,prompt,confirm,settled,c}=await removal();
 try{
  let release!:()=>void;list.held=new Promise(resolve=>{release=resolve;});
  await opener.click();
  await prompt.getByText(c.removeHelp,{exact:true}).waitFor();
  assert.equal(await confirm.isDisabled(),true);
  assert.equal(await prompt.getByText(c.removeChargesNow,{exact:true}).count(),0);
  row.overview.charges='now';release();
  await prompt.getByText(c.removeChargesNow,{exact:true}).waitFor();
  await settled();
  assert.equal(await confirm.isEnabled(),true);
  assert.equal(list.reads,2);assert.deepEqual(writes,[]);
 }finally{await browser.close();}
});

for(const [before,after] of [[undefined,'now'],[undefined,'after_trial'],['after_trial','now'],['now',undefined]] as const)test(`charges ${before??'none'} become ${after??'none'} before Remove is pressed: nothing is removed until the new sentence is confirmed`,async()=>{
 const {browser,row,writes,opener,prompt,confirm,settled,c}=await removal(before);
 try{
  await opener.click();await prompt.getByRole('dialog').waitFor();await settled();
  row.overview.charges=after;
  await confirm.click();
  await prompt.getByRole('alert').getByText(c.requestFailed,{exact:true}).waitFor();
  assert.deepEqual(writes,[]);
  assert.equal(await prompt.getByText(c.removeChargesNow,{exact:true}).count(),after==='now'?1:0);
  assert.equal(await prompt.getByText(c.removeChargesAfterTrial,{exact:true}).count(),after==='after_trial'?1:0);
  await confirm.click();await prompt.waitFor({state:'detached'});
  assert.deepEqual(writes,[{installationId:first}]);
 }finally{await browser.close();}
});

test('Remove sends nothing while the venue list cannot be read',async()=>{
 const {browser,list,writes,opener,prompt,confirm,settled,c}=await removal('now');
 try{
  await opener.click();await prompt.getByRole('dialog').waitFor();await settled();
  list.fails=true;await confirm.click();
  await prompt.getByRole('alert').getByText(c.unavailable,{exact:true}).waitFor();
  assert.deepEqual(writes,[]);
  list.fails=false;await confirm.click();await prompt.waitFor({state:'detached'});
  assert.deepEqual(writes,[{installationId:first}]);
 }finally{await browser.close();}
});

test('a read refused as one too many is said once in the window, when it opens and when Remove is pressed',async()=>{
 const {browser,page,list,writes,opener,prompt,confirm,settled,c}=await removal('now');
 try{
  const said=page.getByText(c.limited,{exact:true}),line=prompt.getByRole('alert').getByText(c.limited,{exact:true});
  list.limited=true;await opener.click();await line.waitFor();
  assert.equal(await said.count(),1);assert.equal(await confirm.isDisabled(),true);
  assert.ok(await prompt.getByRole('button',{name:c.billingBackupCancel,exact:true}).evaluate(el=>el.matches(':focus')));
  await page.waitForFunction(()=>!(window as any).app.installations.waiting);
  await prompt.locator('[data-confirm]:not([disabled])').waitFor();
  const reads=list.reads;await confirm.click();
  await page.waitForFunction(()=>!!(window as any).app.installations.waiting);await settled();
  await line.waitFor();assert.equal(await said.count(),1);
  assert.equal(list.reads,reads+1);assert.deepEqual(writes,[]);
  list.limited=false;await prompt.locator('[data-confirm]:not([disabled])').waitFor();
  await confirm.click();await prompt.waitFor({state:'detached'});
  assert.deepEqual(writes,[{installationId:first}]);
 }finally{await browser.close();}
});

test('a venue that a co-owner has already removed closes the window without a second removal',async()=>{
 const {browser,page,row,writes,opener,prompt,confirm,settled,c}=await removal('now');
 try{
  await opener.click();await prompt.getByRole('dialog').waitFor();await settled();
  Object.assign(row,{revokedAt:'2026-10-24T00:00:00.000Z',portalRemovedAt:'2026-10-24T00:00:00.000Z'});delete row.overview.charges;
  await confirm.click();await prompt.waitFor({state:'detached'});
  assert.deepEqual(writes,[]);
  assert.equal(await page.getByText(c.requestFailed,{exact:true}).count(),0);
 }finally{await browser.close();}
});
