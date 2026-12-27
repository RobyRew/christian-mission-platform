/**
 * What Money reads of a season (docs/slices/P1-23.md, section 4 and picture 32; docs/slices/P1-22.md, 3.6): the budget
 * and what became of it, each team with who does what next, what came in, the rates and, when one is opened, the money
 * of one team. Under `money.view`; what waits for the reader's decision under `expenses.review` as they hold it, the
 * places of the teams under `teams.read`, and who may receive cash that comes back under `reconciliation.close`, each in
 * a transaction of its own and only for whoever holds it. The rules are `@platform/season/finance/*`. Nothing here
 * decides access: what a reader may do only decides whether a button is drawn, and each post is guarded on its own.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import type { Target } from '@platform/core/access/scopes';
import { type Advance, listAdvances } from '@platform/season/finance/advances';
import { type BudgetView, readBudget } from '@platform/season/finance/budget';
import {
  type Category,
  listCategories,
  usableCategories,
} from '@platform/season/finance/categories';
import { FinanceError } from '@platform/season/finance/errors';
import { type ExpenseRow, listExpenses } from '@platform/season/finance/expenses';
import {
  chosenMoneySeason,
  type Currency,
  leadersOf,
  listMoneySeasons,
  listMoneyTeams,
  type Money,
  type MoneyPerson,
  type MoneySeason,
  type MoneyTeam,
  moneyNames,
  readSeasonSpan,
  type SeasonSpan,
} from '@platform/season/finance/money';
import {
  convertAll,
  type FxRate,
  type RateCurrency,
  ratesAt,
} from '@platform/season/finance/rates';
import {
  balancesOf,
  type CashReceiver,
  givesCashBack,
  type IncomePart,
  listCashReceivers,
  readIncome,
  readLedgers,
  readSeasonClosing,
  type SeasonClosing,
  shownFigures,
  type TeamLedger,
} from '@platform/season/finance/reconciliation';
import { type CategorySpending, readCategorySpending } from '@platform/season/finance/report';
import { listReviewQueue, type WaitingExpense } from '@platform/season/finance/review';
import {
  type AuthorWaits,
  type Figures,
  readAuthorsAsked,
  readCarried,
  readFigures,
} from '@platform/season/finance/summary';
import { teamsLed } from '@platform/season/teams/placed';
import { teamsInOrder } from '@platform/season/teams/order';
import type pg from 'pg';

import { sees } from '../../panel/nav.ts';
import { asStaff, asStaffHolding } from '../../staff.ts';
import type { PersonNamed } from './next.ts';
import { reconciliationChoices } from './closing/load.ts';
import { REVIEW_PATH } from './closing/paths.ts';
import { seesSeasonMoney } from './reach.ts';
import { daysNow } from './words.ts';

/** What the reader may do with the money of the season. */
export interface MoneyWays {
  /** The plan, in Money: the season's budget and the sums of the teams (./reach.ts, `planHome`). */
  plan: boolean;
  /** Cash handed to a leader, and a line of it taken back. */
  cash: boolean;
  /** Decides on expenses, plainly: whoever does reviews a team's sum too. */
  review: boolean;
  /** Closes a team, and the season's money. */
  close: boolean;
  /** Enters an expense of the season. */
  enter: boolean;
}

/** One team of the season as the table draws it. */
export interface TeamPart {
  /** Null for the season's pot. */
  team: MoneyTeam | null;
  /** Its place among the teams, which gives it its colour. */
  order: number;
  figures: Figures;
  ledger: TeamLedger | undefined;
  leaders: PersonNamed[];
  /** A leader is chosen, and the team is still a secret: nothing is handed over before it opens. */
  secret: boolean;
  /** Whether nobody leads it: said only to whoever reads the teams. */
  leaderless: boolean;
  authors: AuthorWaits[];
  /** The expenses that wait for the reader's decision. */
  queue: WaitingExpense[];
}

/** The sums of the cash the leaders carry, in the budget's currency. */
export interface Carried {
  minor: number;
  /** What has no rate yet, in its own currency: counted nowhere. */
  unrated: Money[];
}

export interface SeasonMoney {
  seasons: MoneySeason[];
  season: MoneySeason;
  span: SeasonSpan;
  /** The day it is, `YYYY-MM-DD`. */
  today: string;
  /** Whether the season's last day is behind: teams are closed from then on. */
  over: boolean;
  /** Whether its money may still change: neither archived nor closed. */
  open: boolean;
  names: Map<string, MoneyPerson>;
  budget: BudgetView;
  teams: TeamPart[];
  pot: TeamPart;
  carried: Carried;
  categories: Category[];
  spending: CategorySpending[];
  income: IncomePart[];
  closing: SeasonClosing;
  rates: Partial<Record<RateCurrency, FxRate>>;
  /** What waits for the reader's decision in the whole season, the longest waiting first. */
  queue: WaitingExpense[];
  ways: MoneyWays;
}

/** What the form of the plan is made of. */
export type PlanMoney = Pick<
  SeasonMoney,
  'season' | 'open' | 'budget' | 'teams' | 'pot' | 'categories' | 'spending'
