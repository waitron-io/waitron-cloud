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
 applyTokens(document.body);
 new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const token='A'.repeat(43),expiresAt='2030-01-01T00:00:00.000Z',password=' current password ';
const flows:{action:'login'|'begin'|'remove'|'regenerate'|'activate';active:boolean;missing:'password'|'proof'|'confirmation'}[]=[
 {action:'login',active:true,missing:'proof'},
 {action:'activate',active:false,missing:'confirmation'},
 {action:'activate',active:true,missing:'confirmation'},
];
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280]){
 test(`${locale} ${theme} ${width}: blank authenticator input gives feedback and can be corrected`,async t=>{
  const browser=await chromium.launch({headless:true});
  try{for(const flow of flows)await t.test(`${flow.action} active=${flow.active} missing=${flow.missing}`,async()=>{
   const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:900}});page.setDefaultTimeout(3000);
   const c=translations[locale],login=flow.action==='login',path=login?'/login':'/account/settings';
   const writes:{path:string;body:unknown}[]=[];
   try{
    await page.route('https://portal.test'+path,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
    await page.route('**/api/account/**',route=>{
        const actionProof=mockActionProof(route);if(actionProof)return actionProof;
     const request=route.request(),endpoint=new URL(request.url()).pathname.replace('/api/account','');
     if(endpoint==='/session'||endpoint==='/session/activity')return login?route.fulfill({status:401,json:{error:'credentials_invalid'}}):route.fulfill({json:{accountId:'owner',expiresAt}});
     if(endpoint==='/authenticator')return route.fulfill({json:{active:flow.active,version:flow.active?1:0,recoveryCodesRemaining:flow.active?10:0,available:true}});
     if(request.method()==='POST')writes.push({path:endpoint,body:request.postDataJSON()});
     if(endpoint==='/authenticator/cancel'&&theme==='light')return route.fulfill({status:204});
     if(endpoint==='/login')return route.fulfill({status:202,json:{factorRequired:true,challengeToken:token,expiresAt}});
     if(endpoint==='/authenticator/begin'&&flow.action==='activate')return route.fulfill({json:{pendingToken:token,secret:'JBSWY3DPEHPK3PXP',uri:'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP',expiresAt}});
     if(endpoint==='/login/factor'||endpoint.startsWith('/authenticator/'))return route.fulfill({status:403,json:{error:'credentials_invalid'}});
     return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
    });
    await page.goto('https://portal.test'+path);await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
    if(login){
     await page.locator('input[name=email]').fill('owner@example.test');await page.locator('input[name=password]').fill(password);
     await page.getByRole('button',{name:c.login,exact:true}).click();await page.locator('input[name=factorProof]').waitFor();
    }else{
     await page.locator('.authenticator h3').waitFor();
     if(flow.action==='activate'){

      if(login)await page.locator('input[name=factorProof]').fill('123456');
      if(flow.active)await page.locator('#edit-authenticator').click();
      else {
       await page.getByText(c.factorOff,{exact:true}).waitFor();
       assert.equal(await page.getByText(c.factorIntro,{exact:true}).isVisible(),false);
      }
      if(flow.active)assert.equal(await page.getByRole('button',{name:locale==='es'?'Reemplazar autenticador':'Replace authenticator',exact:true}).count(),1);
      let release!:()=>void;
      const hold=new Promise<void>(resolve=>{release=resolve;});
      if(flow.active)await page.route('**/action-proof',async route=>{await hold;await route.fallback();});
      await page.getByRole('button',{name:flow.active?c.factorReplace:c.factorEnable,exact:true}).click();
      if(flow.active)try{
       const cancel=page.locator('.authenticator wt-modal').getByRole('button',{name:c.billingBackupCancel,exact:true});
       assert.ok(await cancel.isDisabled());await page.keyboard.press('Escape');assert.ok(await cancel.isVisible());
      }finally{release();}
      await page.locator('input[name=factorConfirmation]').waitFor();
      const dialog=page.locator('.authenticator wt-modal');
      await dialog.getByText(c.factorSessions,{exact:true}).waitFor();
      assert.equal(await dialog.getByText(c.factorIntro,{exact:true}).count(),0);
     }

     if(flow.action==='activate')await page.locator('input[name=factorConfirmation]').fill(flow.missing==='confirmation'?' \t ':'654 321');
    }
    if(login)await page.locator('input[name=factorProof]').fill(flow.missing==='proof'?' \t ':'123 456');
    writes.length=0;
    const label=login?c.factorVerify:flow.action==='begin'?(flow.active?c.factorReplace:c.factorEnable):flow.action==='remove'?c.factorRemove:flow.action==='regenerate'?c.codesReplaceLabel:c.factorActivate;
    if(flow.action==='activate'&&flow.active)await page.locator('input[name=factorConfirmation]').press('Enter');
    else await page.getByRole('button',{name:label,exact:true}).click();
    const message=flow.missing==='password'?c.requiredPassword:locale==='en'?'Enter your code.':'Introduce tu código.';
    const feedback=login?page.locator('.form-message'):page.locator('.authenticator wt-form-actions [role=alert]');
    // Signing in marks the code's own field; the red line holds only what the server refused.
    const fieldFeedback=login?page.locator('wt-input[name=factorProof]'):page.locator('wt-input[name=factorConfirmation]');
    await fieldFeedback.getByText(message,{exact:true}).waitFor();
    assert.equal(await feedback.count(),0);
    if(!login)assert.equal(await page.getByText(message,{exact:true}).count(),1);
    assert.equal(await fieldFeedback.getByText(message,{exact:true}).count(),1);assert.deepEqual(writes,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(process.env.AUTHENTICATOR_REQUIRED_RECEIPT_DIR&&((login)||(flow.action==='begin'&&!flow.active)||(flow.action==='activate'&&!flow.active&&flow.missing==='confirmation'))){
     await mkdir(process.env.AUTHENTICATOR_REQUIRED_RECEIPT_DIR,{recursive:true});
     await page.screenshot({path:`${process.env.AUTHENTICATOR_REQUIRED_RECEIPT_DIR}/${locale}-${theme}-${width}-${flow.action}.png`,fullPage:true});
    }
    const field=flow.missing==='password'?'factorPassword':flow.missing==='confirmation'?'factorConfirmation':'factorProof';
    const invalid=page.locator(`wt-input[name=${field}]`);
    assert.equal(await invalid.evaluate(element=>(element as HTMLElement & {error:string}).error),message);
    assert.equal(await invalid.locator('input').getAttribute('aria-invalid'),'true');
    assert.equal(await invalid.getByText(message,{exact:true}).count(),1);
    for(const other of ['factorPassword','factorProof','factorConfirmation'].filter(name=>name!==field)){
     const input=page.locator(`wt-input[name=${other}]`);
     if(await input.count())assert.equal(await input.evaluate(element=>(element as HTMLElement & {error:string}).error),'');
    }
    await page.locator(`input[name=${field}]`).fill(flow.missing==='password'?password:flow.missing==='confirmation'?'654 321':'123 456');
    const endpoint=login?'/login/factor':`/authenticator/${flow.action}`;
    const reply=page.waitForResponse('**/api/account'+endpoint);await page.getByRole('button',{name:label,exact:true}).click();await reply;
    assert.deepEqual(writes,[{path:endpoint,body:login?{challengeToken:token,proof:{kind:'totp',code:'123456'}}:{...(flow.action==='activate'?{pendingToken:token,code:'654321'}:{})}}]);
    await feedback.getByText(c.credentials,{exact:true}).waitFor();assert.equal(await feedback.getByText(message,{exact:true}).count(),0);assert.equal(await fieldFeedback.getByText(message,{exact:true}).count(),0);
    for(const input of await page.locator('.authenticator wt-input, wt-input[name=factorProof]').all()){
     assert.equal(await input.evaluate(element=>(element as HTMLElement & {error:string}).error),'');
     assert.equal(await input.locator('input').getAttribute('aria-invalid'),'false');
    }
    if(flow.action==='activate'&&flow.active){
     await page.keyboard.press('Escape');await page.locator('.factor-secret').waitFor({state:'detached'});
     if(theme==='light')assert.ok(await page.locator('#edit-authenticator').evaluate(el=>el===document.activeElement));
     await page.locator('#edit-authenticator').click();await page.getByRole('button',{name:c.factorReplace,exact:true}).waitFor();
    }
   }finally{await page.close();}
  });}finally{await browser.close();}
 });
}
