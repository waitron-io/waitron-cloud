import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {receiptFixtureWorkspace, copyReceiptFixtureInput} from './ci-dependency-fixture.mjs';
import {createPlan, selectPlan} from './ci-plan.mjs';
function defaultPlan(base, head, packages, git) {
  const testFilesByPackage = Object.fromEntries(packages.map(pkg => [pkg.name,
    (pkg.sources ?? []).map(source => source.path).filter(path => path.startsWith(`${pkg.directory}/test/`) && path.endsWith('.test.ts'))]));
  return selectPlan({base, head}, {revision: head, packages, testFilesByPackage}, git);
}

import {receiptPlan} from './ci-receipts.mjs';
import {receiptSuites} from './ci-scope.mjs';
import {readGitBlobs} from './ci-package-revisions.mjs';

const suite = 'test:backup-capacity';
const inputs = [
  '.dockerignore',
  '.env.example',
  '.gitignore',
  'apps/portal/package.json',
  'compose.yaml',
  'packages/account-http/package.json',
  'packages/fiscal-allocation/package.json',
  'packages/identity/package.json',
  'packages/operations/package.json',
  'packages/registration/package.json',
  'packages/remote-access/package.json',
  'packages/ui-smoke/package.json',

  '.github/workflows/ci.yml', '.npmrc', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json',
  'packages/backups/package.json', 'packages/backups/src/storage.ts', 'packages/backups/src/object-transfer.ts',
  'scripts/backup-capacity-fixture.mjs', 'scripts/backup-capacity-fixture.test.mjs',
  'scripts/verify-backup-transfer-receipt.mjs', 'scripts/verify-backup-transfer-receipt.test.mjs',
  'scripts/verify-backup-capacity-receipt.mjs', 'scripts/verify-backup-capacity-receipt.test.mjs',
  'scripts/ci-run-receipts.mjs',
  'scripts/ci-package-groups.mjs', 'scripts/ci-run-package-group.mjs',
  'scripts/ci-scope.mjs',
];
const workspace = receiptFixtureWorkspace();
const expected = receiptSuites.filter(name => name !== suite);
function fixture(run, alter = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'cloud-capacity-inputs-'));
  // Disposable repositories must not start detached Git maintenance.
  const git = (...args) => execFileSync('git', ['-c', 'maintenance.auto=false', ...args], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  // Use the planner's batch protocol so source discovery does not spawn once per file.
  git.readBlobs = ids => readGitBlobs(ids, input => execFileSync('git', ['-c', 'maintenance.auto=false', 'cat-file', '--batch'],
    {cwd: root, input, timeout: 30_000, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe']}));
  try {
    git('init', '-q');
    git('config', 'user.name', 'CI test'); git('config', 'user.email', 'ci@example.test');
    for (const path of inputs) {
      mkdirSync(dirname(join(root, path)), {recursive: true});
      copyReceiptFixtureInput(path, join(root, path));
    }
    alter(root);
    git('add', '-f', '.'); git('commit', '-s', '-qm', 'Seed capacity inputs');
    const base = git('rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'packages/registration/src'), {recursive: true});
    writeFileSync(join(root, 'packages/registration/src/capacity-control.ts'), 'export const capacityControl = true;\n');
    git('add', '-f', '.'); git('commit', '-s', '-qm', 'Change unrelated package');
    const head = git('rev-parse', 'HEAD').trim();
    const select = (old = base, next = head, execute = git, scope = {full: false}) => receiptPlan(receiptSuites, scope, old, next, execute);
    const commit = () => {git('add', '-f', '.'); git('commit', '-s', '-qm', 'Change audited input'); return git('rev-parse', 'HEAD').trim();};
    run({root, git, base, head, select, commit});
  } finally { rmSync(root, {recursive: true, force: true}); }
}

test('unrelated package changes omit capacity while retaining packages, types and other receipts', () => {
  fixture(({git, base, head, select}) => {
    assert.deepEqual(select().receipts, expected);
    const plan = createPlan({pull_request: {base: {sha: base}, head: {sha: head}}}, {}, workspace, git, () => {throw Error('No reuse');});
    assert.deepEqual(plan.receipts, expected);
    assert.equal(plan.packages.length, 9);
    assert.ok(plan.packages.every(row => row.package === '@waitron-cloud/registration'));
    const pushPlan = defaultPlan(base, head, workspace, git);
    assert.equal(pushPlan.packages.length, 33);
    assert.deepEqual([...new Set(pushPlan.packages.map(row => row.package))], ["@waitron-cloud/account-http", "@waitron-cloud/backups", "@waitron-cloud/fiscal-allocation", "@waitron-cloud/operations", "@waitron-cloud/portal", "@waitron-cloud/registration", "@waitron-cloud/remote-access", "@waitron-cloud/ui-smoke"]);
    assert.equal(plan.typecheck, true);
    assert.match(plan.reason, /omitted capacity receipt.*both revisions/i);
    assert.doesNotMatch(plan.reason, /Unverified package revisions:/);
  });
});

test('every changed or removed capacity input in either revision retains capacity', () => {
  for (const path of inputs) {
    fixture(({root, base, select, commit}) => {
      writeFileSync(join(root, path), '// Changed input\n');
      assert.deepEqual(select(base, commit()).receipts, receiptSuites, path);
    });
    fixture(({root, base, select, commit}) => {
      rmSync(join(root, path));
      assert.deepEqual(select(base, commit()).receipts, receiptSuites, path);
    });
    fixture(({root, base, select, commit}) => {
      copyReceiptFixtureInput(path, join(root, path));
      assert.deepEqual(select(base, commit()).receipts, receiptSuites, path);
    }, root => writeFileSync(join(root, path), '// Unaudited base input\n'));
  }
});

test('linked and executable capacity inputs invalidate otherwise identical contents', () => {
  for (const path of inputs) {
    fixture(({select}) => assert.deepEqual(select().receipts, receiptSuites, path), root => chmodSync(join(root, path), 0o755));
    fixture(({select}) => assert.deepEqual(select().receipts, receiptSuites, path), root => {
      const target = join(root, path); rmSync(target); symlinkSync('unaudited-target', target);
    });
  }
});

test('unknown, full and incomplete evidence cannot omit capacity', () => {
  fixture(({git, base, head, select}) => {
    for (const [old, next] of [['', head], [base, ''], ['HEAD', head], [base, 'HEAD']]) {
      assert.deepEqual(select(old, next).receipts, receiptSuites);
    }
    assert.deepEqual(select(base, head, git, {full: true}).receipts, receiptSuites);
    for (const execute of [
      (...args) => {if (args[0] === 'ls-tree') throw Error('Missing tree'); return git(...args);},
      (...args) => args[0] === 'ls-tree' ? git(...args).slice(0, -1) : git(...args),
      (...args) => args[0] === 'ls-tree' ? git(...args) + 'unfinished' : git(...args),
    ]) assert.deepEqual(select(base, head, execute).receipts, receiptSuites);
  });
});

test('backup storage changes keep capacity in the actual PR plan', () => {
  fixture(({root, git, base, commit}) => {
    writeFileSync(join(root, 'packages/backups/src/storage.ts'), '// Changed TLS client\n');
    const head = commit();
    const plan = createPlan({pull_request: {base: {sha: base}, head: {sha: head}}}, {}, workspace, git, () => {});
    assert.ok(plan.receipts.includes(suite));
    assert.ok(plan.packages.some(row => row.package === '@waitron-cloud/backups'));
  });
});

test('new install hooks and changed sibling install manifests retain capacity', () => {
  fixture(({root, base, select, commit}) => {
    writeFileSync(join(root, '.pnpmfile.cjs'), 'module.exports = {hooks: {}};\n');
    assert.deepEqual(select(base, commit()).receipts, receiptSuites);
  });
  fixture(({root, base, select, commit}) => {
    mkdirSync(join(root, 'packages/install-fixture'), {recursive: true});
    writeFileSync(join(root, 'packages/install-fixture/package.json'), '{"name":"install-fixture","scripts":{"postinstall":"node setup.mjs"}}\n');
    assert.deepEqual(select(base, commit()).receipts, receiptSuites);
  });
});

for (const [name, path, value] of [
  ['nested module manifests', 'packages/backups/src/package.json', '{"type":"commonjs"}\n'],
  ['tracked dependency overrides', 'packages/backups/src/node_modules/@aws-sdk/client-s3/index.js', 'module.exports = {};\n'],
]) test(`${name} in either revision retain capacity`, () => {
  const change = root => {
    mkdirSync(dirname(join(root, path)), {recursive: true});
    writeFileSync(join(root, path), value);
  };
  fixture(({root, base, select, commit}) => {
    change(root);
    assert.deepEqual(select(base, commit()).receipts, receiptSuites);
  });
  fixture(({root, base, select, commit}) => {
    rmSync(join(root, path));
    assert.deepEqual(select(base, commit()).receipts, receiptSuites);
  }, change);
});


test('package checkout attributes in either revision retain capacity', () => {
  fixture(({root, git, base, head, select}) => {
    const path = 'packages/backups/.gitattributes';
    writeFileSync(join(root, path), 'src/storage.ts working-tree-encoding=UTF-16LE\n');
    git('add', path); git('commit', '-s', '-qm', 'Change backup checkout encoding');
    const changed = git('rev-parse', 'HEAD').trim();
    assert.deepEqual(select(base, changed).receipts, receiptSuites);
    assert.deepEqual(select(changed, head).receipts, receiptSuites);
  });
});
