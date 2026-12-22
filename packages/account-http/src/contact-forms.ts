import type {Context} from 'hono';
import type {Pool} from 'pg';
import {publicMenuUrl} from '@waitron-cloud/remote-access/guest-menu';
import {normaliseEmail, transaction, validContactMessage, validLocale, type ContactMessage, type EmailOutbox} from '@waitron-cloud/registration';
import {servedForms, type AccountHttpConfig} from './config.ts';
import {AccountHttpError} from './errors.ts';
import type {AccountRateLimiter, RateRule} from './rate-limit.ts';
import {readBoundedJsonObject} from './request.ts';
import type {createTurnstileGuard} from './turnstile.ts';

const fields = {
  report: {required: ['address', 'explanation', 'childAbuse', 'goodFaith', 'locale'], optional: ['name', 'email', 'turnstileToken']},
  contact: {required: ['message', 'email', 'locale'], optional: ['turnstileToken']},
} as const;

/** Text without its outer spaces, or null when absent. A line break at either end is left for the checks to refuse. */
function typed(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string') throw new AccountHttpError(400, 'invalid_input');
  return value.replace(/^ +| +$/g, '') || null;
}

/** Both forms are for anyone, so no session or cookie is read. */
export async function contactFormResponse(c: Context, options: {
  pool: Pool; outbox: EmailOutbox; config: Pick<AccountHttpConfig, 'portalOrigin' | 'production' | 'contactEmail' | 'company'>; operatorAccountId?: string; ip: string;
  consume(rules: RateRule[]): Promise<void>; limiter: AccountRateLimiter; verifyBrowser?: ReturnType<typeof createTurnstileGuard>;
}): Promise<Response> {
  const {pool, outbox, config, ip, consume, limiter, verifyBrowser} = options;
  const form = c.req.path === '/api/report' ? 'report' : 'contact';
  if (!servedForms(config)[form]) throw new AccountHttpError(404, 'not_found');
  if (c.req.method !== 'POST') throw new AccountHttpError(405, 'method_not_allowed');
  if (c.req.header('origin') !== config.portalOrigin) throw new AccountHttpError(403, 'forbidden');
  const body = await readBoundedJsonObject(c.req.raw, 32768), {required, optional} = fields[form];
  const allowed: readonly string[] = [...required, ...optional], report = form === 'report';
  const email = typed(body.email), from = email === null ? null : /\p{Cc}/u.test(email) ? undefined : normaliseEmail(email);
  const token = typed(body.turnstileToken), {locale} = body;
  const message = {email: config.contactEmail!, form, text: typed(report ? body.explanation : body.message), from,
    name: report ? typed(body.name) : null, address: report ? typed(body.address) : null,
    childAbuse: report ? body.childAbuse : false, sentAt: new Date().toISOString(), locale} as ContactMessage;
  if (required.some(field => !(field in body)) || Object.keys(body).some(field => !allowed.includes(field))
    || !validLocale(locale) || report && body.goodFaith !== true || !validContactMessage(message)) throw new AccountHttpError(400, 'invalid_input');
  await verifyBrowser?.(ip, form, token ?? undefined);
  await consume([{scope: `${form}-ip`, subject: ip, limit: 10, windowSeconds: 900}]);
  const menuUrl = await transaction(pool, async client => {
    // Anyone can type another person's address, so a spent allowance leaves out the receipt and never refuses the report.
    const receipt = report && message.from && (await limiter.consume([{scope: 'report-receipt', subject: message.from.replace(/\+.*@/, '@'), limit: 10, windowSeconds: 86400}], client)).allowed;
    await outbox.enqueueContactMessage(client, message, options.operatorAccountId || undefined);
    if (!report) return;
    if (receipt) await outbox.enqueue(client, 'report_receipt', {email: message.from!, sentAt: message.sentAt, locale: message.locale});
    return publicMenuUrl(client, message.address!);
  });
  return c.json({status: 'accepted', ...(menuUrl && {menuUrl})}, 202);
}
