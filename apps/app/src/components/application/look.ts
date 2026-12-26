/**
 * The sea a season's page is headed with (docs/slices/P1-23.md, sections 3 and 10): the colour of the season's year and
 * how far it has come, counted as the frame counts them (src/panel/season.ts), for a page that is reached with the code
 * of an email and has no frame to ask.
 */
import type pg from 'pg';

import { courseOf, type SeasonColour, yearColours } from '../../shell/course.ts';
import type { ApplySeason } from '../apply/season.ts';

/** What `SeasonSky.astro` draws a season from. */
export interface SeasonLook {
  /** What the waves are counted from: the season's address. */
  seed: string;
  colour: SeasonColour;
  /** How far the season has come, 0 to 1, where the sun stands. */
  at: number;
}

/** The day `YYYY-MM-DD` it is in `timeZone`. */
export function dayIn(timeZone: string, now: Date = new Date()): string {
  // The calendar of `en-CA` writes a day as `YYYY-MM-DD`.
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
}

/** How far a season has come. */
function course(season: ApplySeason, now: Date): number {
  return courseOf({
    state: season.state,
    today: dayIn(season.timeZone, now),
    days: {
      registration_opens_on: season.registrationOpensOn,
      registration_closes_on: season.registrationClosesOn,
      training_day: season.trainingDay,
      starts_on: season.startsOn,
      ends_on: season.endsOn,
      evaluation_day: season.evaluationDay,
    },
  });
}

/**
 * The look of a season among all there are, since each has the colour of its place in time. The seasons are the
 * organisation's own rows and no person's. A page is drawn in the first colour when they cannot be read: no page of an
 * application is refused for the colour of its water.
 */
export async function seasonLook(
  pool: Pick<pg.Pool, 'query'> | undefined,
  season: ApplySeason,
  now: Date = new Date(),
): Promise<SeasonLook> {
  let colour: SeasonColour = 'orange';
  try {
    const { rows } = (await pool?.query<{ id: string; starts_on: string | null }>(
      `select id::text as id, starts_on::text as starts_on from season`,
    )) ?? { rows: [] };
    const all = rows.map(({ id, starts_on }) => ({ id, days: { starts_on } }));
    colour = yearColours(all).get(season.id) ?? colour;
  } catch {
    // Drawn in the first colour.
  }
  return { seed: season.slug, colour, at: course(season, now) };
}
