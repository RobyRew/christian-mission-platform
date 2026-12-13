/**
 * What the money pages read (docs/slices/P3-01.md), each in one transaction under the context of the
 * permission its route was guarded by: `money.view` for the overview, the advances, the expenses and one
 * expense; `budgets.set` for the budget and the categories; `expenses.enter` for a new expense. The rules are
 * `@platform/season/finance/*`; nothing here decides access beyond saying whether the reader may also act on
 * what they read, which only decides whether a form is drawn: each post is guarded on its own.
 */
import { type Actor, authorize, isPlain, plainContext } from '@platform/core/access/authorize';
import { ORGANISATION, type Target } from '@platform/core/access/scopes';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { type Advance, listAdvances } from '@platform/season/finance/advances';
import { type BudgetView, readBudget } from '@platform/season/finance/budget';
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
import { type Figures, readFigures } from '@platform/season/finance/summary';
import type { Queryable } from '@platform/db/context';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { type ApplicantRequest, applicantRequest } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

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
function holds(actor: Actor, permission: PermissionKey, target: Target): boolean {
  return isPlain(authorize(actor, permission, target));
}

/** Whether a season's money may still change: an archived season's does not. */
function open(season: MoneySeason | undefined): season is MoneySeason {
  return season !== undefined && season.state !== 'archived';
}

export interface OverviewPage extends SeasonChoice {
  teams: MoneyTeam[];
  budget: BudgetView | undefined;
  figures: { teams: Figures[]; pot: Figures } | undefined;
}

/** Budget against spending of the season `asked` names, under `money.view`. */
export async function loadOverviewPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<OverviewPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const choice = await chooseSeason(client, 'money.view', asked);
    if (choice.season === undefined) {
      return { ...choice, teams: [], budget: undefined, figures: undefined };
    }
    const teams = await listMoneyTeams(client, choice.season.id);
    return {
      ...choice,
      teams,
      budget: await readBudget(client, choice.season.id),
      figures: await readFigures(
        client,
        choice.season.id,
        teams.map((team) => team.id),
      ),
    };
  });
}

export interface BudgetPage extends SeasonChoice {
  teams: MoneyTeam[];
  categories: Category[];
  view: BudgetView | undefined;
  names: Map<string, MoneyPerson>;
  /** Whether the season's money may still change. */
  open: boolean;
}

/** The budget, its lines and its allocations of the season `asked` names, under `budgets.set`. */
export async function loadBudgetPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<BudgetPage> {
  return asStaff(pool, actor, 'budgets.set', async (client) => {
    const choice = await chooseSeason(client, 'budgets.set', asked);
    if (choice.season === undefined) {
      return {
        ...choice,
        teams: [],
        categories: [],
        view: undefined,
        names: new Map(),
        open: false,
      };
    }
    const season = choice.season.id;
    return {
      ...choice,
      teams: await listMoneyTeams(client, season),
      categories: await listCategories(client, season),
      view: await readBudget(client, season),
      names: await moneyNames(client, season),
      open: open(choice.season),
    };
  });
}

export interface AdvancesPage extends SeasonChoice {
  teams: MoneyTeam[];
  names: Map<string, MoneyPerson>;
  advances: Advance[];
  /** Whether the reader records advances in the season: the form and the void buttons are drawn. */
  canRecord: boolean;
}

/** The advances of the season `asked` names, under `money.view`. */
export async function loadAdvancesPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<AdvancesPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const choice = await chooseSeason(client, 'money.view', asked);
    if (choice.season === undefined) {
      return { ...choice, teams: [], names: new Map(), advances: [], canRecord: false };
    }
    const season = choice.season.id;
    return {
      ...choice,
      teams: await listMoneyTeams(client, season),
      names: await moneyNames(client, season),
      advances: await listAdvances(client, season),
      canRecord: open(choice.season) && holds(actor, 'advances.record', { season }),
    };
  });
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

