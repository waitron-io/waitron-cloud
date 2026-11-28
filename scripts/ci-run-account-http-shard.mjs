import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {measuredShards} from './ci-measured-shards.mjs';

const shard = Number(process.argv[2]);
assert.ok(Number.isSafeInteger(shard) && shard >= 1 && shard <= 4, 'Invalid account HTTP shard');

const durations = JSON.parse(readFileSync(new URL('./ci-account-http-durations.json', import.meta.url), 'utf8'));
const directory = new URL('../packages/account-http/', import.meta.url);
const files = readdirSync(new URL('test/', directory))
  .filter(file => !file.startsWith('.') && file.endsWith('.test.ts'));
const selected = measuredShards(files, durations, 4, 'account HTTP')[shard - 1];
assert.ok(selected.length > 0, 'Empty account HTTP shard');

process.chdir(fileURLToPath(directory));
process.execve(process.execPath, [process.execPath, '--test',
  '--test-reporter=tap', '--test-reporter-destination=stdout',
  '--test-reporter=../../scripts/ci-required-cases.mjs', '--test-reporter-destination=stdout',
  '--test-timeout=30000', ...selected.map(file => `test/${file}`)], process.env);
