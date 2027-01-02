/**
 * What waits for a person (docs/slices/P1-22.md, 3.3): fifteen kinds of things in the order of the document, each asked
 * for only when the person may open the page that answers it, and read in a transaction of its own under the permission
 * that page asks, so that one that fails says so and the others stand.
 *
 * - Today reads the number and the first rows of the season in the frame (`readQueue`); the frame of every page reads the
 *   numbers of every season (../waiting.ts, `countQueue`). Both ask this one list, so the number beside Today is the
 *   number of things that stand there, and on Today itself nothing is counted twice (./remembered.ts).
 * - An application, an expense, a message, a contribution, a request, a task, a testimonial, a page and a material are
 *   one each. What stands in one row for all of its kind (parents, cash, travel, people without a team, the teams that
 *   nobody has opened, failed work) is one thing to do.
 * - Applications to answer wait for whoever may decide them, and for nobody else.
 * - An archived season asks for nothing; what waits in the organisation does all the same.
 */
import { type Actor, authorize, authorizeAnywhere } from '@platform/core/access/authorize';
import type { Condition, PermissionKey } from '@platform/core/access/catalogue';
import type pg from 'pg';

import { failure } from '../../components/staff/refusal.ts';
import { asStaff, asStaffHolding } from '../../staff.ts';
import { sees } from '../nav.ts';
import * as counts from './counts.ts';
import type { Queryable, SeasonCount } from './counts.ts';
import { contributionRows, contributionsToCome, type OwingRows } from './contributions.ts';
import type { Waits } from './remembered.ts';
import { type ExpenseRow, expensesToReview } from './expenses.ts';
import { countToAnswer, type MessageRow, toAnswerRows } from './messages.ts';
import * as rows from './rows.ts';

/** What Today draws of each kind; the numbers are beside them. */
export interface QueueParts {
  requests: rows.RequestRow[];
  applications: rows.ApplicationRow[];
  expenses: ExpenseRow[];
  messages: MessageRow[];
  parents: rows.PeopleRow;
  cash: rows.CashRow;
  travel: rows.PeopleRow;
  unplaced: rows.Named[];
  opening: rows.OpeningRow;
  contributions: OwingRows;
  tasks: rows.TaskRow[];
  testimonials: rows.TestimonialRow[];
  pages: rows.PageRow[];
  materials: rows.MaterialRow[];
  jobs: null;
}

export type QueueKind = keyof QueueParts;

/** How many of a kind there are, and what is drawn of them. */
export interface QueuePart<Part> {
  count: number;
  part: Part;
}

/** A kind as it was read: `failed` when it could not be, left out when nothing of it waits or it was not asked. */
export type Queue = { [Kind in QueueKind]?: QueuePart<QueueParts[Kind]> | 'failed' };

/** The pages of a season that two of the kinds are answered on. */
const SEASON_BOARD = '/admin/seasons/[season]/teams/board';
const SEASON_TEAMS = '/admin/seasons/[season]/teams';
const SEASON_TASKS = '/admin/seasons/[season]/tasks';

interface Entry<Part> {
  /** Whether the person answers this kind anywhere. */
  asked: (actor: Actor) => boolean;
  permission: PermissionKey;
  holds?: readonly Condition[];
  /** The number of the organisation, or one for each season. */
  count: (client: Queryable) => Promise<number | SeasonCount[]>;
  /** Whether the person answers it in this season. */
  within?: (actor: Actor, season: string) => boolean;
  /** Everything of the kind is one thing to do. */
  asOne?: true;
  /** What is drawn; a kind of the organisation is given no season, and `open` is the record beside the list. */
  read: (client: Queryable, season: string, open?: string) => Promise<Part>;
  /** How many people `read` names, for the record of the reading. */
  named: (part: Part) => number;
}

const opens =
  (pattern: string) =>
  (actor: Actor): boolean =>
    sees(actor, pattern, {});
const opensIn =
  (pattern: string) =>
  (actor: Actor, season: string): boolean =>
    sees(actor, pattern, { season });
/**
 * Whoever changes the teams and opens their page as well, which asks for `teams.read`: with `teams.manage` alone, by a
 * delegation, the row would lead to a page that refuses them.
 */
const managesTeams = (actor: Actor, season?: string): boolean =>
  [SEASON_BOARD, SEASON_TEAMS].every((pattern) =>
    sees(actor, pattern, season === undefined ? {} : { season }),
  );
const nobody = (): number => 0;
const each = (part: readonly unknown[]): number => part.length;