>;

/** Whether the actor holds `permission` plainly for `target`. */
function holds(actor: Actor, permission: PermissionKey, target: Target): boolean {
  return isPlain(authorize(actor, permission, target));
}

/** What the reader decides on in `season`: nothing for whoever reviews nowhere. */
async function readQueue(pool: pg.Pool, actor: Actor, season: string): Promise<WaitingExpense[]> {
  if (!sees(actor, REVIEW_PATH, {})) return [];
  return asStaffHolding(pool, actor, 'expenses.review', ['entered_by_treasurer'], (client) =>
    listReviewQueue(client, season, actor.person),
  );
}

/** The places of the teams, and which of `asked` somebody leads, for whoever reads the teams of the season. */
async function readPlaces(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  asked: readonly string[],
): Promise<{ orders: Map<string, number>; led: Set<string> } | undefined> {
  if (!holds(actor, 'teams.read', { season })) return undefined;
  return asStaff(pool, actor, 'teams.read', async (client) => {
    const orders = new Map(
      (await teamsInOrder(client, [season])).map((team) => [team.id, team.order]),
    );
    return { orders, led: await teamsLed(client, asked) };
  });
}

/** The money of the season `asked` names, the featured one without one; nothing where the reader reaches none. */
export async function loadSeasonMoney(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
  now: Date = new Date(),
): Promise<SeasonMoney | undefined> {
  const { today } = daysNow(now);
  const read = await asStaff(pool, actor, 'money.view', async (client) => {
    const seasons = await listMoneySeasons(client, 'money.view');
    const season = chosenMoneySeason(seasons, asked);
    if (season === undefined) return undefined;
    const teams = await listMoneyTeams(client, season.id);
    const ids = teams.map((team) => team.id);
    const budget = await readBudget(client, season.id);
    const carried = await readCarried(client, season.id);
    const currency = budget.budget?.currency;
    const converted =
      currency === undefined
        ? undefined
        : await convertAll(
            client,
            carried.map(({ money }, index) => ({ key: String(index), money, day: today })),
            currency,
          );
    return {
      seasons,
      season,
      teams,
      budget,
      span: await readSeasonSpan(client, season.id),
      names: await moneyNames(client, season.id),
      figures: await readFigures(client, season.id, ids),
      ledgers: await readLedgers(client, ids),
      authors: await readAuthorsAsked(client, season.id),
      carried: carriedIn(
        carried.map(({ money }, index) => ({
          money,
          minor: converted?.get(String(index))?.money?.amountMinor,
        })),
      ),
      categories: await listCategories(client, season.id),
      spending: await readCategorySpending(client, season.id),
      income: await readIncome(client, season.id),
      closing: await readSeasonClosing(client, season.id),
      rates: await ratesAt(client, today),
    };
  });
  if (read === undefined) return undefined;
  const { season, names } = read;
  const queue = await readQueue(pool, actor, season.id);
  const named = new Map(read.teams.map((team) => [team.id, leadersOf(names, team.id)]));
  const places = await readPlaces(
    pool,
    actor,
    season.id,
    read.teams.flatMap((team) => ((named.get(team.id) ?? []).length === 0 ? [team.id] : [])),
  );
  const part = (team: MoneyTeam | null, index: number, figures: Figures): TeamPart => {
    const id = team?.id ?? null;
    const leaders = id === null ? [] : (named.get(id) ?? []);
    const led = id !== null && places?.led.has(id) === true;
    return {
      team,
      order: (id === null ? undefined : places?.orders.get(id)) ?? index,
      figures,
      ledger: id === null ? undefined : read.ledgers.find((each) => each.team === id),
      leaders,
      secret: leaders.length === 0 && led,
      leaderless: id !== null && leaders.length === 0 && places !== undefined && !led,
      authors: read.authors.filter((each) => each.team === id),
      queue: queue.filter((each) => each.team === id),
    };
  };
  const teams = read.teams
    .map((team, index) => {
      const figures = read.figures.teams[index];
      if (figures === undefined) throw new FinanceError('not_found');
      return part(team, index, figures);
    })
    .sort((one, other) => one.order - other.order);
  const open = season.state !== 'archived' && read.closing.closedAt === null;
  const { id } = season;
  return {
    ...read,
    teams,
    pot: part(null, teams.length, read.figures.pot),
    today,
    over: read.span.endsOn !== null && read.span.endsOn < today,
    open,
    queue,
    ways: {
      plan: open && holds(actor, 'budgets.set', { season: id }) && seesSeasonMoney(actor, id),
      cash: open && holds(actor, 'advances.record', { season: id }),
      review: open && holds(actor, 'expenses.review', { season: id }),
      close: open && holds(actor, 'reconciliation.close', { season: id }),
      enter: open && holds(actor, 'expenses.enter', { season: id }),
    },
  };
}

