import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {test} from 'node:test';
import axe from 'axe-core';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app=new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const id='12345678-1234-4234-8234-123456789abc';
const reasons={
 noAnswer:['The box did not answer.','El servidor no ha respondido.'],
 answerError:['The box answered with an error.','El servidor ha respondido con un error.'],
 guests:['Waitron Cloud could not open the guest address.','Waitron Cloud no ha podido abrir la dirección para clientes.'],
 staff:['Waitron Cloud could not open the staff address.','Waitron Cloud no ha podido abrir la dirección del personal.'],
} as const;

async function portal(locale:'en'|'es',width=390,theme:'light'|'dark'='light'){
 const browser=await chromium.launch({headless:true});
 const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:900}});page.setDefaultTimeout(4000);
 const now=new Date().toISOString();
 const dns:unknown[]=[],applies:unknown[]=[];
 const settings:{fails?:boolean;claimLost?:boolean;taken?:boolean}={};
 const list:{reads:number;fails:boolean;limited?:boolean;held?:Promise<void>;refused?:boolean}={reads:0,fails:false};
 const installation:Record<string,any>={installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'production',revision:1,
  revokedAt:null,lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',canRevoke:true,
  overview:{venueName:'Alba',organisationName:'Alba',businessName:'Alba SL',countryCode:'ES',latestSnapshotAt:null,verifiedSnapshotAt:null},
  monitoring:{enabled:false,fresh:false,checkedAt:null,incidents:[],remoteChecks:null},
  services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'ready',health:'healthy',failure:null,observedAt:now}))};
 const view:Record<string,any>={installationId:id,revision:1,revoked:false,changeable:['public'],
  names:{staff:{assigned:'staff.venue.example',current:'staff.venue.example',recordMoved:false},public:{assigned:'venue.example',current:'venue.example',recordMoved:false}},
  service:{state:'ready',health:'unknown',observedAt:now,validUntil:null}};
 await page.route('https://portal.test/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(!path.startsWith('/api/account/'))return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
  const endpoint=path.slice('/api/account'.length);
  if(endpoint==='/session'||endpoint==='/session/activity')return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
  if(endpoint==='/installations'){
   list.reads++;await list.held;
   if(list.limited)return route.fulfill({status:429,headers:{'retry-after':'1'},json:{error:'rate_limited'}});
   return list.fails?route.fulfill({status:503,json:{error:'unavailable'}}):route.fulfill({json:{installations:[installation]}});
  }
  if(endpoint==='/action-proof')return route.fulfill({json:{methods:['app','recovery'],freshUntil:'2099-01-01T00:00:00Z'}});
  if(endpoint==='/remote-access/claim-name'){
   if(settings.claimLost)return route.abort();
   view.venueName={eligible:true,hostname:route.request().postDataJSON().label+'.example',state:'setting-up'};
   return route.fulfill({json:view});
  }
  if(endpoint==='/remote-access/check-name')return route.fulfill({json:{hostname:route.request().postDataJSON().label+'.example',available:!settings.taken}});
  if(endpoint==='/remote-access/apply'){
   const body=route.request().postDataJSON();applies.push(body);view.revision++;
   if(list.refused)return route.fulfill({status:409,json:{error:'revision_conflict'}});
   view.names[body.kind]={...view.names[body.kind],current:body.hostname,recordMoved:false};
   return route.fulfill({json:view});
  }
  if(endpoint==='/remote-access/status')return settings.fails?route.fulfill({status:503,json:{error:'unavailable'}}):route.fulfill({json:view});
  if(endpoint==='/remote-access/dns'){
   const body=route.request().postDataJSON();dns.push(body);
   return route.fulfill({json:{...body,records:[{type:'CNAME',name:body.hostname,value:view.names[body.kind].assigned}]}});
  }
  return route.fulfill({status:503,json:{error:'unavailable'}});
 });
 const load=async(path:string)=>{
  await page.goto('https://portal.test/account/venues/'+id+path);await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  if(path)await page.locator('.remote-setup .fact-value').first().waitFor();
 };
 /** The state word and its reason, after checking that the venue's own row says the same word. */
 const says=async()=>{
  await load('');
  const row=await page.locator('main a.venue-fact[href$="/remote-access"] .fact-value').innerText();
  await load('/remote-access');
  const [word,...rest]=await page.locator('.remote-setup > [role=status] > p > span').allInnerTexts();
  assert.equal(word,row.trim(),'the page and the venue row use the same word');
  return [word,...rest];
 };
 const words=()=>page.locator('.remote-setup > [role=status] > p > span').allInnerTexts();
 const panel=page.locator('.remote-setup');
 const button=(name:string)=>panel.getByRole('button',{name,exact:true});
 return {browser,page,installation,view,dns,applies,list,settings,load,says,words,panel,button,field:panel.locator('wt-input[name=remoteHostname] input'),remote:installation.services[1]};
}

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
 test(`${locale} ${theme} ${width}: a real venue shows only the guest address, and why it is not working`,async()=>{
  const {browser,page,installation,view,says}=await portal(locale,width,theme);
  try{
   const language=locale==='en'?0:1,c=translations[locale],panel=page.locator('.remote-setup');
   view.venueName={eligible:true};
   assert.deepEqual(await says(),[locale==='en'?'Working':'Funcionando']);
   const choose=panel.locator('wt-button').filter({hasText:c.addressChoose});
   assert.equal(await choose.getAttribute('variant'),'primary');
   const line=panel.locator(':scope > [role=status] > p');
   assert.equal(await line.locator('dashboard-status-dot').count(),0);
   installation.overview.remoteTrouble=true;
   assert.deepEqual(await says(),[locale==='en'?'Not working':'No funciona',reasons.guests[language]]);
   assert.notEqual(await choose.getAttribute('variant'),'primary');
   assert.equal(await line.evaluate(p=>!!p.closest('wt-card')),false,'the state belongs under the title, outside the address card');
   assert.equal(await line.locator('dashboard-status-dot[tone=warning]:visible').count(),1);
   assert.equal(await line.locator('strong').innerText(),c.healthFailed);
   await panel.getByRole('heading',{name:locale==='en'?'Guests':'Clientes',exact:true}).waitFor();
   assert.equal(await panel.getByRole('heading',{name:c.remoteStaff,exact:true}).count(),0);
   assert.doesNotMatch(await panel.innerText(),/staff\.venue\.example/);
   assert.equal(await panel.getByText(c.remoteLan,{exact:true}).count(),0);
   assert.doesNotMatch(await panel.innerText(),/Staff connections stay encrypted|Las conexiones del personal permanecen cifradas/);
   assert.deepEqual(await panel.locator('.fact-label').allInnerTexts(),[c.remotePublic],'one address stands there once');
   await page.evaluate(axe.source);
   assert.deepEqual(await page.evaluate(async()=>(await window.axe.run('.remote-setup')).violations.map(v=>v.id)),[]);
   await panel.getByRole('button',{name:c.remoteCustom,exact:true}).click();
   const dialog=page.locator('wt-modal.action-window');
   const field=dialog.getByRole('textbox',{name:locale==='en'?'Address on your domain':'Dirección en tu dominio',exact:true});
   const example=dialog.getByText(locale==='en'?'For example menu.your-cafe.es, not your-cafe.es.':'Por ejemplo carta.tu-cafe.es, no tu-cafe.es.',{exact:true});
   const readable=async()=>((await example.boundingBox())?.height??0)>10;
   assert.equal(await readable(),true,'the example is there to read, not only for a screen reader');
   await field.fill('https://menu.cafe.example/');await field.press('Enter');
   await dialog.getByText(c.remoteInvalid,{exact:true}).waitFor();
   assert.equal(await readable(),true,'the example stays beside a refused address');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.deepEqual(await page.evaluate(async()=>(await window.axe.run('wt-modal.action-window')).violations.map(v=>v.id)),[]);
   const receipts=process.env.REMOTE_REAL_RECEIPT_DIR;
   if(receipts){await mkdir(receipts,{recursive:true});await page.screenshot({path:`${receipts}/${locale}-${theme}-${width}.png`,fullPage:true});}
  }finally{await browser.close();}
 });

