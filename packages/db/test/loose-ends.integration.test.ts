/**
 * The rules of 0080_loose_ends.sql: the end of a copy is recorded by `backup_ro` alone and through one function,
 * and read where the context reaches the system's figures; a suspension reaches whoever the directory holds;
 * the address of a suspended person who has no account hands their record to no account that is new here. The
 * suspension's own function and the merge are tested in rules-p2-01.integration.test.ts. Rows are written as
 * the superuser; names and addresses are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { backupWarnings, readBackup } from '../src/reports/system.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const DENIED = '42501';
const SUSPENDED = { code: DENIED, constraint: 'person_suspended' };

let db: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;
let backup: pg.Pool;
let admin: string;

async function asAdmin<R extends object>(text: string, values: unknown[] = []): Promise<R[]> {
  return withClient(db.urls.admin, async (client) => (await client.query<R>(text, values)).rows);
}

/** What `work` is refused with, or `none`. */
async function refusalOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return constraint === undefined ? { code } : { code, constraint };
  }
  return 'none';
}

function holding(permission: string): Context {
  return {
    actor: { person: admin, permissions: [permission], regions: [], seasons: [], teams: [] },
  };
}

async function addPerson(
  source: 'imported' | 'staff' | 'self',
  sub: string | null = null,
): Promise<string> {
  const [row] = await asAdmin<{ id: string }>(
    `insert into person (given_name, family_name, source, account_sub) values ('Example', 'Example', $1, $2)
     returning id::text as id`,
    [source, sub],
  );
  if (row === undefined) throw new Error('The insert of a person gave no row');
  return row.id;
}

beforeAll(async () => {
  db = await migratedDatabase();
  app = createPool(db.urls.app, 2);
  worker = createPool(db.urls.worker, 1);
  backup = createPool(db.urls.backup, 1);
  admin = await addPerson('staff', 'sub-admin');
}, LONG_TIMEOUT);

afterAll(async () => {
  await Promise.all([app.end(), worker.end(), backup.end()]);
  await db.drop();
}, LONG_TIMEOUT);

