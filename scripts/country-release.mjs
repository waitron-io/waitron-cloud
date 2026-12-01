import {execFile, spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {isDeepStrictEqual, promisify} from 'node:util';

const sha = /^[a-f0-9]{40}$/;
const pinnedImage = /^[a-z0-9][a-z0-9.:/_-]*@sha256:[a-f0-9]{64}$/;
const reviewed = 'refs/release/reviewed';
const requests = 'refs/release/requests';

function withRepository(config, operation) {
  const {country, repository, releaseBranch} = config;
  if (typeof country !== 'string' || !/^[a-z]{2}$/.test(country) ||
      typeof repository !== 'string' || !repository || typeof releaseBranch !== 'string' ||
      !/^[a-z0-9][a-z0-9/_-]*$/.test(releaseBranch) || releaseBranch.startsWith('deploy-requests/')) {
    throw Error('Invalid country release configuration');
  }
  const cwd = mkdtempSync(join(tmpdir(), 'country-publish-'));
  const env = {...process.env};
  for (const name of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE']) delete env[name];
  const run = (args, input) => spawnSync('git', args, {
    cwd, env, input, encoding: 'utf8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const git = (...args) => checked(run(args));
  const branch = 'refs/heads/deploy-requests/' + country;
  const fetchRequests = () => git('fetch', '--no-tags', '--', repository, branch + ':' + requests);
  try {
    git('init', '--quiet');
    git('config', 'user.name', 'Waitron Cloud release');
    git('config', 'user.email', 'release@waitron.io');
    git('fetch', '--no-tags', '--', repository, 'refs/heads/' + releaseBranch + ':' + reviewed);
    return operation({run, git, repository, branch, fetchRequests});
  } finally {
    rmSync(cwd, {force: true, recursive: true});
  }
}

function checked(result) {
  if (result.status !== 0) throw Error('Git refused the country release operation', {cause: result.error});
  return result.stdout.trim();
}

function jsonAt(git, commit, file) {
  return JSON.parse(git('show', commit + ':' + file));
}

function releaseBinding({git, run}, commit) {
  if (!sha.test(commit) || run(['merge-base', '--is-ancestor', commit, reviewed]).status !== 0) {
    throw Error('Release must be a full commit on the reviewed branch');
  }
  const {sourceCommit, image} = jsonAt(git, commit, 'release.json');
  if (typeof sourceCommit !== 'string' || !sha.test(sourceCommit) ||
      typeof image !== 'string' || !pinnedImage.test(image)) throw Error('Invalid release image or source commit');
  const files = git('ls-tree', '-z', commit + ':account').split('\0').filter(Boolean).map(entry => {
    const match = /^100644 blob [a-f0-9]+\t([a-z][a-z0-9-]*\.(?:json|yaml))$/.exec(entry);
    if (!match) throw Error('Invalid file in the release account manifests');
    return match[1];
  });
  const {apiVersion, kind, resources, ...options} = jsonAt(git, commit, 'account/kustomization.yaml');
  if (apiVersion !== 'kustomize.config.k8s.io/v1beta1' || kind !== 'Kustomization' || Object.keys(options).length ||
      !files.includes('kustomization.yaml') || !Array.isArray(resources) ||
      resources.some(file => typeof file !== 'string' || !file.endsWith('.json')) ||
      JSON.stringify([...resources].sort()) !== JSON.stringify(files.filter(file => file !== 'kustomization.yaml').sort())) {
    throw Error('Invalid account Kustomization resources or transforms');
  }
  const manifests = resources.map(file => jsonAt(git, commit, 'account/' + file));
  const deployment = manifests.find(manifest => manifest.kind === 'Deployment');
  if (!deployment || deployment.apiVersion !== 'apps/v1' || deployment.metadata?.name !== 'account' ||
      manifests.some(manifest => manifest !== deployment && (manifest.kind !== 'Service' || manifest.apiVersion !== 'v1'))) {
    throw Error('Expected the account Deployment and optional Services');
  }
  const pod = deployment.spec?.template?.spec;
  if (pod?.containers?.length !== 1 || pod.containers[0].name !== 'account' || pod.containers[0].image !== image ||
      pod.initContainers?.length || pod.ephemeralContainers?.length) throw Error('Release image mismatch');
  return {releaseCommit: commit, sourceCommit, image};
}

function hasRequest({run}, file, binding) {
  const blob = run(['show', requests + ':' + file]);
  if (blob.status !== 0) return false;
  if (blob.stdout !== binding) throw Error('A different binding exists for this release');
  return true;
}

export function publishRelease(config, commit) {
  return withRepository(config, repository => {
    const {git, run, branch, fetchRequests} = repository;
    const release = releaseBinding(repository, commit);
    const binding = JSON.stringify(release) + '\n';
    const file = commit + '.json';
    const remote = run(['ls-remote', '--exit-code', '--', repository.repository, branch]);
    const exists = remote.status !== 2;
    if (exists) {
      checked(remote);
      fetchRequests();
      if (hasRequest(repository, file, binding)) return release;
      git('read-tree', requests);
    }
    const blob = checked(run(['hash-object', '-w', '--stdin'], binding));
    git('update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + file);
    const tree = git('write-tree');
    const parent = exists ? ['-p', requests] : [];
    const appended = git('commit-tree', tree, ...parent, '-m', 'Request country release ' + commit,
      '-m', 'Signed-off-by: Waitron Cloud release <release@waitron.io>');
    const pushed = run(['push', '--', repository.repository, appended + ':' + branch]);
    if (pushed.status !== 0) {
      // A server can update the branch before the publisher receives the reply.
      fetchRequests();
      if (!hasRequest(repository, file, binding)) checked(pushed);
    }
    return release;
  });
}

export function readPublishedRelease(config, commit) {
  return withRepository(config, repository => {
    const release = releaseBinding(repository, commit);
    repository.fetchRequests();
    if (!hasRequest(repository, commit + '.json', JSON.stringify(release) + '\n')) {
      throw Error('Country release has not been published');
    }
    return release;
  });
}

const execute = promisify(execFile);
const gateway = new Set(['127.0.0.1', 'localhost', '[::1]']);
const localName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const portNumber = value => Number.isInteger(value) && value > 0 && value <= 65535;
const sourceKind = 'gitrepositories.source.toolkit.fluxcd.io';
const rootKind = 'kustomizations.kustomize.toolkit.fluxcd.io';

function patchRefusal(stderr) {
  const status = /^Error from server \((Conflict|NotFound|Forbidden|Unauthorized|Invalid|BadRequest)\):/m.exec(stderr)?.[1];
  if (status === 'Conflict' || status === 'NotFound') return 'source_changed';
  if (status === 'Forbidden' || status === 'Unauthorized' ||
      /^error: You must be logged in to the server \((Unauthorized|the server has asked for the client to provide credentials)\)$/m.test(stderr)) {
    return 'access_refused';
  }
  if (status === 'Invalid' || status === 'BadRequest' || /^The GitRepository "release" is invalid:/m.test(stderr)) {
    return 'invalid_patch';
  }
}

function runKube(cell, ...args) {
  return execute('kubectl', ['--kubeconfig', cell.kubeconfig, '--namespace', cell.name,
    '--request-timeout=3s', ...args], {encoding: 'utf8', timeout: 5000});
}

async function kube(cell, ...args) {
  try {
    return (await runKube(cell, ...args)).stdout;
  } catch (error) {
    throw Error('Local Kubernetes ' + args[0] + ' failed for ' + cell.name + ' (' + (error.code ?? 'unknown') + ')');
  }
}

function ready(resource) {
  return resource.status?.observedGeneration === resource.metadata.generation &&
    resource.status.conditions?.some(condition => condition.type === 'Ready' && condition.status === 'True' &&
      condition.observedGeneration === resource.metadata.generation);
}

function revision(value) {
  return /(?:^|@)sha1:([a-f0-9]{40})$/.exec(value ?? '')?.[1];
}

class ReleaseCheckError extends Error {}

async function localHealthChecks(cell) {
  const {health} = cell;
  const {accountPort, mailPort, gatewayPort, caFile, observer, owner, venueId, venueContainer, expectedAvailability} = health;
  const syntheticLogin = value => typeof value?.email === 'string' && /^[a-z0-9.+_-]+@example\.test$/.test(value.email) &&
    typeof value.password === 'string' && value.password.length > 0;
  if (![accountPort, mailPort, gatewayPort].every(portNumber) || typeof caFile !== 'string' || !isAbsolute(caFile) ||
      typeof venueId !== 'string' || !uuid.test(venueId) ||
      typeof venueContainer !== 'string' || !/^[a-f0-9]{64}$/.test(venueContainer) ||
      typeof expectedAvailability?.available !== 'boolean' || !syntheticLogin(observer) || !syntheticLogin(owner) ||
      owner.email === observer.email || typeof owner.authenticatorSecret !== 'string' || !/^[A-Z2-7]{32}$/.test(owner.authenticatorSecret)) {
    throw Error('Invalid synthetic health settings for ' + cell.name);
  }
  const {authenticatorCode, browserSession, createObserverLogin, requestIntegrationApi} = await import('./test-cloud-integration.mjs');
  const ca = readFileSync(caFile);
  const origin = 'https://waitron.local:3000';
  const api = (path, body, credentials = {}, _trust, _servername, signal) =>
    requestIntegrationApi({hostname: '127.0.0.1', port: accountPort, servername: 'waitron.local', ca, path, signal,
      headers: {host: 'waitron.local:3000', ...(body !== undefined && {origin, 'content-type': 'application/json'}), ...credentials}}, body);
  const inbox = async (path, signal) => {
    const response = await fetch('http://127.0.0.1:' + mailPort + '/api/v1/' + path, {redirect: 'error', signal});
    if (!response.ok) throw new ReleaseCheckError('mailbox_unavailable');
    return response.json();
  };
  const mailbox = signal => inbox('messages', signal);
  const readMail = async (email, seen, signal) => {
    for (;;) {
      const {messages} = await mailbox(signal);
      const match = messages?.find(message => !seen.has(message.ID) && message.To.some(to => to.Address === email));
      if (match) return {...await inbox('message/' + encodeURIComponent(match.ID), signal), ID: match.ID};
      await delay(250, undefined, {signal});
    }
  };
  const requireMail = async (...args) => {
    const reply = await api(...args);
    if (args[0] === '/api/account/login' && reply.status !== 202) throw new ReleaseCheckError('fresh_mail_challenge_missing');
    return reply;
  };
  const login = createObserverLogin({api: requireMail, mailbox, readMail, email: observer.email,
    password: observer.password, replaceStranded: true});
  const control = async (phase, signal) => {
    const command = execute('docker', ['exec', '-i', venueContainer, 'sh', '-ec',
      'NODE_EXTRA_CA_CERTS="$CLOUD_TEST_ROOT/tls/ca.crt" exec node /proof/integration-control.mjs'],
      {encoding: 'utf8', signal, maxBuffer: 65536});
    command.child.stdin.on('error', () => {});
    command.child.stdin.end(JSON.stringify({phase}));
    return JSON.parse((await command).stdout);
  };
  const services = {
    async signIn(signal) {
      const reply = await login(signal);
      if (reply.status !== 200 || (await api('/api/account/session', undefined, browserSession(reply), undefined, undefined, signal)).status !== 200) {
        throw new ReleaseCheckError('session_unavailable');
      }
    },
    async remoteAccess(signal) {
      await control('refresh', signal);
      const host = 'staff-v-' + venueId + '.r.waitron.local';
      const reply = await requestIntegrationApi({hostname: '127.0.0.1', port: gatewayPort, servername: host, ca,
        path: '/public/availability', headers: {host}, signal});
      if (reply.status !== 200 || !isDeepStrictEqual(reply.body, expectedAvailability)) throw new ReleaseCheckError('staff_route_unavailable');
    },
    async backup(signal) {
      const challenge = await api('/api/account/login', {email: owner.email, password: owner.password},
        {}, undefined, undefined, signal);
      if (challenge.status !== 202 || challenge.body?.factorRequired !== true) throw new ReleaseCheckError('backup_owner_factor_unavailable');
      const authenticated = await api('/api/account/login/factor', {challengeToken: challenge.body.challengeToken,
        proof: {kind: 'totp', code: authenticatorCode(owner.authenticatorSecret)}}, {}, undefined, undefined, signal);
      if (authenticated.status !== 200) throw new ReleaseCheckError('backup_owner_unavailable');
      const point = await control('snapshot-publish', signal);
      if (point.status !== 'published' || point.signedPublication !== true || !uuid.test(point.pointId) ||
          !/^[a-f0-9]{64}$/.test(point.sha256)) throw new ReleaseCheckError('backup_publication_unavailable');
      const reply = await api('/api/account/backups/list', {venueId}, browserSession(authenticated), undefined, undefined, signal);
      if (reply.status !== 200 || reply.body?.venueId !== venueId || !reply.body.points?.some(({id}) => id === point.pointId)) {
        throw new ReleaseCheckError('backup_readback_unavailable');
      }
    },
  };
  return async () => {
    const results = {};
    for (const [name, check] of Object.entries(services)) {
      try {
        await check(AbortSignal.timeout(name === 'backup' ? 60_000 : 25_000));
        results[name] = true;
      } catch (error) {
        const code = error?.code ?? error?.cause?.code;
        const reason = error instanceof ReleaseCheckError ? error.message :
          error?.name === 'TimeoutError' || error?.cause?.name === 'TimeoutError' ? 'timeout' :
            typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(code) ? code : 'check_failed';
        console.error(JSON.stringify({cell: cell.name, check: name, reason}));
        results[name] = false;
      }
    }
    return results;
  };
}

async function releaseExecutor(config, binding) {
  const local = config.watch;
  if (process.env.NODE_ENV === 'production' || local?.enabled !== true ||
      !Array.isArray(local.cells) || local.cells.length !== 2 ||
      new Set(local.cells.map(cell => cell.name)).size !== 2) throw Error('Local release watch is disabled');
  const database = new URL(local.databaseUrl);
  const mirror = new URL(local.mirrorUrl);
  if (!gateway.has(database.hostname) || !['postgres:', 'postgresql:'].includes(database.protocol) ||
      mirror.protocol !== 'http:' || mirror.username || mirror.password ||
      typeof local.operatorAccountId !== 'string' || !/^[a-f0-9-]{36}$/.test(local.operatorAccountId)) {
    throw Error('Invalid local release database, Git mirror or operator');
  }
  const probes = new Map();
  for (const cell of local.cells) {
    if (!localName.test(cell.name) || typeof cell.kubeconfig !== 'string' || !isAbsolute(cell.kubeconfig)) {
      throw Error('Invalid local cell scope');
    }
    const kubeconfig = JSON.parse(await kube(cell, 'config', 'view', '--minify', '--raw', '-o', 'json'));
    const user = kubeconfig.users?.[0]?.user;
    if (!kubeconfig['current-context']?.startsWith('kind-') ||
        !gateway.has(new URL(kubeconfig.clusters?.[0]?.cluster.server).hostname) ||
        typeof user?.token !== 'string' || user.exec || user['auth-provider']) {
      throw Error('The local cell requires a loopback kind cluster and a scoped token');
    }
    if (cell.health) probes.set(cell.name, await localHealthChecks(cell));
  }
  const scopes = new Map(local.cells.map(cell => [cell.name, cell]));
  return {
    imageFor: async commit => commit === binding.releaseCommit ? binding.image : null,
    probe: probes.has(local.cells[0].name) ? async name => {
      const result = await probes.get(name)?.() ?? {};
      console.log(JSON.stringify({cell: name, signIn: result.signIn ?? null,
        remoteAccess: result.remoteAccess ?? null, backup: result.backup ?? null}));
      return result;
    } : undefined,
    async read(name) {
      const cell = scopes.get(name);
      const get = (...args) => kube(cell, 'get', ...args, '-o', 'json').then(JSON.parse);
      const [source, root, deployment] = await Promise.all([
        get(sourceKind, 'release'), get(rootKind, 'release'), get('deployment', 'account'),
      ]);
      if (source.spec.url !== local.mirrorUrl || source.spec.ref?.branch !== config.releaseBranch ||
          root.spec.path !== './account' || root.spec.targetNamespace !== name || root.spec.wait !== true ||
          root.spec.serviceAccountName !== 'release-apply' || root.spec.sourceRef.kind !== 'GitRepository' ||
          root.spec.sourceRef.name !== 'release' || root.spec.sourceRef.namespace && root.spec.sourceRef.namespace !== name) {
        throw Error('Local Flux scope has changed for ' + name);
      }
      const appliedCommit = revision(root.status?.lastAppliedRevision);
      const count = deployment.spec.replicas;
      const status = deployment.status;
      return {
        sourceCommit: source.spec.ref.commit,
        resourceVersion: source.metadata.resourceVersion,
        effectId: source.metadata.annotations?.['waitron.io/release-effect'] ?? null,
        appliedCommit,
        image: deployment.spec.template.spec.containers.find(container => container.name === 'account')?.image,
        ready: !!appliedCommit && ready(source) && ready(root) && revision(source.status?.artifact?.revision) === appliedCommit &&
          count > 0 && status?.observedGeneration === deployment.metadata.generation && status.replicas === count &&
          status.updatedReplicas === count && status.availableReplicas === count && status.readyReplicas === count,
      };
    },
    async pin(name, version, commit, effectId) {
      try {
        await runKube(scopes.get(name), 'patch', sourceKind, 'release', '--type=merge', '-p', JSON.stringify({
          metadata: {resourceVersion: version, annotations: {'waitron.io/release-effect': effectId}},
          spec: {ref: {commit}},
        }));
      } catch (error) {
        const refusal = patchRefusal(error.stderr ?? '');
        if (refusal) return refusal;
        throw Error('Local Kubernetes patch reply unavailable for ' + name + ' (' + (error.code ?? 'unknown') + ')');
      }
    },
  };
}

async function watchRelease(config, commit, proposeNext) {
  if (process.env.NODE_ENV === 'production' || config.watch?.enabled !== true ||
      typeof config.repository !== 'string' || !isAbsolute(config.repository)) throw Error('Local release watch is disabled');
  const binding = readPublishedRelease(config, commit);
  const executor = await releaseExecutor(config, binding);
  const {watch: local} = config;
  const {Pool} = createRequire(new URL('../packages/registration/package.json', import.meta.url))('pg');
  const [{CloudActionWorker}, {EmailOutbox}, {checkConsumerSchema}] = await Promise.all([
    import('../packages/registration/src/cloud-action-worker.ts'),
    import('../packages/registration/src/email-outbox.ts'),
    import('../deploy/local-stack/runtime.mjs'),
  ]);
  const pool = new Pool({connectionString: local.databaseUrl, connectionTimeoutMillis: 3000, statement_timeout: 10000});
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await checkConsumerSchema(pool, fileURLToPath(new URL('../', import.meta.url)));
    const cells = local.cells.map(cell => cell.name);
    const worker = new CloudActionWorker(pool, {operatorAccountId: local.operatorAccountId,
      release: {country: config.country, cells, executor, outbox: new EmailOutbox(local.email)}});
    const proposedCell = cells[proposeNext ? 1 : 0];
    let lastStatus;
    while (!controller.signal.aborted) {
      // Saving a sample can fail after its service requests ran, so keep the sampling interval on failure.
      let pauseMs = 5 * 60_000;
      try {
        await worker.sampleRelease();
        pauseMs = 1000;
        const request = await worker.proposeRelease(commit, proposedCell).catch(error => {
          console.error(error.message);
        });
        await worker.runOnce();
        const {rows: [progress]} = await pool.query(
          'SELECT progress.cell, progress.request_id, progress.hold, progress.last_sample_at, request.outcome ' +
          'FROM cloud_country_release progress LEFT JOIN cloud_action_requests request ON progress.request_id=request.id WHERE progress.country=$1', [config.country],
        );
        const status = JSON.stringify({proposedCell, proposal: request?.id ?? null, ...progress});
        if (status !== lastStatus) console.log(status);
        lastStatus = status;
      } catch (error) {
        // The next pass rereads a committed effect even when the patch reply was lost.
        console.error(error.message);
      }
      await delay(pauseMs, undefined, {signal: controller.signal}).catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, privateConfig, commit, flag, ...extra] = process.argv.slice(2);
    if (!privateConfig || !commit || extra.length || (command === 'publish' && flag !== undefined) ||
        (command === 'watch' && flag !== undefined && flag !== '--propose-next') || !['publish', 'watch'].includes(command)) {
      throw Error('Usage: country-release.mjs publish|watch <private-config> <release-sha> [--propose-next]');
    }
    const config = JSON.parse(readFileSync(privateConfig, 'utf8'));
    if (command === 'publish') console.log(JSON.stringify(publishRelease(config, commit)));
    else {
      if ((statSync(privateConfig).mode & 0o777) !== 0o600) throw Error('Use an owner-only local configuration file');
      await watchRelease(config, commit, flag === '--propose-next');
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid country release JSON' : error.message);
    process.exitCode = 1;
  }
}
