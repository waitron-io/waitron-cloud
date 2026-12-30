import {openNavigation} from './open-account-menu.ts';
import {prepareConnectionProof} from '../../../packages/registration/test/fixtures/action-proof.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign, randomBytes, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {RegistrationStore, SignupStore, transaction} from '@waitron-cloud/registration';
import {createSession} from '@waitron-cloud/identity';
import {BackupKeyVault} from '../../../packages/backups/src/keys.ts';
import {BackupCatalogue} from '../../../packages/backups/src/catalogue.ts';
import {ManagedStreams} from '../../../packages/backups/src/managed-streams.ts';
import {BackupRecovery} from '../../../packages/backups/src/recovery.ts';
import {ReplacementStore, replacementPayload} from '../../../packages/backups/src/replacement.ts';
import {RecoveryRequests} from '../../../packages/backups/src/recovery-request.ts';
import {receipt} from '../../../packages/backups/src/storage.ts';
import {machineTarget} from '../../../packages/backups/test/fixtures/recovery-v2.ts';
import {BackupWorker} from '../../../packages/backups/src/worker.ts';
import {admitPointFixture,configureRecoveryVerification,verificationOutput} from '../../../packages/backups/test/fixtures/verification.ts';
import {startPortalFixture} from './fixtures.ts';
import {translations} from '../src/locale.ts';

