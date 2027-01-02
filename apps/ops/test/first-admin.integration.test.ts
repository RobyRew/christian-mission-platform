/**
 * `ops first-admin` against the local cluster (docs/slices/P1-20.md): the first System Admin of an empty
 * production database, each refusal, and the way back when the only one is gone. Every person is invented.
 */
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { withContext } from '@platform/db/context';
import { carryOutErasures, decideErasure } from '@platform/db/lifecycle/erasure';
import { activateWaiting } from '@platform/db/roles';

import { EXIT_DONE, EXIT_REFUSED, EXIT_USAGE } from '../src/run.ts';
import {
  asApp,
  asWorker,
  deploy,
  dropDatabase,
  inside,
  LONG_TIMEOUT,
  newDatabaseName,
  ops,
  printed,
  query,
  secrets,
  type Settings,
  settingsFor,
} from './support.ts';

const NOTICES: Settings = {
  ORG_NAME: 'Example Missions',
  APP_ORIGIN: 'https://app.example.org',
  WEB_ORIGIN: 'https://example.org',
};

let database: string;
let env: Settings;

beforeEach(async () => {
  database = newDatabaseName();
  await deploy(database, 'production', ['bootstrap', 'migrate']);
  env = settingsFor(database, 'production', NOTICES);
}, LONG_TIMEOUT);

afterEach(async () => {
  await dropDatabase(database);
}, LONG_TIMEOUT);

function words(account: string, given: string, family: string, gone?: string): string[] {
  return [
    'first-admin',
    ...['--account', account, '--given-name', given, '--family-name', family],
    ...(gone === undefined ? [] : ['--admin-gone', gone]),
  ];
}

interface Holder {
  account: string;
  given_name: string;
  family_name: string;
  active: boolean;
  source: string;
  granted_by: string | null;
}

async function admins(): Promise<Holder[]> {
  return query<Holder & pg.QueryResultRow>(
    inside(database),
    `select p.account_sub as account, p.given_name, p.family_name, a.active, p.source,
            a.granted_by::text as granted_by
       from role_assignment a join person p on p.id = a.person_id
      where a.role = 'system_admin' and a.scope_type = 'org'
      order by a.created_at`,
  );
}

async function audit(): Promise<{ action: string; actor_system: string; fields: string[] }[]> {
  return query(
    inside(database),
    `select action, actor_system, fields from audit_event where action like 'role_assignment.grant%' order by id`,
  );
}

async function people(): Promise<number> {
  const [row] = await query<{ n: number }>(
    inside(database),
    'select count(*)::int as n from person',
  );
  return row?.n ?? -1;
}

async function outbox(): Promise<
  { recipient: string; subject: string; queued_by_system: string; body_text: string }[]
> {
  return query(
    inside(database),
    `select recipient, subject, queued_by_system, body_text from email_outbox order by recipient`,
  );
}

/** A person as the superuser writes one, with a role, an address and whether they are suspended. */
async function add(options: {
  account: string;
  names?: [string, string];
  role?: string;
  active?: boolean;
  ended?: boolean;
  email?: string;
  verified?: boolean;
  locale?: string;
  suspendedBy?: string;
}): Promise<string> {
  const [given, family] = options.names ?? ['Ilinca', 'Quorvalin'];
  const [row] = await query<{ id: string }>(
    inside(database),
    `insert into person (given_name, family_name, source, account_sub, locale, suspended_at, suspended_by)
     values ($1, $2, 'self', $3, $4, case when $5::uuid is null then null else now() end, $5::uuid)
     returning id::text as id`,
    [given, family, options.account, options.locale ?? 'en', options.suspendedBy ?? null],
  );
  const id = row?.id ?? '';
  if (options.role !== undefined) {
    await query(
      inside(database),
      `insert into role_assignment (person_id, role, scope_type, active, starts_at, ends_at)
       values ($1, $2, 'org', $3, now() - interval '2 days',
               case when $4 then now() - interval '1 day' end)`,
      [id, options.role, options.active ?? true, options.ended ?? false],
    );
  }
  if (options.email !== undefined) {
    await query(
      inside(database),
      `insert into person_contact (person_id, email, verified_at)
       values ($1, $2, case when $3 then now() end)`,
      [id, options.email, options.verified ?? true],
    );
  }
  return id;
}

