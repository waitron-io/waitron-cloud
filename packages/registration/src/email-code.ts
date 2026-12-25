import {createHash, createHmac, randomBytes} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import type {AccountLocale, AccountSignInCheck} from './account-input.ts';
import type {EmailDeliveryContext, EmailDeliveryReceipt} from './email-delivery.ts';
import type {EmailOutbox} from './email-outbox.ts';
import {signInCodeHash} from './sign-in-check.ts';
import {transaction} from './transaction.ts';

const lifetimeMs = 30 * 60_000, resendMs = 60_000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** SQL for a code that still works, on a cloud_email_codes row. */
export const emailCodeLive = 'proved_at IS NULL AND consumed_at IS NULL AND attempts<10 AND expires_at>clock_timestamp()';

export interface EmailCodeMailer {
  sendEmailCode(message: AccountSignInCheck, context?: EmailDeliveryContext): Promise<void | EmailDeliveryReceipt>;
}
export interface EmailCodeReply {token: string; expiresAt: string; resendInSeconds: number}
export interface EmailCodeRequest {
  email: string;
  /** What an earlier reply gave this browser. */
  token?: string;
  locale: AccountLocale;
  /** False keeps the same record and gives the same answer, but sends nothing. */
  deliver: boolean;
}

class CodeEnded extends Error {}

/** Codes that prove an email address before Cloud says whether it has an account. */
export class EmailCodeStore {
  readonly #pool: Pool;
  readonly #outbox: EmailOutbox;
  readonly #secret: Buffer;
  constructor(pool: Pool, outbox: EmailOutbox, secret: string) {
    this.#pool = pool; this.#outbox = outbox; this.#secret = Buffer.from(secret, 'hex');
  }

  /** The queue forgets a sent email, so sending a code again means working it out again from the browser's token. */
  #code(token: string): string {
    const mac = createHmac('sha256', this.#secret).update(JSON.stringify(['cloud-email-code-v1', token])).digest();
    return (mac.readUIntBE(0, 6) % 1_000_000).toString().padStart(6, '0');
  }

  /** `admit` counts once for each email and refuses by throwing, which also undoes whatever it counted.
   * It runs again, as fresh, when the held code ends while it waits. */
  async request(input: EmailCodeRequest, admit: (client: PoolClient, fresh: boolean) => Promise<void>): Promise<EmailCodeReply> {
    try { return await this.#request(input, admit); }
    catch (error) { if (!(error instanceof CodeEnded)) throw error; }
    return this.#request(input, admit);
  }

  #request(input: EmailCodeRequest, admit: (client: PoolClient, fresh: boolean) => Promise<void>): Promise<EmailCodeReply> {
    const {email, locale, deliver} = input;
    return transaction(this.#pool, async client => {
      const held = input.token === undefined ? undefined : (await client.query(`SELECT code_hash,sent_at,expires_at,
        ${emailCodeLive} AS live
        FROM cloud_email_codes WHERE token_hash=$1 AND email=$2 FOR UPDATE`, [digest(input.token), email])).rows[0];
      const now: Date = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
      const again = held?.live && signInCodeHash(input.token!, this.#code(input.token!)) === held.code_hash;
      const token = again ? input.token! : randomBytes(32).toString('base64url');
      const expiresAt = (again ? held.expires_at as Date : new Date(now.getTime() + lifetimeMs)).toISOString();
      const waitMs = again ? held.sent_at.getTime() + resendMs - now.getTime() : 0;
      if (waitMs > 0) return {token, expiresAt, resendInSeconds: Math.ceil(waitMs / 1000)};
      await admit(client, !again);
      const code = this.#code(token);
      if (again) {
        const {rowCount} = await client.query(`UPDATE cloud_email_codes SET sent_at=$2 WHERE token_hash=$1 AND ${emailCodeLive}`, [digest(token), now]);
        if (!rowCount) throw new CodeEnded();
      } else await client.query(`INSERT INTO cloud_email_codes(token_hash,email,code_hash,created_at,sent_at,expires_at)
        VALUES($1,$2,$3,$4,$4,$5)`, [digest(token), email, signInCodeHash(token, code), now, expiresAt]);
      if (deliver) await this.#outbox.enqueue(client, 'email_code', {email, token, code, expiresAt, locale});
      return {token, expiresAt, resendInSeconds: resendMs / 1000};
    });
  }
}
