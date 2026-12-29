import {mockActionProof} from './action-proof-fixture.ts';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const venue='20000000-0000-4000-8000-000000000001',first='20000000-0000-4000-8000-000000000002',request='20000000-0000-4000-8000-000000000004';
const stamp='2026-11-10T09:05:09.000Z',expiry='2026-12-10T09:05:09.000Z';
const installation={installationId:venue,venueId:venue,organisationId:venue,legalBusinessId:venue,environment:'test',revision:0,revokedAt:null,lastContactAt:stamp,leaseExpiresAt:expiry,canRevoke:true,
 overview:{organisationName:'Sol SL',businessName:'Café Sol',countryCode:'ES',latestSnapshotAt:stamp,verifiedSnapshotAt:stamp},
 services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'ready',health:'healthy',failure:null,observedAt:stamp}))};
const point={id:'20000000-0000-4000-8000-000000000003',capturedAt:stamp,verification:'verified',retention:'daily',expiresAt:expiry,protection:'fallback'};
const continuous={recoverableAt:'2026-11-11T09:05:09.000Z',checkedAt:'2026-11-11T09:05:30.000Z',sourceNodeId:venue};
const pending={requestId:request,state:'awaiting_owner',expiresAt:expiry,operationId:null,operation:null};
const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app=new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`${locale} ${theme} ${width}: snapshot approval leaves the checked copy for the replacement server`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,colorScheme:theme,timezoneId:'UTC',viewport:{width,height:900}});page.setDefaultTimeout(3000);
  await page.clock.install({time:new Date('2026-11-11T12:00:00Z')});
  const approvals:unknown[]=[];
  let points:typeof point[]=[],defaultPointId:string|null=null,rejectList=true;
  await page.route('https://portal.test/**',route=>{
   const path=new URL(route.request().url()).pathname;
   const proof=mockActionProof(route,true);if(proof)return proof;
   if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:expiry}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[installation]}});
   if(path.endsWith('/recovery/inspect'))return route.fulfill({json:pending});
   if(path.endsWith('/backups/list')&&rejectList)return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
   if(path.endsWith('/backups/list'))return route.fulfill({json:{venueId:venue,points,nextCursor:defaultPointId?'next':null,defaultPointId,continuousRecovery:continuous}});
   if(path.endsWith('/recovery/approve')){approvals.push(route.request().postDataJSON());return route.fulfill({json:{...pending,state:'approved',operationId:request,operation:{id:request,venueId:venue,pointId:null,source:{kind:'snapshot',pointId:null},mode:'failure',status:'pending',expiresAt:expiry}}});}
   if(path.startsWith('/api/'))return route.fulfill({status:503,json:{error:'unavailable'}});
   return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
  });
  await page.goto(`https://portal.test/recover#request=${request}&lang=${locale}`);await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  const c=translations[locale];
  await page.waitForFunction(()=>(window as any).app.installations.loaded);
  if(locale==='en')assert.equal(await page.getByText('Enter the matching code shown on your replacement box.',{exact:true}).count(),1);
  await page.locator('wt-input[name="recoveryCode"] input').fill('00123456');
  await page.getByRole('button',{name:c.pairInspect,exact:true}).click();
  const venueChoice=page.getByLabel(c.recoveryVenue,{exact:true});
  const stream=page.getByRole('radio',{name:c.recoveryContinuous,exact:true}),snapshot=page.getByRole('radio',{name:c.recoverySnapshotFallback,exact:true});
  await venueChoice.selectOption(venue);
  const source=page.getByRole('region',{name:c.recoverySource,exact:true});
  await source.getByRole('alert').waitFor();rejectList=false;
  await source.getByRole('button',{name:c.retry,exact:true}).click();
  await stream.waitFor();
  assert.equal(c.recoveryContinuous,locale==='en'?'Live backup (recommended)':'Copia en directo (recomendada)');
  await venueChoice.selectOption('');
  for(const unavailable of [[],[{...point,verification:'failed'}]]){
   points=unavailable;
   await venueChoice.selectOption(venue);
   await stream.waitFor();
   assert.equal(await stream.isChecked(),true);
   assert.equal(await snapshot.count(),0);
   const empty=unavailable.length
    ?locale==='en'?'There are no verified backups of this restaurant.':'No hay copias verificadas de este restaurante.'
    :locale==='en'?'There are no backups of this restaurant.':'No hay copias de seguridad de este restaurante.';
   assert.equal(await source.locator('p').first().innerText(),empty);
   await venueChoice.selectOption('');
  }
  // The newest checked copy can be beyond the first catalogue page.
  await venueChoice.selectOption(venue);
  await stream.waitFor();assert.equal(await stream.isChecked(),true);
  defaultPointId=first;
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await snapshot.waitFor();
  const stopped=page.getByRole('checkbox',{name:c.recoveryStopped,exact:true}),approve=page.getByRole('button',{name:c.recoveryApprove,exact:true});
  await stopped.check();await page.getByRole('checkbox',{name:c.recoveryAcceptLoss,exact:true}).check();
  await snapshot.check();
  assert.equal(await page.getByLabel((locale==='en'?'Choose a backup':'Elige una copia de seguridad'),{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:c.showMore,exact:true}).count(),0);
  const loss=page.getByRole('checkbox',{name:locale==='en'?/losing.*changes.*backup/i:/perder.*cambios.*copia de seguridad/i});
  assert.equal(await stopped.isChecked(),false);assert.equal(await loss.isChecked(),false);assert.equal(await approve.isEnabled(),false);
  await stopped.check();await loss.check();defaultPointId=null;
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await snapshot.waitFor({state:'detached'});
  assert.equal(await stream.isChecked(),true);
  assert.equal(await stopped.isChecked(),false);
  assert.equal(await page.getByRole('checkbox',{name:c.recoveryAcceptLoss,exact:true}).isChecked(),false);
  defaultPointId=first;
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await snapshot.check();
  assert.match(await page.locator('p').filter({hasText:locale==='en'?/choose.*backup.*replacement box/i:/elige.*copia de seguridad.*servidor de sustitución/i}).innerText(),locale==='en'?/changes.*lost/i:/se perderán.*cambios/i);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.RECOVERY_APPROVAL_RECEIPT_DIR){await mkdir(process.env.RECOVERY_APPROVAL_RECEIPT_DIR,{recursive:true});await page.screenshot({path:`${process.env.RECOVERY_APPROVAL_RECEIPT_DIR}/${locale}-${theme}-${width}.png`,fullPage:true});}
  await stopped.check();assert.equal(await approve.isEnabled(),false);await loss.check();
  await approve.click();await page.getByText(c.recoveryApprovedSnapshot,{exact:true}).waitFor();
  assert.deepEqual(approvals,[{requestId:request,code:'00123456',source:'snapshot',venueId:venue,oldServerUnavailable:'true',acceptDataLoss:'true'}]);
 }finally{await browser.close();}
});

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])for(const live of [false,true])test(`${locale} ${theme} ${width}: a ${live?'live-only':'snapshot'} request shows the result for this box`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,colorScheme:theme,timezoneId:'UTC',viewport:{width,height:900}});page.setDefaultTimeout(3000);
  await page.clock.install({time:new Date('2026-11-11T12:00:00Z')});
  const approvals:unknown[]=[];
  let status='none',failOnce=live,selected=false;
  await page.route('https://portal.test/**',route=>{
   const path=new URL(route.request().url()).pathname;
   const proof=mockActionProof(route,true);if(proof)return proof;
   if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:expiry}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[installation]}});
   if(path.endsWith('/recovery/inspect')){
    if(selected)return route.fulfill({json:{...pending,state:'approved',operationId:request,operation:{liveApproved:true,id:request,venueId:venue,pointId:null,source:{kind:'continuous',recoverableAt:stamp,sourceNodeId:venue},mode:'failure',status:'pending',expiresAt:expiry}}});
    const body=route.request().postDataJSON();
    const sources=route.request().headers()['x-waitron-recovery-sources']==='1';
    return route.fulfill({json:{...pending,...(sources?{acceptedSource:'snapshot',...(body.venueId?{snapshotCheck:{venueId:venue,status,...(live&&status==='checked'?{liveUnavailable:true}:{})}}:{})}:{})}});
   }
   if(path.endsWith('/backups/list'))return route.fulfill({json:{venueId:venue,points:live&&status!=='checked'?[]:[point],nextCursor:null,defaultPointId:live&&status!=='checked'?null:point.id,continuousRecovery:continuous}});
   if(path.endsWith('/recovery/approve')&&failOnce){
    failOnce=false;
    return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
   }
   if(path.endsWith('/recovery/approve')){approvals.push(route.request().postDataJSON());return route.fulfill({json:{...pending,state:'approved',operationId:request,operation:{...(live?approvals.length===1?{liveUnavailable:true}:{liveApproved:true}:{}),id:request,venueId:venue,pointId:null,source:{kind:'snapshot',pointId:null},mode:'failure',status:'pending',expiresAt:expiry}}});}
   if(path.startsWith('/api/'))return route.fulfill({status:503,json:{error:'unavailable'}});
   return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
  });
  await page.goto(`https://portal.test/recover#request=${request}&lang=${locale}`);await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  const c=translations[locale];
  await page.waitForFunction(()=>(window as any).app.installations.loaded);
  await page.locator('wt-input[name="recoveryCode"] input').fill('00123456');
  await page.getByRole('button',{name:c.pairInspect,exact:true}).click();
  await page.getByLabel(c.recoveryVenue,{exact:true}).selectOption(venue);
  await page.getByText(live?c.noBackups:locale==='en'?/no backup.*checked for this box/i:/ninguna copia de seguridad.*comprobada.*servidor/i).waitFor();
  assert.equal(await page.getByRole('radio',{name:c.recoveryContinuous,exact:true}).count(),0);
  assert.equal(await page.getByText(c.recoveryExpired,{exact:true}).count(),0);
  const capture=async (name:string)=>{
   const dir=process.env.RECOVERY_APPROVAL_RECEIPT_DIR;
   if(!dir)return;
   await mkdir(dir,{recursive:true});
   await page.setViewportSize({width,height:await page.evaluate(()=>document.documentElement.scrollHeight)});
   await page.screenshot({path:`${dir}/${name}-${locale}-${theme}-${width}.png`,fullPage:true});
   await page.setViewportSize({width,height:900});
  };
  if(live){
   status='unavailable';
   await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
   await page.getByText(c.recoverySnapshotCheckUnavailable,{exact:true}).waitFor();
   assert.equal(await page.getByText(c.noBackups,{exact:true}).count(),0);
   await capture('unreachable');
   status='checked';
   await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
   await page.getByText(locale==='en'?/^The live backup could not be checked/:/^No se ha podido comprobar la copia en directo/).waitFor();
   await page.getByRole('button',{name:c.recoveryApprove,exact:true}).waitFor();
   await page.getByText(c.recoveryBeforeApproval,{exact:true}).waitFor();
   await capture('fallback');
  }
  status=live?'live':'checked';
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  if(!live)await page.getByText(locale==='en'?/^A backup.*checked for this box/i:/^Hay una copia de seguridad.*comprobada.*servidor/i).waitFor();
  if(live){
   await page.getByText(locale==='en'?'This request uses a backup.':'Esta solicitud usa una copia de seguridad.',{exact:true}).waitFor();
   assert.equal(await page.getByRole('radio').count(),0);
   assert.equal(await page.getByText(locale==='en'?/Choose a checked backup/i:/Elige una copia de seguridad verificada/i,{exact:true}).count(),0);
   await page.getByRole('button',{name:c.recoveryApprove,exact:true}).evaluate(button=>button.scrollIntoView({block:'center'}));
   assert.equal(await page.getByText(c.recoverySnapshotChecked,{exact:true}).count(),0);
   assert.equal(await page.getByText(c.recoveryAcceptsSnapshot,{exact:true}).count(),0);
   await page.getByText(locale==='en'?/^After you authorise/:/^Después de autorizar/).waitFor();
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await capture(live?'live':'compatibility');
  const approve=async()=>{
   await page.getByRole('checkbox',{name:c.recoveryStopped,exact:true}).check();
   await page.getByRole('checkbox',{name:locale==='en'?/losing.*changes.*backup/i:/perder.*cambios.*copia de seguridad/i}).check();
   await page.getByRole('button',{name:c.recoveryApprove,exact:true}).click();
  };
  if(live){
   await approve();
   await page.locator('wt-form-actions').getByText(locale==='en'?'The recovery was not authorised.':'La recuperación no se ha autorizado.',{exact:true}).waitFor();
   assert.equal(await page.getByText(c.recoveryUncertain,{exact:true}).count(),0);
   await capture('failed');
   await approve();
   await page.getByText(c.recoveryLiveUnavailable,{exact:true}).waitFor();
   await capture('fallback-approved');
  }
  await approve();
  await page.getByText(c.recoveryApprovedSnapshot,{exact:true}).waitFor({timeout:4000});
  if(live){
   await page.waitForFunction(()=>(window as any).app.recovery.view.operation.liveApproved);
   await page.getByText(c.recoveryBackupLoss,{exact:true}).waitFor();
   assert.equal(await page.getByText(c.recoveryLiveUnavailable,{exact:true}).count(),0);
   assert.equal(await page.getByText(locale==='en'?/Choose a checked backup/i:/Elige una copia de seguridad verificada/i,{exact:true}).count(),0);
   await capture('approved');
   selected=true;
   await page.getByRole('button',{name:c.retry,exact:true}).click();
   await page.getByText(locale==='en'?'Live backup':'Copia en directo',{exact:true}).waitFor();
   assert.equal(await page.getByText(c.recoveryApprovedSnapshot,{exact:true}).count(),1);
   await page.getByRole('checkbox',{name:locale==='en'?/after this backup/i:/a esta copia de seguridad/i}).waitFor();
   await capture('selected');
  }
  assert.deepEqual(approvals,Array(live?2:1).fill({requestId:request,code:'00123456',source:'snapshot',venueId:venue,oldServerUnavailable:'true',acceptDataLoss:'true'}));
 }finally{await browser.close();}
});

