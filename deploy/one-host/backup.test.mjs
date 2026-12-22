import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {privateObservationDumpArgs} from '../../scripts/database-backup-policy.mjs';

const script = fileURLToPath(new URL('./backup/backup.sh', import.meta.url));
// The script finds PostgreSQL by its Compose labels, which the shared test container does not carry.
const name = `waitron-cloud-backup-test-${randomUUID()}`;
const settings = {
  BACKUP_COMPOSE_PROJECT: name,
  BACKUP_MADRID_BUCKET: 'sample-madrid-bucket',
  BACKUP_MADRID_KEY: 'arn:aws:kms:eu-south-2:000000000000:key/sample-madrid',
  BACKUP_PARIS_BUCKET: 'sample-paris-bucket',
  BACKUP_PARIS_KEY: 'arn:aws:kms:eu-west-3:000000000000:key/sample-paris',
};
const docker = (args, input) => execFileSync('docker', args, {input, timeout: 60_000, stdio: ['pipe', 'pipe', 'pipe']});
const sql = (database, query) => docker(['exec', name, 'psql', '-U', 'cloud', '-d', database, '-v', 'ON_ERROR_STOP=1', '-Atqc', query]).toString().trim();
const realDocker = execFileSync('/bin/sh', ['-c', 'command -v docker'], {encoding: 'utf8'}).trim();
const root = mkdtempSync(join(tmpdir(), 'cloud-backup-test-'));
const bin = join(root, 'bin');

const standIns = {
  aws: `#!${process.execPath}
const fs = require('node:fs'), crypto = require('node:crypto');
const args = process.argv.slice(2), {CALLS, FAULT} = process.env;
const value = option => args[args.indexOf(option) + 1];
const region = value('--region'), upload = args[1] === 'put-object';
const body = upload && fs.readFileSync(value('--body'));
if (upload) fs.writeFileSync(CALLS + '/' + region, body);
fs.appendFileSync(CALLS + '/aws', JSON.stringify(args) + '\\n');
if (FAULT === 'refused ' + region) {
  console.error('An error occurred (AccessDenied) when calling the PutObject operation: ' + value('--bucket') + ' ' + value('--ssekms-key-id'));
  process.exit(254);
}
if (upload) console.log(['aws:kms', FAULT === 'other key ' + region ? 'arn:other' : value('--ssekms-key-id'),
  FAULT === 'other bytes ' + region ? 'b3RoZXI=' : crypto.createHash('sha256').update(body).digest('base64')].join('\\t'));
`,
  docker: `#!${process.execPath}
const fs = require('node:fs'), {spawnSync} = require('node:child_process');
const args = process.argv.slice(2), {CALLS, FAULT} = process.env, dump = args.includes('pg_dump');
if (dump) fs.writeFileSync(CALLS + '/dump', JSON.stringify(args));
const run = spawnSync(${JSON.stringify(realDocker)}, args, {stdio: ['inherit', dump ? 'pipe' : 'inherit', 'inherit'], maxBuffer: 2 ** 26});
if (dump) fs.writeSync(1, FAULT === 'cut dump' ? run.stdout.subarray(0, run.stdout.length / 2) : run.stdout);
process.exit(dump && FAULT === 'failed dump' ? 1 : run.status);
`,
  // Exactly the margin, so only the allowance for the database's own size makes it short.
  df: `#!/bin/sh
[ "$FAULT" = 'little space' ] || exec /bin/df "$@"
printf 'Filesystem 1024-blocks Used Available Capacity Mounted\\nsample 9 9 1048576 9%% /\\n'
`,
  rm: `#!/bin/sh
for last; do :; done
case "$FAULT $last" in 'stuck dump '*.dump) echo 'rm: refused' >&2; exit 1;; esac
exec /bin/rm "$@"
`,
};

