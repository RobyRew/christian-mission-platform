/**
 * Everything Today reads for one opening (docs/slices/P1-22.md, 3.3): what waits (./queue.ts), what stands beside it
 * (./course.ts), and one record of the names it is about to draw. The record is written after the readings and before
 * anything is drawn: when it cannot be, no name is. A record opened from Today (`readBeside`) stands beside the same
 * names, whose reading is written in the same way, beside that of the record itself.
 */
import type { Actor } from '@platform/core/access/authorize';
import { recordAccess } from '@platform/db/records';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { failure } from '../../components/staff/refusal.ts';
import type { FrameSeason } from '../season.ts';
import { type Course, readCourse } from './course.ts';
import { type Queue, readQueue } from './queue.ts';
import { rememberWaits } from './remembered.ts';

/** What the season's own row says and the frame does not: when it was announced, and where and when they train. */
export interface SeasonDays {
  /** `YYYY-MM-DD`; none for a draft. */
  announced: string | null;
  trainingHour: string | null;
  trainingVenue: string | null;
}

export interface Today {
  queue: Queue;
  course: Course | undefined;
  days: SeasonDays;
}

const NO_DAYS: SeasonDays = { announced: null, trainingHour: null, trainingVenue: null };

async function readDays(client: pg.PoolClient, season: string): Promise<SeasonDays> {
  const { rows } = await client.query<SeasonDays>(
    `select (select to_char(min(t.occurred_at) at time zone s.time_zone, 'YYYY-MM-DD')
               from season_transition t where t.season_id = s.id and t.to_state = 'announced') as announced,
            to_char(s.training_hour, 'HH24:MI') as "trainingHour", s.training_venue as "trainingVenue"
       from season s where s.id = $1`,
    [season],
  );
  return rows[0] ?? NO_DAYS;
}

/** An archived season asks for nothing; what waits in the organisation does all the same. */
const asksOf = (season: FrameSeason | undefined): string | undefined =>
  season === undefined || season.state === 'archived' ? undefined : season.id;

/** One reading of names, with how many. Nothing is written when none was read. */
async function recordNames(
  client: pg.PoolClient,
  season: FrameSeason | undefined,
  rowCount: number,
): Promise<void> {
  if (rowCount === 0) return;
  await recordAccess(client, {
    kind: 'read',
    subject: 'waiting',
    filter: season === undefined ? {} : { season_id: season.id },
    rowCount,
  });
}

/** What waits, for the list beside the record `open`; nothing when its reading could not be recorded. */
export async function readBeside(
  pool: pg.Pool,
  actor: Actor,
  season: FrameSeason | undefined,
  requestId: string,
  open: string,
): Promise<Queue | undefined> {
  const read = await readQueue(pool, actor, asksOf(season), requestId, open);
  rememberWaits(actor, requestId, read.waits);
  try {
    await asOwn(pool, actor.person, (client) => recordNames(client, season, read.named));
  } catch (error) {
    failure(error, 'reading of Today not recorded', { requestId, page: 'today.beside' });
    return undefined;
  }
  return read.queue;
}

/** Today for `actor`; nothing when its reading could not be recorded. */
export async function readToday(
  pool: pg.Pool,
  actor: Actor,
  season: FrameSeason | undefined,
  requestId: string,
): Promise<Today | undefined> {
  const [read, course] = await Promise.all([
    readQueue(pool, actor, asksOf(season), requestId),
    season === undefined ? undefined : readCourse(pool, actor, season, requestId),
  ]);
  rememberWaits(actor, requestId, read.waits);
  let days: SeasonDays;
  try {
    // The person's own context: the season's days are everybody's to read, and the record names who read.
    days = await asOwn(pool, actor.person, async (client) => {
      await recordNames(client, season, read.named + (course?.named ?? 0));
      return season === undefined ? NO_DAYS : readDays(client, season.id);
    });
  } catch (error) {
    failure(error, 'reading of Today not recorded', { requestId, page: 'today' });
    return undefined;
  }
  return { queue: read.queue, course, days };
}
