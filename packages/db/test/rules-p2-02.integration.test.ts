/**
 * Rules of P2-02 (docs/hardening.md, "The rules their builders named", "P2-02 — the portal's shell") that the
 * database holds, each as a test of 0034_portal.sql: who reads, asks for, withdraws and closes a
 * `data_request`; the one open request of a kind; the guard that keeps a closed request and the database's
 * own `closed_at`; the names staff may read. Rows are written as the superuser; the statements under test run
 * as `app_rw` in a context made by hand. Names and addresses are invented. A refusal is always asked beside
 * the same statement by someone the rule allows.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

let database: MigratedDatabase;
let app: pg.Pool;

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** A context of `person` made for `permission`, held for the organisation. */
function staff(person: string, permission = 'exports.people'): Context {
  return {
    actor: {
      person,
      purpose: permission,
      permissions: [permission],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A context made for `applications.read` by someone who holds `exports.people` for the organisation. */
function otherPurpose(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'applications.read',
      permissions: ['exports.people'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A context made for `seasons.delete_data`, which reads requests, by someone who also holds `exports.people`. */
function deleter(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'seasons.delete_data',
      permissions: ['seasons.delete_data', 'exports.people'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A context made for `exports.people`, held for one region only. */
function regional(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'exports.people',
      permissions: [],
      regions: ['5eed0202-0000-4000-8000-000000000001'],
      seasons: [],
      teams: [],
    },
  };
}

/** A person's own context: no purpose, no permission. */
function own(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

type Answer = { changed: number } | { code: string | undefined; constraint: string | undefined };

/** What the database answered to a statement run as `app_rw` in `context`. */
async function answer(context: Context, text: string, values: unknown[] = []): Promise<Answer> {
  try {
    const result = await withContext(app, context, (client) => client.query(text, values));
    return { changed: result.rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** What the superuser's statement answered, outside every context. */
async function bare(text: string, values: unknown[] = []): Promise<Answer> {
  try {
    const result = await withClient(database.urls.admin, (client) => client.query(text, values));
    return { changed: result.rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function rows<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

let counter = 0;

async function addPerson(name: string, source: 'staff' | 'self' = 'staff'): Promise<string> {
  counter += 1;
  return adminValue<string>(
    `insert into person (given_name, family_name, source, account_sub)
     values ($1, 'Example', $2, $3) returning id::text as value`,
    [
      `${name}${String(counter)}`,
      source,
      source === 'self' ? `sub-example-${String(counter)}` : null,
    ],
  );
}

async function addRequest(person: string, kind: 'export' | 'erasure' = 'export'): Promise<string> {
  return adminValue<string>(
    `insert into data_request (person_id, kind) values ($1, $2) returning id::text as value`,
    [person, kind],
  );
}

const READ = 'select id::text as id from data_request where id = $1';
const CLOSE = `update data_request set state = 'done', closed_by = $2 where id = $1`;
const WITHDRAW = `update data_request set state = 'withdrawn', closed_by = $2 where id = $1`;

beforeAll(async () => {
  database = await migratedDatabase();
  app = createPool(database.urls.app, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('P2-02: a person reads, asks for and withdraws only their own request, with no purpose in the context', () => {
  test('the person reads their own request and no one else reads it', async () => {
    const me = await addPerson('Me');
    const other = await addPerson('Other');
    const mine = await addRequest(me);
    expect(await rows(own(me), READ, [mine])).toHaveLength(1);
    expect(await rows(own(other), READ, [mine])).toHaveLength(0);
  });

  test('a context made for a purpose does not read the person’s own request', async () => {
    const me = await addPerson('Me');
    const mine = await addRequest(me);
    // A context made for another permission, with nothing held: only the own-read policy could open the row.
    const made: Context = {
      actor: {
        person: me,
        purpose: 'exports.people',
        permissions: [],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
    expect(await rows(made, READ, [mine])).toHaveLength(0);
    expect(await rows(own(me), READ, [mine])).toHaveLength(1);
  });

  test('the person asks in their own context; a context with a purpose, and an insert for another person, are refused', async () => {
    const me = await addPerson('Me');
    const other = await addPerson('Other');
    expect(await answer(own(me), `insert into data_request (kind) values ('export')`)).toEqual({
      changed: 1,
    });
    expect(
      await answer(staff(me), `insert into data_request (kind) values ('erasure')`),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(
      await answer(own(me), `insert into data_request (person_id, kind) values ($1, 'erasure')`, [
        other,
      ]),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(
      await adminValue<number>(
        `select count(*)::int as value from data_request where person_id = $1`,
        [other],
      ),
    ).toBe(0);
  });

  test('the person withdraws their own open request; another person’s request is not reached', async () => {
    const me = await addPerson('Me');
    const other = await addPerson('Other');
    const mine = await addRequest(me);
    expect(await answer(own(other), WITHDRAW, [mine, other])).toEqual({ changed: 0 });
    expect(await answer(own(other), WITHDRAW, [mine, me])).toEqual({ changed: 0 });
    expect(await answer(own(me), WITHDRAW, [mine, me])).toEqual({ changed: 1 });
    expect(
      await adminValue<string>(`select state as value from data_request where id = $1`, [mine]),
    ).toBe('withdrawn');
  });

  test('a withdrawal that names another person as its closer is refused', async () => {
    const me = await addPerson('Me');
    const other = await addPerson('Other');
    const mine = await addRequest(me);
    expect(await answer(own(me), WITHDRAW, [mine, other])).toMatchObject({
      code: INSUFFICIENT_PRIVILEGE,
    });
    expect(await answer(own(me), WITHDRAW, [mine, me])).toEqual({ changed: 1 });
  });
});

describe('P2-02: data_request is read and closed only under a context made for exports.people held for the organisation', () => {
  test('the holder for the organisation reads another person’s request; a region-scoped holder and a context made for another permission read none', async () => {
    const boss = await addPerson('Boss');
    const asker = await addPerson('Asker');
    const request = await addRequest(asker);
    expect(await rows(staff(boss), READ, [request])).toHaveLength(1);
    expect(await rows(regional(boss), READ, [request])).toHaveLength(0);
    expect(await rows(otherPurpose(boss), READ, [request])).toHaveLength(0);
    expect(await rows(staff(boss, 'applications.read'), READ, [request])).toHaveLength(0);
    expect(await rows(own(boss), READ, [request])).toHaveLength(0);
  });

  test('the holder for the organisation closes another person’s request; a region-scoped holder closes none', async () => {
    const boss = await addPerson('Boss');
    const asker = await addPerson('Asker');
    const request = await addRequest(asker);
    expect(await answer(regional(boss), CLOSE, [request, boss])).toEqual({ changed: 0 });
    expect(await answer(otherPurpose(boss), CLOSE, [request, boss])).toEqual({ changed: 0 });
    // A context made for the deletion of data reads the request, and is not made for closing it.
    expect(await rows(deleter(boss), READ, [request])).toHaveLength(1);
    expect(await answer(deleter(boss), CLOSE, [request, boss])).toEqual({ changed: 0 });
    expect(await answer(staff(boss, 'applications.read'), CLOSE, [request, boss])).toEqual({
      changed: 0,
    });
    expect(
      await adminValue<string>(`select state as value from data_request where id = $1`, [request]),
    ).toBe('open');
    expect(await answer(staff(boss), CLOSE, [request, boss])).toEqual({ changed: 1 });
    expect(
      await adminValue<string>(`select state as value from data_request where id = $1`, [request]),
    ).toBe('done');
  });
});

describe('P2-02: staff cannot close their own request', () => {
  test('the policy leaves the staff member’s own request open and the constraint refuses it past the policy', async () => {
    const boss = await addPerson('Boss');
    const asker = await addPerson('Asker');
    const mine = await addRequest(boss);
    const theirs = await addRequest(asker);
    expect(await answer(staff(boss), CLOSE, [mine, boss])).toEqual({ changed: 0 });
    expect(
      await adminValue<string>(`select state as value from data_request where id = $1`, [mine]),
    ).toBe('open');
    expect(await bare(CLOSE, [mine, boss])).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'data_request_not_own',
    });
    // The control: the same statement for someone else's request.
    expect(await answer(staff(boss), CLOSE, [theirs, boss])).toEqual({ changed: 1 });
  });
});

describe('P2-02: at most one open request per person and kind', () => {
  test('a second open request of a kind is refused; another kind, another person and a request after a withdrawal are taken', async () => {
    const me = await addPerson('Me');
    const other = await addPerson('Other');
    const first = await addRequest(me, 'export');
    const ask = `insert into data_request (kind) values ($1)`;
    expect(await answer(own(me), ask, ['export'])).toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'data_request_one_open',
    });
    expect(await answer(own(me), ask, ['erasure'])).toEqual({ changed: 1 });
    expect(await answer(own(other), ask, ['export'])).toEqual({ changed: 1 });
    expect(await answer(own(me), WITHDRAW, [first, me])).toEqual({ changed: 1 });
    expect(await answer(own(me), ask, ['export'])).toEqual({ changed: 1 });
  });
});

// 0106_correction.sql.
describe('P1-23: what is wrong stands in an open correction alone, and is never written over', () => {
  const ASK = 'insert into data_request (kind, words) values ($1, $2)';
  const WORDS = 'My birth date is wrong.';

  test('a person asks for a correction with its words, and for nothing else with any', async () => {
    const me = await addPerson('Me');
    const refused = { code: INSUFFICIENT_PRIVILEGE };
    expect(await answer(own(me), ASK, ['correction', null])).toMatchObject(refused);
    expect(await answer(own(me), ASK, ['export', WORDS])).toMatchObject(refused);
    for (const words of ['   ', 'a'.repeat(1001)]) {
      expect(await answer(own(me), ASK, ['correction', words])).toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'data_request_words',
      });
    }
    expect(await answer(own(me), ASK, ['correction', WORDS])).toEqual({ changed: 1 });
    expect(await answer(own(me), ASK, ['export', null])).toEqual({ changed: 1 });
  });

  test('nobody changes the words, and they go as the request is closed', async () => {
    const me = await addPerson('Me');
    const boss = await addPerson('Boss');
    expect(await answer(own(me), ASK, ['correction', WORDS])).toEqual({ changed: 1 });
    const request = await adminValue<string>(
      'select id::text as value from data_request where person_id = $1',
      [me],
    );
    expect(
      await answer(own(me), `update data_request set words = 'Other' where id = $1`, [request]),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    for (const text of [
      `update data_request set words = 'Other' where id = $1 and $2::uuid is not null`,
      `update data_request set words = null where id = $1 and $2::uuid is not null`,
      `update data_request set state = 'done', closed_by = $2, words = 'Other' where id = $1`,
    ]) {
      expect(await bare(text, [request, boss])).toMatchObject({ constraint: 'data_request_guard' });
    }
    expect(await answer(staff(boss), CLOSE, [request, boss])).toEqual({ changed: 1 });
    expect(
      await adminValue<boolean>('select words is null as value from data_request where id = $1', [
        request,
      ]),
    ).toBe(true);
  });
});

describe('P2-02: a closed request never changes, none is deleted or truncated, and closed_at comes from the database', () => {
  test('a closed request is not changed, not reopened and not deleted, by anyone', async () => {
    const boss = await addPerson('Boss');
    const asker = await addPerson('Asker');
    const request = await addRequest(asker);
    expect(await answer(staff(boss), CLOSE, [request, boss])).toEqual({ changed: 1 });
    for (const text of [
      `update data_request set state = 'open', closed_at = null, closed_by = null where id = $1`,
      `update data_request set state = 'withdrawn', closed_by = person_id where id = $1`,
      `update data_request set kind = 'erasure' where id = $1`,
      `delete from data_request where id = $1`,
    ]) {
      expect(await bare(text, [request])).toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'data_request_guard',
      });
    }
    expect(
      await adminValue<string>(`select state as value from data_request where id = $1`, [request]),
    ).toBe('done');
  });

  test('an open request is not deleted, its kind and person do not change, and the close itself is taken', async () => {
    const boss = await addPerson('Boss');
    const asker = await addPerson('Asker');
    const request = await addRequest(asker, 'export');
    expect(await bare(`delete from data_request where id = $1`, [request])).toMatchObject({
      constraint: 'data_request_guard',
    });
    expect(
      await bare(`update data_request set kind = 'erasure' where id = $1`, [request]),
    ).toMatchObject({
      constraint: 'data_request_guard',
    });
    expect(
      await bare(`update data_request set person_id = $2 where id = $1`, [request, boss]),
    ).toMatchObject({
      constraint: 'data_request_guard',
    });
    for (const text of [
      `update data_request set state = 'open' where id = $1 and $2::uuid is not null`,
      `update data_request set state = 'done', closed_by = $2, kind = 'erasure' where id = $1`,
      `update data_request set state = 'done', closed_by = $2, person_id = $2 where id = $1`,
      `update data_request set state = 'done', closed_by = $2, created_at = now() where id = $1`,
    ]) {
      expect(await bare(text, [request, boss])).toMatchObject({ constraint: 'data_request_guard' });
    }
    expect(await bare(CLOSE, [request, boss])).toEqual({ changed: 1 });
  });

  test('the guard holds for a session that skips ordinary triggers', async () => {
    const boss = await addPerson('Boss');
    const request = await addRequest(await addPerson('Asker'));
    await bare(CLOSE, [request, boss]);
    await withClient(database.urls.admin, async (client) => {
      await client.query(`set session_replication_role = replica`);
      for (const text of [
        `delete from data_request where id = $1`,
        `update data_request set state = 'withdrawn', closed_by = person_id where id = $1`,
      ]) {
        await expect(client.query(text, [request])).rejects.toMatchObject({
          code: CHECK_VIOLATION,
        });
      }
      await expect(client.query('truncate data_request cascade')).rejects.toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'data_request_guard',
      });
    });
  });

  test('truncate is refused', async () => {
    const kept = await addRequest(await addPerson('Asker'));
    // Tables refer to data_request, so a plain truncate is refused by the server; the cascade reaches the
    // statement trigger.
    expect(await bare('truncate data_request cascade')).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'data_request_guard',
    });
    expect(
      await adminValue<number>(`select count(*)::int as value from data_request where id = $1`, [
        kept,
      ]),
    ).toBe(1);
  });

  test('closed_at is the database’s moment, whatever the statement writes', async () => {
    const boss = await addPerson('Boss');
    const asker = await addPerson('Asker');
    const request = await addRequest(asker);
    const written = await bare(
      `update data_request set state = 'done', closed_by = $2, closed_at = '2001-01-01T00:00:00Z' where id = $1`,
      [request, boss],
    );
    expect(written).toEqual({ changed: 1 });
    const age = await adminValue<number>(
      `select extract(epoch from now() - closed_at)::float8 as value from data_request where id = $1`,
      [request],
    );
    expect(age).toBeGreaterThanOrEqual(0);
    expect(age).toBeLessThan(60);
    // The app role has no right to write the column at all; its close gets the same moment.
    const second = await addRequest(await addPerson('Asker'));
    expect(await answer(staff(boss), CLOSE, [second, boss])).toEqual({ changed: 1 });
    const stamped = await adminValue<number>(
      `select extract(epoch from now() - closed_at)::float8 as value from data_request where id = $1`,
      [second],
    );
    expect(stamped).toBeLessThan(60);
  });
});

describe('P2-02: staff read person names only for people who asked or closed a request', () => {
  test('names of askers and closers are read; a person with no request is not, and a region-scoped holder reads none', async () => {
    const boss = await addPerson('Boss');
    // People of source 'self' with an account only: the people directory does not show them, so a policy
    // of this rule is the one that opens a row.
    const closer = await addPerson('Closer', 'self');
    const asker = await addPerson('Asker', 'self');
    const bystander = await addPerson('Bystander', 'self');
    const closed = await addRequest(await addPerson('Closed', 'self'));
    await bare(CLOSE, [closed, closer]);
    await addRequest(asker);
    const names = `select id::text as id from person where id = any ($1::uuid[])`;
    const ids = [closer, asker, bystander];
    const seen = (await rows<{ id: string }>(staff(boss), names, [ids]))
      .map((row) => row.id)
      .sort();
    expect(seen).toEqual([closer, asker].sort());
    expect(await rows(regional(boss), names, [ids])).toHaveLength(0);
    expect(await rows(otherPurpose(boss), names, [ids])).toHaveLength(0);
  });
});
