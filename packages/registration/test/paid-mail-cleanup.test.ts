import assert from 'node:assert/strict';
import {syncBuiltinESMExports} from 'node:module';
import {test} from 'node:test';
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
