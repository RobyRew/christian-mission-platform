/**
 * Acceptance tests 13, 14 and 15 of docs/slices/P1-09.md, part 1: the inbox's functions under a context
 * made by hand (decisions 5, 16 and 17; "As built: part 1" 1 and 8). Each change carries the version read,
 * writes one audit entry by field names and no record of a read; a reply is a row and a queued email in one
 * transaction; each list and each detail read writes one record of a read. The database is this file's own;
 * people and assignments are written through the superuser, messages through the public site's function.
 */
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type ActorContext, type Queryable, withContext } from '../../db/src/context.ts';
import { RecordError } from '../../db/src/records.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { createSmtpMailer, type Mailer } from '../../email/src/mailer.ts';
import { claimDue, markSent } from '../../email/src/outbox.ts';
import { type TemplateSettings } from '../../email/src/templates/render.ts';
import { type Catcher, startCatcher } from '../../email/src/testing/catcher.ts';
import {
  assign,
  assignablePeople,
  countMessages,
  type InboxFilter,
  InboxError,
  listMessages,
  markSpam,
  readMessage,
  reply,
  setStatus,
} from '../src/inbox.ts';

const LONG_TIMEOUT = 60_000;

const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://www.example.org';
const REPLY_TO = 'replies@example.org';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: [APP_ORIGIN, WEB_ORIGIN],
  appOrigin: APP_ORIGIN,
  replyTo: REPLY_TO,
};

const PEOPLE = {
  director: '5eed0109-0000-4000-8000-000000000301',
  coordinator: '5eed0109-0000-4000-8000-000000000302',
  treasurer: '5eed0109-0000-4000-8000-000000000303',
  missionary: '5eed0109-0000-4000-8000-000000000304',
  seasonCoordinator: '5eed0109-0000-4000-8000-000000000305',
} as const;

const SEASON = '5eed0109-0000-4000-8000-000000000311';
/** Routes of this file's own: to the role `treasurer`, to the Treasurer by id, to the Coordinator by id. */
const TREASURY_ROUTE = 'treasury';
const TREASURER_ROUTE = 'to_treasurer';
const COORDINATOR_ROUTE = 'to_coordinator';

/** The columns of the two tables a change may name. */
const MESSAGE_COLUMNS = [
  'id',
  'submission_id',
  'kind',
  'route',
  'addressed_person',
  'addressed_role',
  'locale',
  'name',
  'email',
  'body',
  'status',
  'assignee',
  'spam_at',
  'spam_by',
  'version',
  'created_at',
  'updated_at',
];
const REPLY_COLUMNS = ['id', 'message_id', 'author', 'body', 'outbox_id', 'created_at'];

/** The visitor's words: an email of a reply never carries them. */
const VISITOR_WORDS = 'Ne-ar plăcea o misiune în satul Exemplu, lângă râul Exemplu.';

let database: MigratedDatabase | undefined;
let appPool: pg.Pool | undefined;
let webPool: pg.Pool | undefined;
let workerPool: pg.Pool | undefined;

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

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

async function admin<T extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return withClient(db().urls.admin, (client) => client.query<T>(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase();
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });
  webPool = new pg.Pool({ connectionString: database.urls.web, max: 2 });
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 2 });
  await admin(
    `insert into season (id, slug, name, time_zone) values
       ($1, 'example-inbox-season', '{"en": "Example Inbox Season"}', 'Europe/Bucharest')`,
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
       ($1, 'director', 'org'), ($2, 'coordinator', 'org'), ($3, 'treasurer', 'org')`,
    [PEOPLE.director, PEOPLE.coordinator, PEOPLE.treasurer],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, season_id) values
       ($1, 'missionary', 'season', $3), ($2, 'coordinator', 'season', $3)`,
    [PEOPLE.missionary, PEOPLE.seasonCoordinator, SEASON],
  );
  await admin(
    `insert into contact_route (key, label, addressed_role, listed, position) values
       ($1, '{"en": "The treasury"}', 'treasurer', true, 1)`,
    [TREASURY_ROUTE],
  );
  await admin(
    `insert into contact_route (key, label, addressed_person, listed, position) values
       ($1, '{"en": "The Treasurer"}', $2, true, 2), ($3, '{"en": "The Coordinator"}', $4, true, 3)`,
    [TREASURER_ROUTE, PEOPLE.treasurer, COORDINATOR_ROUTE, PEOPLE.coordinator],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await appPool?.end();
  await webPool?.end();
  await workerPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

function expectInboxError(error: unknown, reason: InboxError['reason']): void {
  expect(error).toBeInstanceOf(InboxError);
  expect((error as InboxError).reason).toBe(reason);
}

interface Visitor {
  locale?: 'en' | 'ro' | 'es';
  email?: string;
  route?: string;
  kind?: 'message' | 'location';
  /** A proposal of the form that asks one text (0080): its reason is not given. */
  oneText?: boolean;
}

/** Why the place, in a proposal sent while the form asked it apart. */
const VISITOR_REASON = 'Biserica are o sală mare care stă goală vara.';

/** Stores a message through the public site's function and gives its id. */
async function newMessage(visitor: Visitor = {}): Promise<string> {
  const submission = randomUUID();
  const kind = visitor.kind ?? 'message';
  await web().query(
    `select submit_contact_message($1::uuid, $2, $3, $4, 'Elena Example', $5, $6, $7::jsonb)`,
    [
      submission,
      kind,
      visitor.route ?? 'general',
      visitor.locale ?? 'ro',
      visitor.email ?? 'elena@example.org',
      kind === 'message' ? VISITOR_WORDS : null,
      kind === 'location'
        ? JSON.stringify({
            country: 'RO',
            place: 'Satul Exemplu',
            site: 'church',
            aim: 'O săptămână de activități pentru cei mici din sat.',
            ...(visitor.oneText === true ? {} : { reason: VISITOR_REASON }),
          })
        : null,
    ],
  );
  const found = await admin<{ id: string }>(
    'select id from contact_message where submission_id = $1',
    [submission],
  );
  const id = found.rows[0]?.id;
  if (id === undefined) throw new Error('The message was not stored.');
  return id;
}

interface State {
  status: string;
  assignee: string | null;
  spam_at: Date | null;
  spam_by: string | null;
  version: number;
}

async function stateOf(id: string): Promise<State> {
  const found = await admin<State>(
    'select status, assignee, spam_at, spam_by, version from contact_message where id = $1',
    [id],
  );
  const row = found.rows[0];
  if (row === undefined) throw new Error('The message is gone.');
  return row;
}

function directorContext(): ActorContext {
  return {
    person: PEOPLE.director,
    purpose: 'inbox.manage',
    permissions: ['inbox.manage'],
    regions: [],
    seasons: [],
    teams: [],
  };
}

function treasurerContext(): ActorContext {
  return { ...directorContext(), person: PEOPLE.treasurer, conditions: ['addressed_to_actor'] };
}

async function asDirector<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext(app(), { actor: directorContext() }, work);
}

