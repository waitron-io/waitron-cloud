import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import axe from 'axe-core';
import {translations} from '../src/locale.ts';
import type {RemoteView} from '../src/remote-types.ts';

const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app=new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const id='12345678-1234-4234-8234-123456789abc';
const original:RemoteView={installationId:id,revision:1,revoked:false,
 names:{staff:{assigned:'staff.venue.example',current:'staff.venue.example'},public:{assigned:'venue.example',current:'venue.example'}},
 service:{state:'ready',health:'healthy',observedAt:'2026-10-25T10:00:00Z',validUntil:'2099-01-01T00:00:00Z'}};


const outcomes={
 upstream_non_200:['The box answered with an error.','El servidor ha respondido con un error.'],
 upstream_timeout:['The box did not answer.','El servidor no ha respondido.'],
 upstream_response_limit:['The box answered with an error.','El servidor ha respondido con un error.'],
 upstream_transport:['The box did not answer.','El servidor no ha respondido.'],
 forward_internal:null,
 success:null,
 unknown:null,
} as const;
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: forwarding categories, expiry and refresh keep private evidence current`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
  const c=translations[locale],language=locale==='en'?0:1,now=Date.now();let saved:RemoteView=structuredClone(original),reads=0;
  await page.clock.install({time:now});
  await page.route('https://portal.test/account/venues/'+id+'/remote-access',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
   const path=new URL(route.request().url()).pathname.replace('/api/account','');
   if(path==='/session'||path==='/session/activity')return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
   if(path==='/installations')return route.fulfill({json:{installations:[{installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'test',revision:1,revokedAt:null,lastContactAt:new Date(now).toISOString(),leaseExpiresAt:'2099-01-01T00:00:00Z',canRevoke:true,services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:service==='remote_access'?'ready':'unconfigured',health:service==='remote_access'?'failed':'unknown',failure:null,observedAt:service==='remote_access'?new Date(now).toISOString():null}))}]}});
   if(path==='/remote-access/status'){reads++;return route.fulfill({json:saved});}
   return route.fulfill({status:503,json:{error:'unavailable'}});
  });
  await page.goto('https://portal.test/account/venues/'+id+'/remote-access');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});await page.locator('.remote-setup .fact-value').first().waitFor();
  const state=page.locator('.remote-setup > [role=status]'),word=locale==='en'?'Not working':'No funciona';
  const says=async(...lines:string[])=>{
   await page.waitForFunction(wanted=>document.querySelector('.remote-setup > [role=status] > p')?.textContent===wanted,lines.join(' · '));
   assert.equal(await state.count(),1);
   assert.deepEqual(await state.locator('p').allInnerTexts(),[lines.join(' · ')]);
  };
  for(const [category,text] of Object.entries(outcomes)){
   saved={...original,publicForward:category==='unknown'?null:{category:category==='success'?null:category as any,observedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+10000).toISOString()}};
   await page.evaluate(id=>(window as any).app.remote.open(id),id);
   await says(word,...(text?[text[language]]:[]));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(process.env.FORWARDING_RECEIPT_DIR){await mkdir(process.env.FORWARDING_RECEIPT_DIR,{recursive:true});await page.screenshot({path:`${process.env.FORWARDING_RECEIPT_DIR}/${locale}-${theme}-${width}-${category}.png`,fullPage:true});}
  }
  saved={...original,publicForward:{category:'upstream_timeout',observedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+10000).toISOString()}};
  await page.evaluate(id=>(window as any).app.remote.open(id),id);const before=reads;
  await says(word,outcomes.upstream_timeout[language]);await page.clock.runFor(11000);await says(word);assert.equal(reads,before,'expiry clears without fetching');
  saved={...original,publicForward:{category:'upstream_non_200',observedAt:new Date(now+10000).toISOString(),expiresAt:new Date(now+30000).toISOString()}};
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();await says(word,outcomes.upstream_non_200[language]);assert.equal(reads,before+1);
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).focus();assert(await page.getByRole('button',{name:c.refreshStatus,exact:true}).evaluate(button=>button===document.activeElement||button===document.activeElement?.shadowRoot?.activeElement));
  await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run(document)).violations),[]);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));assert(!((await page.locator('#portal').textContent())??'').includes(outcomes.upstream_non_200[language]), 'pagehide erases private evidence before drawing');
  const stored=await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));for(const privateValue of ['upstream_timeout','publicForward','observedAt'])assert(!stored.includes(privateValue));
 }finally{await browser.close();}
});
