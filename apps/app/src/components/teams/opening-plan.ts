/**
 * The sheet of an opening as a form (docs/slices/P1-24.md, section 4): what stands in it when it is drawn, and what a
 * post of it asks of `planOpening`. The day and the hour are the season's own (`momentIn`), and an hour that is not ahead
 * is refused here for the leaders too: the store takes a past one of theirs for now, and whoever typed the day of
 * yesterday would have told them in thirty seconds.
 */
import type { Queryable } from '@platform/db/context';
import { TeamError } from '@platform/season/teams/errors';
import { readVersion } from '@platform/season/teams/input';
import {
  closeOpening,
  type OpeningPlan,
  readOpening,
  type TeamOpening,
} from '@platform/season/teams/opening';
import { momentIn, type OpeningDays } from '@platform/season/teams/when';

import type { Values } from '../staff/form.ts';

/** What the address asks for: the sheet of the opening, drawn open. */
export const OPENING = 'opening';

export interface SheetValues {
  way: 'hour' | 'now';
  day: string;
  hour: string;
  countdown: boolean;
  leaders: boolean;
  leadersDay: string;
  leadersHour: string;
}

/** The hour a training day is offered with: its afternoon, once everybody is there. */
const AFTERNOON = '16:00';

/** The day and the hour of a moment by the season's clock, as the fields of a form hold them. */
export function clockOf(at: Date, timeZone: string): { day: string; hour: string } {
  const [day = '', hour = ''] = new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  })
    .format(at)
    .split(' ');
  return { day, hour };
}

function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** Whether the hour of the leaders has come: it is not chosen again, and stays when the others' moves. */
export function leadersKnow(opening: TeamOpening): boolean {
  return (
    opening.leaders === 'placed' || (opening.leadersAt !== null && opening.leadersAt <= opening.now)
  );
}

/** Whether an hour is set that has not come. */
export function isPlanned(opening: TeamOpening): boolean {
  return opening.opensAt !== null && opening.opensAt > opening.now;
}

/**
 * What the sheet holds: what was posted and refused; the hour that is set; else the afternoon of the training day, while
 * that is ahead. The countdown is shown unless somebody took it off. The leaders know first where the season says so and,
 * once something is planned, as it was planned: taken off, it stays off in the season's choice alone (`team_opening_set`
 * writes `before` and never takes it back), and moving the hour would tell them early without anybody asking for it.
 */
export function sheetValues(opening: TeamOpening, days: OpeningDays, posted?: Values): SheetValues {
  if (posted !== undefined) {
    return {
      way: posted['way'] === 'now' ? 'now' : 'hour',
      day: posted['day'] ?? '',
      hour: posted['hour'] ?? '',
      countdown: posted['countdown'] === 'yes',
      leaders: posted['leaders'] === 'yes',
      leadersDay: posted['leadersDay'] ?? '',
      leadersHour: posted['leadersHour'] ?? '',
    };
  }
  const { timeZone, today, trainingDay, trainingHour } = days;
  const set = opening.opensAt !== null && opening.way === 'hour';
  const training = trainingDay !== null && trainingDay >= today ? trainingDay : '';
  const { day, hour } =
    set && opening.opensAt !== null
      ? clockOf(opening.opensAt, timeZone)
      : {
          day: training,
          hour: training !== '' && (trainingHour ?? '') < AFTERNOON ? AFTERNOON : '',
        };
  const first =
    opening.leadersAt !== null
      ? clockOf(opening.leadersAt, timeZone)
      : { day: day > today ? dayBefore(day) : day, hour };
  return {
    way: 'hour',
    day,
    hour,
    countdown: set ? opening.countdown : true,
    leaders: opening.way === null ? opening.leaders === 'before' : opening.leadersAt !== null,
    leadersDay: first.day,
    leadersHour: first.hour,
  };
}

/** What a post of the sheet asks: `now`, or a day and an hour with its countdown and the hour of the leaders. */
export async function planOf(
  client: Queryable,
  season: string,
  form: URLSearchParams,
): Promise<OpeningPlan> {
  const version = readVersion(form.get('version'));
  const way = form.get('way');
  if (way === 'now') return { season, way, version };
  if (way !== 'hour') throw new TeamError('invalid', ['opensAt']);
  const typed = (name: string): string => (form.get(name) ?? '').trim();
  const opening = await readOpening(client, season);
  const opensAt = await momentIn(client, season, { day: typed('day'), hour: typed('hour') });
  if (opensAt === null || opensAt <= opening.now) throw new TeamError('invalid', ['opensAt']);
  let leadersAt: Date | null = null;
  if (leadersKnow(opening)) {
    // What has come for them stays: it is given back as it is held.
    leadersAt = opening.leadersAt;
  } else if (form.get('leaders') === 'yes') {
    leadersAt = await momentIn(client, season, {
      day: typed('leadersDay'),
      hour: typed('leadersHour'),
    });
    if (leadersAt === null || leadersAt <= opening.now || leadersAt > opensAt) {
      throw new TeamError('invalid', ['leadersAt']);
    }
  }
  return {
    season,
    way,
    opensAt,
    countdown: form.get('countdown') === 'yes',
    leadersAt,
    version,
  };
}

/**
 * Takes the opening back that the page was drawn from. The version is compared before and after, so that a press on an
 * old page does not take back what a colleague planned since: `stale`, and nothing is written.
 */
export async function takeBack(client: Queryable, season: string, version: number): Promise<void> {
  if ((await readOpening(client, season)).version !== version) throw new TeamError('stale');
  await closeOpening(client, { season });
  if ((await readOpening(client, season)).version !== version + 1) throw new TeamError('stale');
}
