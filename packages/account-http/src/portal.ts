import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { servedForms, type AccountHttpConfig } from './config.ts';
export type PortalAssets = ReadonlyMap<string, {body: Uint8Array; contentType: string}>;
export const securityHeaders = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
};
export function portalSecurityHeaders(testBillingMethods=false, turnstile=false){
  const headers = testBillingMethods ? {...securityHeaders,'Content-Security-Policy':"default-src 'none'; script-src 'self' https://gateway.sumup.com; connect-src 'self' https://api.sumup.com https://gateway.sumup.com https://js.sumup.com; frame-src 'self' https://gateway.sumup.com https://api.sumup.com https://eu-test.oppwa.com https://test.oppwa.com https://test.ppipe.net; style-src 'self' 'unsafe-inline'; img-src 'self' https://static.sumup.com; base-uri 'none'; form-action 'self' https://eu-test.oppwa.com; frame-ancestors 'none'; object-src 'none'"} : securityHeaders;
  if (!turnstile) return headers;
  const source = 'https://challenges.cloudflare.com';
  let policy = headers['Content-Security-Policy'].replace(/script-src [^;]+/, directive => `${directive} ${source}`);
  policy = policy.includes('frame-src ') ? policy.replace(/frame-src [^;]+/, directive => `${directive} ${source}`)
    : `${policy}; frame-src ${source}`;
  return {...headers, 'Content-Security-Policy': policy};
}

function withTags(page: ReturnType<PortalAssets['get']>, tags: string) {
  const html = page && Buffer.from(page.body).toString('utf8');
  if (!html || !/<\/head>/i.test(html)) throw new Error('Invalid portal build');
  return {...page, body: Buffer.from(html.replace(/<\/head>/i, () => `${tags}</head>`))};
}
const meta = (name: string, content: string) =>
  `<meta name="${name}" content="${content.replace(/[&"<>]/g, character => `&#${character.charCodeAt(0)};`)}">`;

/** The portal's document says which of the two public forms are served. Each served form has its own document. */
export function contactPortalAssets(assets: PortalAssets, config: Pick<AccountHttpConfig, 'contactEmail' | 'company' | 'production' | 'turnstile'>) {
  const served = servedForms(config), forms = new Map<string, ReturnType<typeof withTags>>();
  if (!served.report) return {assets, forms};
  const index = withTags(assets.get('/index.html'), meta('report-page', 'true') + (served.contact ? meta('contact-page', 'true') : ''));
  const tagged = new Map(assets).set('/index.html', index);
  const page = config.turnstile ? turnstilePortalAssets(tagged, config.turnstile.siteKey).request : index;
  forms.set('/report', page);
  if (served.contact) forms.set('/contact', withTags(page, meta('contact-details', JSON.stringify({email: config.contactEmail, company: config.company}))));
  return {assets: tagged, forms};
}

export function turnstilePortalAssets(assets: PortalAssets, siteKey: string) {
  const index = assets.get('/index.html');
  const enabled = '<meta name="turnstile-enabled" content="true">';
  const document = (tags: string) => withTags(index, tags);
  return {standard: document(enabled), request: document(`${enabled}<meta name="turnstile-site-key" content="${siteKey}">`)};
}

