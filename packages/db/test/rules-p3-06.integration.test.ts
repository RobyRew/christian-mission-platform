/**
 * The rules of migration 0054_offline_sync.sql (docs/hardening.md, "P3-06 — offline writing"): who may add and
 * read a remembered key, that a remembered key is not changed and is removed only by retention, and the checks
 * of the table. Each runs on a seeded database of its own; rows of the checks are written as the superuser,
 * the questions of access are asked as `app_rw` in the person's context. Names are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { SEED_PEOPLE } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

const ANA = seeded('Ana');
const SAM = seeded('Sam');

function contextOf(person: string, purpose?: string): Context {
  return {
    actor: {
      person,
      purpose,
      permissions: purpose === undefined ? [] : [purpose],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

async function admin(text: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, (client) => client.query(text, values));
}

async function rowCount(text: string, values: unknown[] = []): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ n: number }>(text, values);
    return rows[0]?.n ?? -1;
  });
}

/** The key the person adds, as the service adds it, in the context given. */
function add(person: string, purpose: string | undefined, kind: string): Promise<unknown> {
  return withClient(database.urls.app, (client: Client) =>
    withContext(client, contextOf(person, purpose), (inner) =>
      inner.query(
        `insert into sync_write (key, kind, label, made_at, queued, outcome, link)
         values (gen_random_uuid(), $1, 'An invented line', now(), true, 'done', '/portal/tasks')`,
        [kind],
      ),
    ),
  );
}

function seenBy(person: string, purpose: string | undefined): Promise<number> {
  return withClient(database.urls.app, (client: Client) =>
    withContext(client, contextOf(person, purpose), async (inner) => {
      const { rows } = await inner.query<{ n: number }>(
        'select count(*)::integer as n from sync_write',
      );
      return rows[0]?.n ?? -1;
    }),
  );
}

