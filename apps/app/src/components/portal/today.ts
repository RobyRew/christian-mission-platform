/**
 * What Today reads and how it is arranged (docs/slices/P1-22.md, 3.11): the seasons of the person with the days
 * their home page counts from, which of its three pages the person has now (before camp, at camp, waiting for an
 * answer), and for a day at camp its hours, the late work of the team a leader leads, the team, and the cash and the
 * teams of the Receipt button.
 *
 * Read in the person's own context, and the cash under `money.view`, each through the loader its own page uses.
 * Nothing here decides access. No hour is drawn that no event says.
 */
import type { ApplicationStatus } from '@platform/apply/application';
import { nextStepOf } from '@platform/apply/portal/dashboard';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { dayIn, remaining } from '@platform/core/season/time';
import type { OwnEvent } from '@platform/season/events/portal';
import { listAdvances } from '@platform/season/finance/advances';
import { listExpenses } from '@platform/season/finance/expenses';
import { type Cash, cashOf } from '@platform/season/finance/summary';
import type { TaskCard } from '@platform/season/tasks/tasks';
import type { OwnTeam } from '@platform/season/teams/portal';
import { placeToday, type Step } from '@platform/ui/dated-line';
import type pg from 'pg';

import type { PortalPerson } from '../../portal/person.ts';
import { asStaff } from '../../staff.ts';
import { loadOwnCalendar } from '../events/load.ts';
import { loadTeamTasks } from '../tasks/load.ts';
import { loadOwnTeams } from '../teams/load.ts';
import type { TripSeason } from '../trip-steps/load.ts';
import { isOver, viewOf } from '../trip-steps/steps.ts';

import { part, type PortalTeam } from './waiting.ts';

/** A season of the person's, with what Today says of it beyond My trip. */
export interface TodaySeason extends TripSeason {
  timeZone: string;
  /** The hour and the place of the training day, each when the season has it. */
  trainingHour: string | null;
  trainingVenue: string | null;
  /** The day by which an answer is promised, when the season promises one that has not gone by. */
  answersOn: string | null;
  /** The days by which the travel and the contribution are asked, when the season has them and they have not gone by. */
  travelDueOn: string | null;
  contributionDueOn: string | null;
}

interface Row {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: string;
  time_zone: string;
  training_day: string | null;
  training_hour: string | null;
  training_venue: string | null;
  starts_on: string | null;
  ends_on: string | null;
  evaluation_day: string | null;
  answers_on: string | null;
  travel_due_on: string | null;
  contribution_due_on: string | null;
  starts_at: Date | string | null;
  accepts: boolean;
  status: ApplicationStatus | null;
  submitted_at: Date | null;
  team: string | null;
  team_name: string | null;
  location_name: string | null;
  function: string | null;
}

/**
 * The seasons of `person` that are not archived, in the person's own context: those they applied to, those whose team
 * they are in, and those they hold a role of a participant or of a team in, as My trip finds them (../trip-steps/load.ts).
 *
 * It is read in the transaction of `readDashboard`, which has recorded the reading of the person's applications: the
 * status and the day of sending joined here are of the same rows, and the visit is recorded once.
 */
