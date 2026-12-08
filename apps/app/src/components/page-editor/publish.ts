/**
 * Publishing a page from the editor (docs/slices/P1-04.md, ruling 36). `publishPage` runs on a connection
 * of the pool outside any transaction, since the functions of `@platform/media` it calls begin their own,
 * with the stores of this process (src/stores.ts) and the session's person; it writes the context of that
 * person into its marking transaction itself. Its `record` writes one audit entry there through
 * `recordChange`: `page.publish` on the entity `page_revision` with the revision's id and the fields
 * `status` and `published_at`. The page's key and the revision's number are the row's, read by that id; no
 * text of a page is in the entry.
 *
 * Pictures a publication could not withdraw (`notWithdrawn`) are logged with their ids, and the page is
 * published all the same: a later publication of the page withdraws them. A `NotWithdrawnError` is logged
 * with the ids of the pictures it left public, to be withdrawn by hand (the review's ruling 18), and the
 * error in its `cause` is thrown on, to be answered as that error.
 */
import { createLogger } from '@platform/core/log';
import type { PageKey } from '@platform/content/blocks';
import { NotWithdrawnError } from '@platform/content/errors';
import { publishPage } from '@platform/content/publish';
import { recordChange } from '@platform/db/records';
import type pg from 'pg';

import { appStores } from '../../stores.ts';

const log = createLogger({ service: 'app' });

/** Publishes the draft of `key` against `expected`, as `personId`. */
export async function publishDraft(
  pool: pg.Pool,
  options: { key: PageKey; expected: number; personId: string; requestId: string },
): Promise<void> {
  const { key, expected, personId, requestId } = options;
  const client = await pool.connect();
  try {
    const result = await publishPage({
      client,
      stores: appStores(),
      key,
      expected,
      personId,
      record: async (marking, revision) => {
        await recordChange(marking, {
          action: 'page.publish',
          entity: 'page_revision',
          entityId: revision.id,
          fields: ['status', 'published_at'],
        });
      },
    });
    if (result.notWithdrawn.length > 0) {
      log.warn('page pictures not withdrawn', {
        requestId,
        page: key,
        revision: result.revision.id,
        assets: result.notWithdrawn.join(','),
      });
    }
  } catch (error) {
    if (error instanceof NotWithdrawnError) {
      log.error('page pictures left public by a failed publication', {
        requestId,
        page: key,
        assets: error.notWithdrawn.join(','),
      });
      throw error.cause;
    }
    throw error;
  } finally {
    client.release();
  }
}
