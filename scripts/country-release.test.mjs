import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('./country-release.mjs', import.meta.url));
const image = 'registry.example.test/account@sha256:' + 'b'.repeat(64);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'country-release-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const remote = join(root, 'remote.git');
  const checkout = join(root, 'checkout');
  function git(cwd, ...args) {
    return execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  }
  git(root, 'init', '--bare', remote);
  git(root, 'init', '-b', 'reviewed', checkout);
  git(checkout, 'config', 'user.name', 'Release Test');
  git(checkout, 'config', 'user.email', 'release@example.test');
  function release({deploymentImage = image, kustomization = {}, push = true} = {}) {
    mkdirSync(join(checkout, 'account'), {recursive: true});
    writeFileSync(join(checkout, 'release.json'), JSON.stringify({sourceCommit: 'a'.repeat(40), image}));
    writeFileSync(join(checkout, 'account/kustomization.yaml'), JSON.stringify({
      apiVersion: 'kustomize.config.k8s.io/v1beta1', kind: 'Kustomization',
      resources: ['deployment.json'], ...kustomization,
    }));
    writeFileSync(join(checkout, 'account/deployment.json'), JSON.stringify({
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: {name: 'account'},
      spec: {template: {spec: {containers: [{name: 'account', image: deploymentImage}]}}},
    }));
    git(checkout, 'add', '.');
    git(checkout, 'commit', '--allow-empty', '-sm', 'Reviewed account release');
    if (push) git(checkout, 'push', remote, 'reviewed');
    return git(checkout, 'rev-parse', 'HEAD');
  }
  const config = join(root, 'publish.json');
  writeFileSync(config, JSON.stringify({country: 'es', repository: remote, releaseBranch: 'reviewed'}));
  const publish = (commit, env = process.env) => spawnSync(process.execPath, [cli, 'publish', config, commit], {
    encoding: 'utf8', env, timeout: 10000,
  });
  const countryRef = 'refs/heads/deploy-requests/es';
  return {root, release, publish, request: commit => git(root, '--git-dir', remote, 'show', countryRef + ':' + commit + '.json'),
    count: () => git(root, '--git-dir', remote, 'rev-list', '--count', countryRef),
    message: () => git(root, '--git-dir', remote, 'log', '-1', '--format=%B', countryRef),
    heads: () => git(root, '--git-dir', remote, 'for-each-ref', '--format=%(refname)', 'refs/heads')};
}

test('publishes the reviewed digest on the fixed country branch once', t => {
  const repo = fixture(t);
  const commit = repo.release();
  const first = repo.publish(commit);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(repo.request(commit)), {releaseCommit: commit, sourceCommit: 'a'.repeat(40), image});
  assert.equal(repo.publish(commit).status, 0);
  assert.equal(repo.count(), '1');
  assert.match(repo.message(), /Signed-off-by: Waitron Cloud release <release@waitron.io>/);
  const next = repo.release();
  assert.equal(repo.publish(next).status, 0);
  assert.equal(repo.count(), '2');
  assert.equal(JSON.parse(repo.request(commit)).releaseCommit, commit);
  assert.equal(JSON.parse(repo.request(next)).releaseCommit, next);
  assert.equal(repo.heads(), 'refs/heads/deploy-requests/es\nrefs/heads/reviewed');
});

test('refuses a digest mismatch and a Kustomize image override', t => {
  const repo = fixture(t);
  const mismatch = repo.release({deploymentImage: image.replace(/b$/, 'c')});
  const override = repo.release({kustomization: {images: [{name: 'account', newTag: 'unreviewed'}]}});
  assert.match(repo.publish(mismatch).stderr, /image mismatch/);
  assert.match(repo.publish(override).stderr, /Kustomization/);
  assert.equal(repo.heads(), 'refs/heads/reviewed');
});

test('refuses a commit outside the reviewed release branch', t => {
  const repo = fixture(t);
  repo.release();
  const unreviewed = repo.release({push: false});
  assert.match(repo.publish(unreviewed).stderr, /reviewed branch/);
  assert.equal(repo.heads(), 'refs/heads/reviewed');
});

test('reports success when the push reply is lost after the branch advanced', t => {
  const repo = fixture(t);
  const commit = repo.release();
  const git = execFileSync('which', ['git'], {encoding: 'utf8'}).trim();
  writeFileSync(join(repo.root, 'git'), '#!/bin/sh\nif [ "$1" = push ]; then\n  "$COUNTRY_TEST_GIT" "$@" || exit $?\n  exit 1\nfi\nexec "$COUNTRY_TEST_GIT" "$@"\n', {mode: 0o700});
  const result = repo.publish(commit, {...process.env, COUNTRY_TEST_GIT: git, PATH: repo.root + ':' + process.env.PATH});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(repo.count(), '1');
  assert.equal(JSON.parse(repo.request(commit)).releaseCommit, commit);
});
