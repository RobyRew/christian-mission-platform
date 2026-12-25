/**
 * The two lanes of the data lifecycle (docs/slices/P4-02.md), both under the system context `retention`:
 *
 * - `retention`, once a day at 03:00 UTC: the periods of 04 §4.7 and A-25 (`applyRetention`);
 * - `erasure`, every 60 seconds: the erasures staff decided (`carryOutErasures`, choice 1), the
 *   deletions of a season's personal data (`carryOutSeasonErasures`, docs/slices/P4-06.md, part 1), and what
 *   was held of a form for the second step past its 15 minutes (`removeHeldForms`, docs/slices/P1-22.md, 3.1).
 *
 * Each removes in one transaction, which also writes its records, and after the commit removes from the
 * private store the files the removed rows were the last to name. Without a private directory the files
 * stay, and the line says how many. The erasure lane gives the people's erasures and the seasons' deletions
 * a transaction each (docs/hardening.md, "Hardening review H1", P4-06.1): they ran in one, so a season's
 * deletion that failed rolled back every person's erasure of the same run, at every run.
 */
import { withContext } from '@platform/db/context';
import { removeHeldForms } from '@platform/db/held-forms';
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

const SQLSTATE = /^[0-9A-Z]{5}$/;

/** The database's code of a failure, and nothing of its message or detail, which may name a row. */
function codeOf(error: unknown): string | null {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === 'string' && SQLSTATE.test(code) ? code : null;
}

/**
 * The erasure lane: the forms held past their time (a `held forms removed` line when any was), the people's
 * erasures, then the seasons' deletions, each in a transaction of its own, so that one that fails holds back
 * neither the others nor their files. A part that fails writes an `erasure part failed` line with the job's id,
 * the part and the database's code; what it would have carried out stays scheduled for the next run. Then one
 * `erasures carried out` line when any was carried out, and the first failure is thrown, so the run is recorded
 * as failed.
 */
export function erasureHandler(privateDir: string | undefined): JobHandler<Record<string, never>> {
  const store = privateDir === undefined ? undefined : directoryStore(privateDir);
  return {
    kind: ERASURE_JOB,
    async handle(job, { client, log }) {
      const failures: unknown[] = [];
      async function part<T>(name: string, none: T, work: () => Promise<T>): Promise<T> {
        try {
          return await work();
        } catch (error) {
          failures.push(error);
          log.warn('erasure part failed', { id: job.id, part: name, code: codeOf(error) });
          return none;
        }
      }
      const forms = await part('forms', 0, () =>
        withContext(client, CONTEXT, (inner) => removeHeldForms(inner)),
      );
      if (forms > 0) log.info('held forms removed', { forms });
      const people = await part('people', [], () =>
        withContext(client, CONTEXT, (inner) => carryOutErasures(inner)),
      );
      const seasons = await part('seasons', [], () =>
        withContext(client, CONTEXT, (inner) => carryOutSeasonErasures(inner)),
      );
      if (people.length > 0 || seasons.length > 0) {
        const files = [...people, ...seasons].flatMap((each) => each.files);
        const kept = await removeFiles(store, files);
        log.info('erasures carried out', {
          erasures: people.length,
          seasons: seasons.length,
          files: files.length - kept,
          filesKept: kept,
        });
      }
      if (failures.length > 0) throw failures[0];
    },
  };
}
