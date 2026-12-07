/**
 * `app`'s connection to its database (docs/slices/P0-02c.md, part 2, decision 25): one pool of the role
 * `app_rw` per process, made from `DATABASE_APP_URL` at its first use, so that the probe of `/healthz`
 * opens no connection. The session store, `findPerson` and `loadActor` share it.
 *
 * A failure is logged by its name and code, never by its message, which can quote a statement, a value or
 * the database's address (decision 28, P-185).
 */
import { createLogger, type LogFields, type Logger } from '@platform/core/log';
import { createPool } from '@platform/db/client';
import type pg from 'pg';

import type { AppSettings } from './settings.ts';

/** The most connections the pool holds open (decision 25). */
export const POOL_SIZE = 10;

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
 * system such as `ECONNREFUSED`). Never its message.
 */
export function failureFields(error: unknown): LogFields {
  const name = error instanceof Error ? error.name : typeof error;
  return { error: name, code: codeOf(error) };
}

/**
 * A pool of `POOL_SIZE` connections to `address` whose `error` event (an idle connection the server
 * closed, or one out of the pool, which `createPool` passes on) is logged by name and code rather than
 * left to end the process.
 */
export function openPool(address: string, log: Logger): pg.Pool {
  const pool = createPool(address, POOL_SIZE);
  pool.on('error', (error: unknown) => {
    log.error('database pool error', failureFields(error));
  });
  return pool;
}

let shared: pg.Pool | undefined;

/**
 * The pool of this process, made at the first call from `settings.database` and handed out to every later
 * call as it is: the settings are read once per process, so a later call names the same address.
 */
export function appPool(settings: Pick<AppSettings, 'database'>): pg.Pool {
  shared ??= openPool(settings.database, createLogger({ service: 'app' }));
  return shared;
}
