/**
 * Connections to PostgreSQL: one for the length of a piece of work, or a pool for a service.
 */
import pg from 'pg';

export type Client = pg.Client;

/** A connection a pool hands out, given back with `release()`. */
export type PoolClient = pg.PoolClient;

/**
 * The limits of a pool's connections (docs/slices/P0-09.md, "After the review" 3), so that a database that
 * does not answer, or a session that hangs, cannot hold a service for good. The two server limits hold for
 * every statement on the connection, a handler's too; code with a statement that needs longer raises the
 * limit in its own transaction. No limit on the client's side of a statement is set: the driver would leave
 * such a connection in a state nobody knows.
 */
export const POOL_LIMITS = {
  /** Gives up on a connection it cannot open, or take from the pool, within this many milliseconds. */
  connectionTimeoutMillis: 10_000,
  /** TCP keepalive, with the first probe after this many idle milliseconds. */
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  /** The server ends a statement that runs longer than this many milliseconds. */
  statement_timeout: 60_000,
  /** The server ends a session that sits idle inside a transaction for longer than this many milliseconds. */
  idle_in_transaction_session_timeout: 60_000,
} as const;

/**
 * A pool of at most `max` connections to `connectionString`, for a service that runs for long, with the
 * limits of `POOL_LIMITS`. The caller listens to its `error` event and ends it with `end()`.
 *
 * The driver's pool listens to a connection's `error` event only while the connection is idle in the pool,
 * and an `error` event nobody hears ends a Node process. A connection out of the pool raises one when the
 * server ends its session between two statements (at its idle-in-transaction limit, say). This pool passes
 * such an event on to its own `error` event, once per time the connection is taken out, and stops listening
 * when the connection comes back, where the driver's own listener takes over; the next statement on that
 * connection is then refused, and the code that holds it fails as it does from any error.
 */
export function createPool(connectionString: string, max: number): pg.Pool {
  const pool = new pg.Pool({ connectionString, max, ...POOL_LIMITS });
  const forwarders = new WeakMap<pg.PoolClient, (error: Error) => void>();
  pool.on('acquire', (client) => {
    let told = false;
    const forward = (error: Error): void => {
      // A session the server ends raises its error twice: the server's message, then the closed socket.
      if (told) return;
      told = true;
      pool.emit('error', error, client);
    };
    forwarders.set(client, forward);
    client.on('error', forward);
  });
  pool.on('release', (_error: unknown, client: pg.PoolClient) => {
    const forward = forwarders.get(client);
    if (forward === undefined) return;
    forwarders.delete(client);
    client.off('error', forward);
  });
  return pool;
}

/** Runs `work` on a connection to `connectionString` and closes the connection whatever happens. */
export async function withClient<T>(
  connectionString: string,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}
