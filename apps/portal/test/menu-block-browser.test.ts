import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {after,test} from 'node:test';
import axe from 'axe-core';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import type {MenuBlockedNotice} from '../../../packages/registration/src/account-input.ts';
import {accountMail} from '../../../packages/registration/src/account-mail.ts';
import {translations,type Locale} from '../src/locale.ts';

const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true});
after(()=>browser.close());

const id='12345678-1234-4234-8234-123456789abc',contactEmail='contact@example.test';
const law={ground:'law',rule:'Synthetic law, article 1',facts:'A <b>synthetic</b> fact.',explanation:'Article 1 forbids it.',reportLed:true,
 authority:null,orderReference:null,orderDate:null,scope:null,challenge:null,since:'2026-12-22T11:04:00.000Z',ownerBlocked:false,contactEmail};
const order={...law,ground:'order',rule:null,facts:null,explanation:'Synthetic reason',reportLed:false,
 authority:'Synthetic authority',orderReference:'1/2026',orderDate:'2026-12-21',scope:'Synthetic place',challenge:'Appeal to the synthetic court'};
interface Options {locale?:Locale;width?:number;colorScheme?:'light'|'dark';timezoneId?:string;connectedRequired?:true;failed?:true;listed?:boolean;ownerStopped?:boolean}

async function portal(waitronBlock:object|undefined,{locale='en',width=390,colorScheme='light',timezoneId='Europe/Madrid',connectedRequired,failed,listed=true,ownerStopped=false}:Options={}){
 const context=await browser.newContext({locale,timezoneId,colorScheme,viewport:{width,height:900}}),page=await context.newPage(),c=translations[locale];
 page.setDefaultTimeout(5000);
 let reads=0;
 const guestMenu=(blocked:boolean)=>({version:1,venueId:id,live:true,revision:1,state:blocked?'blocked':'off',...(blocked&&waitronBlock?{waitronBlock}:{})});
 await page.route('https://portal.test/account/venues/'+id+'/remote-access',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><title>Waitron Cloud</title></head><body><div id="portal"></div></body></html>'}));
 await page.route('**/api/account/**',async route=>{
  switch(new URL(route.request().url()).pathname){
   case '/api/account/session':
   case '/api/account/session/activity':
    return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
   case '/api/account/installations':
    return route.fulfill({json:{installations:[{installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'production',revision:1,
     revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,...(waitronBlock&&listed?{menuBlockedByWaitron:true}:{}),
     services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'unconfigured',health:'unknown',failure:null,observedAt:null}))}]}});
   case '/api/account/remote-access/status':
    if(failed&&!reads++)return route.fulfill({status:503,json:{error:'unavailable'}});
    return route.fulfill({json:{installationId:id,revision:1,revoked:false,names:null,guestMenu:ownerStopped?{...guestMenu(false),state:'blocked'}:guestMenu(!!waitronBlock),...(connectedRequired?{connectedRequired}:{}),
     service:{state:'unconfigured',health:'unknown',observedAt:null,validUntil:null}}});
   case '/api/account/guest-menu/enable':
    return route.fulfill({json:guestMenu(true)});
   default:
    return route.fulfill({status:503,json:{error:'unavailable'}});
  }
 });
 await page.goto('https://portal.test/account/venues/'+id+'/remote-access');
 await page.addStyleTag({content:styles});
 await page.addScriptTag({content:bundle.outputFiles[0]!.text});
 const trigger=page.getByRole('button',{name:c.remoteSetup,exact:true}),region=page.getByRole('region',{name:c.guestMenuTitle,exact:true});
 const ready=async()=>page.locator('[id^=guest-menu-status-]').waitFor({state:'attached'});
 if(failed)await trigger.waitFor();else await ready();
 const rows=()=>region.locator('dl.pairing-details > dt').evaluateAll(terms=>terms.map(term=>[term.textContent!.trim(),term.nextElementSibling!.textContent!.replace(/\s+/g,' ').trim()]));
 return {context,page,trigger,region,rows,async open(){if(failed)await trigger.click();await ready();}};
}
async function assertAccessible(page:Awaited<ReturnType<typeof portal>>['page']){
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.evaluate(axe.source);
 assert.deepEqual((await page.evaluate(async()=>await window.axe.run(document))).violations.map(violation=>violation.id),[]);
}

