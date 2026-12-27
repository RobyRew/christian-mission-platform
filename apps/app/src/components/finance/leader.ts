/**
 * What the money of a team is to the person who leads it (docs/slices/P1-23.md, section 4), in one place: the reads of the
 * page, each in one transaction under `money.view`; what the page is drawn with at each of its addresses; and where the
 * pages of one expense lead back to. The cash is counted from the rows the page draws (`papersOf`), the sum that closes the
 * team by the database (`readLedger`). LeaderMoneyScreen.astro draws it.
 *
 * Nothing here decides access: each address asks its own guard, each post its own rule, and the database gives the rows of
 * the teams the reader reaches.
 */
import type { Actor } from '@platform/core/access/authorize';
import { type Advance, listAdvances } from '@platform/season/finance/advances';
import { readBudget } from '@platform/season/finance/budget';
import { type Category, listCategories } from '@platform/season/finance/categories';
import { FinanceError } from '@platform/season/finance/errors';
import { type ExpenseRow, listExpenses, readExpense } from '@platform/season/finance/expenses';
import {
  type Currency,
  type MoneyPerson,
  type MoneySeason,
  type MoneyTeam,
  moneyNames,
  readSeasonSpan,
} from '@platform/season/finance/money';
import { isHeld, readLedger, type TeamLedger } from '@platform/season/finance/reconciliation';
import { type Cash, cashOf, type Figures, readFigures } from '@platform/season/finance/summary';
import type { Locale, Translate } from '@platform/i18n';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { opensPanel } from '../../portal/nav.ts';
import { portalPerson } from '../../portal/person.ts';
import { asStaff } from '../../staff.ts';
import { withQuery } from '../staff/paths.ts';
import {
  holds,
  leaderRequest,
  loadPortalTeams,
  open,
  type PortalTeam,
  teamInReach,
} from './load.ts';
import { MONEY_PATH, moneyTeamPath, PORTAL_MONEY_PATH, teamMoneyPath } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';
import { daysNow } from './words.ts';

/** A question about an expense of the reader's, and who asked it. */
export interface Question {
  text: string;
  by: string;
}

/** The money of one team, as its leader reads it. */
export interface LeaderMoney {
  team: MoneyTeam;
  season: MoneySeason;
  figures: Figures;
  /** The allocation's currency, when the team has one. */
  currency: string | null;
  advances: Advance[];
  expenses: ExpenseRow[];
  categories: Category[];
  names: Map<string, MoneyPerson>;
  ledger: TeamLedger;
  /** The question each expense of the reader waits with, by the expense. */
  questions: Map<string, Question>;
  /** Whether the season's last day is behind us: the team is closed from then on (docs/slices/P1-23.md, section 10). */
  over: boolean;
  /** Whether the reader enters the team's expenses, which nobody does while its sum is held. */
  canEnter: boolean;
  /** Whether the reader confirms the sum now: a leader of the team, nothing waiting, not held, season open. */
  canConfirm: boolean;
}

/** The money of one team, under `money.view` for it; `not_found` for one out of reach. */
export async function loadLeaderMoney(
  pool: pg.Pool,
  actor: Actor,
  team: string,
  today: string = daysNow().today,
): Promise<LeaderMoney> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const place = await teamInReach(client, 'money.view', team);
    const season = place.season.id;
    const budget = await readBudget(client, season);
    const figures = (await readFigures(client, season, [team])).teams[0];
    if (figures === undefined) throw new FinanceError('not_found');
    const expenses = await listExpenses(client, season, { team });
    const names = await moneyNames(client, season);
    const ledger = await readLedger(client, team);
    const { endsOn } = await readSeasonSpan(client, season);
    const questions = new Map<string, Question>();
    for (const { id, author, state } of expenses) {
      if (state !== 'queried' || author !== actor.person) continue;
      const asked = (await readExpense(client, id)).events.findLast(
        ({ kind }) => kind === 'queried',
      );
      const text = asked?.note ?? undefined;
      if (asked !== undefined && text !== undefined) questions.set(id, { text, by: asked.person });
    }
    const held = isHeld(ledger.reconciliation);
    return {
      ...place,
      figures,
      currency: budget.allocations.find((each) => each.team === team)?.currency ?? null,
      advances: await listAdvances(client, season, team),
      expenses,
      categories: await listCategories(client, season),
      names,
      ledger,
      questions,
      over: endsOn !== null && endsOn < today,
      canEnter: !held && open(place.season) && holds(actor, 'expenses.enter', { team }),
      canConfirm:
        !held &&
        open(place.season) &&
        names.get(actor.person)?.leads === team &&
        ledger.pending === 0,
    };
  });
}

