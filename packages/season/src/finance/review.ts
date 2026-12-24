/**
 * The review queue (docs/slices/P3-04.md; FIN-09): the submitted expenses a reader reviews, read in a context
 * made for `expenses.review`, plainly (the Treasurer) or under `entered_by_treasurer` (a Director or a
 * Coordinator, for what a Treasurer entered). The database gives the rows by that reach
 * (`expense_review_reach` of 0048); nobody's own expense is in their queue, as nobody reviews their own
 * (03 §4, invariant 4). The decision itself is `reviewExpense` of ./expenses.ts; the place of an expense in the
 * queue, and the one to go on to after it, are decided here. Every function runs in its
 * caller's transaction and sends raw SQL with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import { FinanceError } from './errors.ts';
import type { ExpenseDocument, PaidFrom } from './expenses.ts';
import { type Currency, type MoneySeason, rowsOf } from './money.ts';

/**
 * The seasons in which the context reviews expenses, the latest start first: held plainly for the
 * organisation or made for the season, or held under `entered_by_treasurer` in the same places.
 */
export async function listReviewSeasons(client: Queryable): Promise<MoneySeason[]> {
  return rowsOf<MoneySeason>(
    await client.query(
      `select s.id::text as id, s.slug, s.name, s.state, s.featured
         from season s
        where expense_review_reach(s.id, true)
        order by s.starts_on desc nulls last, s.slug`,
    ),
  );
}

/** One expense waiting for the reader's decision. */
export interface WaitingExpense {
  id: string;
  team: string | null;
  author: string;
  version: number;
  amountMinor: number;
  currency: Currency;
  spentOn: string;
  category: string;
  merchant: string | null;
  document: ExpenseDocument;
  paidFrom: PaidFrom;
  /** When it was last submitted or answered: how long it has waited. */
  waitingSince: Date;
  /** Whether a query was answered: the reviewer reads the answer first. */
  answered: boolean;
  /** A correcting entry names the accepted expense it corrects. */
  corrects: string | null;
}

/**
 * When an expense `e` was last sent, as `v`: its last submission or answer. A decision writes an event of
 * another kind, so an expense keeps its place in the queue's order after it is decided.
 */
const LAST_SENT = `left join lateral (
           select y.at, y.kind from expense_event y
            where y.expense_id = e.id and y.kind in ('submitted', 'answered')
            order by y.at desc limit 1
         ) v on true`;

/**
 * The submitted expenses of `season` the context reviews and did not write, narrowed to one team (or the
 * pot, `pot`), the longest waiting first. The reading is recorded with its season and its number of rows.
 */
export async function listReviewQueue(
  client: Queryable,
  season: string,
  person: string,
  team?: string,
): Promise<WaitingExpense[]> {
  if (!isId(season) || !isId(person)) throw new FinanceError('not_found');
  const one = team !== undefined && isId(team) ? team : null;
  const rows = rowsOf<{
    id: string;
    team: string | null;
    author: string;
    version: number;
    amount_minor: string;
    currency: Currency;
    spent_on: string;
    category: string;
    merchant: string | null;
    document: ExpenseDocument;
    paid_from: PaidFrom;
    waiting_since: Date;
    answered: boolean;
    corrects: string | null;
  }>(
    await client.query(
      `select e.id::text as id, e.team_id::text as team, e.author_id::text as author, e.version,
              r.amount_minor::text as amount_minor, r.currency, to_char(r.spent_on, 'YYYY-MM-DD') as spent_on,
              r.category_id::text as category, r.merchant, r.document, r.paid_from,
              coalesce(v.at, e.updated_at) as waiting_since, coalesce(v.kind = 'answered', false) as answered,
              e.corrects::text as corrects
         from expense e
         join lateral (
           select x.amount_minor, x.currency, x.spent_on, x.category_id, x.merchant, x.document, x.paid_from
             from expense_revision x where x.expense_id = e.id order by x.number desc limit 1
         ) r on true
         ${LAST_SENT}
        where e.season_id = $1
          and e.state = 'submitted'
          and e.author_id <> $2
          and expense_review_reach(e.season_id, e.entered_by_treasurer)
          and ($3::boolean is false or e.team_id is null)
          and ($4::uuid is null or e.team_id = $4)
        order by waiting_since, e.id`,
      [season, person, team === 'pot', one],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'expense',
    filter: {
      season_id: season,
      state: 'submitted',
      ...(team === undefined ? {} : { team_id: team }),
    },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    id: row.id,
    team: row.team,
    author: row.author,
    version: row.version,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    spentOn: row.spent_on,
    category: row.category,
    merchant: row.merchant,
    document: row.document,
    paidFrom: row.paid_from,
    waitingSince: row.waiting_since,
    answered: row.answered,
    corrects: row.corrects,
  }));
}

/** Where an expense stands in a queue, and the ones on either side of it. */
export interface QueuePlace {
  /** Its place, from 1. */
  number: number;
  total: number;
  previous: string;
  next: string;
}

/**
 * The place of `expense` in `queue`, and the ones before and after it in its order; the last leads on to the
 * first, and the first back to the last. Nothing for one that is not in the queue, or alone in it.
 */
export function placeIn(queue: readonly { id: string }[], expense: string): QueuePlace | undefined {
  const at = queue.findIndex((each) => each.id === expense);
  const previous = queue.at(at - 1);
  const next = queue[(at + 1) % queue.length];
  if (at === -1 || queue.length < 2 || previous === undefined || next === undefined) {
    return undefined;
  }
  return { number: at + 1, total: queue.length, previous: previous.id, next: next.id };
}

/**
 * The expense a reviewer goes on to from `expense`, one that is not in `queue` or has just left it: the first of the
 * queue that was sent after it, the first of all when none was, and nothing when the queue is empty. An expense left
 * for later stays behind the reviewer until the end of the queue.
 */
export async function nextAfter(
  client: Queryable,
  queue: readonly { id: string }[],
  expense: string,
): Promise<string | undefined> {
  if (!isId(expense)) throw new FinanceError('not_found');
  const others = queue.map((each) => each.id).filter((each) => each !== expense);
  if (others.length === 0) return undefined;
  const [row] = rowsOf<{ before: number }>(
    await client.query(
      `select count(*)::integer as before
         from expense e
         ${LAST_SENT}
        where e.id = any($2::uuid[])
          and (coalesce(v.at, e.updated_at), e.id) < (
            select coalesce(v.at, e.updated_at), e.id
              from expense e
              ${LAST_SENT}
             where e.id = $1
          )`,
      [expense, others],
    ),
  );
  return others[row?.before ?? 0] ?? others[0];
}

/** `nextAfter` in the queue of `season` as it stands now, narrowed to `team` as `listReviewQueue` narrows it. */
export async function nextInQueue(
  client: Queryable,
  season: string,
  person: string,
  expense: string,
  team?: string,
): Promise<string | undefined> {
  return nextAfter(client, await listReviewQueue(client, season, person, team), expense);
}

/**
 * Whether the reader decides on an expense now: submitted, not their own, and within their review's reach.
 * The database refuses the decision on its own; this only says whether the form is drawn.
 */
export async function reviewsExpense(
  client: Queryable,
  expense: string,
  person: string,
): Promise<boolean> {
  if (!isId(expense) || !isId(person)) return false;
  const [row] = rowsOf<{ reviews: boolean }>(
    await client.query(
      `select (e.state = 'submitted' and e.author_id <> $2
               and expense_review_reach(e.season_id, e.entered_by_treasurer)) as reviews
         from expense e where e.id = $1`,
      [expense, person],
    ),
  );
  return row?.reviews === true;
}
