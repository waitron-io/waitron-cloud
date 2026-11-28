import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountRequest} from '../src/api.ts';

test('country feature requests send browser proof and accept only public list fields', async t => {
 const venueId = '12345678-1234-4234-8234-123456789abc';
 for (const [key, value] of [['location', {protocol: 'https:'}], ['document', {cookie: '__Host-cloud_csrf=browser-proof'}]] as const) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, value});
  t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key));
 }
 const entry = {title: 'Keyboard shortcuts', description: 'Show the keys.'};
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
  {requests: [{...entry, description: null}]}, {requests: Array(51).fill(entry)}]) {
  reply = invalid;
  assert.equal((await read()).ok, false);
 }
 reply = list;
 status = 201;
 assert.equal((await read()).ok, false);
});
