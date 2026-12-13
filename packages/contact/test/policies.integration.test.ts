/**
 * Acceptance tests 11, 12 and 17 of docs/slices/P1-09.md, part 1: who reads the contact tables as `app_rw`
 * (decisions 5 and 16, the policies of "As built: the migration" 3 and 5), what the guards of the tables
 * refuse to every role, and the classes of the four tables. The database is this file's own; the people,
 * their assignments and the extra routes are written through the superuser, the messages through the
 * public site's function as `web_ro`.
 */
import { randomUUID } from 'node:crypto';

import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { TABLE_CLASSES } from '../../db/src/classes.ts';
import { withClient } from '../../db/src/client.ts';
import { type ActorContext, withContext } from '../../db/src/context.ts';
import { TABLES } from '../../db/src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;
const CHECK_VIOLATION = '23514';
const INSUFFICIENT_PRIVILEGE = '42501';
const FOREIGN_KEY_VIOLATION = '23503';

const SEASON = '5eed0109-0000-4000-8000-000000000101';
const REGION = '5eed0109-0000-4000-8000-000000000102';

/** The people of this file, each by what makes them read or not. */
const PEOPLE = {
  director: '5eed0109-0000-4000-8000-000000000201',
  treasurer: '5eed0109-0000-4000-8000-000000000202',
  revokedTreasurer: '5eed0109-0000-4000-8000-000000000203',
  endedTreasurer: '5eed0109-0000-4000-8000-000000000204',
  seasonCoordinator: '5eed0109-0000-4000-8000-000000000205',
  notBegunTreasurer: '5eed0109-0000-4000-8000-000000000206',
  /** A Treasurer who is also the Coordinator of one season. */
  treasurerOfSeason: '5eed0109-0000-4000-8000-000000000207',
  /** The Regional Coordinator of one region: the role is never held for the organisation. */
  regional: '5eed0109-0000-4000-8000-000000000208',
  // Regional Coordinators too, each with a Treasurer's assignment that does not count.
  regionalOnceTreasurer: '5eed0109-0000-4000-8000-000000000209',
  regionalEndedTreasurer: '5eed0109-0000-4000-8000-00000000020a',
  regionalFutureTreasurer: '5eed0109-0000-4000-8000-00000000020b',
  regionalWaitingTreasurer: '5eed0109-0000-4000-8000-00000000020c',
} as const;

/** The people who hold the inbox as Regional Coordinators and the role `treasurer` no more, or not yet. */
const REGIONAL_NOT_TREASURERS = [
  ['revoked', PEOPLE.regionalOnceTreasurer],
  ['ended', PEOPLE.regionalEndedTreasurer],
  ['not begun', PEOPLE.regionalFutureTreasurer],
  ['waiting for the second factor', PEOPLE.regionalWaitingTreasurer],
] as const;

/** The routes of this file: to the roles `treasurer` and `regional_coordinator`, and to the Treasurer in person. */
const TREASURY_ROUTE = 'treasury';
const REGIONS_ROUTE = 'regions';
const PERSON_ROUTE = 'treasurer_person';

let database: MigratedDatabase | undefined;
let appPool: pg.Pool | undefined;
let webPool: pg.Pool | undefined;

/** The messages of test 11, by what they are addressed to. */
const messages = {
  general: '',
  toTreasurerRole: '',
  toTreasurerPerson: '',
  toRegionalRole: '',
  proposalToCoordinator: '',
  proposalToTreasurer: '',
};
const replies = { onGeneral: '', onTreasurerRole: '' };

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function app(): pg.Pool {
  if (appPool === undefined) throw new Error('The application pool is missing.');
  return appPool;
}

function web(): pg.Pool {
  if (webPool === undefined) throw new Error('The public site pool is missing.');
  return webPool;
}

async function admin<T extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return withClient(db().urls.admin, (client) => client.query<T>(text, values));
}

const BODY = 'Bună ziua, am o întrebare despre misiunea din vară.';

const PROPOSAL = {
  country: 'RO',
  place: 'Satul Exemplu',
  site: 'yard',
  aim: 'O săptămână de jocuri și povestiri în curtea școlii.',
  reason: 'Curtea este mare și nimeni nu o folosește vara.',
};

