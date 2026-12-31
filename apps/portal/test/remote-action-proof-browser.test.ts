import {closeAccountSettings, openNavigation} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import axe from 'axe-core';
import {translations} from '../src/locale.ts';
const id='12345678-1234-4234-8234-123456789abc';
const view={installationId:id,revision:1,revoked:false,names:{staff:{assigned:'staff.venue.example',current:'staff.venue.example'},public:{assigned:'venue.example',current:'venue.example'}},service:{state:'provisioning',health:'unknown',observedAt:null,validUntil:null}};
const bundle=await build({stdin:{contents:`import {applyTokens} from '@waitron-io/ui-core/tokens';import {PortalApp} from './src/app.ts';applyTokens(document.body);new PortalApp(document.querySelector('#portal'));`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: remote setup asks for enrollment and proof before applying`,async t=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
  let release!:()=>void;
  const saving=new Promise<void>(resolve=>{release=resolve;});
  const c=translations[locale];let enrolled=false,freshUntil:string|null=null,applies=0;
  await page.route('https://portal.test/account/venues/'+id+'/remote-access',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
   const path=new URL(route.request().url()).pathname.replace('/api/account','');
   if(path==='/session'||path==='/session/activity')return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
   if(path==='/action-proof')return route.fulfill({json:{methods:enrolled?['passkey','recovery']:['email'],freshUntil}});
   if(path==='/action-proof/passkey/options')return route.fulfill({json:{ceremonyId:id,options:{challenge:'YWJj',rpId:'portal.test',userVerification:'required'}}});
   if(path==='/action-proof/factor'){freshUntil='2099-01-01T00:00:00Z';return route.fulfill({status:204});}
   if(path==='/installations')return route.fulfill({json:{installations:[{installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'test',revision:1,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'unconfigured',health:'unknown',failure:null,observedAt:null}))}]}});
   if(path==='/remote-access/status')return route.fulfill({json:view});
   if(path==='/remote-access/dns')return route.fulfill({json:{installationId:id,kind:'staff',hostname:'staff.cafe.example',records:[{type:'CNAME',name:'staff.cafe.example',value:'staff.venue.example'}]}});
   if(path==='/remote-access/apply'){applies++;return saving.then(()=>route.fulfill({json:{...view,revision:2,names:{...view.names,staff:{...view.names.staff,current:'staff.cafe.example'}}}}));}
   return route.fulfill({status:503,json:{error:'unavailable'}});
  });
  await page.goto('https://portal.test/account/venues/'+id+'/remote-access');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  const section=page.locator('wt-modal.action-window');
  await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  await section.locator('wt-input[name=remoteHostname] input').fill('staff.cafe.example');await section.getByRole('button',{name:c.remoteReview,exact:true}).click();
  const confirm=section.getByRole('button',{name:c.remoteConfirm,exact:true});await section.getByText(c.pairEnrollment,{exact:true}).waitFor();assert.ok(await confirm.isDisabled());
  assert.equal(applies,0,'enrollment guidance precedes the write');
  const capture=async(state:string)=>{await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run(document)).violations),[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));if(process.env.REMOTE_PROOF_RECEIPT_DIR){await mkdir(process.env.REMOTE_PROOF_RECEIPT_DIR,{recursive:true});await page.screenshot({path:`${process.env.REMOTE_PROOF_RECEIPT_DIR}/${locale}-${theme}-${width}-${state}.png`,fullPage:true});}};
  await section.locator('wt-form-actions').filter({has:page.getByRole('button',{name:c.remoteConfirm,exact:true})}).getByRole('alert').filter({hasText:c.pairEnrollment}).waitFor();
  await capture('enroll');await section.getByRole('link',{name:c.accountSettings,exact:true}).click();await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).pathname,'/account/settings');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'account-security-heading','the account link focuses security');await capture('security-focus');
  await page.evaluate(()=>{navigator.credentials.get=async()=>{throw new DOMException('Cancelled','NotAllowedError');};});
  enrolled=true;
  await closeAccountSettings(page, c);
  await openNavigation(page, c);
  await page.getByRole('navigation',{name:c.accountNav}).getByRole('link',{name:c.venueTitle,exact:true}).click();
  await page.locator('main').getByRole('link',{name:new RegExp('^'+c.remoteAccess)}).click();
  await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  assert.equal(await section.locator('wt-input[name=remoteHostname] input').inputValue(),'','leaving the venue drops what was typed');
  assert.equal(await confirm.count(),0);
  assert.equal(await section.getByText(c.pairEnrollment,{exact:true}).count(),0);
  await section.locator('wt-input[name=remoteHostname] input').fill('staff.cafe.example');
  await section.getByRole('button',{name:c.remoteReview,exact:true}).click();
  await confirm.click();
  const step=page.locator('.action-window');
  await step.getByRole('dialog',{name:c.verifyDomain}).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.action-proof').count(),0);
  assert.equal(await section.getByRole('alert').count(),0,'the initial proof prompt is not a failed verification');
  assert.equal(applies,0,'the prompt precedes the write');
  const useCode=step.getByRole('button',{name:c.useProofCode,exact:true});
  if(await useCode.isVisible())await useCode.click();
  const proofInput=step.locator('wt-input[name=actionProofCode] input');
  await proofInput.fill('11111111222222223333333344444444');
  await capture('proof');
  assert.equal(await proofInput.inputValue(),'11111111222222223333333344444444');
  assert.ok(await proofInput.evaluate(el=>el.matches(':focus')));
  assert.equal(applies,0);
  await step.locator('[data-confirm]:not([aria-disabled=true])').getByRole('button',{name:c.factorVerify,exact:true}).click();
  try {
   await t.waitFor(()=>assert.equal(applies,1),{timeout:3000});
   assert.equal(await step.locator('[data-confirm] button').getAttribute('aria-busy'),'true');
  } finally { release(); }
  await page.locator('.remote-setup').getByText(c.remoteSaved,{exact:true}).waitFor();assert.equal(applies,1);
  assert.equal(await step.count(),0);await capture('ready');
 }finally{await browser.close();}
});
