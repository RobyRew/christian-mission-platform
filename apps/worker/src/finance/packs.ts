/**
 * The packs of a season's receipt photographs (docs/slices/P4-09.md):
 *
 * - `money-pack`, queued by the request that asked a pack, runs as the person who asked under
 *   `exports.money` (choice 3), in two steps: `begin` marks the pack "being made" and queues `make`; `make`
 *   writes the ZIP to the private store, one photograph at a time, and marks the pack ready. A `make` that
 *   throws removes the ZIP it may have written, unless a ready row names it, and is tried again while it has
 *   attempts; its last marks the pack failed, which leaves no file.
 * - `money-pack-expiry`, hourly under `retention`: removes the packs past their day (choice 6), each one's
 *   file from the store first and its row after. The file removed is the one at the pack's own key
 *   (`packKey`), whether or not the row names it. A file that cannot be removed keeps its row, which the
 *   next run tries again, and the others still go (P3-04.4 of docs/hardening.md: the rows were removed first
 *   and the loop stopped at the first file that failed, which left files with no row to find them by).
 *
 * Hardening review H5, P4-09.2: the ZIP is in the store once the put ends, before the job's transaction
 * records it in the row and commits. A `make` that failed after the put (the row's update refused, the
 * connection ended during a long write, a lost lease) left the ZIP of receipt photographs in the store with
 * a row whose `file` was null, and the expiry removed a file only when the row named one: the ZIP outlived
 * its pack with no record of it.
 *
 * Second round: the queue lets a second attempt begin beside one that outran its lease, and `packToMake`
 * takes no lock. A first attempt that failed after the second had written the ZIP and committed the pack
 * ready removed the file that ready row named, and the download answered 404 until the pack's day. A failing
 * `make` now ends its job's transaction, reads the pack's row afresh in a transaction of its own under the
 * job's context (`readyPackFile`), and removes the ZIP only when no ready row names it; it then opens a plain
 * transaction for the loop to end.
 */
import { withContext } from '@platform/db/context';
import {
  defineSchedule,
  MONEY_PACK_EXPIRY_JOB,
  MONEY_PACK_JOB,
  type Schedule,
} from '@platform/db/queue';
import { type BlobStore, directoryStore } from '@platform/media/store';
import {
  beginPack,
  endPack,
  expiredPacks,
  packKey,
  packToMake,
  readyPackFile,
  removeExpiredPack,
  writePackZip,
} from '@platform/season/finance/packs';

import type { JobHandler } from '../queue/kinds.ts';

/** An error as a log line names it: its name, never its message. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

export const MONEY_PACK_EXPIRY_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'money-pack-expiry',
  kind: MONEY_PACK_EXPIRY_JOB,
  everySeconds: 3600,
});

/**
 * The handler of `money-pack`, which reads and writes the private store at `privateDir` (or `store`, which a
 * test gives to hold a write at a point of its choosing).
 */
export function moneyPackHandler(
  privateDir: string,
  store: BlobStore = directoryStore(privateDir),
): JobHandler<{ pack: string; step: 'begin' | 'make' }> {
  return {
    kind: MONEY_PACK_JOB,
    async handle(job, { client, context, log }) {
      const { pack, step } = job.payload;
      if (step === 'begin') {
        if (!(await beginPack(client, pack))) log.info('money pack not waiting', { pack });
        return;
      }
      const made = await packToMake(client, pack);
      if (made === undefined) {
        log.info('money pack not being made', { pack });
        return;
      }
      try {
        const outcome = await writePackZip(store, made);
        await endPack(client, pack, outcome);
        log.info('money pack made', {
          pack,
          photos: made.manifest.entries.length,
          missing: outcome.missing,
          bytes: outcome.size,
        });
      } catch (error) {
        const last = job.attempt >= MONEY_PACK_JOB.maxAttempts;
        let failed = false;
        try {
          // The job's transaction ends here, with nothing of this attempt committed. An attempt with others
          // left removes nothing: the next one writes the ZIP again at the same key, and another attempt of
          // this job, begun beside this one once it outran its lease, may have just written the file its
          // row is about to name. The last attempt reads the pack's row afresh, in a transaction of its own
          // under the job's context, marks the pack failed there, and removes the file unless a committed
          // ready row names it; a removal that fails is logged. The expiry removes whatever is left at the
          // pack's key.
          await client.query('rollback');
          if (last) {
            failed = await withContext(client, context, async (inner) => {
              const named = (await readyPackFile(inner, pack)) === packKey(pack);
              await endPack(inner, pack, 'failed');
              if (!named) {
                try {
                  await store.delete(packKey(pack));
                } catch (removal) {
                  log.warn('money pack file not removed', { pack, error: errorName(removal) });
                }
              }
              return true;
            });
          }
        } catch (reading) {
          // The row could not be read, or the pack not marked failed: the file is left, as a ready row may
          // name it, and the expiry removes it at the pack's key.
          log.warn('money pack file left', { pack, error: errorName(reading) });
        }
        // The loop ends the job's transaction after the handler, with a commit that marks the job done or a
        // rollback: one is opened for it, with no context, which marking the job done does not read.
        if (!failed) {
          await client.query('begin').catch(() => undefined);
          // An attempt left is a retry, through the queue; a last one whose pack was not marked failed ends
          // the job dead through it.
          throw error;
        }
        await client.query('begin');
        log.warn('money pack failed', { pack, error: errorName(error) });
      }
    },
  };
}

/**
 * The handler of `money-pack-expiry`, which removes the packs past their day: each one's file from the store
 * at `privateDir` (the one at its own key, and the one its row names if that is another), then its row, in a
 * transaction of its own under `retention`. A file whose removal fails is logged by its pack and keeps its
 * row for the next run; the others still go.
 */
export function moneyPackExpiryHandler(privateDir: string): JobHandler<Record<string, never>> {
  const store = directoryStore(privateDir);
  return {
    kind: MONEY_PACK_EXPIRY_JOB,
    async handle(_job, { client, log }) {
      const expired = await withContext(client, { system: 'retention' }, (inner) =>
        expiredPacks(inner),
      );
      if (expired.length === 0) return;
      let removed = 0;
      let kept = 0;
      for (const pack of expired) {
        try {
          await store.delete(packKey(pack.id));
          if (pack.file !== null && pack.file !== packKey(pack.id)) await store.delete(pack.file);
        } catch (error) {
          kept += 1;
          log.warn('money pack file not removed', { pack: pack.id, error: errorName(error) });
          continue;
        }
        if (
          await withContext(client, { system: 'retention' }, (inner) =>
            removeExpiredPack(inner, pack.id),
          )
        ) {
          removed += 1;
        }
      }
      log.info('money packs expired', { packs: removed, kept });
    },
  };
}
