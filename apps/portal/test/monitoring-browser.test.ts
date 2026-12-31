import {openAccountSettings} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import axe from 'axe-core';
import {RegistrationStore,SignupStore,MonitorWorker} from '@waitron-cloud/registration';
import {completeBrowserEmail,startPortalFixture,mailFor} from './fixtures.ts';
import {translations} from '../src/locale.ts';
async function mailCount(email:string,subject:string){
 const list=await(await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages`)).json() as {messages:{Subject:string;To:{Address:string}[]}[]};
 return list.messages.filter(message=>message.Subject===subject&&message.To.some(to=>to.Address===email)).length;
}
for(const locale of ['en','es'] as const)test(`${locale} owner manages service alerts and sees current monitoring evidence`,async()=>{
 const f=await startPortalFixture();try{
  const email=`monitor-${randomUUID()}@example.test`,password='A long enough owner password',signup=new SignupStore(f.db.pool,f.db.outbox);await signup.request(email);const mail=f.db.outbox.open((await f.db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
  const owner=await signup.complete(mail.token,{password,organisationName:'Café Sol',legalBusinessName:'Sol SL',countryCode:'ES'}),r=new RegistrationStore(f.db.pool),b={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};await r.start(b);await r.approveCloud(b,owner.accountId);await r.approveLocal(b,randomUUID());const v=await r.complete(b);
  await f.db.pool.query("UPDATE installation_services SET state='ready' WHERE service='remote_access'");
  const cell=randomUUID();await f.db.pool.query("INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint) VALUES($1,'ES','aws','test','monitor.example.test',55,'fixture-key','gateway.example.test:51820')",[cell]);
  await f.db.pool.query("INSERT INTO remote_country_zones(country,environment,suffix) SELECT country,environment,min(suffix) FROM remote_cells GROUP BY country,environment ON CONFLICT(country,environment) DO NOTHING");
  await f.db.pool.query("INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,'10.77.55.2','fixture-peer',443)",[v.venueId,v.installationId,cell]);
  await f.db.pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES('public.monitor.example.test',$1,'public','public.monitor.example.test'),('staff.monitor.example.test',$1,'staff','staff.monitor.example.test')",[v.venueId]);
  const observeRemote=async(status:'healthy'|'failed',secondsOld=0)=>{
   await f.db.pool.query(`INSERT INTO remote_probe_observations
    (installation_id,venue_id,service,configuration_revision,hostname,status,checked_at,elapsed_ms,failure,certificate_not_before,certificate_not_after,certificate_fingerprint256,last_success_at,last_failure_at,last_failure)
    VALUES($1,$2,'public',0,'public.monitor.example.test',$3,clock_timestamp()-$4*interval '1 second',12,CASE WHEN $3='failed' THEN 'timeout' END,clock_timestamp()-interval '1 day',clock_timestamp()+interval '5 days','AA:BB',CASE WHEN $3='healthy' THEN clock_timestamp() END,CASE WHEN $3='failed' THEN clock_timestamp() END,CASE WHEN $3='failed' THEN 'timeout' END),
     ($1,$2,'staff',0,'staff.monitor.example.test','healthy',clock_timestamp()-$4*interval '1 second',8,NULL,clock_timestamp()-interval '1 day',clock_timestamp()+interval '60 days','CC:DD',clock_timestamp(),NULL,NULL)
    ON CONFLICT(installation_id,service) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,failure=excluded.failure,last_success_at=excluded.last_success_at,last_failure_at=excluded.last_failure_at,last_failure=excluded.last_failure`,[v.installationId,v.venueId,status,secondsOld]);
  };
  await observeRemote('failed');
  await f.db.pool.query("UPDATE installations SET last_contact_at=clock_timestamp()-interval '16 minutes'");
  const monitor=new MonitorWorker(f.db.pool,f.db.outbox);await monitor.schedule();await monitor.runOnce();
  const context=await f.browser.newContext({locale,viewport:{width:375,height:812},colorScheme:locale==='en'?'light':'dark'}),page=await context.newPage();page.setDefaultTimeout(5000);const c=translations[locale];
  await page.goto(f.origin+'/login');await page.getByLabel(c.email).fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:c.login,exact:true}).click();await completeBrowserEmail(f,page,email,locale);
  await page.waitForURL(f.origin+'/account/venues/'+v.venueId);await openAccountSettings(page,c);
  await page.getByRole('tab', {name: c.emailAlerts}).click();
  const receive=locale==='en'?'Receive service alerts by email':'Recibir alertas de servicio por correo',language=locale==='en'?'Email language':'Idioma del correo',save=locale==='en'?'Save alert preferences':'Guardar preferencias de alertas',saved=locale==='en'?'Alert preferences saved.':'Preferencias de alertas guardadas.';
  const checkbox=page.getByRole('checkbox',{name:receive});await checkbox.waitFor();assert.equal(await checkbox.isChecked(),true);
  const emailLanguage=async(value:string)=>{await page.getByLabel(language,{exact:true}).selectOption(value);await page.getByRole('button',{name:save,exact:true}).click();await page.getByText(saved,{exact:true}).waitFor();};
  if(locale==='en')await emailLanguage(locale);
  await page.reload();await checkbox.waitFor();await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('#service-alerts-enabled')?.checked===true);assert.equal(await page.getByLabel(language,{exact:true}).inputValue(),locale);
  const venues=await context.newPage();await venues.goto(f.origin+'/account/venues/'+v.venueId+'/details');
  const issue=locale==='en'?'Not connected for at least 15 minutes.':'Sin conexión desde hace al menos 15 minutos.';
  await venues.getByText(issue,{exact:true}).waitFor();
  const guests=locale==='en'?'Guest address':'Dirección para clientes',staff=locale==='en'?'Staff address':'Dirección del personal';
  const working=locale==='en'?'Working':'Funcionando',notWorking=locale==='en'?'Not working':'No funciona',notKnown=locale==='en'?'Not known':'No se sabe';
  const shows=(name:string,state:string)=>venues.getByRole('group',{name,exact:true}).getByText(state,{exact:true}).waitFor();
  const certificateWarning=locale==='en'?'The public website certificate expires soon. Open Set up remote access and check the selected hostname and status. Renewal and installation still require operator tools. Use Refresh status at the top of the venue page to look for a newer expiry date.':'El certificado del sitio público caduca pronto. Abre Configurar acceso remoto y comprueba el nombre seleccionado y el estado. La renovación y la instalación aún requieren herramientas de operador. Usa Actualizar estado en la parte superior de la página del local para buscar una fecha de caducidad más reciente.';
  await shows(guests,notWorking);await shows(staff,working);assert.equal(await venues.getByText(certificateWarning,{exact:true}).count(),0);
  await observeRemote('failed',301);await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();await venues.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await shows(guests,notKnown);await shows(staff,notKnown);assert.equal(await venues.getByText(certificateWarning,{exact:true}).count(),0);
  await observeRemote('healthy');await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();await venues.getByRole('button',{name:c.refreshStatus,exact:true}).click();
  await shows(guests,working);await shows(staff,working);
  const openingSubject=locale==='en'?'Waitron Cloud: a venue needs attention':'Waitron Cloud: un local necesita atención',recoverySubject=locale==='en'?'Waitron Cloud: venue check recovered':'Waitron Cloud: comprobación recuperada';
  await observeRemote('failed');await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();await f.drainMail();
  const remoteOpening=await mailFor(email,openingSubject,f.mailEvidence);assert(remoteOpening.replaceAll('\r\n','\n').includes(locale==='en'?'Guest address\nThe guest address is not working.\n':'Dirección para clientes\nLa dirección para clientes no funciona.\n'));assert(remoteOpening.includes(locale==='en'?'Last external check':'Última comprobación externa'));for(const secret of ['timeout','AA:BB','public.monitor.example.test','10.77.55.2'])assert(!remoteOpening.includes(secret));
  await observeRemote('healthy');await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();await f.drainMail();
  const remoteRecovery=await mailFor(email,recoverySubject,f.mailEvidence);assert(remoteRecovery.includes(guests));assert(remoteRecovery.includes(locale==='en'?'Last external check':'Última comprobación externa'));
  const beforeOptOut=await mailCount(email,openingSubject);await observeRemote('failed');await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();await checkbox.uncheck();await page.getByRole('button',{name:save,exact:true}).click();await page.getByText(saved,{exact:true}).waitFor();await f.drainMail();assert.equal(await mailCount(email,openingSubject),beforeOptOut);
  await checkbox.check();await page.getByRole('button',{name:save,exact:true}).click();await page.getByText(saved,{exact:true}).waitFor();await observeRemote('healthy');await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();
  await f.db.pool.query("UPDATE venue_monitors SET checked_at=clock_timestamp()-interval '6 minutes'");await venues.getByRole('button',{name:c.refreshStatus,exact:true}).click();await venues.getByRole('group',{name:c.monitoring,exact:true}).getByRole('status').getByText(notKnown,{exact:true}).waitFor();
  assert(await venues.getByText(issue,{exact:true}).isVisible());
  const observe=async(seconds:number)=>{await f.db.pool.query("UPDATE installations SET last_contact_at=clock_timestamp()-$1*interval '1 second'",[seconds]);await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();};
  await observe(0);await emailLanguage(locale==='en'?'es':'en');await observe(901);await emailLanguage(locale);await f.drainMail();
  const opening=await mailFor(email,openingSubject,f.mailEvidence);assert(opening.includes(v.venueId));assert(opening.includes(f.origin+'/account'));assert(!opening.includes('token='));
  await observe(0);await f.drainMail();const recovery=await mailFor(email,recoverySubject,f.mailEvidence);assert(recovery.includes(v.venueId));
  await venues.getByRole('button',{name:c.refreshStatus,exact:true}).click();await venues.getByText(issue,{exact:true}).waitFor({state:'detached'});assert.equal(await venues.getByText(certificateWarning,{exact:true}).count(),0);
  await venues.evaluate(axe.source);assert.deepEqual(await venues.evaluate(async()=>(await window.axe.run(document)).violations),[]);assert(await venues.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await venues.screenshot({path:new URL(`../dist/monitoring-${locale}-phone.png`,import.meta.url).pathname,fullPage:true});
  await venues.setViewportSize({width:1280,height:900});assert.deepEqual(await venues.evaluate(async()=>(await window.axe.run(document)).violations),[]);assert(await venues.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await venues.screenshot({path:new URL(`../dist/monitoring-${locale}-desktop.png`,import.meta.url).pathname,fullPage:true});
  const beforeRevocation=await mailCount(email,openingSubject);await observeRemote('failed');await f.db.pool.query('UPDATE venue_monitors SET next_check_at=clock_timestamp()');await monitor.runOnce();await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[v.installationId]);await f.drainMail();assert.equal(await mailCount(email,openingSubject),beforeRevocation);
 }finally{await f.close();}
});