describe('record_backup', () => {
  const RECORD = 'select record_backup($1::text, $2::bigint, $3::boolean)';
  const COPY = '20270301T031000Z';
  const rows = (): Promise<object[]> =>
    asAdmin(
      `select kind, target, ok, value::text as value, copy from system_probe order by observed_at, id`,
    );

  beforeEach(() => asAdmin('delete from system_probe'));

  test('writes one row of a copy that succeeded, as backup_ro', async () => {
    await backup.query(RECORD, [COPY, 312_000_000, true]);
    expect(await rows()).toEqual([
      { kind: 'backup', target: 'platform', ok: true, value: '312000000', copy: COPY },
    ]);
  });

  test('keeps no size of a copy that failed, and no name of one that was not begun', async () => {
    await backup.query(RECORD, [COPY, 5, false]);
    await backup.query(RECORD, [null, null, false]);
    expect(await rows()).toEqual([
      { kind: 'backup', target: 'platform', ok: false, value: null, copy: COPY },
      { kind: 'backup', target: 'platform', ok: false, value: null, copy: null },
    ]);
  });

  test('refuses a copy that succeeded without a name or a size, a name of no copy, and no answer', async () => {
    for (const [values, code] of [
      [[null, 5, true], '22023'],
      [[COPY, null, true], '22023'],
      [[COPY, 0, true], '22023'],
      [[COPY, 5, null], '22023'],
      [['a name of someone', 5, true], '23514'],
      [['99999999T999999Z', 5, true], '22008'],
    ] as const) {
      expect(await refusalOf(backup.query(RECORD, [...values]))).toMatchObject({ code });
    }
    expect(await rows()).toEqual([]);
  });

  test('takes 48 ends in a day, in one statement or in many, and more once a day has passed', async () => {
    const many = (count: number): Promise<unknown> =>
      backup.query(
        'select record_backup($1::text, $2::bigint, true) from generate_series(1, $3::int)',
        [COPY, 5, count],
      );
    expect(await refusalOf(many(49))).toEqual({ code: '54000' });
    expect(await rows()).toEqual([]);
    await many(48);
    expect(await refusalOf(backup.query(RECORD, [null, null, false]))).toEqual({ code: '54000' });
    await asAdmin(`update system_probe set observed_at = now() - interval '25 hours'`);
    await backup.query(RECORD, [COPY, 5, true]);
    expect(await rows()).toHaveLength(49);
  });

  test('no service may execute it, and backup_ro still writes no table itself', async () => {
    for (const url of [db.urls.app, db.urls.worker, db.urls.web]) {
      const run = withClient(url, (client) => client.query(RECORD, [COPY, 5, true]));
      expect(await refusalOf(run)).toEqual({ code: DENIED });
    }
    for (const statement of [
      `insert into system_probe (kind, target, ok) values ('backup', 'platform', true)`,
      'update system_probe set ok = true',
      'delete from system_probe',
    ]) {
      expect(await refusalOf(backup.query(statement))).toEqual({ code: DENIED });
    }
    expect(await rows()).toEqual([]);
  });

  test('is read as the latest copy and the last good one, by system.manage and the reports job alone', async () => {
    const DIGEST: Context = { system: 'digest' };
    expect(await withContext(app, holding('system.manage'), readBackup)).toBeUndefined();

    const good = new Date('2027-03-01T03:10:00Z');
    const failed = new Date('2027-03-02T03:10:00Z');
    await asAdmin(
      `insert into system_probe (kind, target, ok, value, copy, observed_at) values
         ('backup', 'platform', true, 1, '20270228T031000Z', '2027-02-28T03:10:00Z'),
         ('backup', 'platform', true, 312000000, $1, $2),
         ('backup', 'platform', false, null, null, $3),
         ('uptime', 'app.example.org', true, 20, null, now())`,
      [COPY, good, failed],
    );
    const read = {
      latest: { at: failed, ok: false },
      good: { at: good, bytes: 312_000_000, copy: COPY },
    };
    expect(await withContext(app, holding('system.manage'), readBackup)).toEqual(read);
    expect(await withContext(worker, DIGEST, readBackup)).toEqual(read);
    expect(await withContext(app, holding('audit.read'), readBackup)).toBeUndefined();
  });

  test('warns when the latest copy failed, and when the last good one is older than 36 hours', () => {
    const at = new Date('2027-03-01T03:10:00Z');
    const good = { at, bytes: 1, copy: COPY };
    const after = (hours: number): Date => new Date(at.getTime() + hours * 3_600_000);
    const latest = { at, ok: true };
    expect(backupWarnings({ latest, good }, after(36))).toEqual({ failed: false, late: false });
    expect(backupWarnings({ latest, good }, after(36.01))).toEqual({ failed: false, late: true });
    const fault = { at: after(24), ok: false };
    expect(backupWarnings({ latest: fault, good }, after(25))).toEqual({
      failed: true,
      late: false,
    });
    expect(backupWarnings({ latest: fault, good: undefined }, after(90))).toEqual({
      failed: true,
      late: false,
    });
  });
});

describe('a suspension under system.manage', () => {
  const suspend = async (person: string, context: Context): Promise<number | null> =>
    (
      await withContext(app, context, (client) =>
        client.query('update person set suspended_at = now(), suspended_by = $2 where id = $1', [
          person,
          admin,
        ]),
      )
    ).rowCount;

  test('reaches someone without an account whom the directory holds, and nobody it does not', async () => {
    const imported = await addPerson('imported');
    const unknown = await addPerson('self');
    expect(await suspend(imported, holding('applications.decide')).catch(() => 0)).toBe(0);
    expect(await suspend(unknown, holding('system.manage'))).toBe(0);
    expect(await suspend(imported, holding('system.manage'))).toBe(1);
  });

  test('holds the directory by itself: a statement that reads no row, which no read policy limits, leaves the others', async () => {
    await addPerson('self');
    const [reached] = await asAdmin<{ n: number }>(
      `select count(*)::int as n from person
        where account_sub is not null or person_in_directory(id) or id = $1`,
      [admin],
    );
    const { rowCount } = await withContext(app, holding('system.manage'), (client) =>
      client.query('update person set updated_at = now()'),
    );
    expect(rowCount).toBe(reached?.n);
  });
});

