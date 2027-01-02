/**
 * The two lanes of the data lifecycle (docs/slices/P4-02.md), both under the system context `retention`:
 *
 * - `retention`, once a day at 03:00 UTC: the periods of 04 §4.7 and A-25 (`applyRetention`), and the moments accounts
 *   were signed out on every device, past their time (`removeSignedOut`; 0111_signed_out_everywhere.sql);
 * - `erasure`, every 60 seconds: the erasures staff decided (`carryOutErasures`, choice 1), the
 *   deletions of a season's personal data (`carryOutSeasonErasures`, docs/slices/P4-06.md, part 1), and what
 *   was held of a form for the second step past its 15 minutes (`removeHeldForms`, docs/slices/P1-22.md, 3.1).
 *
 * Each removes in one transaction, which also writes its records, and after the commit removes from the
 * private store the files the removed rows were the last to name. Without a private directory the files
 * stay, and the line says how many. The public copies of those files are deleted by the erasure lane from
 * the names the database keeps (`removeErasedCopies`; 0109_erased_public_files.sql): they stayed in the public
 * store, and their names went with the rows. The erasure lane gives the people's erasures and the seasons' deletions
 * a transaction each (docs/hardening.md, "Hardening review H1", P4-06.1): they ran in one, so a season's
 * deletion that failed rolled back every person's erasure of the same run, at every run.
 */
import type { PoolClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { removeHeldForms } from '@platform/db/held-forms';
import {
  carryOutErasures,
  forgetErasedCopies,
  listErasedCopies,
} from '@platform/db/lifecycle/erasure';
import { applyRetention } from '@platform/db/lifecycle/retention';
import { carryOutSeasonErasures } from '@platform/db/lifecycle/season';
import { defineSchedule, ERASURE_JOB, RETENTION_JOB, type Schedule } from '@platform/db/queue';
import { removeSignedOut } from '@platform/db/signed-out';
import { lockPublicStore } from '@platform/media/assets';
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

/**
 * The daily run: one `retention applied` line with the rows removed by rule, then one `sign-outs removed` line when a
 * moment of a sign-out on every device was past its time, which is no rule and has no period to set.
 */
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
      const moments = await withContext(client, CONTEXT, (inner) => removeSignedOut(inner));
      if (moments > 0) log.info('sign-outs removed', { moments });
    },
  };
}

/** What a run did with the public copies: how many it deleted, how many are still to be, and the first failure. */
interface CopiesRemoved {
  removed: number;
  kept: number;
  failure?: unknown;
}

/**
 * Deletes from the public store the copies the erasures left to be deleted, of this run and of those before it.
 * Under the lock that publishing and withdrawing take, a file another published asset names stays and is forgotten;
 * every other is deleted and then forgotten. One the store does not delete keeps its row for the next run and holds
 * back no other. Without a store they all keep their rows.
 */
async function removeErasedCopies(
  client: PoolClient,
  store: BlobStore | undefined,
): Promise<CopiesRemoved> {
  return withContext(client, CONTEXT, async (inner) => {
    // Most runs find none, and then do not wait for a file that is being published.
    const waiting = await listErasedCopies(inner);
    if (waiting.length === 0) return { removed: 0, kept: 0 };
    if (store === undefined) return { removed: 0, kept: waiting.length };
    await lockPublicStore(inner);
    const result: CopiesRemoved = { removed: 0, kept: 0 };
    const done: string[] = [];
    for (const { id, name, used } of await listErasedCopies(inner)) {
      try {
        if (!used) {
          await store.delete(name);
          result.removed += 1;
        }
        done.push(id);
      } catch (error) {
        result.kept += 1;
        result.failure ??= error;
      }
    }
    await forgetErasedCopies(inner, done);
    return result;
  });
}

const SQLSTATE = /^[0-9A-Z]{5}$/;

/** The database's code of a failure, and nothing of its message or detail, which may name a row. */
function codeOf(error: unknown): string | null {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === 'string' && SQLSTATE.test(code) ? code : null;
}

/**
 * The erasure lane: the forms held past their time (a `held forms removed` line when any was), the people's
 * erasures, the seasons' deletions, then the public copies all of them left, each in a transaction of its own, so
 * that one that fails holds back neither the others nor their files. A part that fails writes an `erasure part
 * failed` line with the job's id, the part and the database's code; what it would have carried out stays for the
 * next run. Then one `erasures carried out` line when any was carried out, or `erased public files removed` when
 * the run only deleted copies left by one before it, and the first failure is thrown, so the run is recorded as
 * failed.
 */
export function erasureHandler(
  privateDir: string | undefined,
  publicDir?: string,
): JobHandler<Record<string, never>> {
  const store = privateDir === undefined ? undefined : directoryStore(privateDir);
  const publicStore = publicDir === undefined ? undefined : directoryStore(publicDir);
  return {
    kind: ERASURE_JOB,
    async handle(job, { client, log }) {
      const failures: unknown[] = [];
      function failed(name: string, error: unknown): void {
        failures.push(error);
        log.warn('erasure part failed', { id: job.id, part: name, code: codeOf(error) });
      }
      async function part<T>(name: string, none: T, work: () => Promise<T>): Promise<T> {
        try {
          return await work();
        } catch (error) {
          failed(name, error);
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
      // Before the private files: these are the ones anyone can still open.
      const copies = await part<CopiesRemoved>('public files', { removed: 0, kept: 0 }, () =>
        removeErasedCopies(client, publicStore),
      );
      if (copies.failure !== undefined) failed('public files', copies.failure);
      if (people.length > 0 || seasons.length > 0) {
        const files = [...people, ...seasons].flatMap((each) => each.files);
        const kept = await removeFiles(store, files);
        log.info('erasures carried out', {
          erasures: people.length,
          seasons: seasons.length,
          files: files.length - kept,
          filesKept: kept,
          publicFiles: copies.removed,
          publicFilesKept: copies.kept,
        });
      } else if (copies.removed > 0) {
        log.info('erased public files removed', { files: copies.removed, kept: copies.kept });
      }
      if (failures.length > 0) throw failures[0];
    },
  };
}
