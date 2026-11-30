import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

export async function measureP1Check(failures, signal, check, work) {
  try {return await work();}
  catch (error) {
    signal?.throwIfAborted();
    if (!failures) throw error;
    failures.push({check, count: 1});
  }
}

// Use the observer's clock so transport and stop delays count against recovery.
export async function observeP1({probes, ready, stopped, replacement, reconcile, signal, holdMs, recordFailures = false,
  now = () => performance.now(), sleep = ms => delay(ms, undefined, {signal})}) {
  const names = ['session', 'remote', 'login', 'backup', 'signup'];
  const finalBackupAfter = holdMs === undefined ? 900_000 : holdMs - 60_000;
  const secondFreshAfter = holdMs >= 900_000 ? 450_000 : undefined;
  const freshBackups = [];
  const samples = [], states = Object.fromEntries(names.map(name => [name, {next: 0, count: 0}]));
  const failures = new Map();
  const fail = (check, error = Error(check)) => {
    if (!recordFailures) throw error;
    failures.set(check, (failures.get(check) ?? 0) + 1);
  };
  for (const name of names.filter(name => name !== 'signup')) {
    try {
      await probes[name](signal, false);
      states[name].lastSuccess = now(); states[name].baselineAt = now();
    } catch (error) {
      signal?.throwIfAborted();
      fail('p1.' + name + '_baseline', error);
    }
  }
  signal?.throwIfAborted();
  const faultAt = now();
  const sample = (name, pending, durationMs, ok) => ({
    name, startedMs: pending.at - faultAt, durationMs, ok,
    ...(pending.attempts.length && {attempts: pending.attempts.map(attempt => ({...attempt}))}),
  });
  ready();
  let stoppedAt, replacementReady = false, signalFailure, repair;
  const repairController = recordFailures && new AbortController();
  Promise.resolve().then(stopped).then(confirmedAt => {
    stoppedAt = confirmedAt ?? now();
    process.stderr.write('P1 timing observer stopped-received ' + (stoppedAt - faultAt) + '\n');
    for (const state of Object.values(states)) if (!state.recovered) state.next = 0;
  }, error => {signalFailure = error;});
  Promise.resolve().then(replacement).then(() => {replacementReady = true;}, error => {signalFailure = error;});
  const launch = name => {
    const state = states[name], at = now(), controller = new AbortController();
    const afterStop = stoppedAt !== undefined;
    const nextBackup = name === 'backup' && state.recovered;
    const secondFresh = nextBackup && secondFreshAfter !== undefined && !state.secondFreshStarted &&
      at < stoppedAt + finalBackupAfter;
    const fresh = afterStop && (!nextBackup || secondFresh || holdMs === undefined);
    if (secondFresh) state.secondFreshStarted = true;
    const pending = state.pending = {at, controller, ended: false, afterStop, fresh, attempts: []};
    (async () => probes[name](signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      fresh, attempt => pending.attempts.push(attempt)))()
      .then(result => {pending.result = result; pending.ok = true; pending.endedAt = now(); pending.ended = true;}, error => {pending.error = error; pending.endedAt = now(); pending.ended = true;});
  };
  try {
    await sleep(0);
    for (;;) {
      signal?.throwIfAborted();
      if (signalFailure) throw signalFailure;
      const at = now();
      const holdEnded = recordFailures && at >= stoppedAt + holdMs;
      if (reconcile && stoppedAt !== undefined && replacementReady && !repair && !holdEnded) {
        repair = {};
        const repairSignal = repairController ? AbortSignal.any([repairController.signal, ...[signal].filter(Boolean)]) : signal;
        Promise.resolve().then(() => reconcile(repairSignal)).then(result => {repair.result = result; repair.done = true;}, error => {
          process.stderr.write('P1 reconciliation failed ' + JSON.stringify({samples: samples.slice(-10)}) + '\n');
          if (recordFailures) {fail('p1.reconciliation', error); repair.done = true;}
          else signalFailure = error;
        });
      }
      assert.ok(at - faultAt < 2100000, 'p1.leg_timeout');
      if (stoppedAt === undefined) assert.ok(at - faultAt < 300000, 'p1.stop_timeout');
      else assert.ok(stoppedAt - faultAt <= 90000, 'p1.stop_slower_than_bound');
      for (const name of names) {
        const state = states[name], pending = state.pending;
        const deadline = name === 'backup' ? 300000 : name === 'signup' ? 90000 : 5000;
        const afterRecovery = 'p1.' + name + '_after_recovery';
        const deadlineMessage = durationMs => `${afterRecovery}: probe took ${Math.round(durationMs)} ms (limit ${deadline} ms)`;
        const recoveryTimeout = elapsed => {
          if (elapsed <= (name === 'backup' ? 300000 : 90000) || state.recoveryMissed) return;
          fail('p1.' + name + '_recovery_timeout');
          state.recoveryMissed = true;
        };
        if (pending && !pending.ended && !pending.expired && at - pending.at >= deadline) {
          pending.expired = true; pending.controller.abort();
          if (state.recovered) fail(afterRecovery, Error(deadlineMessage(at - pending.at)));
        }
        if (pending?.ended) {
          const ok = pending.ok && !pending.expired && pending.endedAt - pending.at <= deadline;
          const durationMs = (pending.endedAt ?? at) - pending.at;
          const entry = sample(name, pending, durationMs, Boolean(ok));
          samples.push(entry);
          state.pending = undefined;
          if (!ok && state.recovered && !pending.expired) {
            fail(afterRecovery, Error(durationMs > deadline ? deadlineMessage(durationMs) : afterRecovery, {cause: pending.error}));
          }
          if (ok) {
            state.longestGapMs = Math.max(state.longestGapMs ?? 0, pending.endedAt - state.lastSuccess || 0);
            state.lastSuccess = pending.endedAt;
            // Backup probes only start fresh verification once the stop is confirmed.
            if (pending.afterStop && pending.at >= stoppedAt) {
              // Use the sample's arithmetic so the offline check agrees for fractional clocks.
              const completedMs = entry.startedMs + entry.durationMs;
              if (!state.recovered) {
                recoveryTimeout(pending.endedAt - faultAt);
                state.withinMs = completedMs;
                state.result = pending.result;
                state.longestGapMs = Math.max(state.longestGapMs, pending.endedAt - (state.baselineAt ?? faultAt));
              }
              state.recovered = true; state.count++;
              if (name === 'backup') {
                if (pending.fresh && secondFreshAfter !== undefined) {
                  freshBackups.push({...pending.result, completedMs});
                }
                if (pending.at >= stoppedAt + finalBackupAfter && (holdMs === undefined || !pending.fresh)) {
                  state.finalBackup = true;
                  state.retained = pending.result?.retained === true;
                }
              }
            }
          }
          state.next = pending.at + (name === 'session' || name === 'remote' ? 5000 : name === 'login' && state.recovered ? 60000 : 15000);
        }
        if (!state.recovered && stoppedAt !== undefined) recoveryTimeout(at - faultAt);
        if (holdEnded && state.pending) {
          samples.push(sample(name, pending, at - pending.at, false));
          fail('p1.' + name + '_hold_pending');
        }
        if (holdEnded) continue;
        if ((stoppedAt === undefined && name === 'signup') || state.pending || at < state.next) continue;
        if (recordFailures && stoppedAt !== undefined && name !== 'backup' && name !== 'signup' &&
            at + deadline >= stoppedAt + holdMs) continue;
        if (name === 'signup' && state.recovered) continue;
        // Keep the final retained read after the second fresh restore.
        if (name === 'backup' && state.recovered) {
          const awaitingSecond = secondFreshAfter !== undefined && !state.secondFreshStarted;
          if (state.finalBackup || at < stoppedAt + (awaitingSecond ? secondFreshAfter : finalBackupAfter)) continue;
          if (awaitingSecond && probes.secondBackupReady) {
            assert.ok(at < stoppedAt + finalBackupAfter, 'p1.second_backup_window');
            if (!probes.secondBackupReady()) continue;
          }
        }
        launch(name);
      }
      if (holdEnded) {
        if (!states.backup.finalBackup && !states.backup.pending) fail('p1.backup_final');
        if (reconcile && !repair?.done) fail('p1.reconciliation_hold_pending');
      }
      if (holdEnded || (replacementReady && (!reconcile || repair?.done) && states.backup.finalBackup && at >= stoppedAt + (holdMs ?? 0) &&
          names.every(name => states[name].recovered && !states[name].pending))) {
        return {samples, faultAtMs: faultAt, backupsAfterStop: states.backup.count,
          ...(secondFreshAfter !== undefined && {backupProofs: {fresh: freshBackups, retained: states.backup.retained ?? false}}),
          reconciliation: reconcile ? repair?.result : 'unavailable',
          stoppedMs: stoppedAt - faultAt, offMs: at - stoppedAt,
          ...(recordFailures && {failures: [...failures].map(([check, count]) => ({check, count}))}),
          recovery: Object.fromEntries(names.map(name => {
            const {withinMs, longestGapMs, result} = states[name];
            return [name, {withinMs, longestGapMs, ...(holdMs !== undefined && {result})}];
          }))};
      }
      await sleep(1000);
    }
  } finally {
    repairController && repairController.abort();
    for (const state of Object.values(states)) state.pending?.controller.abort();
  }
}

