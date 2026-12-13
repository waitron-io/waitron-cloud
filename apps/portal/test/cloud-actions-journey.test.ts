import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createSession,hashSecret} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import {CloudActionWorker} from '../../../packages/registration/src/cloud-action-worker.ts';
import {openProofWindow} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {completeBrowserEmail,mailFor,startPortalFixture} from './fixtures.ts';
import {translations} from '../src/locale.ts';

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])test(`approved action recovery ${locale} ${theme} ${width}: consoleLossPreservesPendingWork`,async()=>{
 const operator=randomUUID(),f=await startPortalFixture(undefined,undefined,undefined,undefined,false,undefined,operator);
 const directory=await mkdtemp(join(tmpdir(),'cloud-action-journey-'));
 const {openSyntheticWorkload}=await import(new URL('../../../deploy/test-cloud/cloud-action-demo.mjs',import.meta.url).href);
 let workload:Awaited<ReturnType<typeof openSyntheticWorkload>>|undefined;
 try{
  await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[operator]);
  await f.db.pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,'operator@example.test','synthetic',clock_timestamp())",[operator]);
  const actor=await transaction(f.db.pool,c=>createSession(c,operator));await openProofWindow(f.db.pool,actor.token);
  const context=await f.browser.newContext({locale,colorScheme:theme,viewport:{width,height:1000}}),c=translations[locale];
  await context.addCookies([{name:'cloud_session',value:actor.token,url:f.origin,httpOnly:true},{name:'cloud_csrf',value:actor.csrfToken,url:f.origin}]);
  workload=await openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});const input=await workload.drain();
  let page=await context.newPage();page.setDefaultTimeout(5000);await page.goto(f.origin+'/operator/actions');
  const form=page.locator('#cloud-proposal');await form.waitFor();
  await form.locator('select[name=actionId]').selectOption(input.actionId);
  for(const key of ['occurrence','cell','target','proposal','evidence'])await form.locator(`wt-input[name=${key}] input`).fill(input[key]);
  await form.getByRole('button',{name:c.cloudActionsSave,exact:true}).click();await page.getByRole('article').getByText(input.proposal,{exact:true}).waitFor();
  const saved=(await f.db.pool.query('SELECT * FROM cloud_action_requests')).rows[0];assert.equal(saved.policy,'ask-first');
  await page.close();
  const options={demo:true,operatorAccountId:operator,executor:workload};
  assert.equal(await new CloudActionWorker(f.db.pool,options).runOnce(),false);assert.equal((await workload.health()).healthy,true);
  page=await context.newPage();page.setDefaultTimeout(5000);await page.goto(f.origin+'/operator/actions');
  const article=page.getByRole('article');await article.getByText(input.proposal,{exact:true}).waitFor();
  assert.equal((await f.db.pool.query('SELECT id FROM cloud_action_requests')).rows[0].id,saved.id);
  await page.route('**/operator/actions/decide',async route=>{
   const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');
  });
  const lostReply=page.waitForEvent('requestfailed',request=>request.url().endsWith('/operator/actions/decide'));
  await article.getByRole('button',{name:c.cloudActionsApprove,exact:true}).click();
  assert.ok((await lostReply).failure(),'the committed approval reply must actually be lost');
  await article.getByText(c.cloudActionState_approved,{exact:true}).first().waitFor();
  const approved=(await f.db.pool.query('SELECT * FROM cloud_action_requests')).rows[0];
  assert.equal(approved.effect_id,saved.effect_id);assert.equal(approved.version,1);
  assert.equal((await f.db.pool.query("SELECT count(*) FROM cloud_action_events WHERE kind='approved'")).rows[0].count,'1');
  const execute=workload.restart.bind(workload);workload.restart=async (request:import('../../../packages/registration/src/cloud-action-store.ts').CloudActionRequest)=>{await execute(request);throw Error('controller stopped after effect');};
  await assert.rejects(new CloudActionWorker(f.db.pool,options).runOnce(),/controller stopped after effect/);
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await article.getByText(locale==='en'?'Action dispatched; not yet confirmed. It will not be repeated.':'Acción enviada; aún sin confirmar. No se repetirá.',{exact:true}).waitFor();
  await workload.close();workload=await openSyntheticWorkload(directory,{CLOUD_ACTION_DEMO:'1'});const restarted=await workload.health();
  assert.equal(await new CloudActionWorker(f.db.pool,{...options,executor:workload}).runOnce(),true);
  assert.deepEqual(await workload.health(),restarted);
  await page.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await article.getByText(locale==='en'?'Synthetic action confirmed':'Acción sintética confirmada',{exact:true}).waitFor();
  assert.equal(await article.getByRole('button').count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  if(process.env.CLOUD_ACTION_SCREENSHOTS){await mkdir(process.env.CLOUD_ACTION_SCREENSHOTS,{recursive:true});await page.screenshot({path:join(process.env.CLOUD_ACTION_SCREENSHOTS,`journey-${locale}-${theme}-${width}.png`),fullPage:true});}
 }finally{await workload?.close();await rm(directory,{recursive:true,force:true});await f.close();}
});

