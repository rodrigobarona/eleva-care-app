import { neonConfig, Pool } from '@neondatabase/serverless';
import { attachDatabasePool } from '@vercel/functions';
import ws from 'ws';

neonConfig.webSocketConstructor = ws;

const IDLE_TIMEOUT_MS = 5_000;

/**
 * A Neon connection pool set up for Vercel functions.
 *
 * Neon suspends an idle database after a few minutes and closes its open
 * connections. A function instance that was paused by Vercel still holds them,
 * and the pool reports the closed connection when the instance wakes up.
 *
 * - `attachDatabasePool` lets Vercel release idle connections before it pauses
 *   the instance, so fewer of them are left open for Neon to close.
 * - The `error` listener handles the ones that still are: the pool drops the
 *   dead connection and opens a new one on the next query. Without a listener
 *   the error is thrown as an uncaught exception.
 */
export function createDatabasePool(connectionString: string, name: string): Pool {
  // After each query Vercel keeps the instance alive this long so the pool can
  // close idle connections; 5 s instead of the 10 s default keeps that short.
  const pool = new Pool({ connectionString, idleTimeoutMillis: IDLE_TIMEOUT_MS });
  pool.on('error', (error: Error & { code?: string }) => {
    console.warn(
      `[db:${name}] Idle connection closed (${error.code ?? 'no code'}): ${error.message}`,
    );
  });
  // Neon's Pool is pg's Pool (it emits `release`), but its type definitions
  // don't list that event, so it doesn't match `DbPool` structurally.
  attachDatabasePool(pool as unknown as Parameters<typeof attachDatabasePool>[0]);
  return pool;
}
