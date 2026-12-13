/**
 * Budget against spending, for each team and the season's pot (docs/slices/P3-01.md, the slice's choice 8):
 * the allocation in the budget's currency, the advances not voided and the expenses by state, each by
 * currency. Amounts only, no person: what the context reaches of a season, summed by the database. Each
 * expense is counted against the allocation at its amount in the base currency (docs/slices/P3-03.md); one
 * without a rate yet is counted apart. Every function runs in its caller's transaction and sends raw SQL
 * with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { FinanceError } from './errors.ts';
import type { ExpenseState } from './expenses.ts';
import { type Currency, type Money, rowsOf } from './money.ts';

/** The money of one team, or of the season's pot (`team: null`). */
export interface Figures {
  team: string | null;
  /** The allocation, in the budget's currency; null while none is set. */
  allocationMinor: number | null;
  /** The advances not voided, by currency. */
  advances: Money[];
  /** The advances not yet confirmed by their leader. */
  unconfirmed: number;
  /**
   * The expenses by state and original currency, with what they come to in the base currency they were
   * rated in (`base`, of those rated) and how many have no rate yet (`unrated`).
   */
  spending: { state: ExpenseState; money: Money; count: number; base: Money; unrated: number }[];
  /** The expenses without a document, which the reviewer looks at closer. */
  flagged: number;
}

/**
 * What is spent, counted in the base currency `currency`: accepted, and waiting (submitted or queried). An
 * expense rated in another base currency, or not rated yet, is not counted here (`unratedOf`).
 */
export function spentIn(
  figures: Figures,
  currency: Currency,
): { accepted: number; waiting: number } {
  let accepted = 0;
  let waiting = 0;
  for (const part of figures.spending) {
    if (part.base.currency !== currency) continue;
    if (part.state === 'accepted') accepted += part.base.amountMinor;
    if (part.state === 'submitted' || part.state === 'queried') waiting += part.base.amountMinor;
  }
  return { accepted, waiting };
}

/** What the expenses of `states` come to in the base currency they were rated in, by that currency. */
export function spentInBase(figures: Figures, states: readonly ExpenseState[]): Money[] {
  const sums = new Map<Currency, number>();
  for (const part of figures.spending) {
    if (!states.includes(part.state) || part.count === part.unrated) continue;
    sums.set(part.base.currency, (sums.get(part.base.currency) ?? 0) + part.base.amountMinor);
  }
  return [...sums.entries()]
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([currency, amountMinor]) => ({ amountMinor, currency }));
}

/** How many expenses not rejected have no rate yet, and so are not counted against the allocation. */
export function unratedOf(figures: Figures): number {
  return figures.spending
    .filter((part) => part.state !== 'rejected')
    .reduce((sum, part) => sum + part.unrated, 0);
}

/** What is left of an allocation in its currency once accepted and waiting expenses are taken. */
export function leftOf(figures: Figures, currency: Currency): number | null {
  if (figures.allocationMinor === null) return null;
  const { accepted, waiting } = spentIn(figures, currency);
  return figures.allocationMinor - accepted - waiting;
}

/**
 * The figures of every team of `season` the context reaches (`teams`, in their order) and of the pot,
 * summed from the rows the context reaches. A team with no row has its empty figures.
 */
export async function readFigures(
  client: Queryable,
  season: string,
  teams: readonly string[],
): Promise<{ teams: Figures[]; pot: Figures }> {
  if (!isId(season)) throw new FinanceError('not_found');
  const empty = (team: string | null): Figures => ({
    team,
    allocationMinor: null,
    advances: [],
    unconfirmed: 0,
    spending: [],
    flagged: 0,
  });
  const byTeam = new Map<string, Figures>();
  const pot = empty(null);
  const of = (team: string | null): Figures => {
    if (team === null) return pot;
    const known = byTeam.get(team) ?? empty(team);
    byTeam.set(team, known);
    return known;
  };
  for (const team of teams) of(team);

  const allocations = rowsOf<{ team: string | null; amount_minor: string }>(
    await client.query(
      `select team_id::text as team, amount_minor::text as amount_minor
         from allocation where season_id = $1`,
      [season],
    ),
  );
  for (const row of allocations) of(row.team).allocationMinor = Number(row.amount_minor);

  const advances = rowsOf<{
    team: string;
    currency: Currency;
    amount_minor: string;
    unconfirmed: number;
  }>(
    await client.query(
      `select team_id::text as team, currency, sum(amount_minor)::text as amount_minor,
              count(*) filter (where confirmed_at is null)::integer as unconfirmed
         from cash_advance
        where season_id = $1 and voided_at is null
        group by team_id, currency
        order by currency`,
      [season],
    ),
  );
  for (const row of advances) {
    const figures = of(row.team);
    figures.advances.push({ amountMinor: Number(row.amount_minor), currency: row.currency });
    figures.unconfirmed += row.unconfirmed;
  }

  const spending = rowsOf<{
    team: string | null;
    state: ExpenseState;
    currency: Currency;
    amount_minor: string;
    count: number;
    flagged: number;
    base_currency: Currency;
    base_minor: string;
    unrated: number;
  }>(
    await client.query(
      `select e.team_id::text as team, e.state, r.currency, sum(r.amount_minor)::text as amount_minor,
              count(*)::integer as count,
              count(*) filter (where r.document = 'none')::integer as flagged,
              coalesce(k.base_currency, r.currency) as base_currency,
              coalesce(sum(k.base_minor), 0)::text as base_minor,
              count(*) filter (where k.base_minor is null)::integer as unrated
         from expense e
         join lateral (
           select x.number, x.currency, x.amount_minor, x.document from expense_revision x
            where x.expense_id = e.id order by x.number desc limit 1
         ) r on true
         left join expense_rate k on k.expense_id = e.id and k.number = r.number
        where e.season_id = $1
        group by e.team_id, e.state, r.currency, coalesce(k.base_currency, r.currency)
        order by r.currency, e.state`,
      [season],
    ),
  );
  for (const row of spending) {
    const figures = of(row.team);
    figures.spending.push({
      state: row.state,
      money: { amountMinor: Number(row.amount_minor), currency: row.currency },
      count: row.count,
      base: { amountMinor: Number(row.base_minor), currency: row.base_currency },
      unrated: row.unrated,
    });
    if (row.state !== 'rejected') figures.flagged += row.flagged;
  }
  return { teams: teams.map((team) => of(team)), pot };
}

/** What the expenses of `states` add up to, by currency, in the order of the currencies' codes. */
export function spentBy(figures: Figures, states: readonly ExpenseState[]): Money[] {
  const sums = new Map<Currency, number>();
  for (const part of figures.spending) {
    if (!states.includes(part.state)) continue;
    sums.set(part.money.currency, (sums.get(part.money.currency) ?? 0) + part.money.amountMinor);
  }
  return [...sums.entries()]
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([currency, amountMinor]) => ({ amountMinor, currency }));
}
