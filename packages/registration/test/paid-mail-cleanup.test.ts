import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {runPaidMailCleanup} from '../src/paid-mail-cleanup.ts';

test('paid mail cleanup runs at startup and again after 24 hours', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  syncBuiltinESMExports();
  const stop = new AbortController();
  const turn = () => new Promise(resolve => setImmediate(resolve));
  let passes = 0;
  const running = runPaidMailCleanup(stop.signal, async () => { passes++; }, assert.fail);
  try {
    await turn();
    assert.equal(passes, 1);
    t.mock.timers.tick(86_399_999);
    await turn();
    assert.equal(passes, 1);
    t.mock.timers.tick(1);
    await turn();
    assert.equal(passes, 2);
  } finally {
    stop.abort();
    try { await running; }
    finally { t.mock.timers.reset(); syncBuiltinESMExports(); }
  }
});

test('the country cleanup command stops when an established database connection goes silent', async t => {
  const server = createServer(socket => {
    socket.once('data', () => {
      socket.once('data', () => execution.child.kill('SIGTERM'));
      // Complete PostgreSQL startup, then leave the first query unanswered.
      socket.write(Buffer.from('5200000008000000005a0000000549', 'hex'));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const execution = promisify(execFile)(process.execPath, ['src/paid-mail-cleanup-cli.ts'], {
    cwd: new URL('..', import.meta.url),
    env: {DATABASE_URL: `postgresql://test@127.0.0.1:${address.port}/test`},
    timeout: 9000, killSignal: 'SIGKILL',
  });
  const {stderr} = await execution;
  assert.equal(stderr, 'Paid mail history cleanup failed\n');
});