/** Stores a message or a proposal through the public site's function, and gives its id. */
async function submit(kind: 'message' | 'location', route: string): Promise<string> {
  const submission = randomUUID();
  const answer = await web().query<{ answer: string }>(
    `select submit_contact_message($1::uuid, $2, $3, 'ro', 'Dana Example', 'dana@example.org', $4, $5::jsonb)
       as answer`,
    [
      submission,
      kind,
      route,
      kind === 'message' ? BODY : null,
      kind === 'location' ? JSON.stringify(PROPOSAL) : null,
    ],
  );
  expect(answer.rows[0]?.answer).toBe('stored');
  const found = await admin<{ id: string }>(
    'select id from contact_message where submission_id = $1',
    [submission],
  );
  const id = found.rows[0]?.id;
  if (id === undefined) throw new Error('The message was not stored.');
  return id;
}

function actor(person: string, changes: Partial<ActorContext> = {}): ActorContext {
  return {
    person,
    purpose: 'inbox.manage',
    permissions: ['inbox.manage'],
    regions: [],
    seasons: [],
    teams: [],
    ...changes,
  };
}

/** A Director's context: `inbox.manage` held plainly for the organisation. */
const directorContext = (): ActorContext => actor(PEOPLE.director);

/**
 * A Treasurer's context: `inbox.manage` held under `addressed_to_actor` (P-110, P-111). A Regional
 * Coordinator's is the same.
 */
const treasurerContext = (person: string = PEOPLE.treasurer): ActorContext =>
  actor(person, { conditions: ['addressed_to_actor'] });

/**
 * Inserts a reply as the Director, as the inbox's reply does, and gives its id. `app_rw` inserts only
 * `message_id`, `author`, `body` and `outbox_id`; the id is the column's default, read back by `returning`.
 */
async function insertReply(message: string): Promise<string> {
  const inserted = await withContext(app(), { actor: directorContext() }, (client) =>
    client.query<{ id: string }>(
      `insert into contact_reply (message_id, author, body, outbox_id) values ($1, $2, $3, $4)
       returning id`,
      [message, PEOPLE.director, 'Mulțumim, vă răspundem curând.', randomUUID()],
    ),
  );
  const id = inserted.rows[0]?.id;
  if (id === undefined) throw new Error('The reply was not stored.');
  return id;
}

