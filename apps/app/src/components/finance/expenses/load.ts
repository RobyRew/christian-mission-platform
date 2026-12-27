/**
 * What the list of expenses and the open one read (docs/slices/P1-22.md, 3.6; docs/slices/P1-23.md, sections 4 and 10).
 *
 * The rows and the expense itself come through the readers their pages had (../load.ts, ../closing/load.ts,
 * ../rates/load.ts), each under the permission it is read by, which record the read. What only the drawing needs is
 * read here: the order that gives a team its colour, what each team has left (`money.view`), and which expenses look
 * like another one. Whoever reviews more than the money they see reads the expenses by the review (../reach.ts).
 *
 * What stands beside the expenses is worth less than the expenses: when it cannot be read the page is drawn without it
 * and the failure is logged by its name and code.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { readBudget } from '@platform/season/finance/budget';
import { FinanceError } from '@platform/season/finance/errors';
import {
  type ExpenseFilter,
  type ExpenseRow,
  type ExpenseState,
} from '@platform/season/finance/expenses';
import { BASE_CURRENCY, type Currency, type MoneyTeam } from '@platform/season/finance/money';
import { type ConversionAsk, type ExpenseConversion } from '@platform/season/finance/rates';
import { listReceipts, type ReceiptPhoto } from '@platform/season/finance/receipts';
import { readFigures, shareOf } from '@platform/season/finance/summary';
import { teamsInOrder } from '@platform/season/teams/order';
import type { Queryable } from '@platform/db/context';
import type pg from 'pg';

import { sees } from '../../../panel/nav.ts';
import { asStaff } from '../../../staff.ts';
import { loadReviewQueue } from '../closing/load.ts';
import { REVIEW_PATH } from '../closing/paths.ts';
import {
  type ExpensePage,
  type ExpensesPage,
  expenseTarget,
  loadExpensePage,
  loadExpensesPage,
} from '../load.ts';
import { loadExpenseConversion, loadShownAmounts, type ShownAmounts } from '../rates/load.ts';
import { asExpenseReader, reachesOf, reachOf } from '../reach.ts';
import { refusalOf } from '../refusal.ts';
import type { Waits } from './board.ts';

/** Where a failure of a page is logged. */
export interface Where {
  requestId: string;
  page: string;
}

/** What a team has left of its allocation: a sum in the budget's currency; none without one, or without a rate. */
export interface Left {
  amountMinor: number;
  currency: Currency;
}

/** Another expense of the same shop, day and amount, sent before this one or accepted already. */
export interface Alike {
  id: string;
  state: ExpenseState;
  sentOn: Date;
  acceptedOn: Date | null;
}

export interface Aside {
  /** The place of each team among the teams of the season, which its colour follows (../../panel/faces.ts). */
  orders: ReadonlyMap<string, number>;
  /** What each team and the pot (null) have left. */
  left: ReadonlyMap<string | null, Left>;
  /** Which of the expenses that wait look like another one. */
  alike: ReadonlyMap<string, Alike>;
}

export const NO_ASIDE: Aside = { orders: new Map(), left: new Map(), alike: new Map() };

/**
 * The expenses of a season that wait and are the same as another: the same shop, day, amount and currency. A correcting
 * entry and what it corrects are not taken for one, and of two that both wait the later one is told. It gives no name
 * and no word that somebody typed, so no read is recorded beside that of the expenses.
 */
