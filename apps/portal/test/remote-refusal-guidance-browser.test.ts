import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';
const id='20000000-0000-4000-8000-000000000001';
const otherVenue='10000000-0000-4000-8000-000000000001';
const view={installationId:id,revision:1,revoked:false,names:{staff:{assigned:'staff.venue.example',current:'staff.venue.example'},public:{assigned:'venue.example',current:'venue.example'}},service:{state:'provisioning',health:'unknown',observedAt:null,validUntil:null}};
const installation={installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'test',revision:1,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,
 overview:{organisationName:'Harbour Kitchen',businessName:'Harbour Kitchen',countryCode:'ES',latestSnapshotAt:null,verifiedSnapshotAt:null},
 services:['remote_access','continuous_backup','retained_snapshots'].map(service=>({service,state:'unconfigured',health:'unknown',failure:null,observedAt:null}))};
const bundle=await build({stdin:{contents:`import {applyTokens} from '@waitron-io/ui-core/tokens';import {PortalApp} from './src/app.ts';applyTokens(document.body);window.app=new PortalApp(document.querySelector('#portal'));`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
 test(`${locale} ${theme} ${width}: remote refusals offer current limits and read-only navigation`,async()=>{
  const browser=await chromium.launch({headless:true});
  try{
   const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
   const c=translations[locale];let denied='',code='',revoked=false,statusRevoked=false,billing=false,connectedRequired=false,installationReads=0;const writes:string[]=[];
   await page.route('https://portal.test/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(!path.startsWith('/api/account/'))return route.fulfill({contentType:'text/html',body:`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style><div id="portal" class="portal"></div><script>${bundle.outputFiles[0]!.text}</script>`});
    const endpoint=path.slice('/api/account/'.length);
    if(endpoint==='action-proof')return route.fulfill({json:{methods:['passkey','recovery'],freshUntil:'2099-01-01T00:00:00Z'}});
    if(endpoint==='session'||endpoint==='session/activity')return route.fulfill({json:{accountId:id,expiresAt:'2099-01-01T00:00:00Z',...(billing||connectedRequired?{billingTrialAvailable:true}:{})}});
    if(endpoint==='billing/read'&&billing)return route.fulfill({json:{venues:[{venueId:id,level:'registered',canStartTrial:false,trial:null}]}});
    if(endpoint==='billing/read'&&connectedRequired)return route.fulfill({json:{venues:[otherVenue,id].map(venueId=>({venueId,level:'registered',canStartTrial:true,trial:null}))}});
    if(endpoint==='installations'){installationReads++;return route.fulfill({json:{installations:[{...installation,revokedAt:revoked?'2026-01-01T00:00:00Z':null}]}});}
    if(endpoint===denied){writes.push(endpoint);return route.fulfill({status:403,json:{error:code}});}
    if(endpoint==='remote-access/status')return route.fulfill({json:connectedRequired?{...view,connectedRequired:true,names:null,service:{...view.service,state:'unconfigured'}}:{...view,revoked:statusRevoked||revoked}});
    if(endpoint==='remote-access/dns')return route.fulfill({json:{installationId:id,kind:'staff',hostname:'staff.cafe.example',records:[{type:'CNAME',name:'staff.cafe.example',value:view.names.staff.assigned}]}});
    if(endpoint==='remote-access/apply'||endpoint==='installations/remove')writes.push(endpoint);
    return route.fulfill({status:503,json:{error:'unavailable'}});
   });
   for(const [cause,key] of [['remote_plan_required','remotePlanRequired'],['remote_setup_required','remoteSetupRequired'],['remote_test_only','remoteTestOnly'],['revoked','remoteRevoked']] as const){
    for(const action of ['dns','apply']){
     billing=cause==='remote_plan_required'&&action==='dns';
     denied='';revoked=false;await page.goto('https://portal.test/account/venues/'+id+'/remote-access');
     const section=page.locator('.remote-setup');await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();await page.locator('wt-modal.action-window').locator('input').fill('staff.cafe.example');
     code=cause;denied='remote-access/'+action;
     await page.locator('wt-modal.action-window').getByRole('button',{name:c.remoteReview,exact:true}).click();
     if(action==='apply')await page.locator('wt-modal.action-window').getByRole('button',{name:c.remoteConfirm,exact:true}).click();
     await section.getByRole('alert').filter({hasText:c[key]}).waitFor();
     assert.equal(await section.locator('input').count(),0);assert.equal(await section.getByRole('group').count(),0);
     const expected={
      remote_plan_required:locale==='en'?'Remote access needs a paid plan.':'El acceso remoto requiere un plan de pago.',
      remote_setup_required:locale==='en'?'Remote access is not configured.':'El acceso remoto no está configurado.',
      remote_test_only:locale==='en'?'Remote access is only available for test venues.':'El acceso remoto solo está disponible para locales de pruebas.',
      revoked:c.remoteRevoked,
     };
     assert.equal((await section.getByRole('alert').innerText()).trim(),expected[cause]);
     assert.equal(await section.locator('a[href="/account/settings"]').count(),billing?0:1);
     assert.equal(await section.getByRole('button',{name:c.billing,exact:true}).count(),billing?1:0);
     const back=billing?section.getByRole('button',{name:c.billing,exact:true}):section.getByRole('link',{name:locale==='en'?'Account':'Cuenta',exact:true});await back.waitFor();
     assert.ok((await back.boundingBox())!.height>=44);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     if(process.env.REMOTE_REFUSAL_RECEIPT_DIR&&action==='dns'){
      await mkdir(process.env.REMOTE_REFUSAL_RECEIPT_DIR,{recursive:true});await section.scrollIntoViewIfNeeded();
      await page.screenshot({path:`${process.env.REMOTE_REFUSAL_RECEIPT_DIR}/${locale}-${theme}-${width}-${cause}.png`,fullPage:true});
     }
     if(cause==='revoked'){
      revoked=true;const before=installationReads;await section.getByRole('button',{name:locale==='en'?'Refresh':'Actualizar',exact:true}).click();
      await page.waitForFunction(()=>!(window as any).app.installations.pending);
      assert(installationReads>before);await page.locator('.installation').getByText(c.accessStopped,{exact:true}).waitFor();
      assert.equal(await page.locator('.installation').getByText(c.remoteRevoked,{exact:true}).count(),0,'the page says once that Cloud access stopped');
      assert.equal(await page.getByRole('heading',{level:1}).evaluate(title=>title===document.activeElement),true,'the keyboard moves to the title when the pressed Refresh goes');
      assert.equal(await page.getByRole('button',{name:c.refreshStatus,exact:true}).count(),1,'the revoked card guidance names the existing installation refresh');
      assert.equal(await page.locator('.installation').getByRole('button',{name:c.remoteSetup,exact:true}).count(),0);
     }else{
      assert.equal(await section.getByRole('button',{name:c.remoteSetup,exact:true}).count(),0,'the title already offers Refresh');
      if(action==='dns'){
       await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
       await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();await page.locator('wt-modal.action-window').locator('input').fill('staff.cafe.example');
       await page.locator('wt-modal.action-window').getByRole('button',{name:c.remoteReview,exact:true}).click();
       await section.getByRole('alert').filter({hasText:c[key]}).waitFor();
      }
      await back.click();await page.getByRole(billing?'heading':'dialog',{name:billing?c.billing:c.accountSettings,exact:true}).waitFor();
      if(billing)await page.locator('#connected-trial').getByText(c.billingRegistered,{exact:true}).waitFor();
     }
    }
   }
   denied='';revoked=false;statusRevoked=true;await page.goto('https://portal.test/account/venues/'+id+'/remote-access');
   await page.locator('.remote-setup').getByRole('status').filter({hasText:c.remoteRevoked}).waitFor();
   assert.equal(await page.getByRole('button',{name:c.refreshStatus,exact:true}).count(),1,'the page of a venue whose Cloud access was stopped keeps its one Refresh');
   assert.equal(await page.locator('.remote-setup input').count(),0);
   assert.equal(await page.locator('.remote-setup a[target=_blank]').count(),0);
   assert.equal(writes.filter(path=>path==='remote-access/apply').length,4,'one deliberate save refusal per cause; no automatic replay');
   assert.equal(writes.includes('installations/remove'),false);
   connectedRequired=true;await page.goto('https://portal.test/account/venues/'+id+'/remote-access');
   const panel=page.locator('.remote-setup');
   await panel.getByRole('status').filter({hasText:locale==='en'?'Remote access comes with the Connected plan.':'El plan Connected incluye el acceso remoto.'}).waitFor();
   assert.equal(await panel.locator('input').count(),0);
   if(process.env.REMOTE_REFUSAL_RECEIPT_DIR){
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({path:`${process.env.REMOTE_REFUSAL_RECEIPT_DIR}/${locale}-${theme}-${width}-connected.png`});
   }
   const trial=page.locator('.installation').getByRole('button',{name:c.billingStart,exact:true});
   assert.ok((await trial.boundingBox())!.height>=44);
   assert.ok((await trial.boundingBox())!.y > (await panel.getByRole('status').filter({hasText:c.remoteConnectedRequired}).boundingBox())!.y);
   await trial.click();
   const start=page.getByRole('button',{name:locale==='en'?'Start free trial':'Iniciar periodo gratuito',exact:true});
   await start.waitFor();
   assert.equal(await page.getByLabel(c.billingVenue,{exact:true}).inputValue(),id);
   assert.equal(await start.evaluate(element=>element.matches(':focus-within')),true);
  }finally{await browser.close();}
 });
