import type {Pool} from 'pg';
import {HistoryCleanup, parseHistoryCleanupPolicy} from './history-cleanup.ts';
import {runWorkerLoop} from './worker-loop.ts';

const dayMs = 24 * 60 * 60 * 1000;

export function runPaidMailCleanup(
  signal: AbortSignal,
  pass: (signal: AbortSignal) => Promise<void>,
  onError: () => void,
): Promise<void> {
  return runWorkerLoop({
    signal, concurrency: 1, scheduleIntervalMs: dayMs, pollIntervalMs: dayMs, onError,
    async runOnce(currentSignal) {
      if (!currentSignal.aborted) await pass(currentSignal);
      return false;
    },
  });
}

export async function cleanPaidMailHistory(pool: Pool, signal: AbortSignal, onNoProgress: () => void) {
  // The cleanup store validates cutoffs against the database clock.
  const {rows} = await pool.query<{now: Date}>('SELECT clock_timestamp() AS now');
  const now = rows[0]!.now;
  const policy = parseHistoryCleanupPolicy({cutoffs: {paidRelayDeliveries: now.toISOString()}, chunkSize: 100});
  const cleanup = new HistoryCleanup(pool);
  while (!signal.aborted) {
    const {categories} = await cleanup.run(policy, {apply: true});
    const result = categories.paidRelayDeliveries!;
    if (!result.hasMore) return;
    if (result.deleted === 0) {
      onNoProgress();
      return;
    }
  }
}
