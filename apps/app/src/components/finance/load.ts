/**
 * What the money pages read (docs/slices/P3-01.md), each in one transaction under the context of the
 * permission its route was guarded by: `money.view` for the expenses and one expense, or `expenses.review` for
 * whoever reviews more than the money they see (./reach.ts), `budgets.set` for the categories, `expenses.enter` for a
 * new expense. The season's money and a team's are in ./season.ts. The rules are `@platform/season/finance/*`; nothing
 * here decides access beyond saying whether the reader may also act on what they read, which only decides whether a
 * form is drawn: each post is guarded on its own.
 */
import { type Actor, authorize, isPlain, plainContext } from '@platform/core/access/authorize';
import { ORGANISATION, type Target } from '@platform/core/access/scopes';
import type { PermissionKey } from '@platform/core/access/catalogue';
import {
  type Category,
  listCategories,
  usableCategories,
} from '@platform/season/finance/categories';
import { FinanceError } from '@platform/season/finance/errors';
import {
  type ExpenseChoices,
  expenseChoices,
  type ExpenseDetail,
  type ExpenseFilter,
  type ExpenseRow,
  listExpenses,
  readExpense,
  type SpendingTotal,
  spendingTotals,
} from '@platform/season/finance/expenses';
import {
  chosenMoneySeason,
  listMoneySeasons,
  listMoneyTeams,
  type MoneyPerson,
  type MoneySeason,
  type MoneyTeam,
  moneyNames,
} from '@platform/season/finance/money';
import {
  type Capture,
  type ExpenseReceipts,
  listReceipts,
  readCapture,
} from '@platform/season/finance/receipts';
import { listReviewSeasons } from '@platform/season/finance/review';
import { type Asked, readAsked } from '@platform/season/finance/summary';
import type { Queryable } from '@platform/db/context';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { type ApplicantRequest, applicantRequest } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { asExpenseReader, type ExpenseReach, reachesOf } from './reach.ts';

/** What a portal page of money knows of its request: the participant's, and the actor the guard passed. */
export type LeaderRequest = ApplicantRequest & { actor: Actor };

/**
 * The request of a portal page of money, whose guard asked a permission and so passed an actor; a page
 * reached without one is a fault of the manifest, and is thrown as one.
 */
export async function leaderRequest(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): Promise<LeaderRequest> {
  const request = await applicantRequest(astro);
  const { actor } = astro.locals.access;
  if (actor === undefined) throw new Error('A portal page of money was reached without an actor');
  return { ...request, actor };
}

/** The seasons a page may show and the one it shows. */
export interface SeasonChoice {
  seasons: MoneySeason[];
  /** The season shown: the one the address names, else the featured one, else the latest. */
  season: MoneySeason | undefined;
}

async function chooseSeason(
  client: Queryable,
  permission: PermissionKey,
  asked: string | null,
): Promise<SeasonChoice> {
  const seasons = await listMoneySeasons(client, permission);
  return { seasons, season: chosenMoneySeason(seasons, asked) };
}

/** Whether the actor holds `permission` plainly for `target`. */
export function holds(actor: Actor, permission: PermissionKey, target: Target): boolean {
  return isPlain(authorize(actor, permission, target));
}

/** Whether a season's money may still change: an archived season's does not. */
export function open(season: MoneySeason | undefined): season is MoneySeason {
  return season !== undefined && season.state !== 'archived';
}

export interface ExpensesPage extends SeasonChoice {
  teams: MoneyTeam[];
  categories: Category[];
  names: Map<string, MoneyPerson>;
  rows: ExpenseRow[];
  totals: SpendingTotal[];
  /** Whether the reader enters expenses of the season: the page's action is drawn. */
  canEnter: boolean;
}

/** The seasons whose expenses the context reads by `reach`. */
const seasonsOf = (client: Queryable, reach: ExpenseReach): Promise<MoneySeason[]> =>
  reach === 'money.view' ? listMoneySeasons(client, reach) : listReviewSeasons(client);

/** What one reach gives of a season. */
type ExpensesPart = Omit<ExpensesPage, 'totals' | 'canEnter'>;

async function expensesBy(
  client: Queryable,
  reach: ExpenseReach,
  choose: (seasons: readonly MoneySeason[]) => MoneySeason | undefined,
  filter: ExpenseFilter,
): Promise<ExpensesPart> {
  const seasons = await seasonsOf(client, reach);
  const season = choose(seasons);
  if (season === undefined) {
    return { seasons, season, teams: [], categories: [], names: new Map(), rows: [] };
  }
  const rows = await listExpenses(client, season.id, filter);
  return {
    seasons,
    season,
    teams: await listMoneyTeams(client, season.id),
    categories: await listCategories(client, season.id),
    names: await moneyNames(client, season.id),
    rows,
  };
}

