/**
 * What the pages of the review queue, the reconciliations, the summary and the export's form read
 * (docs/slices/P3-04.md), each in one transaction: the queue under `expenses.review`, plainly or under
 * `entered_by_treasurer` (`asStaffHolding`); the rest under `money.view`, a portal page for the team its
 * address names. The export's form lists its seasons under `exports.money` first, in a transaction of its
 * own. The rules are `@platform/season/finance/*`; what a reader may do here only decides whether a
 * form is drawn: each post is guarded on its own, and the database decides.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { normalId, type Target } from '@platform/core/access/scopes';
import { type BudgetView, readBudget } from '@platform/season/finance/budget';
import { type Category, listCategories } from '@platform/season/finance/categories';
import { FinanceError } from '@platform/season/finance/errors';
import {
  type ExpenseChoices,
  type ExpenseDetail,
  readExpense,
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
import { type ExpenseReceipts, listReceipts } from '@platform/season/finance/receipts';
import {
  type IncomePart,
  readIncome,
  readLedger,
  readLedgers,
  readSeasonClosing,
  type SeasonClosing,
  type TeamLedger,
} from '@platform/season/finance/reconciliation';
import { readCategorySpending, type CategorySpending } from '@platform/season/finance/report';
import {
  listReviewQueue,
  listReviewSeasons,
  nextAfter,
  nextInQueue,
  placeIn,
  type QueuePlace,
  reviewsExpense,
  type WaitingExpense,
} from '@platform/season/finance/review';
import { type Figures, readFigures } from '@platform/season/finance/summary';
import type { Queryable } from '@platform/db/context';
import type { Locale, Translate } from '@platform/i18n';
import type pg from 'pg';

import { asStaff, asStaffHolding } from '../../../staff.ts';
import { expenseName, factsText, moneyText } from '../words.ts';

/** Whether the actor holds `permission` plainly for `target`. */
function holds(actor: Actor, permission: PermissionKey, target: Target): boolean {
  return isPlain(authorize(actor, permission, target));
}

/** Whether a season's money may still change: an archived season's does not. */
function open(season: MoneySeason | undefined): season is MoneySeason {
  return season !== undefined && season.state !== 'archived';
}