beforeAll(async () => {
  database = await migratedDatabase();
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });
  webPool = new pg.Pool({ connectionString: database.urls.web, max: 2 });

  await admin(
    `insert into season (id, slug, name, time_zone) values
       ($1, 'example-contact-season', '{"en": "Example Contact Season"}', 'Europe/Bucharest')`,
    [SEASON],
  );
  for (const [label, id] of Object.entries(PEOPLE)) {
    await admin(
      `insert into person (id, given_name, family_name, source) values ($1, $2, 'Example', 'staff')`,
      [id, `Added ${label}`],
    );
  }
  await admin(
    `insert into role_assignment (person_id, role, scope_type) values
       ($1, 'director', 'org'), ($2, 'treasurer', 'org')`,
    [PEOPLE.director, PEOPLE.treasurer],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, revoked_at)
     values ($1, 'treasurer', 'org', now() - interval '1 hour')`,
    [PEOPLE.revokedTreasurer],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, starts_at, ends_at)
     values ($1, 'treasurer', 'org', now() - interval '3 days', now() - interval '1 day')`,
    [PEOPLE.endedTreasurer],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, starts_at)
     values ($1, 'treasurer', 'org', now() + interval '1 day')`,
    [PEOPLE.notBegunTreasurer],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'coordinator', 'season', $2)`,
    [PEOPLE.seasonCoordinator, SEASON],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, season_id) values
       ($1, 'treasurer', 'org', null), ($1, 'coordinator', 'season', $2)`,
    [PEOPLE.treasurerOfSeason, SEASON],
  );
  await admin(`insert into region (id, key, name) values ($1, 'example', '{"en": "Example"}')`, [
    REGION,
  ]);
  for (const person of [PEOPLE.regional, ...REGIONAL_NOT_TREASURERS.map(([, id]) => id)]) {
    await admin(
      `insert into role_assignment (person_id, role, scope_type, region_id)
       values ($1, 'regional_coordinator', 'region', $2)`,
      [person, REGION],
    );
  }
  await admin(
    `insert into role_assignment
       (person_id, role, scope_type, starts_at, ends_at, revoked_at, active) values
       ($1, 'treasurer', 'org', now() - interval '3 days', null, now() - interval '1 hour', true),
       ($2, 'treasurer', 'org', now() - interval '3 days', now() - interval '1 day', null, true),
       ($3, 'treasurer', 'org', now() + interval '1 day', null, null, true),
       ($4, 'treasurer', 'org', now() - interval '3 days', null, null, false)`,
    REGIONAL_NOT_TREASURERS.map(([, id]) => id),
  );
  await admin(
    `insert into contact_route (key, label, addressed_role, addressed_person, listed, position) values
       ($1, '{"en": "The treasury"}', 'treasurer', null, true, 1),
       ($2, '{"en": "The treasurer"}', null, $3::uuid, true, 2),
       ($4, '{"en": "The regions"}', 'regional_coordinator', null, true, 3)`,
    [TREASURY_ROUTE, PERSON_ROUTE, PEOPLE.treasurer, REGIONS_ROUTE],
  );

  messages.general = await submit('message', 'general');
  messages.toTreasurerRole = await submit('message', TREASURY_ROUTE);
  messages.toTreasurerPerson = await submit('message', PERSON_ROUTE);
  messages.toRegionalRole = await submit('message', REGIONS_ROUTE);
  messages.proposalToCoordinator = await submit('location', 'location');
  // The route `location` pointed at the role `treasurer` for one proposal, as part 2's screen may do.
  await admin(
    `update contact_route set addressed_role = 'treasurer', version = version + 1 where key = 'location'`,
  );
  messages.proposalToTreasurer = await submit('location', 'location');
  await admin(
    `update contact_route set addressed_role = 'coordinator', version = version + 1 where key = 'location'`,
  );
  replies.onGeneral = await insertReply(messages.general);
  replies.onTreasurerRole = await insertReply(messages.toTreasurerRole);
}, LONG_TIMEOUT);

afterAll(async () => {
  await appPool?.end();
  await webPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | undefined)?.code;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

interface Seen {
  messages: string[];
  proposals: string[];
  replies: string[];
}

const READS = {
  messages: 'select id from contact_message order by id',
  proposals: 'select message_id as id from location_proposal order by message_id',
  replies: 'select id from contact_reply order by id',
} as const;

/** What a context reads of the three tables, each as sorted ids. */
async function seenBy(context: ActorContext): Promise<Seen> {
  return withContext(app(), { actor: context }, async (client) => {
    const read = async (text: string): Promise<string[]> =>
      (await client.query<{ id: string }>(text)).rows.map((row) => row.id);
    return {
      messages: await read(READS.messages),
      proposals: await read(READS.proposals),
      replies: await read(READS.replies),
    };
  });
}

/** The people a message addressed to `role` may be given to, as a Director asks. */
async function readersOf(role: string): Promise<string[]> {
  return withContext(app(), { actor: directorContext() }, async (client) => {
    const found = await client.query<{ person: string }>(
      `select person from contact_message_readers(null, $1)`,
      [role],
    );
    return found.rows.map((row) => row.person);
  });
}

const sorted = (ids: readonly string[]): string[] => [...ids].sort();

const NOTHING: Seen = { messages: [], proposals: [], replies: [] };

describe('test 11: who reads the contact tables as app_rw', () => {
  test(
    "a Director's context reads every message, every proposal and every reply",
    async () => {
      expect(await seenBy(directorContext())).toEqual({
        messages: sorted(Object.values(messages)),
        proposals: sorted([messages.proposalToCoordinator, messages.proposalToTreasurer]),
        replies: sorted(Object.values(replies)),
      });
    },
    LONG_TIMEOUT,
  );

  test(
    "a Treasurer's conditional context reads the messages addressed to them and to the role treasurer, and what follows them",
    async () => {
      expect(await seenBy(treasurerContext())).toEqual({
        messages: sorted([
          messages.toTreasurerRole,
          messages.toTreasurerPerson,
          messages.proposalToTreasurer,
        ]),
        proposals: [messages.proposalToTreasurer],
        replies: [replies.onTreasurerRole],
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a Treasurer who coordinates one season reads none of the messages addressed to the role coordinator',
    async () => {
      // Ruling 35: the role a message is addressed to counts where its assignment reaches the organisation.
      expect(await seenBy(treasurerContext(PEOPLE.treasurerOfSeason))).toEqual({
        messages: sorted([messages.toTreasurerRole, messages.proposalToTreasurer]),
        proposals: [messages.proposalToTreasurer],
        replies: [replies.onTreasurerRole],
      });
      // Nor are they among those such a message may be given to.
      expect(await readersOf('coordinator')).not.toContain(PEOPLE.treasurerOfSeason);
      expect(await readersOf('treasurer')).toContain(PEOPLE.treasurerOfSeason);
    },
    LONG_TIMEOUT,
  );

  test(
    'the Regional Coordinator of one region reads the messages addressed to the role, and may be given one',
    async () => {
      // Ruling 35, its other half: the assignment is for a region, and the role's grant of `inbox.manage`
      // reaches the organisation.
      expect(await seenBy(treasurerContext(PEOPLE.regional))).toEqual({
        ...NOTHING,
        messages: [messages.toRegionalRole],
      });
      expect(await readersOf('regional_coordinator')).toContain(PEOPLE.regional);
      expect(await readersOf('treasurer')).not.toContain(PEOPLE.regional);
    },
    LONG_TIMEOUT,
  );

  test.each(REGIONAL_NOT_TREASURERS)(
    'a Regional Coordinator whose assignment as Treasurer is %s neither reads nor is given a message to the role treasurer',
    async (_state, person) => {
      // The person is of the inbox by another role, so the assignment of the addressed role alone decides.
      expect(await readersOf('regional_coordinator')).toContain(person);
      expect(await readersOf('treasurer')).not.toContain(person);
      expect((await seenBy(treasurerContext(person))).messages).toEqual([messages.toRegionalRole]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a Treasurer whose assignment is revoked reads none of the messages addressed to the role',
    async () => {
      expect(await seenBy(treasurerContext(PEOPLE.revokedTreasurer))).toEqual(NOTHING);
    },
    LONG_TIMEOUT,
  );

  test(
    'a Treasurer whose assignment has ended reads none of the messages addressed to the role',
    async () => {
      expect(await seenBy(treasurerContext(PEOPLE.endedTreasurer))).toEqual(NOTHING);
    },
    LONG_TIMEOUT,
  );

  test(
    'a Treasurer whose assignment has not begun reads none of the messages addressed to the role',
    async () => {
      expect(await seenBy(treasurerContext(PEOPLE.notBegunTreasurer))).toEqual(NOTHING);
    },
    LONG_TIMEOUT,
  );

  test(
    'the Treasurer reads none once their own assignment is revoked, but the message addressed to them in person',
    async () => {
      // Decision 5: a message addressed to the person is open to that person; one addressed to the role
      // only through a live assignment. The superuser revokes the assignment and, since a revoked
      // assignment does not change (0013), gives the role back as a new one.
      await admin(
        `update role_assignment set revoked_at = now() - interval '1 minute'
         where person_id = $1 and revoked_at is null`,
        [PEOPLE.treasurer],
      );
      try {
        expect(await seenBy(treasurerContext())).toEqual({
          messages: [messages.toTreasurerPerson],
          proposals: [],
          replies: [],
        });
      } finally {
        await admin(
          `insert into role_assignment (person_id, role, scope_type) values ($1, 'treasurer', 'org')`,
          [PEOPLE.treasurer],
        );
      }
      expect((await seenBy(treasurerContext())).messages).toContain(messages.toTreasurerRole);
    },
    LONG_TIMEOUT,
  );

  test(
    'a Coordinator of one season reads none',
    async () => {
      expect(
        await seenBy(
          actor(PEOPLE.seasonCoordinator, {
            permissions: [],
            seasons: [SEASON],
          }),
        ),
      ).toEqual(NOTHING);
    },
    LONG_TIMEOUT,
  );

  test(
    'a context that names inbox.manage without holding the condition shows the Treasurer nothing',
    async () => {
      // Made for the permission, which it does not hold for the organisation.
      expect(await seenBy(actor(PEOPLE.treasurer, { permissions: [] }))).toEqual(NOTHING);
      // Holding it under a condition the policies of the inbox do not name.
      expect(await seenBy(actor(PEOPLE.treasurer, { conditions: ['own_region_only'] }))).toEqual(
        NOTHING,
      );
      expect(
        await seenBy(
          actor(PEOPLE.treasurer, { conditions: ['addressed_to_actor', 'own_region_only'] }),
        ),
      ).toEqual(NOTHING);
    },
    LONG_TIMEOUT,
  );

  test(
    'a context without inbox.manage reads none, whoever it is for',
    async () => {
      expect(
        await seenBy(
          actor(PEOPLE.director, { purpose: undefined, permissions: ['seasons.manage'] }),
        ),
      ).toEqual(NOTHING);
      // The Treasurer is the addressee of three messages, in person and by role; being addressed opens a
      // message only to a context that holds inbox.manage under addressed_to_actor (decision 5).
      expect(
        await seenBy(
          actor(PEOPLE.treasurer, {
            purpose: undefined,
            permissions: ['seasons.manage'],
            conditions: ['addressed_to_actor'],
          }),
        ),
      ).toEqual(NOTHING);
      expect(
        await seenBy(
          actor(PEOPLE.treasurer, { purpose: undefined, permissions: ['seasons.manage'] }),
        ),
      ).toEqual(NOTHING);
    },
    LONG_TIMEOUT,
  );

  test(
    'no context reads nothing',
    async () => {
      await withClient(db().urls.app, async (client) => {
        for (const text of Object.values(READS)) {
          expect([text, (await client.query(text)).rows]).toEqual([text, []]);
        }
      });
    },
    LONG_TIMEOUT,
  );

  test(
    "a Treasurer's conditional context changes only the messages it reads",
    async () => {
      const changed = await withContext(app(), { actor: treasurerContext() }, async (client) => {
        const other = await client.query(
          `update contact_message set status = 'open', version = version + 1 where id = $1`,
          [messages.general],
        );
        return other.rowCount;
      });
      expect(changed).toBe(0);
      const status = await admin<{ status: string }>(
        'select status from contact_message where id = $1',
        [messages.general],
      );
      expect(status.rows[0]?.status).toBe('new');
    },
    LONG_TIMEOUT,
  );

  test(
    'a reply is written only by the context of its author and on a message the context reads',
    async () => {
      const asOther = await rejection(
        withContext(app(), { actor: directorContext() }, (client) =>
          client.query(
            `insert into contact_reply (message_id, author, body, outbox_id) values ($1, $2, 'A reply.', $3)`,
            [messages.general, PEOPLE.treasurer, randomUUID()],
          ),
        ),
      );
      expect(codeOf(asOther)).toBe(INSUFFICIENT_PRIVILEGE);
      const unread = await rejection(
        withContext(app(), { actor: treasurerContext() }, (client) =>
          client.query(
            `insert into contact_reply (message_id, author, body, outbox_id) values ($1, $2, 'A reply.', $3)`,
            [messages.general, PEOPLE.treasurer, randomUUID()],
          ),
        ),
      );
      expect(codeOf(unread)).toBe(INSUFFICIENT_PRIVILEGE);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 12: the guards.
// ---------------------------------------------------------------------------------------------------------

type Role = 'admin' | 'migrator' | 'app' | 'worker' | 'web';

const ROLES: readonly Role[] = ['admin', 'migrator', 'app', 'worker', 'web'];

/**
 * Runs a statement as `role`: `app` under the Director's context, which reads every message; the others
 * as they connect. Gives the error's SQLSTATE, or `ok` with the number of rows it changed.
 */
async function runAs(
  role: Role,
  text: string,
  values: unknown[] = [],
): Promise<{ code: string } | { ok: number }> {
  try {
    if (role === 'app') {
      const count = await withContext(app(), { actor: directorContext() }, async (client) => {
        const result = await client.query(text, values);
        return result.rowCount ?? 0;
      });
      return { ok: count };
    }
    const count = await withClient(db().urls[role], async (client) => {
      const result = await client.query(text, values);
      return result.rowCount ?? 0;
    });
    return { ok: count };
  } catch (error) {
    return { code: codeOf(error) ?? 'none' };
  }
}

/** A statement changes nothing as a role: it is refused, or reaches no row. */
function expectNothingChanged(role: Role, outcome: { code: string } | { ok: number }): void {
  if ('ok' in outcome) {
    expect([role, outcome.ok]).toEqual([role, 0]);
  } else {
    expect([role, [CHECK_VIOLATION, INSUFFICIENT_PRIVILEGE].includes(outcome.code)]).toEqual([
      role,
      true,
    ]);
  }
}

interface Kept {
  name: string;
  email: string;
  body: string | null;
  addressed_role: string | null;
  addressed_person: string | null;
  created_at: Date;
  status: string;
  version: number;
}

async function keptOf(id: string): Promise<Kept> {
  const found = await admin<Kept>(
    `select name, email, body, addressed_role, addressed_person, created_at, status, version
       from contact_message where id = $1`,
    [id],
  );
  const row = found.rows[0];
  if (row === undefined) throw new Error('The message is gone.');
  return row;
}

describe('test 12: the guards of the contact tables', () => {
  const CHANGES: readonly [string, string][] = [
    ['name', `name = 'Changed Example'`],
    ['email', `email = 'changed@example.org'`],
    ['body', `body = 'A text that was never sent.'`],
    ['addressed_role', `addressed_role = 'director'`],
    ['addressed_person', `addressed_person = '${PEOPLE.director}', addressed_role = null`],
    ['created_at', `created_at = now() - interval '1 day'`],
  ];

  for (const [field, assignment] of CHANGES) {
    test(
      `no role changes ${field}`,
      async () => {
        const id = await submit('message', 'general');
        const before = await keptOf(id);
        for (const role of ROLES) {
          const outcome = await runAs(
            role,
            `update contact_message set ${assignment}, version = version + 1 where id = $1`,
            [id],
          );
          expectNothingChanged(role, outcome);
        }
        // The superuser passes every grant and every policy: the trigger alone refuses it.
        expect(
          await runAs(
            'admin',
            `update contact_message set ${assignment}, version = version + 1 where id = $1`,
            [id],
          ),
        ).toEqual({ code: CHECK_VIOLATION });
        expect(await keptOf(id)).toEqual(before);
      },
      LONG_TIMEOUT,
    );
  }

  test(
    'closed to new is refused, and closed to open passes',
    async () => {
      const id = await submit('message', 'general');
      expect(
        await runAs(
          'app',
          `update contact_message set status = 'closed', version = version + 1 where id = $1`,
          [id],
        ),
      ).toEqual({ ok: 1 });
      for (const role of ['app', 'admin'] as const) {
        expect(
          await runAs(
            role,
            `update contact_message set status = 'new', version = version + 1 where id = $1`,
            [id],
          ),
        ).toEqual({ code: CHECK_VIOLATION });
      }
      expect((await keptOf(id)).status).toBe('closed');
      expect(
        await runAs(
          'app',
          `update contact_message set status = 'open', version = version + 1 where id = $1`,
          [id],
        ),
      ).toEqual({ ok: 1 });
      expect(
        await runAs(
          'app',
          `update contact_message set status = 'new', version = version + 1 where id = $1`,
          [id],
        ),
      ).toEqual({ code: CHECK_VIOLATION });
      expect(await keptOf(id)).toMatchObject({ status: 'open', version: 3 });
    },
    LONG_TIMEOUT,
  );

  test(
    'a version not raised by one is refused',
    async () => {
      const id = await submit('message', 'general');
      for (const change of ['version = version', 'version = version + 2']) {
        for (const role of ['app', 'admin'] as const) {
          expect(
            await runAs(
              role,
              `update contact_message set status = 'open', ${change} where id = $1`,
              [id],
            ),
          ).toEqual({ code: CHECK_VIOLATION });
        }
      }
      expect(await keptOf(id)).toMatchObject({ status: 'new', version: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    'no role deletes a message, a proposal or a reply',
    async () => {
      const message = await submit('message', 'general');
      const proposal = await submit('location', 'location');
      const reply = await insertReply(message);
      const statements: readonly [string, string, string][] = [
        ['contact_message', 'delete from contact_message where id = $1', proposal],
        ['location_proposal', 'delete from location_proposal where message_id = $1', proposal],
        ['contact_reply', 'delete from contact_reply where id = $1', reply],
      ];
      for (const [table, text, id] of statements) {
        for (const role of ROLES) expectNothingChanged(role, await runAs(role, text, [id]));
        expect([table, await runAs('admin', text, [id])]).toEqual([
          table,
          { code: CHECK_VIOLATION },
        ]);
      }
      // A message with a reply is refused by the guard before its key is asked.
      expect(await runAs('admin', 'delete from contact_message where id = $1', [message])).toEqual({
        code: CHECK_VIOLATION,
      });
      expect(
        (
          await admin<{ count: string }>(
            `select (select count(*) from contact_message where id in ($1, $2))
                  + (select count(*) from location_proposal where message_id = $2)
                  + (select count(*) from contact_reply where id = $3) as count`,
            [message, proposal, reply],
          )
        ).rows[0]?.count,
      ).toBe('4');
    },
    LONG_TIMEOUT,
  );

  test(
    'no role changes a proposal or a reply',
    async () => {
      const message = await submit('message', 'general');
      const proposal = await submit('location', 'location');
      const reply = await insertReply(message);
      for (const role of ROLES) {
        expectNothingChanged(
          role,
          await runAs(
            role,
            `update location_proposal set place = 'Altundeva' where message_id = $1`,
            [proposal],
          ),
        );
        expectNothingChanged(
          role,
          await runAs(role, `update contact_reply set body = 'Changed.' where id = $1`, [reply]),
        );
      }
      expect(
        await runAs(
          'admin',
          `update location_proposal set place = 'Altundeva' where message_id = $1`,
          [proposal],
        ),
      ).toEqual({ code: CHECK_VIOLATION });
      expect(
        await runAs('admin', `update contact_reply set body = 'Changed.' where id = $1`, [reply]),
      ).toEqual({ code: CHECK_VIOLATION });
    },
    LONG_TIMEOUT,
  );

  test(
    'no role removes a built-in route or changes its key or whether it is built in',
    async () => {
      for (const key of ['general', 'location']) {
        for (const role of ROLES) {
          expectNothingChanged(
            role,
            await runAs(role, 'delete from contact_route where key = $1', [key]),
          );
          expectNothingChanged(
            role,
            await runAs(role, `update contact_route set key = 'renamed' where key = $1`, [key]),
          );
          expectNothingChanged(
            role,
            await runAs(role, 'update contact_route set built_in = false where key = $1', [key]),
          );
        }
        // app_rw holds delete on the routes: the trigger is what keeps a built-in one.
        expect(await runAs('app', 'delete from contact_route where key = $1', [key])).toEqual({
          code: CHECK_VIOLATION,
        });
        expect(await runAs('admin', 'delete from contact_route where key = $1', [key])).toEqual({
          code: CHECK_VIOLATION,
        });
        expect(
          await runAs('admin', `update contact_route set key = 'renamed' where key = $1`, [key]),
        ).toEqual({ code: CHECK_VIOLATION });
      }
      const kept = await admin<{ key: string; built_in: boolean }>(
        `select key, built_in from contact_route where built_in order by key`,
      );
      expect(kept.rows).toEqual([
        { key: 'general', built_in: true },
        { key: 'location', built_in: true },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    "the owner inserts only a new, unassigned message that is not spam, through the function's policy",
    async () => {
      const insert = (
        columns: string,
        values: string,
      ): Promise<{ code: string } | { ok: number }> =>
        runAs(
          'migrator',
          `insert into contact_message
             (submission_id, kind, route, addressed_role, locale, name, email, body${columns})
           values ($1, 'message', 'general', 'coordinator', 'en', 'Eva Example', 'eva@example.org',
                   'A message written by the owner.'${values})`,
          [randomUUID()],
        );
      expect(await insert(', status', `, 'open'`)).toEqual({ code: INSUFFICIENT_PRIVILEGE });
      expect(await insert(', status', `, 'closed'`)).toEqual({ code: INSUFFICIENT_PRIVILEGE });
      expect(await insert(', assignee', `, '${PEOPLE.director}'`)).toEqual({
        code: INSUFFICIENT_PRIVILEGE,
      });
      expect(await insert(', spam_at, spam_by', `, now(), '${PEOPLE.director}'`)).toEqual({
        code: INSUFFICIENT_PRIVILEGE,
      });
      // The row the function writes passes the same policy.
      expect(await insert('', '')).toEqual({ ok: 1 });
      // The owner reads no message back, under forced row security.
      expect(await runAs('migrator', 'select id from contact_message')).toEqual({ ok: 0 });
    },
    LONG_TIMEOUT,
  );

  test(
    'a proposal names only a message of the kind location, for the superuser and the owner alike',
    async () => {
      // "As built: the migration" 1: the key (message_id, kind) holds that a proposal's message is a
      // proposal; row security does not hold it for the superuser, and the owner's policy checks no message.
      const message = await submit('message', 'general');
      const insert = (
        role: 'admin' | 'migrator',
        id: string,
      ): Promise<{ code: string } | { ok: number }> =>
        runAs(
          role,
          `insert into location_proposal (message_id, country, place, site, aim, reason)
           values ($1, 'RO', 'Satul Exemplu', 'yard', $2, $3)`,
          [id, PROPOSAL.aim, PROPOSAL.reason],
        );
      expect(await insert('admin', message)).toEqual({ code: FOREIGN_KEY_VIOLATION });
      expect(await insert('migrator', message)).toEqual({ code: FOREIGN_KEY_VIOLATION });
      expect(
        (await admin('select from location_proposal where message_id = $1', [message])).rowCount,
      ).toBe(0);

      // The same row is taken for a message of the kind location that has no proposal yet.
      const located = await admin<{ id: string }>(
        `insert into contact_message (submission_id, kind, route, addressed_role, locale, name, email)
         values ($1, 'location', 'location', 'coordinator', 'en', 'Eva Example', 'eva@example.org')
         returning id`,
        [randomUUID()],
      );
      const id = located.rows[0]?.id;
      if (id === undefined) throw new Error('The message was not stored.');
      expect(await insert('admin', id)).toEqual({ ok: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    'app_rw, worker_rw and web_ro insert no message directly',
    async () => {
      for (const role of ['app', 'worker', 'web'] as const) {
        expect(
          await runAs(
            role,
            `insert into contact_message (submission_id, kind, route, addressed_role, locale, name, email, body)
             values ($1, 'message', 'general', 'coordinator', 'en', 'Eva Example', 'eva@example.org',
                     'A message written directly.')`,
            [randomUUID()],
          ),
        ).toEqual({ code: INSUFFICIENT_PRIVILEGE });
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 17: the classes.
// ---------------------------------------------------------------------------------------------------------

const NEW_TABLES = {
  contact_route: 'C1',
  contact_message: 'C2',
  location_proposal: 'C2',
  contact_reply: 'C2',
} as const;

type NewTable = keyof typeof NEW_TABLES;

const NEW_TABLE_NAMES = Object.keys(NEW_TABLES) as NewTable[];

interface Column {
  name: string;
  type: string;
  nullable: boolean;
}

async function columnsInDatabase(table: string): Promise<Column[]> {
  const found = await admin<Column>(
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, not a.attnotnull as nullable
       from pg_attribute a
      where a.attrelid = ('public.' || quote_ident($1))::regclass and a.attnum > 0 and not a.attisdropped
      order by a.attname`,
    [table],
  );
  return found.rows;
}

