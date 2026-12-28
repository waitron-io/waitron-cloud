import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import type {ApiResult} from '../src/api.ts';
import {BackupController} from '../src/backup-controller.ts';
import {deletionOutcome} from '../src/backup-delete.ts';
import type {BackupPage, BackupPointView} from '../src/backup-types.ts';

const venue = '20000000-0000-4000-8000-000000000001', other = '20000000-0000-4000-8000-000000000002';
const point = (n: number, extra: Partial<BackupPointView> = {}): BackupPointView => ({
  id: `${String(n + 10).padStart(8, '0')}-1111-4111-8111-111111111111`, capturedAt: new Date(Date.UTC(2026, 11, 25 - n, 2, 50)).toISOString(),
  expiresAt: '2099-01-01T00:00:00.000Z', verification: 'verified', retention: 'daily', protection: null, ...extra});
const points = (count: number) => Array.from({length: count}, (_, n) => point(n));
const id = (n: number) => point(n).id;
const trial = {practiceUntil: '2027-01-12T09:15:00.000Z'};
const answer = (list: BackupPointView[], extra: Partial<BackupPage> = {}): BackupPage => ({venueId: venue, points: list,
  nextCursor: null, defaultPointId: null, continuousRecovery: null, exportAvailable: true, deletionAvailable: true, ...extra});
const ok = (value: unknown) => ({ok: true, value}) as ApiResult<never>;
const refused = (status: number, code: string, retryAfterMs = 0) => ({ok: false, status, code, retryAfterMs}) as ApiResult<never>;
const lost = refused(0, 'network_error');
type Reply = ApiResult<never> | Promise<ApiResult<never>>;

/** `lists` and `orders` are Cloud's answers, in turn. The last list is repeated. */
async function open(t: TestContext, list: BackupPointView[] | BackupPage, orders: Reply[] = [], mode: 'restaurant' | 'recovery' = 'restaurant') {
  const lists: Reply[] = [ok(Array.isArray(list) ? answer(list) : list)], sent: {path: string; body: Record<string, unknown>}[] = [];
  const b = new BackupController(() => {}, async (path, body) => {
    sent.push({path, body: structuredClone(body!)});
    return (path === '/backups/list' ? lists.length > 1 ? lists.shift()! : lists[0]! : orders.shift() ?? assert.fail('unexpected order')) as never;
  }, mode);
  t.after(() => b.close());
  b.account('owner');
  await b.open(venue);
  const next = (...replies: (Reply | BackupPointView[])[]) => { lists.splice(0, lists.length, ...replies.map(reply => Array.isArray(reply) ? ok(answer(reply)) : reply)); };
  const ask = (...ticks: number[]) => { b.startSelecting(); for (const n of ticks) b.tick(id(n)); b.openDeletion(); };
  return {b, sent, next, ask, orders: () => sent.filter(({path}) => path === '/backups/delete').map(({body}) => body),
    reads: () => sent.filter(({path}) => path === '/backups/list').length};
}
const shown = (b: BackupController) => b.page!.points.map(p => p.deleting ? p.id + ' deleting' : p.id);
function deferred() { let finish!: (reply: ApiResult<never>) => void; return {reply: new Promise<ApiResult<never>>(resolve => {finish = resolve;}), finish}; }
const settle = () => new Promise(resolve => setImmediate(resolve));
function visible(t: TestContext) {
  const page = {hidden: false}, previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {configurable: true, value: page});
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else Reflect.deleteProperty(globalThis, 'document'); });
  return page;
}

test('a backup being deleted or restored cannot be ticked, and all ticks the ids on the page then', async t => {
  const {b, next} = await open(t, [point(0, {deleting: true}), point(1), point(2, {protection: 'recovery'}), point(3, {protection: 'fallback'}), point(4, trial)]);
  b.startSelecting();
  assert.deepEqual([b.selecting, [...b.ticked]], [true, []]);
  for (const n of [0, 2, 9]) b.tick(id(n));
  assert.deepEqual([...b.ticked], []);
  b.tick(id(3)); b.tick(id(1)); b.tick(id(3));
  assert.deepEqual([...b.ticked], [id(1)]);
  b.tickAll();
  assert.deepEqual([...b.ticked], [id(1), id(3), id(4)]);
  next([point(0, {deleting: true}), point(1), point(2), point(3), point(4, trial), point(5)]);
  await b.reread();
  assert.deepEqual([...b.ticked], [id(1), id(3), id(4)], 'one that arrives later is not ticked');
  b.tickAll();
  assert.deepEqual([...b.ticked], [id(1), id(2), id(3), id(4), id(5)]);
  b.tickAll();
  assert.deepEqual([...b.ticked], []);
});

