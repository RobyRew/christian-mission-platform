/**
 * The withdrawal of a hero the season editor no longer uses (docs/slices/P1-01.md, decision 16 and part 2,
 * rulings 27 and 33): `withdrawUnused` of packages/season, which `changeState` uses on archiving, on a
 * connection of its own outside any transaction and on the stores of this process (src/stores.ts).
 */
import { createLogger } from '@platform/core/log';
import { withdrawUnused } from '@platform/season/change';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { appStores } from '../../stores.ts';

const log = createLogger({ service: 'app' });

/**
 * Withdraws `asset` from the public store unless a current page revision or a public season uses it.
 * Run after the change that stopped using it has committed, as P1-04 decision 13 orders it. It throws
 * nothing: a failure is logged with the asset's id, and the asset stays as it was, to be withdrawn by the
 * next change that asks.
 */
export async function withdrawIfUnused(
  pool: pg.Pool,
  asset: string,
  requestId: string,
): Promise<void> {
  let connection: pg.PoolClient | undefined;
  try {
    connection = await pool.connect();
    const outcome = await withdrawUnused(connection, appStores(), asset);
    if (outcome === 'failed') log.warn('hero not withdrawn', { requestId, asset });
  } catch (error) {
    log.warn('hero not withdrawn', { ...failureFields(error), requestId, asset });
  } finally {
    connection?.release();
  }
}
