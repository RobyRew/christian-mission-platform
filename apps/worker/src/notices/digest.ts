/**
 * The `application-digest` job (docs/slices/P1-14.md, decisions 17 and 18, and "The contract of parts 2a and
 * 2b", 11 to 13): once a day, the applications submitted since the last digest and the ones waiting, counted
 * by season, to the staff who see every application of those seasons.
 *
 * Everything runs in the job's transaction, under the system context `digest`: the messages, the row of
 * `digest_run` and the job's `done` commit together or not at all. An attempt that fails has sent nothing,
 * and the next one starts again; a slot that has its row is not counted twice.
 */
import type { Queryable } from '@platform/db/context';
import {
  APPLICATION_DIGEST_JOB,
  currentSlot,
  defineSchedule,
  type Schedule,
} from '@platform/db/queue';
import { digestMessage, type SeasonCount } from '@platform/email/notices/digest';
import { type Recipient, readersOf } from '@platform/email/notices/recipients';
import { enqueue } from '@platform/email/outbox';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';

/** Once a day at 06:00 UTC, until the owner answers (decision 17). */
export const APPLICATION_DIGEST_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'application-digest',
  kind: APPLICATION_DIGEST_JOB,
  everySeconds: 86_400,
  atUtc: '06:00',
});

/** How far before its slot the window of the first digest begins. */
const FIRST_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Takes turns on `digest_run`: a second digest at the same moment waits for the first one's row. */
const DIGEST_LOCK = `select pg_advisory_xact_lock(hashtextextended('digest_run', 0))`;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The slot a job was queued for. Its schedule queues it under the dedupe key `<name>:<slot>` (`fireSchedule`),
 * which stays on the job's row, so a job that ran late or was tried again still counts up to its own slot. A
 * job queued in another way has no such key and takes the latest slot of the schedule.
 */
async function slotOf(client: Queryable, job: string): Promise<Date> {
  const [row] = rowsOf<{ now: Date; key: string | null }>(
    await client.query(
      `select now() as now, (select dedupe_key from job where id = $1::bigint) as key`,
      [job],
    ),
  );
  const prefix = `${APPLICATION_DIGEST_SCHEDULE.name}:`;
  const key = row?.key ?? '';
  if (key.startsWith(prefix)) {
    const slot = new Date(key.slice(prefix.length));
    if (!Number.isNaN(slot.getTime())) return slot;
  }
  return currentSlot(APPLICATION_DIGEST_SCHEDULE, row?.now ?? new Date());
}

/**
 * The seasons that had an application submitted from `start` up to `end`, the end left out, with how many
 * and how many wait with status `submitted` now; the seasons with the most new ones first, since a message
 * lists a limited number.
 */
async function countsOf(client: Queryable, start: Date, end: Date): Promise<SeasonCount[]> {
  return rowsOf<SeasonCount>(
    await client.query(
      `select s.id::text as "seasonId", s.name,
              (count(*) filter (where a.submitted_at >= $1::timestamptz
                                  and a.submitted_at < $2::timestamptz))::integer as submitted,
              (count(*) filter (where a.status = 'submitted'))::integer as waiting
       from application a
       join season s on s.id = a.season_id
       group by s.id, s.name
       having count(*) filter (where a.submitted_at >= $1::timestamptz
                                 and a.submitted_at < $2::timestamptz) > 0
       order by submitted desc, s.id`,
      [start.toISOString(), end.toISOString()],
    ),
  );
}

/**
 * Queues the digest of the job's slot and writes the slot's row. The window runs from the end of the last
 * one, so that a day without a digest is counted in the next; a slot at or before that end has been counted
 * and ends here. Each recipient's message lists the seasons whose applications that person sees. With no
 * submission in the window nothing is queued, and the row is written all the same.
 *
 * It logs one line with how many seasons and recipients there were. A message the outbox refuses throws,
 * which ends the attempt with nothing queued.
 */
export function digestHandler(settings: TemplateSettings): JobHandler<Record<string, never>> {
  return {
    kind: APPLICATION_DIGEST_JOB,
    async handle(job, { client, log }) {
      await client.query(DIGEST_LOCK);
      const slot = await slotOf(client, job.id);
      const [last] = rowsOf<{ end: Date }>(
        await client.query(
          `select window_end as end from digest_run order by window_end desc limit 1`,
        ),
      );
      if (last !== undefined && last.end.getTime() >= slot.getTime()) return;
      const start = last?.end ?? new Date(slot.getTime() - FIRST_WINDOW_MS);

      const counts = await countsOf(client, start, slot);
      const readers = new Map<string, { recipient: Recipient; counts: SeasonCount[] }>();
      for (const season of counts) {
        for (const recipient of await readersOf(client, season.seasonId)) {
          const known = readers.get(recipient.person);
          if (known === undefined) readers.set(recipient.person, { recipient, counts: [season] });
          else known.counts.push(season);
        }
      }
      for (const reader of readers.values()) {
        const message = digestMessage(reader.recipient, reader.counts, settings);
        if (message !== undefined) await enqueue(client, message);
      }

      await client.query(
        `insert into digest_run (slot, window_start, window_end)
         values ($1::timestamptz, $2::timestamptz, $1::timestamptz)`,
        [slot.toISOString(), start.toISOString()],
      );
      log.info('application digest', { seasons: counts.length, recipients: readers.size });
    },
  };
}
