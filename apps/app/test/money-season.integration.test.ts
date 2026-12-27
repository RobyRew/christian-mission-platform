/**
 * The season's money and a team's as their pages read them from the seeded database as `app_rw` (docs/slices/P1-23.md,
 * section 4; src/components/finance/{screen,season}.ts): whom the database gives which team, a treasurer who holds no
 * `teams.read` included, what each may do with it, and one bar whose parts are the whole budget.
 */
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { SEED_RECONCILIATIONS } from '../../../packages/db/src/seed/finance.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performReconciliationAction } from '../src/components/finance/closing/actions.ts';
import { budgetParts, seasonSpending } from '../src/components/finance/overview.ts';
import {
  type MoneyDrawn,
  plansInMoney,
  readPlanScreen,
  readSeasonScreen,
  readTeamScreen,
} from '../src/components/finance/screen.ts';
import type { SeasonMoney, TeamMoney } from '../src/components/finance/season.ts';
import { standInFor } from './support/expenses-world.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';

let database: MigratedDatabase;
let pool: pg.Pool;
/** Who sees the whole season, who holds its money alone, and who leads one of its teams. */
let ana: Actor;
let treasurer: Actor;
let nadia: Actor;
let teams: string[];
let north: string;

const askedBy = (actor: Actor, address: string) => ({
  pool,
  actor,
  url: new URL(address, 'https://app.example.org'),
  where: { requestId: 'example-request', page: 'example' },
});

async function seasonOf(actor: Actor): Promise<SeasonMoney> {
  const { money, refusal } = await readSeasonScreen(
    askedBy(actor, `/money?season=${SEASON}`),
    undefined,
  );
  if (money === undefined) throw new Error(`Money was not read: ${JSON.stringify(refusal)}`);
  return money;
}

const teamScreen = (actor: Actor, team: string): Promise<MoneyDrawn> =>
  readTeamScreen(askedBy(actor, `/money/teams/${team}`), team);

async function teamOf(actor: Actor, team: string): Promise<TeamMoney> {
  const { team: read, status } = await teamScreen(actor, team);
  if (read === undefined || read === 'missing') throw new Error(`No team: ${String(status)}`);
  return read;
}

/** A persona of the harness as the person `person` of the seed, in the seed's season or in one of its teams. */
function heldBy(name: string, person: string, team?: string): Actor {
  const persona = PERSONAS.find((each) => each.name === name);
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return {
    ...actor,
    person,
    assignments: actor.assignments.map((each) => ({
      ...each,
      scope:
        team === undefined
          ? { type: 'season' as const, id: SEASON }
          : { type: 'team' as const, id: team, season: SEASON },
    })),
  };
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  const named = (givenName: string): string =>
    SEED_PEOPLE.find((each) => each.givenName === givenName)?.id ?? '';
  const loaded = await loadActor(pool, named('Ana'), { secondFactor: true });
  if (loaded === undefined) throw new Error('The seed has not who the test asks for');
  ana = loaded;
  const rows = await withClient(
    database.urls.admin,
    async (client) =>
      (
        await client.query<{ id: string; leader: string | null }>(
          `select t.id::text as id,
                  (select m.person_id::text from team_member m
                    where m.team_id = t.id and m.function = 'leader'
                    order by m.person_id limit 1) as leader
             from team t where t.season_id = $1
            order by t.id`,
          [SEASON],
        )
      ).rows,
  );
  teams = rows.map((row) => row.id);
  const led = rows.find((row) => row.leader !== null);
  if (led === undefined || led.leader === null)
    throw new Error('The seed has no team with a leader');
  north = led.id;
  nadia = heldBy('team leader of team A', led.leader, north);
  treasurer = heldBy('treasurer of season A', named('Sam'));
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the season', () => {
  test('has every team for whoever reads its money, and only their own for a leader', async () => {
    const idsOf = async (actor: Actor): Promise<(string | undefined)[]> =>
      (await seasonOf(actor)).teams.map((part) => part.team?.id).sort();
    expect(await idsOf(ana)).toEqual(teams);
    expect(await idsOf(treasurer)).toEqual(teams);
    expect(await idsOf(nadia)).toEqual([north]);
  });

  test('is one bar: what was accepted, what waits, what the leaders carry and the rest are the budget', async () => {
    const money = await seasonOf(ana);
    const budget = money.budget.budget;
    if (budget === null) throw new Error('The seed has no budget');
    const spending = seasonSpending(
      [...money.teams, money.pot].map((part) => part.figures),
      budget.currency,
    );
    const parts = budgetParts(budget.totalMinor, spending, money.carried.minor);
    expect(parts.acceptedMinor + parts.reviewMinor + parts.carriedMinor + parts.restMinor).toBe(
      budget.totalMinor,
    );
  });

  test('lets each do what their role holds: the plan is no treasurer’s, and a leader decides nothing', async () => {
    expect((await seasonOf(ana)).ways.plan).toBe(true);
    expect((await seasonOf(treasurer)).ways).toMatchObject({ plan: false, cash: true });
    expect((await seasonOf(nadia)).ways).toMatchObject({
      plan: false,
      cash: false,
      review: false,
      close: false,
    });
    expect((await seasonOf(nadia)).queue).toEqual([]);
  });

  test('is the one its address names, by its id or its slug as in the frame', async () => {
    const [other] = (await seasonOf(ana)).seasons.filter((each) => each.id !== SEASON);
    if (other === undefined) throw new Error('The seed has one season');
    for (const asked of [other.id, other.slug]) {
      const { money } = await readSeasonScreen(askedBy(ana, `/money?season=${asked}`), undefined);
      expect(money?.season.id).toBe(other.id);
    }
  });
});

