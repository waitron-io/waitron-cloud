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

const fields = ['email', 'token', 'locale', 'turnstileToken', 'setupPairing'];

export async function emailCodeResponse(c: Context, options: {
  pool: Pool; outbox: EmailOutbox; config: ReturnType<typeof validateConfig>; ip: string; limiter: AccountRateLimiter;
  verifyBrowser?: ReturnType<typeof createTurnstileGuard>; setupPairing: SetupPairingAccess | undefined;
}): Promise<Response> {
  const {pool, outbox, config, ip, limiter, verifyBrowser, setupPairing} = options;
  if (!setupPairing || c.req.path !== '/api/account/email-code/request') throw new AccountHttpError(404, 'not_found');
  if (c.req.method !== 'POST') throw new AccountHttpError(405, 'method_not_allowed');
  if (c.req.header('origin') !== config.portalOrigin) throw new AccountHttpError(403, 'forbidden');
  const body = await readBoundedJsonObject(c.req.raw);
  const email = normaliseEmail(body.email), {token, locale = 'en', turnstileToken} = body;
  const pairing = setupPairingRequest(pool, setupPairing, body.setupPairing);
  if (!email || !pairing || Object.keys(body).some(field => !fields.includes(field)) || !validLocale(locale)
    || token !== undefined && (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token))
    || turnstileToken !== undefined && typeof turnstileToken !== 'string') throw new AccountHttpError(400, 'invalid_input');
  await pairing.requireOpen();
  await verifyBrowser?.(ip, 'email_code', turnstileToken);
  const started = performance.now();
  try {
    await admitSignupRequest(limiter, config.signupLimits, ip);
    const deliver = !config.signupEmail || email === config.signupEmail;
    return c.json(await new EmailCodeStore(pool, outbox, config.rateKey).request({email, token, locale, deliver}, async (client, fresh) => {
      const {daily} = await dailyRules(client), here = JSON.stringify([ip, email]);
      const connection = [daily('email-code-connection', here, 5), ...(fresh ? [daily('email-code-new', here, 3)] : [])];
      // The connection goes first, so a blocked one never waits on the address everybody else is using.
      for (const rules of [connection, [daily('email-code-address', email, 10)]])
        if (!(await limiter.consume(rules, client)).allowed) throw new AccountHttpError(429, 'email_code_limited');
    }), 202);
  } finally {await delay(Math.max(0, 300 - (performance.now() - started)));}
}