/** A row written as the superuser; `extra` replaces columns of a valid one. */
function adminRow(extra: Record<string, unknown> = {}): Promise<void> {
  const row = {
    person_id: ANA,
    kind: 'task',
    label: 'An invented line',
    made_at: new Date(),
    outcome: 'done',
    reason: null,
    link: '/portal/tasks',
    ...extra,
  };
  return admin(
    `insert into sync_write (person_id, key, kind, label, made_at, outcome, reason, link)
     values ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7)`,
    [row.person_id, row.kind, row.label, row.made_at, row.outcome, row.reason, row.link],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('a sync_write insert is allowed only in the context of its kind', () => {
  test('an expense is added under expenses.enter and refused in a plain context or under checklists.use', async () => {
    await expect(add(ANA, 'expenses.enter', 'expense')).resolves.toBeDefined();
    await expect(add(ANA, undefined, 'expense')).rejects.toMatchObject({ code: '42501' });
    await expect(add(ANA, 'checklists.use', 'expense')).rejects.toMatchObject({ code: '42501' });
  });

  test('a checklist tick is added under checklists.use and refused in a plain context or under expenses.enter', async () => {
    await expect(add(ANA, 'checklists.use', 'checklist')).resolves.toBeDefined();
    await expect(add(ANA, undefined, 'checklist')).rejects.toMatchObject({ code: '42501' });
    await expect(add(ANA, 'expenses.enter', 'checklist')).rejects.toMatchObject({ code: '42501' });
  });

  test('a task is added in the person’s own context and refused under a purpose', async () => {
    await expect(add(ANA, undefined, 'task')).resolves.toBeDefined();
    await expect(add(ANA, 'expenses.enter', 'task')).rejects.toMatchObject({ code: '42501' });
    await expect(add(ANA, 'checklists.use', 'task')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('a person reads only their own keys, in their own context or in the context of a write they send', () => {
  beforeAll(async () => {
    await admin('delete from sync_write');
    await adminRow({ person_id: ANA });
    await adminRow({ person_id: SAM });
    await adminRow({ person_id: SAM });
  }, LONG_TIMEOUT);

  test('Ana reads her one row, in a plain context and under each of the two write purposes', async () => {
    expect(await seenBy(ANA, undefined)).toBe(1);
    expect(await seenBy(ANA, 'expenses.enter')).toBe(1);
    expect(await seenBy(ANA, 'checklists.use')).toBe(1);
    expect(await seenBy(SAM, undefined)).toBe(2);
  });

  test('under another purpose the same person reads none', async () => {
    expect(await seenBy(ANA, 'tasks.manage')).toBe(0);
  });
});

describe('a remembered key is not updated, and is removed only in the retention context', () => {
  test('an update is refused whoever writes it', async () => {
    await adminRow({ person_id: ANA, label: 'The line as it was' });
    await expect(
      admin("update sync_write set label = 'Another line' where label = 'The line as it was'"),
    ).rejects.toMatchObject({ code: '23514' });
    expect(
      await rowCount(
        "select count(*)::integer as n from sync_write where label = 'The line as it was'",
      ),
    ).toBe(1);
  });

  async function deleteIn(system: string | undefined): Promise<void> {
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      try {
        await client.query("select set_config('platform.at', now()::text, true)");
        if (system !== undefined) {
          await client.query("select set_config('platform.system', $1, true)", [system]);
        }
        await client.query("delete from sync_write where label = 'A line to remove'");
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    });
  }

  test('a delete in a live context is refused, and goes through under retention', async () => {
    await adminRow({ person_id: ANA, label: 'A line to remove' });
    await expect(deleteIn(undefined)).rejects.toMatchObject({ code: '23514' });
    await expect(deleteIn('reminders')).rejects.toMatchObject({ code: '23514' });
    expect(
      await rowCount(
        "select count(*)::integer as n from sync_write where label = 'A line to remove'",
      ),
    ).toBe(1);
    await deleteIn('retention');
    expect(
      await rowCount(
        "select count(*)::integer as n from sync_write where label = 'A line to remove'",
      ),
    ).toBe(0);
  });
});

describe('the checks of the table: made_at, reason and link', () => {
  test('a moment written on the device up to a day ahead of the arrival is kept, a later one is refused', async () => {
    await expect(
      adminRow({ made_at: new Date(Date.now() + 23 * 3_600_000) }),
    ).resolves.toBeUndefined();
    await expect(
      adminRow({ made_at: new Date(Date.now() + 25 * 3_600_000) }),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'sync_write_made',
    });
  });

  test('a reason is present exactly when the write was refused', async () => {
    await expect(
      adminRow({ outcome: 'refused', reason: 'tasks.stale', link: null }),
    ).resolves.toBeUndefined();
    await expect(adminRow({ outcome: 'refused', reason: null, link: null })).rejects.toMatchObject({
      code: '23514',
      constraint: 'sync_write_reason',
    });
    await expect(adminRow({ outcome: 'done', reason: 'tasks.stale' })).rejects.toMatchObject({
      code: '23514',
      constraint: 'sync_write_reason',
    });
  });

  test('a reason is <subject>.<code> of finance, tasks or checklists', async () => {
    for (const reason of ['finance.stale', 'checklists.not_on_list']) {
      await expect(adminRow({ outcome: 'refused', reason, link: null })).resolves.toBeUndefined();
    }
    for (const reason of ['people.stale', 'tasks', 'tasks.Stale', 'tasks.stale.more']) {
      await expect(adminRow({ outcome: 'refused', reason, link: null })).rejects.toMatchObject({
        code: '23514',
      });
    }
  });

  test('a link is an address of the portal of letters, digits, slash, underscore and hyphen', async () => {
    await expect(adminRow({ link: '/portal/money/a1_b-2' })).resolves.toBeUndefined();
    for (const link of ['portal/tasks', 'https://example.org/portal', '/portal/tasks?x=1', '/']) {
      await expect(adminRow({ link })).rejects.toMatchObject({ code: '23514' });
    }
  });
});