/** The expenses of the season `asked` names, narrowed by `filter`, under `money.view`. */
export async function loadExpensesPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
  filter: ExpenseFilter,
): Promise<ExpensesPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const choice = await chooseSeason(client, 'money.view', asked);
    if (choice.season === undefined) {
      return {
        ...choice,
        teams: [],
        categories: [],
        names: new Map(),
        rows: [],
        totals: [],
        canEnter: false,
      };
    }
    const season = choice.season.id;
    const rows = await listExpenses(client, season, filter);
    return {
      ...choice,
      teams: await listMoneyTeams(client, season),
      categories: await listCategories(client, season),
      names: await moneyNames(client, season),
      rows,
      totals: spendingTotals(rows),
      canEnter:
        open(choice.season) &&
        (holds(actor, 'expenses.enter', { season }) ||
          plainContext(actor, 'expenses.enter').teams.length > 0),
    };
  });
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

/** One expense, its history and what the reader may do to it, under `money.view`. */
export async function loadExpensePage(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<ExpensePage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const expense = await readExpense(client, id);
    const seasons = await listMoneySeasons(client, 'money.view');
    const season = seasons.find((each) => each.id === expense.season);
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
  });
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

/** One team a leader's roles name, with its season, its figures and the budget's currency. */
export interface PortalTeam {
  team: MoneyTeam;
  season: MoneySeason;
  figures: Figures;
  /** The team's allocation's currency, when it has one. */
  currency: string | null;
}

/**
 * The teams whose money the actor's own roles name (a team's leader), the newest season first, each with
 * its figures, under `money.view`. Staff who reach every team use the control panel (the slice's choice 11).
 */
export async function loadPortalTeams(pool: pg.Pool, actor: Actor): Promise<PortalTeam[]> {
  const named = new Set(plainContext(actor, 'money.view').teams);
  const seasonsOf = new Map<string, string>();
  for (const assignment of actor.assignments) {
    if (assignment.scope.type === 'team' && named.has(assignment.scope.id)) {
      seasonsOf.set(assignment.scope.id, assignment.scope.season);
    }
  }
  if (seasonsOf.size === 0) return [];
  return asStaff(pool, actor, 'money.view', async (client) => {
    const seasons = await listMoneySeasons(client, 'money.view');
    const found: PortalTeam[] = [];
    for (const season of seasons) {
      const wanted = [...seasonsOf].filter(([, of]) => of === season.id).map(([team]) => team);
      if (wanted.length === 0) continue;
      const teams = (await listMoneyTeams(client, season.id)).filter((team) =>
        wanted.includes(team.id),
      );
      const figures = await readFigures(
        client,
        season.id,
        teams.map((team) => team.id),
      );
      const budget = await readBudget(client, season.id);
      for (const [index, team] of teams.entries()) {
        const own = figures.teams[index];
        if (own === undefined) continue;
        const allocation = budget.allocations.find((each) => each.team === team.id);
        found.push({ team, season, figures: own, currency: allocation?.currency ?? null });
      }
    }
    return found;
  });
}

export interface TeamMoneyPage {
  team: MoneyTeam;
  season: MoneySeason;
  figures: Figures;
  /** The allocation's currency, when the team has one. */
  currency: string | null;
  advances: Advance[];
  expenses: ExpenseRow[];
  names: Map<string, MoneyPerson>;
  /** Whether the reader enters the team's expenses. */
  canEnter: boolean;
}

/** The season of a team the context reaches, and the team; `not_found` otherwise. */
async function teamInReach(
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

/** The money of one team, under `money.view` for the team the address names. */
export async function loadTeamMoneyPage(
  pool: pg.Pool,
  actor: Actor,
  team: string,
): Promise<TeamMoneyPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const place = await teamInReach(client, 'money.view', team);
    const season = place.season.id;
    const budget = await readBudget(client, season);
    const figures = await readFigures(client, season, [team]);
    const own = figures.teams[0];
    if (own === undefined) throw new FinanceError('not_found');
    return {
      ...place,
      figures: own,
      currency: budget.allocations.find((each) => each.team === team)?.currency ?? null,
      advances: await listAdvances(client, season, team),
      expenses: await listExpenses(client, season, { team }),
      names: await moneyNames(client, season),
      canEnter: open(place.season) && holds(actor, 'expenses.enter', { team }),
    };
  });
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
