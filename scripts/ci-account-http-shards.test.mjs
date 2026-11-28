import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {measuredShards} from './ci-measured-shards.mjs';

const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const runner = 'ci-run-account-http-shard.mjs';
const durations = 'ci-account-http-durations.json';
const directory = 'packages/account-http/test';
const env = {...process.env};
delete env.NODE_TEST_CONTEXT;

function withCheckout(run) {
  const root = mkdtempSync(join(tmpdir(), 'cloud-account-http-shards-'));
  try {
    mkdirSync(join(root, directory), {recursive: true});
    mkdirSync(join(root, 'scripts'));
    for (const file of [runner, durations, 'ci-measured-shards.mjs', 'ci-required-cases.mjs']) {
      copyFileSync(new URL(file, import.meta.url), join(root, 'scripts', file));
    }
    writeFileSync(join(root, 'package.json'), '{"type":"module"}\n');
    writeFileSync(join(root, 'scripts/ci-required-cases.json'), '{}\n');
    // Replace disposable services while preserving the workflow's Node command and working directory.
    writeFileSync(join(root, 'scripts/test-postgres.mjs'), `import assert from 'node:assert/strict';
assert.deepEqual(process.argv.slice(2, 8), ['exec', 'pnpm', '--filter', '@waitron-cloud/account-http', 'exec', 'node']);
process.chdir('packages/account-http');
process.execve(process.execPath, [process.execPath, ...process.argv.slice(8)], process.env);
`);
    run(root);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

test('the four account HTTP CI jobs balance measured work and each file runs once', () => {
  const command = workflow.match(/- if: matrix\.package == '@waitron-cloud\/account-http' && matrix\.shards == 4\n\s+run: ([^\n]+)/)?.[1];
  assert.ok(command, 'Workflow must run the measured account HTTP jobs');
  const files = readdirSync(new URL(`../${directory}`, import.meta.url))
    .filter(file => !file.startsWith('.') && file.endsWith('.test.ts')).concat('zz-future-account.test.ts').sort();
  const weights = JSON.parse(readFileSync(new URL(durations, import.meta.url), 'utf8'));
  withCheckout(root => {
    for (const file of files) {
      writeFileSync(join(root, directory, file), `import assert from 'node:assert/strict';
import test from 'node:test';
test(${JSON.stringify(file)}, () => assert.ok(process.execArgv.includes('--test-timeout=30000')));
`);
    }
    writeFileSync(join(root, directory, '.hidden.test.ts'), "throw Error('HIDDEN_TEST_RAN');\n");
    const groups = [1, 2, 3, 4].map(shard => {
      const line = command.replaceAll('${{ matrix.package }}', '@waitron-cloud/account-http')
        .replaceAll('${{ matrix.shard }}', String(shard));
      const result = spawnSync('sh', ['-c', line], {cwd: root, env, encoding: 'utf8', timeout: 30_000});
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /^# Required cases: 0 passed$/m);
      return [...result.stdout.matchAll(/^ok \d+ - (.+)$/gm)].map(match => match[1]);
    });
    assert.deepEqual(groups.flat().sort(), files);
    const expected = measuredShards(files, weights, 4, 'account HTTP').map(group => group.sort());
    assert.deepEqual(groups.map(group => group.sort()), expected, 'Jobs must use the measured allocation');
  });
});

test('measured packing puts each next file in the lightest of four groups', () => {
  const weights = {'a.test.ts': 10, 'b.test.ts': 8, 'c.test.ts': 6, 'd.test.ts': 4, 'e.test.ts': 4, 'f.test.ts': 2};
  assert.deepEqual(measuredShards(Object.keys(weights), weights, 4, 'account HTTP'), [
    ['a.test.ts'],
    ['b.test.ts'],
    ['c.test.ts', 'f.test.ts'],
    ['d.test.ts', 'e.test.ts'],
  ]);
});

test('the account HTTP runner refuses invalid and empty groups', () => {
  withCheckout(root => {
    for (const [shard, error] of [['5', /Invalid account HTTP shard/], ['1', /Empty account HTTP shard/]]) {
      const result = spawnSync(process.execPath, [`scripts/${runner}`, shard], {cwd: root, env, encoding: 'utf8', timeout: 10_000});
      assert.equal(result.status, 1);
      assert.match(result.stderr, error);
    }
  });
});
