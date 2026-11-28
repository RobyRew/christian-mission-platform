/**
 * The counters of the limits that must outlive a process (docs/slices/P0-10.md, part B;
 * docs/plan/02-architecture.md §3): how many times one subject asked under one limit in one window.
 *
 * What is counted (an address, a person's id) is never stored: a row holds its HMAC-SHA256 under a secret
 * of the services (docs/plan/04-security-privacy.md §4.5). Windows are fixed and begin at multiples of
 * their length since the Unix epoch, so every process counts in the same ones.
 */
import { createHmac } from 'node:crypto';

import type { Queryable } from './context.ts';

/** The name of a limit: a key of sixty characters at most, as the table holds it. */
const NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
const MOST_NAME = 60;
/** The fewest bytes of the secret: those of the HMAC's own output. */
const LEAST_SECRET = 32;
/** The longest window, in seconds: 31 days. */
const MOST_WINDOW = 2_678_400;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function isWhole(value: number, low: number, high: number): boolean {
  return Number.isInteger(value) && value >= low && value <= high;
}

/**
 * Adds one hit of `key` to the window of `name` that `now` lies in, in one statement, and says whether the
 * limit still holds. A hit over the limit is counted too. The rows of earlier windows of the same name and
 * key go with it. Without `now`, the database's clock.
 *
 * Throws a `RangeError` that names the argument at fault, never its value, for a name out of form, a key
 * that is empty, a window or a limit that is no whole number in range, and a secret under 32 bytes.
 */
export async function hitCounter(
  client: Queryable,
  hit: {
    name: string;
    key: string;
    windowSeconds: number;
    limit: number;
    secret: Uint8Array;
    now?: Date | undefined;
  },
): Promise<{ allowed: boolean; hits: number; retryAfterSeconds: number }> {
  const { name, key, windowSeconds, limit, secret, now } = hit;
  if (typeof name !== 'string' || name.length > MOST_NAME || !NAME.test(name)) {
    throw new RangeError('The name of a limit is not a key of sixty characters at most');
  }
  if (typeof key !== 'string' || key === '') throw new RangeError('The key of a hit is empty');
  if (!isWhole(windowSeconds, 1, MOST_WINDOW)) {
    throw new RangeError(
      'The window of a limit is not a whole number of seconds from 1 to 31 days',
    );
  }
  if (!isWhole(limit, 1, Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('A limit is not a whole number from 1');
  }
  if (!(secret instanceof Uint8Array) || secret.length < LEAST_SECRET) {
    throw new RangeError('The secret of the counters is shorter than 32 bytes');
  }
  if (now !== undefined && Number.isNaN(now.getTime())) {
    throw new RangeError('The moment of a hit is no moment');
  }
  const subject = createHmac('sha256', secret).update(key).digest();
  const [row] = rowsOf<{ hits: number; seconds_left: number }>(
    await client.query(
      `with moment as (select coalesce($4::timestamptz, now()) as at),
            win as (
              select to_timestamp(floor(extract(epoch from at) / $3::integer) * $3::integer) as start, at
              from moment
            ),
            gone as (
              delete from rate_counter using win
              where name = $1 and subject = $2 and window_start < win.start
            ),
            hit as (
              insert into rate_counter (name, subject, window_start, hits)
              select $1, $2, win.start, 1 from win
              on conflict (name, subject, window_start) do update set hits = rate_counter.hits + 1
              returning hits, window_start
            )
       select hit.hits,
              ceil(
                extract(epoch from hit.window_start + $3::integer * interval '1 second' - win.at)
              )::integer as seconds_left
       from hit, win`,
      [name, subject, windowSeconds, now === undefined ? null : now.toISOString()],
    ),
  );
  if (row === undefined) throw new Error('The hit of a counter gave no row');
  const allowed = row.hits <= limit;
  return {
    allowed,
    hits: row.hits,
    retryAfterSeconds: allowed ? 0 : Math.max(1, row.seconds_left),
  };
}

/** Removes the rows of the windows that began before `before`, and says how many. */
export async function purgeCounters(client: Queryable, before: Date): Promise<number> {
  if (Number.isNaN(before.getTime())) throw new RangeError('The moment of a purge is no moment');
  const { rowCount } = (await client.query('delete from rate_counter where window_start < $1', [
    before.toISOString(),
  ])) as { rowCount: number | null };
  return rowCount ?? 0;
}