test('a real venue: what the gateway last saw comes before the guest address, and a moved record stands alone',async()=>{
 const {browser,page,installation,view,says}=await portal('en');
 try{
  installation.overview.remoteTrouble=true;
  const forward=(category:string)=>({category,observedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()});
  view.publicForward=forward('upstream_transport');assert.deepEqual(await says(),['Not working',reasons.noAnswer[0]]);
  view.publicForward=forward('upstream_non_200');assert.deepEqual(await says(),['Not working',reasons.answerError[0]]);
  view.publicForward=forward('forward_internal');assert.deepEqual(await says(),['Not working',reasons.guests[0]],'our own error is not the reason, and the known one still shows');
  view.publicForward=forward('upstream_timeout');
  view.names.public={assigned:'venue.example',current:'menu.cafe.example',recordMoved:true};
  assert.deepEqual(await says(),['Not working']);
  await page.getByText('menu.cafe.example no longer points to Waitron Cloud. Its record must point to venue.example.',{exact:true}).waitFor();
 }finally{await browser.close();}
});

test('a real venue that is not in trouble gives no reason, whatever the last forward was',async()=>{
 const {browser,installation,view,remote,says}=await portal('en');
 try{
  view.publicForward={category:'upstream_timeout',observedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
  assert.deepEqual(await says(),['Working']);
  Object.assign(remote,{state:'provisioning'});assert.deepEqual(await says(),['Setting up']);
  installation.overview.guestMenuOff=true;assert.deepEqual(await says(),['Guest menu off']);
  delete installation.overview.guestMenuOff;installation.menuBlockedByWaitron=true;assert.deepEqual(await says(),['Blocked by Waitron']);
 }finally{await browser.close();}
});

test('a real venue changes only its guest address, also when the server names no limit',async()=>{
 const {browser,page,view,dns,load}=await portal('en');
 try{
  delete view.changeable;
  await load('/remote-access');
  const panel=page.locator('.remote-setup');
  assert.equal(await panel.locator('wt-input[name=remoteHostname]').count(),0);
  await panel.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  const dialog=page.locator('wt-modal.action-window'),field=dialog.getByRole('textbox',{name:'Address on your domain',exact:true});
  await field.waitFor();
  assert.equal(await panel.locator('#remote-kind').count(),0);
  assert.equal(await field.inputValue(),'');
  await field.fill('menu.cafe.example');await field.press('Enter');
  await dialog.getByText('CNAME',{exact:true}).waitFor();
  assert.deepEqual(dns,[{installationId:id,kind:'public',hostname:'menu.cafe.example'}]);
 }finally{await browser.close();}
});

test('a test venue keeps both addresses, and names the one that failed',async()=>{
 const {browser,page,installation,view,says}=await portal('en');
 try{
  const now=new Date().toISOString(),check=(status:string)=>({status,checkedAt:now,certificateNotAfter:null});
  delete view.changeable;
  installation.environment='test';
  installation.monitoring={enabled:true,fresh:true,checkedAt:now,incidents:[],remoteChecks:{public:check('healthy'),staff:check('failed')}};
  assert.deepEqual(await says(),['Not working',reasons.staff[0]]);
  assert.deepEqual(await page.locator('.remote-setup [role=heading][id^=remote-name-]').allInnerTexts(),['Guests','Staff']);
  installation.monitoring.remoteChecks.public=check('failed');
  assert.deepEqual(await says(),['Not working',reasons.guests[0]]);
  view.names.staff={assigned:'staff.venue.example',current:'staff.cafe.example',recordMoved:true};
  installation.monitoring.incidents=[{kind:'staff_record_moved',openedAt:now,changedAt:now}];
  assert.deepEqual(await says(),['Not working'],'a moved record is the only reason');
 }finally{await browser.close();}
});

const c=translations.en,own='menu.cafe.example';
const focused=(button:import('playwright').Locator)=>button.evaluate(el=>el.matches(':focus'));

async function addGuestDomain(page:import('playwright').Page){
 await page.locator('.remote-setup').getByRole('button',{name:c.remoteCustom,exact:true}).click();
 const dialog=page.locator('wt-modal.action-window');
 await dialog.locator('wt-input[name=remoteHostname] input').fill(own);
 await dialog.getByRole('button',{name:c.remoteReview,exact:true}).click();
 await dialog.getByRole('button',{name:c.remoteConfirm,exact:true}).click();
}

for(const way of ['a new domain','back to the Waitron address','a failed read'] as const)test(`after ${way}, no state word shows until the venue list is as new as the change`,async()=>{
 const {browser,page,installation,view,list,load,words,button,panel,remote}=await portal('en');
 try{
  if(way==='back to the Waitron address'){
   view.names.public={assigned:'venue.example',current:own,recordMoved:true};installation.overview.remoteTrouble=true;
  }
  await load('/remote-access');
  assert.deepEqual(await words(),[way==='back to the Waitron address'?'Not working':'Working']);
  let release!:()=>void;list.held=new Promise(resolve=>{release=resolve;});list.fails=way==='a failed read';
  const reads=list.reads;
  if(way==='back to the Waitron address'){await button(c.addressStop.replace('{a}',own)).click();await page.locator('.action-window').getByRole('button',{name:c.addressStopConfirm,exact:true}).click();}
  else{await addGuestDomain(page);}
  await panel.getByText(c.remoteSaved,{exact:true}).waitFor();
  assert.deepEqual(await words(),[],'the old state word is gone while the list is read');
  assert.equal(await page.locator(way==='back to the Waitron address'?'main h1':'#remote-name-public').evaluate(el=>el===document.activeElement),true);
  installation.revision=2;delete installation.overview.remoteTrouble;Object.assign(remote,{state:'provisioning',health:'unknown'});
  release();list.held=undefined;
  await page.waitForFunction(()=>!(window as any).app.installations.pending);
  assert.equal(list.reads,reads+1);
  if(way==='a failed read'){
   assert.deepEqual(await words(),[],'a failed read brings no old word back');
   list.fails=false;await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
   await panel.getByText('Setting up',{exact:true}).waitFor();
  }
  assert.deepEqual(await words(),['Setting up']);
  assert.equal(await panel.getByText(c.remoteSaved,{exact:true}).count(),1);
 }finally{await browser.close();}
});

test('choosing an address reads the venue list again and keeps the state word, which it does not change',async()=>{
 const {browser,page,view,list,load,words,button,panel}=await portal('en');
 try{
  view.venueName={eligible:true};
  await load('/remote-access');
  await button(c.addressChoose).click();
  const dialog=page.locator('wt-modal');
  await dialog.getByRole('button',{name:c.addressCheck}).click();
  const reads=list.reads;let release!:()=>void;list.held=new Promise(resolve=>{release=resolve;});
  await dialog.getByRole('button',{name:c.addressChoose}).click();
  await panel.getByText(c.addressSettingUp,{exact:true}).waitFor();
  assert.deepEqual(await words(),['Working']);
  assert.equal(await panel.locator('#remote-name-public').evaluate(el=>el===document.activeElement),true);
  release();await page.waitForFunction(()=>!(window as any).app.installations.pending);
  assert.equal(list.reads,reads+1);
  assert.deepEqual(await words(),['Working']);
 }finally{await browser.close();}
});

test('a change that somebody else made meanwhile is followed too, with the keyboard on the refusal',async()=>{
 const {browser,page,installation,list,load,words,panel,remote}=await portal('en');
 try{
  await load('/remote-access');
  list.refused=true;installation.revision=2;Object.assign(remote,{state:'provisioning',health:'unknown'});
  await addGuestDomain(page);
  const refusal=page.locator('wt-modal.action-window').getByRole('alert').filter({hasText:c.remoteConflict});
  await panel.getByText('Setting up',{exact:true}).waitFor();
  assert.deepEqual(await words(),['Setting up']);
  assert.ok(await focused(refusal));
  const dialog=page.locator('wt-modal.action-window');
  await dialog.locator('wt-input[name=remoteHostname] input').fill(own);
  await dialog.getByRole('button',{name:c.remoteReview,exact:true}).click();
  await dialog.getByText('CNAME',{exact:true}).waitFor();
  assert.equal(await dialog.getByRole('alert').count(),0);
 }finally{await browser.close();}
});

test('a venue list older than the settings is read again when the page opens',async()=>{
 const {browser,page,installation,view,list,load,words,panel,remote}=await portal('en');
 try{
  view.revision=2;let release!:()=>void;
  await load('');await page.locator('main a.venue-fact[href$="/remote-access"]').waitFor();
  list.held=new Promise(resolve=>{release=resolve;});
  await page.locator('main a.venue-fact[href$="/remote-access"]').click();
  await panel.locator('.fact-value').first().waitFor();
  assert.deepEqual(await words(),[]);
  installation.revision=2;Object.assign(remote,{state:'provisioning',health:'unknown'});release();
  await panel.getByText('Setting up',{exact:true}).waitFor();
  assert.equal(list.reads,2);
 }finally{await browser.close();}
});

for(const real of [true,false])test('a refused staff switch keeps the domain and focuses one conflict, real venue '+real,async()=>{
 const {browser,installation,view,list,load,button,panel,page}=await portal('en');
 try{
  if(real)view.names.public.current='guest.cafe.example';
  else{installation.environment='test';delete view.changeable;}
  view.names.staff.current=own;list.refused=true;
  await load('/remote-access');
  const stop=button(c.addressStop.replace('{a}',own));
  await stop.click();await page.locator('.action-window').getByRole('button',{name:c.addressStopConfirm}).click();
  await page.locator('.action-window').waitFor({state:'detached'});await stop.waitFor();
  const conflict=panel.getByRole('alert').filter({hasText:c.remoteConflict});
  assert.equal(await conflict.count(),1);
  assert.ok(await focused(conflict));
 }finally{await browser.close();}
});

test('both addresses require a confirmed return to Waitron before entering another domain',async()=>{
 const {browser,installation,view,applies,dns,load,button,page,panel}=await portal('en');
 try{
  installation.environment='test';delete view.changeable;
  const dialog=page.locator('wt-modal.action-window'),field=dialog.locator('wt-input[name=remoteHostname] input');
  const action=(name:string)=>dialog.getByRole('button',{name,exact:true});
  const group=dialog.filter({has:page.getByRole('dialog',{name:/Stop using/})});
  await load('/remote-access');
  for(const kind of ['staff','public'] as const){
   await panel.locator('#remote-kind').selectOption(kind);
   await button(c.remoteCustom).click();
   assert.equal(await field.inputValue(),'');
   assert.equal(await action(c.remoteReview).isDisabled(),true);
   const back=button(c.addressStop.replace('{a}',kind+'.cafe.example'));
   assert.equal(await back.count(),0);
   const domain=kind+'.cafe.example',assigned=view.names[kind].assigned;
   await field.fill(domain);await action(c.remoteReview).click();await dialog.locator('.remote-confirmation').waitFor();
   assert.equal(await dialog.getByRole('button',{name:c.addressStopConfirm,exact:true}).count(),0);
   await action(c.connectAppBack).click();
   assert.ok(await focused(field));
   await action(c.remoteReview).click();await action(c.remoteConfirm).click();
   await panel.getByText(c.remoteSaved,{exact:true}).waitFor();
   assert.equal(await field.count(),0);
   assert.equal(await back.count(),1);
   const lookups=dns.length;
   await back.click();await group.getByRole('dialog').waitFor();
   assert.equal(await group.locator('strong').innerText(),assigned);
   assert.equal(await action(c.remoteConfirm).count(),0);
   await group.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
   assert.equal(await group.count(),0);
   assert.ok(await focused(back));
   assert.equal(await field.count(),0);
   assert.equal((applies.at(-1) as any).hostname,domain);
   await back.click();await group.getByRole('button',{name:c.addressStopConfirm,exact:true}).click();
   await panel.getByText(c.remoteSaved,{exact:true}).waitFor();
   assert.deepEqual((applies.at(-1) as any).hostname,assigned);
   assert.equal(dns.length,lookups,'going back needs no record');
   await button(c.remoteCustom).click();
   assert.equal(await field.inputValue(),'');
   assert.equal(await back.count(),0);
   await action(c.billingBackupCancel).click();
  }
 }finally{await browser.close();}
});

test('the domain window waits for the venue list before preview and confirmation',async()=>{
 const {browser,page,view,load,list,panel,dns,applies}=await portal('en');
 try{
  view.venueName={eligible:true};
  await load('/remote-access');
  await panel.getByText(c.remoteCustom,{exact:true}).click();
  const dialog=page.locator('wt-modal.action-window');
  await dialog.getByRole('textbox').fill(own);
  for(const name of [c.remoteReview,c.remoteConfirm]){
   const action=dialog.getByRole('button',{name,exact:true});
   await action.waitFor();
   assert.ok(await action.isEnabled());
   let release!:()=>void;
   list.held=new Promise<void>(resolve=>{release=resolve;});
   try{
    await Promise.all([page.waitForRequest('**/installations'),page.evaluate(()=>{void (window as any).app.installations.load();})]);
    assert.ok(await action.isDisabled(),name);
   }finally{release();}
   await action.click();
  }
  await panel.getByText(c.remoteSaved,{exact:true}).waitFor();
  assert.deepEqual(dns,[{installationId:id,kind:'public',hostname:own}]);
  assert.deepEqual(applies,[{installationId:id,kind:'public',hostname:own,expectedRevision:'1'}]);
 }finally{await browser.close();}
});

test('a customer’s domain window field is empty on the Waitron address, also after going back to it',async()=>{
 const {browser,page,view,load,button,applies,panel}=await portal('en');
 try{
  view.venueName={eligible:true};
  const dialog=page.locator('wt-modal.action-window'),field=dialog.locator('wt-input[name=remoteHostname] input');
  const next=dialog.getByRole('button',{name:c.remoteReview,exact:true});
  await load('/remote-access');
  await panel.getByText(c.remoteCustom,{exact:true}).click();
  assert.equal(await page.getByRole('dialog',{name:c.remoteCustom,exact:true}).count(),1);
  assert.equal(await field.inputValue(),'');
  assert.equal(await next.isDisabled(),true);
  assert.equal(await panel.getByRole('button',{name:/Stop using|Use the Waitron address/}).count(),0);
  await field.fill(own);await field.press('Enter');
  await dialog.getByText('CNAME',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:c.venueDnsCopyTarget}).waitFor();
  await dialog.getByRole('button',{name:'Back',exact:true}).click();
  assert.equal(await field.inputValue(),own);
  assert.deepEqual(applies,[]);
  await next.click();await dialog.getByRole('button',{name:'Check and use',exact:true}).click();
  await panel.getByText(c.remoteSaved,{exact:true}).waitFor();
  assert.equal(await page.locator('wt-input[name=remoteHostname]').count(),0,'stop using the active domain before choosing another');
  await button('Stop using '+own).click();await page.locator('.action-window').getByRole('button',{name:c.addressStopConfirm}).click();
  await panel.getByText(c.remoteCustom,{exact:true}).click();
  assert.equal(await field.inputValue(),'');
  assert.equal(await next.isDisabled(),true);
 }finally{await browser.close();}
});

