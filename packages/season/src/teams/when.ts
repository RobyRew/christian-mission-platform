/**
 * The days the sheet of an opening is filled in with, and a typed day and hour as a moment (docs/slices/P1-24.md,
 * section 4). An hour of the teams is one of the season's own clock, wherever whoever types it is, so the database reads
 * it in the season's zone, by the rules it counts the opening by. Raw SQL with bound values only, in a context made for
 * `teams.read` or `teams.manage`.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { TeamError } from './errors.ts';

/** The season's own clock and the days near an opening, each `YYYY-MM-DD`. */
export interface OpeningDays {
  timeZone: string;
  /** Today where the season takes place. */
  today: string;
  trainingDay: string | null;
  /** `HH:MM`, by the season's clock; null while nobody gave one. */
  trainingHour: string | null;
  startsOn: string | null;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The days of the season; `not_found` out of the reach of the context. */
export async function readOpeningDays(client: Queryable, season: string): Promise<OpeningDays> {
  const [row] = rowsOf<{
    time_zone: string;
    today: string;
    training_day: string | null;
    training_hour: string | null;
    starts_on: string | null;
  }>(
    await client.query(
      `select time_zone, to_char(now() at time zone time_zone, 'YYYY-MM-DD') as today,
              training_day::text as training_day, to_char(training_hour, 'HH24:MI') as training_hour,
              starts_on::text as starts_on
         from season where id = $1`,
      [season],
    ),
  );
  if (row === undefined) throw new TeamError('not_found');
  return {
    timeZone: row.time_zone,
    today: row.today,
    trainingDay: row.training_day,
    trainingHour: row.training_hour,
    startsOn: row.starts_on,
  };
}

/** Whether a text is a day some calendar has: `2027-02-30` is none. */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const at = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text);
}

/**
 * The moment of a day (`YYYY-MM-DD`) and an hour (`HH:MM`) as they are typed, by the season's clock; null for a text
 * that is no day or no hour. An hour the clock jumps over in spring is the one it lands on.
 */
export async function momentIn(
  client: Queryable,
  season: string,
  typed: { day: string; hour: string },
): Promise<Date | null> {
  const id = normalId(season);
  const hour = /^([01]\d|2[0-3]):[0-5]\d/.exec(typed.hour)?.[0];
  if (id === undefined || hour === undefined || !isDay(typed.day)) return null;
  const [row] = rowsOf<{ at: Date | null }>(
    await client.query(
      `select $2::timestamp at time zone s.time_zone as at from season s where s.id = $1`,
      [id, `${typed.day} ${hour}`],
    ),
  );
  return row?.at ?? null;
}