test('Select is there only on a venue page whose whole list is loaded, with something to tick and the switch on', async t => {
  const can = async (list: BackupPointView[] | BackupPage, mode?: 'recovery') => {
    const {b} = await open(t, list, [], mode); b.startSelecting(); assert.equal(b.selecting, b.canSelect); return b.canSelect;
  };
  assert.equal(await can(points(2)), true);
  assert.equal(await can(answer(points(2), {nextCursor: 'more'})), false, 'part of the list');
  const {deletionAvailable, ...off} = answer(points(2));
  assert.equal(await can(off), false, 'switched off');
  assert.equal(await can([]), false, 'no backup');
  assert.equal(await can([point(0, {deleting: true}), point(1, {protection: 'recovery'})]), false, 'nothing to tick');
  assert.equal(await can(points(2), 'recovery'), false, 'the recovery page');
  const {b} = await open(t, points(2));
  b.downloadProof = true; assert.equal(b.canSelect, false, 'a download'); b.downloadProof = false;
  const loading = b.load(); assert.equal(b.canSelect, false, 'the list is loading'); await loading;
  assert.equal(b.canSelect, true);
});

test('Cancel, a fresh list, another venue and another account clear the ticks and the window', async t => {
  const {b, next, ask} = await open(t, points(3));
  const clear = (name: string) => assert.deepEqual([b.selecting, [...b.ticked], b.deletion], [false, [], undefined], name);
  for (const [name, leave] of [
    ['Cancel', () => b.stopSelecting()],
    ['a fresh list', () => b.load()],
    ['another venue', async () => { next(ok({...answer(points(3)), venueId: other})); await b.open(other); }],
    ['another account', () => b.account('somebody else')],
  ] as const) {
    ask(1, 2);
    assert.equal(b.deletion?.ids.length, 2, name);
    await leave();
    clear(name);
    b.openDeletion(); clear(name + ', with nothing ticked');
  }
});

test('closing the window keeps the ticks, and it does not open twice or with none', async t => {
  const {b, ask} = await open(t, points(3));
  ask(1);
  const asked = b.deletion;
  b.openDeletion(); assert.equal(b.deletion, asked);
  b.closeDeletion();
  assert.deepEqual([b.deletion, b.selecting, [...b.ticked]], [undefined, true, [id(1)]]);
  b.tick(id(1)); b.openDeletion(); assert.equal(b.deletion, undefined);
});

test('the order holds exactly the ids of the moment the window opened, whatever the list becomes', async t => {
  const {b, next, ask, orders} = await open(t, points(4), [ok(undefined)]);
  ask(2, 0);
  const asked = structuredClone(deletionOutcome(b.deletion!));
  next([point(-1), point(1), point(2, {protection: 'recovery'}), point(3)]);
  await b.reread();
  b.tickAll();
  assert.deepEqual([...b.ticked].sort(), [id(-1), id(1), id(3)].sort());
  assert.deepEqual(deletionOutcome(b.deletion!), asked);
  assert.equal(await b.orderDeletion(), 'deleted');
  assert.deepEqual(orders(), [{venueId: venue, pointIds: [id(0), id(2)]}]);
});

test('the window says what is left once the newest verified backup goes', async t => {
  const list = [point(0, {deleting: true}), point(1, {verification: 'pending'}), point(2), point(3, {verification: 'failed'}), point(4), point(5, trial)];
  const outcome = async (...ticks: number[]) => {
    const {b, ask} = await open(t, list); ask(...ticks);
    const {count, only, newest} = deletionOutcome(b.deletion!);
    return [count, only?.id, newest && (newest.left?.id ?? 'none')];
  };
  assert.deepEqual(await outcome(1), [1, id(1), undefined], 'one that was never verified');
  assert.deepEqual(await outcome(1, 4), [2, undefined, undefined], 'an older verified one');
  assert.deepEqual(await outcome(2), [1, id(2), id(4)]);
  assert.deepEqual(await outcome(1, 2, 3, 4), [4, undefined, 'none'], 'a preparation backup never counts as verified');
});

test('after a deletion the rows say so at once, the ticks go, and a late answer from before cannot undo it', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {b, next, ask} = await open(t, points(3), [ok(undefined)]);
  const early = deferred();
  next(early.reply, lost);
  const before = b.reread();
  ask(0, 1);
  assert.equal(await b.orderDeletion(), 'deleted');
  assert.deepEqual([b.selecting, [...b.ticked], b.deletion], [false, [], undefined]);
  early.finish(ok(answer(points(3)))); await before;
  assert.deepEqual(shown(b), [id(0) + ' deleting', id(1) + ' deleting', id(2)]);
  assert.equal(b.pending, false);
});

