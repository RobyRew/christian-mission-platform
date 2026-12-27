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
import type { ExpenseState, PaidFrom } from './expenses.ts';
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
 * How much of an allocation is spent, accepted and waiting, in its currency `currency`; or how many of those
 * expenses have no figure in it (no rate yet, or one in another base currency), and then no sum: a sum that
 * leaves some out reads as if less was spent. Nothing without an allocation.
 */
export function shareOf(
  figures: Figures,
  currency: Currency,
): { spentMinor: number; totalMinor: number } | { unrated: number } | undefined {
  if (figures.allocationMinor === null) return undefined;
  const counted = figures.spending.filter((part) =>
    ['accepted', 'submitted', 'queried'].includes(part.state),
  );
  const unrated = counted.reduce(
    (sum, part) => sum + (part.base.currency === currency ? part.unrated : part.count),
    0,
  );
  if (unrated > 0) return { unrated };
  const { accepted, waiting } = spentIn(figures, currency);
  return { spentMinor: accepted + waiting, totalMinor: figures.allocationMinor };
}

/** The cash of a team in one currency, as whoever carries it counts it. */
export interface Cash {
  currency: Currency;
  /** What was handed and confirmed. */
  handedMinor: number;
  /** What was paid from it and is not rejected, whether or not it was reviewed: it left the envelope. */
  spentMinor: number;
  /** Of that, what is accepted: what the reconciliation takes (`team_ledger`). */
  acceptedMinor: number;
  /** What is left of the cash; below zero when more was paid than was confirmed as received. */
  leftMinor: number;
}

/**
 * The cash of a team by currency, never mixed, from its advances and its expenses: the advances confirmed and
 * not voided, less the expenses paid from them. It is the reconciliation's balance before the leader's own
 * money is counted: once every expense is decided the two differ by that alone. A rejected expense stays in
 * the cash, as the reconciliation asks it back.
 */
export function cashOf(
  advances: readonly {
    amountMinor: number;
    currency: Currency;
    confirmedAt: Date | null;
    voidedAt: Date | null;
  }[],
  expenses: readonly { state: ExpenseState; current: { money: Money; paidFrom: PaidFrom } }[],
): Cash[] {
  const cash = new Map<Currency, Cash>();
  const of = (currency: Currency): Cash => {
    const known = cash.get(currency) ?? {
      currency,
      handedMinor: 0,
      spentMinor: 0,
      acceptedMinor: 0,
      leftMinor: 0,
    };
    cash.set(currency, known);
    return known;
  };
  for (const advance of advances) {
    if (advance.confirmedAt === null || advance.voidedAt !== null) continue;
    of(advance.currency).handedMinor += advance.amountMinor;
  }
  for (const { state, current } of expenses) {
    if (current.paidFrom !== 'advance' || state === 'rejected') continue;
    const line = of(current.money.currency);
    line.spentMinor += current.money.amountMinor;
    if (state === 'accepted') line.acceptedMinor += current.money.amountMinor;
  }
  return [...cash.values()]
    .map((line) => ({ ...line, leftMinor: line.handedMinor - line.spentMinor }))
    .sort((one, other) => one.currency.localeCompare(other.currency));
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

/** What the money of a team asks of one person. */
export interface Asked {
  /** The advances handed to them that they have not confirmed. */
  confirm: number;
  /** Their own expenses that were queried and wait for their answer. */
  answer: number;
}

/**
 * What the money of `teams` asks of `person`, by team; a team that asks nothing of them has no entry. A
 * team may have two leaders: only the one an advance was handed to confirms it (`cash_advance_confirm`), and
 * only an expense's author answers the question about it.
 */
export async function readAsked(
  client: Queryable,
  person: string,
  teams: readonly string[],
): Promise<Map<string, Asked>> {
  const rows = rowsOf<{ team: string } & Asked>(
    await client.query(
      `select asked.team_id::text as team, sum(asked.confirm)::integer as confirm,
              sum(asked.answer)::integer as answer
         from (
           select team_id, 1 as confirm, 0 as answer from cash_advance
            where leader_id = $1 and team_id = any($2::uuid[])
              and confirmed_at is null and voided_at is null
           union all
           select team_id, 0, 1 from expense
            where author_id = $1 and team_id = any($2::uuid[]) and state = 'queried'
         ) asked
        group by asked.team_id`,
      [person, teams],
    ),
  );
  return new Map(rows.map(({ team, confirm, answer }) => [team, { confirm, answer }]));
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

/** The cash a team's leaders carry in one currency: what was handed to them less what they paid from it. */
export interface CarriedCash {
  team: string;
  money: Money;
}

/**
 * What the leaders of `season`'s teams carry, by team and currency: the advances not voided, confirmed or not, less the
 * expenses paid from them that were sent and not rejected. A draft is in no sum of the season, so what it says was paid
 * is still counted here. A team whose reconciliation is closed carries nothing: what it had came back. A currency in
 * which more was paid than was handed over is left out, as nobody carries less than nothing.
 */
export async function readCarried(client: Queryable, season: string): Promise<CarriedCash[]> {
  if (!isId(season)) throw new FinanceError('not_found');
  return rowsOf<{ team: string; currency: Currency; amount_minor: string }>(
    await client.query(
      `select m.team_id::text as team, m.currency, sum(m.amount)::text as amount_minor
         from (
           select team_id, currency, amount_minor as amount
             from cash_advance
            where season_id = $1 and voided_at is null
           union all
           select e.team_id, r.currency, -r.amount_minor
             from expense e
             join lateral (
               select x.currency, x.amount_minor, x.paid_from from expense_revision x
                where x.expense_id = e.id order by x.number desc limit 1
             ) r on r.paid_from = 'advance'
            where e.season_id = $1 and e.team_id is not null and e.state not in ('draft', 'rejected')
         ) m
        where not exists (
          select from team_reconciliation c where c.team_id = m.team_id and c.state = 'closed'
        )
        group by m.team_id, m.currency
       having sum(m.amount) > 0
        order by m.team_id, m.currency`,
      [season],
    ),
  ).map((row) => ({
    team: row.team,
    money: { amountMinor: Number(row.amount_minor), currency: row.currency },
  }));
}

/** The expenses of a team, or of the pot, that wait for the person who wrote them. */
export interface AuthorWaits {
  team: string | null;
  author: string;
  /** `queried` waits for an answer, `draft` to be sent. */
  state: 'queried' | 'draft';
  count: number;
}

/** Who of `season` has a question to answer or a draft to send, the oldest first, from the rows the context reaches. */
export async function readAuthorsAsked(client: Queryable, season: string): Promise<AuthorWaits[]> {
  if (!isId(season)) throw new FinanceError('not_found');
  return rowsOf<AuthorWaits>(
    await client.query(
      `select e.team_id::text as team, e.author_id::text as author, e.state,
              count(*)::integer as count
         from expense e
        where e.season_id = $1 and e.state in ('queried', 'draft')
        group by e.team_id, e.author_id, e.state
        order by min(e.updated_at)`,
      [season],
    ),
  );
}