for(const locale of ['en','es'] as const)for(const kind of ['preparation','production'] as const)test(`${locale}: a real venue (${kind}) shows its staff address only while an own staff domain is in use`,async()=>{
 const {browser,page,installation,view,applies,load,words,button,panel}=await portal(locale);
 try{
  const c=translations[locale],now=new Date().toISOString(),failed={status:'failed',checkedAt:now,certificateNotAfter:null};
  if(kind==='preparation'){installation.environment='test';installation.overview.preparation=true;}
  delete view.changeable;
  installation.monitoring={enabled:true,fresh:true,checkedAt:now,incidents:[],remoteChecks:{public:{...failed,status:'healthy'},staff:failed}};
  const headings=()=>panel.locator('[role=heading][id^=remote-name-]').allInnerTexts();
  await load('/remote-access');
  assert.deepEqual(await headings(),[c.remotePublic]);
  assert.equal(await panel.locator('#remote-kind').count(),0);
  assert.equal(await page.evaluate(()=>(window as any).app.remote.kind),'public');
  assert.deepEqual(await words(),[c.healthHealthy],'the check of an address that is not shown does not count');
  view.names.staff={assigned:'staff.venue.example',current:'staff.cafe.example',recordMoved:true};
  await load('/remote-access');
  assert.deepEqual(await headings(),[c.remotePublic,c.remoteStaff]);
  assert.equal(await panel.locator('#remote-kind').count(),0,'a new domain is only for guests');
  await panel.getByText(c.remoteRecordMoved.replace('{hostname}','staff.cafe.example').replace('{target}','staff.venue.example'),{exact:true}).waitFor();
  const stop=button(c.addressStop.replace('{a}','staff.cafe.example'));
  assert.equal(await stop.count(),1);
  await stop.click();
  const question=page.locator('wt-modal.action-window');
  const title=locale==='en'?'Stop using staff.cafe.example?':'¿Dejar de usar staff.cafe.example?';
  assert.equal(await question.getByRole('dialog',{name:title,exact:true}).count(),1);
  await question.getByText(locale==='en'?'Links with staff.cafe.example will stop working.':'Los enlaces con staff.cafe.example dejarán de funcionar.',{exact:true}).waitFor();
  assert.equal(await question.locator('strong').innerText(),'staff.venue.example');
  await question.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  assert.ok(await focused(stop));
  assert.deepEqual(applies,[]);
  await stop.click();
  assert.ok(await focused(question.getByRole('button',{name:c.billingBackupCancel,exact:true})));
  await page.keyboard.press('Escape');
  await button(c.remoteCustom).click();
  const guest=page.locator('wt-modal.action-window');
  await guest.getByRole('dialog',{name:c.remoteCustom,exact:true}).waitFor();
  assert.equal(await guest.locator('wt-input[name=remoteHostname] input').count(),1,'the guest window cannot confirm staff removal');
  await page.keyboard.press('Escape');
  await guest.waitFor({state:'detached'});
  assert.deepEqual(applies,[]);
  await stop.click();
  await question.getByRole('button',{name:c.addressStopConfirm,exact:true}).click();
  await panel.locator('#remote-name-staff').waitFor({state:'detached'});
  assert.deepEqual(applies,[{installationId:id,kind:'staff',hostname:'staff.venue.example',expectedRevision:'1'}]);
  assert.deepEqual(await headings(),[c.remotePublic]);
 }finally{await browser.close();}
});

