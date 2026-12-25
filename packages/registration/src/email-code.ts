import {createHash, createHmac, randomBytes} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import type {AccountLocale, AccountSignInCheck} from './account-input.ts';
import type {EmailDeliveryContext, EmailDeliveryReceipt} from './email-delivery.ts';
import type {EmailOutbox} from './email-outbox.ts';
import type {SetupPairingRequest} from './setup-pairing.ts';
import {signInCodeHash} from './sign-in-check.ts';
import {transaction} from './transaction.ts';

const lifetimeMs = 30 * 60_000, resendMs = 60_000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** SQL for a code that still works, on a cloud_email_codes row. */
export const emailCodeLive = 'proved_at IS NULL AND consumed_at IS NULL AND attempts<10 AND expires_at>clock_timestamp()';
/** SQL for a token whose code was entered, and that no password has used up. */
export const emailCodeProved = 'proved_at IS NOT NULL AND consumed_at IS NULL AND expires_at>clock_timestamp()';

/** `email_code_invalid` leaves the token usable: its code is still to be entered. */
export class EmailCodeError extends Error {
  readonly code: 'email_code_invalid' | 'email_code_ended';
  constructor(code: EmailCodeError['code']) { super(code); this.name = 'EmailCodeError'; this.code = code; }
}
export type EmailCodeAnswer = {account: false} | {account: true; passkey: boolean};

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

  /** Says whether the address has an account, once its code is in. Without a code, answers only a token that is already proved. */
  async check(token: string, setup: Pick<SetupPairingRequest, 'live'>, code?: string): Promise<EmailCodeAnswer> {
    const {email: _, ...answer} = await this.proved(token, setup, code);
    return answer;
  }

  async proved(token: string, setup: Pick<SetupPairingRequest, 'live'>, code?: string): Promise<EmailCodeAnswer & {email: string}> {
    const answer = await transaction<EmailCodeAnswer & {email: string} | EmailCodeError>(this.#pool, async client => {
      const hash = digest(token);
      await client.query('SELECT 1 FROM cloud_email_codes WHERE token_hash=$1 FOR UPDATE', [hash]);
      await setup.live(client);
      // Read after the lock: the code can end, or run out of tries, while this waits.
      const held = (await client.query(`SELECT email,code_hash,${emailCodeLive} AS live,${emailCodeProved} AS proved
        FROM cloud_email_codes WHERE token_hash=$1`, [hash])).rows[0];
      if (!held?.live && !held?.proved) return new EmailCodeError('email_code_ended');
      if (!held.proved) {
        if (code === undefined) return new EmailCodeError('email_code_invalid');
        if (signInCodeHash(token, code) !== held.code_hash) {
          const {rows} = await client.query('UPDATE cloud_email_codes SET attempts=attempts+1 WHERE token_hash=$1 RETURNING attempts<10 AS more', [hash]);
          return new EmailCodeError(rows[0].more ? 'email_code_invalid' : 'email_code_ended');
        }
        await client.query('UPDATE cloud_email_codes SET proved_at=clock_timestamp() WHERE token_hash=$1', [hash]);
      }
      const known = (await client.query(`SELECT EXISTS(SELECT 1 FROM cloud_passkeys p WHERE p.account_id=c.account_id) AS passkey
        FROM cloud_credentials c WHERE c.email=$1`, [held.email])).rows[0];
      return {email: held.email, ...(known ? {account: true, passkey: known.passkey} : {account: false})};
    });
    // Thrown out here, because undoing the transaction would give the try back.
    if (answer instanceof Error) throw answer;
    return answer;
  }

  /** Uses up a proved token, in the transaction of the password it let in. */
  async spend(client: PoolClient, token: string): Promise<void> {
    const {rowCount} = await client.query(`UPDATE cloud_email_codes SET consumed_at=clock_timestamp()
      WHERE token_hash=$1 AND ${emailCodeProved}`, [digest(token)]);
    if (!rowCount) throw new EmailCodeError('email_code_ended');
  }
}