const findScreens=process.env.CLOUD_OPERATOR_FIND_SCREENSHOTS;
for(const locale of ['en','es'] as const)test(`operator finds an owner and sent reports (${locale})`,async()=>{
 const operator=randomUUID(),owner=randomUUID(),organisation=randomUUID(),business=randomUUID();
 const venueId=randomUUID(),boxId=randomUUID(),reportId=randomUUID(),ownerEmail='find-owner@example.test';
 const f=await startPortalFixture(undefined,undefined,undefined,undefined,false,false,{id:operator,venues:true});
 try{
  await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1),($2)',[operator,owner]);
  await f.db.pool.query(`INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at)
   VALUES($1,'find-operator@example.test','synthetic',clock_timestamp()),($2,$3,'synthetic',NULL)`,[operator,owner,ownerEmail]);
  await f.db.pool.query('INSERT INTO organisations(id) VALUES($1)',[organisation]);
  await f.db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[business,organisation]);
  await f.db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,true)',[owner,organisation]);
  await f.db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment,display_name) VALUES($1,$2,$3,'test','Café Mirador')",[venueId,organisation,business]);
  await f.db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$1::uuid::text)',[boxId,venueId]);
  await f.db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,
   version_major,version_minor,version_patch,reported_at,received_at,logs,details,description)
   VALUES($1,$2,'test',repeat('a',64),'staff',1,24,0,'2026-12-13T09:42:00Z','2026-12-13T09:43:00Z','[]','{}','Synthetic private report body')`,[boxId,reportId]);
  const session=await transaction(f.db.pool,client=>createSession(client,operator));
  const context=await f.browser.newContext({locale,timezoneId:'Europe/Madrid',viewport:{width:390,height:844}});
  await context.addCookies([{name:'cloud_session',value:session.token,url:f.origin,httpOnly:true},
   {name:'cloud_csrf',value:session.csrfToken,url:f.origin}]);
  const page=await context.newPage();page.setDefaultTimeout(5000);
  const en=locale==='en';
  async function capture(state:string){
   if(!findScreens)return;
   await mkdir(findScreens,{recursive:true});
   for(const colorScheme of ['light','dark'] as const)for(const width of [390,1280,1440]){
    await page.emulateMedia({colorScheme});
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:join(findScreens,`${locale}-${colorScheme}-${width}-${state}.png`),fullPage:true});
   }
  }
  await page.goto(`${f.origin}/operator/venues#lang=${locale}`);
  const search=page.getByRole('searchbox',{name:en?'Venue name':'Nombre del local'});
  await search.fill('   ');await search.press('Enter');
  await page.getByRole('alert').filter({hasText:translations[locale].operatorVenueSearchHint}).waitFor();
  await search.fill('mirador');await search.press('Enter');
  const venue=page.getByRole('link',{name:'Café Mirador',exact:true});
  await venue.waitFor();
  await page.getByText(en?'Spain':'España',{exact:true}).waitFor();
  await capture('search');
  const reportsRoute='**/api/account/operator/venues/reports/find';
  await page.route(reportsRoute,route=>route.abort('failed'),{times:1});
  await venue.click();
  const account=page.getByRole('region',{name:en?'Owner account':'Cuenta del titular'});
  await account.getByText(owner,{exact:false}).waitFor();
  await page.getByText(en?'Spain':'España',{exact:true}).waitFor();
  const reports=page.getByRole('region',{name:en?'Sent reports':'Informes enviados'});
  const refresh=reports.getByRole('button',{name:en?'Refresh':'Actualizar'});
  await reports.getByText(en?'Request unsuccessful, please try again.':'No se ha podido completar la solicitud. Vuelve a intentarlo.',{exact:true}).waitFor();
  await capture('reports-failed');
  await refresh.click();
  const row=reports.getByRole('listitem');
  await row.getByText(reportId,{exact:false}).waitFor();
  assert.match(await row.innerText(),new RegExp(boxId));
  assert.match(await row.innerText(),/1\.24\.0/);
  assert.equal(await row.locator('time').getAttribute('datetime'),'2026-12-13T09:42:00.000Z');
  assert.equal(await refresh.count(),0);
  assert.equal(await page.getByText('Synthetic private report body',{exact:true}).count(),0);
  const show=account.getByRole('button',{name:en?'Show email':'Mostrar correo'});
  const address=account.getByText(ownerEmail,{exact:true});
  assert.equal(await address.count(),0);
  await capture('venue');
  await show.click();
  const refusal=account.getByRole('alert');await refusal.waitFor();
  assert.equal(await refusal.evaluate(element=>element===element.ownerDocument.activeElement),true);
  assert.equal(await address.count(),0);
  await capture('email-refused');
  const revealRoute='**/api/account/operator/venues/owner-account/reveal-email';
  if(en){
   await page.route(revealRoute,route=>route.fulfill({status:429,json:{error:'rate_limited'},headers:{'retry-after':'2'}}),{times:1});
   await show.click();
   await refusal.filter({hasText:translations.en.limited}).waitFor();
   await refusal.filter({hasText:translations.en.staffHistoryFailed}).waitFor();
  }
  await f.db.pool.query('UPDATE cloud_credentials SET email_verified_at=clock_timestamp() WHERE account_id=$1',[owner]);
  await show.click();await address.waitFor();
  assert.equal(await address.evaluate(element=>element===element.ownerDocument.activeElement),true);
  assert.equal(await show.count(),0);
  await capture('email-shown');
  await page.getByRole('link',{name:en?'Find a venue':'Buscar un local',exact:true}).click();
  await search.waitFor();
  assert.equal(await search.inputValue(),'');
  assert.equal(await venue.count(),0);
  await page.goBack();await account.getByText(owner,{exact:false}).waitFor();
  assert.equal(await address.count(),0);
  if(en){
   let markHeld!:()=>void,release!:()=>void;
   const held=new Promise<void>(resolve=>{markHeld=resolve;});
   const released=new Promise<void>(resolve=>{release=resolve;});
   await page.route(revealRoute,async route=>{
    const response=await route.fetch();
    markHeld();await released;
    await route.fulfill({response});
   },{times:1});
   try{
    await show.click();await held;
    await page.getByRole('link',{name:'Find a venue',exact:true}).click();
    await search.fill('mirador');await search.press('Enter');
    await venue.click();await account.getByText(owner,{exact:false}).waitFor();
    const late=page.waitForResponse(revealRoute);
    release();await (await late).finished();
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert.equal(await address.count(),0,'a reply from the previous visit must not reveal the email');
   }finally{release();}

   const other=await startPortalFixture(undefined,undefined,undefined,undefined,false,false,{id:randomUUID(),venues:true},undefined,'FR');
   try{
    await page.getByRole('link',{name:'Find a venue',exact:true}).click();
    // Playwright disables the back-forward cache. Exercise repeated restores in the same document too.
    for(let visit=0;visit<2;visit++){
     await search.fill('mirador');await search.press('Enter');await venue.waitFor();
     await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
     assert.equal(await venue.count(),0);
     await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
     await search.waitFor();assert.equal(await search.inputValue(),'');
    }
    await search.fill('mirador');await search.press('Enter');await venue.waitFor();
    await page.goto(other.origin+'/login');
    await page.getByRole('heading',{name:'Sign in',exact:true,level:1}).waitFor();
    assert.equal(await venue.count(),0);
    await page.goBack();await search.waitFor();
    assert.equal(await search.inputValue(),'');
    assert.equal(await venue.count(),0);
   }finally{await other.close();}
  }
 }finally{await f.close();}
});