export function p1SignupLimits(setting) {
  try {
    const limits = JSON.parse(setting || '{}');
    if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw Error();
    // Two setup requests and up to six useful probes in each of three recovery windows.
    return {requestsPerHour: 20, ...limits};
  } catch { throw Error('Invalid sign-up limits'); }
}

// Both signup endpoints and every login share the real proxy's source identity.
export function createP1Budget(now = () => performance.now(), signupRequestsPerHour = 5, {sharedSignupWindow = false} = {}) {
  const logins = [], signupAttempts = [], attempts = [];
  let stopped;
  const signups = {
    'signup-request': {attempts: [], limit: signupRequestsPerHour, windowMs: 3_600_000, reserve: Math.min(6, signupRequestsPerHour)},
    'signup-complete': {attempts: [], limit: 8, windowMs: 900_000, reserve: 2},
  };
  const recent = (rows, ms, email) => rows.filter(row => now() - row.atMs < ms && (!email || row.email === email)).length;
  const requireRoom = email => {
    assert.ok(recent(logins, 60000) <= 4, 'p1.login_budget');
    assert.ok(recent(logins, 900000, email) <= 18, 'p1.email_budget');
    for (const {attempts, limit, windowMs, reserve} of Object.values(signups)) {
      assert.ok(recent(attempts, windowMs) <= limit - reserve, 'p1.signup_budget');
    }
    if (sharedSignupWindow) assert.ok(recent(signupAttempts, 900_000) <= 6, 'p1.signup_budget');
  };
  return {
    attempt(name, email) {
      const row = {name, atMs: now(), ...(stopped !== undefined && {stopped}), status: null};
      if (name === 'login') {
        assert.ok(recent(logins, 60000) < 8, 'p1.login_budget');
        assert.ok(recent(logins, 900000, email) < 24, 'p1.email_budget');
        row.email = email;
        logins.push(row);
      } else {
        const {attempts, limit, windowMs} = signups[name];
        assert.ok(recent(attempts, windowMs) < limit, 'p1.signup_budget');
        // A request must leave enough room to send its confirmation.
        if (sharedSignupWindow) assert.ok(recent(signupAttempts, 900_000) < (name === 'signup-request' ? 7 : 8), 'p1.signup_budget');
        attempts.push(row);
        signupAttempts.push(row);
      }
      attempts.push(row);
      return status => {row.status = status;};
    },
    requireRoom,
    prepareStop(node, email) {
      requireRoom(email);
      stopped = node;
      return () => {stopped = undefined;};
    },
    attempts: () => attempts.map(row => ({...row})),
    signupDelayMs() {
      const at = now();
      const {attempts, limit, windowMs, reserve} = signups['signup-request'];
      const limiting = attempts.at(-(limit - reserve + 1));
      const shared = sharedSignupWindow ? signupAttempts.at(-7) : undefined;
      return Math.max(0, limiting ? limiting.atMs + windowMs - at : 0, shared ? shared.atMs + 900_000 - at : 0);
    },
  };
}


