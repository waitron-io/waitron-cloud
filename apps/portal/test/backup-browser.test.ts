import {openVenueSection} from './open-venue-section.ts';
import {openAccountMenu} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import axe from 'axe-core';
import {admitPointFixture} from '../../../packages/backups/test/fixtures/verification.ts';
import {RegistrationStore,SignupStore} from '@waitron-cloud/registration';
import {completeBrowserEmail,startPortalFixture} from './fixtures.ts';
import {translations} from '../src/locale.ts';
import {backupBytes, backupManifest, backupPayload, numberedKeyRecord, openBackupExport, recoveryKey, venueDatabase} from './fixtures/backup-download.ts';
for(const locale of ['en','es'] as const)test(`${locale} owner browses snapshot history at phone width`,async()=>{
 const f=await startPortalFixture();try{
  const email='backups@example.test',password='A long enough owner password',signup=new SignupStore(f.db.pool,f.db.outbox);await signup.request(email);const mail=f.db.outbox.open((await f.db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
  const owner=await signup.complete(mail.token,{password,organisationName:'Café Sol',legalBusinessName:'Sol SL',countryCode:'ES'}),r=new RegistrationStore(f.db.pool),b={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};await r.start(b);await r.approveCloud(b,owner.accountId);await r.approveLocal(b,randomUUID());const v=await r.complete(b);
  const viewport={width:375,height:812};
  const context=await f.browser.newContext({locale,timezoneId:'Europe/Madrid',colorScheme:'light',viewport}),page=await context.newPage();page.setDefaultTimeout(4000);const c=translations[locale];
  await page.goto(f.origin+'/login');await page.getByLabel(c.email).fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(f,page,email,locale);
  await page.route('**/api/account/installations',async route=>{
   const response=await route.fetch(),data=await response.json(),now=new Date().toISOString();
   data.installations[0].monitoring={enabled:true,fresh:true,checkedAt:now,incidents:[{kind:'snapshot_stale',openedAt:now,changedAt:now}]};
   await route.fulfill({response,json:data});
  });
  await page.waitForURL(f.origin+'/account');await page.goto(f.origin+'/account/venues');
  await page.setViewportSize({width:390,height:900});
  await openVenueSection(page,'details');
  await page.getByText(locale==='en'?'There is no verified daily or monthly backup from the last 48 hours. Check the server’s backups.':'No hay una copia diaria o mensual verificada de las últimas 48 horas. Comprueba las copias de seguridad del servidor.',{exact:true}).waitFor();
  const picture=(state:string)=>page.screenshot({path:new URL(`../dist/backup-exit-${locale}-light-390-${state}.png`,import.meta.url).pathname,fullPage:true});
  await picture('alert');
  await page.unroute("**/api/account/installations");
  await page.locator('main a.tap-link').click();
  const refresh=c.refreshStatus,older=c.olderSnapshots;
  await page.getByText(c.noFile,{exact:true}).waitFor();
  await page.getByRole('heading',{name:c.snapshotHistory,exact:true}).waitFor();
  await picture('empty');
  await page.setViewportSize(viewport);
  await f.db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','catalogue-browser','local')",[v.venueId,v.installationId]);await f.db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'unusable-fixture')",[v.venueId]);
  let verifiedId='',failedId='';
  for(let n=0;n<52;n++){
   const id=randomUUID();if(n===1)verifiedId=id;if(n===0)failedId=id;await f.db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)',[id,v.venueId,v.installationId]);
   await f.db.pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification) VALUES($1,$2,$3,1,'snapshot',$4,$5,100,clock_timestamp()-($6::text||' days')::interval,'daily',$7,jsonb_build_object('core',1),$8)",[id,v.venueId,v.installationId,'snapshots/'+id,'a'.repeat(64),n,randomUUID(),n===1?'verified':'pending']);
  }
  await admitPointFixture(f.db.pool,verifiedId);
  await page.getByRole('button',{name:refresh,exact:true}).click();const choices=page.locator('.backup-list');
  const files=choices.locator('[data-point]');
  const file=(id:string)=>choices.locator(`[data-point="${id}"]`);
  const newest=file(failedId),verified=file(verifiedId);
  const expand=async()=>{
   if(!await verified.isVisible())await choices.getByRole('button',{name:older,exact:true}).click();
   await verified.waitFor();
  };
  await newest.getByText(c.filePending,{exact:true}).waitFor();
  assert.equal(await files.count(),50);
  assert.equal(await verified.isVisible(),false);
  await expand();
  await verified.getByText(c.snapshotVerified,{exact:true}).waitFor();
  assert.equal(await choices.getByText((locale==='en'?'To restore a backup, open the Cloud recovery link from the replacement server’s setup screen.':'Para restaurar una copia de seguridad, abre el enlace de recuperación de Cloud desde la configuración del servidor de sustitución.')).count(),0);
  await page.evaluate(axe.source);assert.deepEqual(await page.evaluate(async()=>(await window.axe.run(document)).violations),[]);await page.screenshot({path:new URL(`../dist/backups-${locale}.png`,import.meta.url).pathname,fullPage:true});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth).map(e=>({tag:e.tagName,width:e.getBoundingClientRect().width})))));
  const more=choices.locator('wt-disclosure wt-button').getByRole('button',{name:c.loadOlder,exact:true});
  if(locale==='en'){
   await page.route('**/api/account/backups/list',route=>route.fulfill({status:429,headers:{'Retry-After':'2'},json:{error:'rate_limited'}}),{times:1});
   await more.click();
   const failure=choices.getByRole('alert');
   await failure.waitFor();
   assert.equal((await failure.innerText()).trim(),c.limited);
   assert.ok(await failure.evaluate(e=>e.getBoundingClientRect().top>=0&&e.getBoundingClientRect().bottom<=innerHeight));
   assert.equal(await files.count(),50);
  }
  await more.click();await page.waitForFunction(()=>document.querySelectorAll('[data-point]').length===52);
  assert.equal(await more.count(),0);assert.equal(await newest.isVisible(),true);
  await page.getByRole('button',{name:refresh,exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('[data-point]').length===50);
  const saveDatabase=verified.locator('[data-download="download-database"] button');
  const saveArchive=verified.locator('[data-download="download"] button');
  assert.equal(await choices.locator('[data-download]').count(),0);
  const effectiveEndAt='2026-01-01T12:00:00.000Z',deadlineAt='2026-04-01T12:00:00.000Z';
  const endedLabel=locale==='en'?'Service ended':'Fin del servicio',deadlineLabel=locale==='en'?'Download deadline':'Fecha límite de descarga';
  const ended=page.getByText(locale==='en'?'Downloads have ended.':'El plazo de descarga ha terminado.',{exact:true});
  const saveKey=page.getByRole('button',{name:locale==='en'?'Download recovery key':'Descargar clave de recuperación',exact:true});
  const saveManifest=verified.locator('[data-download="download-manifest"] button');
  const warning=page.getByText(locale==='en'?'You are now responsible for keeping your fiscal records. Download and check your backups.':'Ahora debes conservar tus registros fiscales. Descarga y comprueba tus copias.',{exact:true});
  assert.equal(await saveManifest.count(),0);
  let serviceEnded=false;
  let expired=false;
  const flag=async(route:import('playwright').Route)=>{
   const response=await route.fetch();await route.fulfill({response,json:{...await response.json(),
    ...(serviceEnded?{exitRecovery:{effectiveEndAt,deadlineAt,expired}}:{}),exportAvailable:true,exitDownloadAvailable:true}});
  };
  const checkDates=async()=>{
   for(const [label,instant,shown] of [[endedLabel,effectiveEndAt,locale==='en'?'1 Jan 2026 12:00':'1 ene 2026 12:00'],[deadlineLabel,deadlineAt,locale==='en'?'1 Apr 2026 12:00':'1 abr 2026 12:00']] as const){
    await page.getByText(label,{exact:true}).waitFor();
    assert.equal(await page.locator(`time[datetime="${instant}"]`).innerText(),shown+' UTC');
   }
  };
  const captureWindow=async(state:string)=>{
   for(const colorScheme of ['light','dark'] as const)for(const width of [390,1280]){
    await page.emulateMedia({colorScheme});await page.setViewportSize({width,height:900});
    await (state==='proof'?page.locator('#action-proof-heading'):choices).evaluate(element=>element.scrollIntoView({block:'start'}));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.screenshot({path:new URL(`../dist/backup-exit-${locale}-${colorScheme}-${width}-${state}.png`,import.meta.url).pathname,fullPage:true});
   }
   await page.emulateMedia({colorScheme:'light'});await page.setViewportSize(viewport);
  };
  await page.route('**/api/account/backups/list',flag);
  let proof=false;
  await page.route('**/api/account/action-proof',route=>route.fulfill({json:{methods:['app','recovery'],freshUntil:proof?new Date(Date.now()+60_000).toISOString():null}}));
  await page.route('**/api/account/action-proof/factor',route=>{
   assert.deepEqual(route.request().postDataJSON(),{kind:'recovery',code:'1'.repeat(32)});
   proof=true;return route.fulfill({status:204});
  });
  let exportsStarted=0;
  const payload={keyRecords:[numberedKeyRecord]};
  const archive=backupBytes(payload),key=recoveryKey+'\n';
  const manifest=backupManifest(archive);
  const bytes=Buffer.from(await readFile(new URL('./fixtures/waitron-version-2.backup.b64',import.meta.url),'utf8'),'base64');
  const filename=`waitron-20260101T120000Z-box-${verifiedId}.backup.enc`;
  await page.route('**/api/account/backups/export',async route=>{
   assert.equal(route.request().method(),'POST');assert.ok(route.request().headers()['x-csrf-token']);
   exportsStarted++;
   if(exportsStarted===1){
    await page.waitForFunction(()=>document.querySelector<HTMLElement & {loading:boolean}>('[data-download="download"][loading]')?.loading);
    assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("data-download")),"download");
    await captureWindow('loading');
   }
   const body=route.request().postDataJSON();assert.equal(body.venueId,v.venueId);
   if(body.pointId!==verifiedId)return route.fulfill({status:400,json:{error:'restore_key_unavailable'}});
   return route.fulfill({body:bytes,contentType:'application/octet-stream',headers:{
    'content-length':String(bytes.length),'content-disposition':`attachment; filename="${filename}"`}});
  });
  for(const [action,body,contentType] of [['download',archive,'application/octet-stream'],['download-key',key,'text/plain; charset=utf-8'],['download-manifest',manifest,'application/json']] as const){
   await page.route('**/api/account/backups/'+action,route=>{
    assert.equal(route.request().method(),'POST');assert.ok(route.request().headers()['x-csrf-token']);
    assert.deepEqual(route.request().postDataJSON(),{venueId:v.venueId,pointId:verifiedId});
    return route.fulfill({body,contentType,headers:{'content-length':String(Buffer.byteLength(body))}});
   });
  }
  await page.getByRole('button',{name:refresh,exact:true}).click();
  await expand();await saveManifest.waitFor();
  assert.equal(await saveManifest.isDisabled(),true);
  assert.equal(await saveKey.count(),0);
  assert.equal(await warning.count(),0);
  await more.click();
  await page.waitForFunction(()=>document.querySelectorAll('[data-point]').length===52);
  assert.ok(await files.nth(50).locator('[data-download="download"] button').evaluate(el=>el.matches(':focus')));
  serviceEnded=true;
  await page.getByRole('button',{name:refresh,exact:true}).click();
  await checkDates();assert.equal(await ended.count(),0);
  assert.equal(await newest.locator('[data-download]').count(),1);
  assert.equal(await newest.locator('[data-download="download"]').count(),1);
  await warning.waitFor();
  assert.equal(await page.locator('wt-banner[tone=warning]').filter({has:warning}).count(),1);
  await expand();
  await captureWindow('open');
  assert.deepEqual(page.viewportSize(),viewport);
  const proofPrompt=page.locator('#action-proof-heading');
  const code=page.locator('wt-input[name=actionProofCode] input');
  const confirm=page.locator('.action-proof').getByRole('button',{name:c.factorRecovery,exact:true});
  await saveArchive.click();
  await proofPrompt.waitFor();
  assert.equal(await saveArchive.count(),0);
  const refreshed=page.waitForResponse('**/api/account/installations');
  await page.getByRole('button',{name:refresh,exact:true}).click();
  await refreshed;
  await code.fill('123');
  await confirm.click();
  await page.locator('.action-proof [role=alert]').filter({hasText:c.factorCodeInvalid}).waitFor();
  assert.equal(exportsStarted,0);
  await verified.getByText(locale==='en'?/Sales and changes made after/:/Las ventas y los cambios posteriores al/).waitFor();
  await verified.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  await proofPrompt.waitFor({state:'hidden'});
  assert.ok(await saveArchive.evaluate(el=>el.matches(':focus')));
  if(locale==='es')await page.route('**/api/account/action-proof',route=>route.fulfill({status:503,json:{error:'temporarily_unavailable'}}),{times:1});
  await saveDatabase.click();
  await proofPrompt.waitFor();await page.waitForFunction(()=>document.activeElement?.id==='action-proof-heading');
  if(locale==='es'){await verified.getByRole('button',{name:c.retry,exact:true}).waitFor();assert.equal(await verified.getByText(c.actionProofUnavailable,{exact:true}).count(),1);await verified.getByRole('button',{name:c.retry,exact:true}).click();}
  await code.fill('1'.repeat(32));

  await page.route("**/api/account/backups/download",async route=>{
   await page.evaluate(()=>window.scrollTo(0,0));await route.fallback();
  },{times:1});
  const [database]=await Promise.all([page.waitForEvent('download',{timeout:5000}),confirm.click()]);
  assert.equal(exportsStarted,0);
  assert.equal(database.suggestedFilename(),`waitron-backup-${verifiedId}.venue.db`);
  assert.deepEqual(await readFile((await database.path())!),venueDatabase);
  await page.waitForFunction(()=>document.activeElement?.getAttribute("data-download")==="download-database");
  assert.equal(await page.evaluate(()=>window.scrollY),0);
  const stageIsPresent = async (expected:boolean) => {
   const root=await navigator.storage.getDirectory();
   try { await root.getDirectoryHandle('waitron-backup-download'); return expected; }
   catch(error){if(error instanceof DOMException&&error.name==='NotFoundError')return !expected;throw error;}
  };
  await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(stageIsPresent,true),true);
  const capturedAt=(await f.db.pool.query('SELECT captured_at FROM backup_points WHERE id=$1',[verifiedId])).rows[0].captured_at.toISOString();
  await page.route('**/api/account/backups/export',async route=>{
    await openVenueSection(page,'details');await page.goBack();
    assert.equal(await verified.locator('[data-download="download"]').evaluate(el=>(el as HTMLElement & {loading:boolean}).loading),true);
    await route.fulfill({status:504,contentType:'text/html',body:'<h1>Gateway Timeout</h1>'});
  },{times:1});
  await page.route('**/api/account/action-proof',route=>route.fulfill({status:503,json:{error:'temporarily_unavailable'}}),{times:1});
  await saveArchive.click();
  await verified.getByRole('button',{name:c.retry,exact:true}).click();
  await page.locator('wt-form-actions.in-place').getByText(c.requestFailed,{exact:true}).waitFor();
  assert.equal(await page.getByText('Gateway Timeout').count(),0);
  assert.equal(await saveArchive.isEnabled(),true);
  proof=false;
  await saveArchive.click();
  await proofPrompt.waitFor();
  await captureWindow('proof');
  await code.fill('1'.repeat(32));
  const [copy]=await Promise.all([page.waitForEvent('download',{timeout:15000}),confirm.click()]);
  assert.equal(exportsStarted,1);
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-download')==='download');
  assert.equal(copy.suggestedFilename(),filename);
  const saved=await readFile((await copy.path())!);
  assert.deepEqual(openBackupExport(saved),backupPayload(payload));
  await page.getByText('2026-11-23 · 227W',{exact:true}).waitFor();
  await openVenueSection(page,'details');await page.goBack();
  assert.equal(await saveManifest.isEnabled(),true);
  const [checksum]=await Promise.all([page.waitForEvent('download',{timeout:5000}),saveManifest.click()]);
  assert.equal(checksum.suggestedFilename(),`waitron-backup-${verifiedId}.manifest.json`);
  assert.deepEqual(JSON.parse(await readFile((await checksum.path())!,'utf8')),{
   ...JSON.parse(manifest),capturedAt,archiveVersion:2,archiveSha256:createHash('sha256').update(saved).digest('hex'),
   masterKeyId:'0011223344556677',masterKeyDay:'2026-11-23',
  });
  assert.equal(await proofPrompt.count(),0);
  await captureWindow('saved');

  let unexpected=0;
  const count=()=>{unexpected++;};
  page.on('download',count);
  await newest.locator('[data-download="download"]').click();
  await page.getByText(c.snapshotRestoreKeyUnavailable,{exact:true}).waitFor();
  await captureWindow('missing');
  page.off('download',count);
  assert.equal(unexpected,0);

  assert.equal(await saveManifest.isDisabled(),true);
  if(locale==='en'){
   await page.evaluate(()=>{
    const getFile=FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile=async function(){
     if(this.name==='venue.db')await new Promise<void>(resolve=>{
      window.addEventListener('test-release-database',()=>resolve(),{once:true});
      document.documentElement.dataset.databasePaused='true';
     });
     return getFile.call(this);
    };
   });
   let extraDownloads=0;
   const countDownload=()=>{extraDownloads++;};
   page.on('download',countDownload);
   await saveDatabase.click();
   await page.waitForFunction(()=>document.documentElement.dataset.databasePaused==='true');
   const secondTab=await context.newPage();
   try{
    await secondTab.goto(f.origin+'/account');
    await openAccountMenu(secondTab);await secondTab.getByRole('button',{name:c.signout,exact:true}).waitFor();
    assert.equal(await secondTab.evaluate(stageIsPresent,true),true);
   }finally{await secondTab.close();}
   const replaceSession=(route:import('playwright').Route)=>route.fulfill({json:{accountId:randomUUID(),expiresAt:new Date(Date.now()+60_000).toISOString()}});
   await page.route('**/api/account/session',replaceSession);
   await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
   await saveDatabase.waitFor({state:'detached'});
   await page.evaluate(()=>window.dispatchEvent(new Event('test-release-database')));
   await page.waitForFunction(stageIsPresent,false);
   assert.equal(extraDownloads,0);
   page.off('download',countDownload);
   await page.unroute('**/api/account/session',replaceSession);
   await page.reload();
   await expand();
   await saveDatabase.waitFor();

   const piece = 4 * 1024 ** 2, attemptId = randomUUID();
   const largeDatabase = Buffer.concat([venueDatabase, Buffer.alloc(piece)]);
   const largePayload={database:largeDatabase,keyRecords:[numberedKeyRecord]};
   const largeArchive = backupBytes(largePayload);
   const offsets:number[] = [];
   let expireOnSecondRead = true, releases = 0;
   await page.route('**/api/account/backups/download',route=>route.fulfill({status:413,json:{error:'download_too_large'}}));
   await page.route('**/api/account/backups/download-manifest',route=>route.fulfill({
    body:backupManifest(largeArchive),contentType:'application/json'}));
   await page.route('**/api/account/backups/download-range/start',route=>route.fulfill({json:{attemptId,size:largeArchive.length}}));
   await page.route('**/api/account/backups/download-range/read',route=>{
    const input=route.request().postDataJSON(),offset=Number(input.offset);
    assert.deepEqual(input,{venueId:v.venueId,pointId:verifiedId,attemptId,offset:String(offset)});
    offsets.push(offset);
    if(expireOnSecondRead&&offset===piece){
     expireOnSecondRead=false;proof=false;
     return route.fulfill({status:403,json:{error:'proof_required'}});
    }
    assert.equal(proof,true);
    const end=Math.min(largeArchive.length,offset+piece);
    return route.fulfill({status:206,contentType:'application/octet-stream',body:largeArchive.subarray(offset,end),
     headers:{'content-range':`bytes ${offset}-${end-1}/${largeArchive.length}`,'content-length':String(end-offset)}});
   });
   await page.route('**/api/account/backups/download-range/release',async route=>{
    if(releases++===0){
     assert.equal(await page.evaluate(async()=>{
      const root=await navigator.storage.getDirectory(), parent=await root.getDirectoryHandle('waitron-backup-download');
      for await(const folder of parent.values())if(folder.kind==='directory'){
       for await(const name of (folder as FileSystemDirectoryHandle).keys())if(name==='venue.db')return true;
      }
      return false;
     }),false);
     return route.fulfill({status:503,json:{error:'temporarily_unavailable'}});
    }
    return route.fulfill({status:204});
   });
   await Promise.all([page.waitForResponse(response=>response.url().endsWith('/download-range/read')&&response.status()===403),
    saveDatabase.click()]);
   await page.locator('#action-proof-heading').waitFor();
   assert.deepEqual(offsets,[0,piece]);
   await page.locator('wt-input[name=actionProofCode] input').fill('1'.repeat(32));
   const [resumed]=await Promise.all([page.waitForEvent('download',{timeout:15000}),
    page.locator('.action-proof').getByRole('button',{name:c.factorRecovery,exact:true}).click()]);
   assert.deepEqual(await readFile((await resumed.path())!),largeDatabase);
   const [encrypted]=await Promise.all([page.waitForEvent('download',{timeout:15000}),saveArchive.click()]);
   assert.deepEqual(await readFile((await encrypted.path())!),bytes);
   assert.deepEqual(offsets,[0,piece,piece]);assert.equal(releases,2);
  }
  expired=true;
  await page.getByRole('button',{name:refresh,exact:true}).click();
  await ended.waitFor();await checkDates();
  assert.equal(await choices.locator('[data-download]').count(),0);
  assert.equal(await saveDatabase.count(),0);assert.equal(await saveArchive.count(),0);assert.equal(await saveKey.count(),0);
  assert.equal(await saveManifest.count(),0);
  assert.equal(await warning.count(),0);
  await captureWindow('ended');
  serviceEnded=false;
  expired=false;
  await admitPointFixture(f.db.pool,failedId,'invalid','archive_invalid');
  await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[v.venueId]);
  // A press on refresh is dropped while the list is still on its way.
  const listed=page.waitForResponse('**/api/account/backups/list');
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await (await listed).finished();
  await openVenueSection(page,'details');
  await page.locator('.venue-details').getByText(c.pairProduction,{exact:false}).waitFor();
  await page.locator('main a.tap-link').click();
  await f.db.pool.query("UPDATE backup_points SET deleting=true,keep_until=clock_timestamp()+interval '30 days' WHERE venue_id=$1",[v.venueId]);
  await page.getByRole('button',{name:refresh,exact:true}).click();
  const preparation=choices.getByRole('button',{name:new RegExp(c.practiceFiles)});
  await preparation.waitFor();
  assert.equal(await choices.getByRole('button',{name:new RegExp(c.saveFile)}).count(),0);
  for(const copy of [(locale==='en'?'Continuous backups normally provide the newest recovery point. If continuous data is lost, you can use a daily or monthly backup.':'Las copias continuas suelen ofrecer el punto de recuperación más reciente. Si se pierden los datos continuos, puedes usar una copia de seguridad diaria o mensual.'),(locale==='en'?'To restore a backup, open the Cloud recovery link from the replacement server’s setup screen.':'Para restaurar una copia de seguridad, abre el enlace de recuperación de Cloud desde la configuración del servidor de sustitución.'),(locale==='en'?'The last backup that passed verification is protected from automatic expiry. Until one passes, the newest backup is kept. Retention dates are not guaranteed deletion times.':'La última copia de seguridad que superó la verificación está protegida frente al borrado automático. Hasta que una la supere, se conserva la más reciente. Las fechas de conservación no garantizan cuándo se borrarán.')])
   assert.equal(await choices.getByText(copy,{exact:true}).count(),0,copy);
  await captureWindow('unselected');
  await preparation.click();
  await newest.getByText(c.fileFailed,{exact:true}).waitFor();
  await captureWindow('failed');
  assert.equal(await verified.locator('wt-lozenge').count(),0);
  assert.equal(await choices.getByText(new RegExp(c.snapshotKeptUntil)).filter({visible:true}).count(),1);
  assert.equal(await saveDatabase.count(),0);
  await saveArchive.waitFor();
  await captureWindow('practice');
  const [practiceFile]=await Promise.all([page.waitForEvent('download'),saveArchive.click()]);
  assert.equal(practiceFile.suggestedFilename(),filename);
  await saveArchive.waitFor();
  assert.equal(await saveManifest.count(),0);
  await captureWindow('production');
  await page.unroute('**/api/account/backups/list',flag);
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false');await page.getByRole('button',{name:refresh,exact:true}).click();await choices.waitFor({state:'detached'});assert.equal(await files.count(),0);
 }finally{await f.close();}
});
