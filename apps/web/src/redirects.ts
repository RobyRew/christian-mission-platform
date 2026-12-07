/**
 * The map of old addresses the public site answers with a permanent redirect (docs/slices/P1-15.md,
 * decision 12 and "apps/web — part 1"): the view `redirect_public` read whole, as `web_ro`, on the pool of
 * `database.ts` that the readers of the pages and the seasons share. Without `DATABASE_WEB_URL` the map is
 * empty and no read is made.
 *
 * The map is kept in the process for `REDIRECT_MAP_SECONDS`, so a run of unknown addresses costs one read,
 * and one read runs at a time: requests that arrive while it runs wait for that read. A failed read is
 * logged by its name and code, never by the driver's message (P-185), is kept for no one, and gives the
 * request that waited on it an empty map, so that request is answered as a miss.
 */
import type { Logger } from '@platform/core/log';

import { failureFields, type PoolSource, webDatabase } from './database.ts';

/** How long a map read from the database is used before the next request reads it again. */
export const REDIRECT_MAP_SECONDS = 300;

/** The map of reduced old addresses to their targets, as the view holds them. */
export type RedirectMap = ReadonlyMap<string, string>;

const EMPTY: RedirectMap = new Map<string, string>();

interface RedirectRow {
  source: string;
  target: string;
}

/** Reads the view whole on a connection the pool hands out. */
async function readMap(poolOf: PoolSource): Promise<RedirectMap> {
  const result = await poolOf().query<RedirectRow>('select source, target from redirect_public');
  return new Map(result.rows.map((row) => [row.source, row.target]));
}

/**
 * A reader of the map on the pool `poolOf` hands out, or one that gives the empty map without it. `now`
 * gives the time in milliseconds.
 */
export function redirectMapReader(
  poolOf: PoolSource | undefined,
  log: Logger,
  now: () => number = Date.now,
): () => Promise<RedirectMap> {
  let kept: { map: RedirectMap; until: number } | undefined;
  let reading: Promise<RedirectMap> | undefined;

  async function read(source: PoolSource): Promise<RedirectMap> {
    try {
      const map = await readMap(source);
      kept = { map, until: now() + REDIRECT_MAP_SECONDS * 1000 };
      return map;
    } catch (error) {
      log.error('redirect read failed', failureFields(error));
      return EMPTY;
    } finally {
      reading = undefined;
    }
  }

  return () => {
    if (poolOf === undefined) return Promise.resolve(EMPTY);
    if (kept !== undefined && now() < kept.until) return Promise.resolve(kept.map);
    reading ??= read(poolOf);
    return reading;
  };
}

let shared: (() => Promise<RedirectMap>) | undefined;

/**
 * The map of this process, read on the pool the other readers share; empty without `DATABASE_WEB_URL`,
 * and empty for a request whose read failed.
 */
export function redirectMap(): Promise<RedirectMap> {
  if (shared === undefined) {
    const database = webDatabase();
    shared = redirectMapReader(database.pool, database.log);
  }
  return shared();
}
