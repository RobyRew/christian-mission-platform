import { type Actor } from '@platform/core/access/authorize';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { activateWaiting, listAssignments, ROLE_ASSIGNMENT_LOCK } from '../src/roles.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-02.md, acceptance tests 16 and the part of 21 that concerns activating and listing, with
// decisions 7 and 12. Written from the contract alone.

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let pool: pg.Pool;
let season: string;
let ana: string;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = SEED_SEASONS[0]?.id ?? '';
  ana = seeded('Ana');
  pool = createPool(database.urls.app, 4);
  pool.on('error', () => undefined);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

interface Row {
  id: string;
  person_id: string;
  role: string;
  scope_type: string;
  season_id: string | null;
  starts_at: Date;
  ends_at: Date | null;
  granted_by: string | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  active: boolean;
  reason: string | null;
}

interface Audit {
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
  actor_person: string | null;
  actor_system: string | null;
}

async function admin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function addPerson(givenName: string): Promise<string> {
  return admin(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff') returning id`,
      [givenName],
    );
    return result.rows[0]?.id ?? '';
  });
}

async function addRow(
  person: string,
  role: string,
  options: {
    season?: boolean;
    active?: boolean;
    ended?: boolean;
    revoked?: boolean;
  } = {},
): Promise<string> {
  return admin(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, ends_at, revoked_at, active)
       values ($1, $2, $3, $4, now() - interval '3 days',
               case when $5 then now() - interval '1 day' end,
               case when $6 then now() - interval '1 hour' end, $7)
       returning id`,
      [
        person,
        role,
        options.season === true ? 'season' : 'org',
        options.season === true ? season : null,
        options.ended === true,
        options.revoked === true,
        options.active ?? true,
      ],
    );
    return result.rows[0]?.id ?? '';
  });
}

async function rowById(id: string): Promise<Row> {
  return admin(async (client) => {
    const result = await client.query<Row>('select * from role_assignment where id = $1', [id]);
    const row = result.rows[0];
    if (row === undefined) throw new Error('The row the test relies on is missing');
    return row;
  });
}

async function auditOf(id: string): Promise<Audit[]> {
  return admin(async (client) => {
    const result = await client.query<Audit>(
      `select action, entity, entity_id, fields, actor_person, actor_system
         from audit_event where entity = 'role_assignment' and entity_id = $1 order by id`,
      [id],
    );
    return result.rows;
  });
}

async function counts(): Promise<{ assignments: number; audit: number }> {
  return admin(async (client) => {
    const result = await client.query<{ assignments: string; audit: string }>(
      `select (select count(*) from role_assignment) as assignments, (select count(*) from audit_event) as audit`,
    );
    return {
      assignments: Number(result.rows[0]?.assignments),
      audit: Number(result.rows[0]?.audit),
    };
  });
}

/** A person with two waiting staff rows and one of every other kind. */
interface Case {
  person: string;
  waiting: string[];
  revoked: string;
  ended: string;
  active: string;
  nonStaff: string;
}

async function createCase(givenName: string): Promise<Case> {
  const person = await addPerson(givenName);
  const editor = await addRow(person, 'editor', { active: false });
  const treasurer = await addRow(person, 'treasurer', { active: false });
  return {
    person,
    waiting: [editor, treasurer],
    revoked: await addRow(person, 'coordinator', { active: false, revoked: true }),
    ended: await addRow(person, 'director', { active: false, ended: true }),
    active: await addRow(person, 'treasurer', { active: true, season: true }),
    // A role that is not a staff role waits for nothing.
    nonStaff: await addRow(person, 'missionary', { active: false, season: true }),
  };
}

type Via = { person: string } | { system: 'idp-webhook'; person: string };

describe.each([
  ['under the context of the person', (person: string): Via => ({ person }), 'person'],
  [
    'under the context of the identity provider’s event',
    (person: string): Via => ({ system: 'idp-webhook', person }),
    'system',
  ],
] as const)('activateWaiting %s (test 16)', (_name, via, kind) => {
  let found: Case;
  let before: Record<string, Row>;
  let returned: string[];

  beforeAll(async () => {
    found = await createCase(`Waiting16${kind}`);
    const others = [found.revoked, found.ended, found.active, found.nonStaff];
    before = {};
    for (const id of others) before[id] = await rowById(id);
    returned = await activateWaiting(pool, via(found.person));
  }, LONG_TIMEOUT);

  test('returns the ids of the waiting staff rows', () => {
    expect([...returned].sort()).toEqual([...found.waiting].sort());
  });

  test.each([0, 1])('makes waiting staff row %i active', async (index) => {
    expect((await rowById(found.waiting[index] ?? '')).active).toBe(true);
  });

  test('leaves the revoked row as it was', async () => {
    expect(await rowById(found.revoked)).toEqual(before[found.revoked]);
  });

  test('leaves the ended row as it was', async () => {
    expect(await rowById(found.ended)).toEqual(before[found.ended]);
  });

  test('leaves the active row as it was', async () => {
    expect(await rowById(found.active)).toEqual(before[found.active]);
  });

  test('leaves the inactive row of a role that is not a staff role as it was', async () => {
    expect(await rowById(found.nonStaff)).toEqual(before[found.nonStaff]);
  });

  test('changes nothing of an activated row but active', async () => {
    const row = await rowById(found.waiting[0] ?? '');
    expect([row.role, row.ends_at, row.revoked_at, row.revoked_by, row.granted_by]).toEqual([
      'editor',
      null,
      null,
      null,
      null,
    ]);
  });

  test.each([0, 1])('writes one role_assignment.activate for waiting row %i', async (index) => {
    const entries = await auditOf(found.waiting[index] ?? '');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.action).toBe('role_assignment.activate');
    expect(entries[0]?.entity).toBe('role_assignment');
    expect(entries[0]?.entity_id).toBe(found.waiting[index]);
    expect(entries[0]?.fields).toEqual(['active']);
  });

  test(
    kind === 'person'
      ? 'records the person as the actor'
      : 'records the system context as the actor',
    async () => {
      const [entry] = await auditOf(found.waiting[0] ?? '');
      if (kind === 'person') {
        expect([entry?.actor_person, entry?.actor_system]).toEqual([found.person, null]);
      } else {
        expect([entry?.actor_person, entry?.actor_system]).toEqual([null, 'idp-webhook']);
      }
    },
  );

  test('writes no entry for a row it left as it was', async () => {
    for (const id of [found.revoked, found.ended, found.active, found.nonStaff]) {
      expect(await auditOf(id)).toEqual([]);
    }
  });

  test('returns nothing when called again', async () => {
    expect(await activateWaiting(pool, via(found.person))).toEqual([]);
  });
});

describe('activateWaiting for a person with nothing waiting', () => {
  test('returns an empty list and writes nothing', async () => {
    const person = await addPerson('Nothing16');
    await addRow(person, 'editor', { active: true });
    const before = await counts();
    expect(await activateWaiting(pool, { person })).toEqual([]);
    expect(await counts()).toEqual(before);
  });

  test('does not activate the waiting rows of another person', async () => {
    const other = await createCase('Other16');
    const mine = await addPerson('Mine16');
    expect(await activateWaiting(pool, { person: mine })).toEqual([]);
    for (const id of other.waiting) expect((await rowById(id)).active).toBe(false);
  });
});

describe('one lock for every change (decision 12)', () => {
  test(
    'an activation waits while the lock is held elsewhere',
    async () => {
      const found = await createCase('Locked16');
      const holder = new pg.Client({ connectionString: database.urls.admin });
      await holder.connect();
      let settled = false;
      let running: Promise<void> | undefined;
      let early: boolean | undefined;
      try {
        await holder.query('begin');
        await holder.query('select pg_advisory_xact_lock($1)', [ROLE_ASSIGNMENT_LOCK]);
        running = activateWaiting(pool, { person: found.person }).then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        await new Promise((resolve) => setTimeout(resolve, 600));
        early = settled;
      } finally {
        await holder.query('commit').catch(() => undefined);
        await holder.end();
        if (running !== undefined) await running;
      }
      expect(early).toBe(false);
      expect((await rowById(found.waiting[0] ?? '')).active).toBe(true);
    },
    LONG_TIMEOUT,
  );
});

describe('a connection already inside a transaction (test 21)', () => {
  let found: Case;
  let actor: Actor;

  beforeAll(async () => {
    found = await createCase('Inside21');
    const loaded = await loadActor(pool, ana, { secondFactor: true });
    if (loaded === undefined) throw new Error('The test relies on a person who exists');
    actor = loaded;
  }, LONG_TIMEOUT);

  const calls: [string, (client: pg.Client, person: string, actor: Actor) => Promise<unknown>][] = [
    ['activateWaiting for the person', (client, person) => activateWaiting(client, { person })],
    [
      'activateWaiting for the event',
      (client, person) => activateWaiting(client, { system: 'idp-webhook', person }),
    ],
    ['listAssignments', (client, _person, by) => listAssignments(client, by, { include: 'all' })],
  ];

  test.each(calls)(
    '%s refuses it, writes nothing and leaves the transaction open',
    async (_name, call) => {
      const before = await counts();
      const client = new pg.Client({ connectionString: database.urls.app });
      await client.connect();
      try {
        await client.query('begin');
        await client.query(`select set_config('probe.mark', 'set', true)`);
        await expect(call(client, found.person, actor)).rejects.toThrow();
        const mark = await client.query<{ mark: string }>(
          `select current_setting('probe.mark', true) as mark`,
        );
        expect(mark.rows[0]?.mark).toBe('set');
      } finally {
        await client.query('rollback').catch(() => undefined);
        await client.end();
      }
      expect(await counts()).toEqual(before);
      for (const id of found.waiting) expect((await rowById(id)).active).toBe(false);
    },
  );
});
