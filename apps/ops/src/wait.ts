/**
 * The wait for the database (docs/slices/P0-07.md decision 4): the one-shot services have no health check
 * and start beside the database, so the first connection is tried again every 2 seconds for at most the
 * number of seconds `--wait` gives (none when it is absent).
 *
 * Each attempt is bounded as well as their number ("After the review: part 1", 19): a connection that is
 * neither answered nor refused would otherwise last as long as the system's own limit of a connect (more
 * than a minute), whatever the wait says. The probe is given a limit of at most what is left of the wait and
 * at most `ATTEMPT_LIMIT_MS`, which the driver applies to its connect, and the attempt ends at that limit
 * whatever the probe does.
 */
import pg from 'pg';

import { codeOf } from './errors.ts';

const RETRY_MS = 2_000;

/** The longest one attempt lasts, and the limit of the one attempt made when there is no wait. */
export const ATTEMPT_LIMIT_MS = 5_000;

/** The server is starting up, shutting down or in recovery (SQLSTATE class 57P). */
const NOT_READY = new Set(['57P03']);

/** Connects once to `url` and closes, giving up on the connect after `limitMs` milliseconds. */
export type Probe = (url: string, limitMs: number) => Promise<void>;

/**
 * An attempt that reached its limit. It carries a code of the system, so that it is told apart from a
 * refusal of the server and tried again while the wait lasts.
 */
class AttemptEnded extends Error {
  readonly code = 'ETIMEDOUT';

  constructor() {
    super('the database answered no attempt within its limit');
    this.name = 'AttemptEnded';
  }
}

/**
 * The driver's own limit on the connect, and not a helper that sets none: a connect the limit ends has its
 * socket destroyed by the driver. A completed connect is the sign of readiness (a server that is starting
 * refuses the connect with 57P03), so no statement is sent.
 */
const connectOnce: Probe = async (url, limitMs) => {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: limitMs });
  await client.connect();
  await client.end();
};

/**
 * Whether an error says the server could not be reached yet: a code of the system (the name not resolved
 * yet, the port not open, an attempt that reached its limit), the server not ready, or a connection closed
 * without a SQLSTATE. A refusal of the server (a password, a database that does not exist) is not tried
 * again.
 */
function notReachedYet(error: unknown): boolean {
  const code = codeOf(error);
  return code === undefined || code.startsWith('E') || NOT_READY.has(code);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `work`, or a rejection with `AttemptEnded` after `ms` milliseconds, whichever comes first. */
async function within(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new AttemptEnded());
    }, ms);
  });
  try {
    await Promise.race([work, ended]);
  } finally {
    clearTimeout(timer);
  }
}

/** Connects once and closes, trying again while the server cannot be reached and the wait lasts. */
export async function firstConnection(
  url: string,
  seconds: number,
  probe: Probe = connectOnce,
): Promise<void> {
  const deadline = Date.now() + seconds * 1_000;
  for (;;) {
    // With no wait, the one attempt is bounded by the attempt limit alone.
    const left = seconds === 0 ? ATTEMPT_LIMIT_MS : deadline - Date.now();
    const limit = Math.max(1, Math.min(left, ATTEMPT_LIMIT_MS));
    try {
      await within(probe(url, limit), limit);
      return;
    } catch (error) {
      if (!notReachedYet(error) || Date.now() + RETRY_MS > deadline) throw error;
      await sleep(RETRY_MS);
    }
  }
}