/** `one` with what `other` has besides, in the order both were read in: the latest day first. */
function joined(one: ExpensesPart, other: ExpensesPart): ExpensesPart {
  const besides = <T extends { id: string }>(of: readonly T[], more: readonly T[]): T[] => [
    ...of,
    ...more.filter(({ id }) => !of.some((each) => each.id === id)),
  ];
  return {
    ...one,
    teams: besides(one.teams, other.teams),
    names: new Map([...one.names, ...other.names]),
    rows: besides(one.rows, other.rows).sort(
      (a, b) =>
        b.current.spentOn.localeCompare(a.current.spentOn) ||
        b.createdAt.getTime() - a.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    ),
  };
}

/**
 * The expenses of the season `asked` names, narrowed by `filter`, under `money.view`; under `expenses.review` for a
 * reader who reviews more than the money they see (./reach.ts). The review reaches every season, so it chooses the
 * season where both are read.
 */
export async function loadExpensesPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
  filter: ExpenseFilter,
): Promise<ExpensesPage> {
  const [last = 'money.view', ...others] = reachesOf(actor).toReversed();
  let part = await asExpenseReader(pool, actor, last, (client) =>
    expensesBy(client, last, (seasons) => chosenMoneySeason(seasons, asked), filter),
  );
  const { season } = part;
  for (const reach of others) {
    const more = await asExpenseReader(pool, actor, reach, (client) =>
      expensesBy(client, reach, (all) => all.find(({ id }) => id === season?.id), filter),
    );
    part = joined(part, more);
  }
  return {
    ...part,
    totals: spendingTotals(part.rows),
    canEnter:
      open(season) &&
      (holds(actor, 'expenses.enter', { season: season.id }) ||
        plainContext(actor, 'expenses.enter').teams.length > 0),
  };
}

export interface NewExpensePage extends SeasonChoice {
  teams: MoneyTeam[];
  /** The categories a new expense of the season may take. */
  categories: Category[];
  /** The accepted expense a correcting entry is for, when the address names one. */
  original: ExpenseDetail | undefined;
  /** Whether the reader enters expenses of the season's pot. */
  pot: boolean;
  /** The reader's own capture of a receipt the form is filled from, when the address names one. */
  capture: Capture | undefined;
}

/**
 * What the form of a new expense needs, under `expenses.enter`: the season `asked` names, its teams and its
 * usable categories, the original a correcting entry names (`corrects`), whose season it then is, and the
 * reader's own capture of a receipt (`capture`, docs/slices/P3-02.md), whose season it then is.
 */
export async function loadNewExpensePage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
  corrects: string | null,
  capture: string | null = null,
): Promise<NewExpensePage> {
  return asStaff(pool, actor, 'expenses.enter', async (client) => {
    const original = corrects === null ? undefined : await readExpense(client, corrects);
    const captured =
      capture === null || original !== undefined ? undefined : await readCapture(client, capture);
    const choice = await chooseSeason(
      client,
      'expenses.enter',
      original?.season ?? captured?.season ?? asked,
    );
    if (choice.season === undefined) {
      return { ...choice, teams: [], categories: [], original, pot: false, capture: undefined };
    }
    const season = choice.season.id;
    return {
      ...choice,
      teams: await listMoneyTeams(client, season),
      categories: usableCategories(await listCategories(client, season)),
      original,
      pot: holds(actor, 'expenses.enter', { season }),
      capture: captured,
    };
  });
}

export interface ExpensePage {
  expense: ExpenseDetail;
  season: MoneySeason | undefined;
  teams: MoneyTeam[];
  categories: Category[];
  names: Map<string, MoneyPerson>;
  choices: ExpenseChoices;
  /** Its photographs and what was read of its receipt (docs/slices/P3-02.md). */
  receipts: ExpenseReceipts;
}

/** The target of an expense: its season, and its team when it has one. */
export function expenseTarget(expense: Pick<ExpenseRow, 'season' | 'team'>): Target {
  return expense.team === null
    ? { season: expense.season }
    : { season: expense.season, team: expense.team };
}

/**
 * One expense, its history and what the reader may do to it, under `money.view`; one out of that reach under
 * `expenses.review`, for a reader who reviews more than the money they see (./reach.ts).
 */
