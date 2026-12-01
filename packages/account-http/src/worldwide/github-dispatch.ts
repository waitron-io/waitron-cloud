import {createPrivateKey, sign} from 'node:crypto';
import {AccountHttpError} from '../errors.ts';

type Release = {country: string; release_sha: string};
export type DispatchRelease = (release: Release) => Promise<string>;
type AppCredentials = {clientId: string; installationId: string; privateKey: string};
const repository = 'waitron-io/waitron-cloud';

export function createGitHubDispatch({clientId, installationId, privateKey}: AppCredentials, fetcher: typeof fetch = fetch): DispatchRelease {
  const key = createPrivateKey(privateKey);
  if (!/^[A-Za-z0-9._-]+$/.test(clientId) || !/^[1-9][0-9]*$/.test(installationId) || key.asymmetricKeyType !== 'rsa') {
    throw new Error('Invalid console GitHub App configuration');
  }

  async function post(path: string, credential: string, body: object, status: number, signal: AbortSignal) {
    const response = await fetcher('https://api.github.com' + path, {
      method: 'POST', redirect: 'error', signal,
      headers: {authorization: 'Bearer ' + credential, accept: 'application/vnd.github+json',
        'content-type': 'application/json', 'x-github-api-version': '2026-03-10'},
      body: JSON.stringify(body),
    });
    const reader = response.body?.getReader();
    try {
      if (response.status !== status) throw new Error('Unexpected GitHub status', {cause: response.status});
      if (!reader) throw new Error();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 65536) throw new Error();
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } finally {
      void reader?.cancel().catch(() => undefined);
    }
  }

  return async release => {
    let stage = 'installation token';
    try {
      const now = Math.floor(Date.now() / 1000);
      const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');
      const unsigned = encode({alg: 'RS256', typ: 'JWT'}) + '.' + encode({iss: clientId, iat: now - 60, exp: now + 480});
      const jwt = unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url');
      const signal = AbortSignal.timeout(5000);
      const {token} = await post(`/app/installations/${installationId}/access_tokens`, jwt,
        {repositories: ['waitron-cloud'], permissions: {actions: 'write'}}, 201, signal);
      if (typeof token !== 'string' || !token) throw new Error();
      stage = 'workflow dispatch';
      const {workflow_run_id: id} = await post(`/repos/${repository}/actions/workflows/country-release.yml/dispatches`, token,
        {ref: 'main', inputs: release}, 200, signal);
      if (!Number.isSafeInteger(id) || id < 1) throw new Error();
      return `https://github.com/${repository}/actions/runs/${id}`;
    } catch (error) {
      const code = error instanceof Error ? error.cause : undefined;
      const detail = typeof code === 'number' ? 'HTTP ' + code
        : error instanceof DOMException && error.name === 'TimeoutError' ? 'timed out' : 'invalid or unavailable response';
      console.error(`Console GitHub ${stage} failed: ${detail}`);
      throw new AccountHttpError(503, 'unavailable');
    }
  };
}
