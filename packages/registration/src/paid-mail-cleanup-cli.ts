import {Pool} from 'pg';
import {cleanPaidMailHistory, runPaidMailCleanup} from './paid-mail-cleanup.ts';

const stop = new AbortController();
const shutdown = () => stop.abort();
const reportFailure = () => console.error('Paid mail history cleanup failed');
let pool: Pool | undefined;
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
try {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || process.argv.length !== 2) throw new Error();
  const connection = new Pool({connectionString, max: 1, connectionTimeoutMillis: 5000,
    statement_timeout: 5000, query_timeout: 6000});
  pool = connection;
  pool.on('error', reportFailure);
  await runPaidMailCleanup(stop.signal, signal => cleanPaidMailHistory(connection, signal, () => {
    console.error('Paid mail history cleanup left work for the next pass');
  }), reportFailure);
} catch {
  reportFailure();
  process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', shutdown);
  process.removeListener('SIGTERM', shutdown);
  await pool?.end();
}
