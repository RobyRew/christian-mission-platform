/**
 * Acceptance tests 9 and 10 of docs/slices/P1-09.md, part 1: what the public site's role `web_ro` may do
 * with the contact tables. It stores a message or a proposal through `submit_contact_message` alone
 * (decisions 2, 3, 12 and 13; "As built: the migration" 2), reads the routes through
 * `contact_route_public`, and reads nothing else. The database is this file's own; the people and the extra
 * routes are written through the superuser.
 */
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import type { LocationFields, MessageFields } from '../src/fields.ts';
import { ContactStoreError, readRoutes, submitContact } from '../src/submit.ts';

const LONG_TIMEOUT = 60_000;
const INVALID_PARAMETER = '22023';
const INSUFFICIENT_PRIVILEGE = '42501';

const PERSON = '5eed0109-0000-4000-8000-000000000001';

/** A listed route of the test's own, addressed to the role `director`, and one that is not listed. */
const LISTED_ROUTE = 'leadership';
const UNLISTED_ROUTE = 'quiet_route';

let database: MigratedDatabase | undefined;
let webPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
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

beforeAll(async () => {
  database = await migratedDatabase();
  webPool = new pg.Pool({ connectionString: database.urls.web, max: 2 });
  await admin(
    `insert into person (id, given_name, family_name, source) values ($1, 'Ilinca', 'Example', 'staff')`,
    [PERSON],
  );
  await admin(
    `insert into contact_route (key, label, addressed_role, listed, position) values
       ($1, '{"en": "The leadership", "ro": "Conducerea", "es": "La dirección"}', 'director', true, 2),
       ($2, '{"en": "A quiet route"}', 'coordinator', false, 3)`,
    [LISTED_ROUTE, UNLISTED_ROUTE],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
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

/** A call of the insert function as `web_ro`, with each argument given. */
interface Call {
  submission?: string;
  kind?: string | null;
  route?: string | null;
  locale?: string;
  name?: string;
  email?: string;
  body?: string | null;
  location?: Record<string, string> | null;
}

const MESSAGE_BODY = 'Bună ziua, aș dori să aflu mai multe despre misiunea din vara viitoare.';

const PROPOSAL = {
  phone: '+40 (712) 345-678',
  country: 'RO',
  region: 'Exempluța',
  place: 'Satul Exemplu',
  site: 'school',
  aim: 'O săptămână de activități cu elevii școlii din sat.',
  reason: 'Școala are o curte mare și nicio activitate în vacanță.',
} as const;

async function call(given: Call): Promise<string> {
  const result = await web().query<{ answer: string }>(
    `select submit_contact_message($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb) as answer`,
    [
      given.submission ?? randomUUID(),
      given.kind === undefined ? 'message' : given.kind,
      given.route === undefined ? 'general' : given.route,
      given.locale ?? 'ro',
      given.name ?? 'Ana Example',
      given.email ?? 'ana@example.org',
      given.body === undefined ? MESSAGE_BODY : given.body,
      given.location === undefined || given.location === null
        ? null
        : JSON.stringify(given.location),
    ],
  );
  const answer = result.rows[0]?.answer;
  if (answer === undefined) throw new Error('The function gave no row.');
  return answer;
}

interface StoredMessage {
  id: string;
  kind: string;
  route: string;
  addressed_person: string | null;
  addressed_role: string | null;
  locale: string;
  name: string;
  email: string;
  body: string | null;
  status: string;
  assignee: string | null;
  spam_at: Date | null;
  version: number;
}

async function messagesOf(submission: string): Promise<StoredMessage[]> {
  const result = await admin<StoredMessage>(
    `select id, kind, route, addressed_person, addressed_role, locale, name, email, body, status, assignee,
            spam_at, version
       from contact_message where submission_id = $1`,
    [submission],
  );
  return result.rows;
}

async function messageCount(): Promise<number> {
  const result = await admin<{ count: string }>('select count(*) as count from contact_message');
  return Number(result.rows[0]?.count);
}

async function proposalCount(): Promise<number> {
  const result = await admin<{ count: string }>('select count(*) as count from location_proposal');
  return Number(result.rows[0]?.count);
}

/**
 * A refusal of the function: its SQLSTATE, and that its message holds none of the values given, so that
 * neither a log line nor an answer made from it carries what a visitor typed.
 */
async function expectRefused(
  given: Call,
  codes: readonly string[],
  values: readonly string[],
): Promise<void> {
  const before = await messageCount();
  const beforeProposals = await proposalCount();
  const error = await rejection(call(given));
  expect(codes).toContain(codeOf(error));
  const message = error instanceof Error ? error.message : String(error);
  for (const value of values) expect(message).not.toContain(value);
  expect(await messageCount()).toBe(before);
  expect(await proposalCount()).toBe(beforeProposals);
}

/**
 * A refusal of the function for one argument (ruling 17): SQLSTATE 22023 alone, a message that names the
 * argument, and none of the values given in it.
 */
async function expectArgumentRefused(
  given: Call,
  argument: string,
  values: readonly string[],
): Promise<void> {
  await expectRefused(given, [INVALID_PARAMETER], values);
  const error = await rejection(call(given));
  const message = error instanceof Error ? error.message : String(error);
  expect(message).toContain(`argument ${argument} `);
}

describe('test 9: submit_contact_message as web_ro', () => {
  test(
    'stores a message to general with the addressee coordinator, new, unassigned, not spam',
    async () => {
      const submission = randomUUID();
      expect(
        await call({ submission, email: 'ana.general@example.org', name: 'Ana Example' }),
      ).toBe('stored');

      const [stored, ...more] = await messagesOf(submission);
      expect(more).toEqual([]);
      expect(stored).toMatchObject({
        kind: 'message',
        route: 'general',
        addressed_person: null,
        addressed_role: 'coordinator',
        locale: 'ro',
        name: 'Ana Example',
        email: 'ana.general@example.org',
        body: MESSAGE_BODY,
        status: 'new',
        assignee: null,
        spam_at: null,
        version: 1,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    "stores a message to a listed route with that route's addressee",
    async () => {
      const submission = randomUUID();
      expect(await call({ submission, route: LISTED_ROUTE, locale: 'es' })).toBe('stored');

      const [stored] = await messagesOf(submission);
      expect(stored).toMatchObject({
        route: LISTED_ROUTE,
        addressed_person: null,
        addressed_role: 'director',
        locale: 'es',
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stores a proposal with its fields under the route location and its addressee, whatever route is given',
    async () => {
      const submission = randomUUID();
      expect(
        await call({
          submission,
          kind: 'location',
          route: 'general',
          body: 'This text is not kept for a proposal.',
          location: { ...PROPOSAL, site: 'other', site_detail: 'Curtea bisericii din centru' },
        }),
      ).toBe('stored');

      const [stored] = await messagesOf(submission);
      expect(stored).toMatchObject({
        kind: 'location',
        route: 'location',
        addressed_person: null,
        addressed_role: 'coordinator',
        body: null,
        status: 'new',
      });
      if (stored === undefined) throw new Error('The proposal was not stored.');
      const fields = await admin(
        `select kind, phone, country, region, place, site, site_detail, aim, reason
           from location_proposal where message_id = $1`,
        [stored.id],
      );
      expect(fields.rows).toEqual([
        {
          kind: 'location',
          phone: PROPOSAL.phone,
          country: 'RO',
          region: PROPOSAL.region,
          place: PROPOSAL.place,
          site: 'other',
          site_detail: 'Curtea bisericii din centru',
          aim: PROPOSAL.aim,
          reason: PROPOSAL.reason,
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'stores a proposal of one text with no reason, and holds a reason that is given to its limits (0080)',
    async () => {
      const { reason, ...one } = PROPOSAL;
      const submission = randomUUID();
      expect(await call({ submission, kind: 'location', location: one })).toBe('stored');
      const [stored] = await messagesOf(submission);
      const fields = await admin(
        'select aim, reason from location_proposal where message_id = $1',
        [stored?.id],
      );
      expect(fields.rows).toEqual([{ aim: PROPOSAL.aim, reason: null }]);

      for (const given of ['', 'too short', `${reason}\u0007`, 'a'.repeat(2001)]) {
        const refused = randomUUID();
        await expect(
          call({ submission: refused, kind: 'location', location: { ...one, reason: given } }),
        ).rejects.toMatchObject({ code: '22023' });
        expect(await messagesOf(refused)).toEqual([]);
      }
      // The one text is asked for still.
      const { aim, ...none } = one;
      expect(aim).not.toBe('');
      await expect(
        call({ submission: randomUUID(), kind: 'location', location: none }),
      ).rejects.toMatchObject({ code: '22023' });
    },
    LONG_TIMEOUT,
  );

  test(
    "copies the route's addressee when it is stored, so that changing the route later moves no message",
    async () => {
      const submission = randomUUID();
      expect(await call({ submission, route: LISTED_ROUTE })).toBe('stored');
      await admin(
        `update contact_route set addressed_role = 'coordinator', version = version + 1 where key = $1`,
        [LISTED_ROUTE],
      );
      try {
        const [stored] = await messagesOf(submission);
        expect(stored?.addressed_role).toBe('director');
      } finally {
        await admin(
          `update contact_route set addressed_role = 'director', version = version + 1 where key = $1`,
          [LISTED_ROUTE],
        );
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'answers duplicate to a submission id seen before and stores no second row',
    async () => {
      const submission = randomUUID();
      expect(await call({ submission })).toBe('stored');
      expect(await call({ submission, name: 'Another Example', body: 'Another text here.' })).toBe(
        'duplicate',
      );
      expect(
        await call({
          submission,
          kind: 'location',
          body: null,
          location: { ...PROPOSAL },
        }),
      ).toBe('duplicate');

      const stored = await messagesOf(submission);
      expect(stored).toHaveLength(1);
      expect(stored[0]?.name).toBe('Ana Example');
      expect(stored[0]?.kind).toBe('message');
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses an unknown route with 22023, naming the argument and not its value',
    async () => {
      await expectRefused({ route: 'zz_unknown_route' }, [INVALID_PARAMETER], ['zz_unknown_route']);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses an unlisted route for a message, location included, with 22023',
    async () => {
      await expectRefused({ route: UNLISTED_ROUTE }, [INVALID_PARAMETER], [UNLISTED_ROUTE]);
      await expectRefused({ route: 'location' }, [INVALID_PARAMETER], []);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a proposal without its fields, and a message with them, with 22023',
    async () => {
      await expectRefused(
        { kind: 'location', body: null, location: null },
        [INVALID_PARAMETER],
        [],
      );
      await expectRefused(
        { kind: 'message', location: { ...PROPOSAL } },
        [INVALID_PARAMETER],
        [PROPOSAL.place],
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses an unknown kind with 22023',
    async () => {
      await expectRefused({ kind: 'zz_kind_given' }, [INVALID_PARAMETER], ['zz_kind_given']);
      await expectRefused({ kind: null }, [INVALID_PARAMETER], []);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a message with a body of 9 code points, and its message holds no value given',
    async () => {
      // Nine code points, each a Romanian letter of two bytes: the limit counts code points.
      const body = 'ăîșțâăîșț';
      expect(Array.from(body)).toHaveLength(9);
      // The function checks the length itself (ruling 17), before the table's check would refuse it
      // with 23514 and the row in its detail.
      await expectArgumentRefused({ body }, 'body', [body]);
      // Ten pass: the limit is not one more.
      expect(await call({ body: `${body}ă` })).toBe('stored');
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a name out of its limits with 22023, naming the argument and not its value',
    async () => {
      const long = 'Ana Exemplu '.repeat(7);
      expect(Array.from(long)).toHaveLength(84);
      await expectArgumentRefused({ name: long }, 'name', [long]);
      await expectArgumentRefused({ name: '' }, 'name', []);
      await expectArgumentRefused({ name: 'Ana\nExemplu' }, 'name', ['Ana\nExemplu']);
      // Eighty pass: the limit is not one less.
      expect(await call({ name: 'Ă'.repeat(80) })).toBe('stored');
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses an address that is not one with 22023, naming the argument and not its value',
    async () => {
      for (const email of ['ana.example.org', `ana@${'e'.repeat(250)}.org`]) {
        await expectArgumentRefused({ email }, 'email', [email]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a language of no use on the platform with 22023, naming the argument and not its value',
    async () => {
      await expectArgumentRefused({ locale: 'zz' }, 'locale', ['zz']);
      await expectArgumentRefused({ locale: 'EN' }, 'locale', ['EN']);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a proposal with a field out of its limits with 22023, naming the argument and not the value',
    async () => {
      const proposal = (changes: Record<string, string>): Call => ({
        kind: 'location',
        body: null,
        location: { ...PROPOSAL, ...changes },
      });
      const place = 'Satul Exemplu '.repeat(9);
      expect(Array.from(place)).toHaveLength(126);
      await expectArgumentRefused(proposal({ place }), 'location', [place]);
      await expectArgumentRefused(proposal({ phone: '+40 712 abc' }), 'location', ['+40 712 abc']);
      await expectArgumentRefused(proposal({ aim: 'Scurt.' }), 'location', ['Scurt.']);
      await expectArgumentRefused(proposal({ country: 'Ro' }), 'location', [PROPOSAL.place]);
      await expectArgumentRefused(proposal({ site: 'other' }), 'location', [
        PROPOSAL.place,
        PROPOSAL.aim,
      ]);
      // The proposal as given passes: each refusal above is its one field.
      expect(await call(proposal({}))).toBe('stored');
    },
    LONG_TIMEOUT,
  );
});

describe('test 9: submitContact and readRoutes on a web_ro connection', () => {
  const MESSAGE: MessageFields = {
    name: 'Bogdan Example',
    email: 'bogdan@example.org',
    route: 'general',
    body: 'Aș vrea să ajut la misiunea de vară din satul nostru.',
  };

  const LOCATION: LocationFields = {
    name: 'Carmen Example',
    email: 'carmen@example.org',
    phone: '0712 345 678',
    country: 'ES',
    place: 'Pueblo Ejemplo',
    site: 'church',
    aim: 'Una semana de actividades con los niños del pueblo.',
    reason: 'La iglesia tiene un patio grande y libre en julio.',
  };

  test(
    'stores a message with its language, and answers duplicate the second time',
    async () => {
      const id = randomUUID();
      expect(
        await submitContact(web(), { id, kind: 'message', locale: 'ro', fields: MESSAGE }),
      ).toBe('stored');
      expect(
        await submitContact(web(), { id, kind: 'message', locale: 'ro', fields: MESSAGE }),
      ).toBe('duplicate');

      const stored = await messagesOf(id);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        kind: 'message',
        route: 'general',
        addressed_role: 'coordinator',
        locale: 'ro',
        name: MESSAGE.name,
        email: MESSAGE.email,
        body: MESSAGE.body,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stores a proposal with its fields, an optional field left out stored as null',
    async () => {
      const id = randomUUID();
      expect(
        await submitContact(web(), { id, kind: 'location', locale: 'es', fields: LOCATION }),
      ).toBe('stored');

      const [stored] = await messagesOf(id);
      expect(stored).toMatchObject({
        kind: 'location',
        route: 'location',
        addressed_role: 'coordinator',
        locale: 'es',
        name: LOCATION.name,
        email: LOCATION.email,
        body: null,
      });
      if (stored === undefined) throw new Error('The proposal was not stored.');
      const fields = await admin(
        `select phone, country, region, place, site, site_detail, aim, reason
           from location_proposal where message_id = $1`,
        [stored.id],
      );
      expect(fields.rows).toEqual([
        {
          phone: LOCATION.phone,
          country: 'ES',
          region: null,
          place: LOCATION.place,
          site: 'church',
          site_detail: null,
          aim: LOCATION.aim,
          reason: LOCATION.reason,
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    "turns the database's refusal into a ContactStoreError with its code, no cause and no value",
    async () => {
      const route = 'zz_route_typed';
      const error = await rejection(
        submitContact(web(), {
          id: randomUUID(),
          kind: 'message',
          locale: 'en',
          fields: { ...MESSAGE, route },
        }),
      );
      expect(error).toBeInstanceOf(ContactStoreError);
      expect((error as ContactStoreError).code).toBe(INVALID_PARAMETER);
      expect((error as Error).message).not.toContain(route);
      expect((error as Error).message).not.toContain(MESSAGE.email);
      expect((error as Error).cause).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test(
    'readRoutes gives the listed routes by key and label in their order, never an addressee',
    async () => {
      const routes = await readRoutes(web());
      expect(routes).toEqual([
        { key: 'general', label: null },
        {
          key: LISTED_ROUTE,
          label: { en: 'The leadership', ro: 'Conducerea', es: 'La dirección' },
        },
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('test 10: what web_ro reads', () => {
  for (const table of [
    'contact_message',
    'location_proposal',
    'contact_reply',
    'contact_route',
    'person',
    'role_assignment',
  ]) {
    test(
      `has no select on ${table}`,
      async () => {
        const error = await rejection(web().query(`select * from ${table} limit 1`));
        expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
      },
      LONG_TIMEOUT,
    );
  }

  test(
    'writes nothing into the contact tables but through the function',
    async () => {
      const insert = await rejection(
        web().query(
          `insert into contact_message (submission_id, kind, route, addressed_role, locale, name, email, body)
           values ($1, 'message', 'general', 'coordinator', 'en', 'Ana Example', 'ana@example.org', $2)`,
          [randomUUID(), MESSAGE_BODY],
        ),
      );
      expect(codeOf(insert)).toBe(INSUFFICIENT_PRIVILEGE);
      const route = await rejection(
        web().query(
          `insert into contact_route (key, label, addressed_role, position) values
             ('zz_web_route', '{"en": "A route"}', 'coordinator', 9)`,
        ),
      );
      expect(codeOf(route)).toBe(INSUFFICIENT_PRIVILEGE);
    },
    LONG_TIMEOUT,
  );

  test(
    'contact_route_public gives key, label and position of the listed routes and has no addressee column',
    async () => {
      const result = await web().query<{ key: string; label: unknown; position: number }>(
        'select * from contact_route_public order by position, key',
      );
      expect(result.fields.map((field) => field.name)).toEqual(['key', 'label', 'position']);
      expect(result.rows).toEqual([
        { key: 'general', label: null, position: 0 },
        {
          key: LISTED_ROUTE,
          label: { en: 'The leadership', ro: 'Conducerea', es: 'La dirección' },
          position: 2,
        },
      ]);

      for (const column of ['addressed_person', 'addressed_role', 'listed', 'built_in']) {
        const error = await rejection(
          web().query(`select ${column} from contact_route_public limit 1`),
        );
        expect([column, codeOf(error)]).toEqual([column, '42703']);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a route listed later appears there, and one unlisted again leaves it',
    async () => {
      await admin(`update contact_route set listed = true, version = version + 1 where key = $1`, [
        UNLISTED_ROUTE,
      ]);
      try {
        const listed = await web().query<{ key: string }>(
          'select key from contact_route_public order by key',
        );
        expect(listed.rows.map((row) => row.key)).toContain(UNLISTED_ROUTE);
      } finally {
        await admin(
          `update contact_route set listed = false, version = version + 1 where key = $1`,
          [UNLISTED_ROUTE],
        );
      }
      const after = await web().query<{ key: string }>('select key from contact_route_public');
      expect(after.rows.map((row) => row.key)).not.toContain(UNLISTED_ROUTE);
      expect(after.rows.map((row) => row.key)).not.toContain('location');
    },
    LONG_TIMEOUT,
  );
});