before(async () => {
  mkdirSync(bin);
  for (const [command, source] of Object.entries(standIns)) writeFileSync(join(bin, command), source, {mode: 0o755});
  docker(['run', '--detach', '--name', name, '--label', `com.docker.compose.project=${name}`, '--label', 'com.docker.compose.service=postgres',
    '--health-cmd', 'pg_isready -h 127.0.0.1 -U cloud -d cloud', '--health-interval', '1s', '--health-retries', '60',
    '--env', 'POSTGRES_USER=cloud', '--env', 'POSTGRES_DB=cloud', '--env', `POSTGRES_PASSWORD=${randomUUID()}`, 'postgres:18-alpine']);
  for (let attempt = 0; docker(['inspect', '--format', '{{.State.Health.Status}}', name]).toString().trim() !== 'healthy'; attempt++) {
    assert.ok(attempt < 60, 'PostgreSQL did not become ready');
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  sql('cloud', `CREATE TABLE kept AS SELECT n, md5(n::text) AS word FROM generate_series(1, 20000) n;
    CREATE TABLE remote_forward_observations AS SELECT 'private cause' AS cause;`);
});
after(() => {
  try {docker(['rm', '--force', '--volumes', name]);} finally {rmSync(root, {recursive: true});}
});

const madrid = 'eu-south-2 put-object', paris = 'eu-west-3 put-object', metric = 'eu-west-3 put-metric-data';
const cases = [
  {title: 'a good run stores the same copy twice, then reports it', calls: [madrid, paris, metric]},
  {title: 'a run after a cut-off one clears the leftovers', leftovers: true, calls: [madrid, paris, metric]},
  {title: 'a dump cut in half', fault: 'cut dump', says: /cannot be read back/},
  {title: 'a dump that fails after writing its data', fault: 'failed dump', says: /dump failed/},
  {title: 'too little space', fault: 'little space', says: /not enough free disk space/},
  {title: 'Madrid refused', fault: 'refused eu-south-2', calls: [madrid], says: /Madrid upload failed \(AccessDenied\)/},
  {title: 'Paris refused', fault: 'refused eu-west-3', calls: [madrid, paris], says: /Paris upload failed \(AccessDenied\)/},
  {title: 'Paris names another key', fault: 'other key eu-west-3', calls: [madrid, paris], says: /Paris reply does not match/},
  {title: 'Paris names another checksum', fault: 'other bytes eu-west-3', calls: [madrid, paris], says: /Paris reply does not match/},
  {title: 'a local dump that cannot be deleted', fault: 'stuck dump', calls: [madrid, paris], says: /local copy could not be deleted/},
  ...Object.keys(settings).map(key => ({title: `an empty ${key}`, empty: key, says: new RegExp(key)})),
];
for (const {title, fault = '', leftovers, empty, calls = [], says} of cases) {
  test(`one-host backup: ${title}`, () => {
    const scratch = mkdtempSync(join(root, 'run-')), state = join(scratch, 'state');
    mkdirSync(state);
    if (leftovers) {
      mkdirSync(join(state, 'work'));
      writeFileSync(join(state, 'work', 'old.dump'), 'cut off');
    }
    const run = spawnSync('bash', [script], {encoding: 'utf8', timeout: 90_000, env: {
      PATH: bin + delimiter + process.env.PATH, HOME: scratch, DOCKER_HOST: process.env.DOCKER_HOST ?? docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).toString().trim(),
      ...settings, ...(empty && {[empty]: ''}), STATE_DIRECTORY: state, CALLS: scratch, FAULT: fault}});
    assert.ifError(run.error);
    const output = run.stdout + run.stderr;
    assert.equal(run.status === 0, !says, output);
    if (says) assert.match(output, says);
    for (const value of Object.values(settings)) assert.ok(!output.includes(value), output);
    const log = join(scratch, 'aws');
    const sent = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
    const option = (args, key) => args[args.indexOf(key) + 1];
    assert.deepEqual(sent.map(args => `${option(args, '--region')} ${args[1]}`), calls);
    assert.deepEqual(readdirSync(state), []);
    if (says) return;

    const copies = ['eu-south-2', 'eu-west-3'].map(region => readFileSync(join(scratch, region)));
    assert.deepEqual(copies[0], copies[1]);
    const digest = createHash('sha256').update(copies[0]).digest('base64');
    assert.deepEqual(sent.slice(0, 2).map(args => ['--bucket', '--ssekms-key-id', '--server-side-encryption', '--checksum-sha256', '--if-none-match'].map(key => option(args, key))),
      ['MADRID', 'PARIS'].map(place => [settings[`BACKUP_${place}_BUCKET`], settings[`BACKUP_${place}_KEY`], 'aws:kms', digest, '*']));
    assert.match(option(sent[0], '--key'), /^cloud-\d{8}T\d{6}Z\.dump$/);
    assert.equal(option(sent[1], '--key'), option(sent[0], '--key'));
    assert.deepEqual(sent[2].slice(-6), ['--namespace', 'Waitron/CloudBackup', '--metric-name', 'BackupDone', '--value', '1']);
    const dumped = JSON.parse(readFileSync(join(scratch, 'dump'), 'utf8'));
    assert.deepEqual(dumped.slice(dumped.indexOf('pg_dump')), ['pg_dump', '-U', 'cloud', '-d', 'cloud', '-Fc', ...privateObservationDumpArgs]);
    const restored = `restored_${randomUUID().replaceAll('-', '')}`;
    docker(['exec', name, 'createdb', '-U', 'cloud', restored]);
    docker(['exec', '-i', name, 'pg_restore', '-U', 'cloud', '-d', restored, '--exit-on-error'], copies[1]);
    assert.equal(sql(restored, 'SELECT (SELECT count(*) FROM kept), (SELECT count(*) FROM remote_forward_observations)'), '20000|0');
  });
}