describe('claim_person and the address of a suspended person who has no account', () => {
  let count = 0;

  /** A person of the import who holds a new address, or `email`, unverified. */
  async function holder(email?: string): Promise<{ id: string; email: string }> {
    count += 1;
    const id = await addPerson('imported');
    const address = email ?? `suspended${String(count)}@example.org`;
    await asAdmin('insert into person_contact (person_id, email) values ($1, $2)', [id, address]);
    return { id, email: address };
  }

  /** Suspends a person, or lifts it, as staff do (`person_directory_guard`, 0032). */
  async function set(person: string, suspended: boolean): Promise<void> {
    await withContext(app, holding('system.manage'), (client) =>
      client.query(
        suspended
          ? 'update person set suspended_at = now(), suspended_by = $2 where id = $1'
          : 'update person set suspended_at = null, suspended_by = null where id = $1 and $2::uuid is not null',
        [person, admin],
      ),
    );
  }

  async function claim(sub: string, email: string, byLink = false): Promise<string | null> {
    const { rows } = await app.query<{ id: string | null }>(
      `select claim_person($1, $2, 'Ada', 'Example', 'en', $3)::text as id`,
      [sub, email, byLink],
    );
    return rows[0]?.id ?? null;
  }

  const peopleOf = (sub: string): Promise<object[]> =>
    asAdmin('select id from person where account_sub = $1', [sub]);

  test('a new account is refused, by the provider and by a link, and gets no person; once lifted it gets the record', async () => {
    const { id, email } = await holder();
    await set(id, true);
    expect(await refusalOf(claim('sub-new', email))).toEqual(SUSPENDED);
    expect(await refusalOf(claim('sub-new', email, true))).toEqual(SUSPENDED);
    expect(await peopleOf('sub-new')).toEqual([]);
    await set(id, false);
    expect(await claim('sub-new', email)).toBe(id);
  });

  test('the refusal is the one of a suspended account, word for word', async () => {
    const account = await addPerson('staff', 'sub-with-account');
    await set(account, true);
    const { id, email } = await holder();
    await set(id, true);
    const said = async (work: Promise<unknown>): Promise<object> => {
      const { message, code, constraint, detail, hint } = (await work.catch(
        (error: unknown) => error,
      )) as Record<string, unknown>;
      return { message, code, constraint, detail, hint };
    };
    const own = await said(claim('sub-with-account', 'with.account@example.org'));
    expect(own).toMatchObject(SUSPENDED);
    expect(await said(claim('sub-other', email))).toEqual(own);
  });

  test('a record merged into a suspended person leads nobody to them', async () => {
    const target = await holder();
    const folded = await holder();
    await asAdmin('update person set merged_into = $2, merged_at = now() where id = $1', [
      folded.id,
      target.id,
    ]);
    await set(target.id, true);
    expect(await refusalOf(claim('sub-folded', folded.email))).toEqual(SUSPENDED);
    expect(await peopleOf('sub-folded')).toEqual([]);
  });

  test('one suspended record among two of the address is enough, and the other is handed to nobody', async () => {
    const one = await holder();
    const other = await holder(one.email);
    await set(one.id, true);
    expect(await refusalOf(claim('sub-shared', one.email))).toEqual(SUSPENDED);
    expect(
      await asAdmin('select 1 from person where id = $1 and account_sub is not null', [other.id]),
    ).toEqual([]);
  });

  /**
   * What a claim of `sub` comes to when it began while another transaction held the record after `change`, which
   * committed once the claim waited for the row.
   */
  async function claimDuring(
    sub: string,
    record: { id: string; email: string },
    change: string,
    values: unknown[] = [],
  ): Promise<unknown> {
    return withClient(db.urls.admin, async (other) => {
      await other.query('begin');
      await other.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.permissions', 'system.manage', true)`,
        [admin],
      );
      await other.query(change, [record.id, ...values]);
      const claimed = claim(sub, record.email).catch((error: unknown) =>
        refusalOf(Promise.reject(error as Error)),
      );
      await expect
        .poll(
          () =>
            asAdmin(
              `select 1 from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock' and query like '%claim_person%'`,
            ),
          { timeout: 10_000 },
        )
        .toHaveLength(1);
      await other.query('commit');
      return claimed;
    });
  }

  const accountOf = (person: string): Promise<object[]> =>
    asAdmin('select account_sub from person where id = $1', [person]);

  test('a suspension that commits while the claim waits is refused, and the record stays without an account', async () => {
    const record = await holder();
    expect(
      await claimDuring(
        'sub-race',
        record,
        'update person set suspended_at = now(), suspended_by = $2 where id = $1',
        [admin],
      ),
    ).toEqual(SUSPENDED);
    expect(await accountOf(record.id)).toEqual([{ account_sub: null }]);
    expect(await peopleOf('sub-race')).toEqual([]);
  });

  test('two claims at once: the same account gets the record twice, another account does not take it over', async () => {
    const link = 'update person set account_sub = $2 where id = $1';
    const own = await holder();
    expect(await claimDuring('sub-twice', own, link, ['sub-twice'])).toBe(own.id);
    const record = await holder();
    const got = await claimDuring('sub-second', record, link, ['sub-first']);
    expect(got).not.toBe(record.id);
    expect(await accountOf(record.id)).toEqual([{ account_sub: 'sub-first' }]);
  });

  test('a record merged while the claim waits leads the account to the person it was merged into', async () => {
    const target = await holder();
    const folded = await holder();
    const got = await claimDuring(
      'sub-merged',
      folded,
      'update person set merged_into = $2, merged_at = now() where id = $1',
      [target.id],
    );
    expect(got).toBe(target.id);
    expect(await accountOf(folded.id)).toEqual([{ account_sub: null }]);
  });

  test('address_person_suspended tells such an address, or one merged into it, under roles.assign alone', async () => {
    const suspended = await holder();
    const folded = await holder();
    const live = await holder();
    await asAdmin('update person set merged_into = $2, merged_at = now() where id = $1', [
      folded.id,
      suspended.id,
    ]);
    await set(suspended.id, true);
    const asked = async (context: Context, email: string): Promise<unknown> =>
      withContext(app, context, async (client) => {
        const { rows } = await client.query<{ suspended: boolean }>(
          'select address_person_suspended($1) as suspended',
          [email],
        );
        return rows[0]?.suspended;
      });
    // A granter of a season holds the permission in its scope alone: the purpose names it.
    const ofSeason: Context = {
      actor: {
        person: admin,
        purpose: 'roles.assign',
        permissions: [],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
    for (const context of [holding('roles.assign'), ofSeason]) {
      expect(await asked(context, suspended.email)).toBe(true);
      expect(await asked(context, folded.email)).toBe(true);
      expect(await asked(context, live.email)).toBe(false);
    }
    expect(await asked(holding('system.manage'), suspended.email)).toBe(false);
    for (const [url, call] of [
      [db.urls.worker, 'address_person_suspended'],
      [db.urls.web, 'address_person_suspended'],
      [db.urls.app, 'suspended_without_account'],
    ] as const) {
      const run = withClient(url, (client) => client.query(`select ${call}('a@example.org')`));
      expect(await refusalOf(run)).toEqual({ code: DENIED });
    }
  });

  test('an account that has its person here keeps it: it takes nothing of the suspended record', async () => {
    const { id, email } = await holder();
    await set(id, true);
    const own = await addPerson('staff', 'sub-of-own');
    expect(await claim('sub-of-own', email)).toBe(own);
    expect(
      await asAdmin('select 1 from person where id = $1 and account_sub is null', [id]),
    ).toHaveLength(1);
  });
});
