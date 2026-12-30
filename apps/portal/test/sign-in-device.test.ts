import assert from 'node:assert/strict';
import {test} from 'node:test';
import {translations} from '../src/locale.ts';
import {signInDeviceName} from '../src/sign-in-device.ts';

const browsers = {safari: 'Safari', chrome: 'Chrome', firefox: 'Firefox', edge: 'Edge', samsung: 'Samsung Internet'};
const devices = {
  iphone: ['an iPhone', 'un iPhone', 'safari chrome firefox edge'],
  ipad: ['an iPad', 'un iPad', 'safari chrome firefox edge'],
  mac: ['a Mac', 'un Mac', 'safari chrome firefox edge'],
  windows: ['a Windows computer', 'un ordenador con Windows', 'chrome firefox edge'],
  linux: ['a Linux computer', 'un ordenador con Linux', 'chrome firefox edge'],
  chromebook: ['a Chromebook', 'un Chromebook', 'chrome'],
  android: ['an Android device', 'un dispositivo Android', 'chrome firefox edge samsung'],
} as const;

test('each known browser and device has its name in both languages, and every other pair is unknown', () => {
  for (const [device, [english, spanish, known]] of Object.entries(devices)) for (const [browser, name] of Object.entries(browsers)) {
    const code = `${browser}/${device}`, named = known.split(' ').includes(browser);
    assert.equal(signInDeviceName(translations.en, code), named ? `${name} on ${english}` : 'Unknown device', code);
    assert.equal(signInDeviceName(translations.es, code), named ? `${name} en ${spanish}` : 'Dispositivo desconocido', code);
  }
});

test('a missing, unknown or hostile code reads as an unknown device', () => {
  for (const code of [undefined, null, '', 'safari', '/iphone', 'safari/', 'opera/mac', 'safari/toaster', 'SAFARI/IPHONE', ' safari/iphone', 'safari/iphone/x',
    'constructor/iphone', 'safari/constructor', '__proto__/__proto__', '<b>safari</b>/iphone', '<img src=x onerror=alert(1)>', 7, {}, ['safari/iphone']]) {
    assert.equal(signInDeviceName(translations.en, code), 'Unknown device', String(code));
    assert.equal(signInDeviceName(translations.es, code), 'Dispositivo desconocido', String(code));
  }
});
