/**
 * The rules of P3-01 that live in the app (docs/hardening.md, "The rules their builders named", P3-01): the
 * target of the portal's team routes (apps/app/src/routes.ts), and the posts and the loader of the money pages
 * (apps/app/src/components/finance/actions.ts and load.ts), asked of the seeded database as `app_rw` for the
 * actors of the access harness moved onto the seed's season and teams. Names are invented.
 */
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performAdvanceAction, performNewExpense } from '../src/components/finance/actions.ts';
import { loadTeamExpense } from '../src/components/finance/load.ts';
import { teamTarget } from '../src/routes.ts';
import { asStaff } from '../src/staff.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let pool: pg.Pool;

let season: string;
let north: string;
let riverside: string;
let leader: string;
let riversideLeader: string;
let coordinator: string;
let treasurer: string;
let northExpense: string;
let riversideExpense: string;

async function value(text: string, values: unknown[] = []): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: string }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

/** The harness's actor of a persona, held in the seed's place instead of the harness's invented one. */
function actorAs(
  name: string,
  person: string,
  scope: Actor['assignments'][number]['scope'],
): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor ${name}`);
  return { ...actor, person, assignments: actor.assignments.map((each) => ({ ...each, scope })) };
}

const form = (fields: Record<string, string>): URLSearchParams => new URLSearchParams(fields);

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  season = await value(`select id::text as value from season where slug = 'summer-camps-2027'`);
  const team = (name: string): Promise<string> =>
    value(`select id::text as value from team where season_id = $1 and name = $2`, [season, name]);
  north = await team('Example Village North');
  riverside = await team('Example Riverside');
  const leaderOf = (id: string): Promise<string> =>
    value(
      `select person_id::text as value from team_member where team_id = $1 and function = 'leader'`,
      [id],
    );
  leader = await leaderOf(north);
  riversideLeader = await leaderOf(riverside);
  coordinator = await value(
    `select person_id::text as value from role_assignment
      where role = 'coordinator' and active and revoked_at is null and scope_type = 'season' limit 1`,
  );
  treasurer = await value(
    `select person_id::text as value from role_assignment
      where role = 'treasurer' and active and revoked_at is null limit 1`,
  );
  northExpense = await value(`select id::text as value from expense where team_id = $1 limit 1`, [
    north,
  ]);
  riversideExpense = await value(
    `select id::text as value from expense where team_id = $1 limit 1`,
    [riverside],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('teamTarget turns a non-id into no target', () => {
  test('an id names a team, anything else names none', () => {
    const target = teamTarget('team');
    expect(target({ team: north })).toEqual({ team: north });
    expect(target({ team: north.toUpperCase() })).toEqual({ team: north });
    for (const text of ['', 'north', '1', `${north}x`, '../etc', `${north}/`, '%00']) {
      expect(target({ team: text }), text).toBeUndefined();
    }
    expect(target({})).toBeUndefined();
    expect(target({ season: north })).toBeUndefined();
  });
});

describe("performAdvanceAction reads the recipient as '<team>:<leader>'", () => {
  const record = (recipient: string): Promise<string> =>
    asStaff(
      pool,
      actorAs('coordinator of season A', coordinator, { type: 'season', id: season }),
      'advances.record',
      (client) =>
        performAdvanceAction(
          client,
          form({
            action: 'advance.record',
            amount: '12,50',
            currency: 'EUR',
            handedOn: '2027-07-01',
            note: 'Example advance',
            recipient,
          }),
        ),
    );

  test('the team before the colon and its leader after it', async () => {
    expect(await record(`${north}:${leader}`)).toBe('advance.record');
    const row = await value(
      `select team_id::text || ':' || leader_id::text || ':' || amount_minor::text || ':' || currency as value
         from cash_advance where note = 'Example advance'`,
    );
    expect(row).toBe(`${north}:${leader}:1250:EUR`);
  });

  test('the leader before the colon, or no colon, is refused', async () => {
    await expect(record(`${leader}:${north}`)).rejects.toMatchObject({ code: 'not_found' });
    await expect(record(north)).rejects.toMatchObject({ code: 'invalid', fields: ['leader'] });
    await expect(record(`${north}:${riversideLeader}`)).rejects.toMatchObject({
      code: 'not_leader',
    });
  });
});

describe("performNewExpense takes the portal's team from the address, never from the form", () => {
  const expense = (team: string): URLSearchParams =>
    form({
      action: 'expense.draft',
      team,
      amount: '20',
      currency: 'MDL',
      spentOn: '2026-07-01',
      category: 'ca7e0000-0000-4000-8000-000000000001',
      merchant: 'Example Shop',
      document: 'invoice',
      paidFrom: 'own',
      note: '',
    });
  const enter = (
    where: { season: string | null; team?: string },
    fields: URLSearchParams,
  ): Promise<{ id: string }> =>
    asStaff(
      pool,
      actorAs('team leader of team A', leader, { type: 'team', id: north, season }),
      'expenses.enter',
      (client) => performNewExpense(client, where, fields),
    );
  const teamOf = (id: string): Promise<string> =>
    value(`select coalesce(team_id::text, 'pot') as value from expense where id = $1`, [id]);

  test('the address wins over the form, whatever the form names', async () => {
    for (const named of [riverside, 'pot', 'not-an-id']) {
      const { id } = await enter({ season: null, team: north }, expense(named));
      expect(await teamOf(id), named).toBe(north);
    }
  });

  test('without a team in the address the form names it', async () => {
    const { id } = await enter({ season: null }, expense(north));
    expect(await teamOf(id)).toBe(north);
    await expect(enter({ season: null }, expense('not-an-id'))).rejects.toMatchObject({
      code: 'invalid',
      fields: ['team'],
    });
  });
});

describe('a portal team page loads an expense of its own team only', () => {
  const leaderActor = (): Actor =>
    actorAs('team leader of team A', leader, { type: 'team', id: north, season });

  test("an expense of another team is not_found, one of the team's own is read", async () => {
    const own = await loadTeamExpense(pool, leaderActor(), north, northExpense);
    expect(own.expense.id).toBe(northExpense);
    expect(own.expense.team).toBe(north);
    await expect(
      loadTeamExpense(pool, leaderActor(), north, riversideExpense),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
    // Under the address of the other team the leader reaches nothing at all.
    await expect(
      loadTeamExpense(pool, leaderActor(), riverside, riversideExpense),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
  });
  test("an expense of another team is not_found for a reader of the whole season's money too", async () => {
    // The season's treasurer reads every team's expenses; the address still names one team.
    const reader = actorAs('treasurer of season A', treasurer, { type: 'season', id: season });
    const own = await loadTeamExpense(pool, reader, north, northExpense);
    expect(own.expense.id).toBe(northExpense);
    await expect(loadTeamExpense(pool, reader, north, riversideExpense)).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