test('the Waitron address stands beside an own domain only',async()=>{
 const {browser,installation,view,load,panel}=await portal('en');
 try{
  installation.environment='test';delete view.changeable;
  view.names.public={assigned:'venue.example',current:own,recordMoved:false};
  await load('/remote-access');
  const cards=panel.locator('wt-card');
  assert.deepEqual(await cards.first().locator('.fact-label').allInnerTexts(),['Guests','Staff']);
  assert.equal(await cards.count(),2);
  assert.ok((await cards.last().boundingBox())!.height<=65);
  await cards.last().getByText('Older addresses',{exact:true}).click();
  assert.deepEqual(await panel.locator('.fact-label,.fact-value').allInnerTexts(),['Guests',own,'Staff','staff.venue.example','Waitron address','venue.example']);
  view.names.staff.current='staff.cafe.example';
  await load('/remote-access');
  await cards.last().getByText('Older addresses',{exact:true}).click();
  assert.deepEqual(await cards.last().locator('.fact-label').allInnerTexts(),['Guests · Waitron address','Staff · Waitron address']);
 }finally{await browser.close();}
});

for(const locale of ['en','es'] as const)test(`${locale}: Stop using shows the whole domain on one desktop line when it fits`,async()=>{
 const {browser,view,load,panel}=await portal(locale,1280);
 try{
  const c=translations[locale],long='carta.restaurante-terraza-del-mediterraneo-valencia.alboraya.example.es';
  view.venueName={eligible:true};
  for(const domain of ['cloud.solhosteleria.es',long]){
   view.names.public={assigned:'venue.example',current:domain,recordMoved:false};
   await load('/remote-access');
   assert.equal(await panel.getByRole('button',{name:c.addressStop.replace('{a}',domain),exact:true}).count(),1);
   const stop=panel.locator('#stop-domain-button');
   if(domain===long)assert.equal((await stop.boundingBox())?.x,(await panel.locator('.fact-value').first().boundingBox())?.x);
   const {lines,inside,fits}=await stop.evaluate(el=>{
    const button=el.shadowRoot!.querySelector('button')!;
    const bounds=[button,el.closest('wt-card')!].map(node=>node.getBoundingClientRect());
    const range=document.createRange();range.selectNodeContents(el);
    const rects=Array.from(range.getClientRects());
    const inside=rects.every(r=>bounds.every(b=>r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom));
    const available=el.parentElement!.getBoundingClientRect().right-bounds[0]!.left;
    button.style.width='max-content';
    const fits=button.getBoundingClientRect().width<=available;
    button.style.removeProperty('width');
    return {lines:rects.length,inside,fits};
   });
   assert.ok(lines>0&&inside,domain);
   if(domain!==long||fits)assert.equal(lines,1,domain);
  }
 }finally{await browser.close();}
});

