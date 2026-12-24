/**
 * What waits for the person on the dashboard (docs/slices/P2-15.md, choices 5 to 7; POR-01): travel not given,
 * each season's checklist with its progress, the next events, the open surveys not sent, the person's tasks
 * due, for a leader, the money of their teams, and the writes sent from a device that the rules refused
 * (docs/slices/P4-06.md, part 6). Each part is read through the loader its own page uses,
 * in a transaction of its own and the context that page reads it in; a part the person's roles do not open
 * is empty, and a part whose read fails is empty and logged by its name and code. Nothing here decides
 * access: each page that a row leads to is guarded on its own.
 */
import type { OwnTrip } from '@platform/apply/trip/travel';
import { type Actor, authorizeAnywhere, isPlain } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import type { OwnSeasonSummary } from '@platform/season/checklists/own';
import type { OwnEvent } from '@platform/season/events/portal';
import type { OwnSurvey } from '@platform/season/surveys/own';
import { countRefusedWrites } from '@platform/season/sync/writes';
import type { TaskCard } from '@platform/season/tasks/tasks';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { loadChecklists } from '../checklists/load.ts';
import { loadOwnCalendar } from '../events/load.ts';
import { loadPortalTeams, type PortalTeam } from '../finance/load.ts';
import { loadOwnSurveys } from '../surveys/load.ts';
import { loadMyTasks } from '../tasks/load.ts';
import { loadOwnTrips } from '../trip/load.ts';

const log = createLogger({ service: 'app' });

/** How far ahead the events are looked for, in days (choice 7). */
export const EVENTS_AHEAD_DAYS = 60;
/** The most events drawn (choice 7). */
export const EVENTS_MOST = 3;
/** The most tasks drawn (choice 6). */
export const TASKS_MOST = 5;

export interface Waiting {
  /** The seasons whose travel the person has not given and may still give. */
  travel: OwnTrip[];
  /** The seasons ahead whose checklists have items, with how many the person ticked. */
  checklists: OwnSeasonSummary[];
  /** The next events, the soonest first. */
  events: OwnEvent[];
  /** The surveys that take answers and that the person has not sent. */
  surveys: OwnSurvey[];
  /** The person's tasks not done with a due day, the soonest first, at most `TASKS_MOST`. */
  tasks: TaskCard[];
  /** Whether more tasks are due than are drawn. */
  moreTasks: boolean;
  /** How many tasks are due in all, drawn or not. */
  tasksInAll: number;
  /** The teams the person leads whose money asks something of them. */
  money: PortalTeam[];
  /** How many writes sent from a device in the last seven days the rules refused. */
  refused: number;
}

/** Whether nothing waits: the dashboard then draws no list. */
export function nothingWaits(waiting: Waiting): boolean {
  return (
    waiting.travel.length === 0 &&
    waiting.checklists.length === 0 &&
    waiting.events.length === 0 &&
    waiting.surveys.length === 0 &&
    waiting.tasks.length === 0 &&
    waiting.money.length === 0 &&
    waiting.refused === 0
  );
}

/** The travel a person still has to give: a season whose travel is open and has none. */
export function travelToGive(trips: readonly OwnTrip[]): OwnTrip[] {
  return trips.filter((trip) => trip.open && trip.travel === null);
}

/** The seasons whose checklists hold an item and that are still ahead: not in thanks, not archived. */
export function checklistsWithItems(seasons: readonly OwnSeasonSummary[]): OwnSeasonSummary[] {
  return seasons.filter(
    (season) => season.items > 0 && season.state !== 'thanks' && season.state !== 'archived',
  );
}

/** The surveys to answer: open, and not sent. */
export function surveysToAnswer(surveys: readonly OwnSurvey[]): OwnSurvey[] {
  return surveys.filter((survey) => survey.open && survey.state !== 'sent');
}

/**
 * The tasks due: not done, with a due day, the soonest first, at most `most`; `more` when they are more than that,
 * and how many they are in all.
 */
export function tasksDue(
  tasks: readonly TaskCard[],
  most: number = TASKS_MOST,
): { tasks: TaskCard[]; more: boolean; all: number } {
  const due = tasks
    .filter((task) => task.state !== 'done' && task.dueOn !== null)
    .sort((one, other) => (one.dueOn ?? '').localeCompare(other.dueOn ?? ''));
  return { tasks: due.slice(0, most), more: due.length > most, all: due.length };
}

/** The next events: not cancelled, starting at or after `now`, the soonest first, at most `most`. */
export function nextEvents(
  events: readonly OwnEvent[],
  now: Date,
  most: number = EVENTS_MOST,
): OwnEvent[] {
  return events
    .filter((event) => !event.cancelled && event.endsAt.getTime() >= now.getTime())
    .sort((one, other) => one.startsAt.getTime() - other.startsAt.getTime())
    .slice(0, most);
}

/** `work`'s answer, or `empty` after logging its failure by the part's name. */
async function part<T>(
  name: string,
  empty: T,
  where: { requestId: string },
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    log.error('portal waiting failed', { part: name, ...failureFields(error), ...where });
    return empty;
  }
}

/**
 * What waits for `person`, whose actor is `actor`, read with the second factor the session has
 * (`loadHome`, docs/hardening.md, review H4, P2-15.1): the checklists under `checklists.use` held plainly,
 * the money under `money.view`, the rest in the person's own context. Two rows are drawn from the actor's
 * roles, and a staff role counts in them only when the session has a second factor:
 *
 * - `money`: only a staff role gives `money.view` (a Team Leader's for their teams), so a leader whose
 *   session has no second factor is shown no money;
 * - `checklists`: a staff role's `checklists.use` (a Team Leader's or a coordinator's) then does not count,
 *   and the seasons are those of the person's other roles (missionary, applicant).
 *
 * The travel, the events, the surveys, the tasks and the refused writes are read in the person's own
 * context and do not depend on it.
 */
export async function loadWaiting(
  pool: pg.Pool,
  person: string,
  actor: Actor | undefined,
  a: { now: Date; requestId: string },
): Promise<Waiting> {
  const where = { requestId: a.requestId };
  const trips = await part('travel', [], where, () => loadOwnTrips(pool, person));
  const checklists =
    actor !== undefined && isPlain(authorizeAnywhere(actor, 'checklists.use'))
      ? await part('checklists', [], where, async () => (await loadChecklists(pool, actor)).seasons)
      : [];
  const events = await part('events', [], where, () =>
    loadOwnCalendar(pool, person, {
      from: a.now,
      to: new Date(a.now.getTime() + EVENTS_AHEAD_DAYS * 86_400_000),
    }),
  );
  const surveys = await part('surveys', [], where, () => loadOwnSurveys(pool, person));
  const tasks = await part('tasks', [], where, async () => (await loadMyTasks(pool, person)).tasks);
  const money =
    actor === undefined ? [] : await part('money', [], where, () => loadPortalTeams(pool, actor));
  const refused = await part('sync', 0, where, () =>
    asOwn(pool, person, (client) => countRefusedWrites(client)),
  );
  const due = tasksDue(tasks);
  return {
    travel: travelToGive(trips),
    checklists: checklistsWithItems(checklists),
    events: nextEvents(events, a.now),
    surveys: surveysToAnswer(surveys),
    tasks: due.tasks,
    moreTasks: due.more,
    tasksInAll: due.all,
    money,
    refused,
  };
}
