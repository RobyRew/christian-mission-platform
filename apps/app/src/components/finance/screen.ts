/**
 * What Money is drawn with at each of its addresses (docs/slices/P1-23.md, section 4), read in one place: the season's
 * money, the money of a team, and the three addresses that keep the posts and draw the same page again when one is
 * refused, with its status and what was typed. MoneyScreen.astro draws it.
 */
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import type { Values } from '../staff/form.ts';
import type { Where } from './expenses/load.ts';
import { MONEY_PATH } from './paths.ts';
import { loadReceipt, type WaitingReceipt } from './receipt.ts';
import { type Refusal, refusalOf } from './refusal.ts';
import { planHome } from './reach.ts';
import {
  loadPlan,
  loadSeasonMoney,
  loadTeamMoney,
  planSeason,
  type PlanMoney,
  type SeasonMoney,
  type TeamMoney,
} from './season.ts';

/** What takes the place of the table, or stands over it: the plan, or the question that closes the season. */
export type MoneyMode = 'plan' | 'close';

export interface MoneyDrawn {
  money: SeasonMoney | undefined;
  team?: TeamMoney | 'missing' | undefined;
  mode?: MoneyMode | undefined;
  receipt?: WaitingReceipt | undefined;
  refusal?: Refusal | undefined;
  posted?: Values | undefined;
  /** The status the page is answered with. */
  status: number;
}

/** Who asks, and where a failure is logged. */
export interface MoneyAsked {
  pool: pg.Pool;
  actor: Actor;
  url: URL;
  where: Where;
}

/** A refused post, which draws the page again. */
export interface RefusedPost {
  refusal: Refusal;
  posted: Values | undefined;
}

/** What the address asks for besides the table. */
export function modeOf(url: URL): MoneyMode | undefined {
  if (url.searchParams.get('edit') === 'plan') return 'plan';
  return url.searchParams.get('do') === 'close' ? 'close' : undefined;
}

/** Nothing could be read: the page says so, and nothing of a refused post is lost to a second failure. */
function failedWith(refusal: Refusal): MoneyDrawn {
  return { money: undefined, refusal, status: refusal.status };
}

/** The money of `season`, or of the season the address names. */
export async function readSeasonScreen(
  { pool, actor, url, where }: MoneyAsked,
  mode: MoneyMode | undefined,
  season: string | null = url.searchParams.get('season'),
  refused?: RefusedPost,
): Promise<MoneyDrawn> {
  if (refused?.refusal.kind === 'failed') return failedWith(refused.refusal);
  try {
    const money = await loadSeasonMoney(pool, actor, season);
    const plans = mode === 'plan' && money?.ways.plan === true;
    return {
      money,
      mode,
      receipt:
        money === undefined || plans
          ? undefined
          : await loadReceipt(pool, actor, money, url, where),
      ...refused,
      status: refused?.refusal.status ?? 200,
    };
  } catch (error) {
    return failedWith(refusalOf(error, where));
  }
}

/**
 * Whether the plan of the season `asked` names stands in Money for the actor (./reach.ts, `planHome`). Where no season
 * is theirs to plan, or that could not be read, it is the page of the plan alone that says so.
 */
export async function plansInMoney(
  { pool, actor, where }: MoneyAsked,
  asked: string | null,
): Promise<boolean> {
  try {
    const season = await planSeason(pool, actor, asked);
    return season !== undefined && planHome(actor, season) === MONEY_PATH;
  } catch (error) {
    refusalOf(error, where);
    return false;
  }
}

/** What the plan is drawn with for whoever sees no money of the season (./reach.ts, `planHome`). */
export interface PlanDrawn {
  plan: PlanMoney | undefined;
  refusal?: Refusal | undefined;
  posted?: Values | undefined;
  status: number;
}

/** The plan of `season`, or of the season the address names, by the permission that sets it. */
export async function readPlanScreen(
  { pool, actor, url, where }: MoneyAsked,
  season: string | null = url.searchParams.get('season'),
  refused?: RefusedPost,
): Promise<PlanDrawn> {
  const unread = (refusal: Refusal): PlanDrawn => ({
    plan: undefined,
    refusal,
    status: refusal.status,
  });
  if (refused?.refusal.kind === 'failed') return unread(refused.refusal);
  try {
    const plan = await loadPlan(pool, actor, season);
    return { plan, ...refused, status: refused?.refusal.status ?? 200 };
  } catch (error) {
    return unread(refusalOf(error, where));
  }
}

/** The money of the team `id` beside that of its season; 404 for a team out of reach. */
export async function readTeamScreen(
  { pool, actor, url, where }: MoneyAsked,
  id: string | undefined,
  refused?: RefusedPost,
): Promise<MoneyDrawn> {
  if (refused?.refusal.kind === 'failed') return failedWith(refused.refusal);
  try {
    const season = id === undefined ? undefined : await seasonOfTeam(pool, actor, id);
    const money = await loadSeasonMoney(pool, actor, season ?? url.searchParams.get('season'));
    const team =
      id === undefined || season === undefined || money === undefined
        ? undefined
        : await loadTeamMoney(pool, actor, money, id);
    if (team === undefined) return { money, team: 'missing', status: 404 };
    return { money, team, ...refused, status: refused?.refusal.status ?? 200 };
  } catch (error) {
    return failedWith(refusalOf(error, where));
  }
}

/**
 * The season of a team, by `team_season`: a reader of the money may hold no `teams.read`. Whether they reach the team's
 * money is what `loadTeamMoney` finds.
 */
async function seasonOfTeam(
  pool: pg.Pool,
  actor: Actor,
  team: string,
): Promise<string | undefined> {
  const { rows } = await asStaff(pool, actor, 'money.view', (client) =>
    client.query<{ season: string | null }>(`select team_season($1)::text as season`, [team]),
  );
  return rows[0]?.season ?? undefined;
}
