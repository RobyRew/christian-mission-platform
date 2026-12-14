/**
 * The packs of a season's receipt photographs (docs/slices/P4-09.md):
 *
 * - `money-pack`, queued by the request that asked a pack, runs as the person who asked under
 *   `exports.money` (choice 3), in two steps: `begin` marks the pack "being made" and queues `make`; `make`
 *   writes the ZIP to the private store, one photograph at a time, and marks the pack ready. A `make` that
 *   throws is tried again while it has attempts; its last marks the pack failed.
 * - `money-pack-expiry`, hourly under `retention`: removes the packs past their day (choice 6), then their
 *   files from the store.
 */
import { withContext } from '@platform/db/context';
import {
  defineSchedule,
  MONEY_PACK_EXPIRY_JOB,
  MONEY_PACK_JOB,
  type Schedule,
} from '@platform/db/queue';
import { directoryStore } from '@platform/media/store';
import {
  beginPack,
  endPack,
  expirePacks,
  packToMake,
  writePackZip,
} from '@platform/season/finance/packs';

import type { JobHandler } from '../queue/kinds.ts';

export const MONEY_PACK_EXPIRY_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'money-pack-expiry',
  kind: MONEY_PACK_EXPIRY_JOB,
  everySeconds: 3600,
});

/** The handler of `money-pack`, which reads and writes the private store at `privateDir`. */
export function moneyPackHandler(
  privateDir: string,
): JobHandler<{ pack: string; step: 'begin' | 'make' }> {
  const store = directoryStore(privateDir);
  return {
    kind: MONEY_PACK_JOB,
    async handle(job, { client, log }) {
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
        // An attempt left is a retry, through the queue; the last one marks the pack failed and ends the job.
        if (job.attempt < MONEY_PACK_JOB.maxAttempts) throw error;
        await endPack(client, pack, 'failed');
        log.warn('money pack failed', {
          pack,
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    },
  };
}

/** The handler of `money-pack-expiry`, which removes the packs' files from the store at `privateDir`. */
export function moneyPackExpiryHandler(privateDir: string): JobHandler<Record<string, never>> {
  const store = directoryStore(privateDir);
  return {
    kind: MONEY_PACK_EXPIRY_JOB,
    async handle(_job, { client, log }) {
      const expired = await withContext(client, { system: 'retention' }, (inner) =>
        expirePacks(inner),
      );
      if (expired.removed === 0) return;
      for (const file of expired.files) await store.delete(file);
      log.info('money packs expired', { packs: expired.removed, files: expired.files.length });
    },
  };
}
