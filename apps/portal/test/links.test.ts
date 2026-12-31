import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountPlace, captureLink, type AccountPlace } from '../src/links.ts';

test('email-change links are captured only on account and scrubbed immediately',()=>{
  const value='b'.repeat(43);let clean='';
  assert.deepEqual(captureLink(new URL(`https://cloud.example/account#change=${value}&lang=es`),v=>{clean=v;}),{invalid:false,emailChangeToken:value,locale:'es'});
  assert.equal(clean,'/account');
});
const token = 'a'.repeat(43);
test('captures fragment and legacy links, clearing the URL before returning secrets', () => {
  for (const suffix of [`#token=${token}&lang=es`, `?token=${token}&lang=es`]) {
    let clean = '';
    const captured = captureLink(new URL(`https://cloud.example/signup${suffix}`), value => {clean = value;});
    assert.deepEqual(captured, {token, locale: 'es', invalid: false});
    assert.equal(clean, '/signup');
  }
});
test('rejects duplicates, conflicts, malformed and wrong-route tokens after scrubbing', () => {
  for (const path of [`/signup?token=${token}#token=${token}`, `/signup#token=${token}&token=${token}`, '/signup?token=bad', `/account#token=${token}`]) {
    let clean = '';
    const result = captureLink(new URL(`https://cloud.example${path}`), value => {clean = value;});
    assert.equal(result.invalid, true); assert.equal(result.token, undefined);
    assert.ok(!clean.includes(token)); assert.ok(!clean.includes('token='));
  }
  assert.deepEqual(captureLink(new URL('https://cloud.example/reset-password'), () => {}), {invalid: false});
});
test('captures only a single fragment request on the connection route, always scrubbing', () => {
  const id='12345678-1234-4234-8234-123456789abc';let clean='';
  assert.deepEqual(captureLink(new URL(`https://cloud.example/connect#request=${id}`),v=>{clean=v;}),{invalid:false,requestId:id});
  assert.equal(clean,'/connect');
  for(const path of [`/connect?request=${id}`,`/login#request=${id}`,`/connect#request=${id}&request=${id}`,`/connect?request=${id}#request=${id}`,'/connect#request=bad',`/connect#request=${id}&token=${token}`]) {
    const result=captureLink(new URL(`https://cloud.example${path}`),v=>{clean=v;});
    assert.equal(result.invalid,true,path);assert.equal(result.requestId,undefined,path);assert.ok(!clean.includes(id));
  }
});

test('a clean pairing or sign-in page restores a valid request from history', () => {
  const url = new URL('https://cloud.example/connect');
  const id = '12345678-1234-4234-8234-123456789abc';
  const state = {pairingRequestId: id};
  assert.deepEqual(captureLink(url, () => {}, {pairingRequestId: 'bad'}), {invalid: false});
  assert.deepEqual(captureLink(url, () => {}, state), {invalid: false, requestId: id});
  assert.deepEqual(captureLink(new URL('/login', url), () => {}, state), {invalid: false, requestId: id});
  assert.deepEqual(captureLink(new URL('/account', url), () => {}, state), {invalid: false});
  assert.deepEqual(captureLink(new URL('#request=bad', url), () => {}, state), {invalid: true});
  const freshId = '87654321-1234-4234-8234-123456789abc';
  assert.deepEqual(captureLink(new URL(`#request=${freshId}`, url), () => {}, state), {invalid: false, requestId: freshId});
});

test('recovery fragments stay separate from venue pairing and reject query or duplicate requests',()=>{
 const id='12345678-1234-4234-8234-123456789abc';let clean='';
 assert.deepEqual(captureLink(new URL(`https://cloud.example/recover#request=${id}`),v=>{clean=v;}),{invalid:false,recoveryId:id});assert.equal(clean,'/recover');
 for(const path of [`/recover?request=${id}`,`/recover#request=${id}&request=${id}`,`/recover#request=${id}&token=${token}`]){const result=captureLink(new URL('https://cloud.example'+path),v=>{clean=v;});assert(result.invalid);assert.equal(result.recoveryId,undefined);assert(!clean.includes(id));}
});

test('captures and scrubs a linked pairing code, preserving its leading zero', () => {
  const id = '12345678-1234-4234-8234-123456789abc';
  const paths: string[] = [];
  const link = captureLink(new URL(`https://cloud.example/connect#request=${id}&code=01234567&lang=es`), path => paths.push(path));
  assert.deepEqual(link, {invalid: false, requestId: id, pairingCode: '01234567', locale: 'es'});
  assert.deepEqual(paths, ['/connect']);
});

