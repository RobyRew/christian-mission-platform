/**
 * The two lanes of the data lifecycle (docs/slices/P4-02.md), both under the system context `retention`:
 *
 * - `retention`, once a day at 03:00 UTC: the periods of 04 §4.7 and A-25 (`applyRetention`);
 * - `erasure`, every 60 seconds: the erasures staff decided (`carryOutErasures`, choice 1), and the
 *   deletions of a season's personal data (`carryOutSeasonErasures`, docs/slices/P4-06.md, part 1).
 *
 * Each removes in one transaction, which also writes its records, and after the commit removes from the
 * private store the files the removed rows were the last to name. Without a private directory the files
 * stay, and the line says how many.
 */
import { withContext } from '@platform/db/context';
import { carryOutErasures } from '@platform/db/lifecycle/erasure';
import { applyRetention } from '@platform/db/lifecycle/retention';
import { carryOutSeasonErasures } from '@platform/db/lifecycle/season';
import { defineSchedule, ERASURE_JOB, RETENTION_JOB, type Schedule } from '@platform/db/queue';
import { type BlobStore, directoryStore } from '@platform/media/store';

import type { JobHandler } from '../queue/kinds.ts';

export const RETENTION_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'retention',
  kind: RETENTION_JOB,
  everySeconds: 86_400,
  atUtc: '03:00',
});

export const ERASURE_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'erasure',
  kind: ERASURE_JOB,
  everySeconds: 60,
});

const CONTEXT = { system: 'retention' } as const;

/** Removes each key from the store; gives how many could not be removed for want of a store. */
async function removeFiles(store: BlobStore | undefined, keys: readonly string[]): Promise<number> {
  if (store === undefined) return keys.length;
  for (const key of keys) await store.delete(key);
  return 0;
}

/** The daily run: one `retention applied` line with the rows removed by rule. */
export function retentionHandler(
  privateDir: string | undefined,
): JobHandler<Record<string, never>> {
  const store = privateDir === undefined ? undefined : directoryStore(privateDir);
  return {
    kind: RETENTION_JOB,
    async handle(_job, { client, log }) {
      const runs = await withContext(client, CONTEXT, (inner) => applyRetention(inner));
      const files = runs.flatMap((run) => run.files);
      const kept = await removeFiles(store, files);
      log.info('retention applied', {
        ...Object.fromEntries(runs.map((run) => [run.rule, run.removed])),
        files: files.length - kept,
        filesKept: kept,
      });
    },
  };
}

/**
 * The erasure lane: the people's erasures and the seasons' deletions in one transaction, then one `erasures
 * carried out` line when it carried any out; none when there was none.
 */
export function erasureHandler(privateDir: string | undefined): JobHandler<Record<string, never>> {
  const store = privateDir === undefined ? undefined : directoryStore(privateDir);
  return {
    kind: ERASURE_JOB,
    async handle(_job, { client, log }) {
      const { people, seasons } = await withContext(client, CONTEXT, async (inner) => ({
        people: await carryOutErasures(inner),
        seasons: await carryOutSeasonErasures(inner),
      }));
      if (people.length === 0 && seasons.length === 0) return;
      const files = [...people, ...seasons].flatMap((each) => each.files);
      const kept = await removeFiles(store, files);
      log.info('erasures carried out', {
        erasures: people.length,
        seasons: seasons.length,
        files: files.length - kept,
        filesKept: kept,
      });
    },
  };
}
