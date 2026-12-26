/**
 * Moving people between the teams of a season (0093_team_places.sql; src/teams/move.ts) when two requests come at once,
 * when somebody leaves the season in the same moment, by the older post of the board, and after an erasure: what is kept
 * of a move for its Undo goes with the application it is about. The requests run on connections of their own and are
 * committed; names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { type MoveItem, movePeople, readMove, undoPeople } from '../src/teams/move.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let season: string;
let hill: string;
let riverside: string;
let actor: string;
let other: string;
/** Accepted adults in no team, each used by one test. */
let free: string[] = [];

/** A context as `withContext` writes it: a person under a permission for the season, a person alone, or a job. */
async function become(
  client: pg.Client,
  who: { person?: string; permission?: string; system?: string },
): Promise<void> {
  await client.query(`set local role ${who.system === undefined ? 'app_rw' : 'worker_rw'}`);
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', '', true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      who.person ?? '',
      who.system ?? '',
      who.permission ?? '',
      who.permission === undefined ? '' : season,
    ],
  );
}

/** A request of its own: one connection, one transaction, committed unless it fails. */
async function request<T>(
  who: Parameters<typeof become>[1],
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await become(client, who);
      const done = await work(client);
      await client.query('commit');
      return done;
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  });
}

const manager = (person = actor) => ({ person, permission: 'teams.manage' });

/** A move, with what became of each. */
const move = (
  items: readonly MoveItem[],
  team: string | null,
  person = actor,
): Promise<{ act: string; people: Record<string, string> }> =>
  request(manager(person), async (client) => {
    const act = await movePeople(client, { season, team, items });
    const read = await readMove(client, act);
    return {
      act,
      people: Object.fromEntries((read?.people ?? []).map((each) => [each.person, each.outcome])),
    };
  });

async function adminRows<R>(text: string, values: unknown[] = []): Promise<R[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as R[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

const teamsOf = async (person: string): Promise<string[]> =>
  (
    await adminRows<{ team: string }>(
      'select team_id::text as team from team_member where season_id = $1 and person_id = $2',
      [season, person],
    )
  ).map((row) => row.team);

const kept = (person: string): Promise<number> =>
  adminValue<number>(
    'select count(*)::integer as value from team_act_person where person_id = $1',
    [person],
  );

function person(index: number): string {
  const found = free[index];
  if (found === undefined) throw new Error('The seed gives too few accepted adults in no team');
  return found;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  const teamNamed = (name: string): Promise<string> =>
    adminValue<string>(`select id::text as value from team where season_id = $1 and name = $2`, [
      season,
      name,
    ]);
  hill = await teamNamed('Example Hill');
  riverside = await teamNamed('Example Riverside');
  free = await adminValue<string[]>(
    `select array_agg(a.person_id::text order by a.person_id) as value from application a
      where a.season_id = $1 and a.status = 'accepted' and not a.minor
        and not exists (select from team_member m where m.season_id = a.season_id and m.person_id = a.person_id)`,
    [season],
  );
  const added = `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
                 returning id::text as value`;
  actor = await adminValue<string>(added, ['Ilie']);
  other = await adminValue<string>(added, ['Ana']);
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('two requests at once', () => {
  test('two of the office place one person: one is in, and the other is told', async () => {
    const items = [{ person: person(0), seen: null }];
    const both = await Promise.all([move(items, hill), move(items, riverside, other)]);
    expect(both.map((each) => each.people[person(0)]).sort()).toEqual(['changed', 'moved']);
    expect(await teamsOf(person(0))).toHaveLength(1);
  });

  test('the same press sent twice is one move, with one Undo for both answers', async () => {
    const items = [{ person: person(1), seen: null }];
    const [first, second] = await Promise.all([move(items, hill), move(items, hill)]);
    expect(second).toEqual(first);
    expect(first.people).toEqual({ [person(1)]: 'moved' });
    expect(await teamsOf(person(1))).toEqual([hill]);
    // Another hand that wanted the same finds them there; it has nothing of its own to take back.
    expect((await move(items, hill, other)).people).toEqual({ [person(1)]: 'same' });
    // Moved to another team in between, the first press is a move of its own again.
    await move([{ person: person(1) }], riverside);
    const again = await move([{ person: person(1), seen: riverside }], hill);
    expect(again.act).not.toBe(first.act);
    expect(again.people).toEqual({ [person(1)]: 'moved' });
  });

  test('two moves of the same people in another order wait for each other', async () => {
    const people = [person(0), person(1)];
    await Promise.all([
      move(
        people.map((each) => ({ person: each })),
        hill,
      ),
      move(
        [...people].reverse().map((each) => ({ person: each })),
        riverside,
        other,
      ),
    ]);
    expect(await teamsOf(person(0))).toEqual(await teamsOf(person(1)));
  });

  test('whoever leaves the season while they are placed is in no team afterwards', async () => {
    const who = person(2);
    let left: (() => void) | undefined;
    const leaves = new Promise<void>((resolve) => (left = resolve));
    let held: (() => void) | undefined;
    const holds = new Promise<void>((resolve) => (held = resolve));
    const leaving = request({ person: who }, async (client) => {
      await client.query(
        `update application set status = 'withdrawn', withdrawn_at = now(), version = version + 1, updated_at = now()
          where season_id = $1 and person_id = $2`,
        [season, who],
      );
      held?.();
      await leaves;
    });
    await holds;
    const placing = move([{ person: who, seen: null }], hill);
    // Long enough for the placing to have come to the row the leaving holds.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    left?.();
    await leaving;
    expect((await placing).people[who]).toBe('candidate');
    expect(await teamsOf(who)).toEqual([]);
  });

  test('an Undo pressed twice at once is one Undo', async () => {
    const { act } = await move([{ person: person(3), seen: null }], hill);
    const undo = () => request(manager(), (client) => undoPeople(client, act));
    expect(await Promise.all([undo(), undo()])).toEqual(['undone', 'undone']);
    expect(await teamsOf(person(3))).toEqual([]);
  });
});

describe('what is kept of a move', () => {
  test('goes with whoever is erased, before the next move', async () => {
    const who = person(4);
    await move([{ person: who, seen: null }], hill);
    await move([{ person: who, seen: hill }], null);
    expect(await kept(who)).toBe(2);
    await adminRows('insert into erasure (person_id, decided_by) values ($1, $2)', [who, actor]);
    const erased = await request({ system: 'retention' }, async (client) =>
      (await client.query('select person::text as person from erasure_carry_out()')).rows.map(
        (row: { person: string }) => row.person,
      ),
    );
    expect(erased).toEqual([who]);
    expect(await kept(who)).toBe(0);
  });

  test('is of the people of the season alone: an id of anybody else names nobody', async () => {
    await expect(move([{ person: other }], hill)).rejects.toMatchObject({ code: 'not_found' });
    const { people } = await move([{ person: other }, { person: person(3), seen: null }], hill);
    expect(people).toEqual({ [person(3)]: 'moved' });
    expect(await kept(other)).toBe(0);
  });
});
