import { randomUUID } from 'node:crypto';

import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import {
  acceptInvitation,
  createInvitation,
  InvitationError,
  readInvitation,
  revokeInvitation,
} from '../src/invitations.ts';
import { createPool, withClient } from '../src/client.ts';
import { RoleError } from '../src/roles.ts';
import { SEED_ASSIGNMENTS, SEED_PEOPLE, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-02.md, acceptance tests 7 to 15 and the part of 21 that concerns granting, changing and
// revoking, with decision 12 (one lock). Written from the contract alone.

interface World {
  database: MigratedDatabase;
  pool: pg.Pool;
  ana: string;
  mara: string;
  dan: string;
  sam: string;
  season: string;
  seasonB: string;
  anaRow: string;
  maraRow: string;
  close(): Promise<void>;
}

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

function seededAssignment(person: string): string {
  const found = SEED_ASSIGNMENTS.find((each) => each.personId === person);
  if (found === undefined) throw new Error('The seed has no assignment for the person');
  return found.id;
}

/** A database of its own with the seed and a second season. */
async function createWorld(): Promise<World> {
  const database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const seasonB = randomUUID();
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into season (id, slug, name, time_zone) values ($1, 'autumn-camps-2027', $2::jsonb, 'Europe/Madrid')`,
      [seasonB, JSON.stringify({ en: 'Autumn Camps 2027' })],
    );
  });
  const pool = createPool(database.urls.app, 4);
  pool.on('error', () => undefined);
  return {
    database,
    pool,
    ana: seeded('Ana'),
    mara: seeded('Mara'),
    dan: seeded('Dan'),
    sam: seeded('Sam'),
    season: SEED_SEASONS[0]?.id ?? '',
    seasonB,
    anaRow: seededAssignment(seeded('Ana')),
    maraRow: seededAssignment(seeded('Mara')),
    close: async () => {
      await pool.end();
      await database.drop();
    },
  };
}

async function actorOf(world: World, person: string, secondFactor = true): Promise<Actor> {
  const actor = await loadActor(world.pool, person, { secondFactor });
  if (actor === undefined) throw new Error('The test relies on a person who exists');
  return actor;
}

async function addPerson(world: World, givenName: string): Promise<string> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff') returning id`,
      [givenName],
    );
    return result.rows[0]?.id ?? '';
  });
}

/** The reason an invitation or a grant was refused with. */
async function reasonOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof InvitationError || error instanceof RoleError) return error.reason;
    throw error;
  }
  return 'not refused';
}