/** The season `asked` names among those whose plan the actor sets, as `loadPlan` chooses it. */
export async function planSeason(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<string | undefined> {
  return asStaff(
    pool,
    actor,
    'budgets.set',
    async (client) => chosenMoneySeason(await listMoneySeasons(client, 'budgets.set'), asked)?.id,
  );
}

/**
 * The plan of the season `asked` names, for whoever sets it and does not see its money (./reach.ts), under `budgets.set`:
 * the sums, the teams and the kinds of expense, and nothing of what was spent.
 */
export async function loadPlan(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<PlanMoney | undefined> {
  return asStaff(pool, actor, 'budgets.set', async (client) => {
    const season = chosenMoneySeason(await listMoneySeasons(client, 'budgets.set'), asked);
    if (season === undefined) return undefined;
    const part = (team: MoneyTeam | null, order: number): TeamPart => ({
      team,
      order,
      figures: {
        team: team?.id ?? null,
        allocationMinor: null,
        advances: [],
        unconfirmed: 0,
        spending: [],
        flagged: 0,
      },
      ledger: undefined,
      leaders: [],
      secret: false,
      leaderless: false,
      authors: [],
      queue: [],
    });
    const teams = (await listMoneyTeams(client, season.id)).map(part);
    return {
      season,
      open: season.state !== 'archived',
      budget: await readBudget(client, season.id),
      teams,
      pot: part(null, teams.length),
      categories: await listCategories(client, season.id),
      spending: [],
    };
  });
}

/** The cash carried, each sum with what it comes to in the budget's currency when a rate says so. */
export function carriedIn(sums: readonly { money: Money; minor: number | undefined }[]): Carried {
  const unrated = new Map<Currency, number>();
  let minor = 0;
  for (const sum of sums) {
    if (sum.minor !== undefined) minor += sum.minor;
    else {
      const { currency, amountMinor } = sum.money;
      unrated.set(currency, (unrated.get(currency) ?? 0) + amountMinor);
    }
  }
  return {
    minor,
    unrated: [...unrated].map(([currency, amountMinor]) => ({ currency, amountMinor })),
  };
}

/** The kinds of expense a season may take now. */
export function kindsInUse(money: Pick<SeasonMoney, 'categories'>): Category[] {
  return usableCategories(money.categories);
}

/** The money of one team, opened beside the season's. */
export interface TeamMoney {
  part: TeamPart & { team: MoneyTeam; ledger: TeamLedger };
  /** The cash handed over, the first first; what was taken back is among it, and in no sum. */
  cash: Advance[];
  expenses: ExpenseRow[];
  canReview: boolean;
  canClose: boolean;
  canReturn: boolean;
  /** What each balance comes to in the budget's currency today, by the currency it is in. */
  balances: ReadonlyMap<Currency, Money>;
  /** Who may receive the cash it gives back; empty where none comes back, or the reader does not close it. */
  receivers: CashReceiver[];
}

/** The team `id` of `money`, with its cash and its expenses; nothing for one that is not of the season. */
export async function loadTeamMoney(
  pool: pg.Pool,
  actor: Actor,
  money: SeasonMoney,
  id: string,
): Promise<TeamMoney | undefined> {
  const part = money.teams.find((each) => each.team?.id === id);
  const team = part?.team ?? null;
  const ledger = part?.ledger;
  if (part === undefined || team === null || ledger === undefined) return undefined;
  const season = money.season.id;
  const base = money.budget.budget?.currency;
  const read = await asStaff(pool, actor, 'money.view', async (client) => {
    const owed = balancesOf(ledger).filter((each) => each.balance !== 0 && each.currency !== base);
    const converted =
      base === undefined
        ? new Map<string, never>()
        : await convertAll(
            client,
            owed.map(({ currency, balance }) => ({
              key: currency,
              money: { currency, amountMinor: Math.abs(balance) },
              day: money.today,
            })),
            base,
          );
    return {
      cash: (await listAdvances(client, season, id)).sort((one, other) =>
        one.handedOn.localeCompare(other.handedOn),
      ),
      expenses: await listExpenses(client, season, { team: id }),
      balances: new Map(
        owed.flatMap(({ currency }) => {
          const found = converted.get(currency)?.money ?? null;
          return found === null ? [] : [[currency, found] as const];
        }),
      ),
    };
  });
  const choices = reconciliationChoices(ledger, actor.person, {
    ...money.ways,
    open: money.open,
  });
  const gives = choices.canClose && givesCashBack(shownFigures(ledger));
  /** Whoever leads the team, was handed its cash or confirmed its sum gives it back, and is not asked for as its receiver. */
  const leads = new Set([
    ...part.leaders.map((leader) => leader.id),
    ...read.cash.flatMap((each) => (each.voidedAt === null ? [each.leader] : [])),
    ledger.reconciliation?.confirmedBy,
  ]);
  return {
    part: { ...part, team, ledger },
    ...read,
    ...choices,
    receivers: gives
      ? (
          await asStaff(pool, actor, 'reconciliation.close', (client) =>
            listCashReceivers(client, season),
          )
        ).filter((each) => !leads.has(each.id))
      : [],
  };
}