// Approval requests and persisted sources must agree with the offered recovery venue.
for (const locale of ['en', 'es'] as const) for (const source of ['snapshot', 'continuous'] as const) for (const journey of ['return-from-account', 'account-api', 'test-venue', ...(source==='snapshot'?['trial','customer','customer-no-list']:[])]) test(`${locale} recovery scope ${source}: ${journey}`, async () => {
  const noList = journey === 'customer-no-list', customer = journey === 'customer' || noList;
  const vault = new BackupKeyVault(randomBytes(32)), data = new Map<string, Buffer>();
  const objects = () => ({async read(k: string) {return data.get(k)!;}, async put(k: string, b: Uint8Array) {data.set(k, Buffer.from(b)); return receipt(b);}, async remove(k: string) {data.delete(k);}});
  const streamObjects = new Map<string, Buffer>();
  const managedStreams = {async provision(input: {venueId: string}) {return {writerReference: input.venueId, readerReference: input.venueId, writerCredentials: {accessKeyId: 'synthetic-writer', secretAccessKey: 'synthetic-secret'}};}, async read(_reference: string, _location: unknown, key: string) {return streamObjects.get(key)!;}, async reader() {throw Error('No stream credentials in this approval test');}};
  const f = await startPortalFixture({customerSnapshotsOnly:customer, vault, objects, managedStreams, async grant() {throw Error('No storage grant in this approval test');}});
  try {
    const signup = new SignupStore(f.db.pool, f.db.outbox);
    await signup.request('recovery-scope@example.test');
    const mail = f.db.outbox.open((await f.db.pool.query('SELECT * FROM email_outbox')).rows[0]); assert('token' in mail);
    const owner = await signup.complete(mail.token, {password: 'A long synthetic owner password', organisationName: 'Sol Group', legalBusinessName: 'Sol SL', countryCode: 'ES'});
    const reg = new RegistrationStore(f.db.pool), binding = {operationId: randomUUID(), installationKey: machineTarget().publicKey, venueId:'', environment: 'test', organisationId: owner.organisationId, legalBusinessId: owner.legalBusinessId};
    await reg.start(binding); await reg.approveCloud(binding, owner.accountId); await reg.approveLocal(binding, randomUUID()); const venue = await reg.complete(binding);
    if (customer) {
      await f.db.pool.query("UPDATE venues SET display_name='Café Sol' WHERE id=$1",[venue.venueId]);
      await configureRecoveryVerification(f.db.pool);
      await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1", [venue.venueId]);
    }
    const catalogue = new BackupCatalogue(f.db.pool, vault, objects,'existing',undefined,customer);
    await catalogue.provision(venue.installationId, {endpoint: 'https://storage.test', region: 'local', bucket: 'recovery-' + randomUUID()});
    const capture = await catalogue.reserveCapture(venue.installationId, randomUUID()), bytes = Buffer.from('synthetic encrypted archive'); data.set(capture.incomingKey, bytes);
    const point = await catalogue.publish(venue.installationId, capture.id, {...receipt(bytes), capturedAt: new Date().toISOString(), retention: 'daily', sourceNodeId: randomUUID(), modules: {core: 1}});
    if (customer) {
      const worker=new BackupWorker(f.db.pool,catalogue,async(_archive,_key,request)=>verificationOutput(request),'portal-recovery',{customerSnapshotsOnly:true});
      await f.db.pool.query("INSERT INTO backup_jobs(kind,venue_id,target_id,available_at) VALUES('verify',$1,$2,'-infinity')",[venue.venueId,point.id]);
      assert.equal(await worker.runOnce(),true);
    } else await admitPointFixture(f.db.pool, point.id);
    if (source === 'continuous') {
      const revision = Number((await f.db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1', [venue.installationId])).rows[0].configuration_revision), key = generateKeyPairSync('ed25519'), nodeId = randomUUID(), streams = new ManagedStreams(f.db.pool, vault, managedStreams);
      const configured = await streams.configure(venue.installationId, revision, {sourceNodeId: nodeId, pointerSignerPublicKey: key.publicKey.export({type: 'spki', format: 'der'}).toString('base64')});
      const generation = `gen-2-${nodeId}-20261023T100000Z`, writtenAt = new Date(Date.now() - 60000).toISOString(), pointer = {streamId: venue.venueId, term: 2, nodeId, generation, writtenAt};
      const message = JSON.stringify({pointer: {generation, nodeId, streamId: venue.venueId, term: 2, writtenAt}, purpose: 'waitron.stream.pointer.v1'});
      streamObjects.set(`${configured.bucket.prefix}current.json`, Buffer.from(JSON.stringify({body: pointer, signature: sign(null, Buffer.from(message), key.privateKey).toString('base64')})));
      await streams.observe(venue.installationId, configured.configurationRevision);
    }
    // Seed retained metadata before marking the venue as production: normal capture
    // provisioning refuses production, but the metadata reader can still show it.
    if (!customer && journey !== 'test-venue') await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1", [venue.venueId]);
    const target = machineTarget(); await new RecoveryRequests(f.db.pool, vault, f.origin).machine('start', target.envelope('start', '', Date.now(), f.origin, source === 'snapshot' ? 2 : 1));
    const session = await transaction(f.db.pool, c => createSession(c, owner.accountId));
    await prepareConnectionProof(f.db.pool,owner.accountId,session.token);
    const context = await f.browser.newContext({locale, viewport: {width: 390, height: 900}}), page = await context.newPage(), c = translations[locale]; page.setDefaultTimeout(6000);
    await context.addCookies([{name: 'cloud_session', value: session.token, url: f.origin, httpOnly: true}, {name: 'cloud_csrf', value: session.csrfToken, url: f.origin}]);
    const approvals: {sent: unknown; status: number}[] = [];
    page.on('response', response => {if (response.url().endsWith('/api/account/recovery/approve')) approvals.push({sent: response.request().postDataJSON(), status: response.status()});});
    await page.goto(f.origin + '/recover#request=' + target.id);
    await page.getByLabel(c.pairCode).fill(target.code); await page.getByRole('button', {name: c.pairInspect, exact: true}).click();
    const chooser = page.getByLabel(c.recoveryVenue, {exact: true});
    await chooser.and(page.locator('select:enabled')).waitFor();
    const offered = await chooser.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value));
    assert.equal(offered.includes(venue.venueId), source==='snapshot'||journey==='test-venue');
    if (customer || journey==='trial') {
      const fallback=locale==='en'?'Venue':'Local';
      assert.equal(await page.getByLabel(c.recoveryVenue,{exact:true}).locator(`option[value="${venue.venueId}"]`).textContent(),customer?'Café Sol':fallback+' · '+venue.venueId.slice(0,8));
      if (!customer) assert.doesNotMatch(await page.locator('main').innerText(),/continuous recovery|recuperación continua|live backup|copia en directo/i);
      const check=page.waitForResponse(r=>r.url().endsWith('/api/account/recovery/inspect'));
      await page.getByLabel(c.recoveryVenue,{exact:true}).selectOption(venue.venueId);
      const response=await check;
      const capturePage=async(state=journey)=>{
        const dir=process.env.RECOVERY_SCOPE_RECEIPT_DIR;
        if(!dir)return;
        for(const colorScheme of ['light','dark'] as const)for(const width of [390,1280]){
          await page.emulateMedia({colorScheme});
          await page.setViewportSize({width,height:900});
          if(state.startsWith('replacement'))await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
          await page.screenshot({path:`${dir}/${locale}-${colorScheme}-${width}-${state}.png`,fullPage:true});
        }
      };
      if (!customer) {
        assert.equal(response.status(),403);
        assert.deepEqual(await response.json(),{error:'local_integration_only'});
        await page.getByRole('alert').filter({hasText:c.recoveryTestOnly}).waitFor();
        await capturePage();
        await page.getByRole('button',{name:c.pairInspect,exact:true}).click();
        assert.equal(await page.getByLabel(c.recoveryVenue,{exact:true}).inputValue(),'');
        assert.deepEqual(approvals,[]);
        assert.equal((await f.db.pool.query('SELECT id FROM backup_recoveries WHERE id=$1',[target.id])).rowCount,0);
        return;
      }
      assert.equal(response.status(),200);
      assert.equal((await response.json()).snapshotCheck.status,'checked');
      await page.getByText(c.recoverySnapshotChecked,{exact:true}).waitFor();
      await page.getByLabel(c.recoveryStopped,{exact:true}).check();
      await page.getByLabel(c.recoveryAcceptSnapshotLoss,{exact:true}).check();
      await capturePage();
      await page.getByRole('button',{name:c.recoveryApprove,exact:true}).click();
      await page.getByText(c.recoveryApprovedSnapshot,{exact:true}).waitFor();
      assert.equal(await page.locator('main dt').first().innerText(),locale==='en'?'Venue ID':'ID del local');
      await capturePage('approved');
      const recovery=new BackupRecovery(f.db.pool,vault,f.origin,undefined,'existing',true);
      await recovery.select(target.id,target.envelope('select',point.id,Date.now(),f.origin));
      await recovery.target(target.id,'restored',target.envelope('restored',point.digest,Date.now(),f.origin));
      await f.db.pool.query("UPDATE installations SET last_contact_at=clock_timestamp()-interval '6 minutes' WHERE id=$1",[venue.installationId]);
      const next=machineTarget(),proposal={...(noList?{}:{replacementChart:Buffer.from('signed list').toString('base64url')}),id:target.id,nodeId:point.sourceNodeId,environment:'production' as const,publicKey:next.publicKey,peerPublicKey:randomBytes(32).toString('base64')};
      const signed=replacementPayload(f.origin,'prepare',proposal,Date.now());
      await new ReplacementStore(f.db.pool,vault,f.origin,'existing',true).machine('prepare',{id:target.id,payload:signed.toString('base64url'),signature:target.sign(signed),keySignature:next.sign(signed)});
      await page.getByRole('button',{name:c.retry,exact:true}).click();
      const replace=page.getByRole('button',{name:c.recoveryReplacementApprove,exact:true});
      assert.equal(await replace.isDisabled(),true);
      assert.equal(await page.getByText(c.pairReplacingActive,{exact:true}).count(),0);
      await f.db.pool.query('UPDATE installations SET last_contact_at=clock_timestamp() WHERE id=$1',[venue.installationId]);
      await page.getByRole('button',{name:c.retry,exact:true}).click();
      await page.getByText(c.pairReplacingActive,{exact:true}).waitFor();
      const panel=page.getByRole('region',{name:c.recoveryReplacementTitle});
      assert.equal(await panel.locator('dt').first().innerText(),c.recoveryRestaurant);
      assert.equal(await panel.locator('dd').first().innerText(),'Café Sol');
      assert.deepEqual(await panel.locator('dt').allInnerTexts(),locale==='en'
        ?['Venue','Business','Venue ID','Box being replaced',c.recoveryNewPublicKey]:['Local','Negocio','ID del local','Servidor que se sustituye',c.recoveryNewPublicKey]);
      assert.equal(await panel.getByRole('status').first().innerText(),locale==='en'?'The restored box has asked to reconnect.':'El servidor restaurado ha pedido volver a conectarse.');
      const words=await panel.innerText();
      assert.match(words,noList
        ?locale==='en'?/will not be told to stop selling/:/no recibirá el aviso de dejar de vender/
        :locale==='en'?/If the old box connects.*will be told to stop selling/:/Si el servidor anterior se conecta.*recibirá el aviso de dejar de vender/);
      assert.match(words,locale==='en'?/both boxes can sell.*after the backup/s:/los dos servidores pueden vender.*después de la copia de seguridad/s);
      assert.equal(await panel.getByText(c.pairReplacingLoss,{exact:true}).count(),1);
      assert.equal(await panel.getByRole('checkbox',{name:locale==='en'?'The old box is switched off for good.':'El servidor anterior está apagado para siempre.',exact:true}).count(),1);
      await capturePage(noList?'replacement-no-list':'replacement');
      await page.getByLabel(c.recoveryReplacementConfirm,{exact:true}).check();
      const lost=f.loseRecoveryReply('replace');
      await replace.click();
      assert.equal((await lost).status,200);
      await page.getByText(c.recoveryReplacementComplete,{exact:true}).first().waitFor();
      assert.equal(await panel.getByText(locale==='en'?'New box':'Servidor nuevo',{exact:true}).count(),1);
      const active=await f.db.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND revoked_at IS NULL',[venue.venueId]);
      assert.equal(active.rowCount,1);
      assert.notEqual(active.rows[0].id,venue.installationId);
      return;
    }
    if (journey === 'test-venue') {
      await page.getByLabel(c.recoveryVenue, {exact: true}).selectOption(venue.venueId);
      await page.getByRole('checkbox', {name: c.recoveryStopped, exact: true}).waitFor();
    } else {
      await page.getByRole('link', {name: c.account, exact: true}).click();
      await openNavigation(page, c);
      await page.getByRole('navigation', {name: c.accountNav}).getByRole('link', {name: c.venueTitle, exact: true}).click();
      await page.locator('main a[href$="/backups"]').click();
      await page.locator(`[data-point="${point.id}"]`).waitFor();
      assert.equal(await page.getByRole('button', {name: c.recoveryApprove, exact: true}).count(), 0);
      if (journey === 'account-api') {
        const sent = {requestId: target.id, code: target.code, ...(source === 'snapshot' ? {source: 'snapshot', pointId: point.id} : {source: 'continuous', venueId: venue.venueId}), oldServerUnavailable: 'true', acceptDataLoss: 'true'};
        const response = await context.request.post(f.origin + '/api/account/recovery/approve', {data: sent, headers: {origin: f.origin, 'x-csrf-token': session.csrfToken}});
        approvals.push({sent, status: response.status()});
        assert.equal(response.status(), 403); assert.deepEqual(await response.json(), {error: 'local_integration_only'});
      } else {
        await page.goBack(); await page.waitForURL(f.origin + '/account/venues/' + venue.venueId);
        await page.goBack(); await page.waitForURL(f.origin + '/account/settings');
        await page.goBack(); await page.getByRole('heading', {name: c.recoveryTitle, exact: true}).waitFor();
      }
    }
    const approve = page.getByRole('button', {name: c.recoveryApprove, exact: true});
    const exposed = await approve.count();
    if (exposed) {
      await page.getByRole('checkbox', {name: c.recoveryStopped, exact: true}).check(); await page.getByRole('checkbox', {name: source === 'snapshot' ? c.recoveryAcceptSnapshotLoss : c.recoveryAcceptLoss, exact: true}).check();
      const replied = page.waitForResponse(r => r.url().endsWith('/api/account/recovery/approve'));
      await approve.click(); assert.equal((await replied).status(), journey === 'test-venue' ? 200 : 403);
      if (journey === 'test-venue') await page.getByText(source === 'snapshot' ? c.recoveryApprovedSnapshot : c.recoveryApprovedContinuous, {exact: true}).waitFor();
    }
    const rows = (await f.db.pool.query('SELECT venue_id,point_id,source_kind FROM backup_recoveries WHERE id=$1', [target.id])).rows;
    console.log('RECOVERY_SCOPE_JOURNEY', JSON.stringify({locale, source, journey, environment: journey === 'test-venue' ? 'test' : 'production', offered, exposed, approvals, stored: rows}));
    if (journey === 'return-from-account') {
      assert.equal(exposed, 0, 'Recovery must not expose approval for a production venue opened on Venues');
      assert.deepEqual(approvals, []); assert.deepEqual(rows, []);
      assert.equal(await page.getByRole('region', {name: c.recoverySource, exact: true}).count(), 0);
    } else if (journey === 'account-api') {
      assert.equal(approvals.length, 1); assert.equal(approvals[0]!.status, 403); assert.deepEqual(rows, []);
    } else {
      assert.equal(approvals.length, 1); assert.equal(approvals[0]!.status, 200);
      assert.deepEqual(approvals[0]!.sent, {requestId: target.id, code: target.code, source, venueId: venue.venueId, oldServerUnavailable: 'true', acceptDataLoss: 'true'});
      assert.deepEqual(rows, [{venue_id: venue.venueId, point_id: null, source_kind: source}]);
    }
    await context.close();
  } finally {await f.close();}
});