/** The seasons a page may show and the one it shows. */
export interface SeasonChoice {
  seasons: MoneySeason[];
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

/** No form of the author's is drawn on a page of the review: the reviewer decides, and nothing else. */
const NO_CHOICES: ExpenseChoices = { revise: false, submit: false, answer: false, correct: false };

export interface ReviewQueuePage extends SeasonChoice {
  teams: MoneyTeam[];
  categories: Category[];
  names: Map<string, MoneyPerson>;
  queue: WaitingExpense[];
}

/**
 * The submitted expenses of the season `asked` names that the reader reviews and did not write, under
 * `expenses.review` as the reader holds it. The page narrows them to a team itself, as it says of each team
 * how much waits.
 */
export async function loadReviewQueue(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<ReviewQueuePage> {
  return asStaffHolding(
    pool,
    actor,
    'expenses.review',
    ['entered_by_treasurer'],
    async (client) => {
      const seasons = await listReviewSeasons(client);
      const season = chosenMoneySeason(seasons, asked);
      if (season === undefined) {
        return { seasons, season, teams: [], categories: [], names: new Map(), queue: [] };
      }
      return {
        seasons,
        season,
        teams: await listMoneyTeams(client, season.id),
        categories: await listCategories(client, season.id),
        names: await moneyNames(client, season.id),
        queue: await listReviewQueue(client, season.id, actor.person),
      };
    },
  );
}

export interface ReviewExpensePage {
  expense: ExpenseDetail;
  season: MoneySeason | undefined;
  teams: MoneyTeam[];
  categories: Category[];
  names: Map<string, MoneyPerson>;
  /** Never a form of the author's: the page's own form is the decision. */
  choices: ExpenseChoices;
  receipts: ExpenseReceipts;
  /** Whether the reader decides on it now. */
  reviews: boolean;
  /** Where it stands among those waiting for the reader; undefined when it is not one of them, or the only one. */
  place: QueuePlace | undefined;
  /** The expense the reader goes on to: also from one decided a moment ago, which has no place any more. */
  next: string | undefined;
}

/**
 * One expense of the queue, its photographs and history, and whether the reader decides on it. The queue it has its
 * place in is the one of its season, or of the `team` (or the pot) the reader narrowed it to.
 */
export async function loadReviewExpense(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  team?: string,
): Promise<ReviewExpensePage> {
  return asStaffHolding(
    pool,
    actor,
    'expenses.review',
    ['entered_by_treasurer'],
    async (client) => {
      const expense = await readExpense(client, id);
      const seasons = await listReviewSeasons(client);
      const queue = await listReviewQueue(client, expense.season, actor.person, team);
      const place = placeIn(queue, expense.id);
      return {
        expense,
        season: seasons.find((each) => each.id === expense.season),
        teams: await listMoneyTeams(client, expense.season),
        categories: await listCategories(client, expense.season),
        names: await moneyNames(client, expense.season),
        choices: NO_CHOICES,
        receipts: await listReceipts(client, expense.id),
        reviews: await reviewsExpense(client, expense.id, actor.person),
        place,
        next: place?.next ?? (await nextAfter(client, queue, expense.id)),
      };
    },
  );
}

/**
 * Whether the reader decides on the expense `id` in the review queue now (docs/slices/P4-06.md, part 3): the
 * rule of the queue's own page (`reviewsExpense`), under `expenses.review` as the reader holds it. A reader who
 * holds it nowhere opens nothing and is answered no.
 */
export function decidesInQueue(pool: pg.Pool, actor: Actor, id: string): Promise<boolean> {
  return asStaffHolding(pool, actor, 'expenses.review', ['entered_by_treasurer'], (client) =>
    reviewsExpense(client, id, actor.person),
  );
}

/**
 * After a decision on `decided`: the expense that waits after it for the reader in its season (`nextInQueue`), or in
 * the `team` the queue was narrowed to; nothing when none is left there.
 */
export async function nextWaiting(
  pool: pg.Pool,
  actor: Actor,
  decided: string,
  team?: string,
): Promise<string | undefined> {
  return asStaffHolding(
    pool,
    actor,
    'expenses.review',
    ['entered_by_treasurer'],
    async (client) => {
      const { rows } = (await client.query(
        `select season_id::text as season from expense where id = $1`,
        [decided],
      )) as { rows: { season: string }[] };
      const season = rows[0]?.season;
      if (season === undefined) return undefined;
      return nextInQueue(client, season, actor.person, decided, team);
    },
  );
}

/**
 * The expense a decision was about, in the words of the line that says it was taken: its name and its amount.
 * Read in the reader's own reach, as the address that names it may be anyone's; nothing for one out of it.
 */
export async function decidedText(
  pool: pg.Pool,
  actor: Actor,
  t: Translate,
  locale: Locale,
  asked: string | null,
): Promise<string | undefined> {
  const id = normalId(asked ?? '');
  if (id === undefined) return undefined;
  try {
    return await asStaffHolding(
      pool,
      actor,
      'expenses.review',
      ['entered_by_treasurer'],
      async (client) => {
        const { season, current } = await readExpense(client, id);
        const name = expenseName(t, locale, await listCategories(client, season), current);
        return factsText([name, moneyText(locale, current.money)]);
      },
    );
  } catch (error) {
    if (error instanceof FinanceError) return undefined;
    throw error;
  }
}

export interface ReconciliationsPage extends SeasonChoice {
  teams: MoneyTeam[];
  ledgers: TeamLedger[];
  figures: { teams: Figures[]; pot: Figures } | undefined;
  names: Map<string, MoneyPerson>;
  closing: SeasonClosing | undefined;
  /** Whether the reader closes the season's money: the form is drawn. */
  canCloseSeason: boolean;
}

/** Where each team's reconciliation of the season `asked` names stands, and its close, under `money.view`. */
export async function loadReconciliations(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<ReconciliationsPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const choice = await chooseSeason(client, 'money.view', asked);
    if (choice.season === undefined) {
      return {
        ...choice,
        teams: [],
        ledgers: [],
        figures: undefined,
        names: new Map(),
        closing: undefined,
        canCloseSeason: false,
      };
    }
    const season = choice.season.id;
    const teams = await listMoneyTeams(client, season);
    const ids = teams.map((team) => team.id);
    return {
      ...choice,
      teams,
      ledgers: await readLedgers(client, ids),
      figures: await readFigures(client, season, ids),
      names: await moneyNames(client, season),
      closing: await readSeasonClosing(client, season),
      canCloseSeason: open(choice.season) && holds(actor, 'reconciliation.close', { season }),
    };
  });
}

