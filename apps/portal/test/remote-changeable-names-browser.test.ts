import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';
import type {RemoteView} from '../src/remote-types.ts';

const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app=new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const id='12345678-1234-4234-8234-123456789abc',own='staff.cafe.example';
const assigned={staff:'staff.venue.example',public:'venue.example'};

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])for(const setup of ['both','public','public with own staff name'] as const){
 test(`${locale} ${theme} ${width}: changeable addresses: ${setup}`,async()=>{
  const browser=await chromium.launch({headless:true});
  try{
   const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(10_000);
   const c=translations[locale],only=setup!=='both',calls:{path:string;body:Record<string,string>}[]=[];
   let saved:RemoteView={installationId:id,revision:1,revoked:false,...(only?{changeable:['public'] as const}:{}),
    names:{staff:{assigned:assigned.staff,current:setup==='public with own staff name'?own:assigned.staff},public:{assigned:assigned.public,current:assigned.public}},
    service:{state:'provisioning',health:'unknown',observedAt:null,validUntil:null}};
   await page.route('https://portal.test/account/venues/'+id+'/remote-access',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
   await page.route('**/api/account/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname.replace('/api/account','');
    if(path==='/action-proof')return route.fulfill({json:{methods:['passkey','recovery'],freshUntil:'2099-01-01T00:00:00Z'}});
    if(path==='/session'||path==='/session/activity')return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
    if(path==='/installations')return route.fulfill({json:{installations:[{installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'test',revision:1,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,
     services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'unconfigured',health:'unknown',failure:null,observedAt:null}))}]}});
    if(path==='/remote-access/status')return route.fulfill({json:saved});
    if(path==='/remote-access/dns'||path==='/remote-access/apply'){
     const body=request.postDataJSON();calls.push({path,body});const kind=body.kind as 'staff'|'public',hostname=body.hostname as string;
     if(path.endsWith('/dns'))return route.fulfill({json:{installationId:id,kind,hostname,records:[{type:'CNAME',name:hostname,value:assigned[kind]}]}});
     saved={...saved,revision:saved.revision+1,names:{...saved.names!,[kind]:{...saved.names![kind],current:hostname}}};return route.fulfill({json:saved});
    }
    return route.fulfill({status:503,json:{error:'unavailable'}});
   });
   await page.goto('https://portal.test/account/venues/'+id+'/remote-access');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
   const section=page.locator('.remote-setup'),form=page.locator('wt-modal.action-window'),input=form.locator('wt-input[name=remoteHostname] input'),chooser=section.locator('#remote-kind');
   const confirmation=form.filter({has:page.getByRole('dialog',{name:c.addressStop.replace('{a}',own)})});
   const useAssigned=section.getByRole('button',{name:c.addressStop.replace('{a}',own),exact:true}),confirm=confirmation.getByRole('button',{name:c.remoteConfirm,exact:true});
   await section.waitFor();const open=section.getByRole('button',{name:c.remoteCustom,exact:true});
   assert.equal(await section.locator('wt-input[name=remoteHostname]').count(),0);await open.click();
   await input.waitFor();
   const shown=async(text:string)=>await section.getByText(text).count()>0;
   assert.equal(await chooser.count(),only?0:1);
   assert.equal(await form.getByRole('textbox',{name:c.remoteHostname,exact:true}).inputValue(),'');
   assert.equal(await page.evaluate(()=>(window as any).app.remote.kind),only?'public':'staff');
   assert.equal(await shown(c.remoteLan),!only);assert.equal(await section.getByRole('status').getByText(c.serviceUnconfigured,{exact:true}).count(),1);
   await form.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
   if(!only){
    const toggle=section.getByRole('button',{name:c.remoteLan,exact:true});
    const help=section.getByText(c.remoteLanHelp,{exact:true});
    assert.equal(await toggle.count(),1);
    assert.equal(await help.isVisible(),false);
    await toggle.press('Enter');
    await help.waitFor();
    assert.equal(await section.getByText(c.remoteLanTest,{exact:true}).isVisible(),true);
    await toggle.press('Space');
    await help.waitFor({state:'hidden'});
   }
   assert.doesNotMatch(await section.innerText(),/Staff connections stay encrypted|Las conexiones del personal permanecen cifradas/);
   assert.doesNotMatch(await section.innerText(),/bot protection|contra bots/);
   assert.equal(await useAssigned.count(),setup==='public with own staff name'?1:0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(setup==='public with own staff name'){
    await useAssigned.first().click();await confirmation.getByRole('dialog').waitFor();
    assert.equal(await confirmation.getByText(assigned.staff,{exact:true}).count(),1);
    assert.equal(await confirmation.getByText(c.remoteInterruption).isVisible(),false,'no interruption warning when going back to the assigned name');
    assert.equal(await confirm.count(),0,'nothing checks DNS when going back to the assigned name');
    await confirmation.getByRole('button',{name:c.addressStopConfirm,exact:true}).click();await section.getByText(c.remoteNameSaved,{exact:true}).waitFor();
    assert.deepEqual(calls,[{path:'/remote-access/apply',body:{installationId:id,kind:'staff',hostname:assigned.staff,expectedRevision:'1'}}]);
    assert.equal(await useAssigned.count(),0);
    return;
   }
   const kind=only?'public':'staff',hostname=only?'menu.cafe.example':own;
   assert.equal(await section.locator('wt-input[name=remoteHostname]').count(),0);await open.click();
   await input.fill(hostname);await form.getByRole('button',{name:c.remoteReview,exact:true}).click();
   const preview=form.filter({has:page.locator('.remote-confirmation')});
   await preview.locator('.remote-confirmation').waitFor();
   assert.equal(await preview.getByText(c.remoteInterruption).isVisible(),true);
   assert.equal(await preview.getByText(c.remoteInterruptionLan).isVisible(),!only);
   await preview.getByRole('button',{name:c.remoteConfirm,exact:true}).click();await section.getByText(c.remoteSaved,{exact:true}).waitFor();
   assert.deepEqual(calls,[{path:'/remote-access/dns',body:{installationId:id,kind,hostname}},{path:'/remote-access/apply',body:{installationId:id,kind,hostname,expectedRevision:'1'}}]);
   if(!only){
    await chooser.selectOption('public');await open.click();await input.fill('menu.cafe.example');await form.getByRole('button',{name:c.remoteReview,exact:true}).click();await preview.locator('.remote-confirmation').waitFor();
    assert.equal(await preview.getByText(c.remoteInterruption).isVisible(),true);assert.equal(await preview.getByText(c.remoteInterruptionLan).isVisible(),false,'the local network help is about the staff address only');
   }
  }finally{await browser.close();}
 });
}