interface AuditEntry {
  actor_person: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
}

interface AccessEntry {
  actor_person: string | null;
  kind: string;
  subject: string;
  filter: Record<string, unknown>;
  row_count: number;
}

/** The highest ids of the two records: what a step adds is what lies above them. */
async function marks(): Promise<{ audit: string; access: string }> {
  const found = await admin<{ audit: string; access: string }>(
    `select coalesce((select max(id) from audit_event), 0)::text as audit,
            coalesce((select max(id) from data_access_event), 0)::text as access`,
  );
  const row = found.rows[0];
  if (row === undefined) throw new Error('The records gave no row.');
  return row;
}

async function auditSince(mark: string): Promise<AuditEntry[]> {
  const found = await admin<AuditEntry>(
    `select actor_person, action, entity, entity_id, fields from audit_event where id > $1 order by id`,
    [mark],
  );
  return found.rows;
}

async function accessSince(mark: string): Promise<AccessEntry[]> {
  const found = await admin<AccessEntry>(
    `select actor_person, kind, subject, filter, row_count from data_access_event where id > $1 order by id`,
    [mark],
  );
  return found.rows;
}

/**
 * The one audit entry a change wrote: by the Director, with the action named, the field names of the
 * table and no value given in the change.
 */
function expectOneEntry(
  entries: readonly AuditEntry[],
  action: string,
  columns: readonly string[],
  values: readonly string[],
): AuditEntry {
  expect(entries.map((entry) => entry.action)).toEqual([action]);
  const [entry] = entries;
  if (entry === undefined) throw new Error('No entry was written.');
  expect(entry.actor_person).toBe(PEOPLE.director);
  expect(entry.fields.length).toBeGreaterThan(0);
  for (const field of entry.fields) expect(columns).toContain(field);
  // The actor is the entry's own column; a value of the change appears nowhere else in it.
  const written = JSON.stringify({ ...entry, actor_person: undefined });
  for (const value of values) expect(written).not.toContain(value);
  return entry;
}

