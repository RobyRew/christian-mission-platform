/**
 * The work of the queue that failed and has not been done since (docs/slices/P1-23.md, section 5, Server): what the
 * page of the server names, and what "Try again" puts back among the jobs that wait.
 *
 * A dead job is left out once a later job of the same kind with the same payload exists. That one did the work, waits to
 * do it, or failed in its turn and is then the one named: a slot of a schedule that failed at night and went through
 * five minutes later is nothing to look at. A job is named for `FAILED_WORK_MS`; its row is kept longer.
 *
 * `retry_jobs` (0104_failed_work.sql) changes the rows, under `system.manage`: the application itself only queues and
 * looks.
 */
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** How long a failed job is named: a week. */
export const FAILED_WORK_MS = 7 * 86_400_000;

/** The failed work of one kind. */
export interface FailedWork {
  kind: string;
  count: number;
  latest: Date;
  /** The name and the code of the latest error, never its message; none when the job kept none. */
  code: string | null;
}

const FAILED = `
  select j.id, j.kind, j.last_error, j.finished_at
    from job j
   where j.state = 'dead'
     and j.finished_at >= $1::timestamptz
     and not exists (
       select from job later
        where later.kind = j.kind and later.payload = j.payload and later.id > j.id
     )`;

const since = (now: Date): string => new Date(now.getTime() - FAILED_WORK_MS).toISOString();

/** How many jobs `retry_jobs` takes at once; of more, the oldest go first and the rest stay named. */
const AT_ONCE = 1000;

/** What failed in the week before `now` and has not been done since, by kind, the latest first. */
export async function readFailedWork(client: Queryable, now: Date): Promise<FailedWork[]> {
  return rowsOf<FailedWork>(
    await client.query(
      `select failed.kind, count(*)::integer as count, max(failed.finished_at) as latest,
              (array_agg(failed.last_error order by failed.finished_at desc, failed.id desc))[1] as code
         from (${FAILED}) failed
        group by failed.kind
        order by latest desc, failed.kind`,
      [since(now)],
    ),
  );
}

/**
 * Puts the failed work of `kind` back among the jobs that wait, `AT_ONCE` of it at most, and gives how many wait again;
 * none when it was done or tried again meanwhile. Recorded as `job.retry` with the kind, once something was changed; a record names nothing with
 * a hyphen (packages/db/src/records.ts), so the kind is written there with underscores.
 */
export async function retryFailedWork(client: Queryable, kind: string, now: Date): Promise<number> {
  const [row] = rowsOf<{ again: number }>(
    await client.query(
      `select retry_jobs(array(
         select failed.id from (${FAILED}) failed where failed.kind = $2 order by failed.id limit $3
       )) as again`,
      [since(now), kind, AT_ONCE],
    ),
  );
  const again = row?.again ?? 0;
  if (again > 0) {
    const entityId = kind.replaceAll('-', '_');
    await recordChange(client, { action: 'job.retry', entity: 'job', entityId });
  }
  return again;
}
