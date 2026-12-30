import type {Copy} from './locale.ts';

const browsers = new Map([['safari', 'Safari'], ['chrome', 'Chrome'], ['firefox', 'Firefox'], ['edge', 'Edge'], ['samsung', 'Samsung Internet']]);
const devices = new Map([
  ['iphone', {word: 'deviceIphone', browsers: ['safari', 'chrome', 'firefox', 'edge']}],
  ['ipad', {word: 'deviceIpad', browsers: ['safari', 'chrome', 'firefox', 'edge']}],
  ['mac', {word: 'deviceMac', browsers: ['safari', 'chrome', 'firefox', 'edge']}],
  ['windows', {word: 'deviceWindows', browsers: ['chrome', 'firefox', 'edge']}],
  ['linux', {word: 'deviceLinux', browsers: ['chrome', 'firefox', 'edge']}],
  ['chromebook', {word: 'deviceChromebook', browsers: ['chrome']}],
  ['android', {word: 'deviceAndroid', browsers: ['chrome', 'firefox', 'edge', 'samsung']}],
] as const);

/** The words for a stored code such as `safari/iphone`. The code itself is never shown. */
export function signInDeviceName(copy: Copy, code: unknown): string {
  const [browser = '', kind = '', ...rest] = typeof code === 'string' ? code.split('/') : [];
  const device = devices.get(kind as Parameters<typeof devices.get>[0]);
  if (!device || rest.length || !(device.browsers as readonly string[]).includes(browser)) return copy.deviceUnknown;
  return copy.deviceName.replace('{browser}', browsers.get(browser)!).replace('{device}', copy[device.word]);
}
