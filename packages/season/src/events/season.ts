/** What the season of an event says of changing it. Raw SQL with bound values only. */
import type { Queryable } from '@platform/db/context';

import { EventError } from './errors.ts';

/**
 * An archived season does not change, so none of its events is written, moved, cancelled or removed: `not_found`, as for
 * anything else the caller may not change.
 */
export async function inOpenSeason(client: Queryable, season: string | null): Promise<void> {
  if (season === null) return;
  const { rows } = (await client.query(
    `select 1 from season where id = $1::uuid and state = 'archived'`,
    [season],
  )) as { rows: unknown[] };
  if (rows.length > 0) throw new EventError('not_found');
}