export async function loadPortalAssets(directory: string): Promise<PortalAssets> {
  const assets = new Map<string, {body: Uint8Array; contentType: string}>();
  for (const [name, contentType] of [['index.html', 'text/html'], ['app.js', 'text/javascript'], ['app.css', 'text/css'], ['backup-download-worker.js', 'text/javascript'], ['venue-dns-pdf.js', 'text/javascript']] as const) {
    const body = await readFile(join(directory, name));
    if (!body.length || body.length > 4 * 1024 * 1024) throw new Error('Invalid portal build');
    assets.set(`/${name}`, {body, contentType: `${contentType}; charset=utf-8`});
  }
  return assets;
}
const resourceId = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const accountDocument = new RegExp(
  '^/account/(?:venues/' + resourceId + '(?:/(?:backups|remote-access|details|email|translation|reports|requests|diagnostics|remove))?|(?:remote-access|business)/' + resourceId + ')$'
);
const documents = new Set(['/operator/actions', '/', '/signup', '/login', '/connect-box', '/receive-business', '/forgot-password', '/reset-password', '/account', '/account/settings', '/account/settings/alerts', '/account/business', '/account/venues', '/account/remote-access', '/account/billing', '/account/staff-history', '/connect', '/recover']);
const errors = {
  en: {
    400: ['Invalid address', 'This address is not valid. Check the link and try again.'],
    404: ['Page not found', 'This page does not exist.'],
    405: ['Page unavailable', 'This page cannot be opened this way.'],
    503: ['Service unavailable', 'Waitron Cloud is temporarily unavailable. Try again shortly.'],
    return: 'Return to Waitron Cloud',
  },
  es: {
    400: ['Dirección no válida', 'Esta dirección no es válida. Comprueba el enlace y vuelve a intentarlo.'],
    404: ['Página no encontrada', 'Esta página no existe.'],
    405: ['Página no disponible', 'Esta página no se puede abrir de esta forma.'],
    503: ['Servicio no disponible', 'Waitron Cloud no está disponible temporalmente. Vuelve a intentarlo en unos instantes.'],
    return: 'Volver a Waitron Cloud',
  },
} as const;
function preferredLocale(header: string | null): 'en' | 'es' {
  const choices = (header ?? '').split(',').flatMap((part, index) => {
    const [rawTag, ...parameters] = part.trim().toLowerCase().split(';');
    const language = rawTag!.split('-')[0]!;
    const locale = ['es', 'ca', 'gl', 'eu'].includes(language) ? 'es' : language;
    if (locale !== 'en' && locale !== 'es') return [];
    const qualityParameter = parameters.map(value => value.trim()).find(value => value.startsWith('q='));
    const quality = qualityParameter === undefined ? 1 : Number(qualityParameter.slice(2));
    if (!Number.isFinite(quality) || quality <= 0 || quality > 1) return [];
    return [{locale, quality, index} as const];
  });
  choices.sort((left, right) => right.quality - left.quality || left.index - right.index);
  return choices[0]?.locale ?? 'en';
}
export function portalErrorResponse(request: Request, status: 400 | 404 | 405 | 503, testBillingMethods=false): Response {
  const locale = preferredLocale(request.headers.get('accept-language'));
  const copy = errors[locale]; const [title, detail] = copy[status];
  const encoded = new TextEncoder().encode(`<!doctype html><html lang="${locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${title} · Waitron Cloud</title><style>body{font-family:system-ui,sans-serif;line-height:1.5;margin:0}main{box-sizing:border-box;max-width:32rem;margin:10vh auto;padding:1.5rem}h1{line-height:1.2}a{text-underline-offset:.15em}</style><main><h1>${title}</h1><p>${detail}</p><p><a href="/">${copy.return}</a></p></main></html>`);
  return new Response(request.method === 'HEAD' ? null : encoded, {status, headers: {
    ...portalSecurityHeaders(testBillingMethods), 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(encoded.byteLength),
    ...(status === 405 ? {Allow: 'GET, HEAD'} : {}),
    ...(status === 503 ? {'Retry-After': '1'} : {}),
  }});
}
export function portalResponse(request: Request, assets: PortalAssets, testBillingMethods=false, setupPairing=false, turnstile?: ReturnType<typeof turnstilePortalAssets>,operatorVenues=false, forms?: ReturnType<typeof contactPortalAssets>['forms']): Response {
  const url = new URL(request.url);
  const failure = (status: 400 | 404 | 405) => portalErrorResponse(request, status, testBillingMethods);
  const pairingLink = setupPairing && url.pathname === '/login' && url.searchParams.size === 4
    && ['request_id', 'state', 'code_challenge'].every(key => url.searchParams.getAll(key).length === 1)
    && url.searchParams.get('code_challenge_method') === 'S256';
  if (url.search && !pairingLink && !(testBillingMethods && url.pathname === '/account/billing/bank-return') && !['/signup', '/reset-password'].includes(url.pathname)) return failure(400);
  if (!['GET', 'HEAD'].includes(request.method)) return failure(405);
  if(testBillingMethods && ['/account/billing/bank-return','/account/billing/bank-return.js'].includes(url.pathname)){
    const script=url.pathname.endsWith('.js');
    const body=script ? "if(window===window.top)location.replace('/account/billing')"
      : '<!doctype html><meta charset="utf-8"><script src="/account/billing/bank-return.js"></script>';
    return new Response(request.method==='HEAD'?null:body,{headers:{...securityHeaders,
      'Content-Type':script?'text/javascript':'text/html; charset=utf-8',
      'Content-Security-Policy':script?securityHeaders['Content-Security-Policy']:"default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"}});
  }
  const form = forms?.get(url.pathname);
  const document=documents.has(url.pathname)||accountDocument.test(url.pathname)||operatorVenues&&url.pathname==='/operator/venues'
    || testBillingMethods && url.pathname === '/account/billing/paid-plan';
  const worker = url.pathname === '/backup-download-worker.js';
  const key = document ? '/index.html' : worker || ['/app.js', '/app.css', '/venue-dns-pdf.js'].includes(url.pathname) ? url.pathname : '';
  const showTurnstile = !!turnstile && (!!form || ['/forgot-password', '/connect-box'].includes(url.pathname) ||
    url.pathname === '/signup' && !url.searchParams.has('token'));
  const asset = form ?? (key === '/index.html' && turnstile ? (showTurnstile ? turnstile.request : turnstile.standard) : assets.get(key));
  if (!asset) return failure(404);
  // Stream shared bytes to avoid materializing a separate body for each connection.
  const body = request.method === 'HEAD' ? null : new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(asset.body); controller.close(); },
  });
  return new Response(body, {headers: {
    ...(worker ? {...securityHeaders, 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'"}
      : portalSecurityHeaders(testBillingMethods, showTurnstile)), 'Content-Type': asset.contentType, 'Content-Length': String(asset.body.byteLength),
  }});
}
