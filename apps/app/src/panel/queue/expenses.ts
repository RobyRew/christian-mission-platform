/**
 * The expenses that wait for the person's review (docs/slices/P1-22.md, 3.3 and 3.6), as Today draws them: the longest
 * waiting first, by what `EXPENSES_TO_REVIEW` counts, and the open one beside its record wherever its place is.
 *
 * What each says is money and a shop, no person, so the record of the reading of Today counts none of them.
 */
import type { Currency, Money } from '@platform/season/finance/money';

import { EXPENSES_TO_REVIEW, type Name, type Queryable } from './counts.ts';

export interface ExpenseRow extends Money {
  id: string;
  merchant: string | null;
  category: Name;
  /** None for the season's own pot. */
  team: string | null;
}

/** The first `shown` of `season`, and `open` with them when it is further down. */
export async function expensesToReview(
  client: Queryable,
  season: string,
  shown: number,
  open?: string,
): Promise<ExpenseRow[]> {
  const { rows } = await client.query(
    `select id, merchant, category, team, currency, "amountMinor"
       from (
         select e.id::text as id, r.merchant, k.name as category, g.name as team, r.currency,
                r.amount_minor::text as "amountMinor",
                row_number() over (order by coalesce(v.at, e.updated_at), e.id) as place
           from expense e
           join lateral (
             select x.merchant, x.category_id, x.amount_minor, x.currency from expense_revision x
              where x.expense_id = e.id order by x.number desc limit 1
           ) r on true
           join expense_category k on k.id = r.category_id
           left join lateral (
             select max(y.at) as at from expense_event y
              where y.expense_id = e.id and y.kind in ('submitted', 'answered')
           ) v on true
           left join money_teams($1) g on g.id = e.team_id
          where e.season_id = $1 and ${EXPENSES_TO_REVIEW}
       ) waiting
      where place <= $2 or id = $3
      order by place`,
    [season, shown, open?.toLowerCase() ?? null],
  );
  return (
    rows as (Omit<ExpenseRow, 'amountMinor'> & { amountMinor: string; currency: Currency })[]
  ).map((row) => ({ ...row, amountMinor: Number(row.amountMinor) }));
}