function columnsDescribed(table: PgTable): Column[] {
  return getTableConfig(table)
    .columns.map((column) => ({
      name: column.name,
      type: column.getSQLType(),
      nullable: !column.notNull,
    }))
    .sort((one, other) => (one.name < other.name ? -1 : 1));
}

describe('test 17: the classes of the four tables', () => {
  test('TABLE_CLASSES names each of the four tables with its class', () => {
    for (const name of NEW_TABLE_NAMES) {
      expect([name, TABLE_CLASSES[name]]).toEqual([name, NEW_TABLES[name]]);
    }
  });

  test(
    'row security is enabled and forced on the three tables of class C2, and not on contact_route',
    async () => {
      const found = await admin<{ name: string; enabled: boolean; forced: boolean }>(
        `select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname = any ($1)
          order by c.relname`,
        [NEW_TABLE_NAMES],
      );
      expect(found.rows).toEqual([
        { name: 'contact_message', enabled: true, forced: true },
        { name: 'contact_reply', enabled: true, forced: true },
        { name: 'contact_route', enabled: false, forced: false },
        { name: 'location_proposal', enabled: true, forced: true },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'the policies of the C2 tables are those of "As built: the migration" 5, for migrator and app_rw, and the one the alerts read by (0029)',
    async () => {
      const found = await admin<{ table: string; name: string; roles: string[] }>(
        `select tablename as "table", policyname as name, roles::text[] as roles from pg_policies
          where schemaname = 'public' and tablename = any ($1)
            -- The owner's two policies of the data lifecycle (0055) on each table are listed below.
            and policyname !~ '_lifecycle_(read|remove)$'
          order by tablename, policyname`,
        [NEW_TABLE_NAMES],
      );
      const lifecycle = await admin<{ name: string; command: string; roles: string[] }>(
        `select policyname as name, cmd as command, roles::text[] as roles from pg_policies
          where schemaname = 'public' and tablename = any ($1)
            and policyname ~ '_lifecycle_(read|remove)$'
          order by policyname`,
        [NEW_TABLE_NAMES],
      );
      expect(lifecycle.rows).toEqual(
        ['contact_message', 'contact_reply', 'location_proposal'].flatMap((table) => [
          { name: `${table}_lifecycle_read`, command: 'SELECT', roles: ['migrator'] },
          { name: `${table}_lifecycle_remove`, command: 'DELETE', roles: ['migrator'] },
        ]),
      );
      expect(found.rows).toEqual([
        { table: 'contact_message', name: 'contact_message_addressed', roles: ['app_rw'] },
        { table: 'contact_message', name: 'contact_message_addressed_change', roles: ['app_rw'] },
        { table: 'contact_message', name: 'contact_message_alert', roles: ['worker_rw'] },
        { table: 'contact_message', name: 'contact_message_inbox', roles: ['app_rw'] },
        { table: 'contact_message', name: 'contact_message_inbox_change', roles: ['app_rw'] },
        { table: 'contact_message', name: 'contact_message_submit', roles: ['migrator'] },
        { table: 'contact_reply', name: 'contact_reply_inbox', roles: ['app_rw'] },
        { table: 'contact_reply', name: 'contact_reply_write', roles: ['app_rw'] },
        { table: 'location_proposal', name: 'location_proposal_inbox', roles: ['app_rw'] },
        { table: 'location_proposal', name: 'location_proposal_submit', roles: ['migrator'] },
      ]);
    },
    LONG_TIMEOUT,
  );

  for (const name of NEW_TABLE_NAMES) {
    test(
      `the Drizzle description of ${name} agrees with the database on its columns`,
      async () => {
        const table: PgTable = TABLES[name];
        expect(getTableConfig(table).name).toBe(name);
        expect(columnsDescribed(table)).toEqual(await columnsInDatabase(name));
      },
      LONG_TIMEOUT,
    );
  }
});