const ENTRIES: { [Kind in QueueKind]: Entry<QueueParts[Kind]> } = {
  requests: {
    asked: opens('/settings/data'),
    permission: 'exports.people',
    count: counts.openRequests,
    read: rows.requestRows,
    named: each,
  },
  applications: {
    asked: opens('/admin/applications'),
    permission: 'applications.read',
    count: (client) => counts.applicationsOf(client, counts.TO_DECIDE, true),
    within: (actor, season) => authorize(actor, 'applications.decide', { season }).allowed,
    read: rows.applicationRows,
    named: each,
  },
  expenses: {
    asked: opens('/admin/money/review'),
    permission: 'expenses.review',
    holds: ['entered_by_treasurer'],
    count: counts.expensesToReview,
    read: (client, season, open) => expensesToReview(client, season, rows.SHOWN, open),
    named: nobody,
  },
  messages: {
    asked: opens('/admin/inbox'),
    permission: 'inbox.manage',
    holds: ['addressed_to_actor'],
    count: countToAnswer,
    read: (client, _season, open) => toAnswerRows(client, rows.SHOWN, open),
    named: each,
  },
  parents: {
    asked: opens('/admin/applications'),
    permission: 'applications.read',
    count: (client) => counts.applicationsOf(client, counts.CONSENT_MISSING),
    asOne: true,
    read: rows.parentRow,
    named: ({ people }) => people.length,
  },
  cash: {
    asked: opens('/money'),
    permission: 'money.view',
    count: counts.cashToConfirm,
    asOne: true,
    read: rows.cashRow,
    named: ({ leaders }) => leaders.length,
  },
  travel: {
    asked: opens('/people/arrivals'),
    permission: 'applications.read',
    count: counts.travelToCome,
    asOne: true,
    read: rows.travelRow,
    named: ({ people }) => people.length,
  },
  unplaced: {
    asked: (actor) => managesTeams(actor),
    permission: 'teams.manage',
    count: counts.peopleToPlace,
    within: managesTeams,
    asOne: true,
    read: rows.unplacedRow,
    named: each,
  },
  opening: {
    asked: (actor) => managesTeams(actor),
    permission: 'teams.manage',
    count: counts.teamsToOpen,
    within: managesTeams,
    asOne: true,
    read: rows.openingRow,
    named: nobody,
  },
  contributions: {
    // The page is read by whoever may know what is owed; what is to come waits for whoever may set it.
    asked: (actor) =>
      opens('/money/contributions')(actor) && authorizeAnywhere(actor, 'contributions.set').allowed,
    permission: 'contributions.set',
    count: contributionsToCome,
    read: contributionRows,
    named: ({ people }) => people.length,
  },
  tasks: {
    asked: opens(SEASON_TASKS),
    permission: 'tasks.manage',
    count: counts.tasksLate,
    within: opensIn(SEASON_TASKS),
    read: rows.taskRows,
    named: (part) => part.filter(({ person }) => person !== null).length,
  },
  testimonials: {
    asked: opens('/website/testimonials'),
    permission: 'testimonials.moderate',
    count: counts.testimonialsToRead,
    read: rows.testimonialRows,
    named: each,
  },
  pages: {
    asked: opens('/website'),
    permission: 'content.manage',
    count: counts.pageDrafts,
    read: rows.pageRows,
    named: nobody,
  },
  materials: {
    asked: opens('/admin/resources'),
    permission: 'content.manage',
    count: counts.materialsNotPublished,
    read: rows.materialRows,
    named: nobody,
  },
  jobs: {
    asked: opens('/settings/server'),
    permission: 'system.manage',
    count: (client) => counts.failedJobs(client),
    asOne: true,
    read: () => Promise.resolve(null),
    named: nobody,
  },
};

type AnyEntry = Entry<QueueParts[QueueKind]>;

/** The kinds in the order Today draws them. */
export const QUEUE_KINDS = Object.keys(ENTRIES) as readonly QueueKind[];

const entryOf = (kind: QueueKind): AnyEntry => ENTRIES[kind] as AnyEntry;

/** How many transactions run at once: a page of the panel leaves connections to the others. */
const LANES = 3;

async function inLanes(work: (() => Promise<void>)[]): Promise<void> {
  const lane = async (): Promise<void> => {
    for (let next = work.shift(); next !== undefined; next = work.shift()) await next();
  };
  await Promise.all(Array.from({ length: LANES }, lane));
}