test('the page reads the list again at once, then every 30 seconds for two minutes, only while it is visible', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const page = visible(t), {b, next, ask, reads} = await open(t, points(3), [ok(undefined), ok(undefined), ok(undefined)]);
  const after = async (seconds: number) => { t.mock.timers.tick(seconds * 1000); await settle(); return reads(); };
  next([point(0, {deleting: true}), point(1), point(2)]);
  ask(0); await b.orderDeletion(); await settle();
  assert.equal(reads(), 2);
  assert.equal(await after(29), 2); assert.equal(await after(1), 3);
  page.hidden = true; assert.equal(await after(30), 3); page.hidden = false;
  assert.equal(await after(30), 4); assert.equal(await after(30), 5);
  for (let n = 0; n < 5; n++) assert.equal(await after(30), 5, 'after two minutes only the refresh button reads');
  next([point(1), point(2)]);
  ask(1); await b.orderDeletion(); await settle();
  assert.equal(await after(30), 6, 'nothing is left to wait for');
  next([point(1), point(2, {deleting: true})]);
  await b.reread(); ask(1); await b.orderDeletion(); await settle();
  const now = reads(); b.close();
  assert.equal(await after(30), now, 'a closed venue is not read');
});

test('a re-read still under way from an earlier deletion, or an earlier visit, leaves the timers alone', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); visible(t);
  const {b, next, ask, reads} = await open(t, points(3), [ok(undefined), ok(undefined)]), slow = deferred(), left = deferred();
  const list = [point(0, {deleting: true}), point(1), point(2)], after = async () => { t.mock.timers.tick(30_000); await settle(); return reads(); };
  next(list); ask(0); await b.orderDeletion(); await settle();
  for (let n = 0; n < 3; n++) await after();
  next(slow.reply, list); assert.equal(await after(), 6, 'the last read of the first deletion');
  ask(1); await b.orderDeletion(); slow.finish(lost); await settle();
  assert.equal(await after(), 8, 'the second deletion is still followed');
  next(left.reply, list); await after(); await b.open(venue); left.finish(lost); await settle();
  assert.equal(await after(), 10, 'the visit that was left is not');
});

test('a backup missing from part of a list settles nothing, one shown as Deleting does', async t => {
  const part = (...list: BackupPointView[]) => ok(answer(list, {nextCursor: 'more'}));
  for (const [reply, list, error, blocked] of [[lost, part(point(-1)), 'requestFailed', undefined], [refused(409, 'backup_in_use'), part(point(-1), point(0)), 'snapshotRecoveryHold', true]] as const) {
    const {b, next, ask} = await open(t, points(3), [reply]);
    ask(0, 2); const {points: before} = b.deletion!;
    next(list); assert.equal(await b.orderDeletion(), undefined);
    assert.deepEqual([b.deletion?.error, b.deletion?.blocked, b.deletion?.ids, b.deletion?.points], [error, blocked, [id(0), id(2)], before]);
    assert.deepEqual(b.deletion?.held?.map(p => p.id), blocked && [], 'no backup in the part says that it is in use');
    b.closeDeletion(); assert.deepEqual([b.selecting, [...b.ticked]], [false, []], 'closing the window ends the selection');
  }
  const named = await open(t, points(3), [refused(409, 'backup_in_use')]);
  named.ask(0, 2); named.next(part(point(0, {protection: 'recovery'}), point(1, {protection: 'recovery'}))); await named.b.orderDeletion();
  assert.deepEqual([named.b.deletion?.blocked, named.b.deletion?.held?.map(p => p.id)], [true, [id(0)]], 'one of the part that was asked is named');
  const {b, next} = await open(t, points(3));
  b.startSelecting(); b.tick(id(0)); next(part(point(-1), point(0))); await b.reread();
  assert.deepEqual([b.selecting, [...b.ticked]], [false, []]);
  const listed = await open(t, points(3), [lost]);
  listed.ask(0, 2); listed.next(part(point(0, {deleting: true}), point(1), point(2, {deleting: true})));
  assert.equal(await listed.b.orderDeletion(), 'deleted');
});

