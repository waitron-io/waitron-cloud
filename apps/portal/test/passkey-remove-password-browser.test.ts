import {windowButton} from './action-window-button.ts';
import {addVirtualAuthenticator} from './fixtures.ts';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';
const bundle=await build({stdin:{contents:`import {applyTokens} from '@waitron-io/ui-core/tokens';import {PortalApp} from './src/app.ts';applyTokens(document.body);new PortalApp(document.querySelector('#portal'));`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8'),id='12345678-1234-4234-8234-123456789abc';
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: Remove requires the shared window and retains refusal and cooldown feedback`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}}),c=translations[locale];page.setDefaultTimeout(4000);await addVirtualAuthenticator(page.context(),page);
  const writes:{path:string;body:unknown}[]=[];let fresh=false,limited=false;
  await page.route('https://portal.test/account/settings',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
   const request=route.request(),path=new URL(request.url()).pathname.replace('/api/account','');
   if(path==='/session'||path==='/session/activity')return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
   if(path==='/action-proof')return route.fulfill({json:{methods:['email'],freshUntil:fresh?'2099-01-01T00:00:00Z':null}});
   if(path==='/passkeys')return route.fulfill({json:{passkeys:[{id,createdAt:'2026-10-24T12:00:00Z',lastUsedAt:null}]}});
   if(path==='/authenticator')return route.fulfill({json:{active:false,version:0,recoveryCodesRemaining:0,available:true}});
   if(request.method()==='POST')writes.push({path,body:request.postDataJSON()});
   if(path==='/passkeys/remove')return limited?route.fulfill({status:429,headers:{'retry-after':'60'},json:{error:'rate_limited'}}):route.fulfill({status:403,json:{error:'credentials_invalid'}});
   return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/settings');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  const section=page.locator('.passkeys'),remove=section.getByRole('button',{name:`${c.passkeyRemove} · ${locale === 'es' ? 'Llave de acceso 1' : 'Passkey 1'}`,exact:true}),add=section.getByRole('button',{name:c.passkeyAdd,exact:true});
  const dialog=page.locator('.action-window'),confirm=windowButton(page,c.passkeyRemove),email=windowButton(page,c.actionProofEmail);
  await remove.click();await confirm.waitFor();
  assert.equal(await email.count(),0);
  await confirm.click();await email.waitFor();
  await dialog.getByText(locale==='en'?'Verify it’s you to remove a passkey':'Verifica que eres tú para quitar una llave de acceso',{exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.action-window [data-email]')?.matches(':focus-within'));assert.equal(await confirm.count(),0);assert.deepEqual(writes,[]);
  assert.equal(await page.locator('input[name=passkeyPassword]').count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await windowButton(page,c.billingBackupCancel).click();fresh=true;await remove.click();await confirm.click();await dialog.getByRole('alert').getByText(c.actionProofUnavailable,{exact:true}).waitFor();
  // The window reads the check again and tries once more before it reports the refusal.
  assert.deepEqual(writes,[{path:'/passkeys/remove',body:{id}},{path:'/passkeys/remove',body:{id}}]);
  limited=true;await confirm.click();await dialog.getByRole('alert').getByText(c.limited,{exact:true}).waitFor();assert.equal(writes.length,3);
  await windowButton(page,c.billingBackupCancel).click();
  assert.equal(await remove.isDisabled(),true);assert.equal(await add.isDisabled(),true);
 }finally{await browser.close();}
});
for(const locale of ['en','es'] as const)test(`${locale}: New recovery codes refused for a passkey account says in the window that the identity was not verified`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale}),c=translations[locale];page.setDefaultTimeout(4000);
  await page.route('https://portal.test/**',route=>{
   const path=new URL(route.request().url()).pathname.replace('/api/account',''),late='2099-01-01T00:00:00Z';
   if(path==='/account/settings')return route.fulfill({contentType:'text/html',body:'<!doctype html><div id="portal" class="portal"></div>'});
   if(path==='/authenticator/regenerate')return route.fulfill({status:403,json:{error:'credentials_invalid'}});
   const json={'/session':{accountId:'owner',expiresAt:late},'/session/activity':{accountId:'owner',expiresAt:late},'/action-proof':{methods:['passkey'],freshUntil:late},
    '/passkeys':{passkeys:[{id,createdAt:'2026-10-24T12:00:00Z',lastUsedAt:null}]},'/authenticator':{active:false,version:0,recoveryCodesRemaining:0,available:true}}[path];
   return route.fulfill(json?{json}:{status:503,json:{error:'temporarily_unavailable'}});
  });
  await page.goto('https://portal.test/account/settings');await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  const codes=page.getByRole('button',{name:locale==='en'?'Add recovery codes':'Añadir códigos de recuperación',exact:true});
  await codes.waitFor();
  assert.equal(await page.locator('.venue-fact').filter({has:codes}).getByText(locale==='en'?'Recovery codes None':'Códigos de recuperación Ninguno',{exact:true}).count(),1);
  await codes.click();await windowButton(page,c.factorAddCodes).click();
  await page.locator('.action-window').getByRole('alert').getByText(c.actionProofUnavailable,{exact:true}).waitFor();
 }finally{await browser.close();}
});