function inContext<T>(
  pool: pg.Pool,
  actor: Actor,
  entry: Pick<AnyEntry, 'permission' | 'holds'>,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return entry.holds === undefined
    ? asStaff(pool, actor, entry.permission, work)
    : asStaffHolding(pool, actor, entry.permission, entry.holds, work);
}

/** The seasons' numbers the person answers, and the organisation's, put together. */
class Tally {
  readonly #seasons = new Map<string, number>();
  #organisation = 0;
  #messages = 0;
  #testimonials = 0;
  readonly #money = {
    expenses: new Map<string, number>(),
    contributions: new Map<string, number>(),
  };

  add(entry: AnyEntry, counted: number | SeasonCount[]): void {
    if (entry === ENTRIES.messages && typeof counted === 'number') this.#messages = counted;
    if (entry === ENTRIES.testimonials && typeof counted === 'number') this.#testimonials = counted;
    const things = (count: number): number => (entry.asOne === true ? Math.min(count, 1) : count);
    if (typeof counted === 'number') this.#organisation += things(counted);
    else {
      const view =
        entry === ENTRIES.expenses
          ? this.#money.expenses
          : entry === ENTRIES.contributions
            ? this.#money.contributions
            : undefined;
      for (const { season, count } of counted) {
        view?.set(season, count);
        this.#seasons.set(season, (this.#seasons.get(season) ?? 0) + things(count));
      }
    }
  }

  get waits(): Waits {
    return {
      seasons: this.#seasons,
      organisation: this.#organisation,
      messages: this.#messages,
      testimonials: this.#testimonials,
      money: this.#money,
    };
  }
}

async function countOf(
  client: Queryable,
  actor: Actor,
  entry: AnyEntry,
): Promise<number | SeasonCount[]> {
  const counted = await entry.count(client);
  if (typeof counted === 'number') return counted;
  return counted.filter(({ season }) => entry.within?.(actor, season) ?? true);
}

/**
 * The numbers alone, for the frame of a page: the kinds of one permission in one transaction. A failure is thrown, since
 * a number that is not whole is not said.
 */
export async function countQueue(pool: pg.Pool, actor: Actor): Promise<Waits> {
  const tally = new Tally();
  const together = new Map<PermissionKey, AnyEntry[]>();
  for (const kind of QUEUE_KINDS) {
    const entry = entryOf(kind);
    if (!entry.asked(actor)) continue;
    together.set(entry.permission, [...(together.get(entry.permission) ?? []), entry]);
  }
  await inLanes(
    [...together.values()].map((entries) => async () => {
      const [first] = entries;
      if (first === undefined) return;
      await inContext(pool, actor, first, async (client) => {
        for (const entry of entries) tally.add(entry, await countOf(client, actor, entry));
      });
    }),
  );
  return tally.waits;
}

/** What Today draws of the queue, the numbers for the frame, and how many people the rows name. */
export interface QueueRead {
  queue: Queue;
  /** Nothing when one of the numbers could not be read. */
  waits: Waits | undefined;
  named: number;
}

/**
 * The queue of Today: the numbers of every season for the frame, and the rows of `season`, which is left out when it is
 * archived or there is none. Each kind is read in a transaction of its own; one that fails is said by its place. `open`
 * is the id of the record beside the list, which stands in it wherever its place is.
 */
export async function readQueue(
  pool: pg.Pool,
  actor: Actor,
  season: string | undefined,
  requestId: string,
  open?: string,
): Promise<QueueRead> {
  const tally = new Tally();
  const queue: Partial<Record<QueueKind, QueuePart<unknown> | 'failed'>> = {};
  let named = 0;
  const read = async (kind: QueueKind): Promise<void> => {
    const entry = entryOf(kind);
    try {
      await inContext(pool, actor, entry, async (client) => {
        const counted = await countOf(client, actor, entry);
        tally.add(entry, counted);
        const organisation = typeof counted === 'number';
        const count = organisation
          ? counted
          : (counted.find((each) => each.season === season)?.count ?? 0);
        if (count === 0) return;
        const part = await entry.read(client, organisation ? '' : (season ?? ''), open);
        named += entry.named(part);
        queue[kind] = { count, part };
      });
    } catch (error) {
      failure(error, 'what waits not read', { requestId, page: `today.${kind}` });
      queue[kind] = 'failed';
    }
  };
  await inLanes(
    QUEUE_KINDS.filter((kind) => entryOf(kind).asked(actor)).map((kind) => () => read(kind)),
  );
  const whole = !Object.values(queue).includes('failed');
  return { queue: queue as Queue, waits: whole ? tally.waits : undefined, named };
}
