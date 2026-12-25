import assert from 'node:assert/strict';
import type {Pool} from 'pg';
import type {EmailWorker, createLocalAccountMailer} from '@waitron-cloud/registration';

type Mailer = ReturnType<typeof createLocalAccountMailer>;
type Event = {kind?: string; result: string; ms: number};
const allowed = (value: unknown, values: readonly string[]) => typeof value === 'string' && values.includes(value) ? value : 'other';
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? value : null;

export function createMailCapture(options: {pool: Pick<Pool, 'connect'>; inbox: string; mailer: Omit<Mailer,'sendSignInCheck'|'sendEmailCode'|'sendEmailChange'|'sendEmailChanged'> & Partial<Pick<Mailer,'sendSignInCheck'|'sendEmailCode'|'sendEmailChange'|'sendEmailChanged'>>}) {
  const workerEvents: Event[] = [], smtpEvents: Event[] = [];
  const record = (events: Event[], result: string, started: number, kind?: string) => {
    events.push({...(kind ? {kind} : {}), result, ms: Math.round(performance.now() - started)});
    if (events.length > 20) events.shift();
  };
  function observe<T extends keyof Mailer>(method: T, kind: string): Mailer[T] {
    return (async (...args: Parameters<NonNullable<Mailer[T]>>) => {
      const started = performance.now();
      try {
        const result = await (options.mailer[method] as (...args: Parameters<NonNullable<Mailer[T]>>) => ReturnType<NonNullable<Mailer[T]>>)(...args);
        record(smtpEvents, 'accepted', started, kind); return result;
      } catch (error) {record(smtpEvents, 'rejected', started, kind); throw error;}
    }) as Mailer[T];
  }
  let reading = false;
  async function readOutbox() {
    // A timed-out acquisition still belongs to the shared pool; never queue another behind it.
    if (reading) throw new Error('Mail evidence unavailable');
    reading = true;
    const deadline = performance.now() + 1000;
    let expired = false, timer: ReturnType<typeof setTimeout> | undefined;
    const read = (async () => {
      try {
        const client = await options.pool.connect();
        const remaining = Math.ceil(deadline - performance.now());
        // Return a late client without issuing a stale diagnostic query.
        if (expired || remaining <= 0) {client.release(); throw new Error('Mail evidence unavailable');}
        let failed = false;
        // pg also emits transport failures as client events while rejecting the query.
        const connectionError = () => {};
        client.once('error', connectionError);
        try {
          const query = {text: `SELECT kind, status, attempts, failures, last_error, transport,
            message_id IS NOT NULL AS has_message_id FROM email_outbox ORDER BY created_at, id LIMIT 20`, query_timeout: remaining};
          return await client.query<Record<string, unknown>>(query);
        } catch (error) {failed = true; throw error;}
        finally {client.removeListener('error', connectionError); client.release(failed);}
      } finally {reading = false;}
    })();
    try {
      return await Promise.race([read, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {expired = true; reject(new Error('Mail evidence unavailable'));}, 1000);
      })]);
    } finally {clearTimeout(timer);}
  }
  async function evidence(boundary: object = {}) {
    let outbox: unknown = 'unavailable';
    try {
      const {rows} = await readOutbox();
      // Allow only known states and counts; no row IDs, payloads, recipients or raw errors.
      outbox = rows.map(row => ({
        kind: allowed(row.kind, ['verification', 'password_reset', 'password_changed', 'service_alert', 'sign_in_check', 'email_change', 'email_changed', 'operator_notice','owner_transfer','email_recovery','email_code']),
        status: allowed(row.status, ['pending', 'processing', 'sent', 'expired', 'cancelled', 'failed']),
        attempts: count(row.attempts), failures: count(row.failures),
        lastError: row.last_error === null ? null : allowed(row.last_error, ['payload_unavailable', 'attempts_exhausted',
          'delivery_failed', 'delivery_timeout', 'delivery_deferred', 'delivery_rejected', 'delivery_configuration']),
        transport: row.transport === null ? 'none' : allowed(row.transport, ['smtp']), hasMessageId: row.has_message_id === true,
      }));
    } catch { /* Diagnostics must preserve the lookup assertion even when the database is unavailable. */ }
    return {...boundary, worker: workerEvents, smtp: smtpEvents, outbox};
  }
  const diagnostic = async (boundary: object) => `Mail capture: ${JSON.stringify(await evidence(boundary))}`;
  return {
    evidence,
    mailer: {...(options.mailer.sendEmailCode?{sendEmailCode:observe('sendEmailCode','email_code')}:{}),...(options.mailer.sendEmailRecovery?{sendEmailRecovery:observe('sendEmailRecovery','email_recovery')}:{}),...(options.mailer.sendOwnerTransfer?{sendOwnerTransfer:observe('sendOwnerTransfer','owner_transfer')}:{}),...(options.mailer.sendOperatorNotice?{sendOperatorNotice:observe('sendOperatorNotice','operator_notice')}:{}),sendEmailChange: observe('sendEmailChange','email_change'),sendEmailChanged:observe('sendEmailChanged','email_changed'),sendVerification: observe('sendVerification', 'verification'), sendPasswordReset: observe('sendPasswordReset', 'password_reset'),
      sendSignInCheck: observe('sendSignInCheck', 'sign_in_check'), sendPasswordChanged: observe('sendPasswordChanged', 'password_changed'), sendServiceAlert: observe('sendServiceAlert', 'service_alert')},
    async runOnce(worker: Pick<EmailWorker, 'runOnce'>) {
      const started = performance.now();
      try {const handled = await worker.runOnce(); record(workerEvents, handled ? 'handled' : 'idle', started); return handled;}
      catch (error) {record(workerEvents, 'failed', started); throw error;}
    },
    async tokenFromMail(email: string, subject: string) {
      const response = await fetch(`${options.inbox}/api/v1/messages`);
      const list = await response.json() as {messages: {ID: string; Subject: string; To: {Address: string}[]}[]};
      const found = list.messages.find(message => message.Subject === subject && message.To.some(to => to.Address === email));
      const inbox = {status: response.status, listed: list.messages.length,
        subjectMatches: list.messages.filter(message => message.Subject === subject).length,
        recipientMatches: list.messages.filter(message => message.To.some(to => to.Address === email)).length,
        combinedMatches: list.messages.filter(message => message.Subject === subject && message.To.some(to => to.Address === email)).length};
      assert.ok(found, found ? undefined : await diagnostic({stage: 'listing', inbox}));
      const detail = await fetch(`${options.inbox}/api/v1/message/${found.ID}`);
      const mail = await detail.json() as {Text: string};
      const token = mail.Text.match(/token=([A-Za-z0-9_-]{43})/)?.[1];
      assert.ok(token, token ? undefined : await diagnostic({stage: 'token', inbox, detailStatus: detail.status})); return token;
    },
  };
}