test('a malformed pairing code invalidates the entire link after scrubbing', () => {
  const id = '12345678-1234-4234-8234-123456789abc';
  const request = `request=${id}`;
  for (const path of [
    `/connect?code=01234567#${request}`, `/connect#${request}&code=01234567&code=01234567`,
    `/connect#${request}&code=1234567`, `/connect#${request}&code=01234567%0A`,
    '/connect#code=01234567', '/connect#request=bad&code=01234567',
    `/connect#${request}&${request}&code=01234567`,
    `/recover#${request}&code=01234567`, `/signup#token=${token}&code=01234567`,
  ]) {
    const clean: string[] = [];
    assert.deepEqual(captureLink(new URL('https://cloud.example' + path), value => clean.push(value)), {invalid: true}, path);
    assert.deepEqual(clean, [new URL('https://cloud.example' + path).pathname], path);
  }
});

const id = '12345678-1234-4234-8234-123456789abc', venue = '/account/venues/' + id, oldRemote = '/account/remote-access/' + id;
const change = '#change=' + token, blocked = '#guest-menu-status-' + id;
const onVenue = (section?: string): AccountPlace => ({path: section ? `${venue}/${section}` : venue, page: section === 'remote-access' ? 'remoteAccess' : 'venues', venueId: id, section, returns: true});
// The address opened, and the page it leads to. Only a page marked "returns" is opened again after signing in.
const places: [string, AccountPlace | undefined][] = [
  ['/', {path: '/account', page: 'venues'}],
  ['/account', {path: '/account', page: 'venues'}],
  ['/account#public-address', {path: '/account', page: 'venues'}],
  ['/account' + change, {path: '/account/settings', page: 'account', returns: true}],
  ['/account' + change + '&lang=es', {path: '/account/settings', page: 'account', returns: true}],
  ['/account/settings', {path: '/account/settings', page: 'account', returns: true}],
  ['/account/settings/alerts', {path: '/account/settings/alerts', page: 'account', returns: true}],
  ['/account/venues', {path: '/account/venues', page: 'venues', returns: true}],
  ['/account/billing', {path: '/account/billing', page: 'billing', returns: true}],
  ['/account/billing/paid-plan', {path: '/account/billing/paid-plan', page: 'billing', returns: true}],
  ['/account/staff-history', {path: '/account/staff-history', page: 'staffHistory', returns: true}],
  ['/account/business', {path: '/account/business', page: 'business', returns: true}],
  ['/account/business/' + id, {path: '/account/business/' + id, page: 'business', businessId: id, returns: true}],
  [venue, onVenue()],
  [venue + '#public-address', onVenue()],
  ...['backups', 'remote-access', 'details', 'email', 'translation', 'reports', 'requests', 'diagnostics', 'remove']
    .map((section): [string, AccountPlace | undefined] => [`${venue}/${section}`, onVenue(section)]),
  [venue + '/remote-access#public-address', {...onVenue('remote-access'), focus: 'publicAddress'}],
  [venue + '/remote-access' + blocked, {...onVenue('remote-access'), focus: 'menuNotice'}],
  [venue + '/backups' + blocked, onVenue('backups')],
  ['/account/remote-access', {path: '/account', page: 'venues'}],
  [oldRemote, onVenue('remote-access')],
  [oldRemote + '#other', onVenue('remote-access')],
  [oldRemote + '#public-address', {...onVenue('remote-access'), focus: 'publicAddress'}],
  [oldRemote + blocked, {...onVenue('remote-access'), focus: 'menuNotice'}],
  ...['', '/account/', '/login', '/signup', '/connect', '/connect-box', '/recover', '/receive-business', '/operator/actions', '/operator/venues',
    '/account/settings/', '/account/settings/alerts/extra', '/account/business/', '/account/business/bad',
    '/account/business/' + id + '/details', '/account/Venues', '/account/constructor', '//evil.example/account/venues',
    '/account/venues/', '/account/venues/bad', '/account/venues?next=/account', venue + '/', venue + '/other', venue + '/email/extra', venue + '/backups/', venue + '\n', venue.toUpperCase(),
    '/account/remote-access/', oldRemote + '/details', oldRemote + '/remote-access', 'https://evil.example' + venue]
    .map((address): [string, undefined] => [address, undefined]),
];
test('every account address leads to its page, and nothing else is one', () => {
  for (const [address, place] of places) {
    const [path, hash] = address.split('#');
    assert.deepEqual(accountPlace(path!, hash === undefined ? '' : '#' + hash), place, address);
  }
});