async function refused(argv: string[], pattern: RegExp, settings = env): Promise<void> {
  const before = { people: await people(), admins: await admins(), audit: await audit() };
  const { code, lines } = await ops(argv, settings);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(pattern);
  expect(code).toBe(EXIT_REFUSED);
  expect({ people: await people(), admins: await admins(), audit: await audit() }).toEqual(before);
  expect(await outbox()).toEqual([]);
}

describe('the first System Admin', () => {
  test(
    'is a person of that account whose role waits, in one audit entry of the instance, and becomes active by their own second factor',
    async () => {
      const { code, lines } = await ops(words('acc_first-1', ' Ana ', 'Țintă'), env);
      expect(code).toBe(EXIT_DONE);
      expect(lines).toEqual([
        'first-admin done: the role waits until its person signs in and adds a second factor at /account/second-factor',
      ]);
      expect(await admins()).toEqual([
        {
          account: 'acc_first-1',
          given_name: 'Ana',
          family_name: 'Țintă',
          active: false,
          source: 'staff',
          granted_by: null,
        },
      ]);
      expect(await audit()).toEqual([
        {
          action: 'role_assignment.grant.first_admin',
          actor_system: 'instance',
          fields: [
            ...['given_name', 'family_name', 'source', 'account_sub'],
            ...['person_id', 'role', 'scope_type', 'reason', 'active'],
          ],
        },
      ]);
      expect(await outbox()).toEqual([]);

      // As `app` activates it once the provider says that a second factor is there.
      const [person] = await query<{ id: string }>(
        inside(database),
        'select id::text as id from person',
      );
      const pool = new pg.Pool({ connectionString: asApp(database), max: 1 });
      try {
        const own = {
          actor: { person: person?.id ?? '', permissions: [], regions: [], seasons: [], teams: [] },
        };
        const waits = await withContext(
          pool,
          own,
          async (client) =>
            (await client.query<{ active: boolean }>('select active from role_assignment')).rows,
        );
        expect(waits).toEqual([{ active: false }]);
        const ids = await activateWaiting(pool, { person: person?.id ?? '' });
        expect(ids).toHaveLength(1);
      } finally {
        await pool.end();
      }
      expect((await admins()).map((row) => row.active)).toEqual([true]);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused when someone holds the role',
    async () => {
      await add({ account: 'acc_old', role: 'system_admin' });
      await refused(words('acc_new', 'Ana', 'Example'), /there is a System Admin already/);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused when someone waits for the role',
    async () => {
      await add({ account: 'acc_old', role: 'system_admin', active: false });
      await refused(words('acc_new', 'Ana', 'Example'), /waits for their second factor/);
    },
    LONG_TIMEOUT,
  );

  test(
    'is made when the only assignment there was has ended',
    async () => {
      await add({ account: 'acc_old', role: 'system_admin', ended: true });
      expect((await ops(words('acc_new', 'Ana', 'Example'), env)).code).toBe(EXIT_DONE);
      expect(await admins()).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused when the account has a person, whose names are not changed',
    async () => {
      await add({ account: 'acc_known' });
      await refused(words('acc_known', 'Ilinca', 'Quorvalin'), /the account has a person already/);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused on a database marked staging, whatever the settings say',
    async () => {
      const name = pg.escapeIdentifier(database);
      await query(
        inside('postgres'),
        `alter database ${name} set platform.environment = 'staging'`,
      );
      await refused(words('acc_new', 'Ana', 'Example'), /carries the mark/);
      await refused(
        words('acc_new', 'Ana', 'Example'),
        /this step is for production/,
        settingsFor(database, 'staging', NOTICES),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'takes no account, name or reason out of form, and repeats none',
    async () => {
      for (const [argv, pattern] of [
        [words('two words', 'Ana', 'Example'), /^--account takes/],
        [words('acc_new', '   ', 'Example'), /^--given-name takes/],
        [words('acc_new', 'Ana', 'x'.repeat(101)), /^--family-name takes/],
        [words('acc_new', 'Ana\u0007', 'Example'), /^--given-name takes/],
        [words('acc_new', 'Ana', 'Example', 'Quorvalin quarrelled'), /^--admin-gone takes one of/],
        [['first-admin', '--account', 'acc_new', '--given-name', 'Ana'], /^usage: /],
      ] as const) {
        const { code, lines } = await ops(argv, env);
        expect(code).toBe(EXIT_USAGE);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(pattern);
        expect(lines[0]).not.toContain('Quorvalin');
      }
      expect(await people()).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

test(
  'two runs at once make one System Admin',
  async () => {
    const runs = await Promise.all(
      ['acc_a', 'acc_b', 'acc_c'].map((account) => ops(words(account, 'Ana', 'Example'), env)),
    );
    expect(runs.map((run) => run.code).sort()).toEqual([EXIT_DONE, EXIT_REFUSED, EXIT_REFUSED]);
    expect(await admins()).toHaveLength(1);
    expect(await people()).toBe(1);
  },
  LONG_TIMEOUT,
);

describe('the way back: --admin-gone', () => {
  test(
    'adds one beside the old, says why in the audit entry, and tells every System Admin and Director with an address',
    async () => {
      const old = await add({ account: 'acc_old', role: 'system_admin', email: 'old@example.org' });
      await add({
        account: 'acc_dir',
        role: 'director',
        email: 'director@example.org',
        locale: 'ro',
      });
      // Told nothing: no address, one not verified, another role, a role that ended, a suspended person.
      await add({ account: 'acc_dir2', role: 'director' });
      await add({
        account: 'acc_dir3',
        role: 'director',
        email: 'typed@example.org',
        verified: false,
      });
      await add({ account: 'acc_tre', role: 'treasurer', email: 'treasurer@example.org' });
      await add({ account: 'acc_dir4', role: 'director', email: 'past@example.org', ended: true });
      await add({
        account: 'acc_dir5',
        role: 'director',
        email: 'wait@example.org',
        active: false,
      });
      await add({
        account: 'acc_dir6',
        role: 'director',
        email: 'suspended@example.org',
        suspendedBy: old,
      });

      const { code, lines } = await ops(words('acc_new', 'Ana', 'Example', 'lost_access'), env);
      expect(code).toBe(EXIT_DONE);
      expect(lines).toContain('2 notices queued to the other System Admins and Directors');
      expect((await admins()).map(({ account, active }) => [account, active])).toEqual([
        ['acc_old', true],
        ['acc_new', false],
      ]);
      expect((await audit()).map(({ action, actor_system }) => [action, actor_system])).toEqual([
        ['role_assignment.grant.admin_lost_access', 'instance'],
      ]);
      const mail = await outbox();
      expect(mail.map((row) => row.recipient)).toEqual(['director@example.org', 'old@example.org']);
      expect(mail.every((row) => row.queued_by_system === 'instance')).toBe(true);
      expect(mail[1]?.body_text).toContain('Ana Example');
      expect(mail[1]?.body_text).toContain('https://app.example.org/settings/history');
      expect(mail[0]?.body_text).toContain('Administrator de sistem');
    },
    LONG_TIMEOUT,
  );

  test(
    'gives the role to the person the account has, when the names are theirs',
    async () => {
      await add({ account: 'acc_old', role: 'system_admin' });
      await add({
        account: 'acc_dir',
        names: ['Radu', 'Example'],
        role: 'director',
        email: 'radu@example.org',
      });
      await refused(words('acc_dir', 'Radu', 'Another', 'left'), /a person of another name/);
      const { code, lines } = await ops(words('acc_dir', 'radu', 'Example', 'left'), env);
      expect(code).toBe(EXIT_DONE);
      expect(lines.some((line) => line.includes('nobody was told'))).toBe(true);
      expect(await people()).toBe(2);
      expect((await admins()).map((row) => [row.account, row.given_name])).toEqual([
        ['acc_old', 'Ilinca'],
        ['acc_dir', 'Radu'],
      ]);
      await expect(audit()).resolves.toMatchObject([
        { fields: ['person_id', 'role', 'scope_type', 'reason', 'active'] },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'gives the role to a Director when the data of the only System Admin was erased',
    async () => {
      const old = await add({ account: 'acc_old', role: 'system_admin', email: 'old@example.org' });
      const director = await add({
        account: 'acc_dir',
        names: ['Radu', 'Example'],
        role: 'director',
        email: 'radu@example.org',
      });
      // As the page of data requests decides it for a Director, and as the worker's lane carries it out.
      const app = new pg.Client({ connectionString: asApp(database) });
      const worker = new pg.Client({ connectionString: asWorker(database) });
      await app.connect();
      await worker.connect();
      try {
        const actor = {
          person: director,
          purpose: 'seasons.delete_data',
          permissions: ['seasons.delete_data'],
          regions: [],
          seasons: [],
          teams: [],
        };
        await withContext(app, { actor }, (client) =>
          decideErasure(client, director, { person: old }),
        );
        const done = await withContext(worker, { system: 'retention' }, (client) =>
          carryOutErasures(client),
        );
        expect(done.map((each) => each.person)).toEqual([old]);
      } finally {
        await app.end();
        await worker.end();
      }
      const standing = `select count(*)::int as n from role_assignment
                         where role = 'system_admin' and revoked_at is null`;
      expect(await query(inside(database), standing)).toEqual([{ n: 0 }]);

      // The plain command says which of its two forms takes a person the platform knows.
      await refused(words('acc_dir', 'Radu', 'Example'), /has a person already: .* --admin-gone/);
      await refused(words('acc_dir', 'Radu', 'Another', 'left'), /a person of another name/);
      const { code, lines } = await ops(words('acc_dir', 'Radu', 'Example', 'left'), env);
      expect(lines[0]).toMatch(/^first-admin done/);
      expect(code).toBe(EXIT_DONE);
      // No assignment of the role stands beside the new one, so none is there to revoke.
      expect(lines.some((line) => line.includes('revokes'))).toBe(false);
      expect(await people()).toBe(2);
      expect((await admins()).filter((row) => row.account === 'acc_dir')).toHaveLength(1);
      expect((await audit()).at(-1)).toMatchObject({
        action: 'role_assignment.grant.admin_left',
        actor_system: 'instance',
        fields: ['person_id', 'role', 'scope_type', 'reason', 'active'],
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused when nobody ever held the role, for a suspended person and for the holder',
    async () => {
      await refused(words('acc_new', 'Ana', 'Example', 'left'), /nobody has ever held the role/);
      const old = await add({ account: 'acc_old', role: 'system_admin' });
      await add({ account: 'acc_sus', suspendedBy: old });
      await refused(words('acc_sus', 'Ilinca', 'Quorvalin', 'left'), /suspended/);
      await refused(words('acc_old', 'Ilinca', 'Quorvalin', 'left'), /holds the role, or waits/);
    },
    LONG_TIMEOUT,
  );

  test(
    'without what the notices are written with it does nothing',
    async () => {
      await add({ account: 'acc_old', role: 'system_admin' });
      const { code, lines } = await ops(
        words('acc_new', 'Ana', 'Example', 'left'),
        settingsFor(database, 'production'),
      );
      expect(lines).toEqual(['not set or out of form: APP_ORIGIN, ORG_NAME, WEB_ORIGIN']);
      expect(code).toBe(EXIT_USAGE);
      expect(await people()).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a notice that cannot be written takes the role back with it',
    async () => {
      await add({ account: 'acc_old', role: 'system_admin', email: 'old@example.org' });
      await query(
        inside(database),
        `alter table email_outbox add constraint planted check (kind <> 'role.instance')`,
      );
      const { code, lines } = await ops(words('acc_new', 'Ana', 'Example', 'left'), env);
      expect(lines).toEqual(['first-admin failed: code 23514']);
      expect(code).toBe(EXIT_REFUSED);
      expect(await people()).toBe(1);
      expect(await audit()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

test('no line any command printed holds a password, an address, a name or an account', () => {
  expect(printed.length).toBeGreaterThan(0);
  for (const line of printed) {
    for (const secret of [...secrets(), 'acc_', 'Ana', 'Quorvalin', '@example.org']) {
      expect(line).not.toContain(secret);
    }
  }
});