const words={
 en:{blocked:'Blocked by Waitron',owner:'You also blocked this menu. Your block stays when Waitron lifts its own.',
  common:[['Since','22 Dec 2026 12:04'],['What is blocked','All your online menus, in every country'],['How long','Until Waitron lifts its block']],
  law:[['Reason','Illegal content'],['Rule',law.rule],['Facts',law.facts],['Did Waitron receive a report?','Yes'],['Who decided','A person, not software'],
   ['How to challenge this',`Write to ${contactEmail} or go to court.`]],
  order:[['Reason','Official order'],['Authority',order.authority],['Order','1/2026, 21 Dec 2026'],['The authority’s reason',order.explanation],
   ['Where the order applies','Synthetic place. Waitron cannot limit a block to certain places.'],['How to challenge the order',order.challenge],['Questions',contactEmail]],
  terms:'Against Waitron’s terms',section:['Rule','Section 4'],closed:'Guest menu: Blocked by Waitron'},
 es:{blocked:'Bloqueada por Waitron',owner:'También has bloqueado esta carta. Tu bloqueo seguirá cuando Waitron retire el suyo.',
  common:[['Desde','22 dic 2026 12:04'],['Qué se ha bloqueado','Todas tus cartas en internet, en todos los países'],['Cuánto tiempo','Hasta que Waitron retire su bloqueo']],
  law:[['Motivo','Contenido ilegal'],['Norma',law.rule],['Hechos',law.facts],['¿Recibió Waitron una denuncia?','Sí'],['Quién lo decidió','Una persona, no un programa'],
   ['Cómo impugnarlo',`Escribe a ${contactEmail} o acude a los tribunales.`]],
  order:[['Motivo','Orden oficial'],['Autoridad',order.authority],['Orden','1/2026, 21 dic 2026'],['Motivo de la autoridad',order.explanation],
   ['Dónde se aplica la orden','Synthetic place. Waitron no puede limitar un bloqueo a determinados lugares.'],['Cómo impugnar la orden',order.challenge],['Preguntas',contactEmail]],
  terms:'Contrario a las condiciones de Waitron',section:['Norma','Apartado 4'],closed:'Carta para clientes: Bloqueada por Waitron'},
};

for(const locale of ['en','es'] as const){
 const w=words[locale];
 for(const [ground,block] of [['law',law],['order',order]] as const)for(const [width,colorScheme] of [[390,'light'],[390,'dark'],[1280,'light'],[1280,'dark']] as const)
  test(`the owner reads why Waitron blocked the menu, with no button: ${ground} ${locale} ${colorScheme} ${width}`,async()=>{
   const p=await portal(block,{locale,width,colorScheme});
   try{
    await p.open();
    const state=p.region.getByRole('status');
    assert.equal(await state.innerText(),w.blocked);
    assert.ok(Number(await state.getByText(w.blocked,{exact:true}).evaluate(element=>getComputedStyle(element).fontWeight))>=600);
    assert.deepEqual(await p.rows(),[...w.common,...w[ground]]);
    assert.equal(await p.region.getByRole('button').count(),0);
    assert.equal(await p.region.getByRole('link',{name:contactEmail,exact:true}).getAttribute('href'),'mailto:'+contactEmail);
    assert.equal(await p.page.getByText(w.owner,{exact:true}).count(),0);
    await assertAccessible(p.page);
   }finally{await p.context.close();}
  });
 test(`a block under Waitron's terms, with no report, names the terms and the section: ${locale}`,async()=>{
  const p=await portal({...law,ground:'terms',rule:'4',reportLed:false},{locale});
  try{
   await p.open();
   const [reason,rule,,report]=(await p.rows()).slice(3);
   assert.deepEqual([reason![1],rule,report![1]],[w.terms,w.section,'No']);
  }finally{await p.context.close();}
 });
 test(`the owner's own block is explained below the facts: ${locale}`,async()=>{
  const p=await portal({...law,ownerBlocked:true},{locale});
  try{
   await p.open();
   assert.equal(await p.region.locator('dl.pairing-details + p').innerText(),w.owner);
   assert.equal(await p.region.getByRole('button').count(),0);
   await assertAccessible(p.page);
  }finally{await p.context.close();}
 });
 for(const [width,colorScheme] of [[390,'light'],[390,'dark'],[1280,'light']] as const)test(`after a failed read, the block is named beside the opening button: ${locale} ${colorScheme} ${width}`,async()=>{
  const p=await portal(law,{locale,width,colorScheme,failed:true});
  try{
   const line=p.page.locator('.installation').getByText(w.closed,{exact:true});
   await line.waitFor();
   const [button,text]=[(await p.trigger.boundingBox())!,(await line.boundingBox())!];
   assert.ok(text.x>=button.x+button.width&&text.y<button.y+button.height);
   assert.ok(button.height<50,'the button keeps its words on one line');
   await assertAccessible(p.page);
   await p.open();
   assert.equal(await line.count(),0);
  }finally{await p.context.close();}
 });
}

