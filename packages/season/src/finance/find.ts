/**
 * Expenses by their shop, and teams by the money they hold, for the search of the panel (docs/slices/P1-22.md, 3.2).
 * In a context made for `money.view`; row security gives the expenses (`expense_visible`, 0048) and `money_teams` the
 * teams, as the pages of the money read them. Raw SQL with bound values only. Each reading of the expenses leaves one
 * record: the seasons, that a search was made, and how many it gave.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import { beginsWords, holdsWords } from '@platform/db/search';

import type { ExpenseState } from './expenses.ts';
import { type Currency, type Money, rowsOf } from './money.ts';

/** An expense as a line of the search: the values of its last revision. */
export interface FoundExpense {
  id: string;
  season: string;
  /** The shop; null when none was written. */
  merchant: string | null;
  /** The category's name in each language it has. */
  category: Readonly<Record<string, string>>;
  money: Money;
  state: ExpenseState;
  /** The name of its team, for whoever reaches it (`money_teams`); null for the season's pot. */
  team: string | null;
}

interface FoundRow {
  id: string;
  season: string;
  merchant: string | null;
  category: Readonly<Record<string, string>> | null;
  amount_minor: string;
  currency: Currency;
  state: ExpenseState;
  team: string | null;
}

const EXPENSE = `select e.id::text as id, e.season_id::text as season, r.merchant,
         k.name as category, r.amount_minor::text as amount_minor, r.currency, e.state,
         (select m.name from money_teams(e.season_id) m where m.id = e.team_id) as team
    from expense e
    join lateral (
      select * from expense_revision x where x.expense_id = e.id order by x.number desc limit 1
    ) r on true
    left join expense_category k on k.id = r.category_id`;

function expenseOf(row: FoundRow): FoundExpense {
  return {
    id: row.id,
    season: row.season,
    merchant: row.merchant,
    category: row.category ?? {},
    money: { amountMinor: Number(row.amount_minor), currency: row.currency },
    state: row.state,
    team: row.team,
  };
}

/** The expenses of `seasons` whose shop holds `words`, those whose words begin with them first, then the latest. */
export async function findExpenses(
  client: Queryable,
  words: readonly string[],
  within: { seasons: readonly string[]; most: number },
): Promise<FoundExpense[]> {
  if (words.length === 0 || within.seasons.length === 0) return [];
  const rows = rowsOf<FoundRow>(
    await client.query(
      `${EXPENSE}
        where e.season_id = any ($2::uuid[]) and ${holdsWords('r.merchant', '$1')}
        order by ${beginsWords('r.merchant', '$1')} desc, r.spent_on desc, e.created_at desc, e.id
        limit $3`,
      [[...words], [...within.seasons], within.most],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'expense',
    filter: { season_id: [...within.seasons], search: true },
    rowCount: rows.length,
  });
  return rows.map(expenseOf);
}

/** The expenses of these ids the context reaches; the others are left out. The record names none. */
export async function expensesById(
  client: Queryable,
  ids: readonly string[],
): Promise<FoundExpense[]> {
  if (ids.length === 0) return [];
  const rows = rowsOf<FoundRow>(
    await client.query(`${EXPENSE} where e.id = any ($1::uuid[])`, [[...ids]]),
  );
  if (rows.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'expense',
      filter: { recent: true },
      rowCount: rows.length,
    });
  }
  return rows.map(expenseOf);
}

/** A team whose money the context reaches. */
export interface FoundMoneyTeam {
  id: string;
  season: string;
  name: string;
}

/** The teams of `seasons` whose money the context reaches and whose name holds `words`. */
export async function findMoneyTeams(
  client: Queryable,
  words: readonly string[],
  within: { seasons: readonly string[]; most: number },
): Promise<FoundMoneyTeam[]> {
  if (words.length === 0 || within.seasons.length === 0) return [];
  return rowsOf<FoundMoneyTeam>(
    await client.query(
      `select m.id::text as id, asked.season::text as season, m.name
         from unnest($2::uuid[]) as asked (season)
         cross join lateral money_teams(asked.season) m
        where ${holdsWords('m.name', '$1')}
        order by ${beginsWords('m.name', '$1')} desc, fold_text(m.name), m.id
        limit $3`,
      [[...words], [...within.seasons], within.most],
    ),
  );
}

/** The teams of these ids, in `seasons`, whose money the context reaches; the others are left out. */
export async function moneyTeamsById(
  client: Queryable,
  ids: readonly string[],
  seasons: readonly string[],
): Promise<FoundMoneyTeam[]> {
  if (ids.length === 0 || seasons.length === 0) return [];
  return rowsOf<FoundMoneyTeam>(
    await client.query(
      `select m.id::text as id, asked.season::text as season, m.name
         from unnest($2::uuid[]) as asked (season)
         cross join lateral money_teams(asked.season) m
        where m.id = any ($1::uuid[])`,
      [[...ids], [...seasons]],
    ),
  );
}