export async function readTodaySeasons(
  client: pg.PoolClient,
  person: string,
  now: Date,
): Promise<TodaySeason[]> {
  const { rows } = await client.query<Row>(
    `select s.id::text as id, s.slug, s.name, s.state, s.time_zone,
            s.training_day::text as training_day, to_char(s.training_hour, 'HH24:MI') as training_hour,
            s.training_venue, s.starts_on::text as starts_on, s.ends_on::text as ends_on,
            s.evaluation_day::text as evaluation_day, s.answers_on::text as answers_on,
            s.travel_due_on::text as travel_due_on, s.contribution_due_on::text as contribution_due_on,
            case when s.starts_on is null then null
                 else season_start_instant(s.starts_on, s.start_hour, s.time_zone) end as starts_at,
            season_accepts_applications(s.id) as accepts,
            a.status, a.submitted_at,
            t.team::text as team, t.team_name, t.location_name, t.function
       from season s
       left join application a on a.season_id = s.id and a.person_id = $1
       left join lateral (
         select o.team, o.team_name, o.location_name, o.function
           from own_teams() o where o.season = s.id
          order by o.function = 'leader' desc, o.team_name limit 1
       ) t on true
      where s.state <> 'archived'
        and (a.id is not null
             or t.team is not null
             or exists (
               select from role_assignment r
                where r.person_id = $1
                  and r.revoked_at is null
                  and r.starts_at <= now()
                  and (r.ends_at is null or r.ends_at > now())
                  and ((r.season_id = s.id and r.role in ('missionary', 'alumni'))
                       or (r.team_id is not null and public.team_season(r.team_id) = s.id))
             ))
      order by s.starts_on nulls last, s.id`,
    [person],
  );
  return rows.map((row) => {
    const today = dayIn(now, row.time_zone) ?? now.toISOString().slice(0, 10);
    return seasonOf(row, today, now);
  });
}

/** A day the season names, while it is ahead: nobody is asked for something by yesterday (as in its emails). */
function ahead(day: string | null, today: string): string | null {
  return day !== null && day >= today ? day : null;
}

function seasonOf(row: Row, today: string, now: Date): TodaySeason {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    state: row.state,
    timeZone: row.time_zone,
    trainingDay: row.training_day,
    trainingHour: row.training_hour,
    trainingVenue: row.training_venue,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    evaluationDay: row.evaluation_day,
    answersOn: ahead(row.answers_on, today),
    travelDueOn: ahead(row.travel_due_on, today),
    contributionDueOn: ahead(row.contribution_due_on, today),
    application:
      row.status === null
        ? null
        : {
            next: nextStepOf(row.status, row.accepts),
            sentOn: row.submitted_at === null ? null : dayIn(row.submitted_at, row.time_zone),
          },
    today,
    daysLeft:
      row.starts_at === null ? null : (remaining(new Date(row.starts_at), now)?.days ?? null),
    team:
      row.team === null || row.team_name === null
        ? null
        : {
            id: row.team,
            name: row.team_name,
            place: row.location_name ?? '',
            leads: row.function === 'leader',
          },
  };
}

/** The page Today is for a season: before camp, at camp, or waiting for an answer. */
export type TodayView = 'before' | 'camp' | 'waiting';

/**
 * The page of `season`, or nothing for one Today draws as a card: a draft, a decision that is no place, a season in
 * thanks. Camp is the season's state, or its days where nobody has moved the state yet.
 */
export function todayView(season: TodaySeason): TodayView | undefined {
  if (isOver(season)) return undefined;
  switch (viewOf(season)) {
    case 'waiting':
      return 'waiting';
    case 'still':
      return undefined;
    case 'going':
      return season.state === 'in_mission' || dayOfCamp(season) !== undefined ? 'camp' : 'before';
  }
}

/**
 * The days the head of the page counts to the mission, or nothing for a season without a start. The last day before it
 * is one day still: the hours that are left make no whole day, and the page then began without its number.
 */
export function daysToGo(season: Pick<TodaySeason, 'daysLeft'>): number | undefined {
  return season.daysLeft === null ? undefined : Math.max(1, season.daysLeft);
}

/**
 * The announcement of today for the page of `season`, the newest of `announcements` first: one of another season the
 * person is in is news, and not the word of this day.
 */
export function wordOfDay<News extends { season: string; createdAt: Date }>(
  announcements: readonly News[],
  season: Pick<TodaySeason, 'id' | 'timeZone' | 'today'>,
): News | undefined {
  return announcements.find(
    (each) => each.season === season.id && dayIn(each.createdAt, season.timeZone) === season.today,
  );
}

const DAY = 86_400_000;

function dayNumber(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) / DAY;
}