test('an earlier order leaves a newer window open, and a replaced question sends nothing', async t => {
  const slow = deferred(), {b, next, ask, orders} = await open(t, points(3), [slow.reply]);
  ask(0); const first = b.deletion, order = b.orderDeletion();
  b.stopSelecting(); ask(0, 1); const second = b.deletion;
  assert.equal(await b.orderDeletion(first), undefined); assert.equal(orders().length, 1);
  next(lost); slow.finish(ok(undefined)); assert.equal(await order, 'deleted');
  assert.deepEqual([b.deletion === second, b.selecting, [...b.ticked], shown(b)[0]], [true, true, [id(1)], id(0) + ' deleting']);
});

test('a backup that went into use is dropped, and the window asks again with the new number', async t => {
  const {b, next, ask, orders} = await open(t, points(4), [refused(409, 'backup_in_use'), ok(undefined)]);
  ask(0, 1, 3);
  next([point(-1), point(0, {protection: 'recovery'}), point(1), point(2), point(3)]);
  assert.equal(await b.orderDeletion(), undefined);
  assert.equal(b.deletion?.error, 'snapshotRecoveryHold');
  assert.deepEqual([b.deletion?.held?.map(p => p.id), b.deletion?.ids], [[id(0)], [id(1), id(3)]]);
  assert.equal(deletionOutcome(b.deletion!).count, 2);
  assert.deepEqual([...b.ticked], [id(1), id(3)]);
  assert.deepEqual(shown(b), [id(-1), id(0), id(1), id(2), id(3)], 'nothing was deleted');
  assert.equal(await b.orderDeletion(), 'deleted');
  assert.deepEqual(orders().map(body => body.pointIds), [[id(0), id(1), id(3)], [id(1), id(3)]]);
});

test('when the only ticked backup went into use, there is nothing left to press', async t => {
  const {b, next, ask, orders} = await open(t, points(2), [refused(409, 'backup_in_use')]);
  ask(0);
  next([point(0, {protection: 'recovery'}), point(1)]);
  await b.orderDeletion();
  assert.deepEqual([b.deletion?.error, b.deletion?.blocked, b.deletion?.ids, b.deletion?.held?.map(p => p.id)], ['snapshotRecoveryHold', true, [id(0)], [id(0)]]);
  assert.equal(await b.orderDeletion(), undefined);
  assert.equal(orders().length, 1);
});

test('after no answer the list says whether the order went through', async t => {
  for (const [name, reply] of [['no answer', lost], ['a server fault', refused(503, 'unexpected_response')], ['gone', refused(410, 'unexpected_response')]] as const) {
    const {b, next, ask} = await open(t, points(3), [reply]);
    ask(0, 1);
    next([point(0, {deleting: true}), point(2)]);
    assert.equal(await b.orderDeletion(), 'deleted', name);
    assert.deepEqual([b.deletion, b.selecting, shown(b)], [undefined, false, [id(0) + ' deleting', id(2)]], name);
  }
  const {b, next, ask, orders} = await open(t, points(3), [lost, lost]);
  ask(0, 1);
  next([point(0, {deleting: true}), point(1), point(2)]);
  assert.equal(await b.orderDeletion(), undefined);
  assert.equal(b.deletion?.error, 'requestFailed');
  assert.deepEqual([b.deletion?.ids, [...b.ticked]], [[id(0), id(1)], [id(1)]], 'the window still names what it opened with');
  await b.orderDeletion();
  assert.deepEqual(orders()[1]!.pointIds, [id(0), id(1)]);
});

test('each refusal has its own sentence, by its code, and changes nothing on the page', async t => {
  for (const [reply, error] of [[refused(403, 'permission_denied'), 'deleteNotOwner'], [refused(403, 'enrollment_required'), 'pairEnrollment'],
    [refused(403, 'forbidden'), 'forbidden'], [refused(401, 'unauthenticated'), 'pairSession'], [refused(429, 'rate_limited', 5000), 'limited']] as const) {
    const {b, ask, reads, orders} = await open(t, points(2), [reply]);
    ask(0);
    assert.equal(await b.orderDeletion(), undefined);
    assert.deepEqual([b.deletion?.error, shown(b), [...b.ticked], reads()], [error, [id(0), id(1)], [id(0)], 1], error);
    if (error === 'limited') { await b.orderDeletion(); assert.deepEqual([orders().length, b.deletion?.error], [1, 'limited'], 'Cloud is not asked during the wait'); }
  }
  const {b, ask} = await open(t, points(2), [refused(403, 'proof_required')]);
  ask(0);
  assert.equal(await b.orderDeletion(), 'proof');
  assert.equal(b.deletion?.error, undefined);
});

