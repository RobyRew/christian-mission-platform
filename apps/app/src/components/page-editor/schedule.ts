/**
 * Scheduling a page's draft from the editor (docs/slices/P2-10.md, choices 1 to 3). `prepareSchedule` runs on
 * a connection of the pool outside any transaction, since the functions of `@platform/media` that make the
 * draft's pictures public begin their own; `writeSchedule` then writes the schedule in the page's
 * transaction, acting for the person with `content.manage`, with one audit entry `page.schedule` on the page.
 */
import type { PageKey } from '@platform/content/blocks';
import { prepareSchedule, readSchedule, writeSchedule } from '@platform/content/schedule';
import type { PageSchedule } from '@platform/content/schedule';
import type { Actor } from '@platform/core/access/authorize';
import { recordChange } from '@platform/db/records';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { appStores } from '../../stores.ts';

/** The id of the moment's control, which the refusal's summary leads to. */
export const SCHEDULE_AT_ID = 'schedule-at';

/** The value a `datetime-local` control shows for `at`, in UTC, to the minute. */
export function momentValue(at: Date): string {
  return at.toISOString().slice(0, 16);
}

/** Schedules the draft of `key` at `at`, against `expected`, as `actor`. */
export async function scheduleDraft(
  pool: pg.Pool,
  actor: Actor,
  options: { key: PageKey; expected: number; at: Date },
): Promise<void> {
  const { key, expected, at } = options;
  const client = await pool.connect();
  let prepared: { revisionId: string; version: number };
  try {
    prepared = await prepareSchedule({ client, stores: appStores(), key, expected });
  } finally {
    client.release();
  }
  await asStaff(pool, actor, 'content.manage', async (writing) => {
    await writeSchedule(writing, { key, ...prepared, at, personId: actor.person });
    await recordChange(writing, {
      action: 'page.schedule',
      entity: 'page_revision',
      entityId: prepared.revisionId,
      fields: ['publish_at'],
    });
  });
}

/** The schedule of `key`, read in the page's transaction. */
export function loadSchedule(client: pg.PoolClient, key: PageKey): Promise<PageSchedule | null> {
  return readSchedule(client, key);
}