for(const locale of ['en','es'] as const)test(`${locale}: in Preparation only the guest check counts, and a moved staff record`,async()=>{
 const {browser,page,installation,view,load,says}=await portal(locale);
 try{
  const c=translations[locale],now=new Date().toISOString(),old=new Date(Date.now()-3600000).toISOString(),language=locale==='en'?0:1;
  const check=(status:string,checkedAt=now)=>({status,checkedAt,certificateNotAfter:null}),incident=(kind:string)=>({kind,openedAt:now,changedAt:now});
  const set=(guests:object|null,staff:object|null,...kinds:string[])=>{installation.monitoring={enabled:true,fresh:true,checkedAt:now,incidents:kinds.map(incident),remoteChecks:{public:guests,staff}};};
  installation.environment='test';installation.overview.preparation=true;delete view.changeable;
  const warned=async()=>{await load('');await page.locator('main a.venue-fact[href$="/remote-access"]').waitFor();return page.locator('main').getByText(c.remoteTrouble,{exact:true}).count();};
  for(const [name,staff,...kinds] of [['failed',check('failed'),'staff_route_failed'],['failed without an incident',check('failed')],['missing',null,'staff_probe_stale'],['missing without an incident',null],['old',check('failed',old),'staff_probe_stale']] as const){
   set(check('healthy'),staff,...kinds);
   assert.deepEqual(await says(),[c.healthHealthy],'staff check: '+name);
   assert.equal(await warned(),0,'no warning on the card: '+name);
  }
  set(check('healthy'),check('failed'),'staff_route_failed');
  await load('');await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/details'),id);
  await page.getByRole('group',{name:c.monitorStaff,exact:true}).getByText(c.healthFailed,{exact:true}).waitFor();
  set(check('failed'),check('failed'),'public_route_failed','staff_route_failed');
  assert.deepEqual(await says(),[c.healthFailed,reasons.guests[language]]);assert.equal(await warned(),1);
  set(null,check('healthy'),'public_probe_stale');
  assert.deepEqual(await says(),[c.remoteUnknown]);
  view.names.staff={assigned:'staff.venue.example',current:'staff.cafe.example',recordMoved:true};
  set(check('healthy'),check('failed'),'staff_record_moved');
  assert.deepEqual(await says(),[c.healthFailed]);assert.equal(await warned(),1);
 }finally{await browser.close();}
});

