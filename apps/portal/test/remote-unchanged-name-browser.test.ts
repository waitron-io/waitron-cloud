import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';
import type {RemoteView} from '../src/remote-types.ts';
import {portalTrace,failPortalWait} from './portal-trace.ts';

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

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280]){
 test(`${locale} ${theme} ${width}: an unchanged name cannot be reviewed or applied`,async t=>{
  const browser=await chromium.launch({headless:true});
  let failedPage:import('playwright').Page|undefined,trace:ReturnType<typeof portalTrace>|undefined,stage='remote setup';
  try{
   const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:1000}});page.setDefaultTimeout(3000);
   failedPage=page;trace=portalTrace(page);
   const c=translations[locale];let saved=structuredClone(original);
   const calls:{path:string;body:Record<string,string>}[]=[];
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
     if(path.endsWith('/dns'))return route.fulfill({json:{installationId:id,kind,hostname,records:[{type:'CNAME',name:hostname,value:saved.names![kind].assigned}]}});
     saved={...saved,revision:saved.revision+1,names:{...saved.names!,[kind]:{...saved.names![kind],current:hostname}}};return route.fulfill({json:saved});
    }
    return route.fulfill({status:503,json:{error:'unavailable'}});
   });
   stage='remote navigation and startup';
   await page.goto('https://portal.test/account/venues/'+id+'/remote-access');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
   stage='initial remote settings';
   await page.getByRole('button',{name:c.remoteCustom,exact:true}).waitFor();
   for(const custom of [false,true])for(const kind of ['staff','public'] as const){
    stage='remote saved-name read';
    saved=structuredClone(original);if(custom)saved.names![kind].current=`${kind}.cafe.example`;
    await page.evaluate(async({id,kind})=>{const app=(window as any).app;await app.remote.open(id);app.remote.choose(kind);},{id,kind});
    const section=page.locator('.remote-setup'),dialog=page.locator('wt-modal.action-window'),input=dialog.locator('wt-input[name=remoteHostname] input');
    const review=dialog.getByRole('button',{name:c.remoteReview,exact:true});
    const confirmation=dialog.filter({has:page.getByRole('button',{name:c.addressStopConfirm,exact:true})});
    const current=saved.names![kind].current,start=calls.length;
    if(custom){
     assert.equal(await input.count(),0);
     assert.equal(await review.count(),0);
     assert.equal(await section.getByRole('button',{name:c.addressStop.replace('{a}',current),exact:true}).count(),1);
     for(const value of [current,`  ${current.toUpperCase()}.  `]){
      await page.evaluate(async value=>{const r=(window as any).app.remote;r.edit(value);await r.preview();await r.apply();},value);
      assert.equal(await confirmation.count(),0);assert.equal(await dialog.locator('.remote-confirmation').count(),0);
      assert.equal(calls.length,start);
     }
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     if(kind==='staff'&&process.env.REMOTE_UNCHANGED_RECEIPT_DIR){
      await mkdir(process.env.REMOTE_UNCHANGED_RECEIPT_DIR,{recursive:true});
      await page.screenshot({path:`${process.env.REMOTE_UNCHANGED_RECEIPT_DIR}/${locale}-${theme}-${width}.png`,fullPage:true});
     }
     continue;
    }
    await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
    assert.equal(await input.inputValue(),'');
    assert.equal(await review.isDisabled(),true);
    for(const value of [current,`  ${current.toUpperCase()}.  `]){
     stage='remote unchanged-name refusal';
     await input.fill(value);
     assert.equal(await review.isDisabled(),true,'Review waits for a different cleaned name');
     await review.evaluate(button=>(button as HTMLButtonElement).click());await input.press('Enter');
     await page.evaluate(()=>{const app=(window as any).app;return app.remote.preview().then(()=>app.remote.apply());});
     assert.equal(await confirmation.count(),0);assert.equal(await dialog.locator('.remote-confirmation').count(),0);assert.equal(calls.length,start,'unchanged names send no DNS or apply');
    }
    stage='remote invalid-name feedback';
    await input.fill(current+'..');assert.equal(await review.isEnabled(),true,'two trailing dots still need invalid-name feedback');
    await review.click();await dialog.locator('wt-input[name=remoteHostname]').getByText(c.remoteInvalid,{exact:true}).waitFor();
    assert.equal(await input.getAttribute('aria-invalid'),'true');assert.equal(calls.length,start);
    await input.fill(current);assert.equal(await review.isDisabled(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const target=`${kind}.changed.example`;
    stage='remote changed-name review';
    await input.fill(`  ${target.toUpperCase()}.  `);assert.equal(await review.isEnabled(),true);
    await review.click();await dialog.locator('.remote-confirmation').waitFor();
    assert.deepEqual(calls.slice(start),[{path:'/remote-access/dns',body:{installationId:id,kind,hostname:target}}]);
    stage='remote changed-name save';
    await dialog.getByRole('button',{name:c.remoteConfirm,exact:true}).click();await section.getByText(c.remoteSaved,{exact:true}).waitFor();
    assert.deepEqual(calls[start+1],{path:'/remote-access/apply',body:{installationId:id,kind,hostname:target,expectedRevision:'1'}});
    assert.equal(await review.count(),0,'an active domain must be removed before another is entered');
    stage='remote assigned-name review and save';
    await section.getByRole('button',{name:c.addressStop.replace('{a}',target),exact:true}).click();
    await confirmation.getByRole('dialog').waitFor();assert.equal(await confirmation.locator('strong').innerText(),original.names![kind].assigned);assert.equal(calls.length,start+2,'switching back to assigned needs no DNS lookup');
    await confirmation.getByRole('button',{name:c.addressStopConfirm,exact:true}).click();await section.getByText(c.remoteSaved,{exact:true}).waitFor();
    assert.deepEqual(calls[start+2],{path:'/remote-access/apply',body:{installationId:id,kind,hostname:original.names![kind].assigned,expectedRevision:'2'}});
    await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
    assert.equal(await input.inputValue(),'');assert.equal(await review.isDisabled(),true);assert.equal(calls.length,start+3);
    await page.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
   }
  }catch(error){if(failedPage&&trace)await failPortalWait(failedPage,trace,stage,error,details=>t.diagnostic(details));throw error;}finally{await browser.close();}
 });
}
