/**
 * A change of a resource that moves its files (docs/slices/P1-08.md, decisions 8 and 9, rulings 17 and 21):
 * publishing, withdrawing, an item set or removed. The functions of packages/resources/src/publish.ts begin
 * their own transactions, so each runs on a connection of the pool outside any transaction, with the stores
 * of this process and the person's context for `content.manage`.
 *
 * The PDFs a change could not withdraw (`notWithdrawn`) are logged with their ids, and the change stands. A
 * `NotWithdrawnError` is logged with the ids of the PDFs it left public, to be withdrawn by hand, and the
 * error in its `cause` is thrown on, to be answered as that error (P1-04 ruling 36).
 */
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import type { Context } from '@platform/db/context';
import type { MediaClient } from '@platform/media/assets';
import type { MediaStores } from '@platform/media/store';
import { NotWithdrawnError } from '@platform/resources/errors';
import type { ChangeResult } from '@platform/resources/publish';
import type pg from 'pg';

import { staffContext } from '../../staff.ts';
import { appStores } from '../../stores.ts';
import { onConnection } from '../../upload.ts';

const log = createLogger({ service: 'app' });

/** The permission every route of the resources is guarded by (decision 14). */
export const PERMISSION = 'content.manage';

/** What a call of the store that begins its own transactions takes beside the resource and its version. */
export interface Outside {
  client: MediaClient;
  stores: MediaStores;
  context: Context;
}

/** Runs `work` on a connection outside a transaction, with the stores and the person's context. */
export async function outsideTransaction<T>(
  pool: pg.Pool,
  actor: Actor,
  work: (outside: Outside) => Promise<T>,
): Promise<T> {
  return onConnection(pool, (client) =>
    work({ client, stores: appStores(), context: staffContext(actor, PERMISSION) }),
  );
}

/** Runs one change of the files of `resource`, and logs the PDFs it left public. */
export async function changeFiles(
  pool: pg.Pool,
  options: { actor: Actor; resource: string; requestId: string },
  work: (outside: Outside) => Promise<ChangeResult>,
): Promise<void> {
  const { actor, resource, requestId } = options;
  try {
    const { notWithdrawn } = await outsideTransaction(pool, actor, work);
    if (notWithdrawn.length > 0) {
      log.warn('resource files not withdrawn', {
        requestId,
        resource,
        assets: notWithdrawn.join(','),
      });
    }
  } catch (error) {
    if (error instanceof NotWithdrawnError) {
      log.error('resource files left public by a failed change', {
        requestId,
        resource,
        assets: error.notWithdrawn.join(','),
      });
      throw error.cause;
    }
    throw error;
  }
}