/** One stored rule, as the operator enters it, and how the notice shows it. The email prints the entry unchanged. */
const rules=[
 ['the Intellectual Property Act (Spain), article 17','Intellectual Property Act (Spain), article 17'],
 ['la Ley de Propiedad Intelectual, artículo 17','Ley de Propiedad Intelectual, artículo 17'],
 ['The Synthetic Act, article 1','Synthetic Act, article 1'],
 ['el Código Penal, artículo 1','Código Penal, artículo 1'],
 ['LOS Reglamentos Sintéticos','Reglamentos Sintéticos'],
 ['las normas sintéticas','Normas sintéticas'],
 ['los estatutos: la norma 1','Estatutos: la norma 1'],
 ['article 1 of the Synthetic Act','Article 1 of the Synthetic Act'],
 ['Theft Act 1968','Theft Act 1968'],
 ['Elecciones Sintéticas, artículo 1','Elecciones Sintéticas, artículo 1'],
 ['Laboral, artículo 1','Laboral, artículo 1'],
] as const;
for(const locale of ['en','es'] as const)test(`one stored rule reads right in both the email and the notice, whatever its language: ${locale}`,async()=>{
 for(const [rule,shown] of rules){
  const notice:MenuBlockedNotice={email:'owner@example.test',locale,accountId:id,organisationId:id,venueId:id,blockId:id,venueName:'Synthetic Bar',
   ground:'law',rule,facts:law.facts,explanation:law.explanation,reportLed:true,authority:null,orderReference:null,orderDate:null,scope:null,challenge:null,blockedAt:law.since,contactEmail};
  const {text}=accountMail(new URL('https://portal.test'),'menu_blocked',notice);
  assert.ok(text.includes(`\n${locale==='en'?'Reason: illegal content, under':'Motivo: contenido ilegal, según'} ${rule}. ${law.explanation}\n`),text);
  const p=await portal({...law,rule},{locale});
  try{
   await p.open();
   assert.deepEqual((await p.rows())[4],[locale==='en'?'Rule':'Norma',shown]);
  }finally{await p.context.close();}
 }
});
test("a section of Waitron's terms is shown as it was entered",async()=>{
 const p=await portal({...law,ground:'terms',rule:'the fourth'});
 try{
  await p.open();
  assert.deepEqual((await p.rows())[4],['Rule','Section the fourth']);
 }finally{await p.context.close();}
});
test('an order with no limit of place says nothing about places',async()=>{
 const p=await portal({...order,scope:null});
 try{
  await p.open();
  assert.deepEqual(await p.rows(),[...words.en.common,...words.en.order.filter(([term])=>term!=='Where the order applies')]);
 }finally{await p.context.close();}
});
test("an order's date is the same day west of Greenwich, and a place that ends in a full stop gets no second one",async()=>{
 const p=await portal({...order,scope:'Synthetic place.'},{timezoneId:'America/Los_Angeles'});
 try{
  await p.open();
  const rows=new Map(await p.rows() as [string,string][]);
  assert.equal(rows.get('Order'),'1/2026, 21 Dec 2026');
  assert.equal(rows.get('Where the order applies'),words.en.order[4]![1]);
 }finally{await p.context.close();}
});
test('a contact address with characters that end or escape a link keeps them',async()=>{
 const contactEmail='help#desk?50%@example.test',p=await portal({...law,contactEmail});
 try{
  await p.open();
  assert.equal(await p.region.getByRole('link',{name:contactEmail,exact:true}).getAttribute('href'),'mailto:help%23desk%3F50%25@example.test');
 }finally{await p.context.close();}
});
test('without a contact address, the rows that need it are left out',async()=>{
 for(const block of [law,order]){
  const {contactEmail:_,...unset}=block,p=await portal(unset);
  try{
   await p.open();
   assert.deepEqual(await p.rows(),[...words.en.common,...(block===law?words.en.law:words.en.order).slice(0,-1)]);
   assert.equal(await p.region.getByRole('link').count(),0);
  }finally{await p.context.close();}
 }
});
test('a menu that requires a plan still shows the block',async()=>{
 const p=await portal(law,{connectedRequired:true});
 try{
  await p.open();
  assert.equal(await p.region.getByRole('status').innerText(),words.en.blocked);
  assert.deepEqual(await p.rows(),[...words.en.common,...words.en.law]);
  assert.equal(await p.region.getByText(translations.en.guestMenuPlanRequired,{exact:true}).count(),1);
  assert.equal(await p.region.getByRole('button').count(),0);
 }finally{await p.context.close();}
});
test('an unblocked menu has no block notice or sharing action',async()=>{
 const p=await portal(undefined);
 try{
  assert.equal(await p.page.getByText('Blocked by Waitron').count(),0);
  await p.open();
  assert.equal(await p.region.getByRole('button').count(),0);
  assert.equal(await p.region.count(),0);
  assert.deepEqual(await p.rows(),[]);
 }finally{await p.context.close();}
});
test("a block found by the owner's own press takes the button away and moves focus to the state",async()=>{
 const p=await portal({...law,ownerBlocked:true},{ownerStopped:true,listed:false});
 try{
  await p.open();
  await p.region.getByRole('button',{name:'Share again',exact:true}).click();
  const state=p.region.getByRole('status').getByText(words.en.blocked,{exact:true});
  await state.waitFor();
  assert.equal(await p.region.getByRole('button').count(),0);
  await p.page.waitForFunction(()=>document.activeElement?.id.startsWith('guest-menu-status-'));
 }finally{await p.context.close();}
});
for(const [endpoint,label,lost] of [['guest-menu/enable','guestMenuEnable',false],['guest-menu/enable','guestMenuEnable',true]] as const){
 test(`a ${lost?'lost':'refused'} remote action focuses the error beside ${label}`,async()=>{
  const p=await portal(undefined,{ownerStopped:true});
  try{
   await p.open();
   await p.page.route('**/api/account/'+endpoint,route=>lost?route.abort():route.fulfill({status:429,json:{error:'rate_limited'}}));
   const panel=p.page.locator('.remote-setup');
   const button=p.page.getByRole('button',{name:translations.en[label],exact:true});
   await panel.locator('wt-button').filter({has:button}).click();
   await panel.getByText(lost?translations.en.requestFailed:translations.en.limited,{exact:true}).waitFor();
   const line=panel.locator('wt-form-actions').filter({has:button}).getByRole('alert');
   assert.equal(await line.count(),1);
   assert.ok(await line.evaluate(element=>element.matches(':focus')));
  }finally{await p.context.close();}
 });
}
test('a refused Refresh on Remote access puts the keyboard on one error under the title',async()=>{
 const p=await portal(undefined);
 try{
  await p.open();
  await p.page.route('**/api/account/remote-access/status',route=>route.fulfill({status:429,json:{error:'rate_limited'}}));
  await p.page.getByRole('button',{name:translations.en.refreshStatus,exact:true}).click();
  const line=p.page.getByRole('main').getByRole('alert');
  await line.filter({hasText:translations.en.limited}).waitFor();
  assert.equal(await line.count(),1);
  assert.equal(await p.page.getByRole('button',{name:translations.en.refreshStatus,exact:true}).count(),1);
  await p.page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='alert',undefined,{timeout:4000});
 }finally{await p.context.close();}
});