for(const locale of ['en','es'] as const)test(`${locale}: approve when only monthly backups remain`,async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({locale,timezoneId:'UTC'});page.setDefaultTimeout(4000);
  await page.clock.install({time:new Date('2026-11-11T12:00:00Z')});
  const c=translations[locale],outage=locale==='es',warning=outage?{liveUnavailable:true}:{};
  const approvals:unknown[]=[];
  let release!:()=>void;
  const second=new Promise<void>(resolve=>{release=resolve;});
  let empty=false,failOnce=outage;
  await page.route('https://portal.test/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   const proof=mockActionProof(route,true);if(proof)return proof;
   if(path.endsWith('/session')||path.endsWith('/session/activity'))return route.fulfill({json:{accountId:'owner',expiresAt:expiry}});
   if(path.endsWith('/installations'))return route.fulfill({json:{installations:[installation]}});
   if(path.endsWith('/recovery/inspect')){
    const checking=route.request().postDataJSON().venueId;
    if(checking&&outage)await second;
    const snapshotCheck=empty?{venueId:venue,status:'none'}:{venueId:venue,status:'months',...warning};
    return route.fulfill({json:{...pending,acceptedSource:'snapshot',...(checking?{snapshotCheck}:{})}});
   }
   if(path.endsWith('/backups/list')){
    if(!outage)await second;
    const points=empty?[]:[{...point,retention:'monthly',verification:'pending',protection:null}];
    return route.fulfill({json:{venueId:venue,points,nextCursor:null,defaultPointId:null,continuousRecovery:null}});
   }
   if(path.endsWith('/recovery/approve')){
    if(failOnce){failOnce=false;return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});}
    approvals.push(route.request().postDataJSON());
    return route.fulfill({json:{...pending,state:'approved',operationId:request,operation:{...warning,id:request,venueId:venue,pointId:null,source:{kind:'snapshot',pointId:null},mode:'failure',status:'pending',expiresAt:expiry}}});
   }
   if(path.startsWith('/api/'))return route.fulfill({status:503,json:{error:'unavailable'}});
   return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
  });
  await page.goto(`https://portal.test/recover#request=${request}&lang=${locale}`);await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
  await page.waitForFunction(()=>(window as any).app.installations.loaded);
  await page.locator('wt-input[name="recoveryCode"] input').fill('00123456');
  await page.getByRole('button',{name:c.pairInspect,exact:true}).click();
  await page.getByLabel(c.recoveryVenue,{exact:true}).selectOption(venue);
  await page.waitForFunction(listFirst=>listFirst?!!(window as any).app.recoveryBackups.page:(window as any).app.recovery.snapshotCheck?.status==='months',outage);
  release();
  const approve=page.getByRole('button',{name:c.recoveryApprove,exact:true});
  const message=page.getByText(locale==='en'?/There are only monthly backups to choose from\. They haven’t been checked for this box yet\./:/Solo hay copias mensuales para elegir\. Aún no se han comprobado para este servidor\./);
  await message.waitFor();
  await page.getByText(c.recoveryBeforeApproval,{exact:true}).waitFor();
  for(const text of [c.noBackups,c.recoveryNoCheckedSnapshots,c.recoverySnapshotChecked])assert.equal(await page.getByText(text,{exact:true}).count(),0);
  const checkWarning=async()=>assert.equal(await page.getByText(c.recoveryLiveUnavailable,{exact:true}).count(),Number(outage));
  await checkWarning();
  const refresh=page.getByRole('button',{name:c.refreshStatus,exact:true});
  empty=true;await refresh.click();await page.getByText(c.noBackups,{exact:true}).waitFor();
  assert.equal(await approve.count(),0);
  empty=false;await refresh.click();await message.waitFor();
  const confirm=async()=>{
   assert(await approve.isDisabled());
   await page.getByRole('checkbox',{name:c.recoveryStopped,exact:true}).check();
   assert(await approve.isDisabled());
   await page.getByRole('checkbox',{name:c.recoveryAcceptSnapshotLoss,exact:true}).check();
   await approve.click();
  };
  if(outage){
   await confirm();
   await page.locator('wt-form-actions').getByText(c.recoveryNotAuthorised,{exact:true}).waitFor();
  }
  await confirm();
  await page.getByText(c.recoveryApprovedSnapshot,{exact:true}).waitFor();
  await page.getByText(c.recoveryBackupLoss,{exact:true}).waitFor();
  await checkWarning();
  assert.deepEqual(approvals,[{requestId:request,code:'00123456',source:'snapshot',venueId:venue,oldServerUnavailable:'true',acceptDataLoss:'true'}]);
 }finally{await browser.close();}
});