for(const way of ['Open remote access','Check address','Check again'] as const)for(const answer of ['read','failed','limited'] as const)
 test(`${way} finds newer settings: the venue list is read once more (${answer})`,async()=>{
 const {browser,page,installation,view,list,settings,load,words,button,panel,remote}=await portal('en');
 try{
  view.venueName={eligible:true};
  if(way==='Open remote access'){
   settings.fails=true;
   await load('');await page.locator('main a.venue-fact[href$="/remote-access"]').click();
   await button(c.remoteSetup).waitFor();settings.fails=false;
  }else await load('/remote-access');
  const inWindow=(name:string)=>page.locator('wt-modal').getByRole('button',{name,exact:true});
  if(way!=='Open remote access')await button(c.addressChoose).click();
  if(way==='Check again'){
   await inWindow(c.addressCheck).click();
   settings.claimLost=settings.fails=true;
   await inWindow(c.addressChoose).click();await inWindow(c.remoteCheckAgain).waitFor();settings.fails=false;
  }
  view.revision=installation.revision=2;Object.assign(remote,{state:'provisioning',health:'unknown'});
  if(way!=='Open remote access'){settings.taken=true;view.venueName={eligible:true,hostname:'alba.example',state:'setting-up'};}
  list.fails=answer==='failed';list.limited=answer==='limited';
  const reads=list.reads;let release!:()=>void;list.held=new Promise(resolve=>{release=resolve;});
  await (way==='Open remote access'?button(c.remoteSetup):inWindow(way==='Check address'?c.addressCheck:c.remoteCheckAgain)).click();
  await panel.locator('#remote-name-public').waitFor();
  if(way!=='Open remote access')await panel.getByText(c.addressSettingUp,{exact:true}).waitFor();
  assert.deepEqual(await words(),[],'no old state word while the list is read');
  await page.waitForFunction(()=>(window as any).app.installations.pending);
  release();list.held=undefined;
  await page.waitForFunction(()=>!(window as any).app.installations.pending);
  if(answer==='read')assert.deepEqual(await words(),['Setting up']);
  else{await page.waitForTimeout(2300);assert.deepEqual(await words(),[]);}
  assert.equal(list.reads,reads+1);
  assert.equal(await page.locator(way==='Open remote access'?'main h1':'#remote-name-public').evaluate(el=>el===document.activeElement),true,'the keyboard stays');
 }finally{await browser.close();}
});

