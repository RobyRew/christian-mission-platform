/**
 * What Today says before camp beyond what waits (docs/slices/P1-23.md, section 7; the pictures of who comes for the first
 * time and of who came before): the last village the person was in, their team once it is open to them, the day the teams
 * are told, the days ahead, and what a day at camp is like by its hours.
 *
 * Every part is what the database holds: the hours are the events of the season's own programme, and a season without
 * them draws none; the day of the teams is there only while the office shows it. Read in the person's own context, each
 * part through the loader its own page uses; one that cannot be read is logged by its name and left out.
 */
import { dayIn } from '@platform/core/season/time';
import type { OwnEvent } from '@platform/season/events/portal';
import { readOwnDoors } from '@platform/season/teams/opening';
import type { OwnTeam } from '@platform/season/teams/portal';
import type { PastSeason } from '@platform/season/thanks/past';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { loadOwnCalendar } from '../events/load.ts';
import { loadOwnTeams } from '../teams/load.ts';
import { loadOwnShirt, type OwnShirt } from '../trip/load.ts';
import type { TripSeason } from '../trip-steps/load.ts';

import { hourIn, type TodaySeason } from './today.ts';
import { nextEvents, part } from './waiting.ts';

/** The most hours drawn of a day at camp, and the fewest that make one. */
export const SPOTS_MOST = 5;
export const SPOTS_LEAST = 3;
/** The most days ahead drawn. */
export const DAYS_MOST = 4;

const DAY = 86_400_000;
/** How far ahead the days are looked for when the season has no last day. */
const AHEAD_DAYS = 120;

/** What Today draws before camp beside the things to do. */
export interface BeforeCamp {
  /** They were part of an earlier season, so nothing is explained to them. */
  came: boolean;
  /** Where they were the last time, once a team of theirs is known. */
  last: { place: string; year: string } | undefined;
  /** Their team of this season, once it is open to them. */
  team: OwnTeam | undefined;
  /** The hour they are told their team, while it is ahead of them and the office shows it. */
  toldAt: Date | undefined;
  /** The next events, and the hours of one day of the camp. */
  events: OwnEvent[];
  hours: OwnEvent[];
  /** The T-shirt they asked for. */
  shirt: OwnShirt | undefined;
}

/** Whether `event` is of this season's own programme, with an hour. */
function hasHour(event: OwnEvent, season: string): boolean {
  return event.season === season && !event.cancelled && !event.allDay;
}

/**
 * The hours of the first full day of the camp: at most five, the first and the last among them and the others as evenly
 * spread as they come. A programme with fewer than three hours on any day says nothing of a day.
 */
export function dayAhead(
  events: readonly OwnEvent[],
  season: Pick<TripSeason, 'id' | 'startsOn' | 'endsOn'>,
): OwnEvent[] {
  const { startsOn, endsOn } = season;
  if (startsOn === null || endsOn === null) return [];
  const days = new Map<string, OwnEvent[]>();
  for (const event of events) {
    const day = dayIn(event.startsAt, event.timeZone);
    if (day === null || day < startsOn || day > endsOn || !hasHour(event, season.id)) continue;
    days.set(day, [...(days.get(day) ?? []), event]);
  }
  const most = Math.max(0, ...[...days.values()].map((each) => Math.min(each.length, SPOTS_MOST)));
  if (most < SPOTS_LEAST) return [];
  const [first] = [...days].filter(([, each]) => each.length >= most).sort(byDay);
  const all = [...(first?.[1] ?? [])].sort(
    (one, other) => one.startsAt.getTime() - other.startsAt.getTime(),
  );
  if (all.length <= SPOTS_MOST) return all;
  const step = (all.length - 1) / (SPOTS_MOST - 1);
  return Array.from({ length: SPOTS_MOST }, (_, index) => all[Math.round(index * step)]).filter(
    (each) => each !== undefined,
  );
}

function byDay([one]: [string, unknown], [other]: [string, unknown]): number {
  return one.localeCompare(other);
}

