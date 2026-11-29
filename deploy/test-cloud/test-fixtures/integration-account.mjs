import {prepareConnectionProof} from '../../../packages/registration/test/fixtures/action-proof.ts';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {checkStorageWithdrawalReader} from './integration-storage-withdrawal.mjs';
import {atomicPrivateFile} from '../storage-authority.mjs';
import {loadRuntime} from '../../local-stack/runtime.mjs';
import {Agent} from 'node:https';
import {readFile} from 'node:fs/promises';
import {inspectIntegrationSnapshot} from './integration-snapshot-evidence.mjs';
import {openTestCaptureRuntime} from '../service-runtime.mjs';
import {BackupKeyVault} from '../../../packages/backups/src/keys.ts';
import {workerObjects} from '../../../packages/backups/src/worker-config.ts';
import {BackupCatalogue, pointKeys} from '../../../packages/backups/src/catalogue.ts';
import {setVerificationPolicy} from '../../../packages/backups/src/verification-admission.ts';
import {LifecycleStore} from '../../../packages/registration/src/data-lifecycle.ts';
import {OrganisationPlanStore} from '../../../packages/registration/src/organisation-plans.ts';
import {transaction} from '../../../packages/registration/src/transaction.ts';
import {inspectIntegrationVerification} from './integration-verification-evidence.mjs';
import {inspectIntegrationRecovery} from './integration-recovery-evidence.mjs';
import {inspectIntegrationStream} from './integration-stream-evidence.mjs';
import {inspectIntegrationRetainedSnapshot} from './integration-retained-snapshot-evidence.mjs';
import {ManagedStreams} from '../../../packages/backups/src/managed-streams.ts';
import {inspectIntegrationContinuousState} from './integration-continuous-recovery-evidence.mjs';
import {readRehearsalVerificationTarget, selectIntegrationVerificationTarget} from './integration-verification-target.mjs';
const {Pool} = createRequire(new URL('../../../packages/registration/package.json', import.meta.url))('pg');
const {S3Client, CreateBucketCommand, ListObjectsV2Command, DeleteObjectsCommand} = createRequire(new URL('../../../packages/backups/package.json', import.meta.url))('@aws-sdk/client-s3');
let input = '';
for await (const part of process.stdin) {input += part; assert.ok(input.length < 16384);}
const {organisationId, plan, sessionToken, installationId, phase, pointId, sha256, bytes, sourceNodeId, image, requestId, attemptId, targetDigest, desiredStatus, generation, recoverableAt} = JSON.parse(input);
const services = process.env.CLOUD_STOCKHOLM_REHEARSAL === '1';
const config = services ? undefined : await loadRuntime('/run/local-stack');
const connectionString = services ? process.env.DATABASE_URL :
  `postgres://${config.database.user}:${config.database.password}@postgres:5432/${config.database.name}`;
if (services) assert.ok(installationId && typeof connectionString === 'string' &&
  new URL(connectionString).searchParams.get('sslmode') === 'verify-full', 'integration.services_inspection_binding');
