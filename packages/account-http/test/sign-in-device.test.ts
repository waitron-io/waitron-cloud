import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signInDevice } from '../src/sign-in-device.ts';

const webkit = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const blink = 'AppleWebKit/537.36 (KHTML, like Gecko)';
const iphone = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${webkit}`;
const ipad = `Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) ${webkit}`;
const macintosh = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const linux = 'Mozilla/5.0 (X11; Linux x86_64)';
const android = 'Mozilla/5.0 (Linux; Android 10; K)';
const safariOnMac = `${macintosh} ${webkit} Version/26.0 Safari/605.1.15`;

const named: [string, string][] = [
  ['safari/iphone', `${iphone} Version/26.6.1 Mobile/15E148 Safari/604.1`],
  ['chrome/iphone', `${iphone} CriOS/153.0.8010.24 Mobile/15E148 Safari/604.1`],
  ['firefox/iphone', `${iphone} FxiOS/155.0 Mobile/15E148 Safari/604.1`],
  ['edge/iphone', `${iphone} EdgiOS/153.0.4234.32 Version/26.0 Mobile/15E148 Safari/604.1`],
  ['safari/ipad', `${ipad} Version/26.6.1 Mobile/15E148 Safari/604.1`],
  ['chrome/ipad', `${ipad} CriOS/153.0.8010.24 Mobile/15E148 Safari/604.1`],
  ['firefox/ipad', `${ipad} FxiOS/155.0 Mobile/15E148 Safari/604.1`],
  ['edge/ipad', `${ipad} EdgiOS/153.0.4234.32 Version/26.0 Mobile/15E148 Safari/604.1`],
  ['safari/mac', safariOnMac],
  ['chrome/mac', `${macintosh} ${blink} Chrome/143.0.0.0 Safari/537.36`],
  ['chrome/mac', `${macintosh} ${webkit} CriOS/85 Version/11.1.1 Safari/605.1.15`],
  ['firefox/mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:138.0) Gecko/20100101 Firefox/138.0'],
  ['edge/mac', `${macintosh} ${blink} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`],
  ['chrome/windows', `${windows} ${blink} Chrome/143.0.0.0 Safari/537.36`],
  ['firefox/windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:138.0) Gecko/20100101 Firefox/138.0'],
  ['edge/windows', `${windows} ${blink} Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0`],
  ['chrome/linux', `${linux} ${blink} Chrome/143.0.0.0 Safari/537.36`],
  ['firefox/linux', 'Mozilla/5.0 (X11; Linux x86_64; rv:138.0) Gecko/20100101 Firefox/138.0'],
  ['firefox/linux', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:138.0) Gecko/20100101 Firefox/138.0'],
  ['edge/linux', `${linux} ${blink} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`],
  ['chrome/chromebook', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${blink} Chrome/143.0.0.0 Safari/537.36`],
  ['chrome/android', `${android} ${blink} Chrome/143.0.0.0 Mobile Safari/537.36`],
  ['chrome/android', `${android} ${blink} Chrome/143.0.0.0 Safari/537.36`],
  ['chrome/android', `Mozilla/5.0 (Linux; Android 16; Pixel 9) ${blink} Chrome/143.0.12.45 Mobile Safari/537.36`],
  ['firefox/android', 'Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0'],
  ['firefox/android', 'Mozilla/5.0 (Android 4.4; Tablet; rv:41.0) Gecko/41.0 Firefox/41.0'],
  ['edge/android', `${android} ${blink} Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/120.0.0.0`],
  ['edge/android', `${android} ${blink} Chrome/120.0.0.0 Safari/537.36 EdgA/120.0.0.0`],
  ['samsung/android', `${android} ${blink} SamsungBrowser/30.0 Chrome/143.0.0.0 Mobile Safari/537.36`],
  ['samsung/android', `${android} ${blink} SamsungBrowser/30.0 Chrome/143.0.0.0 Safari/537.36`],
];

test('every published browser and device is named, and touch turns only a Mac into an iPad and Chrome on Linux into Android', () => {
  for (const [name, userAgent] of named) {
    assert.equal(signInDevice(userAgent), name, userAgent);
    assert.equal(signInDevice(userAgent, false), name, userAgent);
    assert.equal(signInDevice(userAgent, true), name.replace('/mac', '/ipad').replace('chrome/linux', 'chrome/android'), userAgent);
  }
});

test('in-app browsers, other browsers and unpublished combinations have no name', () => {
  for (const userAgent of [
    // Inside another app
    `${iphone} Mobile/15E148`,
    `${iphone} Mobile/23G83 Safari/604.1 [FBAN/FBIOS;FBAV/577.1.0.69.74]`,
    `Mozilla/5.0 (Linux; Android 10; K; wv) ${blink} Version/4.0 Chrome/125.0.0.0 Mobile Safari/537.36`,
    `Mozilla/5.0 (Linux; Android 16; SM-A566B Build/BP4A.251205.006; wv) ${blink} Version/4.0 Chrome/151.0.7922.199 Mobile Safari/537.36`,
    // Opera and other browsers
    `${macintosh} ${blink} Chrome/139.0.0.0 Safari/537.36 OPR/124.0.0.0 (Edition developer)`,
    `${windows} ${blink} Chrome/139.0.0.0 Safari/537.36 OPR/124.0.0.0`,
    `${android} ${blink} Chrome/140.0.0.0 Mobile Safari/537.36 OPR/92.0.0.0`,
    `${iphone} Version/26.6 Mobile/15E148 Safari/604.1 OPT/6.7.2`,
    `${iphone} Version/26.6 Mobile/15E148 Safari/604.1 Ddg/26.6`,
    `${windows} ${blink} Chrome/70.0.3538.102 Safari/537.36 Edge/18.19582`,
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    // A known browser on a device it is not listed for
    `${windows} ${webkit} Version/26.0 Safari/605.1.15`,
    `${macintosh} ${webkit} EdgiOS/153.0 Version/26.0 Safari/605.1.15`,
    `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${blink} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`,
    `${linux} ${blink} SamsungBrowser/30.0 Chrome/143.0.0.0 Safari/537.36`,
  ]) {
    assert.equal(signInDevice(userAgent), undefined, userAgent);
    assert.equal(signInDevice(userAgent, true), undefined, userAgent);
  }
});

test('missing, overlong, control-character and markup text has no name', () => {
  assert.equal(signInDevice(undefined), undefined);
  assert.equal(signInDevice(undefined, true), undefined);
  const ofLength = (length: number) => {
    const text = (model: string) => `Mozilla/5.0 (Linux; Android 16; ${model}) ${blink} Chrome/143.0.0.0 Mobile Safari/537.36`;
    return text('K'.repeat(length - text('').length));
  };
  assert.equal(signInDevice(ofLength(512)), 'chrome/android');
  assert.equal(signInDevice(ofLength(513)), undefined);
  for (const text of [
    '', ' ', 'constructor', 'Mozilla/5.0',
    `${safariOnMac}\n`, `${safariOnMac}\0`, `\t${safariOnMac}`, safariOnMac.replace(' Safari', '\r\nSafari'),
    `${safariOnMac}<script>alert(1)</script>`,
    safariOnMac.replace('10_15_7', '<b>10</b>'),
    `Mozilla/5.0 (Linux; Android 16; <b>K</b>) ${blink} Chrome/143.0.0.0 Mobile Safari/537.36`,
    `Mozilla/5.0 (Linux; Android 16; Pixel\n9) ${blink} Chrome/143.0.0.0 Mobile Safari/537.36`,
  ]) assert.equal(signInDevice(text), undefined, JSON.stringify(text));
});