/** The year of the season before this one the person was in, with the village of their team there. */
export function lastTime(
  teams: readonly Pick<OwnTeam, 'season' | 'location'>[],
  past: readonly Pick<PastSeason, 'id' | 'startsOn'>[],
  season: string,
): BeforeCamp['last'] {
  const before = past
    .filter((each) => each.id !== season && each.startsOn !== null)
    .sort((one, other) => (other.startsOn ?? '').localeCompare(one.startsOn ?? ''));
  for (const each of before) {
    const place = teams.find((team) => team.season.id === each.id)?.location.name;
    if (place !== undefined && place !== '') {
      return { place, year: (each.startsOn ?? '').slice(0, 4) };
    }
  }
  return undefined;
}

/** One day ahead, as a card says it. */
export interface DayAhead {
  key: string;
  day: string;
  kind: 'event' | 'training' | 'team';
  event?: OwnEvent;
  /** The hour, `HH:MM` as the season's clock has it, and the place, where they are known. */
  hour?: string | undefined;
  place?: string | undefined;
}

/**
 * The days ahead of somebody who goes, the soonest first: the events before the camp, the training day of the season
 * where the programme does not say it itself, and the day the teams are told.
 */
export function daysAhead(
  events: readonly OwnEvent[],
  season: Pick<
    TodaySeason,
    'startsOn' | 'trainingDay' | 'trainingHour' | 'trainingVenue' | 'timeZone' | 'today'
  >,
  toldAt: Date | undefined,
): DayAhead[] {
  const { startsOn, trainingDay, trainingHour, trainingVenue, timeZone, today } = season;
  const days: DayAhead[] = [];
  let trained = false;
  for (const event of events) {
    const day = dayIn(event.startsAt, event.timeZone);
    if (day === null || (startsOn !== null && day >= startsOn)) continue;
    if (event.kind === 'training' && day === trainingDay) trained = true;
    days.push({
      key: event.id,
      day: day < today ? today : day,
      kind: 'event',
      event,
      hour: event.allDay ? undefined : hourIn(event.startsAt, event.timeZone),
      place: event.place ?? undefined,
    });
  }
  if (trainingDay !== null && trainingDay >= today && !trained) {
    days.push({
      key: 'training',
      day: trainingDay,
      kind: 'training',
      hour: trainingHour ?? undefined,
      place: trainingVenue ?? undefined,
    });
  }
  const told = toldAt === undefined ? null : dayIn(toldAt, timeZone);
  if (toldAt !== undefined && told !== null) {
    days.push({ key: 'team', day: told, kind: 'team', hour: hourIn(toldAt, timeZone) });
  }
  return days
    .sort(
      (one, other) =>
        one.day.localeCompare(other.day) || (one.hour ?? '').localeCompare(other.hour ?? ''),
    )
    .slice(0, DAYS_MOST);
}

/** What Today draws before the camp of `season`, whose earlier seasons are `past`. */
export async function loadBefore(
  pool: pg.Pool,
  person: string,
  season: TodaySeason,
  a: { now: Date; requestId: string; past: readonly PastSeason[] },
): Promise<BeforeCamp> {
  const where = { requestId: a.requestId };
  const teams = await part('teams', [], where, () => loadOwnTeams(pool, person));
  const doors = await part('team doors', [], where, () => asOwn(pool, person, readOwnDoors));
  const to =
    season.endsOn === null
      ? new Date(a.now.getTime() + AHEAD_DAYS * DAY)
      : new Date(Date.parse(`${season.endsOn}T00:00:00Z`) + 2 * DAY);
  const events = await part('days', [], where, () =>
    loadOwnCalendar(pool, person, { from: a.now, to }),
  );
  const door = doors.find((each) => each.season === season.id);
  return {
    came: a.past.some((each) => each.id !== season.id),
    last: lastTime(teams, a.past, season.id),
    team: teams.find((each) => each.season.id === season.id),
    // The door keeps the hour of the others for a leader who knows first, and for whoever was told before them.
    toldAt: door?.state === 'closed' ? (door.opensAt ?? undefined) : undefined,
    events: nextEvents(events, a.now, events.length),
    hours: dayAhead(events, season),
    shirt: await part('shirt', undefined, where, () => loadOwnShirt(pool, person)),
  };
}