/** Which day of the camp today is, of how many; nothing on a day outside of it, or without both days. */
export function dayOfCamp(
  season: Pick<TodaySeason, 'startsOn' | 'endsOn' | 'today'>,
): { day: number; days: number } | undefined {
  const { startsOn, endsOn, today } = season;
  if (startsOn === null || endsOn === null || today < startsOn || today > endsOn) return undefined;
  return {
    day: dayNumber(today) - dayNumber(startsOn) + 1,
    days: dayNumber(endsOn) - dayNumber(startsOn) + 1,
  };
}

/** The hour of `at` in `zone`, `HH:MM`. */
export function hourIn(at: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
  }).format(at);
}

/** The events that have an hour today, the soonest first: not cancelled, not of a whole day, begun today. */
export function hoursToday(events: readonly OwnEvent[], now: Date): OwnEvent[] {
  return events
    .filter(
      (event) =>
        !event.cancelled &&
        !event.allDay &&
        dayIn(event.startsAt, event.timeZone) === dayIn(now, event.timeZone),
    )
    .sort(
      (one, other) =>
        one.startsAt.getTime() - other.startsAt.getTime() ||
        one.endsAt.getTime() - other.endsAt.getTime(),
    );
}

/**
 * The day as a line of hours, from the events alone. An event that lasts still is the step of now, the last begun
 * when two last at once; between two events nothing is now and the sun stands on the way to the next.
 */
export function hourSteps(
  events: readonly OwnEvent[],
  now: Date,
  words: { title: (event: OwnEvent) => string; until: (hour: string) => string },
): Step[] {
  const at = now.getTime();
  const current = events.findLastIndex(
    (event) => event.startsAt.getTime() <= at && event.endsAt.getTime() > at,
  );
  const sun = placeToday(
    events.map((event) => event.startsAt.getTime()),
    at,
    events.at(-1)?.endsAt.getTime(),
  );
  return events.map((event, index): Step => {
    const state = index === current ? 'now' : event.startsAt.getTime() > at ? 'next' : 'done';
    const place = event.place ?? undefined;
    return {
      name: words.title(event),
      when: hourIn(event.startsAt, event.timeZone),
      state,
      note:
        state === 'now'
          ? [words.until(hourIn(event.endsAt, event.timeZone)), place]
              .filter((each) => each !== undefined)
              .join('. ')
          : place,
      ...(sun?.step === index ? { today: sun.share } : {}),
    };
  });
}

/** What the person has to do today, late first: their own tasks that are late, due today, or without a day. */
export function tasksToday(mine: readonly TaskCard[]): TaskCard[] {
  const rank = (task: TaskCard): number => (task.overdue ? 0 : task.dueToday ? 1 : 2);
  return mine
    .filter(
      (task) => task.state !== 'done' && (task.overdue || task.dueToday || task.dueOn === null),
    )
    .sort(
      (one, other) => rank(one) - rank(other) || (one.dueOn ?? '').localeCompare(other.dueOn ?? ''),
    );
}

/** What is late in the team and is not the reader's own, the longest late first. */
export function lateOfOthers(tasks: readonly TaskCard[]): TaskCard[] {
  return tasks
    .filter((task) => task.overdue && !task.mine)
    .sort((one, other) => (one.dueOn ?? '').localeCompare(other.dueOn ?? ''));
}

/** How many days `task` is late on the day `today`; one at least, as the database's day marked it. */
export function daysLate(task: Pick<TaskCard, 'dueOn'>, today: string): number {
  return task.dueOn === null ? 1 : Math.max(1, dayNumber(today) - dayNumber(task.dueOn));
}

/** The most lines of a day at camp drawn before "See all", and the most of them that are somebody else's late work. */
export const TODO_MOST = 6;
export const LATE_MOST = 3;

/** One line of "To do today": the late work of somebody else, a task of the person's own, or another thing that waits. */
export type Todo<Other> =
  { kind: 'late' | 'mine'; task: TaskCard } | { kind: 'other'; other: Other };

/**
 * The lines of "To do today" and the ones "See all" opens. A team with much late work does not push the leader's own
 * tasks off the page: of the others' the longest late are first, and the rest of them wait under "See all". One line
 * more than the most is drawn as it is, since "See all" would take its place for nothing.
 */
