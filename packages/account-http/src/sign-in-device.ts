type Platform = [device: string, pattern: RegExp];

const mac: Platform = ['mac', /^Macintosh; Intel Mac OS X [\d_]+$/];
const ios: Platform[] = [
  ['iphone', /^iPhone; CPU iPhone OS [\d_]+ like Mac OS X$/],
  ['ipad', /^iPad; CPU OS [\d_]+ like Mac OS X$/],
];
const desktop: Platform[] = [
  mac,
  ['windows', /^Windows NT [\d.]+; Win64; x64$/],
  ['linux', /^X11; Linux x86_64$/],
];
const chromebook: Platform = ['chromebook', /^X11; CrOS x86_64 [\d.]+$/];
const android: Platform = ['android', /^Linux; Android [\d.]+; [\w .-]+$/];
const firefox: Platform[] = [
  ['mac', /^Macintosh; Intel Mac OS X [\d.]+; rv:[\d.]+$/],
  ['windows', /^Windows NT [\d.]+; (Win64; x64; )?rv:[\d.]+$/],
  ['linux', /^X11; (Ubuntu; )?Linux (x86_64|i686); rv:[\d.]+$/],
  ['android', /^Android [\d.]+; (Mobile|Tablet); rv:[\d.]+$/],
];

// What follows the platform, without version numbers. An extra word means another browser or an in-app one.
const browsers = new Map<string, [browser: string, platforms: Platform[]]>([
  ['Gecko Firefox', ['firefox', firefox]],
  ['AppleWebKit (KHTML, like Gecko) Version Mobile Safari', ['safari', ios]],
  ['AppleWebKit (KHTML, like Gecko) CriOS Mobile Safari', ['chrome', ios]],
  ['AppleWebKit (KHTML, like Gecko) FxiOS Mobile Safari', ['firefox', ios]],
  ['AppleWebKit (KHTML, like Gecko) EdgiOS Version Mobile Safari', ['edge', ios]],
  ['AppleWebKit (KHTML, like Gecko) Version Safari', ['safari', [mac]]],
  ['AppleWebKit (KHTML, like Gecko) CriOS Version Safari', ['chrome', [mac]]],
  ['AppleWebKit (KHTML, like Gecko) Chrome Safari', ['chrome', [...desktop, chromebook, android]]],
  ['AppleWebKit (KHTML, like Gecko) Chrome Mobile Safari', ['chrome', [android]]],
  ['AppleWebKit (KHTML, like Gecko) Chrome Safari Edg', ['edge', desktop]],
  ['AppleWebKit (KHTML, like Gecko) Chrome Safari EdgA', ['edge', [android]]],
  ['AppleWebKit (KHTML, like Gecko) Chrome Mobile Safari EdgA', ['edge', [android]]],
  ['AppleWebKit (KHTML, like Gecko) SamsungBrowser Chrome Safari', ['samsung', [android]]],
  ['AppleWebKit (KHTML, like Gecko) SamsungBrowser Chrome Mobile Safari', ['samsung', [android]]],
]);

/** A short code such as `safari/iphone`, for display only: the caller can send any text. */
export function signInDevice(userAgent: string | undefined, manyTouchPoints = false): string | undefined {
  if (!userAgent || userAgent.length > 512) return undefined;
  const [, platform, products] = /^Mozilla\/5\.0 \(([^()]+)\) (.+)$/.exec(userAgent) ?? [];
  if (!platform || !products) return undefined;
  const [browser, platforms] = browsers.get(products.replace(/\/\d[\w.]*/g, '')) ?? [];
  const device = platforms?.find(([, pattern]) => pattern.test(platform))?.[0];
  if (!device) return undefined;
  if (!manyTouchPoints) return `${browser}/${device}`;
  // An iPad's browser can say Macintosh, and Chrome on a large Android tablet says Linux; touch points tell them apart.
  return `${browser}/${device === 'mac' ? 'ipad' : browser === 'chrome' && device === 'linux' ? 'android' : device}`;
}