describe('an invitation to a role', () => {
  let world: World;
  const admin = async (text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> =>
    withClient(world.database.urls.admin, async (client) => {
      const result = await client.query<Record<string, unknown>>(text, values);
      return result.rows;
    });
  const invite = async (by: Actor, role = 'coordinator'): Promise<{ id: string; token: string }> =>
    createInvitation(world.pool, by, {
      role,
      scope: { type: 'season', id: world.season },
      address: 'someone@example.org',
    });

  beforeAll(async () => {
    world = await createWorld();
  }, 120_000);
  afterAll(async () => {
    await world.close();
  }, 60_000);

  test('gives the role once, to whoever accepts it, as the person who invited', async () => {
    const { id, token } = await invite(await actorOf(world, world.ana));
    const eli = await actorOf(world, await addPerson(world, 'Eli'));
    const read = await readInvitation(world.pool, token);
    expect(read).toMatchObject({ id, inviter: 'Ana', role: 'coordinator' });
    expect(read.place).toHaveProperty('en');
    expect([read.sentTo(' Someone@Example.org'), read.sentTo('other@example.org')]).toEqual([
      true,
      false,
    ]);
    const granted = await acceptInvitation(world.pool, eli, token);
    expect(granted.active).toBe(true);
    expect(
      await admin('select person_id, role, granted_by, active from role_assignment where id = $1', [
        granted.id,
      ]),
    ).toEqual([
      { person_id: eli.person, role: 'coordinator', granted_by: world.ana, active: true },
    ]);
    const other = await actorOf(world, await addPerson(world, 'Noa'));
    expect(await reasonOf(acceptInvitation(world.pool, other, token))).toBe('closed');
    expect(
      await admin('select 1 from role_assignment where person_id = $1', [other.person]),
    ).toEqual([]);
  });

  test('waits for the second factor of the person who accepts', async () => {
    const { token } = await invite(await actorOf(world, world.ana));
    const person = await addPerson(world, 'Ida');
    const ida = await actorOf(world, person, false);
    expect((await acceptInvitation(world.pool, ida, token)).active).toBe(false);
  });

  test('keeps neither the token nor the address', async () => {
    const { id, token } = await invite(await actorOf(world, world.ana));
    const [row] = await admin(
      'select to_jsonb(i)::text as text, masked from role_invitation i where id = $1',
      [id],
    );
    expect(row?.['masked']).toBe('s…@example.org');
    expect(String(row?.['text'])).not.toContain(token);
    expect(String(row?.['text'])).not.toContain('someone');
  });

  test('is closed once revoked, once past its time, and for an unknown token', async () => {
    const ana = await actorOf(world, world.ana);
    const eva = await actorOf(world, await addPerson(world, 'Eva'));
    const revoked = await invite(ana);
    await revokeInvitation(world.pool, ana, revoked.id);
    expect(await reasonOf(acceptInvitation(world.pool, eva, revoked.token))).toBe('closed');
    const late = await invite(ana);
    await admin(
      "update role_invitation set created_at = now() - interval '8 days', expires_at = now() - interval '1 day' where id = $1",
      [late.id],
    );
    expect(await reasonOf(acceptInvitation(world.pool, eva, late.token))).toBe('closed');
    expect(await reasonOf(readInvitation(world.pool, late.token))).toBe('closed');
    expect(await reasonOf(readInvitation(world.pool, 'A'.repeat(43)))).toBe('closed');
    expect(await reasonOf(readInvitation(world.pool, 'short'))).toBe('closed');
  });

  test('lets nobody in once the one who invited may no longer grant, and stays open', async () => {
    const boss = await addPerson(world, 'Uma');
    await admin(
      "insert into role_assignment (person_id, role, scope_type) values ($1, 'system_admin', 'org')",
      [boss],
    );
    const { id, token } = await invite(await actorOf(world, boss));
    await admin('update role_assignment set revoked_at = now() where person_id = $1', [boss]);
    const leo = await actorOf(world, await addPerson(world, 'Leo'));
    expect(await reasonOf(acceptInvitation(world.pool, leo, token))).not.toBe('not refused');
    expect(await admin('select 1 from role_assignment where person_id = $1', [leo.person])).toEqual(
      [],
    );
    expect(await admin('select accepted_at from role_invitation where id = $1', [id])).toEqual([
      { accepted_at: null },
    ]);
  });

  test('is refused to a person who may not grant the role', async () => {
    const plain = await actorOf(world, await addPerson(world, 'Max'));
    const before = await admin('select count(*)::int as n from role_invitation');
    await expect(invite(plain)).rejects.toThrow();
    expect(await admin('select count(*)::int as n from role_invitation')).toEqual(before);
  });

  test('is refused to a granter of the season for a role their own may not grant', async () => {
    const mara = await actorOf(world, world.mara);
    expect(await reasonOf(invite(mara, 'missionary'))).not.toBe('person');
    const before = await admin('select count(*)::int as n from role_invitation');
    expect(await reasonOf(invite(mara, 'director'))).not.toBe('not refused');
    expect(await admin('select count(*)::int as n from role_invitation')).toEqual(before);
  });

  test('two people who open one link at the same moment: one gets the role', async () => {
    const { token } = await invite(await actorOf(world, world.ana));
    const pair = await Promise.all(
      ['Bea', 'Teo'].map(async (name) => actorOf(world, await addPerson(world, name))),
    );
    const ends = await Promise.allSettled(
      pair.map((who) => acceptInvitation(world.pool, who, token)),
    );
    expect(ends.filter((end) => end.status === 'fulfilled')).toHaveLength(1);
  });
});