describe('the plan of whoever was handed `budgets.set` and sees no money', () => {
  const standIn = (): Actor => {
    const [held] = standInFor('coordinator', 'budgets.set').assignments;
    if (held === undefined) throw new Error('There is no stand-in to ask');
    return {
      person: treasurer.person,
      secondFactor: true,
      assignments: [{ ...held, scope: { type: 'season', id: SEASON } }],
    };
  };

  test('is read and saved by that permission, and stands at the address of its own', async () => {
    const asked = askedBy(standIn(), '/admin/money/budget');
    expect(await plansInMoney(asked, SEASON)).toBe(false);
    expect(await plansInMoney(askedBy(ana, '/admin/money/budget'), SEASON)).toBe(true);
    const { plan, status } = await readPlanScreen(asked, SEASON);
    expect([status, plan?.season.id, plan?.open]).toEqual([200, SEASON, true]);
    expect(plan?.teams.map((part) => part.team?.id).sort()).toEqual(teams);
    const whole = await seasonOf(ana);
    expect(plan?.budget.budget?.totalMinor).toBe(whole.budget.budget?.totalMinor);
    expect(plan?.budget.allocations).toEqual(whole.budget.allocations);
    // Nothing of what was spent is read, and nobody who leads a team is named.
    expect(plan?.spending).toEqual([]);
    expect(plan?.teams.flatMap((part) => part.leaders)).toEqual([]);
  });

  test('is of the seasons in their reach alone, whichever the address names', async () => {
    const [other] = (await seasonOf(ana)).seasons.filter((each) => each.id !== SEASON);
    const { plan } = await readPlanScreen(askedBy(standIn(), '/admin/money/budget'), other?.id);
    expect(plan?.season.id).toBe(SEASON);
    // Nor does a leader's own team, or the money of a season, give them a plan.
    expect((await readPlanScreen(askedBy(treasurer, '/admin/money/budget'), SEASON)).plan).toBe(
      undefined,
    );
  });
});

describe('a team', () => {
  test('is opened by a treasurer, who reads no teams elsewhere, with the cash and the expenses of it alone', async () => {
    const money = await teamOf(treasurer, north);
    expect(money.part.team.id).toBe(north);
    expect(new Set(money.cash.map((each) => each.team))).toEqual(new Set([north]));
    expect(new Set(money.expenses.map((each) => each.team))).toEqual(new Set([north]));
  });

  test('is opened by its leader, and another team is not there for them', async () => {
    expect((await teamOf(nadia, north)).part.team.id).toBe(north);
    const other = teams.find((each) => each !== north) ?? '';
    expect(await teamScreen(nadia, other)).toMatchObject({ team: 'missing', status: 404 });
  });

  test('nobody made is not there', async () => {
    const none = '5eed0009-0000-4000-8000-000000000099';
    expect(await teamScreen(ana, none)).toMatchObject({ team: 'missing', status: 404 });
  });

  test('whose sum is reviewed is closed with one of the people the sheet names, and keeps who and when', async () => {
    const riverside = SEED_RECONCILIATIONS[0]?.teamId ?? '';
    const before = await teamOf(ana, riverside);
    const [receiver] = before.receivers;
    const confirmed = before.part.ledger.reconciliation?.confirmedBy;
    if (receiver === undefined) throw new Error('Nobody receives cash in the seed');
    expect(before.canClose).toBe(true);
    // Whoever carried the cash is not offered as who received it.
    expect(before.receivers.map((each) => each.id)).not.toContain(confirmed);

    const post = (fields: Record<string, string>): Promise<string> =>
      performReconciliationAction(
        pool,
        ana,
        riverside,
        SEASON,
        new URLSearchParams({
          action: 'reconcile.close',
          expected: String(before.part.ledger.reconciliation?.version),
          ...fields,
        }),
      );
    await expect(post({ receivedBy: '', receivedOn: '' })).rejects.toMatchObject({
      code: 'invalid',
      fields: ['receivedBy', 'receivedOn'],
    });
    const receivedOn = before.cash.at(-1)?.handedOn ?? '';
    await post({ receivedBy: receiver.id, receivedOn });
    const after = await teamOf(ana, riverside);
    expect(after.part.ledger.reconciliation).toMatchObject({
      state: 'closed',
      cashReceivedBy: receiver.id,
      cashReceivedOn: receivedOn,
    });
    expect([after.canClose, after.canReturn, after.receivers]).toEqual([false, false, []]);
  });
});
