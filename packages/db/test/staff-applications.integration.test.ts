/**
 * Acceptance test 27 of docs/slices/P1-13.md, and what 0031_staff_applications.sql holds by itself: the text
 * as it is compared, the rule of reach as a function, the two new tables against the list of classes and
 * the rights of the other roles, the permission against the code, the checks of the changed tables, and
 * what the owner's functions and policies give and to whom.
 *
 * No function of a package is called: every answer here is a statement's.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { contextsFor } from '../../core/src/access/authorize.ts';
import { PERMISSION_KEYS, PERMISSIONS } from '../../core/src/access/catalogue.ts';
import { ROLE_GRANTS } from '../../core/src/access/matrix.ts';
import { TABLE_CLASSES } from '../src/classes.ts';
import { type Client, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { TABLES } from '../src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';

/** What the migration adds: two tables and the functions a context calls. */
const NEW_TABLES = ['application_note', 'c3_access_reason'] as const;

let database: MigratedDatabase;
const director = randomUUID();
const applicant = randomUUID();
const seasonA = randomUUID();
const seasonB = randomUUID();
const region = randomUUID();
const application = randomUUID();
const definition = randomUUID();

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into person (id, given_name, family_name, source)
       values ($1, 'Staff', 'Example', 'staff'), ($2, 'Ana', 'Example', 'self')`,
      [director, applicant],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'director', 'org', true)`,
      [director],
    );
    await client.query(
      `insert into season (id, slug, name, time_zone, state, registration_opens_on, registration_closes_on,
                           starts_on, ends_on)
       select id, slug, '{"en":"Example"}', 'Europe/Bucharest', 'registration_open', current_date - 10,
              current_date + 10, current_date + 60, current_date + 70
         from (values ($1::uuid, 'example-a'), ($2::uuid, 'example-b')) as s (id, slug)`,
      [seasonA, seasonB],
    );
    await client.query(
      `insert into region (id, key, name) values ($1, 'example', '{"en":"Example"}')`,
      [region],
    );
    await client.query(`insert into country_region (country, region_id) values ('RO', $1)`, [
      region,
    ]);
    await client.query(
      `insert into form_definition (id, season_id, kind, version, status, schema, created_by, published_at, published_by)
       values ($1, $2, 'application', 1, 'published', '{"questions":[]}', $3, now(), $3)`,
      [definition, seasonA, director],
    );
    await client.query(
      `insert into application (id, season_id, person_id, form_definition_id, core)
       values ($1, $2, $3, $4, '{"givenName":"Ana","familyName":"Example","birthDate":"1990-01-01","country":"RO"}')`,
      [application, seasonA, applicant, definition],
    );
    await client.query(
      `update application set status = 'submitted', submitted_at = now(), idempotency_key = gen_random_uuid(),
              version = version + 1 where id = $1`,
      [application],
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

function asAdmin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

function asApp<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

/** A context of the Director, made for one permission, opening what a test says. */
function made(purpose: string, where: Partial<ActorContext> = {}): Context {
  return {
    actor: {
      person: director,
      purpose,
      permissions: [],
      regions: [],
      seasons: [],
      teams: [],
      ...where,
    },
  };
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

async function refusalOf(work: Promise<unknown>): Promise<Refusal> {
  try {
    await work;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
  throw new Error('the statement was not refused');
}

async function one<R extends Record<string, unknown>>(
  client: Client,
  text: string,
  values: unknown[] = [],
): Promise<R> {
  const { rows } = await client.query<R>(text, values);
  const [row] = rows;
  if (row === undefined || rows.length !== 1) throw new Error('not one row');
  return row;
}

describe('27: fold_text and church_key', () => {
  // The comma below, the cedilla below, and the letter with a combining comma are three spellings of one.
  const SPELLINGS = [
    'Biserica  Șase Exemplu',
    'biserica sase exemplu',
    'Biserica Şase Exemplu',
    'Biserica Șase Exemplu',
    ' BISERICA\tȘASE\n exemplu ',
    'Bisericà şasé éxemplu',
  ];

  test('give one text and one key for every spelling of one name', async () => {
    const rows = await withClient(database.urls.app, (client) =>
      client
        .query<{ folded: string; key: string }>(
          'select fold_text(name) as folded, church_key(name) as key from unnest($1::text[]) as name',
          [SPELLINGS],
        )
        .then((result) => result.rows),
    );

    expect(rows).toHaveLength(SPELLINGS.length);
    expect(new Set(rows.map((row) => row.folded))).toEqual(new Set(['biserica sase exemplu']));
    expect(new Set(rows.map((row) => row.key)).size).toBe(1);
    expect(rows[0]?.key).toMatch(/^[0-9a-f]{16}$/);
  });

  test('tell apart names that are not one, and keep what is no accent', async () => {
    const { rows } = await withClient(database.urls.app, (client) =>
      client.query<{ folded: string; key: string }>(
        'select fold_text(name) as folded, church_key(name) as key from unnest($1::text[]) as name',
        [['Biserica Șase Exemplu', 'Biserica Șapte Exemplu', 'Bisericasase Exemplu', 'Nr. 7 & 8']],
      ),
    );

    expect(new Set(rows.map((row) => row.key)).size).toBe(4);
    expect(rows[3]?.folded).toBe('nr. 7 & 8');
  });

  test('the key is the start of the digest of the folded name, and the digest of no other spelling', async () => {
    const row = await withClient(database.urls.app, (client) =>
      one<{ key: string; digest: string }>(
        client,
        `select church_key('Biserica Șase') as key,
                left(encode(sha256(convert_to('biserica sase', 'UTF8')), 'hex'), 16) as digest`,
      ),
    );
    expect(row.key).toBe(row.digest);
  });

  test('both are immutable, so that an index may be built on them', async () => {
    const { rows } = await asAdmin((client) =>
      client.query<{ proname: string; provolatile: string }>(
        `select proname, provolatile from pg_proc where proname in ('fold_text', 'church_key') order by 1`,
      ),
    );
    expect(rows).toEqual([
      { proname: 'church_key', provolatile: 'i' },
      { proname: 'fold_text', provolatile: 'i' },
    ]);
  });
});

describe('27: the code and the tables agree', () => {
  test('the two tables are in the list of classes and described, a note as sensitive and a reason as personal', () => {
    expect(TABLE_CLASSES['application_note']).toBe('C3');
    expect(TABLE_CLASSES['c3_access_reason']).toBe('C2');
    expect(Object.keys(TABLES)).toEqual(expect.arrayContaining([...NEW_TABLES]));
  });

  test('both hold everyone to row security, their owner too', async () => {
    const { rows } = await asAdmin((client) =>
      client.query<{ name: string; enabled: boolean; forced: boolean }>(
        `select relname as name, relrowsecurity as enabled, relforcerowsecurity as forced
           from pg_class where relname = any ($1::text[]) order by 1`,
        [NEW_TABLES],
      ),
    );
    expect(rows).toEqual(NEW_TABLES.map((name) => ({ name, enabled: true, forced: true })));
  });

  test('the permissions and who holds them under which conditions are the code’s', async () => {
    const { rows: keys } = await asAdmin((client) =>
      client.query<{ key: string }>('select key from permission'),
    );
    expect(keys.map((row) => row.key).sort()).toEqual([...PERMISSION_KEYS].sort());

    const { rows } = await asAdmin((client) =>
      client.query<{ role: string; permission: string; conditions: string[]; reach: string }>(
        'select role, permission, conditions, reach from role_permission',
      ),
    );
    const told = rows.map(
      (row) => `${row.role} ${row.permission} [${[...row.conditions].sort().join()}] ${row.reach}`,
    );
    const inCode = Object.entries(ROLE_GRANTS).flatMap(([role, grants]) =>
      grants.map(
        (grant) =>
          `${role} ${grant.permission} [${[...grant.conditions].sort().join()}] ${grant.reach}`,
      ),
    );
    expect(told.sort()).toEqual(inCode.sort());
  });

  test('the answers marked sensitive are opened by three roles, a System Admin under a reason', async () => {
    expect(PERMISSIONS['applications.read_sensitive']).toMatchObject({ row: 9, c3: true });
    const { rows } = await asAdmin((client) =>
      client.query<{ role: string; conditions: string[] }>(
        `select role, conditions from role_permission where permission = 'applications.read_sensitive' order by role`,
      ),
    );
    expect(rows).toEqual([
      { role: 'coordinator', conditions: [] },
      { role: 'director', conditions: [] },
      { role: 'system_admin', conditions: ['reason'] },
    ]);
  });
});

describe('27: the other roles and the new tables', () => {
  test.each(['web', 'worker'] as const)(
    '%s reads, adds, changes and deletes in neither',
    async (role) => {
      for (const table of NEW_TABLES) {
        for (const text of [
          `select id from ${table}`,
          `insert into ${table} default values`,
          `update ${table} set id = id`,
          `delete from ${table}`,
          `truncate ${table}`,
        ]) {
          const refusal = await refusalOf(
            withClient(database.urls[role], (client) => client.query(text)),
          );
          expect(refusal.code, text).toBe(INSUFFICIENT_PRIVILEGE);
        }
      }
    },
  );

  test.each(['web', 'worker'] as const)('%s calls none of the functions of reach', async (role) => {
    for (const call of [
      `application_in_reach('applications.read', null, null)`,
      `application_opens(gen_random_uuid(), 'applications.read')`,
      `application_opens_sensitive(gen_random_uuid(), 'applications.notes')`,
      `person_application_open(gen_random_uuid())`,
      `application_takes_consent(gen_random_uuid())`,
      `application_people(gen_random_uuid())`,
      `application_mail_states(gen_random_uuid())`,
      `application_note_authors(gen_random_uuid())`,
      `c3_reason_recipients()`,
      `c3_reason_people()`,
    ]) {
      const refusal = await refusalOf(
        withClient(database.urls[role], (client) => client.query(`select ${call}`)),
      );
      expect(refusal.code, call).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  test('app_rw has of each table what its work needs and no more', async () => {
    const rights = await asAdmin(async (client) => {
      const found: Record<string, string[]> = {};
      for (const table of NEW_TABLES) {
        const { rows } = await client.query<{ right: string }>(
          `select r as right from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as r
            where has_table_privilege('app_rw', $1, r)`,
          [table],
        );
        const { rows: columns } = await client.query<{ name: string }>(
          `select attname as name from pg_attribute
            where attrelid = $1::regclass and attnum > 0 and not attisdropped
              and has_column_privilege('app_rw', attrelid, attnum, 'INSERT') order by 1`,
          [table],
        );
        found[table] = [
          ...rows.map((row) => row.right),
          ...columns.map((column) => `insert ${column.name}`),
        ].sort();
      }
      return found;
    });
    expect(rights).toEqual({
      application_note: [
        'DELETE',
        'SELECT',
        'insert application_id',
        'insert id',
        'insert key_id',
        'insert sealed',
      ],
      c3_access_reason: ['SELECT', 'insert application_id', 'insert reason'],
    });
  });
});

describe('the rule of reach, as the function says it', () => {
  async function reach(context: Context, of: [string | null, string | null], held: string[] = []) {
    return asApp(context, (client) =>
      one<{ reached: boolean | null }>(
        client,
        `select application_in_reach('applications.read', $1, $2, $3::text[]) as reached`,
        [...of, held],
      ),
    ).then((row) => row.reached);
  }

  const inA: [string, null] = [seasonA, null];
  const inRegion: [string, string] = [seasonB, region];

  test.each([
    ['the organisation, any place', { permissions: ['applications.read'] }, inRegion, true],
    ['its season', { seasons: [seasonA] }, inA, true],
    ['another season', { seasons: [seasonB] }, inA, false],
    ['its region, in any season', { regions: [region] }, inRegion, true],
    ['a region, for one of none', { regions: [region] }, inA, false],
    ['a season or a region', { seasons: [seasonA], regions: [region] }, inRegion, true],
    ['a team alone', { teams: [seasonA] }, inA, false],
    ['nothing', {}, inA, false],
    ['another permission for the organisation', { permissions: ['seasons.manage'] }, inA, false],
  ] as [string, Partial<ActorContext>, [string, string | null], boolean][])(
    'made for it and holding %s',
    async (_, where, place, expected) => {
      expect(await reach(made('applications.read', where), place)).toBe(expected);
    },
  );

  test('a place without the permission opens nothing, and never an unknown answer', async () => {
    expect(await reach(made('seasons.manage', { seasons: [seasonA] }), inA)).toBe(false);
    const noPurpose: Context = {
      actor: { person: director, permissions: [], regions: [], seasons: [seasonA], teams: [] },
    };
    expect(await reach(noPurpose, inA)).toBe(false);
    expect(await reach(made('applications.read', { seasons: [seasonA] }), [null, null])).toBe(
      false,
    );
    expect(await reach({ system: 'digest' }, inA)).toBe(false);
    // With no context at all.
    const bare = await withClient(database.urls.app, (client) =>
      one<{ reached: boolean | null }>(
        client,
        `select application_in_reach('applications.read', $1, null) as reached`,
        [seasonA],
      ),
    );
    expect(bare.reached).toBe(false);
  });

  test('a condition of the context closes it unless the caller says it is held', async () => {
    const limited = (where: Partial<ActorContext>) =>
      made('applications.read', { ...where, conditions: ['assignments_published'] });
    for (const where of [{ seasons: [seasonA] }, { permissions: ['applications.read'] }]) {
      expect(await reach(limited(where), inA)).toBe(false);
      expect(await reach(limited(where), inA, ['assignments_published'])).toBe(true);
      expect(await reach(limited(where), inA, ['season_not_archived'])).toBe(false);
    }
  });

  test('the contexts the code makes of a Director and a Coordinator reach by it', async () => {
    const contexts = (
      scope: { type: 'org' } | { type: 'season'; id: string },
      role: 'director' | 'coordinator',
    ) =>
      contextsFor(
        {
          person: director,
          secondFactor: true,
          assignments: [{ role, staff: true, scope, grants: ROLE_GRANTS[role] }],
        },
        'applications.read',
      );
    const [ofAll] = contexts({ type: 'org' }, 'director');
    const [ofA] = contexts({ type: 'season', id: seasonA }, 'coordinator');
    if (ofAll === undefined || ofA === undefined) throw new Error('no context');

    expect(await reach({ actor: ofAll }, inRegion)).toBe(true);
    expect(await reach({ actor: ofA }, inA)).toBe(true);
    expect(await reach({ actor: ofA }, inRegion)).toBe(false);
  });
});

describe('what the changed tables take', () => {
  const event = (columns: string, values: string) =>
    asAdmin((client) =>
      client.query(
        `insert into application_event (application_id, actor_person, ${columns}) values ($1, $2, ${values})`,
        [application, director],
      ),
    );

  test('a change of status has a message or says that it was held back, and not both', async () => {
    for (const [columns, values] of [
      ['kind', `'status'`],
      ['kind, mail_held, outbox_id', `'status', true, gen_random_uuid()`],
      ['kind, mail_held', `'submitted', true`],
      ['kind, outbox_id', `'document_added', gen_random_uuid()`],
    ] as const) {
      expect(await refusalOf(event(columns, values)), values).toEqual({
        code: CHECK_VIOLATION,
        constraint: 'application_event_mail',
      });
    }
    expect((await event('kind, mail_held', `'status', true`)).rowCount).toBe(1);
    expect((await event('kind, outbox_id', `'status', gen_random_uuid()`)).rowCount).toBe(1);
    expect((await event('kind', `'document_removed'`)).rowCount).toBe(1);
    expect(await refusalOf(event('kind', `'note_added'`))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'application_event_kind_check',
    });
  });

  test('who decides adds the three new kinds under their own name, and none of the applicant’s', async () => {
    const decide = made('applications.decide', { permissions: ['applications.decide'] });
    const add = (kind: string, more = '', values = '') =>
      asApp(decide, (client) =>
        client.query(
          `insert into application_event (application_id, kind${more}) values ($1, $2${values})`,
          [application, kind],
        ),
      );
    expect((await add('status', ', mail_held', ', true')).rowCount).toBe(1);
    expect((await add('document_added')).rowCount).toBe(1);
    for (const kind of [
      'withdrawn',
      'edited',
      'submitted',
      'guardian_recorded',
      'guardian_consented',
    ]) {
      expect((await refusalOf(add(kind))).code, kind).toBe(INSUFFICIENT_PRIVILEGE);
    }
    // Who acted is the context's to say.
    expect(
      (await refusalOf(add('document_added', ', actor_person', `, '${applicant}'`))).code,
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('a reason is 10 to 500 characters of text, and lasts exactly thirty minutes', async () => {
    const give = (reason: string, more = '', values = '') =>
      asAdmin((client) =>
        client.query(
          `insert into c3_access_reason (person_id, application_id, reason${more}) values ($1, $2, $3${values})`,
          [director, application, reason],
        ),
      );
    for (const reason of [
      '123456789',
      'r'.repeat(501),
      'A reason\twith a tab',
      'A reason\u0085 of one',
    ]) {
      expect((await refusalOf(give(reason))).code, JSON.stringify(reason.slice(0, 12))).toBe(
        CHECK_VIOLATION,
      );
    }
    for (const until of ['31 minutes', '29 minutes', '1 day']) {
      expect(
        await refusalOf(
          give('An invented reason', ', expires_at', `, now() + interval '${until}'`),
        ),
        until,
      ).toEqual({ code: CHECK_VIOLATION, constraint: 'c3_access_reason_length' });
    }
    expect((await give('An invented reason\nof two lines')).rowCount).toBe(1);
    expect((await give(`${'r'.repeat(499)}\u{1F54A}`)).rowCount).toBe(1);
  });
});

describe('what the owner’s functions read', () => {
  test('of the outbox the state of an application’s messages, by event, to who reads the application', async () => {
    const ids = { mine: randomUUID(), other: randomUUID() };
    await asAdmin(async (client) => {
      await client.query(
        `insert into email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html, queued_by_system)
         values ($1, 0, 'application.accepted', 'ana@example.org', 'en', 'Example', 'Example', '<p>Example</p>', 'digest'),
                ($2, 0, 'contact.reply', 'ana@example.org', 'en', 'Example', 'Example', '<p>Example</p>', 'digest')`,
        [ids.mine, ids.other],
      );
      for (const outbox of [ids.mine, ids.other]) {
        await client.query(
          `insert into application_event (application_id, kind, actor_person, outbox_id) values ($1, 'status', $2, $3)`,
          [application, director, outbox],
        );
      }
    });
    const states = (context: Context) =>
      asApp(context, (client) =>
        client
          .query<Record<string, unknown>>('select * from application_mail_states($1)', [
            application,
          ])
          .then((result) => result.rows),
      );

    // A message of another kind is out of the owner's sight, though an event names it.
    const read = await states(made('applications.read', { seasons: [seasonA] }));
    expect(read).toEqual([{ event: expect.any(String) as string, state: 'queued' }]);
    expect(await states(made('applications.read', { seasons: [seasonB] }))).toEqual([]);
    expect(await states(made('applications.decide', { seasons: [seasonA] }))).toEqual([]);
    expect(await states(made('seasons.manage', { permissions: ['seasons.manage'] }))).toEqual([]);

    // app_rw itself reads no row of the outbox.
    const direct = await refusalOf(
      asApp(made('applications.read', { seasons: [seasonA] }), (client) =>
        client.query('select state from email_outbox'),
      ),
    );
    expect(direct.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('the owner adds a Missionary role of that one form and no other', async () => {
    const insert = (columns: string, values: string) =>
      withClient(database.urls.migrator, (client) =>
        client.query(
          `insert into role_assignment (person_id, season_id, ${columns}) values ($1, $2, ${values})`,
          [applicant, seasonB],
        ),
      );
    for (const [columns, values] of [
      ['role, scope_type', `'coordinator', 'season'`],
      ['role, scope_type, granted_by', `'missionary', 'season', '${director}'`],
      ['role, scope_type, active', `'missionary', 'season', false`],
      ['role, scope_type, ends_at', `'missionary', 'season', now() + interval '1 day'`],
      ['role, scope_type, reason', `'missionary', 'season', 'Example'`],
    ] as const) {
      expect((await refusalOf(insert(columns, values))).code, values).toBe(INSUFFICIENT_PRIVILEGE);
    }
    expect((await insert('role, scope_type', `'missionary', 'season'`)).rowCount).toBe(1);
  });

  test('a draft opens to nobody: reach by every way, and only the sending opens it', async () => {
    const person = randomUUID();
    const draft = randomUUID();
    await asAdmin(async (client) => {
      await client.query(
        `insert into person (id, given_name, family_name, source) values ($1, 'Radu', 'Example', 'self')`,
        [person],
      );
      await client.query(
        `insert into application (id, season_id, person_id, form_definition_id, core)
         values ($1, $2, $3, $4, '{"country":"RO"}')`,
        [draft, seasonA, person, definition],
      );
    });
    const all = made('applications.read', {
      permissions: ['applications.read'],
      seasons: [seasonA],
      regions: [region],
    });
    const opens = () =>
      asApp(all, (client) =>
        one(
          client,
          `select application_opens($1, 'applications.read') as application,
                  person_application_open($2) as person,
                  exists (select from application where id = $1) as row,
                  exists (select from person where id = $2) as name`,
          [draft, person],
        ),
      );

    expect(await opens()).toEqual({ application: false, person: false, row: false, name: false });
    await asAdmin((client) =>
      client.query(
        `update application set status = 'submitted', submitted_at = now(), idempotency_key = gen_random_uuid(),
                version = version + 1 where id = $1`,
        [draft],
      ),
    );
    expect(await opens()).toEqual({ application: true, person: true, row: true, name: true });
  });
});

describe('the answers stay the applicant’s', () => {
  test('a context that decides changes the status and no answer, and writes no derived column', async () => {
    const decide = made('applications.decide', { seasons: [seasonA] });
    const update = (set: string) =>
      asApp(decide, (client) =>
        client.query(`update application set ${set}, version = version + 1 where id = $1`, [
          application,
        ]),
      );
    for (const set of [
      `core = core || '{"city":"Example"}'`,
      `extra = '{"q0000000001":"Example"}'`,
      `step = 'review'`,
    ]) {
      expect(await refusalOf(update(set)), set).toEqual({
        code: CHECK_VIOLATION,
        constraint: 'application_guard',
      });
    }
    for (const set of [
      'minor = false',
      'region_id = null',
      `country = 'ES'`,
      `person_id = '${director}'`,
    ]) {
      expect((await refusalOf(update(set))).code, set).toBe(INSUFFICIENT_PRIVILEGE);
    }
    expect((await update(`status = 'in_review'`)).rowCount).toBe(1);
    // A row another context does not reach is not there to change.
    const other = await asApp(made('applications.decide', { seasons: [seasonB] }), (client) =>
      client.query(
        `update application set status = 'declined', version = version + 1 where id = $1`,
        [application],
      ),
    );
    expect(other.rowCount).toBe(0);
  });

  test('a key of a church is no name: it is sixteen digits of hexadecimal for any text', async () => {
    const name = `Biserica ${randomBytes(6).toString('hex')}`;
    const { key } = await withClient(database.urls.app, (client) =>
      one<{ key: string }>(client, 'select church_key($1) as key', [name]),
    );
    expect(key).toMatch(/^[0-9a-f]{16}$/);
  });
});