/** Cash handed over by one person to another, on one day or on several, all of it confirmed, or not confirmed yet. */
export interface Handing {
  hander: string;
  leader: string;
  days: string[];
  amountMinor: number;
  state: 'has' | 'waits' | 'mistake';
}

/** What was paid one way in a currency and is not rejected: how many, how much, and how many of them wait for what. */
export interface Paid {
  count: number;
  amountMinor: number;
  /** Those nobody was sent yet. */
  drafts: number;
  /** Those nobody decided yet, the drafts included. */
  undecided: number;
  /** Whether the reader wrote all of them: their own money is then "your own money". */
  yours: boolean;
}

/** The cash of a team in one currency, as on paper. */
export interface Paper {
  currency: Currency;
  handings: Handing[];
  advance: Paid;
  own: Paid;
  cash: Pick<Cash, 'handedMinor' | 'leftMinor'>;
  /** The cash nobody confirmed. */
  waitingMinor: number;
}

function paid(
  expenses: readonly ExpenseRow[],
  way: 'advance' | 'own',
  currency: Currency,
  reader: string | undefined,
): Paid {
  const rows = expenses.filter(
    ({ state, current }) =>
      state !== 'rejected' && current.paidFrom === way && current.money.currency === currency,
  );
  return {
    count: rows.length,
    amountMinor: rows.reduce((sum, row) => sum + row.current.money.amountMinor, 0),
    drafts: rows.filter(({ state }) => state === 'draft').length,
    undecided: rows.filter(({ state }) => state !== 'accepted').length,
    yours: rows.every(({ author }) => author === reader),
  };
}

const stateOf = (advance: Advance): Handing['state'] =>
  advance.voidedAt !== null ? 'mistake' : advance.confirmedAt === null ? 'waits' : 'has';

/**
 * The cash of a team, one paper for each currency that was handed over or paid in. What one person handed to another on
 * several days and was confirmed is one line with its days; what waits or was a mistake stands by itself.
 */
export function papersOf(
  { advances, expenses }: Pick<LeaderMoney, 'advances' | 'expenses'>,
  reader: string | undefined,
): Paper[] {
  const counted = cashOf(advances, expenses);
  const currencies = [
    ...new Set([
      ...advances.map(({ currency }) => currency),
      ...expenses
        .filter(({ state, current }) => state !== 'rejected' && current.paidFrom !== 'other')
        .map(({ current }) => current.money.currency),
    ]),
  ].sort((one, other) => one.localeCompare(other));
  return currencies.map((currency) => {
    const handings: Handing[] = [];
    const handed = advances
      .filter((advance) => advance.currency === currency)
      .sort((one, other) => one.handedOn.localeCompare(other.handedOn));
    for (const advance of handed) {
      const state = stateOf(advance);
      const same = handings.find(
        (each) =>
          state === 'has' &&
          each.state === 'has' &&
          each.hander === advance.handedBy &&
          each.leader === advance.leader,
      );
      if (same === undefined) {
        handings.push({
          hander: advance.handedBy,
          leader: advance.leader,
          days: [advance.handedOn],
          amountMinor: advance.amountMinor,
          state,
        });
        continue;
      }
      same.amountMinor += advance.amountMinor;
      if (!same.days.includes(advance.handedOn)) same.days.push(advance.handedOn);
    }
    const cash = counted.find((each) => each.currency === currency);
    return {
      currency,
      handings,
      advance: paid(expenses, 'advance', currency, reader),
      own: paid(expenses, 'own', currency, reader),
      cash: { handedMinor: cash?.handedMinor ?? 0, leftMinor: cash?.leftMinor ?? 0 },
      waitingMinor: handings
        .filter(({ state }) => state === 'waits')
        .reduce((sum, each) => sum + each.amountMinor, 0),
    };
  });
}

/** What waits for the reader: the cash they were handed, the questions about their expenses, what they did not send. */
export function waitsFor(
  { advances, expenses }: Pick<LeaderMoney, 'advances' | 'expenses'>,
  reader: string | undefined,
): { cash: Advance[]; questions: ExpenseRow[]; drafts: ExpenseRow[] } {
  const own = expenses.filter(({ author }) => author === reader);
  return {
    cash: advances.filter((each) => each.leader === reader && stateOf(each) === 'waits'),
    questions: own.filter(({ state }) => state === 'queried'),
    drafts: own.filter(({ state }) => state === 'draft'),
  };
}

/** The people besides the reader and whoever reviews who still have something to do before the sum can be confirmed. */
export function othersWaitedFor(
  { advances, expenses }: Pick<LeaderMoney, 'advances' | 'expenses'>,
  reader: string | undefined,
): string[] {
  const waited = [
    ...advances.filter((each) => stateOf(each) === 'waits').map(({ leader }) => leader),
    ...expenses
      .filter(({ state }) => state === 'draft' || state === 'queried')
      .map(({ author }) => author),
  ];
  return [...new Set(waited)].filter((person) => person !== reader);
}

