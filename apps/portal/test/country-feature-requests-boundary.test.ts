import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountRequest} from '../src/api.ts';
import {CountryFeatureRequestsController} from '../src/country-feature-requests-controller.ts';
import {OperatorVenuesController} from '../src/operator-venues-controller.ts';

test('country feature requests send browser proof and accept only public list fields', async t => {
 const venueId = '12345678-1234-4234-8234-123456789abc';
 for (const [key, value] of [['location', {protocol: 'https:'}], ['document', {cookie: '__Host-cloud_csrf=browser-proof'}]] as const) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, value});
  t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key));
 }
 const requestId = 'c0a84578-1234-4234-8234-123456789abc';
 const text = {id: requestId, title: 'Keyboard shortcuts', description: 'Show the keys.'};
 const entry = {...text, voteCount: 0, voted: false};
 const list = {requests: [entry]};
 let reply: unknown = list;
 let status = 200;
 const requests: {url: string; init: RequestInit}[] = [];
 t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
  requests.push({url, init});
  return Response.json(reply, {status});
 });
 const read = () => accountRequest('/country-feature-requests/list', {venueId});
 const result = await read();
 assert.equal(new Headers(requests[0]!.init.headers).get('x-csrf-token'), 'browser-proof');
 assert.equal(requests[0]!.url, '/api/account/country-feature-requests/list');
 assert.equal(requests[0]!.init.method, 'POST');
 assert.deepEqual(JSON.parse(String(requests[0]!.init.body)), {venueId});
 assert.deepEqual(result, {ok: true, value: list});
 const fullList = {requests: Array(50).fill(entry)};
 reply = fullList;
 assert.deepEqual(await read(), {ok: true, value: fullList});
 for (const invalid of [{...list, venueId}, {requests: [{...entry, venueId}]}, {requests: [{title: entry.title}]},
  {requests: [{...entry, description: null}]}, {requests: [{...entry, id: '32'}]},
  {requests: [{...entry, voteCount: -1}]}, {requests: [{...entry, voted: 'false'}]}, {requests: Array(51).fill(entry)}]) {
  reply = invalid;
  assert.equal((await read()).ok, false);
 }
 reply = list;
 status = 201;
 assert.equal((await read()).ok, false);

 status = 200;
 const vote = () => accountRequest('/country-feature-requests/vote', {venueId, requestId});
 const voted = {id: requestId, voteCount: 1, voted: true};
 reply = voted;
 assert.deepEqual(await vote(), {ok: true, value: reply});
 const voteRequest = requests.at(-1)!;
 assert.equal(voteRequest.url, '/api/account/country-feature-requests/vote');
 assert.equal(new Headers(voteRequest.init.headers).get('x-csrf-token'), 'browser-proof');
 assert.deepEqual(JSON.parse(String(voteRequest.init.body)), {venueId, requestId});
 for (const invalid of [{...voted, venueId}, {...voted, voteCount: 0}, {...voted, voted: false}, {...voted, id: '42'}]) {
  reply = invalid;
  assert.equal((await vote()).ok, false);
 }
 const staffList = () => accountRequest('/operator/venues/feature-requests/list', {});
 reply = {requests: [text]};
 assert.deepEqual(await staffList(), {ok: true, value: reply});
 reply = {requests: [entry]};
 assert.equal((await staffList()).ok, false);
 const hide = () => accountRequest('/operator/venues/feature-requests/hide', {requestId});
 reply = {hidden: true};
 assert.deepEqual(await hide(), {ok: true, value: reply});
 reply = {hidden: true, title: text.title};
 assert.equal((await hide()).ok, false);

 const comment = {id: requestId, text: 'Keep shortcuts visible.'};
 for (const [path, body, valid, leaking] of [
  ['/country-feature-requests/comments/list', {venueId, requestId}, {comments: [comment]}, {comments: [{...comment, venueId}]}],
  ['/operator/venues/feature-requests/comments/list', {requestId}, {comments: [comment]}, {comments: [{...comment, accountId: venueId}]}],
  ['/country-feature-requests/comments/post', {venueId, requestId, text: comment.text}, comment, {...comment, venueId}],
  ['/operator/venues/feature-requests/comments/hide', {requestId, commentId: comment.id}, {hidden: true}, {hidden: true, text: comment.text}],
 ] as const) {
  reply = valid;
  assert.deepEqual(await accountRequest(path, body), {ok: true, value: valid});
  reply = leaking;
  assert.equal((await accountRequest(path, body)).ok, false, path);
 }

 await t.test('a stale action drops the suggestion and explains why', async () => {
  let show = () => {};
  const loaded = new Promise<void>(resolve => { show = resolve; });
  const owner = new CountryFeatureRequestsController(() => { if (owner.requests) show(); });
  owner.account('owner');
  reply = list;
  owner.open(venueId);
  await loaded;
  status = 404;
  reply = {error: 'not_found'};
  await owner.vote(requestId);
  assert.deepEqual(owner.requests, []);
  assert.equal(owner.error, 'featureRequestUnavailable');

  const operator = new OperatorVenuesController(() => {});
  operator.account('operator');
  status = 200;
  reply = {requests: [text]};
  await operator.loadFeatures();
  operator.confirmFeature(requestId);
  status = 404;
  reply = {error: 'not_found'};
  await operator.hideFeature(requestId);
  assert.deepEqual(operator.featureRequests, []);
  assert.equal(operator.error, 'featureRequestUnavailable');
 });
});