export function dayLines<Other>(
  late: readonly TaskCard[],
  mine: readonly TaskCard[],
  others: readonly Other[],
): { first: Todo<Other>[]; more: Todo<Other>[] } {
  const lines = (tasks: readonly TaskCard[], kind: 'late' | 'mine'): Todo<Other>[] =>
    tasks.map((task) => ({ kind, task }));
  const own: Todo<Other>[] = [
    ...lines(mine, 'mine'),
    ...others.map((other) => ({ kind: 'other' as const, other })),
  ];
  const all = [...lines(late, 'late'), ...own];
  if (all.length <= TODO_MOST + 1) return { first: all, more: [] };
  // With few of their own, the others' late work takes the lines that are left.
  const lent = Math.max(LATE_MOST, TODO_MOST - own.length);
  const kept = TODO_MOST - Math.min(late.length, lent);
  return {
    first: [...lines(late.slice(0, lent), 'late'), ...own.slice(0, kept)],
    more: [...lines(late.slice(lent), 'late'), ...own.slice(kept)],
  };
}

/** What a day at camp draws beside what waits. */
export interface CampDay {
  /** The events of today with an hour. */
  hours: OwnEvent[];
  /** The late tasks of the team the person leads, given to others or to nobody. */
  late: TaskCard[];
  /** The person's team, drawn on a day without hours. */
  team: OwnTeam | undefined;
}

export const NO_CAMP: CampDay = { hours: [], late: [], team: undefined };

/**
 * A day at camp of `person` in `season`; a part that cannot be read is logged by its name and left out. `manages`: the
 * person may make and move the tasks of their team, as an assistant leader may, and reads what is late in it too.
 */
export async function loadCampDay(
  pool: pg.Pool,
  person: string,
  season: TodaySeason,
  a: { now: Date; requestId: string; manages: boolean },
): Promise<CampDay> {
  const where = { requestId: a.requestId };
  const around = {
    from: new Date(a.now.getTime() - DAY),
    to: new Date(a.now.getTime() + DAY),
  };
  const events = await part('hours', [], where, () => loadOwnCalendar(pool, person, around));
  const hours = hoursToday(events, a.now);
  const { team } = season;
  const late =
    team !== null && (team.leads || a.manages)
      ? await part('team tasks', [], where, async () =>
          lateOfOthers((await loadTeamTasks(pool, person, team.id)).tasks),
        )
      : [];
  const own =
    hours.length === 0 && team !== null
      ? await part('team', undefined, where, async () =>
          (await loadOwnTeams(pool, person)).find((each) => each.team === team.id),
        )
      : undefined;
  return { hours, late, team: own };
}

/**
 * The teams the person may enter an expense for: those they lead, asked as the layout's Receipt button asks
 * (../../portal/nav.ts, `portalReceipt`), so that the card at a desk is there exactly when the button is.
 */
export function receiptTeams(
  actor: Actor | undefined,
  who: Pick<PortalPerson, 'leads'> | undefined,
): string[] {
  if (actor === undefined || who === undefined) return [];
  return who.leads.filter((team) => isPlain(authorize(actor, 'expenses.enter', { team })));
}

/**
 * The cash of the one team whose receipts the person enters, by currency: the advances confirmed less what was paid
 * from them, as the page of its money counts it. Nothing without `money.view` of that team.
 */
export async function loadHeld(
  pool: pg.Pool,
  actor: Actor,
  team: string,
  money: readonly PortalTeam[],
  a: { requestId: string },
): Promise<Cash[]> {
  const place = money.find((each) => each.team.id === team);
  if (place === undefined) return [];
  const season = place.season.id;
  return part('cash', [], { requestId: a.requestId }, () =>
    asStaff(pool, actor, 'money.view', async (client) =>
      cashOf(
        await listAdvances(client, season, team),
        await listExpenses(client, season, { team }),
      ),
    ),
  );
}