/** A team in the list of whoever leads several, or led one before, with the cash they hold. */
export interface LeaderTeam extends PortalTeam {
  /** Nothing for a team that is closed: what was left of its cash was given back. */
  cash: Cash[];
  closed: boolean;
}

/** What the page is drawn with. */
export interface LeaderScreen {
  actor: Actor;
  /** The reader, whose own cash and expenses wait for them. */
  person: string | undefined;
  locale: Locale;
  /** The one team that is open; `missing` for an address that names none in reach. */
  money: LeaderMoney | 'missing' | undefined;
  /** The teams to choose from; beside the money of the one that is open, those of earlier years. */
  teams: LeaderTeam[];
  /** What a post was refused for, or why nothing could be read. */
  refusal: Refusal | undefined;
  status: number;
}

/** Whether a season's money may still change: the teams of the archived ones stand apart, as earlier years. */
export const isOpen = ({ season }: Pick<PortalTeam, 'season'>): boolean => open(season);

async function cashOfTeams(
  pool: pg.Pool,
  actor: Actor,
  teams: readonly PortalTeam[],
): Promise<LeaderTeam[]> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const found: LeaderTeam[] = [];
    for (const each of teams) {
      const advances = await listAdvances(client, each.season.id, each.team.id);
      const expenses = await listExpenses(client, each.season.id, { team: each.team.id });
      const { reconciliation } = await readLedger(client, each.team.id);
      const closed = reconciliation?.state === 'closed';
      found.push({ ...each, cash: closed ? [] : cashOf(advances, expenses), closed });
    }
    return found;
  });
}

/**
 * The page at an address that names a team (`null` for one that names none there is), or at Money itself: a leader of one
 * team that is open reads its money there, since nobody has to choose from a list of one, with the teams of earlier years
 * under it, and a leader of several the list.
 */
export async function readLeaderScreen(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
  asked: { team?: string | null | undefined; refusal?: Refusal | undefined; page: string },
): Promise<LeaderScreen> {
  const { actor, person, locale } = await leaderRequest(astro);
  const { locals } = astro;
  const drawn = { actor, person, locale, teams: [], money: undefined, refusal: asked.refusal };
  if (asked.refusal?.kind === 'failed') return { ...drawn, status: asked.refusal.status };
  if (asked.team === null) return { ...drawn, money: 'missing', status: 404 };
  try {
    const { pool } = locals.services();
    let team = asked.team;
    let teams: LeaderTeam[] = [];
    if (team === undefined) {
      const every = await loadPortalTeams(pool, actor);
      const [only, another] = every.filter(isOpen);
      if (only === undefined || another !== undefined) {
        return { ...drawn, teams: await cashOfTeams(pool, actor, every), status: 200 };
      }
      team = only.team.id;
      const before = every.filter((each) => !isOpen(each));
      if (before.length > 0) teams = await cashOfTeams(pool, actor, before);
    }
    const money = await loadLeaderMoney(pool, actor, team);
    return { ...drawn, money, teams, status: asked.refusal?.status ?? 200 };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page: asked.page });
    return refusal.kind === 'refused' && refusal.code === 'not_found'
      ? { ...drawn, refusal: undefined, money: 'missing', status: 404 }
      : { ...drawn, refusal, status: refusal.status };
  }
}

/**
 * Where the money of `team` stands for the reader: Money itself for whoever leads that one team, the team's own address
 * for whoever leads several. Whoever works in the office has the season's money at those two, and reads the cash of a team
 * of their own where it was, at the first of the old addresses when it is their only one.
 */
export async function leaderHome(locals: App.Locals, actor: Actor, team: string): Promise<string> {
  const leads = (await portalPerson(locals))?.leads ?? [];
  const only = leads.length === 1 && leads[0] === team;
  if (opensPanel(actor)) return only ? PORTAL_MONEY_PATH : teamMoneyPath(team);
  return only ? MONEY_PATH : moneyTeamPath(team);
}

/** The way back from a page of one expense: Money by its name, or the team by its own where there are several. */
export async function leaderBack(
  { locals, url }: Pick<AstroGlobal, 'locals' | 'url'>,
  actor: Actor,
  team: MoneyTeam,
  t: Translate,
): Promise<{ label: string; href: string }> {
  const home = await leaderHome(locals, actor, team.id);
  return {
    label: home === MONEY_PATH ? t('portal.place.money') : team.name,
    href: withQuery(home, url),
  };
}