export function readP1Signals(input) {
  const stop = Promise.withResolvers(), replacement = Promise.withResolvers();
  // A signal can fail before the observer starts awaiting it during baseline.
  stop.promise.catch(() => {}); replacement.promise.catch(() => {});
  let buffer = '', stopped = false, replaced = false;
  const fail = () => {const error = Error('p1.signal_closed'); stop.reject(error); replacement.reject(error);};
  const data = part => {
    buffer += part;
    if (buffer.length > 128) return fail();
    while (buffer.includes('\n')) {
      const end = buffer.indexOf('\n'), line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (line === 'P1_STOPPED' && !stopped) {stopped = true; stop.resolve();}
      else if (line === 'P1_REPLACEMENT_READY' && stopped && !replaced) {replaced = true; replacement.resolve();}
      else fail();
    }
  };
  const end = () => {if (!replaced) fail();};
  input.on('data', data); input.once('end', end); input.once('error', fail);
  return {stopped: stop.promise, replacement: replacement.promise,
    close() {input.off('data', data); input.off('end', end); input.off('error', fail); input.pause();}};
}

export async function untilRemote(probe, ms, signal, stage) {
  const end = performance.now() + ms;
  const limit = AbortSignal.any([AbortSignal.timeout(Math.ceil(ms)), ...[signal].filter(Boolean)]);
  let last;
  while (!limit.aborted) {
    try {
      const result = await probe(limit);
      if (result && performance.now() < end) return result;
    } catch (error) {
      // A command aborted by the deadline tells us nothing new about the last probe.
      if (!limit.aborted || last === undefined) last = error;
    }
    await delay(250, undefined, {signal: limit}).catch(() => {});
  }
  signal?.throwIfAborted();
  throw Error('remote.' + stage, {cause: last});
}