export async function readAlike(client: Queryable, season: string): Promise<Map<string, Alike>> {
  const { rows } = (await client.query(
    `with sent as (
       select e.id, e.state, e.created_at, e.corrects, lower(btrim(r.merchant)) as shop, r.spent_on,
              r.amount_minor, r.currency,
              (select max(v.at) from expense_event v
                where v.expense_id = e.id and v.kind = 'accepted') as accepted_at
         from expense e
         join lateral (
           select x.merchant, x.spent_on, x.amount_minor, x.currency from expense_revision x
            where x.expense_id = e.id order by x.number desc limit 1
         ) r on true
        where e.season_id = $1 and e.state in ('submitted', 'queried', 'accepted') and r.merchant is not null
     )
     select distinct on (one.id) one.id::text as id, other.id::text as other, other.state,
            other.created_at as "sentOn", other.accepted_at as "acceptedOn"
       from sent one
       join sent other
         on other.id <> one.id and other.shop = one.shop and other.spent_on = one.spent_on
        and other.amount_minor = one.amount_minor and other.currency = one.currency
        and one.corrects is distinct from other.id and other.corrects is distinct from one.id
      where one.state in ('submitted', 'queried')
        and (other.state = 'accepted' or (other.created_at, other.id) < (one.created_at, one.id))
      order by one.id, (other.state = 'accepted') desc, other.created_at, other.id`,
    [season],
  )) as {
    rows: {
      id: string;
      other: string;
      state: ExpenseState;
      sentOn: Date;
      acceptedOn: Date | null;
    }[];
  };
  return new Map(
    rows.map(({ id, other, state, sentOn, acceptedOn }) => [
      id,
      { id: other, state, sentOn, acceptedOn },
    ]),
  );
}

/**
 * The teams of the season in the order they were made, which gives each its colour, for whoever reads the teams; for
 * anybody else in the order of the teams whose money they read.
 */
async function ordersOf(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  teams: readonly MoneyTeam[],
): Promise<Map<string, number>> {
  const orders = new Map(teams.map((team, index) => [team.id, index]));
  if (isPlain(authorize(actor, 'teams.read', { season }))) {
    const made = await asStaff(pool, actor, 'teams.read', (client) =>
      teamsInOrder(client, [season]),
    );
    for (const { id, order } of made) if (orders.has(id)) orders.set(id, order);
  }
  return orders;
}

/** What each team and the pot have left of what they were given, read under `money.view`. */
async function leftOf(
  client: Queryable,
  season: string,
  teams: readonly MoneyTeam[],
): Promise<Map<string | null, Left>> {
  const left = new Map<string | null, Left>();
  const { budget } = await readBudget(client, season);
  if (budget === null) return left;
  const figures = await readFigures(
    client,
    season,
    teams.map((team) => team.id),
  );
  for (const each of [...figures.teams, figures.pot]) {
    const share = shareOf(each, budget.currency);
    if (share !== undefined && 'totalMinor' in share) {
      left.set(each.team, {
        amountMinor: share.totalMinor - share.spentMinor,
        currency: budget.currency,
      });
    }
  }
  return left;
}

/** What stands beside the expenses of `season`, whose teams the reader reads the expenses of are `teams`. */
export async function loadAside(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  teams: readonly MoneyTeam[],
  where: Where,
): Promise<Aside> {
  const reach = reachOf(actor, { season });
  try {
    const read = await asExpenseReader(pool, actor, reach, async (client) => ({
      left: reach === 'money.view' ? await leftOf(client, season, teams) : NO_ASIDE.left,
      alike: await readAlike(client, season),
    }));
    return { ...read, orders: await ordersOf(pool, actor, season, teams) };
  } catch (error) {
    refusalOf(error, where);
    return NO_ASIDE;
  }
}

/**
 * The expenses that wait for the reader in `season`, the longest first; nothing for whoever reviews none, or none of
 * this season.
 */
export async function loadWaiting(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  where: Where,
): Promise<ReadonlyMap<string, Waits> | undefined> {
  if (!sees(actor, REVIEW_PATH, {})) return undefined;
  try {
    const page = await loadReviewQueue(pool, actor, season);
    // Asked for a season they do not review, the reader is given another one's.
    if (page.season?.id !== season) return undefined;
    return new Map(
      page.queue.map((each) => [each.id, { since: each.waitingSince, answered: each.answered }]),
    );
  } catch (error) {
    refusalOf(error, where);
    return undefined;
  }
}

export interface Board extends ExpensesPage {
  waiting: ReadonlyMap<string, Waits> | undefined;
  aside: Aside;
  /** The amounts in the base currency, or in the one the address asks; none when they could not be read. */
  shown: ShownAmounts | undefined;
}

