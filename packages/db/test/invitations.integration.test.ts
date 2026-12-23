import { createHash, randomUUID } from 'node:crypto';

import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import {
  acceptInvitation,
  createInvitation,
  InvitationError,
  listOpenInvitations,
  readInvitation,
  resendInvitation,
  type ResentInvitation,
  revokeInvitation,
} from '../src/invitations.ts';
import { createPool, withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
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
  const ADDRESS = 'someone@example.org';
  /** The invitation's own address, typed on its page. */
  const BY = { typed: ADDRESS };
  const invite = async (by: Actor, role = 'coordinator'): Promise<{ id: string; token: string }> =>
    createInvitation(world.pool, by, {
      role,
      scope: { type: 'season', id: world.season },
      address: ADDRESS,
    });

  beforeAll(async () => {
    world = await createWorld();
  }, 120_000);
  afterAll(async () => {
    await world.close();
  }, 60_000);

  test('gives the role once, to whoever accepts it by its address, as the person who invited', async () => {
    const { id, token } = await invite(await actorOf(world, world.ana));
    const eli = await actorOf(world, await addPerson(world, 'Eli'));
    const read = await readInvitation(world.pool, token);
    expect(read).toMatchObject({ id, inviter: 'Ana', role: 'coordinator' });
    expect(read.place).toHaveProperty('en');
    expect([read.sentTo(' Someone@Example.org'), read.sentTo('other@example.org')]).toEqual([
      true,
      false,
    ]);
    const granted = await acceptInvitation(world.pool, eli, token, BY);
    expect(granted.active).toBe(true);
    expect(
      await admin('select person_id, role, granted_by, active from role_assignment where id = $1', [
        granted.id,
      ]),
    ).toEqual([
      { person_id: eli.person, role: 'coordinator', granted_by: world.ana, active: true },
    ]);
    const other = await actorOf(world, await addPerson(world, 'Noa'));
    expect(await reasonOf(acceptInvitation(world.pool, other, token, BY))).toBe('closed');
    expect(
      await admin('select 1 from role_assignment where person_id = $1', [other.person]),
    ).toEqual([]);
  });

  test('waits for the second factor of the person who accepts', async () => {
    const { token } = await invite(await actorOf(world, world.ana));
    const person = await addPerson(world, 'Ida');
    const ida = await actorOf(world, person, false);
    expect((await acceptInvitation(world.pool, ida, token, BY)).active).toBe(false);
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
    expect(await reasonOf(acceptInvitation(world.pool, eva, revoked.token, BY))).toBe('closed');
    const late = await invite(ana);
    await admin(
      "update role_invitation set created_at = now() - interval '8 days', expires_at = now() - interval '1 day' where id = $1",
      [late.id],
    );
    expect(await reasonOf(acceptInvitation(world.pool, eva, late.token, BY))).toBe('closed');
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
    expect(await reasonOf(acceptInvitation(world.pool, leo, token, BY))).not.toBe('not refused');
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
      pair.map((who) => acceptInvitation(world.pool, who, token, BY)),
    );
    expect(ends.filter((end) => end.status === 'fulfilled')).toHaveLength(1);
  });

  // docs/hardening.md, review H6, P1-S5.1: the address is compared inside the acceptance, not only by the
  // page, so a caller that leaves the page's check out grants nothing.
  test('grants nothing by an address that is not the invitation, and stays open for the right one', async () => {
    const { id, token } = await invite(await actorOf(world, world.ana));
    const kai = await actorOf(world, await addPerson(world, 'Kai'));
    expect(
      await reasonOf(acceptInvitation(world.pool, kai, token, { verified: 'kai@example.org' })),
    ).toBe('elsewhere');
    expect(
      await reasonOf(acceptInvitation(world.pool, kai, token, { typed: 'kai@example.org' })),
    ).toBe('address');
    expect(await admin('select 1 from role_assignment where person_id = $1', [kai.person])).toEqual(
      [],
    );
    expect(await admin('select accepted_at from role_invitation where id = $1', [id])).toEqual([
      { accepted_at: null },
    ]);
    const granted = await acceptInvitation(world.pool, kai, token, {
      verified: ' Someone@Example.org ',
    });
    expect(granted.active).toBe(true);
  });

  // docs/hardening.md, review H6, P1-S5.4: the definer function reads a C2 table, and answers only under the
  // named context of the link's page.
  test('open_role_invitation gives no row outside the context role-invitation', async () => {
    const { id, token } = await invite(await actorOf(world, world.ana));
    const hash = createHash('sha256').update(token, 'ascii').digest();
    const read = async (client: pg.PoolClient): Promise<string[]> =>
      (
        await client.query<{ id: string }>('select id::text as id from open_role_invitation($1)', [
          hash,
        ])
      ).rows.map((row) => row.id);
    const ids = async (context?: Parameters<typeof withContext>[1]): Promise<string[]> => {
      const client = await world.pool.connect();
      try {
        return context === undefined
          ? await read(client)
          : await withContext(client, context, read);
      } finally {
        client.release();
      }
    };
    expect(await ids()).toEqual([]);
    expect(await ids({ system: 'calendar-feed' })).toEqual([]);
    expect(
      await ids({
        actor: {
          person: world.ana,
          permissions: ['roles.assign'],
          regions: [],
          seasons: [],
          teams: [],
        },
      }),
    ).toEqual([]);
    expect(await ids({ system: 'role-invitation' })).toEqual([id]);
  });

  // docs/hardening.md, review H6, P1-S5.2: a claim by an address typed on an invitation's page links no
  // imported person; the provider's verified address still does.
  test('a claim by a typed address keeps the imported person apart and records the address for its own', async () => {
    const imported = async (givenName: string, email: string): Promise<string> =>
      withClient(world.database.urls.admin, async (client) => {
        const made = await client.query<{ id: string }>(
          `insert into person (given_name, family_name, source) values ($1, 'Example', 'imported')
           returning id::text as id`,
          [givenName],
        );
        const person = made.rows[0]?.id ?? '';
        await client.query('insert into person_contact (person_id, email) values ($1, $2)', [
          person,
          email,
        ]);
        return person;
      });
    const claim = async (sub: string, email: string, byLink?: boolean): Promise<string> => {
      const values: unknown[] = [sub, email, 'Lia', 'Example', 'en'];
      if (byLink !== undefined) values.push(byLink);
      const placeholders = values.map((_, index) => `$${String(index + 1)}`).join(', ');
      const result = await world.pool.query<{ id: string }>(
        `select claim_person(${placeholders})::text as id`,
        values,
      );
      return result.rows[0]?.id ?? '';
    };
    const alumna = await imported('Lia', 'lia.typed.h6@example.org');
    const byLink = await claim('sub-typed-lia-0001', 'lia.typed.h6@example.org', true);
    expect(byLink).not.toBe(alumna);
    expect(
      await admin(
        `select p.source, p.account_sub, c.email, c.verified_at is not null as verified
           from person p join person_contact c on c.person_id = p.id where p.id = $1`,
        [byLink],
      ),
    ).toEqual([
      {
        source: 'self',
        account_sub: 'sub-typed-lia-0001',
        email: 'lia.typed.h6@example.org',
        verified: true,
      },
    ]);
    expect(await admin('select account_sub from person where id = $1', [alumna])).toEqual([
      { account_sub: null },
    ]);
    // The control: an address the provider verified, five arguments as every other caller sends, links the
    // imported person as before.
    const other = await imported('Ion', 'ion.provider.h6@example.org');
    expect(await claim('sub-provider-ion-0002', 'ion.provider.h6@example.org')).toBe(other);
  });
});