/** The season of a team the context reaches, and the team; `not_found` otherwise. */
async function teamInReach(
  client: Queryable,
  team: string,
): Promise<{ team: MoneyTeam; season: MoneySeason }> {
  const { rows } = (await client.query(`select team_season($1)::text as season`, [team])) as {
    rows: { season: string | null }[];
  };
  const seasonId = rows[0]?.season ?? null;
  if (seasonId === null) throw new FinanceError('not_found');
  const season = (await listMoneySeasons(client, 'money.view')).find(
    (each) => each.id === seasonId,
  );
  const found = (await listMoneyTeams(client, seasonId)).find((each) => each.id === team);
  if (season === undefined || found === undefined) throw new FinanceError('not_found');
  return { team: found, season };
}

export interface TeamReconciliationPage {
  team: MoneyTeam;
  season: MoneySeason;
  ledger: TeamLedger;
  figures: Figures;
  names: Map<string, MoneyPerson>;
  /** Whether the reader reviews it (`expenses.review` held plainly), when it is confirmed. */
  canReview: boolean;
  /** Whether the reader closes it (`reconciliation.close`), when it is reviewed. */
  canClose: boolean;
  /** Whether the reader sends it back, when it is confirmed or reviewed. */
  canReturn: boolean;
  /** Whether the reader is a leader of the team, who confirms it in the portal. */
  leads: boolean;
}

/**
 * The forms a reader of a team's reconciliation may use, from its state, the reader's ways and who
 * confirmed it: nobody reviews or closes what they confirmed (the slice's choice 5).
 */
export function reconciliationChoices(
  ledger: TeamLedger,
  person: string,
  ways: { review: boolean; close: boolean; open: boolean },
): { canReview: boolean; canClose: boolean; canReturn: boolean } {
  const held = ledger.reconciliation;
  const other = held !== null && held.confirmedBy !== person;
  const state = held?.state;
  return {
    canReview: ways.open && other && ways.review && state === 'confirmed',
    canClose: ways.open && other && ways.close && state === 'reviewed',
    canReturn:
      ways.open &&
      other &&
      (ways.review || ways.close) &&
      (state === 'confirmed' || state === 'reviewed'),
  };
}

/** One team's ledger and reconciliation, under `money.view`; a team out of reach is `not_found`. */
export async function loadTeamReconciliation(
  pool: pg.Pool,
  actor: Actor,
  team: string,
): Promise<TeamReconciliationPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const place = await teamInReach(client, team);
    const season = place.season.id;
    const ledger = await readLedger(client, team);
    const figures = (await readFigures(client, season, [team])).teams[0];
    if (figures === undefined) throw new FinanceError('not_found');
    const names = await moneyNames(client, season);
    return {
      ...place,
      ledger,
      figures,
      names,
      ...reconciliationChoices(ledger, actor.person, {
        review: holds(actor, 'expenses.review', { season }),
        close: holds(actor, 'reconciliation.close', { season }),
        open: open(place.season),
      }),
      leads: names.get(actor.person)?.leads === team,
    };
  });
}