/**
 * The list of a season, narrowed by `filter`; the chips are counted and chosen of it (./board.ts). Without `convert` it is
 * read for its order alone, as before an answer: no sums, and nothing beside it but the places of the teams.
 */
export async function loadBoard(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
  filter: ExpenseFilter,
  convert: ConversionAsk | undefined,
  where: Where,
): Promise<Board> {
  const page = await loadExpensesPage(pool, actor, asked, { ...filter, state: undefined });
  if (page.season === undefined) {
    return { ...page, waiting: undefined, aside: NO_ASIDE, shown: undefined };
  }
  const season = page.season.id;
  const waiting = await loadWaiting(pool, actor, season, where);
  const aside =
    convert === undefined
      ? { ...NO_ASIDE, orders: await ordersOf(pool, actor, season, page.teams) }
      : await loadAside(pool, actor, season, page.teams, where);
  const place = (team: MoneyTeam): number => aside.orders.get(team.id) ?? page.teams.length;
  return {
    ...page,
    teams: [...page.teams].sort((one, other) => place(one) - place(other)),
    waiting,
    aside,
    shown:
      convert === undefined ? undefined : await amounts(pool, actor, page.rows, convert, where),
  };
}

async function amounts(
  pool: pg.Pool,
  actor: Actor,
  rows: readonly ExpenseRow[],
  convert: ConversionAsk,
  where: Where,
): Promise<ShownAmounts | undefined> {
  // The sums are of the money of a place: whoever reads the expenses by the review is told what each one is.
  const [reach, ...others] = reachesOf(actor);
  if (rows.length === 0 || reach !== 'money.view' || others.length > 0) return undefined;
  try {
    return await loadShownAmounts(pool, actor, rows, convert, BASE_CURRENCY);
  } catch (error) {
    refusalOf(error, where);
    return undefined;
  }
}

/** The one that looks like the open expense, with its photograph, so that the two can be compared. */
export interface Double extends Alike {
  photo: ReceiptPhoto | undefined;
}

export interface OpenedExpense extends ExpensePage {
  conversion: ExpenseConversion | undefined;
  double: Double | undefined;
}

/** One expense with what is drawn round it; `undefined` when it is not there for the reader. */
export async function loadOpened(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  at: string | undefined,
  where: Where,
): Promise<OpenedExpense | undefined> {
  let page: ExpensePage;
  try {
    page = await loadExpensePage(pool, actor, id);
  } catch (error) {
    if (error instanceof FinanceError && error.code === 'not_found') return undefined;
    throw error;
  }
  // The conversion is read under `money.view`, which whoever has this one by the review alone does not hold for it.
  let conversion: ExpenseConversion | undefined;
  if (reachOf(actor, expenseTarget(page.expense)) === 'money.view') {
    try {
      conversion = await loadExpenseConversion(pool, actor, page.expense, at);
    } catch (error) {
      refusalOf(error, where);
    }
  }
  return { ...page, conversion, double: undefined };
}

/** The season of an expense the reader reaches. */
export async function seasonOf(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<string | undefined> {
  for (const reach of reachesOf(actor)) {
    const { rows } = await asExpenseReader(pool, actor, reach, (client) =>
      client.query<{ season: string }>(
        `select season_id::text as season from expense where id = $1`,
        [id],
      ),
    );
    if (rows[0] !== undefined) return rows[0].season;
  }
  return undefined;
}

/** The photograph of the expense `alike` says the open one is the same as. */
export async function loadDouble(
  pool: pg.Pool,
  actor: Actor,
  alike: Alike | undefined,
  where: Where,
): Promise<Double | undefined> {
  if (alike === undefined) return undefined;
  try {
    for (const reach of reachesOf(actor)) {
      const { photos } = await asExpenseReader(pool, actor, reach, (client) =>
        listReceipts(client, alike.id),
      );
      if (photos[0] !== undefined) return { ...alike, photo: photos[0] };
    }
    return { ...alike, photo: undefined };
  } catch (error) {
    refusalOf(error, where);
    return { ...alike, photo: undefined };
  }
}
