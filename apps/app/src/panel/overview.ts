/**
 * What waits for a person on the control panel's overview (docs/slices/P1-18.md, decision 10): applications to
 * decide, minors without a guardian's consent, new messages, expenses to review, data requests, advances not
 * confirmed, testimonials and tasks, drafts not published and jobs that failed; and the season in progress.
 *
 * Each number is read in a transaction of its own under the person's own context, with the permission of the
 * route its row opens, as that route reads (`asStaff`, and `asStaffHolding` where the route's guard holds a
 * condition): the database counts only the rows the person may open, and the statement narrows them as the
 * list does. A number whose page the person does not see is not asked; one that fails is told as not read, and
 * the others are drawn all the same.
 *
 * Counting reads no row's content, so no read is recorded (each list records its own reads).
 */
import { APPLICATIONS, Bindings, conditionsOf } from '@platform/apply/staff/list';
import { type View, viewOf } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { isSeasonState, SEASON_STATES, type SeasonState } from '@platform/core/season/states';
import type pg from 'pg';

import { asStaff, asStaffHolding } from '../staff.ts';
import type { Params } from '../routes.ts';

const log = createLogger({ service: 'app' });

/** Anything that runs a statement: a client of a transaction. */
interface Queryable {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: unknown[] }>;
}

/** How many seasons are in one state. */
export interface StateCount {
  state: SeasonState;
  count: number;
}

/** The seasons the context reads, counted by state, in the order of the states; a state with none left out. */
export async function seasonsByState(client: Queryable): Promise<StateCount[]> {
  const result = await client.query(
    'select state, count(*)::integer as count from season group by state',
  );
  const counts = new Map<SeasonState, number>();
  for (const row of result.rows as { state: unknown; count: unknown }[]) {
    if (isSeasonState(row.state) && typeof row.count === 'number') counts.set(row.state, row.count);
  }
  return SEASON_STATES.flatMap((state) => {
    const count = counts.get(state);
    return count === undefined ? [] : [{ state, count }];
  });
}

/** The number a statement of one `count` column gives. */
async function countOf(client: Queryable, text: string, values: readonly unknown[] = []) {
  const result = await client.query(text, values);
  const [row] = result.rows as { count?: unknown }[];
  return typeof row?.count === 'number' ? row.count : 0;
}

/** The messages of the inbox the context reads that are new and not marked spam. */
export function newMessages(client: Queryable): Promise<number> {
  return countOf(
    client,
    'select count(*)::integer as count from contact_message where status = $1 and spam_at is null',
    ['new'],
  );
}

/** The pages of the public site that have a draft, which is not yet what the site shows. */
export function pageDrafts(client: Queryable): Promise<number> {
  return countOf(
    client,
    'select count(distinct page_id)::integer as count from page_revision where status = $1',
    ['draft'],
  );
}

/** The resources that are not published. */
export function unpublishedResources(client: Queryable): Promise<number> {
  return countOf(
    client,
    'select count(*)::integer as count from resource where published_at is null',
  );
}

/** The testimonials of the reach that wait for a decision. */
export function pendingTestimonials(client: Queryable): Promise<number> {
  return countOf(client, 'select count(*)::integer as count from testimonial where status = $1', [
    'pending',
  ]);
}

/** The time a failed job is told for, as the system page tells it: the last day. */
const JOBS_SINCE_MS = 86_400_000;

/** The jobs that failed for good in the last day. */
export function failedJobs(client: Queryable, now: Date = new Date()): Promise<number> {
  return countOf(
    client,
    `select count(*)::integer as count from job
      where state = 'dead' and finished_at >= $1::timestamptz`,
    [new Date(now.getTime() - JOBS_SINCE_MS).toISOString()],
  );
}

/** A name in each language it has, as the database keeps it. */
export type Name = Readonly<Record<string, string>>;

/** How many rows wait in one season, whose list the row of the overview opens. */
export interface SeasonCount {
  season: string;
  name: Name;
  count: number;
}

/** The rows of a statement that gives `season`, `name` and `count`, those above zero. */
async function seasonCounts(
  client: Queryable,
  text: string,
  values: readonly unknown[] = [],
): Promise<SeasonCount[]> {
  const result = await client.query(text, values);
  return (result.rows as SeasonCount[]).filter((row) => row.count > 0);
}

/** The views of the table of applications the overview leads to, each narrowed to one season. */
export const TO_DECIDE: View = viewOf(new URLSearchParams('status=submitted&status=in_review'));
export const CONSENT_MISSING: View = viewOf(
  new URLSearchParams(
    'status=submitted&status=in_review&status=accepted&status=waitlisted&flag=consent_missing',
  ),
);

/**
 * How many applications of `view` the context reads in each season that is not archived, by the conditions
 * of the table itself, so that a count is the number of rows its link lists.
 */
export function applicationsOf(client: Queryable, view: View): Promise<SeasonCount[]> {
  const bound = new Bindings();
  const where = conditionsOf(view, 'applications.read', bound);
  return seasonCounts(
    client,
    `select s.id::text as season, s.name, count(*)::integer as count
       from ${APPLICATIONS}
      where ${where} and s.state <> 'archived'
      group by s.id
      order by s.starts_on desc nulls last, s.id`,
    bound.values,
  );
}

