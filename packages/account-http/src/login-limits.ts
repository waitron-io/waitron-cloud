import type {PoolClient} from 'pg';
import type {FactorPolicy} from './config.ts';
import {AccountHttpError} from './errors.ts';
import type {AccountRateLimiter, RateRule} from './rate-limit.ts';

/** What every password sign-in spends, whether its emailed code comes before the password or after. */
export function loginLimits(limiter: AccountRateLimiter, consume: (rules: RateRule[]) => Promise<void>, policy: FactorPolicy | null) {
  return {
    connection: (ip: string) => consume([{scope: 'login-ip', subject: ip, limit: 10, windowSeconds: 60}]),
    async address(email: string) {
      await consume([{scope: 'login-email', subject: email, limit: 30, windowSeconds: 900}]);
      if (policy) await consume([{scope: 'factor-login-email', subject: email, ...policy.loginAccount}]);
    },
    account: policy ? async (accountId: string, client: PoolClient) => {
      const decision = await limiter.consume([{scope: 'factor-login-account', subject: accountId, ...policy.loginAccount}], client);
      if (!decision.allowed) return new AccountHttpError(429, 'rate_limited', decision.retryAfterSeconds);
    } : undefined,
  };
}
export type LoginLimits = ReturnType<typeof loginLimits>;