test('an answer for a venue that is no longer open is dropped', async t => {
  for (const reply of [ok(undefined), lost, refused(409, 'backup_in_use')]) {
    const slow = deferred(), {b, next, ask} = await open(t, points(2), [slow.reply]);
    ask(0);
    const order = b.orderDeletion();
    next(ok({...answer(points(2)), venueId: other})); await b.open(other);
    slow.finish(reply);
    assert.equal(await order, undefined);
    assert.deepEqual([shown(b), b.deletion], [[id(0), id(1)], undefined]);
  }
});

test('the quiet re-read greys nothing, and a failed one leaves the list and the ticks alone', async t => {
  const {b, next, ask, reads} = await open(t, points(3));
  ask(0, 1); b.select(id(2));
  const slow = deferred(); next(slow.reply);
  const read = b.reread(), listing = b.listing;
  assert.deepEqual([b.pending, b.page?.points.length], [false, 3]);
  slow.finish(ok(answer([point(-1), point(1), point(2)]))); assert.equal(await read, true);
  assert.deepEqual([[...b.ticked], b.selected, b.listing, b.deletion?.ids], [[id(1)], id(2), listing, [id(0), id(1)]]);
  for (const reply of [lost, refused(503, 'temporarily_unavailable'), refused(403, 'forbidden'), ok({...answer([]), venueId: other}), refused(429, 'rate_limited', 5000)]) {
    const before = reads(); next(reply); assert.equal(await b.reread(), false); assert.equal(reads(), before + 1);
    assert.deepEqual([shown(b), [...b.ticked], b.error, b.waiting], [[id(-1), id(1), id(2)], [id(1)], undefined, 0]);
  }
  const sent = reads(), later = performance.now() + 5000;
  await b.reread(); assert.equal(reads(), sent, 'Cloud is not asked during the wait');
  const clock = t.mock.method(performance, 'now', () => later); await b.reread(); assert.equal(reads(), sent + 1); clock.mock.restore();
  next(points(3)); await b.open(venue); await b.reread(); assert.equal(reads(), sent + 3, 'a new visit does not wait');
});

test('selecting and the window end when a quiet re-read says that deleting is switched off, and an order under way still counts', async t => {
  const slow = deferred(), {b, next, ask, orders} = await open(t, points(3), [slow.reply]);
  const {deletionAvailable, ...off} = answer(points(3)); next(ok(off), lost);
  ask(0); const asked = b.deletion, order = b.orderDeletion();
  assert.equal(await b.reread(), true);
  assert.deepEqual([b.selecting, [...b.ticked], b.deletion], [false, [], undefined]);
  assert.equal(await b.orderDeletion(asked), undefined); assert.equal(orders().length, 1);
  slow.finish(ok(undefined)); assert.equal(await order, 'deleted');
  assert.equal(shown(b)[0], id(0) + ' deleting');
});

test('a quiet re-read that finds the session over or the owner changed empties the page and says so', async t => {
  for (const [reply, onPage, inWindow] of [[refused(401, 'unauthenticated'), 'pairSession', 'pairSession'], [refused(403, 'permission_denied'), 'permissionBusiness', 'deleteNotOwner']] as const) {
    const {b, next, ask} = await open(t, points(3));
    ask(0); next(reply);
    assert.equal(await b.reread(), false);
    assert.deepEqual([b.page, [...b.ticked], b.error, b.deletion?.error], [undefined, [], onPage, inWindow]);
    assert.equal(!!b.deletion?.blocked, inWindow === 'deleteNotOwner', 'signed in again, the same person may still delete');
  }
});

test('an order answered after a re-read found the owner changed keeps that reason', async t => {
  for (const reply of [refused(500, 'internal_error'), refused(403, 'proof_required')]) {
    const slow = deferred(), {b, next, ask} = await open(t, points(2), [slow.reply]);
    ask(0); const order = b.orderDeletion();
    next(refused(403, 'permission_denied')); await b.reread();
    slow.finish(reply); await order;
    assert.deepEqual([b.deletion?.error, b.deletion?.blocked], ['deleteNotOwner', true]);
  }
});

test('a fresh list wins over a quiet re-read that was under way', async t => {
  const {b, next} = await open(t, points(1)), slow = deferred(), listing = b.listing;
  next(slow.reply, points(3));
  const quiet = b.reread(); await b.load();
  slow.finish(ok(answer(points(2)))); assert.equal(await quiet, false);
  assert.equal(b.page!.points.length, 3);
  assert.notEqual(b.listing, listing);
});