/** The submitted expenses the context reviews and `person` did not write, as the review's queue lists them. */
export function expensesToReview(client: Queryable, person: string): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select s.id::text as season, s.name, count(*)::integer as count
       from expense e join season s on s.id = e.season_id
      where e.state = 'submitted' and e.author_id <> $1
        and expense_review_reach(e.season_id, e.entered_by_treasurer)
      group by s.id
      order by s.starts_on desc nulls last, s.id`,
    [person],
  );
}

/** The advances the context reads that were neither confirmed by who received them nor cancelled. */
export function advancesToConfirm(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select s.id::text as season, s.name, count(*)::integer as count
       from cash_advance c join season s on s.id = c.season_id
      where c.confirmed_at is null and c.voided_at is null and s.state <> 'archived'
      group by s.id
      order by s.starts_on desc nulls last, s.id`,
  );
}

/** The tasks the context reads that are past their day and not done. */
export function overdueTasks(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select s.id::text as season, s.name, count(*)::integer as count
       from task t join season s on s.id = t.season_id
      where t.state <> 'done' and t.due_on < current_date and s.state <> 'archived'
      group by s.id
      order by s.starts_on desc nulls last, s.id`,
  );
}

/** The open requests about personal data, and the day the first is due: a month after it was made. */
export interface OpenRequests {
  count: number;
  /** `YYYY-MM-DD`; null when none is open. */
  dueOn: string | null;
}

export async function openRequests(client: Queryable): Promise<OpenRequests> {
  const result = await client.query(
    `select count(*)::integer as count,
            to_char(min(created_at) + interval '1 month', 'YYYY-MM-DD') as due_on
       from data_request where state = 'open'`,
  );
  const [row] = result.rows as { count?: unknown; due_on?: unknown }[];
  return {
    count: typeof row?.count === 'number' ? row.count : 0,
    dueOn: typeof row?.due_on === 'string' ? row.due_on : null,
  };
}

/** The season's dates the overview counts to, by their columns. */
export const SEASON_DATES = [
  'registration_opens_on',
  'registration_closes_on',
  'training_day',
  'starts_on',
  'ends_on',
  'evaluation_day',
] as const;

export type SeasonDate = (typeof SEASON_DATES)[number];

/** The season in progress. */
export interface CurrentSeason {
  id: string;
  name: Name;
  state: SeasonState;
  /** Whole days until its first day; null once it began, or without one. */
  daysLeft: number | null;
  /** The next of its dates, today's included. */
  next: { date: SeasonDate; day: string } | null;
  /** The applications sent and those accepted, of those the person may open; null when none are asked. */
  applications: { sent: number; accepted: number } | null;
}

/**
 * The season in progress: the featured one, else the one that starts first, of those not archived; a draft
 * only when `drafts`, since a draft is known to who manages seasons. With `figures` its applications are
 * counted, in a context made for `applications.read`.
 */
export async function currentSeason(
  client: Queryable,
  options: { drafts: boolean; figures: boolean },
): Promise<CurrentSeason | null> {
  const result = await client.query(
    `select s.id::text as id, s.name, s.state, today.day as today,
            case when s.starts_on > today.day::date then s.starts_on - today.day::date end as days_left,
            ${SEASON_DATES.map((date) => `s.${date}::text as ${date}`).join(', ')}
       from season s
       cross join lateral (select to_char(now() at time zone s.time_zone, 'YYYY-MM-DD') as day) today
      where s.state <> 'archived' and (s.state <> 'draft' or $1::boolean)
      order by s.featured desc, s.starts_on nulls last, s.id
      limit 1`,
    [options.drafts],
  );
  const [row] = result.rows as ({
    id: string;
    name: Name;
    state: SeasonState;
    today: string;
    days_left: number | null;
  } & Record<SeasonDate, string | null>)[];
  if (row === undefined) return null;
  const [next] = SEASON_DATES.flatMap((date) => {
    const day = row[date];
    return day === null || day < row.today ? [] : [{ date, day }];
  }).sort((one, other) => (one.day < other.day ? -1 : one.day > other.day ? 1 : 0));
  return {
    id: row.id,
    name: row.name,
    state: row.state,
    daysLeft: row.days_left,
    next: next ?? null,
    applications: options.figures ? await figuresOf(client, row.id) : null,
  };
}

/** The applications of `season` the context reads: those sent, and those accepted among them. */
async function figuresOf(
  client: Queryable,
  season: string,
): Promise<{ sent: number; accepted: number }> {
  const bound = new Bindings();
  const where = conditionsOf(
    { ...viewOf(new URLSearchParams()), season },
    'applications.read',
    bound,
  );
  const result = await client.query(
    `select count(*)::integer as sent,
            (count(*) filter (where a.status = 'accepted'))::integer as accepted
       from ${APPLICATIONS} where ${where}`,
    bound.values,
  );
  const [row] = result.rows as { sent: number; accepted: number }[];
  return { sent: row?.sent ?? 0, accepted: row?.accepted ?? 0 };
}

/** A number of the overview: its value, `failed` when it could not be read, nothing when not asked. */
export type Reading<T> = T | 'failed' | undefined;

export interface OverviewNumbers {
  seasons: Reading<StateCount[]>;
  /** The season in progress; null when there is none. */
  current: Reading<CurrentSeason | null>;
  toDecide: Reading<SeasonCount[]>;
  consentMissing: Reading<SeasonCount[]>;
  newMessages: Reading<number>;
  expenses: Reading<SeasonCount[]>;
  requests: Reading<OpenRequests>;
  advances: Reading<SeasonCount[]>;
  tasks: Reading<SeasonCount[]>;
  testimonials: Reading<number>;
  pageDrafts: Reading<number>;
  unpublishedResources: Reading<number>;
  failedJobs: Reading<number>;
}

/** Which pages the person sees, by their pattern in the manifest (src/panel/nav.ts, `sees`). */
export type Sees = (pattern: string, params?: Params) => boolean;

/** Runs one reading when `asked`, and tells a failure as `failed`, logged by its name. */
async function reading<T>(
  asked: boolean,
  name: string,
  requestId: string,
  read: () => Promise<T>,
): Promise<Reading<T>> {
  if (!asked) return undefined;
  try {
    return await read();
  } catch (error) {
    log.warn('overview number not read', {
      requestId,
      number: name,
      error: error instanceof Error ? error.name : 'unknown',
    });
    return 'failed';
  }
}

/** The page of a season's tasks, which a person who manages one team's tasks alone does not open. */
export const SEASON_TASKS = '/admin/seasons/[season]/tasks';

/** The numbers of the overview for `actor`: each one whose page `sees` lets the person open. */
export async function readOverview(
  pool: pg.Pool,
  actor: Actor,
  sees: Sees,
  requestId: string,
): Promise<OverviewNumbers> {
  const applications = sees('/admin/applications');
  const managesSeasons = sees('/admin/seasons');
  const content = sees('/admin/pages');
  const [
    seasons,
    current,
    toDecide,
    consentMissing,
    messages,
    expenses,
    requests,
    advances,
    tasks,
    testimonials,
    drafts,
    resources,
    jobs,
  ] = await Promise.all([
    reading(managesSeasons, 'seasons', requestId, () =>
      asStaff(pool, actor, 'seasons.manage', seasonsByState),
    ),
    reading(applications || managesSeasons, 'current', requestId, () =>
      asStaff(pool, actor, applications ? 'applications.read' : 'seasons.manage', (client) =>
        currentSeason(client, { drafts: managesSeasons, figures: applications }),
      ),
    ),
    reading(applications, 'toDecide', requestId, () =>
      asStaff(pool, actor, 'applications.read', (client) => applicationsOf(client, TO_DECIDE)),
    ),
    reading(applications, 'consentMissing', requestId, () =>
      asStaff(pool, actor, 'applications.read', (client) =>
        applicationsOf(client, CONSENT_MISSING),
      ),
    ),
    reading(sees('/admin/inbox'), 'newMessages', requestId, () =>
      asStaffHolding(pool, actor, 'inbox.manage', ['addressed_to_actor'], newMessages),
    ),
    reading(sees('/admin/money/review'), 'expenses', requestId, () =>
      asStaffHolding(pool, actor, 'expenses.review', ['entered_by_treasurer'], (client) =>
        expensesToReview(client, actor.person),
      ),
    ),
    reading(sees('/admin/requests'), 'requests', requestId, () =>
      asStaff(pool, actor, 'exports.people', openRequests),
    ),
    reading(sees('/admin/money/advances'), 'advances', requestId, () =>
      asStaff(pool, actor, 'money.view', advancesToConfirm),
    ),
    reading(sees(SEASON_TASKS), 'tasks', requestId, async () =>
      (await asStaff(pool, actor, 'tasks.manage', overdueTasks)).filter(({ season }) =>
        sees(SEASON_TASKS, { season }),
      ),
    ),
    reading(sees('/admin/testimonials'), 'testimonials', requestId, () =>
      asStaff(pool, actor, 'testimonials.moderate', pendingTestimonials),
    ),
    reading(content, 'pageDrafts', requestId, () =>
      asStaff(pool, actor, 'content.manage', pageDrafts),
    ),
    reading(sees('/admin/resources'), 'unpublishedResources', requestId, () =>
      asStaff(pool, actor, 'content.manage', unpublishedResources),
    ),
    reading(sees('/admin/system'), 'failedJobs', requestId, () =>
      asStaff(pool, actor, 'system.manage', (client) => failedJobs(client)),
    ),
  ]);
  return {
    seasons,
    current,
    toDecide,
    consentMissing,
    newMessages: messages,
    expenses,
    requests,
    advances,
    tasks,
    testimonials,
    pageDrafts: drafts,
    unpublishedResources: resources,
    failedJobs: jobs,
  };
}