export interface SummaryPage extends SeasonChoice {
  teams: MoneyTeam[];
  budget: BudgetView | undefined;
  figures: { teams: Figures[]; pot: Figures } | undefined;
  categories: Category[];
  spending: CategorySpending[];
  ledgers: TeamLedger[];
  income: IncomePart[];
  closing: SeasonClosing | undefined;
}

/** The summary of the season `asked` names (FIN-12, FIN-15), under `money.view`. */
export async function loadSummary(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<SummaryPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const choice = await chooseSeason(client, 'money.view', asked);
    if (choice.season === undefined) {
      return {
        ...choice,
        teams: [],
        budget: undefined,
        figures: undefined,
        categories: [],
        spending: [],
        ledgers: [],
        income: [],
        closing: undefined,
      };
    }
    const season = choice.season.id;
    const teams = await listMoneyTeams(client, season);
    const ids = teams.map((team) => team.id);
    return {
      ...choice,
      teams,
      budget: await readBudget(client, season),
      figures: await readFigures(client, season, ids),
      categories: await listCategories(client, season),
      spending: await readCategorySpending(client, season),
      ledgers: await readLedgers(client, ids),
      income: await readIncome(client, season),
      closing: await readSeasonClosing(client, season),
    };
  });
}

export interface ExportFormPage extends SeasonChoice {
  teams: MoneyTeam[];
  categories: Category[];
  names: Map<string, MoneyPerson>;
}

/**
 * What the form of the export pack offers: the seasons whose money the reader exports, read under
 * `exports.money` in a transaction of its own, as the file and the pack read theirs; the one `asked` names
 * among them (or the one a page would show); and that season's teams, categories and the people its money
 * rows name, under `money.view`, which every holder of `exports.money` holds (the slice's choice 9).
 *
 * The form used to list the seasons reached under `money.view`, which takes in the seasons of a team the
 * reader leads: it offered seasons whose file is answered 404, since an export is made only for a season
 * reached under `exports.money` (hardening review H2, P3-04.2).
 */
export async function loadExportForm(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<ExportFormPage> {
  const seasons = await asStaff(pool, actor, 'exports.money', (client) =>
    listMoneySeasons(client, 'exports.money'),
  );
  const season = chosenMoneySeason(seasons, asked);
  if (season === undefined) {
    return { seasons, season, teams: [], categories: [], names: new Map() };
  }
  return asStaff(pool, actor, 'money.view', async (client) => ({
    seasons,
    season,
    teams: await listMoneyTeams(client, season.id),
    categories: await listCategories(client, season.id),
    names: await moneyNames(client, season.id),
  }));
}

export interface PortalReconciliationPage {
  team: MoneyTeam;
  season: MoneySeason;
  ledger: TeamLedger;
  figures: Figures;
  names: Map<string, MoneyPerson>;
  /** Whether the reader confirms it now: a leader of the team, nothing waiting, not held, season open. */
  canConfirm: boolean;
}

/** A team's ledger and reconciliation in the portal, under `money.view` for the team the address names. */
export async function loadPortalReconciliation(
  pool: pg.Pool,
  actor: Actor,
  team: string,
): Promise<PortalReconciliationPage> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const place = await teamInReach(client, team);
    const ledger = await readLedger(client, team);
    const figures = (await readFigures(client, place.season.id, [team])).teams[0];
    if (figures === undefined) throw new FinanceError('not_found');
    const names = await moneyNames(client, place.season.id);
    const held = ledger.reconciliation;
    return {
      ...place,
      ledger,
      figures,
      names,
      canConfirm:
        open(place.season) &&
        names.get(actor.person)?.leads === team &&
        ledger.pending === 0 &&
        (held === null || held.state === 'returned'),
    };
  });
}