describe('test 13: setStatus, assign, markSpam and reply under a Director’s context', () => {
  test(
    'setStatus moves new to open against the version read and writes one entry naming status',
    async () => {
      const id = await newMessage();
      const mark = await marks();
      await asDirector((client) => setStatus(client, { id, status: 'open', expected: 1 }));

      expect(await stateOf(id)).toMatchObject({ status: 'open', version: 2 });
      const entry = expectOneEntry(
        await auditSince(mark.audit),
        'contact_message.status',
        MESSAGE_COLUMNS,
        ['open', VISITOR_WORDS],
      );
      expect(entry.entity_id).toBe(id);
      expect(entry.fields).toContain('status');
      expect(await accessSince(mark.access)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'setStatus refuses a stale version, a move back to new and the status the message has, changing nothing',
    async () => {
      const id = await newMessage();
      const fresh = await newMessage();
      await asDirector((client) => setStatus(client, { id, status: 'closed', expected: 1 }));
      const mark = await marks();

      expectInboxError(
        await rejection(
          asDirector((client) => setStatus(client, { id, status: 'open', expected: 1 })),
        ),
        'stale',
      );
      // A new message is not moved to new: nothing goes to new (decision 16).
      expectInboxError(
        await rejection(
          asDirector((client) => setStatus(client, { id: fresh, status: 'new', expected: 1 })),
        ),
        'transition',
      );
      expect(await stateOf(fresh)).toMatchObject({ status: 'new', version: 1 });
      expectInboxError(
        await rejection(
          asDirector((client) => setStatus(client, { id, status: 'new', expected: 2 })),
        ),
        'transition',
      );
      expectInboxError(
        await rejection(
          asDirector((client) => setStatus(client, { id, status: 'closed', expected: 2 })),
        ),
        'transition',
      );
      expect(await stateOf(id)).toMatchObject({ status: 'closed', version: 2 });
      expect(await auditSince(mark.audit)).toEqual([]);

      // Closed to open passes.
      await asDirector((client) => setStatus(client, { id, status: 'open', expected: 2 }));
      expect(await stateOf(id)).toMatchObject({ status: 'open', version: 3 });
    },
    LONG_TIMEOUT,
  );

  test(
    'a message the context cannot read is not_found to every change',
    async () => {
      const id = await newMessage();
      const asTreasurer = <T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
        withContext(app(), { actor: treasurerContext() }, work);
      expectInboxError(
        await rejection(
          asTreasurer((client) => setStatus(client, { id, status: 'open', expected: 1 })),
        ),
        'not_found',
      );
      expectInboxError(
        await rejection(asTreasurer((client) => markSpam(client, { id, spam: true, expected: 1 }))),
        'not_found',
      );
      expectInboxError(
        await rejection(
          asDirector((client) =>
            setStatus(client, { id: randomUUID(), status: 'open', expected: 1 }),
          ),
        ),
        'not_found',
      );
      expect(await stateOf(id)).toMatchObject({ status: 'new', version: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    'assign sets a reader as assignee, writes one entry naming assignee, and refuses a stale version',
    async () => {
      const id = await newMessage();
      const mark = await marks();
      await asDirector((client) =>
        assign(client, { id, assignee: PEOPLE.coordinator, expected: 1 }),
      );

      expect(await stateOf(id)).toMatchObject({ assignee: PEOPLE.coordinator, version: 2 });
      const entry = expectOneEntry(
        await auditSince(mark.audit),
        'contact_message.assign',
        MESSAGE_COLUMNS,
        [PEOPLE.coordinator],
      );
      expect(entry.entity_id).toBe(id);
      expect(entry.fields).toContain('assignee');

      expectInboxError(
        await rejection(
          asDirector((client) => assign(client, { id, assignee: PEOPLE.director, expected: 1 })),
        ),
        'stale',
      );
      expect(await stateOf(id)).toMatchObject({ assignee: PEOPLE.coordinator, version: 2 });

      // Unassigned again.
      await asDirector((client) => assign(client, { id, assignee: null, expected: 2 }));
      expect(await stateOf(id)).toMatchObject({ assignee: null, version: 3 });
    },
    LONG_TIMEOUT,
  );

  test(
    'assign refuses a person who cannot read the message, and accepts a Treasurer for one addressed to the role',
    async () => {
      const general = await newMessage();
      const mark = await marks();
      for (const person of [PEOPLE.treasurer, PEOPLE.missionary, randomUUID()]) {
        expectInboxError(
          await rejection(
            asDirector((client) => assign(client, { id: general, assignee: person, expected: 1 })),
          ),
          'assignee',
        );
      }
      expect(await stateOf(general)).toMatchObject({ assignee: null, version: 1 });
      expect(await auditSince(mark.audit)).toEqual([]);

      const toTreasury = await newMessage({ route: TREASURY_ROUTE });
      await asDirector((client) =>
        assign(client, { id: toTreasury, assignee: PEOPLE.treasurer, expected: 1 }),
      );
      expect(await stateOf(toTreasury)).toMatchObject({ assignee: PEOPLE.treasurer, version: 2 });
    },
    LONG_TIMEOUT,
  );

  test(
    'assign refuses a Coordinator of one season and takes a Coordinator of the organisation',
    async () => {
      // A Coordinator of one season holds inbox.manage for that season, and the inbox has no season
      // (ruling 15): such a person reads no message, whatever its addressee.
      for (const route of ['general', COORDINATOR_ROUTE, TREASURY_ROUTE]) {
        const id = await newMessage({ route });
        const mark = await marks();
        expectInboxError(
          await rejection(
            asDirector((client) =>
              assign(client, { id, assignee: PEOPLE.seasonCoordinator, expected: 1 }),
            ),
          ),
          'assignee',
        );
        expect(await stateOf(id)).toMatchObject({ assignee: null, version: 1 });
        expect(await auditSince(mark.audit)).toEqual([]);

        await asDirector((client) =>
          assign(client, { id, assignee: PEOPLE.coordinator, expected: 1 }),
        );
        expect(await stateOf(id)).toMatchObject({ assignee: PEOPLE.coordinator, version: 2 });
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a Treasurer is an assignee only of a message addressed to them or to their role',
    async () => {
      for (const route of [TREASURER_ROUTE, TREASURY_ROUTE]) {
        const id = await newMessage({ route });
        await asDirector((client) =>
          assign(client, { id, assignee: PEOPLE.treasurer, expected: 1 }),
        );
        expect(await stateOf(id)).toMatchObject({ assignee: PEOPLE.treasurer, version: 2 });
      }
      for (const route of ['general', COORDINATOR_ROUTE]) {
        const id = await newMessage({ route });
        expectInboxError(
          await rejection(
            asDirector((client) => assign(client, { id, assignee: PEOPLE.treasurer, expected: 1 })),
          ),
          'assignee',
        );
        expect(await stateOf(id)).toMatchObject({ assignee: null, version: 1 });
      }
      // A proposal goes to the route `location`, addressed to the role `coordinator`.
      const proposal = await newMessage({ kind: 'location' });
      expectInboxError(
        await rejection(
          asDirector((client) =>
            assign(client, { id: proposal, assignee: PEOPLE.treasurer, expected: 1 }),
          ),
        ),
        'assignee',
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'assignablePeople names those a message is open to, under the caller’s own reading, and records it',
    async () => {
      const everyPlain = [PEOPLE.director, PEOPLE.coordinator];
      const toCoordinators = await newMessage();
      const toTreasurer = await newMessage({ route: TREASURER_ROUTE });
      const ids = (people: readonly { person: string }[]): string[] =>
        people.map((entry) => entry.person).sort();

      const mark = await marks();
      const first = await asDirector((client) => assignablePeople(client, toCoordinators));
      expect(ids(first)).toEqual([...everyPlain].sort());
      expect(first.every((entry) => entry.givenName !== '' && entry.familyName !== '')).toBe(true);
      expect(
        ids(await asDirector((client) => assignablePeople(client, toTreasurer.toUpperCase()))),
      ).toEqual([...everyPlain, PEOPLE.treasurer].sort());
      expect(
        (await accessSince(mark.access)).map((entry) => [entry.subject, entry.filter]),
      ).toEqual([
        ['contact_message_readers', { id: toCoordinators }],
        ['contact_message_readers', { id: toTreasurer }],
      ]);

      // A message the caller cannot read, an id of none and a text that is no id name nobody.
      const after = await marks();
      const asTreasurer = <T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
        withContext(app(), { actor: treasurerContext() }, work);
      expect(await asTreasurer((client) => assignablePeople(client, toCoordinators))).toEqual([]);
      expect(await asDirector((client) => assignablePeople(client, randomUUID()))).toEqual([]);
      expect(await asDirector((client) => assignablePeople(client, 'not-an-id'))).toEqual([]);
      expect(await accessSince(after.access)).toEqual([]);
      expect(ids(await asTreasurer((client) => assignablePeople(client, toTreasurer)))).toEqual(
        [...everyPlain, PEOPLE.treasurer].sort(),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'assign to the assignee the message has changes and records nothing',
    async () => {
      const id = await newMessage();
      await asDirector((client) =>
        assign(client, { id, assignee: PEOPLE.coordinator, expected: 1 }),
      );
      const mark = await marks();
      await asDirector((client) =>
        assign(client, { id, assignee: PEOPLE.coordinator, expected: 2 }),
      );
      expect(await stateOf(id)).toMatchObject({ assignee: PEOPLE.coordinator, version: 2 });
      expect(await auditSince(mark.audit)).toEqual([]);
      expect(await accessSince(mark.access)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'markSpam closes the message, sets who marked it, writes one entry, and lifting it keeps it closed',
    async () => {
      const id = await newMessage();
      await asDirector((client) => setStatus(client, { id, status: 'open', expected: 1 }));
      const mark = await marks();
      await asDirector((client) => markSpam(client, { id, spam: true, expected: 2 }));

      const marked = await stateOf(id);
      expect(marked).toMatchObject({ status: 'closed', spam_by: PEOPLE.director, version: 3 });
      expect(marked.spam_at).toBeInstanceOf(Date);
      const entry = expectOneEntry(
        await auditSince(mark.audit),
        'contact_message.spam',
        MESSAGE_COLUMNS,
        [PEOPLE.director],
      );
      expect(entry.entity_id).toBe(id);
      expect(await accessSince(mark.access)).toEqual([]);

      expectInboxError(
        await rejection(asDirector((client) => markSpam(client, { id, spam: false, expected: 2 }))),
        'stale',
      );

      const lifted = await marks();
      await asDirector((client) => markSpam(client, { id, spam: false, expected: 3 }));
      expect(await stateOf(id)).toMatchObject({
        status: 'closed',
        spam_at: null,
        spam_by: null,
        version: 4,
      });
      expectOneEntry(await auditSince(lifted.audit), 'contact_message.spam', MESSAGE_COLUMNS, []);
    },
    LONG_TIMEOUT,
  );

  test(
    'markSpam to the mark the message has changes and records nothing',
    async () => {
      const id = await newMessage();
      const mark = await marks();
      await asDirector((client) => markSpam(client, { id, spam: false, expected: 1 }));
      expect(await stateOf(id)).toMatchObject({ status: 'new', spam_at: null, version: 1 });
      await asDirector((client) => markSpam(client, { id, spam: true, expected: 1 }));
      const after = await marks();
      await asDirector((client) => markSpam(client, { id, spam: true, expected: 2 }));
      expect(await stateOf(id)).toMatchObject({ status: 'closed', version: 2 });
      expect(await auditSince(after.audit)).toEqual([]);
      expect((await auditSince(mark.audit)).map((entry) => entry.action)).toEqual([
        'contact_message.spam',
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'reopening a message marked spam is refused as spam',
    async () => {
      const id = await newMessage();
      await asDirector((client) => markSpam(client, { id, spam: true, expected: 1 }));
      expectInboxError(
        await rejection(
          asDirector((client) => setStatus(client, { id, status: 'open', expected: 2 })),
        ),
        'spam',
      );
      expect(await stateOf(id)).toMatchObject({ status: 'closed', version: 2 });
    },
    LONG_TIMEOUT,
  );

  test(
    'a reply to a message marked spam is refused as spam, and to a closed one as closed, leaving no row',
    async () => {
      const spam = await newMessage();
      await asDirector((client) => markSpam(client, { id: spam, spam: true, expected: 1 }));
      const closed = await newMessage();
      await asDirector((client) =>
        setStatus(client, { id: closed, status: 'closed', expected: 1 }),
      );
      const before = await countsOf([spam, closed]);
      const mark = await marks();

      expectInboxError(
        await rejection(
          asDirector((client) =>
            reply(client, { id: spam, body: 'Mulțumim pentru mesaj.', expected: 2 }, SETTINGS),
          ),
        ),
        'spam',
      );
      expectInboxError(
        await rejection(
          asDirector((client) =>
            reply(client, { id: closed, body: 'Mulțumim pentru mesaj.', expected: 2 }, SETTINGS),
          ),
        ),
        'closed',
      );
      expect(await countsOf([spam, closed])).toEqual(before);
      expect(await auditSince(mark.audit)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'reply writes one entry naming the fields of the reply, sets new to open and raises the version',
    async () => {
      const id = await newMessage();
      const mark = await marks();
      await asDirector((client) =>
        reply(client, { id, body: 'Vă mulțumim, revenim cu detalii.', expected: 1 }, SETTINGS),
      );
      expect(await stateOf(id)).toMatchObject({ status: 'open', version: 2 });
      const entries = await auditSince(mark.audit);
      // The reply's own columns, or the message's it changes beside them.
      const entry = expectOneEntry(
        entries,
        'contact_reply.create',
        [...REPLY_COLUMNS, ...MESSAGE_COLUMNS],
        ['Vă mulțumim, revenim cu detalii.', 'elena@example.org'],
      );
      const replyId = (
        await admin<{ id: string }>('select id from contact_reply where message_id = $1', [id])
      ).rows[0]?.id;
      expect([id, replyId]).toContain(entry.entity_id);
      expect(await accessSince(mark.access)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'reply always raises the version, so a second reply from the same reading is stale',
    async () => {
      const id = await newMessage();
      await asDirector((client) => setStatus(client, { id, status: 'open', expected: 1 }));
      await asDirector((client) =>
        reply(client, { id, body: 'Primul răspuns.', expected: 2 }, SETTINGS),
      );
      expect(await stateOf(id)).toMatchObject({ status: 'open', version: 3 });
      expectInboxError(
        await rejection(
          asDirector((client) =>
            reply(client, { id, body: 'Al doilea răspuns.', expected: 2 }, SETTINGS),
          ),
        ),
        'stale',
      );
      expect((await countsOf([id])).replies).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 14: a reply and its email.
// ---------------------------------------------------------------------------------------------------------

/** The replies to the messages and every row of the outbox. */
async function countsOf(ids: readonly string[]): Promise<{ replies: number; outbox: number }> {
  const found = await admin<{ replies: string; outbox: string }>(
    `select (select count(*) from contact_reply where message_id = any ($1::uuid[]))::text as replies,
            (select count(*) from email_outbox)::text as outbox`,
    [ids],
  );
  const row = found.rows[0];
  return { replies: Number(row?.replies), outbox: Number(row?.outbox) };
}

interface OutboxRow {
  id: string;
  kind: string;
  recipient: string;
  locale: string;
  reply_to: string | null;
  state: string;
  body_text: string;
  body_html: string;
  queued_by_person: string | null;
}

describe('test 14: reply writes the reply and its email in one transaction', () => {
  let catcher: Catcher | undefined;
  let mailer: Mailer | undefined;

  beforeAll(async () => {
    catcher = await startCatcher();
    mailer = createSmtpMailer({ host: '127.0.0.1', port: catcher.port, secure: false });
  });

  afterAll(async () => {
    await mailer?.close();
    await catcher?.close();
  });

  function caught(): Catcher {
    if (catcher === undefined) throw new Error('The catcher is missing.');
    return catcher;
  }

  function sender(): Mailer {
    if (mailer === undefined) throw new Error('The mailer is missing.');
    return mailer;
  }

  const REPLY_WORDS = 'Vă mulțumim pentru propunere. Vom vizita satul în primăvară.';

  test(
    "writes the reply and one outbox row of kind contact.reply to the message's address in its language, with the reply-to",
    async () => {
      await admin('delete from email_outbox');
      const id = await newMessage({ locale: 'es', email: 'rosa.example@example.org' });
      await asDirector((client) => reply(client, { id, body: REPLY_WORDS, expected: 1 }, SETTINGS));

      const replies = await admin<{ author: string; body: string; outbox_id: string }>(
        'select author, body, outbox_id from contact_reply where message_id = $1',
        [id],
      );
      expect(replies.rows).toHaveLength(1);
      const [stored] = replies.rows;
      expect(stored).toMatchObject({ author: PEOPLE.director, body: REPLY_WORDS });

      const outbox = await admin<OutboxRow>(
        `select id, kind, recipient, locale, reply_to, state, body_text, body_html, queued_by_person
           from email_outbox`,
      );
      expect(outbox.rows).toHaveLength(1);
      const [row] = outbox.rows;
      expect(row).toMatchObject({
        id: stored?.outbox_id,
        kind: 'contact.reply',
        recipient: 'rosa.example@example.org',
        locale: 'es',
        reply_to: REPLY_TO,
        state: 'queued',
        queued_by_person: PEOPLE.director,
      });
      expect(row?.body_text).toContain('Vom vizita satul în primăvară.');
      expect(row?.body_text).not.toContain(VISITOR_WORDS);
      expect(row?.body_html).not.toContain('râul Exemplu');
    },
    LONG_TIMEOUT,
  );

  test(
    'a body the template refuses leaves neither the reply nor an outbox row, and the message as it was',
    async () => {
      const id = await newMessage();
      const before = await countsOf([id]);
      const mark = await marks();
      // One paragraph of 1,001 code points: the entry holds a paragraph to 1,000 (decision 17).
      const tooLong = 'ă'.repeat(1001);
      expectInboxError(
        await rejection(
          asDirector((client) => reply(client, { id, body: tooLong, expected: 1 }, SETTINGS)),
        ),
        'body',
      );
      // Nine paragraphs: the entry holds 8.
      const tooMany = Array.from(
        { length: 9 },
        (_, index) => `Paragraful ${String(index + 1)}.`,
      ).join('\n\n');
      expectInboxError(
        await rejection(
          asDirector((client) => reply(client, { id, body: tooMany, expected: 1 }, SETTINGS)),
        ),
        'body',
      );
      expect(await countsOf([id])).toEqual(before);
      expect(await stateOf(id)).toMatchObject({ status: 'new', version: 1 });
      expect(await auditSince(mark.audit)).toEqual([]);

      // At the limits it passes: 8 paragraphs, one of 1,000 code points.
      const atLimit = ['ă'.repeat(1000), ...Array.from({ length: 7 }, () => 'Un paragraf.')].join(
        '\n\n',
      );
      await asDirector((client) => reply(client, { id, body: atLimit, expected: 1 }, SETTINGS));
      expect(await countsOf([id])).toEqual({
        replies: before.replies + 1,
        outbox: before.outbox + 1,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a failure after the reply in the same transaction leaves neither row',
    async () => {
      const id = await newMessage();
      const before = await countsOf([id]);
      const error = await rejection(
        asDirector(async (client) => {
          await reply(client, { id, body: 'Un răspuns care nu pleacă.', expected: 1 }, SETTINGS);
          throw new Error('the caller failed after the reply');
        }),
      );
      expect((error as Error).message).toBe('the caller failed after the reply');
      expect(await countsOf([id])).toEqual(before);
      expect(await stateOf(id)).toMatchObject({ status: 'new', version: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    "read through the mail catcher, the email holds the reply's words and not the visitor's message",
    async () => {
      await admin('delete from email_outbox');
      const id = await newMessage({ email: 'mihai.example@example.org' });
      await asDirector((client) => reply(client, { id, body: REPLY_WORDS, expected: 1 }, SETTINGS));

      // The outbox's lane statements in the order the worker runs them (P0-08): claim under
      // `mail-delivery`, send, write the outcome.
      const now = new Date(Date.now() + 60_000);
      const claimed = await withContext(worker(), { system: 'mail-delivery' }, (client) =>
        claimDue(client, 5, now),
      );
      expect(claimed).toHaveLength(1);
      const [row] = claimed;
      if (row === undefined) throw new Error('Nothing was claimed.');
      expect(row.kind).toBe('contact.reply');
      expect(row.replyTo).toBe(REPLY_TO);
      const before = caught().messages().length;
      const result = await sender().send({
        id: row.id,
        from: { name: SETTINGS.orgName, address: 'missions@example.org' },
        to: row.recipient,
        ...(row.replyTo === undefined ? {} : { replyTo: row.replyTo }),
        subject: row.subject,
        text: row.text,
        html: row.html,
      });
      if (result.outcome !== 'sent') throw new Error('The catcher did not take the message.');
      await withContext(worker(), { system: 'mail-delivery' }, (client) =>
        markSent(client, row.id, result.providerId, now),
      );

      const [email] = (await caught().waitFor(before + 1)).slice(before);
      if (email === undefined) throw new Error('No email arrived.');
      expect(email.envelope.to).toEqual(['mihai.example@example.org']);
      expect(email.headers.find((header) => header.key === 'reply-to')?.value).toContain(REPLY_TO);
      expect(email.text).toContain('Vom vizita satul în primăvară.');
      expect(email.html).toContain('Vom vizita satul');
      for (const part of [email.text ?? '', email.html ?? '', email.subject ?? '']) {
        expect(part).not.toContain(VISITOR_WORDS);
        expect(part).not.toContain('râul Exemplu');
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 15: the records of a read.
// ---------------------------------------------------------------------------------------------------------

describe('a proposal in the inbox, of one text or of two (0082_place_reason.sql)', () => {
  test(
    'one text is given with no reason, and a proposal sent before with both, as they were sent',
    async () => {
      const one = await newMessage({ kind: 'location', oneText: true });
      const two = await newMessage({ kind: 'location' });
      const read = async (id: string) =>
        (await asDirector((client) => readMessage(client, id)))?.proposal;
      const aim = 'O săptămână de activități pentru cei mici din sat.';
      expect(await read(one)).toMatchObject({ aim, reason: null });
      expect(await read(two)).toMatchObject({ aim, reason: VISITOR_REASON });
    },
    LONG_TIMEOUT,
  );

  test(
    'it is kept as it was sent: no reason is added to it after',
    async () => {
      const one = await newMessage({ kind: 'location', oneText: true });
      await expect(
        admin('update location_proposal set reason = $2 where message_id = $1', [
          one,
          VISITOR_REASON,
        ]),
      ).rejects.toMatchObject({ code: '23514', constraint: 'location_proposal_guard' });
    },
    LONG_TIMEOUT,
  );
});

describe('test 15: listMessages and readMessage write one record of a read each', () => {
  test(
    'listMessages writes one data_access_event with its filter and the row count, and no audit entry',
    async () => {
      const proposal = await newMessage({ kind: 'location' });
      const mark = await marks();
      const filter: InboxFilter = { status: 'new', kind: 'location' };
      const listed = await asDirector((client) => listMessages(client, filter));

      expect(listed.rows.map((row) => row.id)).toContain(proposal);
      for (const row of listed.rows) expect([row.kind, row.status]).toEqual(['location', 'new']);
      const entries = await accessSince(mark.access);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        actor_person: PEOPLE.director,
        kind: 'read',
        subject: 'contact_message',
        row_count: listed.rows.length,
      });
      // Whether spam was left out is recorded with every read, asked for or not (ruling 18).
      expect(entries[0]?.filter).toEqual({ status: 'new', kind: 'location', spam: false });
      expect(await auditSince(mark.audit)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'listMessages leaves a message marked spam out unless asked for, and records each reading',
    async () => {
      const spam = await newMessage();
      await asDirector((client) => markSpam(client, { id: spam, spam: true, expected: 1 }));
      const mark = await marks();
      const plain = await asDirector((client) => listMessages(client, {}));
      const asked = await asDirector((client) => listMessages(client, { spam: true }));

      expect(plain.rows.map((row) => row.id)).not.toContain(spam);
      expect(asked.rows.map((row) => row.id)).toContain(spam);
      for (const row of asked.rows) expect(row.spam).toBe(true);
      const entries = await accessSince(mark.access);
      expect(entries.map((entry) => entry.row_count)).toEqual([
        plain.rows.length,
        asked.rows.length,
      ]);
      expect(entries.map((entry) => entry.filter)).toEqual([{ spam: false }, { spam: true }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'listMessages under a Treasurer’s conditional context lists only what is addressed to them, and records that count',
    async () => {
      const toTreasury = await newMessage({ route: TREASURY_ROUTE });
      const general = await newMessage();
      const mark = await marks();
      const listed = await withContext(app(), { actor: treasurerContext() }, (client) =>
        listMessages(client, {}),
      );
      const ids = listed.rows.map((row) => row.id);
      expect(ids).toContain(toTreasury);
      expect(ids).not.toContain(general);
      // Addressed to the role, or to the Treasurer by id (the route of this file's own).
      for (const row of listed.rows) {
        expect(row.addressedRole === 'treasurer' || row.addressedPerson === PEOPLE.treasurer).toBe(
          true,
        );
      }
      const entries = await accessSince(mark.access);
      expect(entries.map((entry) => [entry.actor_person, entry.row_count, entry.filter])).toEqual([
        [PEOPLE.treasurer, listed.rows.length, { spam: false }],
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'readMessage writes one data_access_event naming the message and the row count',
    async () => {
      const id = await newMessage();
      const mark = await marks();
      const detail = await asDirector((client) => readMessage(client, id));

      expect(detail).not.toBeNull();
      const entries = await accessSince(mark.access);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        actor_person: PEOPLE.director,
        kind: 'read',
        subject: 'contact_message',
        row_count: 1,
      });
      expect(Object.values(entries[0]?.filter ?? {})).toContain(id);
      expect(await auditSince(mark.audit)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'readMessage of a message the context cannot read gives null and records a count of 0',
    async () => {
      const general = await newMessage();
      const mark = await marks();
      const detail = await withContext(app(), { actor: treasurerContext() }, (client) =>
        readMessage(client, general),
      );
      expect(detail).toBeNull();
      const entries = await accessSince(mark.access);
      expect(entries.map((entry) => [entry.subject, entry.row_count])).toEqual([
        ['contact_message', 0],
      ]);
    },
    LONG_TIMEOUT,
  );

  /** A connection that records every statement and answers none: a refusal must come before any. */
  function recordingClient(): { client: Queryable; query: ReturnType<typeof vi.fn> } {
    const query = vi.fn(() => Promise.resolve({ rows: [], rowCount: 0 }));
    return { client: { query }, query };
  }

  const REFUSED_FILTERS: readonly [string, unknown][] = [
    ['an assignee in free text', { assignee: 'Elena Example from the village' }],
    ['a search in free text', { search: 'satul Exemplu' }],
    ['an unknown status', { status: 'pending' }],
    ['an unknown kind', { kind: 'complaint' }],
    ['a page that is not a whole number', { page: 1.5 }],
    ['spam as text', { spam: 'yes' }],
  ];

  for (const [what, filter] of REFUSED_FILTERS) {
    test(
      `listMessages refuses ${what} with RecordError('filter') before any statement`,
      async () => {
        const { client, query } = recordingClient();
        const error = await rejection(listMessages(client, filter as InboxFilter));
        expect(error).toBeInstanceOf(RecordError);
        expect((error as RecordError).reason).toBe('filter');
        expect((error as Error).message).not.toContain('Exemplu');
        expect(query).not.toHaveBeenCalled();
      },
      LONG_TIMEOUT,
    );
  }

  test(
    'listMessages records spam false when the filter gives it, beside the other names given',
    async () => {
      const mark = await marks();
      await asDirector((client) =>
        listMessages(client, { spam: false, assignee: 'none', page: 2 }),
      );
      const entries = await accessSince(mark.access);
      expect(entries.map((entry) => entry.filter)).toEqual([
        { spam: false, assignee: 'none', page: 2 },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a filter refused against the database writes no record of a read',
    async () => {
      const mark = await marks();
      const error = await rejection(
        asDirector((client) => listMessages(client, { assignee: 'Elena Example' })),
      );
      expect(error).toBeInstanceOf(RecordError);
      expect(await accessSince(mark.access)).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('what waits for an answer (docs/slices/P1-23.md, section 10)', () => {
  const asTreasurer = <T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
    withContext(app(), { actor: treasurerContext() }, work);

  test(
    'stands first in the list, then what was answered, then what was closed without an answer, each newest first',
    async () => {
      // One after the other, so that the age of each is another.
      const closed = await newMessage({ route: TREASURY_ROUTE });
      const waiting = await newMessage({ route: TREASURY_ROUTE });
      const answered = await newMessage({ route: TREASURY_ROUTE });
      const taken = await newMessage({ route: TREASURY_ROUTE });
      await asDirector((client) =>
        setStatus(client, { id: closed, status: 'closed', expected: 1 }),
      );
      await asDirector((client) =>
        assign(client, { id: taken, assignee: PEOPLE.treasurer, expected: 1 }),
      );
      await asDirector((client) => setStatus(client, { id: taken, status: 'open', expected: 2 }));
      await asTreasurer((client) =>
        reply(client, { id: answered, body: 'An example answer.', expected: 1 }, SETTINGS),
      );
      const mine = [closed, waiting, answered, taken];
      for (const as of [asDirector, asTreasurer]) {
        const { rows } = await as((client) => listMessages(client, {}));
        const found = rows.filter((row) => mine.includes(row.id));
        expect(found.map(({ id }) => id)).toEqual([taken, waiting, answered, closed]);
        expect(found.map(({ toAnswer }) => toAnswer)).toEqual([true, true, false, false]);
        expect(found.map(({ answeredBy }) => answeredBy)).toEqual([
          null,
          null,
          PEOPLE.treasurer,
          null,
        ]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'says who wrote the last reply',
    async () => {
      const id = await newMessage({ route: TREASURY_ROUTE });
      await asTreasurer((client) =>
        reply(client, { id, body: 'The first example answer.', expected: 1 }, SETTINGS),
      );
      await asDirector((client) =>
        reply(client, { id, body: 'The second example answer.', expected: 2 }, SETTINGS),
      );
      const { rows } = await asDirector((client) => listMessages(client, {}));
      expect(rows.find((row) => row.id === id)).toMatchObject({
        toAnswer: false,
        answeredBy: PEOPLE.director,
        replies: 2,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is counted in what the context reads and among the reader’s own, without a record of a read',
    async () => {
      const before = {
        director: await asDirector(countMessages),
        treasurer: await asTreasurer(countMessages),
      };
      const toTeam = await newMessage();
      const own = await newMessage({ route: TREASURY_ROUTE });
      const spam = await newMessage({ route: TREASURY_ROUTE });
      await asDirector((client) =>
        assign(client, { id: own, assignee: PEOPLE.treasurer, expected: 1 }),
      );
      await asDirector((client) => markSpam(client, { id: spam, spam: true, expected: 1 }));
      const mark = await marks();
      const director = await asDirector(countMessages);
      const treasurer = await asTreasurer(countMessages);
      expect(await accessSince(mark.access)).toEqual([]);
      expect(director.toAnswer - before.director.toAnswer).toBe(2);
      expect(director.mine).toBe(before.director.mine);
      // The message to the team is not among what a Treasurer reads.
      expect(treasurer.toAnswer - before.treasurer.toAnswer).toBe(1);
      expect(treasurer.mine - before.treasurer.mine).toBe(1);

      await asTreasurer((client) =>
        reply(client, { id: own, body: 'An example answer.', expected: 2 }, SETTINGS),
      );
      const after = await asTreasurer(countMessages);
      expect(after.toAnswer).toBe(before.treasurer.toAnswer);
      expect(after.mine).toBe(before.treasurer.mine);
      expect(after.lastReply).toBeInstanceOf(Date);
      expect((await asDirector(countMessages)).toAnswer - before.director.toAnswer).toBe(1);
      expect((await stateOf(toTeam)).status).toBe('new');
    },
    LONG_TIMEOUT,
  );
});
