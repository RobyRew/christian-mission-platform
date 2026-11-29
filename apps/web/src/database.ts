/**
 * The public site's connection to its database (docs/slices/P1-01.md, "apps/web — part 1"; P1-04.md,
 * decision 16): a pool of the role `web_ro`, made from `DATABASE_WEB_URL`, which the reader of the pages
 * (`content.ts`) and the reader of the seasons (`season.ts`) share in this process. Without that setting
 * there is no pool, and both readers find nothing.
 *
 * The failures of a read are logged by their name and code, never by their message, which can quote a
 * statement, a value or the database's address.
 */
import { createLogger, type LogFields, type Logger } from '@platform/core/log';
import { createPool } from '@platform/db/client';

import { loadSettings } from './settings.ts';

/**
 * The most connections the pool holds open. A page makes a few short reads, each on a connection it takes
 * from the pool and gives back, and the database is shared with every other service of the server
 * (docs/plan/02-architecture.md §12).
 */
export const POOL_SIZE = 4;

export type WebPool = ReturnType<typeof createPool>;

/** Hands out a pool, made at the first call and kept for the life of the process. */
export type PoolSource = () => WebPool;

/** The code of a failure: a SQLSTATE from the server or a code of the system, or `null`. */
export function codeOf(error: unknown): string | null {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : null;
}

/**
 * The fields a failure is logged by: its name and its code (a SQLSTATE from the server, or a code of the
 * system such as `ECONNREFUSED`). Never its message, which can quote a statement or a value.
 */
export function failureFields(error: unknown): LogFields {
  const name = error instanceof Error ? error.name : typeof error;
  return { error: name, code: codeOf(error) };
}

/**
 * A pool of `POOL_SIZE` connections to `address`, made at the first call, not before. Its `error` event (an
 * idle connection the server closed, or one out of the pool, which `createPool` passes on) is logged as
 * `<label> pool error` rather than left to end the process.
 */
export function lazyPool(address: string, log: Logger, label: string): PoolSource {
  let pool: WebPool | undefined;
  return () => {
    if (pool === undefined) {
      pool = createPool(address, POOL_SIZE);
      pool.on('error', (error: unknown) => {
        log.error(`${label} pool error`, failureFields(error));
      });
    }
    return pool;
  };
}

/** The process's database: its pool, or none without `DATABASE_WEB_URL`, and the log its readers write. */
export interface WebDatabase {
  pool: PoolSource | undefined;
  log: Logger;
}

let shared: WebDatabase | undefined;

/**
 * The database of this process, read from its settings at the first call: one pool and one log for every
 * reader that asks, so that the readers together hold at most `POOL_SIZE` connections.
 */
export function webDatabase(): WebDatabase {
  if (shared === undefined) {
    // Made at the first call: the settings are read as the middleware reads them, which fails every
    // request before a page is reached when one is at fault.
    const log = createLogger({ service: 'web' });
    const address = loadSettings(process.env).database;
    shared = { log, pool: address === undefined ? undefined : lazyPool(address, log, 'database') };
  }
  return shared;
}