// The list of open invitations, the cancel and the resend (migrations/0074_invitation_resend.sql). Every
// address is invented; the key of `address_mark` is one of this file.
describe('the open invitations: listed, cancelled and sent again', () => {
  let world: World;
  const KEY = new Uint8Array(32).fill(7);
  const ADDRESS = 'invited.example@example.org';
  const admin = async (text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> =>
    withClient(world.database.urls.admin, async (client) => {
      const result = await client.query<Record<string, unknown>>(text, values);
      return result.rows;
    });
  const invite = async (
    by: Actor,
    options: { role?: string; season?: string; address?: string; keyed?: boolean } = {},
  ): Promise<{ id: string; token: string }> =>
    createInvitation(world.pool, by, {
      role: options.role ?? 'coordinator',
      scope: { type: 'season', id: options.season ?? world.season },
      address: options.address ?? ADDRESS,
      reason: 'Example: the resend test',
      ...(options.keyed === false ? {} : { addressKey: KEY }),
    });
  /** Moves the making of an invitation `minutes` back, its time to run moved with it. */
  const age = async (id: string, minutes: number): Promise<void> => {
    await admin(
      `update role_invitation
          set created_at = created_at - make_interval(mins => $2),
              expires_at = expires_at - make_interval(mins => $2)
        where id = $1`,
      [id, minutes],
    );
  };
  const queued: ResentInvitation[] = [];
  const queue = (_client: unknown, made: ResentInvitation): Promise<void> => {
    queued.push(made);
    return Promise.resolve();
  };
  const resend = (by: Actor, id: string, address = ADDRESS): Promise<ResentInvitation> =>
    resendInvitation(world.pool, by, { id, address, addressKey: KEY }, queue);
  const openIds = async (by: Actor, filter: { season?: string } = {}): Promise<string[]> =>
    (await listOpenInvitations(world.pool, by, filter)).map((view) => view.id);

  beforeAll(async () => {
    world = await createWorld();
  }, 120_000);
  afterAll(async () => {
    await world.close();
  }, 60_000);

  test('are listed to a granter within reach only, without the ended, the accepted and the expired', async () => {
    const ana = await actorOf(world, world.ana);
    const open = await invite(ana);
    const other = await invite(ana, { season: world.seasonB });
    const revoked = await invite(ana);
    await revokeInvitation(world.pool, ana, revoked.id);
    const accepted = await invite(ana);
    await acceptInvitation(
      world.pool,
      await actorOf(world, await addPerson(world, 'Ari')),
      accepted.token,
      { typed: ADDRESS },
    );
    const expired = await invite(ana);
    await admin(
      "update role_invitation set created_at = now() - interval '8 days', expires_at = now() - interval '1 day' where id = $1",
      [expired.id],
    );

    const listed = await listOpenInvitations(world.pool, ana);
    expect(listed.map((view) => view.id).sort()).toEqual([open.id, other.id].sort());
    const view = listed.find((each) => each.id === open.id);
    expect(view).toMatchObject({
      masked: 'i…@example.org',
      role: 'coordinator',
      scope: { type: 'season', id: world.season },
      endsAt: null,
      invitedBy: world.ana,
      inviterGivenName: 'Ana',
    });
    expect(JSON.stringify(listed)).not.toContain('invited.example');
    expect(await openIds(ana, { season: world.seasonB })).toEqual([other.id]);
    // The Coordinator of the first season reads that season's, not the other's.
    expect(await openIds(await actorOf(world, world.sam))).toEqual([open.id]);
    // A person without the right to grant reads none.
    expect(await openIds(await actorOf(world, await addPerson(world, 'Ivo')))).toEqual([]);
  });

  test('a cancel by someone who may not grant the role there is refused, and the link stays open', async () => {
    const ana = await actorOf(world, world.ana);
    const { id, token } = await invite(ana);
    const plain = await actorOf(world, await addPerson(world, 'Oto'));
    expect(await reasonOf(revokeInvitation(world.pool, plain, id))).toBe('closed');
    // Sam coordinates the season and reads its invitations, but grants no Coordinator.
    const sam = await actorOf(world, world.sam);
    expect(await reasonOf(revokeInvitation(world.pool, sam, id))).toBe('not-in-table');
    expect((await readInvitation(world.pool, token)).id).toBe(id);
    // A Treasurer of the season, which he grants, he cancels.
    const treasurer = await invite(ana, { role: 'treasurer' });
    await revokeInvitation(world.pool, sam, treasurer.id);
    expect(await reasonOf(readInvitation(world.pool, treasurer.token))).toBe('closed');
  });

  test('a resend to another address is refused, and says nothing of the kept one', async () => {
    const ana = await actorOf(world, world.ana);
    const { id, token } = await invite(ana);
    await age(id, 10);
    const refused = await resend(ana, id, 'someone.else@example.org').catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(InvitationError);
    expect((refused as InvitationError).reason).toBe('address');
    expect((refused as Error).message).not.toContain('invited.example');
    expect((await readInvitation(world.pool, token)).id).toBe(id);
    // One made without the key has no mark, and is refused alike.
    const unkeyed = await invite(ana, { keyed: false });
    await age(unkeyed.id, 10);
    expect(await reasonOf(resend(ana, unkeyed.id))).toBe('address');
  });

  test('a resend within five minutes of the making is refused, and sends nothing', async () => {
    const ana = await actorOf(world, world.ana);
    const { id, token } = await invite(ana);
    await age(id, 4);
    const before = queued.length;
    expect(await reasonOf(resend(ana, id))).toBe('soon');
    expect(queued.length).toBe(before);
    expect((await readInvitation(world.pool, token)).id).toBe(id);
  });

  test('a resend ends the old link and makes one, of the same role, place, last day and reason, usable once', async () => {
    const ana = await actorOf(world, world.ana);
    const endsAt = new Date(Date.now() + 40 * 86_400_000);
    const old = await createInvitation(world.pool, ana, {
      role: 'coordinator',
      scope: { type: 'season', id: world.season },
      address: ADDRESS,
      endsAt,
      reason: 'Example: the resend test',
      addressKey: KEY,
    });
    await age(old.id, 10);
    const before = queued.length;
    const made = await resend(ana, old.id, ` ${ADDRESS.toUpperCase()} `);
    expect(queued.slice(before)).toEqual([made]);
    expect(made.token).not.toBe(old.token);
    const [row] = await admin(
      `select n.role, n.scope_type, n.season_id::text as season_id, n.ends_at, n.reason, n.masked,
              n.resent_from::text as resent_from, n.expires_at - n.created_at = interval '7 days' as week,
              o.revoked_by::text as revoked_by
         from role_invitation n join role_invitation o on o.id = n.resent_from where n.id = $1`,
      [made.id],
    );
    expect(row).toEqual({
      role: 'coordinator',
      scope_type: 'season',
      season_id: world.season,
      ends_at: endsAt,
      reason: 'Example: the resend test',
      masked: 'i…@example.org',
      resent_from: old.id,
      week: true,
      revoked_by: world.ana,
    });
    const eli = await actorOf(world, await addPerson(world, 'Emi'));
    expect(await reasonOf(acceptInvitation(world.pool, eli, old.token, { typed: ADDRESS }))).toBe(
      'closed',
    );
    expect(await reasonOf(readInvitation(world.pool, old.token))).toBe('closed');
    expect((await readInvitation(world.pool, made.token)).sentTo(ADDRESS)).toBe(true);
    expect((await acceptInvitation(world.pool, eli, made.token, { typed: ADDRESS })).active).toBe(
      true,
    );
    const other = await actorOf(world, await addPerson(world, 'Ugo'));
    expect(
      await reasonOf(acceptInvitation(world.pool, other, made.token, { typed: ADDRESS })),
    ).toBe('closed');
    expect(
      await admin('select action from audit_event where entity_id = $1 order by id', [old.id]),
    ).toEqual([{ action: 'role_invitation.create' }, { action: 'role_invitation.resend' }]);
  });

  test('a button pressed twice sends one message: the second press is told it came too soon', async () => {
    const ana = await actorOf(world, world.ana);
    const { id } = await invite(ana);
    await age(id, 10);
    const before = queued.length;
    const ends = await Promise.allSettled([resend(ana, id), resend(ana, id)]);
    expect(ends.filter((end) => end.status === 'fulfilled')).toHaveLength(1);
    const [refused] = ends.filter((end) => end.status === 'rejected');
    expect((refused?.reason as InvitationError).reason).toBe('soon');
    expect(queued.length - before).toBe(1);
    // And a press later on the same row, which the first ended, is told the same while it is recent.
    expect(await reasonOf(resend(ana, id))).toBe('soon');
    expect(
      await admin('select count(*)::int as n from role_invitation where resent_from = $1', [id]),
    ).toEqual([{ n: 1 }]);
  });

  // docs/hardening.md, review H6, P1-S5.3: the right to grant is asked before the address is compared, so a
  // reader who may not grant the role learns nothing of the address from the answer.
  test('a resend by a reader who may not grant the role gets one answer for the right and a wrong address', async () => {
    const ana = await actorOf(world, world.ana);
    const { id } = await invite(ana);
    await age(id, 10);
    // Sam coordinates the season and reads its invitations, but grants no Coordinator.
    const sam = await actorOf(world, world.sam);
    const right = await reasonOf(resend(sam, id, ADDRESS));
    const wrong = await reasonOf(resend(sam, id, 'guessed.example@example.org'));
    expect([right, wrong]).toEqual(['not-in-table', 'not-in-table']);
    // Within five minutes of the making, too: the answer is the grant's, not `soon`.
    const fresh = await invite(ana);
    expect(await reasonOf(resend(sam, fresh.id, ADDRESS))).toBe('not-in-table');
    expect(
      await admin('select count(*)::int as n from role_invitation where resent_from = any ($1)', [
        [id, fresh.id],
      ]),
    ).toEqual([{ n: 0 }]);
  });

  test('a resend by someone who may no longer grant the role is refused, and changes nothing', async () => {
    const boss = await addPerson(world, 'Rea');
    await admin(
      "insert into role_assignment (person_id, role, scope_type) values ($1, 'system_admin', 'org')",
      [boss],
    );
    const { id, token } = await invite(await actorOf(world, boss));
    await age(id, 10);
    const bossActor = await actorOf(world, boss);
    await admin('update role_assignment set revoked_at = now() where person_id = $1', [boss]);
    expect(await reasonOf(resend(bossActor, id))).not.toBe('not refused');
    expect(
      await admin('select count(*)::int as n from role_invitation where resent_from = $1', [id]),
    ).toEqual([{ n: 0 }]);
    expect((await readInvitation(world.pool, token)).id).toBe(id);
  });

  test('a message that cannot be queued undoes the resend', async () => {
    const ana = await actorOf(world, world.ana);
    const { id, token } = await invite(ana);
    await age(id, 10);
    await expect(
      resendInvitation(world.pool, ana, { id, address: ADDRESS, addressKey: KEY }, () =>
        Promise.reject(new Error('the outbox refused')),
      ),
    ).rejects.toThrow('the outbox refused');
    expect((await readInvitation(world.pool, token)).id).toBe(id);
    expect(
      await admin('select count(*)::int as n from role_invitation where resent_from = $1', [id]),
    ).toEqual([{ n: 0 }]);
  });

  test("a person's export of their invitations holds no mark of the address", async () => {
    const ana = await actorOf(world, world.ana);
    const { id } = await invite(ana);
    const rows = await admin(
      "select item from lifecycle_rows($1) where entity = 'role_invitation' and item ->> 'id' = $2",
      [world.ana, id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.['item']).not.toHaveProperty('address_mark');
    expect(rows[0]?.['item']).toHaveProperty('masked', 'i…@example.org');
  });
});
