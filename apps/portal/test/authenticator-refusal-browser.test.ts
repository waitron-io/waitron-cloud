import {windowButton} from './action-window-button.ts';
import {mockActionProof} from './action-proof-fixture.ts';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';
const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const token='A'.repeat(43),expiresAt='2030-01-01T00:00:00.000Z';
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
 test(`${locale} ${theme} ${width}: authenticator refusals give a usable next step`,async t=>{
  const browser=await chromium.launch({headless:true});
  try{for(const reason of ['confirm','cancel','setup_unavailable','factor_not_active','408','413','415'] as const)await t.test(reason,async()=>{
   const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(4000);
   const interrupted=reason==='confirm'||reason==='cancel';
   const setup=reason==='setup_unavailable'||interrupted;
   const c=translations[locale],writes:string[]=[];let statusReads=0;
   try{
    await page.route('https://portal.test/account/settings',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
    await page.route('**/api/account/**',route=>{
        const actionProof=mockActionProof(route);if(actionProof)return actionProof;
     const endpoint=new URL(route.request().url()).pathname.replace('/api/account','');
     if(endpoint==='/session'||endpoint==='/session/activity')return route.fulfill({json:{accountId:'owner',expiresAt}});
     if(endpoint==='/authenticator'){statusReads++;return route.fulfill({json:{active:reason==='factor_not_active'&&statusReads<=2,version:1,recoveryCodesRemaining:0,available:true}});}
     if(endpoint.startsWith('/authenticator/')){
      writes.push(endpoint);
      if(endpoint==='/authenticator/begin'&&setup)return route.fulfill({json:{pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP',expiresAt}});
      return route.fulfill({status:reason==='408'||interrupted?408:reason==='413'?413:reason==='415'?415:400,json:{error:interrupted||['408','413','415'].includes(reason)?'invalid_input':reason}});
     }
     return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
    });
    await page.goto('https://portal.test/account/settings');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});

    if(setup){
     await page.getByRole('button',{name:c.factorEnable,exact:true}).click();await page.locator('input[name=factorConfirmation]').fill('123456');
     if(reason==='confirm'){
      const cancel=await page.getByRole('button',{name:c.factorCancel,exact:true}).boundingBox();
      const confirm=await page.getByRole('button',{name:c.factorActivate,exact:true}).boundingBox();
      assert.ok(cancel&&confirm&&(width===390?cancel.y+cancel.height<=confirm.y:cancel.x+cancel.width<=confirm.x));
     }
     await page.getByRole('button',{name:reason==='cancel'?c.factorCancel:c.factorActivate,exact:true}).click();
    }else if(reason==='factor_not_active'){
     await page.locator('#edit-authenticator').click();
await page.getByRole('button',{name:c.factorRemove,exact:true}).click();await windowButton(page,c.factorRemove).click();
    }else await page.getByRole('button',{name:c.factorEnable,exact:true}).click();
    const message=reason==='408'||interrupted?c.factorRequestInterrupted:reason==='413'?c.factorRequestSize:reason==='415'?c.factorRequestFormat:reason==='setup_unavailable'?(locale==='en'?'This setup is no longer available.':'Esta configuración ya no está disponible.')
     :reason==='factor_not_active'?(locale==='en'?'Your authenticator is no longer active.':'Tu autenticador ya no está activo.')
     :c.factorRequestFormat;
    if(reason==='factor_not_active'){await page.locator('.action-window').getByRole('alert').getByText(message,{exact:true}).waitFor();await windowButton(page,c.billingBackupCancel).click();}
    const control=reason==='confirm'?page.getByRole('button',{name:c.factorActivate,exact:true}):page.locator('#factor-enable');
    const row=page.locator('.authenticator wt-form-actions').filter({has:control});
    const refusal=reason==='factor_not_active'?page.locator('wt-form-actions').filter({has:page.getByRole('button',{name:c.factorRefresh,exact:true})}).getByRole('alert')
      :row.locator('[role=alert]');
    if(setup){
     await page.locator('.authenticator').getByText(message,{exact:true}).waitFor();
     assert.equal(await refusal.count(),1);
     await row.locator('[data-error]:focus').waitFor();
     assert.equal(await page.locator('input[name=factorConfirmation]').count(),reason==='confirm'?1:0);
    }
    await refusal.getByText(message,{exact:true}).waitFor();
    assert.equal(await page.locator('input[name=factorPassword]').count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(reason==='setup_unavailable'){assert.equal(await page.locator('input[name=factorConfirmation]').count(),0);await page.getByRole('button',{name:c.factorEnable,exact:true}).waitFor();}
  if(width===390&&(reason==='confirm'||reason==='408'))for(const label of reason==='confirm'?[c.factorCancel,c.factorActivate]:[c.factorRefresh]){
   const lines=await page.locator('wt-button').filter({hasText:label}).first().evaluate(el=>{
    const range=document.createRange();range.selectNodeContents(el);return range.getClientRects().length;
   });
   assert.equal(lines,1,label);
  }
    if(process.env.AUTHENTICATOR_REFUSAL_RECEIPT_DIR){await mkdir(process.env.AUTHENTICATOR_REFUSAL_RECEIPT_DIR,{recursive:true});await page.locator('.authenticator').scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.AUTHENTICATOR_REFUSAL_RECEIPT_DIR}/${locale}-${theme}-${width}-${reason}.png`});}
    if(reason==='factor_not_active'||['408','413','415'].includes(reason)){
     await page.getByRole('button',{name:c.factorRefresh,exact:true}).click();await page.getByRole('button',{name:c.factorEnable,exact:true}).waitFor();
     assert.equal(await page.locator('input[name=factorProof]').count(),0);assert.equal(statusReads,reason==='factor_not_active'?3:2,'the window reads the status once as it opens');
    }
    assert.deepEqual(writes,setup?['/authenticator/begin',reason==='cancel'?'/authenticator/cancel':'/authenticator/activate']:reason==='factor_not_active'?['/authenticator/remove']:['/authenticator/begin']);
   }finally{await page.close();}
  });}finally{await browser.close();}
 });

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: a refused sign-in code names its verify button`,async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:900}});page.setDefaultTimeout(4000);const c=translations[locale];
  await page.route('https://portal.test/login',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
  await page.route('**/api/account/**',route=>{
        const actionProof=mockActionProof(route);if(actionProof)return actionProof;
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/login'))return route.fulfill({status:202,json:{factorRequired:true,challengeToken:token,expiresAt}});
   if(path.endsWith('/login/factor'))return route.fulfill({status:408,json:{error:'invalid_input'}});
   return route.fulfill({status:401,json:{error:'unauthenticated'}});
  });
  await page.goto('https://portal.test/login');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  await page.locator('input[name=email]').fill('owner@example.test');await page.locator('input[name=password]').fill('current password');await page.getByRole('button',{name:c.login,exact:true}).click();
  await page.locator('input[name=factorProof]').fill('123456');const verify=page.getByRole('button',{name:c.factorVerify,exact:true});await verify.click();
  const message=page.getByRole('alert').filter({hasText:c.requestBodyInterrupted});await message.waitFor();assert.equal(await message.getByText(c.requestBodyInterrupted,{exact:true}).count(),1);assert.equal(await verify.isEnabled(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.AUTHENTICATOR_REFUSAL_RECEIPT_DIR){await mkdir(process.env.AUTHENTICATOR_REFUSAL_RECEIPT_DIR,{recursive:true});await page.screenshot({path:`${process.env.AUTHENTICATOR_REFUSAL_RECEIPT_DIR}/${locale}-${theme}-${width}-verify.png`});}
 }finally{await browser.close();}
});

test('an uncertain authenticator change gives the same short notice as an uncertain password change',()=>{
 for(const c of Object.values(translations))assert.equal(c.factorChangeUncertain,c.credentialChangeUncertain);
});