export async function loadExpensePage(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<ExpensePage> {
  const reaches = reachesOf(actor);
  for (const reach of reaches) {
    try {
      return await asExpenseReader(pool, actor, reach, (client) =>
        expenseBy(client, reach, actor, id),
      );
    } catch (error) {
      const elsewhere = error instanceof FinanceError && error.code === 'not_found';
      if (!elsewhere || reach === reaches.at(-1)) throw error;
    }
  }
  throw new FinanceError('not_found');
}

async function expenseBy(
  client: Queryable,
  reach: ExpenseReach,
  actor: Actor,
  id: string,
): Promise<ExpensePage> {
  const expense = await readExpense(client, id);
  const season = (await seasonsOf(client, reach)).find((each) => each.id === expense.season);
  const enters =
    open(season) &&
    (holds(actor, 'expenses.enter', expenseTarget(expense)) ||
      holds(actor, 'expenses.enter', { season: expense.season }));
  return {
    expense,
    season,
    teams: await listMoneyTeams(client, expense.season),
    categories: await listCategories(client, expense.season),
    names: await moneyNames(client, expense.season),
    choices: expenseChoices(expense, actor.person, enters),
    receipts: await listReceipts(client, expense.id),
  };
}

export interface CategoriesPage extends SeasonChoice {
  categories: Category[];
  /** Whether the reader changes the organisation's catalogue, not only a season's choice. */
  canEditCatalogue: boolean;
  /** Whether the season's choice may still change. */
  open: boolean;
}

/** The catalogue, and which categories the season `asked` names hides, under `budgets.set`. */
export async function loadCategoriesPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<CategoriesPage> {
  return asStaff(pool, actor, 'budgets.set', async (client) => {
    const choice = await chooseSeason(client, 'budgets.set', asked);
    return {
      ...choice,
      categories: await listCategories(client, choice.season?.id ?? null),
      canEditCatalogue: holds(actor, 'budgets.set', ORGANISATION),
      open: open(choice.season),
    };
  });
}

/** One team a leader's roles name, with its season and what its money asks of them: nothing is two zeros. */
export interface PortalTeam {
  team: MoneyTeam;
  season: MoneySeason;
  asks: Asked;
}

/**
 * The teams whose money the actor's own roles name (a team's leader), the newest season first, under
 * `money.view`, each with what it asks of the actor. A team that asks nothing is given too: only those that
 * asked something were, and a leader who had confirmed the cash was told by /portal/money that they lead no
 * team. Staff who reach every team use the control panel (the slice's choice 11).
 */
export async function loadPortalTeams(pool: pg.Pool, actor: Actor): Promise<PortalTeam[]> {
  const named = new Set(plainContext(actor, 'money.view').teams);
  const led = actor.assignments.flatMap(({ scope }) =>
    scope.type === 'team' && named.has(scope.id) ? [scope] : [],
  );
  if (led.length === 0) return [];
  return asStaff(pool, actor, 'money.view', async (client) => {
    const asked = await readAsked(
      client,
      actor.person,
      led.map((scope) => scope.id),
    );
    const found: PortalTeam[] = [];
    for (const season of await listMoneySeasons(client, 'money.view')) {
      if (!led.some((scope) => scope.season === season.id)) continue;
      for (const team of await listMoneyTeams(client, season.id)) {
        if (!led.some((scope) => scope.id === team.id)) continue;
        found.push({ team, season, asks: asked.get(team.id) ?? { confirm: 0, answer: 0 } });
      }
    }
    return found;
  });
}

/** The season of a team the context reaches, and the team; `not_found` otherwise. */
export async function teamInReach(
  client: Queryable,
  permission: PermissionKey,
  team: string,
): Promise<{ team: MoneyTeam; season: MoneySeason }> {
  const { rows } = (await client.query(`select team_season($1)::text as season`, [team])) as {
    rows: { season: string | null }[];
  };
  const seasonId = rows[0]?.season ?? null;
  if (seasonId === null) throw new FinanceError('not_found');
  const season = (await listMoneySeasons(client, permission)).find((each) => each.id === seasonId);
  const found = (await listMoneyTeams(client, seasonId)).find((each) => each.id === team);
  if (season === undefined || found === undefined) throw new FinanceError('not_found');
  return { team: found, season };
}

export interface TeamNewExpensePage {
  team: MoneyTeam;
  season: MoneySeason;
  categories: Category[];
  original: ExpenseDetail | undefined;
  /** The reader's own capture of a receipt of the team the form is filled from (docs/slices/P3-02.md). */
  capture: Capture | undefined;
}

/**
 * What a team's new expense needs, under `expenses.enter` for the team; a correction names its original, a
 * capture of a receipt of the team the form is filled from.
 */
export async function loadTeamNewExpense(
  pool: pg.Pool,
  actor: Actor,
  team: string,
  corrects: string | null,
  capture: string | null = null,
): Promise<TeamNewExpensePage> {
  return asStaff(pool, actor, 'expenses.enter', async (client) => {
    const place = await teamInReach(client, 'expenses.enter', team);
    const original = corrects === null ? undefined : await readExpense(client, corrects);
    if (original !== undefined && original.team !== team) throw new FinanceError('not_found');
    const captured =
      capture === null || original !== undefined ? undefined : await readCapture(client, capture);
    if (captured !== undefined && captured.team !== team) throw new FinanceError('not_found');
    return {
      ...place,
      categories: usableCategories(await listCategories(client, place.season.id)),
      original,
      capture: captured,
    };
  });
}

/** One expense of a team, under `money.view` for the team; one of another team is `not_found`. */
export async function loadTeamExpense(
  pool: pg.Pool,
  actor: Actor,
  team: string,
  id: string,
): Promise<ExpensePage & { team: MoneyTeam }> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const place = await teamInReach(client, 'money.view', team);
    const expense = await readExpense(client, id);
    if (expense.team !== team) throw new FinanceError('not_found');
    return {
      expense,
      season: place.season,
      team: place.team,
      teams: [place.team],
      categories: await listCategories(client, place.season.id),
      names: await moneyNames(client, place.season.id),
      choices: expenseChoices(
        expense,
        actor.person,
        open(place.season) && holds(actor, 'expenses.enter', { team }),
      ),
      receipts: await listReceipts(client, expense.id),
    };
  });
}
