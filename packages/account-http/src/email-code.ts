import type {Context} from 'hono';
import {setTimeout as delay} from 'node:timers/promises';
import type {Pool} from 'pg';
import {EmailCodeStore, normaliseEmail, validLocale, type EmailOutbox} from '@waitron-cloud/registration';
import type {validateConfig} from './config.ts';
import {AccountHttpError} from './errors.ts';
import {setupPairingRequest, type SetupPairingAccess} from './pairing.ts';
import type {AccountRateLimiter} from './rate-limit.ts';
import {readBoundedJsonObject} from './request.ts';
import {admitSignupRequest, dailyRules} from './signup-limits.ts';
import type {createTurnstileGuard} from './turnstile.ts';

type Options = {
  pool: Pool; outbox: EmailOutbox; config: ReturnType<typeof validateConfig>; ip: string; limiter: AccountRateLimiter;
  verifyBrowser?: ReturnType<typeof createTurnstileGuard>; setupPairing: SetupPairingAccess | undefined;
};
const steps = {request: requestCode, check: checkCode};
const isToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export async function emailCodeResponse(c: Context, options: Options): Promise<Response> {
  const {pool, config, setupPairing} = options;
  const name = c.req.path.slice('/api/account/email-code/'.length);
  if (!setupPairing || !Object.hasOwn(steps, name)) throw new AccountHttpError(404, 'not_found');
  if (c.req.method !== 'POST') throw new AccountHttpError(405, 'method_not_allowed');
  if (c.req.header('origin') !== config.portalOrigin) throw new AccountHttpError(403, 'forbidden');
  const {setupPairing: named, ...body} = await readBoundedJsonObject(c.req.raw);
  const pairing = setupPairingRequest(pool, setupPairing, named);
  if (!pairing) throw new AccountHttpError(400, 'invalid_input');
  return steps[name as keyof typeof steps](c, options, body, pairing);
}

/** Holds every answer, a refusal too, for as long as the others. */
async function sameWait(answer: () => Promise<Response>): Promise<Response> {
  const started = performance.now();
  try { return await answer(); }
  finally { await delay(Math.max(0, 300 - (performance.now() - started))); }
}
function requireFields(body: Record<string, unknown>, fields: string[]) {
  if (Object.keys(body).some(field => !fields.includes(field))) throw new AccountHttpError(400, 'invalid_input');
}
type Pairing = NonNullable<ReturnType<typeof setupPairingRequest>>;

async function requestCode(c: Context, options: Options, body: Record<string, unknown>, pairing: Pairing): Promise<Response> {
  const {pool, outbox, config, ip, limiter, verifyBrowser} = options;
  requireFields(body, ['email', 'token', 'locale', 'turnstileToken']);
  const email = normaliseEmail(body.email), {token, locale = 'en', turnstileToken} = body;
  if (!email || !validLocale(locale) || token !== undefined && !isToken(token)
    || turnstileToken !== undefined && typeof turnstileToken !== 'string') throw new AccountHttpError(400, 'invalid_input');
  await pairing.requireOpen();
  await verifyBrowser?.(ip, 'email_code', turnstileToken);
  return sameWait(async () => {
    await admitSignupRequest(limiter, config.signupLimits, ip);
    const deliver = !config.signupEmail || email === config.signupEmail;
    return c.json(await new EmailCodeStore(pool, outbox, config.rateKey).request({email, token, locale, deliver}, async (client, fresh) => {
      const {daily} = await dailyRules(client), here = JSON.stringify([ip, email]);
      const connection = [daily('email-code-connection', here, 5), ...(fresh ? [daily('email-code-new', here, 3)] : [])];
      // The connection goes first, so a blocked one never waits on the address everybody else is using.
      for (const rules of [connection, [daily('email-code-address', email, 10)]])
        if (!(await limiter.consume(rules, client)).allowed) throw new AccountHttpError(429, 'email_code_limited');
    }), 202);
  });
}

async function checkCode(c: Context, {pool, outbox, config}: Options, body: Record<string, unknown>, pairing: Pairing): Promise<Response> {
  requireFields(body, ['token', 'code']);
  const {token, code} = body;
  if (!isToken(token) || code !== undefined && (typeof code !== 'string' || !/^[0-9]{6}$/.test(code))) throw new AccountHttpError(400, 'invalid_input');
  await pairing.requireOpen();
  return sameWait(async () => c.json(await new EmailCodeStore(pool, outbox, config.rateKey).check(token, code)));
}
