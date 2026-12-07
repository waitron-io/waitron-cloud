import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

test('Spain outside monitor checks readiness, outage timing and mail trust', () => {
  const script = fileURLToPath(new URL('../deploy/outside-monitor/check.test.py', import.meta.url));
  const result = spawnSync('python3', ['-B', script], {encoding: 'utf8', timeout: 15000});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Ran 10 tests/);
});
