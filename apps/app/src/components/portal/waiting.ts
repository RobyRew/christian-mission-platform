/**
 * What waits for the person on the dashboard (docs/slices/P2-15.md, choices 5 to 7; POR-01): the staff roles that
 * wait for the second sign-in step, travel not given, a contribution not given, the rules not read, each season's checklist with its
 * progress, the next events, the open surveys not sent, the person's tasks due, for a leader, the money of their
 * teams, and the writes sent from a device that were refused and are still to be put right
 * (docs/slices/P4-06.md, part 6). Each part is read through the loader its own page uses,
 * in a transaction of its own and the context that page reads it in; a part the person's roles do not open
 * is empty, and a part whose read fails is empty and logged by its name and code. Nothing here decides
 * access: each page that a row leads to is guarded on its own.
 */
import type { OwnTrip } from '@platform/apply/trip/travel';
import { type Actor, authorizeAnywhere, isPlain } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import type { OwnRules, OwnSeasonSummary } from '@platform/season/checklists/own';
import type { OwnEvent } from '@platform/season/events/portal';
import type { OwnSurvey } from '@platform/season/surveys/own';
import type { TaskCard } from '@platform/season/tasks/tasks';
import type pg from 'pg';

import { type OwnRole, waitingRoles } from '../../activation.ts';
import { asOwn } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { loadChecklists } from '../checklists/load.ts';
import { loadOwnCalendar } from '../events/load.ts';
import { loadPortalTeams, type PortalTeam } from '../finance/load.ts';
import { loadOwnSurveys } from '../surveys/load.ts';
import { loadToFix } from '../sync/load.ts';
import type { ToFix } from '../sync/refused.ts';
import { loadMyTasks } from '../tasks/load.ts';
import { loadOwnTrips } from '../trip/load.ts';

import { archivedAssignments } from './load.ts';
import { begunRoles } from './step.ts';

export type { PortalTeam } from '../finance/load.ts';

const log = createLogger({ service: 'app' });

/** How far ahead the events are looked for, in days (choice 7). */
export const EVENTS_AHEAD_DAYS = 60;
/** The most events drawn (choice 7). */
export const EVENTS_MOST = 3;
/** The most tasks drawn (choice 6). */
export const TASKS_MOST = 5;

export interface Waiting {
  /**
   * The person's staff roles that have begun, in no archived season, and open nothing until the second sign-in step
   * is there.
   */
  roles: OwnRole[];
  /** The seasons whose travel the person has not given and may still give. */
  travel: OwnTrip[];
  /** The seasons ahead that ask an amount of the person which nobody has marked as given. */
  contributions: OwnTrip[];
  /** The rules, when the person has not read the version in force: none read before, or an earlier one. */
  rules: 'unread' | 'changed' | null;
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
  /** Every task given to the person, done or not, for the day at camp (./today.ts) and the line after a tick. */
  mine: TaskCard[];
  /** The teams the person leads, each with what its money asks of them, which may be nothing. */
  money: PortalTeam[];
  /** The writes sent from a device that were refused and are still to be put right, as /portal/sync lists them. */
  refused: ToFix[];
  /** The same reads as they came, for what is given already (./ready.ts). */
  given?: Given | undefined;
}

/** What a person has given for their seasons, or has read. */
export interface Given {
  trips: readonly OwnTrip[];
  rules: OwnRules | undefined;
  lists: readonly OwnSeasonSummary[];
}

/** Whether nothing waits: the dashboard then draws no list. */
export function nothingWaits(waiting: Waiting): boolean {
  return (
    waiting.roles.length === 0 &&
    waiting.travel.length === 0 &&
    waiting.contributions.length === 0 &&
    waiting.rules === null &&
    waiting.checklists.length === 0 &&
    waiting.events.length === 0 &&
    waiting.surveys.length === 0 &&
    waiting.tasks.length === 0 &&
    waiting.money.every(({ asks }) => asks.confirm === 0 && asks.answer === 0) &&
    waiting.refused.length === 0
  );
}

/** The travel a person still has to give: a season whose travel is open and has none. */
export function travelToGive(trips: readonly OwnTrip[]): OwnTrip[] {
  return trips.filter((trip) => trip.open && trip.travel === null);
}

/** The contributions a person still has to give: of a season ahead, with an amount; a voluntary one asks nothing. */
export function contributionsToGive(trips: readonly OwnTrip[]): OwnTrip[] {
  return trips.filter(
    ({ open, contribution }) =>
      open && contribution.state === 'pending' && contribution.expected !== null,
  );
}

/** Whether the version of the rules in force is still to be read, by a person who read an earlier one or none. */
export function rulesToRead(own: OwnRules): Waiting['rules'] {
  if (own.rules === null || own.acknowledgedAt !== null) return null;
  return own.earlierAt === null ? 'unread' : 'changed';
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
export async function part<T>(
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
 * The staff roles the home page asks the second step for: begun, and of no archived season, whose money and people
 * nobody works on any more. The page of the step still lists every role that waits.
 */
export async function rolesToOpen(pool: pg.Pool, person: string): Promise<OwnRole[]> {
  const begun = begunRoles(await waitingRoles(pool, person));
  if (begun.length === 0) return begun;
  const over = await asOwn(pool, person, (client) =>
    archivedAssignments(
      client,
      begun.map((role) => role.id),
    ),
  );
  return begun.filter((role) => !over.has(role.id));
}

/**
 * What waits for `person`, whose actor is `actor`, read with the second factor the session has
 * (`loadHome`, docs/hardening.md, review H4, P2-15.1): the rules and the checklists under `checklists.use` held
 * plainly, the money under `money.view`, the rest in the person's own context. Two rows are drawn from the actor's
 * roles, and a staff role counts in them only when the session has a second factor:
 *
 * - `money`: only a staff role gives `money.view` (a Team Leader's for their teams), so a leader whose
 *   session has no second factor is shown no money;
 * - `checklists`: a staff role's `checklists.use` (a Team Leader's or a coordinator's) then does not count,
 *   and the seasons are those of the person's other roles (missionary, applicant).
 *
 * The roles that wait, the travel, the events, the surveys, the tasks and the refused writes are read in the
 * person's own context and do not depend on it.
 */
export async function loadWaiting(
  pool: pg.Pool,
  person: string,
  actor: Actor | undefined,
  a: { now: Date; requestId: string },
): Promise<Waiting> {
  const where = { requestId: a.requestId };
  const roles = await part('roles', [], where, () => rolesToOpen(pool, person));
  const trips = await part('travel', [], where, () => loadOwnTrips(pool, person));
  const checklists =
    actor !== undefined && isPlain(authorizeAnywhere(actor, 'checklists.use'))
      ? await part('checklists', undefined, where, () => loadChecklists(pool, actor))
      : undefined;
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
  const refused = await part('sync', [], where, () => loadToFix(pool, person));
  const due = tasksDue(tasks);
  return {
    roles,
    travel: travelToGive(trips),
    contributions: contributionsToGive(trips),
    rules: checklists === undefined ? null : rulesToRead(checklists.own),
    checklists: checklistsWithItems(checklists?.seasons ?? []),
    events: nextEvents(events, a.now),
    surveys: surveysToAnswer(surveys),
    tasks: due.tasks,
    moreTasks: due.more,
    tasksInAll: due.all,
    mine: tasks,
    money,
    refused,
    given: { trips, rules: checklists?.own, lists: checklists?.seasons ?? [] },
  };
}