test('a lost reply about menu sharing finds newer settings: the venue list is read once more',async()=>{
 const {browser,page,installation,view,list,load,words,button,remote}=await portal('en');
 try{
  view.guestMenu={version:1,venueId:id,live:true,revision:0,state:'blocked'};
  await load('/remote-access');
  view.revision=installation.revision=2;Object.assign(remote,{state:'provisioning',health:'unknown'});
  const reads=list.reads;
  assert.equal(await page.locator('.remote-setup > wt-card').getByRole('button',{name:c.guestMenuEnable}).count(),1);
  await button(c.guestMenuEnable).click();
  await page.locator('.remote-setup').getByText(c.requestFailed,{exact:true}).waitFor();
  assert.equal(await page.locator('.remote-setup > .snapshot-actions:not(:has(a, wt-button))').count(),0);
  await page.locator('.remote-setup').getByText('Setting up',{exact:true}).waitFor();
  assert.deepEqual(await words(),['Setting up']);
  assert.equal(list.reads,reads+1);
 }finally{await browser.close();}
});

test('a lost Stop reply with the same domain reports a failed request beside Stop',async()=>{
 const {browser,page,view,load,button,panel}=await portal('en');
 try{
  view.names.public.current=own;
  await load('/remote-access');
  await page.route('**/remote-access/apply',route=>route.abort());
  await button(c.addressStop.replace('{a}',own)).click();
  await page.locator('.action-window').getByRole('button',{name:c.addressStopConfirm}).click();
  const line=panel.locator('wt-form-actions').getByRole('alert');
  assert.equal(await line.innerText(),c.requestFailed);
 }finally{await browser.close();}
});

test('a line separates the address buttons from the address',async()=>{
 const {browser,view,load,panel}=await portal('en');
 try{
  view.venueName={eligible:true};
  await load('/remote-access');
  assert.equal(await panel.locator('.public-addresses wt-card > .snapshot-actions').last().evaluate(el=>getComputedStyle(el).borderTopWidth),'1px');
 }finally{await browser.close();}
});
