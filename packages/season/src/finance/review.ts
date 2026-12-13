/**
 * The review queue (docs/slices/P3-04.md; FIN-09): the submitted expenses a reader reviews, read in a context
 * made for `expenses.review`, plainly (the Treasurer) or under `entered_by_treasurer` (a Director or a
 * Coordinator, for what a Treasurer entered). The database gives the rows by that reach
 * (`expense_review_reach` of 0048); nobody's own expense is in their queue, as nobody reviews their own
 * (03 §4, invariant 4). The decision itself is `reviewExpense` of ./expenses.ts. Every function runs in its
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
         left join lateral (
           select y.at, y.kind from expense_event y
            where y.expense_id = e.id and y.kind in ('submitted', 'answered')
            order by y.at desc limit 1
         ) v on true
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