const venueScreens=process.env.CLOUD_OPERATOR_VENUE_SCREENSHOTS;
for(const locale of ['en','es'] as const)
for(const theme of (venueScreens?['light','dark']:['light']) as ('light'|'dark')[])
for(const width of venueScreens?[390,1280]:[390])test(`operator venue journey ${locale} ${theme} ${width}`,async()=>{
 const operator=randomUUID(),email=`operator-${operator}@example.test`,password='Synthetic operator password';
 const fixture=await startPortalFixture(undefined,undefined,undefined,undefined,false,undefined,{id:operator,venues:true});
 try{
  await fixture.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[operator]);
  await fixture.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,$3,clock_timestamp())',
   [operator,email,await hashSecret(password)]);
  const organisation=randomUUID(),business=randomUUID(),venueId=randomUUID(),name='Café Lunar';
  await fixture.db.pool.query('INSERT INTO organisations(id) VALUES($1)',[organisation]);
  await fixture.db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[business,organisation]);
  await fixture.db.pool.query("INSERT INTO venues(id,environment,organisation_id,legal_business_id,display_name) VALUES($1,'test',$2,$3,$4)",
   [venueId,organisation,business,name]);
  const page=await fixture.browser.newPage({locale:'en',colorScheme:theme,viewport:{width,height:880}});
  page.setDefaultTimeout(5000);
  const find=locale==='en'?'Find a venue':'Buscar un local';
  const stop=locale==='en'?'Stop address suggestions':'Detener las sugerencias de direcciones';
  const allow=locale==='en'?'Allow address suggestions':'Permitir las sugerencias de direcciones';
  const c=translations[locale];
  const venuePath='/operator/venues';
  assert.equal((await page.goto(`${fixture.origin}${venuePath}#venue=${venueId}&lang=${locale}`))?.status(),200);
  await page.locator('wt-input[name=email] input').fill(email);
  await page.locator('wt-input[name=password] input').fill(password);
  await page.locator('#submit').click();
  await completeBrowserEmail(fixture,page,email,locale);
  await page.getByRole('heading',{name,exact:true,level:1}).waitFor();
  await page.getByText(venueId).waitFor();
  assert.equal(new URL(page.url()).pathname,venuePath);
  assert.equal(new URL(page.url()).hash,'');
  await page.goto(fixture.origin+'/operator/actions#lang='+locale);
  await page.getByRole('link',{name:find,exact:true}).click();
  const lookup=page.getByRole('searchbox',{name:locale==='en'?'Venue name':'Nombre del local'});
  const searchButton=page.getByRole('button',{name:locale==='en'?'Search':'Buscar',exact:true});
  const searchStyle=await searchButton.evaluate(button=>getComputedStyle(button).textDecorationLine);
  if(locale==='es')assert.equal(searchStyle,'none','Search is styled as a button');
  await lookup.fill('cafe lunar');
  if(locale==='en')await lookup.press('Enter');else await searchButton.click();
  const found=page.getByRole('link',{name,exact:true});
  await found.waitFor();
  const capture=async(state:string)=>{
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   if(venueScreens){
    await mkdir(venueScreens,{recursive:true});
    await page.screenshot({path:join(venueScreens,`${locale}-${theme}-${width}-${state}.png`),fullPage:true});
   }
  };
  await capture('search');
  await found.click();
  const stopButton=page.getByRole('button',{name:stop,exact:true}),allowButton=page.getByRole('button',{name:allow,exact:true});
  await stopButton.waitFor();
  await stopButton.click();
  const proof=page.getByRole('heading',{name:c.actionProofTitle,exact:true});
  await proof.waitFor();
  await page.getByRole('button',{name:c.actionProofEmail,exact:true}).click();
  const input=page.locator('wt-input[name=actionProofCode] input');
  await input.waitFor();
  await fixture.drainMail();
  const subject=locale==='en'?'Your Waitron Cloud verification code':'Tu código de verificación de Waitron Cloud';
  const proofMail=await mailFor(email,subject,fixture.mailEvidence);
  const code=proofMail.match(/^([0-9]{6})$/m)?.[1];assert.ok(code);
  await input.fill(code);
  await page.locator('#action-proof-verify').click();
  await proof.waitFor({state:'hidden'});
  assert.equal(await stopButton.evaluate(button=>(button.getRootNode() as Document|ShadowRoot).activeElement===button),true);
  assert.equal(searchStyle,'none','Search is styled as a button');
  await capture('allowed');
  const operatorTraffic:{path:string;outcome:number|string}[]=[];
  const record=(url:string,outcome:number|string)=>{
   const path=new URL(url).pathname;
   if(path.startsWith('/api/account/operator/venues/'))operatorTraffic.push({path,outcome});
  };
  page.on('request',request=>record(request.url(),'request'));
  page.on('response',response=>record(response.url(),response.status()));
  page.on('requestfailed',request=>record(request.url(),request.failure()?.errorText??'request failed'));
  const stopRoute='**/operator/venues/address-lookup';
  await page.route(stopRoute,async route=>{
   const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');
  });
  const lostReply=page.waitForEvent('requestfailed',request=>request.url().endsWith('/operator/venues/address-lookup'));
  await stopButton.click();
  assert.ok((await lostReply).failure());
  try{await allowButton.waitFor();}
  catch(error){
   const panel=await page.locator('main').innerText({timeout:1000}).catch(()=>'<unavailable>');
   throw Error(`Expected the saved stop after a lost reply: ${JSON.stringify({operatorTraffic,serverTrace:fixture.trace,panel})}`,{cause:error});
  }
  await page.unroute(stopRoute);
  await capture('stopped');
  await page.reload();
  let proofShownWhileChecking:boolean|undefined;
  const proofRoute='**/api/account/action-proof';
  await page.route(proofRoute,async route=>{
   const response=await route.fetch();
   const promptVisible=await proof.isVisible();
   proofShownWhileChecking=proofShownWhileChecking||promptVisible;
   await route.fulfill({response});
  });
  await allowButton.click();
  await stopButton.waitFor();
  await page.unroute(proofRoute);
  assert.equal(proofShownWhileChecking,false,'A verified operator does not see a verification prompt while Cloud checks the session');
  const pauseId=randomUUID();
  await fixture.db.pool.query(`INSERT INTO paid_mail_pauses(venue_id,pause_id,paused_at,reason,operator_required)
   VALUES($1,$2,clock_timestamp(),'complaint',true)`,[venueId,pauseId]);
  await page.reload();
  const resume=page.getByRole('button',{name:locale==='en'?'Resume paid mail':'Reanudar correo de pago',exact:true});
  await resume.waitFor();
  await capture('paid-mail-paused');
  await resume.focus();
  await resume.press('Enter');
  const resumed=page.getByText(locale==='en'?'Paid mail resumed.':'Correo de pago reanudado.',{exact:true});
  await resumed.waitFor();
  assert.equal(await resumed.evaluate(element=>element===element.ownerDocument.activeElement),true);
  await capture('paid-mail-resumed');
  const {rows}=await fixture.db.pool.query("SELECT event_type FROM security_audit_events WHERE subject_id=$1 AND event_type<>'venue.viewed' ORDER BY occurred_at",[venueId]);
  assert.deepEqual(rows.map(row=>row.event_type),['venue.address_lookup_stopped','venue.address_lookup_allowed','venue.paid_mail_resumed']);
  if(locale==='en'){
   await page.getByRole('combobox',{name:'Language'}).selectOption('es');
   await page.goBack();
   const spanish=page.getByRole('heading',{name:'Buscar un local',exact:true,level:1});
   await spanish.waitFor();
   await page.reload();
   await spanish.waitFor();
  }
 }finally{await fixture.close();}
});
