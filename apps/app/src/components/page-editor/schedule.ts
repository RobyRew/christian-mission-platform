/**
 * Scheduling a page's draft from the editor (docs/slices/P2-10.md, choices 1 to 3). `prepareSchedule` runs on
 * a connection of the pool outside any transaction, since the functions of `@platform/media` that make the
 * draft's pictures public begin their own; `writeSchedule` then writes the schedule in the page's
 * transaction, acting for the person with `content.manage`, with one audit entry `page.schedule` on the page.
 *
 * docs/hardening.md, review H5, P2-10.4: `prepareSchedule` makes the draft's private pictures public before
 * `writeSchedule` checks the draft again and the moment against the database's clock. A refusal there left
 * those pictures in the public store with no schedule and no page naming them; `publishPage` withdraws its
 * own in the same case. Now the draft's private pictures are read before the first part, and on any failure
 * of either part those of them that no current revision and no scheduled draft uses are withdrawn again
 * (`withdrawUnused`, which asks `asset_in_public_use`). A picture that undo leaves public is logged by its
 * id, to be withdrawn by hand, as the editor's publication logs one; the refusal is thrown on.
 *
 * The private pictures are read in a read of their own just before `prepareSchedule` reads the draft: a
 * picture another call made public in between, for a publication of its own not yet marked, is withdrawn
 * too, and that publication is then refused `not_ready` (its mark reads each picture still public).
 */
import type { PageKey } from '@platform/content/blocks';
import { readDraft, withdrawUnused } from '@platform/content/publish';
import { prepareSchedule, readSchedule, writeSchedule } from '@platform/content/schedule';
import type { PageSchedule } from '@platform/content/schedule';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { recordChange } from '@platform/db/records';
import type { MediaStores } from '@platform/media/store';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { appStores } from '../../stores.ts';

const log = createLogger({ service: 'app' });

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
  const stores = appStores();
  let madePublic: string[] = [];
  try {
    const client = await pool.connect();
    let prepared: { revisionId: string; version: number };
    try {
      madePublic = await privatePictures(client, key, expected);
      prepared = await prepareSchedule({ client, stores, key, expected });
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
  } catch (error) {
    if (madePublic.length > 0) await withdrawAgain(pool, stores, key, madePublic);
    throw error;
  }
}

/**
 * The ids of the draft's pictures that are private, as `readDraft` reads them: those `prepareSchedule` is
 * about to make public. A refusal of the draft is thrown before anything is made public.
 */
async function privatePictures(
  client: pg.PoolClient,
  key: PageKey,
  expected: number,
): Promise<string[]> {
  const { ids, assets } = await readDraft(client, key, expected);
  return ids.flatMap((id) => {
    const asset = assets.get(id.toLowerCase());
    return asset === undefined || asset.visibility === 'public' ? [] : [asset.id];
  });
}

/**
 * Withdraws again each of `madePublic` that no current revision and no scheduled draft uses, on a connection
 * outside a transaction (`withdrawAsset` begins its own). A picture still private is left as it is. It
 * throws nothing, so that the refusal of the scheduling is what the caller is answered with.
 */
async function withdrawAgain(
  pool: pg.Pool,
  stores: MediaStores,
  key: PageKey,
  madePublic: readonly string[],
): Promise<void> {
  let notWithdrawn: readonly string[] = madePublic;
  try {
    const client = await pool.connect();
    try {
      ({ notWithdrawn } = await withdrawUnused({ client, stores, candidates: madePublic }));
    } finally {
      client.release();
    }
  } catch {
    // No connection: every picture of the list may be left public, and is logged below.
  }
  if (notWithdrawn.length > 0) {
    log.error('page pictures left public by a refused schedule', {
      page: key,
      assets: notWithdrawn.join(','),
    });
  }
}

/** The schedule of `key`, read in the page's transaction. */
export function loadSchedule(client: pg.PoolClient, key: PageKey): Promise<PageSchedule | null> {
  return readSchedule(client, key);
}
