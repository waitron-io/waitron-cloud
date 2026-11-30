import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderDeployment } from './render.mjs';

const infrastructure = { version: 1, scope: 'country', country: 'es', cells: { 'es-01': {} } };
const runtime = `registry.example.test/waitron-cloud/runtime@sha256:${'a'.repeat(64)}`;
const verifier = `registry.example.test/waitron-cloud/backup-verifier@sha256:${'b'.repeat(64)}`;
const release = { version: 1, images: {
  api: runtime, portal: runtime, 'registration-worker': runtime, 'backup-worker': runtime,
  'backup-verifier': verifier, 'remote-gateway': runtime, 'remote-reconciler': runtime, 'monitor-worker': runtime,
} };

test('the Spain handoff yields a stable file with all pinned release images', () => {
  const result = renderDeployment(infrastructure, release);
  const reordered = Object.fromEntries(Object.entries(release.images).reverse());
  assert.deepEqual(result, renderDeployment(infrastructure, { ...release, images: reordered }));
  assert.deepEqual(result.files.map(file => file.path), ['release.json']);
  assert.deepEqual(JSON.parse(result.files[0].contents), release);
  assert.match(result.treeDigest, /^[a-f0-9]{64}$/);
  const changed = { ...release, images: { ...release.images, 'backup-verifier': runtime } };
  assert.notEqual(renderDeployment(infrastructure, changed).treeDigest, result.treeDigest);
});

test('the renderer refuses non-Spain and unselected handoffs', () => {
  for (const change of [
    { version: 2 }, { scope: 'global' }, { country: 'de' },
    { cells: { 'es-02': {} } }, { cells: { 'es-01': {}, 'es-02': {} } },
  ]) {
    assert.throws(() => renderDeployment({ ...infrastructure, ...change }, release), /es-01 infrastructure/);
  }
});

test('the renderer refuses a release without an exact pinned image map', () => {
  const { 'backup-verifier': omitted, ...incomplete } = release.images;
  for (const images of [
    incomplete, { ...incomplete, replacement: omitted },
    { ...release.images, 'backup-verifier': [verifier] },
    { ...release.images, 'backup-verifier': verifier.replace('registry.example.test/', '') },
    { ...release.images, 'backup-verifier': verifier.replace('registry.example.test', 'localhost:5000') },
    { ...release.images, 'backup-verifier': verifier.replace('registry.example.test', 'reg-.example-') },
    { ...release.images, 'backup-verifier': 'registry.example.test/waitron-cloud/verifier:latest' },
    { ...release.images, 'backup-verifier': verifier.replace('/backup-verifier', '//backup-verifier') },
    { ...release.images, portal: verifier },
  ]) {
    assert.throws(() => renderDeployment(infrastructure, { version: 1, images }), /Invalid release images/);
  }
  assert.throws(() => renderDeployment(infrastructure, { ...release, version: 2 }), /Invalid release images/);
  assert.throws(() => renderDeployment(infrastructure, { ...release, config: 'unexpected' }), /Invalid release images/);
});