const pool = new Pool({connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000});
try {
  if (!installationId) {
    assert.ok(plan === 'free' || plan === 'paid');
    const session=(await pool.query('SELECT account_id FROM cloud_sessions WHERE token_hash=$1',[createHash('sha256').update(sessionToken).digest('hex')])).rows[0];
    assert.ok(session);await prepareConnectionProof(pool,session.account_id,sessionToken);
    const args = plan === 'paid' ? ['set', '--organisation', organisationId, '--plan', 'paid'] : ['show', '--organisation', organisationId];
    const {stdout} = await promisify(execFile)(process.execPath, ['packages/registration/src/organisation-plan-cli.ts', ...args], {
      env: {...process.env, CLOUD_TEST_SERVICE_PLANS: '1', DATABASE_URL: `postgres://${config.database.user}:${config.database.password}@postgres:5432/${config.database.name}`}, timeout: 15000, maxBuffer: 16384,
    });
    const result = JSON.parse(stdout);
    assert.equal(result.plan, plan);
    console.log(JSON.stringify(result));
  } else {
    const {rows} = await pool.query('SELECT v.organisation_id,i.venue_id FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1', [installationId]);
    assert.equal(rows.length, 1); assert.equal(rows[0].organisation_id, organisationId);
    if (['paid-remote-provision', 'paid-remote-inspect', 'paid-remote-downgrade', 'stockholm-remote-renew', 'stockholm-remote-publication'].includes(phase)) {
      const {paidRemoteAccount} = await import('./integration-paid-remote-account.mjs');
      console.log(JSON.stringify(await paidRemoteAccount({pool, config, ...JSON.parse(input)})));
    } else if (phase === 'end-exit-download') {
      assert.ok(!services);
      assert.equal(process.env.CLOUD_TEST_SERVICE_PLANS, '1');
      const venueId = rows[0].venue_id, lifecycle = new LifecycleStore(pool);
      const shift = '2160 hours -90 seconds';
      const {rows: [{ended}]} = await pool.query('SELECT clock_timestamp()-$1::interval AS ended', [shift]);
      await lifecycle.request({venueId, kind: 'cancel', expectedRevision: 0, operationId: randomUUID(),
        fingerprint: createHash('sha256').update('test exit ' + venueId).digest('hex'), effectiveEndAt: ended.toISOString()});
      assert.equal((await new OrganisationPlanStore(pool).show(organisationId)).plan, 'paid');
      const {effectiveEndAt, deadlineAt} = await lifecycle.read(venueId);
      const runtime = await openTestCaptureRuntime({pool, directory: '/run/local-stack', mode: 'test-free-paid'});
      try {
        const catalogue = new BackupCatalogue(pool, runtime.options.vault, runtime.options.objects, 'test-free-paid');
        const {rows: [{expiryCheckedAt}]} = await pool.query('SELECT clock_timestamp()+$1::interval AS "expiryCheckedAt"', [shift]);
        assert.equal(await catalogue.cleanupOne(venueId, expiryCheckedAt), null, 'integration.exit_cleanup_removed_snapshot');
        const {rows: [{cleanupFinishedAt}]} = await pool.query('SELECT clock_timestamp() AS "cleanupFinishedAt"');
        console.log(JSON.stringify({effectiveEndAt, deadlineAt, expiryCheckedAt, cleanupFinishedAt}));
      } finally {runtime.close();}
    } else if (phase === 'inspect-storage-withdrawal') {
      assert.equal(process.env.CLOUD_TEST_SERVICE_PLANS, '1');
      const saved = JSON.parse(await readFile('/run/local-stack/integration-storage-' + installationId + '.json', 'utf8'));
      const binding = (await pool.query(`SELECT i.public_key,i.revoked_at,i.superseded_by,v.environment,o.service_plan
        FROM installations i JOIN venues v ON v.id=i.venue_id JOIN organisations o ON o.id=v.organisation_id WHERE i.id=$1`, [installationId])).rows[0];
      checkStorageWithdrawalReader(saved, binding, {organisationId, venueId: rows[0].venue_id});
      const runtime = await openTestCaptureRuntime({pool, directory: '/run/local-stack', mode: 'test-free-paid'});
      try {
        const bytes = await runtime.options.managedStreams.read(saved.readerReference, saved.location,
          'streams/' + rows[0].venue_id + '/integration-withdrawal');
        assert.equal(bytes.toString(), 'paired integration retained storage');
        console.log(JSON.stringify({retainedData: true, readerPreserved: true, installationPreserved: true, plan: 'free'}));
      } finally {runtime.close();}
    } else if (phase === 'free-remote-prepare' || phase === 'free-remote-inspect') {
      const {freeRemoteAccount} = await import('./integration-free-remote-account.mjs');
      console.log(JSON.stringify(await freeRemoteAccount({pool, config, installationId, organisationId, phase, csr: JSON.parse(input).csr})));
    } else if (phase === 'inspect-continuous-recovery') {
      const row = (await pool.query(`SELECT r.*,q.id AS request_id,q.operation_id,q.protocol_version,q.verification_target AS request_target,
        v.organisation_id,i.superseded_by,i.revoked_at FROM backup_recoveries r
        JOIN backup_recovery_requests q ON q.operation_id=r.id JOIN venues v ON v.id=r.venue_id
        JOIN installations i ON i.id=$2 AND i.venue_id=r.venue_id WHERE r.id=$1`, [requestId, installationId])).rows[0];
      assert.ok(row);
      console.log(JSON.stringify(inspectIntegrationContinuousState(row, {requestId, venueId: rows[0].venue_id,
        organisationId, sourceNodeId, generation, recoverableAt}, desiredStatus)));
    } else if (phase === 'remove-test-stream' || phase === 'inspect-snapshot-fallback' || (!services && phase === 'inspect-retained-snapshot')) {
      assert.equal(process.env.CLOUD_TEST_SERVICE_PLANS, '1');
      const venueId = rows[0].venue_id, prefix = 'streams/' + venueId + '/';
      // Observation reads must not reconcile IAM while captures are running.
      const runtime = await openTestCaptureRuntime({pool, directory: '/run/local-stack', mode: 'test-free-paid',
        ...(phase === 'inspect-retained-snapshot' ? {openStorage: async () => undefined} : {})});
      const location = {endpoint: 'https://waitron.local:8333', bucket: 'venue-' + venueId, region: 'local'};
      const storage = new S3Client({...location, forcePathStyle: true, maxAttempts: 1,
        credentials: {accessKeyId: config.storage.accessKeyId, secretAccessKey: config.storage.secretAccessKey},
        requestHandler: {httpsAgent: new Agent({ca: await readFile('/run/local-stack/lan/ca.pem')})}});
      const list = async () => {
        const objects = []; let continuation;
        do {
          assert.ok(objects.length < 10000);
          const reply = await storage.send(new ListObjectsV2Command({Bucket: location.bucket, Prefix: prefix,
            ...(continuation ? {ContinuationToken: continuation} : {})}), {abortSignal: AbortSignal.timeout(10000)});
          for (const object of reply.Contents ?? []) {assert.ok(object.Key.startsWith(prefix)); objects.push({Key: object.Key});}
          continuation = reply.IsTruncated ? reply.NextContinuationToken : undefined;
          if (reply.IsTruncated) assert.ok(continuation);
        } while (continuation);
        return objects;
      };
      const retained = async () => {
        // One process checks the retained set within the account container's memory limit.
        for (const expected of phase === 'inspect-retained-snapshot' ? JSON.parse(input).points : [{pointId, sha256, bytes, sourceNodeId, attemptId}]) {
          const point = (await pool.query('SELECT * FROM backup_points WHERE id=$1 AND installation_id=$2 AND venue_id=$3', [expected.pointId, installationId, venueId])).rows[0];
          assert.ok(point);
          inspectIntegrationRetainedSnapshot(point, await runtime.options.objects(location).read(point.object_key),
            {...expected, installationId, venueId});
        }
      };
      try {
        await retained();
        if (phase === 'inspect-retained-snapshot') console.log(JSON.stringify({retainedSnapshotUnchanged: true}));
        else {
        if (phase === 'remove-test-stream') {
          assert.equal(Number((await pool.query("SELECT count(*) FROM backup_recoveries WHERE venue_id=$1 AND source_kind='continuous' AND status<>'closed'", [venueId])).rows[0].count), 0);
          const objects = await list(); assert.ok(objects.length > 0, 'integration.real_stream_required');
          for (let offset = 0; offset < objects.length; offset += 1000) {
            const result = await storage.send(new DeleteObjectsCommand({Bucket: location.bucket, Delete: {Objects: objects.slice(offset, offset + 1000)}}), {abortSignal: AbortSignal.timeout(10000)});
            assert.equal(result.Errors?.length ?? 0, 0);
          }
          const removed = await pool.query('DELETE FROM backup_managed_streams WHERE venue_id=$1 AND installation_id=$2 AND source_node_id=$3 RETURNING venue_id', [venueId, installationId, sourceNodeId]);
          assert.equal(removed.rowCount, 1);
        }
        const streamObjects = (await list()).length;
        const pointerRows = Number((await pool.query('SELECT count(*) FROM backup_managed_streams WHERE venue_id=$1', [venueId])).rows[0].count);
        assert.equal(streamObjects, 0); assert.equal(pointerRows, 0);
        await retained();
        console.log(JSON.stringify({streamObjects, pointerRows, retainedSnapshotUnchanged: true}));
        }
      } finally {storage.destroy(); runtime.close();}
    } else if (phase === 'inspect-stream') {
      const runtime=await openTestCaptureRuntime({pool,directory:'/run/local-stack',mode:'test-free-paid'});
      let invariant='observer';
      try {
        const row=(await pool.query('SELECT configuration_revision,superseded_by,revoked_at FROM installations WHERE id=$1',[installationId])).rows[0];
        assert.equal(row.superseded_by,null);assert.equal(row.revoked_at,null);
        const streams=new ManagedStreams(pool,runtime.options.vault,runtime.options.managedStreams,'test-free-paid');
        const observed=await streams.observe(installationId,row.configuration_revision);
        invariant='snapshot';
        const point=(await pool.query('SELECT * FROM backup_points WHERE id=$1 AND installation_id=$2 AND venue_id=$3',[pointId,installationId,rows[0].venue_id])).rows[0];
        assert.ok(point);
        const location={endpoint:'https://waitron.local:8333',bucket:'venue-'+rows[0].venue_id,region:'local'};
        const stored=await runtime.options.objects(location).read(point.object_key);
        inspectIntegrationRetainedSnapshot(point,stored,{pointId,installationId,venueId:rows[0].venue_id,sha256,bytes,sourceNodeId,attemptId});
        assert.equal(point.verification,'verified');
        const saved = (await pool.query('SELECT s.reader_reference,i.public_key FROM backup_managed_streams s JOIN installations i ON i.id=s.installation_id WHERE s.venue_id=$1 AND s.installation_id=$2', [rows[0].venue_id, installationId])).rows[0];
        assert.ok(saved);
        await atomicPrivateFile('/run/local-stack/integration-storage-' + installationId + '.json', JSON.stringify({organisationId,
          venueId: rows[0].venue_id, publicKey: saved.public_key, readerReference: saved.reader_reference, location}));

        console.log(JSON.stringify(inspectIntegrationStream({venueId:observed.venueId,installationId:observed.installationId,
          sourceNodeId:observed.sourceNodeId,streamId:observed.streamId,generation:observed.generation,
          recoverableAt:observed.recoverableAt,checkedAt:observed.checkedAt,nativeStreaming:true,signedPointerVerified:true,
          retainedSnapshotUnchanged:true,noSupersession:true,noActivation:true},
          {venueId:rows[0].venue_id,installationId,sourceNodeId,streamId:rows[0].venue_id,generation,recoverableAt})));
      } catch(error) {
        const named=/^integration\.stream_[A-Za-z0-9_]+/.exec(error.message)?.[0];
        console.error(named??'integration.stream_'+invariant);
        throw error;
      } finally {runtime.close();}
    } else if (phase === 'inspect-recovery') {
      const row = (await pool.query(`SELECT r.*,q.id AS request_id,q.operation_id,q.protocol_version,q.verification_target AS request_target,
        p.current_evidence_id,p.digest,p.size,v.organisation_id,i.superseded_by,i.revoked_at
        FROM backup_recoveries r JOIN backup_recovery_requests q ON q.operation_id=r.id
        JOIN backup_points p ON p.id=r.point_id JOIN venues v ON v.id=r.venue_id
        JOIN installations i ON i.id=p.installation_id WHERE r.id=$1 AND i.id=$2`, [requestId, installationId])).rows[0];
      assert.ok(row, 'integration.recovery_missing');
      console.log(JSON.stringify(inspectIntegrationRecovery(row,
        {requestId, venueId: rows[0].venue_id, organisationId, pointId, attemptId, targetDigest, sha256, bytes}, desiredStatus)));
    } else if (phase === 'configure-verification' || phase === 'inspect-verification' || phase === 'inspect-exit-download') {
      assert.match(image ?? '', /^sha256:[a-f0-9]{64}$/);
      const pinnedTarget = services ? await readRehearsalVerificationTarget() :
        JSON.parse(await readFile(new URL('../../backup-verifier/target.json', import.meta.url), 'utf8'));
      const {revision = pinnedTarget.runtime.revision, nativeTarget} = JSON.parse(input);
      const target = selectIntegrationVerificationTarget({revision, pinnedTarget, nativeTarget, requireNativeMatch: services});
      if (phase === 'configure-verification') {
        // Only the disposable proof database qualifies this target; deployment remains disabled.
        await transaction(pool, client => setVerificationPolicy(client, target, 'local.waitron-verifier@' + image, true));
        console.log(JSON.stringify({configured: true}));
      } else {
        const point = (await pool.query('SELECT * FROM backup_points WHERE id=$1 AND installation_id=$2 AND venue_id=$3', [pointId, installationId, rows[0].venue_id])).rows[0];
        assert.ok(point, 'integration.verification_point_missing');
        const attempt = (await pool.query('SELECT a.*,q.current_verification FROM backup_verification_attempts a JOIN backup_point_qualification q ON q.verification_id=a.id WHERE a.id=$1 AND a.point_id=$2', [point.current_evidence_id, pointId])).rows[0];
        assert.ok(attempt, 'integration.verification_admission_missing');
        const expectedOwners = target.modules.map(value => value.name);
        const evidence = inspectIntegrationVerification(point, attempt, {pointId, installationId, venueId: rows[0].venue_id, sourceNodeId, sha256, bytes}, target.digest, image, expectedOwners);
        const job = (await pool.query("SELECT status,attempts,last_success_at,last_error FROM backup_jobs WHERE kind='verify' AND target_id=$1", [pointId])).rows[0];
        assert.equal(job.status, 'pending'); assert.equal(job.attempts, 0); assert.ok(job.last_success_at); assert.equal(job.last_error, null);
        assert.equal((await pool.query('SELECT superseded_by FROM installations WHERE id=$1', [installationId])).rows[0].superseded_by, null);
        assert.equal(Number((await pool.query('SELECT count(*) FROM backup_recoveries WHERE venue_id=$1', [rows[0].venue_id])).rows[0].count), 0);
        console.log(JSON.stringify(phase === 'inspect-exit-download' ? attempt.request : {...evidence, noSupersession: true}));
      }
    } else if (services && phase === 'inspect-worker-claim') {
      const {rows: [claim]} = await pool.query(`SELECT j.id AS "jobId", j.claim_id AS "claimId", j.status, p.verification,
        floor(extract(epoch FROM j.lease_until)*1000)::float8 AS "leaseMs",
        floor(extract(epoch FROM statement_timestamp())*1000)::float8 AS "nowMs",
        (SELECT json_agg(json_build_object('id',a.id,'claimId',a.claim_id,'scope',a.controller_scope,
          'createdMs',floor(extract(epoch FROM a.created_at)*1000),
          'cutoffMs',floor(extract(epoch FROM a.deadline)*1000)-30000))
          FROM backup_verification_attempts a WHERE a.job_id=j.id AND a.point_id=p.id) AS attempts
        FROM backup_points p JOIN backup_jobs j ON j.target_id=p.id AND j.venue_id=p.venue_id AND j.kind='verify'
        WHERE p.id=$1 AND p.installation_id=$2 AND p.digest=$3`, [pointId, installationId, sha256]);
      console.log(JSON.stringify(claim ?? null));
    } else if (services && phase === 'inspect-unpublished') {
      const {rows: [row]} = await pool.query(`SELECT
        EXISTS(SELECT 1 FROM backup_captures WHERE id=$1 AND installation_id=$2) AS reserved,
        EXISTS(SELECT 1 FROM backup_points WHERE id=$1) AS published,
        EXISTS(SELECT 1 FROM backup_verification_attempts WHERE point_id=$1) AS attempted`, [pointId, installationId]);
      assert.deepEqual(row, {reserved: true, published: false, attempted: false});
      console.log(JSON.stringify({unpublished: true}));
    } else if (services && ['provision-snapshot', 'inspect-snapshot', 'inspect-retained-snapshot', 'inspect-machine-stop-snapshot'].includes(phase)) {
      const storage = workerObjects(process.env, await readFile(process.env.CLOUD_BACKUP_CA_FILE, 'utf8'));
      const location = {endpoint: process.env.CLOUD_BACKUP_ENDPOINT, bucket: 'cloud-storage-rehearsal',
        region: process.env.CLOUD_BACKUP_REGION};
      try {
        if (phase === 'provision-snapshot') {
          const vault = new BackupKeyVault(Buffer.from(process.env.CLOUD_BACKUP_MASTER_KEY, 'hex'));
          await new BackupCatalogue(pool, vault, storage.objects, 'existing').provision(installationId, location);
          console.log(JSON.stringify({provisioned: true}));
        } else {
          const witness = phase === 'inspect-machine-stop-snapshot';
          const retained = witness || phase === 'inspect-retained-snapshot';
          const points = retained ? JSON.parse(input).points : [{pointId, sha256, bytes, sourceNodeId}];
          assert.ok(points.length, 'integration.snapshot_binding');
          for (const expected of points) {
            const {rows: [point]} = await pool.query('SELECT * FROM backup_points WHERE id=$1 AND installation_id=$2 AND venue_id=$3',
              [expected.pointId, installationId, rows[0].venue_id]);
            assert.ok(point, 'integration.snapshot_binding');
            const stored = await storage.objects(location).read(point.object_key);
            const inspect = retained ? inspectIntegrationRetainedSnapshot : inspectIntegrationSnapshot;
            const evidence = inspect(point, stored, {...expected, installationId, venueId: rows[0].venue_id});
            if (witness) {
              const vault = new BackupKeyVault(Buffer.from(process.env.CLOUD_BACKUP_MASTER_KEY, 'hex'));
              const keys = await pointKeys(pool, vault, point.venue_id, point.key_version);
              console.log(JSON.stringify({storage: point.digest,
                keys: createHash('sha256').update(JSON.stringify(keys)).digest('hex')}));
            } else if (!retained) console.log(JSON.stringify(evidence));
          }
          if (retained && !witness) console.log(JSON.stringify({retainedSnapshotUnchanged: true}));
        }
      } finally {storage.close();}
    } else if (phase === 'provision-snapshot' || phase === 'inspect-snapshot') {
      const runtime = await openTestCaptureRuntime({pool, directory: '/run/local-stack', mode: 'test-free-paid',
        ...(phase === 'inspect-snapshot' ? {openStorage: async () => undefined} : {})});
      const location = {endpoint: 'https://waitron.local:8333', bucket: 'venue-' + rows[0].venue_id, region: 'local'};
      try {
        if (phase === 'provision-snapshot') {
          const storage = new S3Client({...location, forcePathStyle: true, maxAttempts: 1,
            credentials: {accessKeyId: config.storage.accessKeyId, secretAccessKey: config.storage.secretAccessKey},
            requestHandler: {httpsAgent: new Agent({ca: await readFile('/run/local-stack/lan/ca.pem')})}});
          try {await storage.send(new CreateBucketCommand({Bucket: location.bucket}), {abortSignal: AbortSignal.timeout(10000)});}
          finally {storage.destroy();}
          await new BackupCatalogue(pool, runtime.options.vault, runtime.options.objects, 'test-free-paid').provision(installationId, location);
          console.log(JSON.stringify({provisioned: true}));
        } else {
          const {rows: points} = await pool.query('SELECT * FROM backup_points WHERE id=$1 AND installation_id=$2 AND venue_id=$3', [pointId, installationId, rows[0].venue_id]);
          assert.equal(points.length, 1); const point = points[0];
          const stored = await runtime.options.objects(location).read(point.object_key);
          console.log(JSON.stringify(inspectIntegrationSnapshot(point, stored,
            {pointId, installationId, venueId: rows[0].venue_id, sha256, bytes, sourceNodeId})));
        }
      } finally {runtime.close();}
    } else {
      const operations = await pool.query('SELECT result FROM installation_operations WHERE installation_id=$1', [installationId]);
      assert.ok(operations.rows.some(row => row.result.lease), 'integration.persisted_renewal_missing');
      console.log(JSON.stringify({organisationId, venueId: rows[0].venue_id, streamId: rows[0].venue_id, persistedRenewal: true}));
    }
  }
} finally {await pool.end();}
