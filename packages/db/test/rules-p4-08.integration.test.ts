/**
 * The rules of 0059_owed_notices.sql, and of the muted kinds of 0045_tasks.sql and 0043 (docs/hardening.md,
 * "P4-08 — the owed notices"): the trigger that notes an assignment that became active, the job's function
 * that lists those notices, the Alumni role given at a merge, and the muted task kinds. People are invented
 * and written through the superuser; each question runs in one transaction that is rolled back, as the role
 * and context the rule names. Each refusal is asked beside the same call made by someone the rule lets through.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const HELPER = '5eed0203-0001-4000-8000-000000000005';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const PRINT = '5eed0305-0001-4000-8000-000000000001';
const CRAFTS = '5eed0305-0001-4000-8000-000000000002';
const GAMES = '5eed0305-0001-4000-8000-000000000003';
const FORMS = '5eed0305-0001-4000-8000-000000000006';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  teams?: string[];
  live?: boolean;
}

async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', $7, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
            set_config('platform.teams', $6, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
      (hand.teams ?? []).join(','),
      hand.live === false
        ? ''
        : (await client.query<{ at: string }>(`select now()::text as at`)).rows[0]?.at,
    ],
  );
}

/** Runs `work` on one connection in a transaction that is rolled back. */
async function rolledBack<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

async function refusalCode(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'none';
  }
}

let counter = 0;

async function addPerson(
  client: pg.Client,
  given: string,
  options: {
    source?: string;
    account?: boolean;
    suspendedBy?: string;
    verified?: boolean | null;
  } = {},
): Promise<string> {
  counter += 1;
  const { rows } = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, source, account_sub, suspended_at, suspended_by)
     values ($1, 'Example', $2, $3, case when $4::uuid is null then null else now() end, $4)
     returning id::text as id`,
    [
      given,
      options.source ?? 'staff',
      options.account === true ? `example-sub-${counter}` : null,
      options.suspendedBy ?? null,
    ],
  );
  const id = rows[0]?.id ?? '';
  if (options.verified !== null && options.verified !== undefined) {
    await client.query(
      `insert into person_contact (person_id, email, verified_at)
       values ($1, $2, case when $3 then now() end)`,
      [id, `${given.toLowerCase()}-${counter}@example.org`, options.verified],
    );
  }
  return id;
}

async function addAssignment(
  client: pg.Client,
  person: string,
  role: string,
  options: { grantedBy?: string | null; revoked?: boolean } = {},
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into role_assignment (person_id, role, scope_type, granted_by, active, revoked_at)
     values ($1, $2, 'org', $3, false, case when $4 then now() end)
     returning id::text as id`,
    [person, role, options.grantedBy ?? null, options.revoked === true],
  );
  return rows[0]?.id ?? '';
}

/** Lets a statement through the guard of an assignment, which a context of the person's own passes. */
async function unguarded(client: pg.Client): Promise<void> {
  await client.query('alter table role_assignment disable trigger role_assignment_guard');
}

async function noticesOf(client: pg.Client, assignment: string): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    `select count(*)::integer as n from role_activation_notice where assignment_id = $1`,
    [assignment],
  );
  return rows[0]?.n ?? 0;
}

async function activate(client: pg.Client, assignment: string, hand: Hand): Promise<void> {
  await writeContext(client, hand);
  await client.query(`update role_assignment set active = true where id = $1`, [assignment]);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('role_activation_notify notes an assignment that became active, once, for its granter', () => {
  test(
    'inactive to active with a granter other than the person, in a live context, writes one notice',
    async () => {
      const noted = await rolledBack(async (client) => {
        const granter = await addPerson(client, 'Granter');
        const person = await addPerson(client, 'Person');
        const assignment = await addAssignment(client, person, 'coordinator', {
          grantedBy: granter,
        });
        const before = await noticesOf(client, assignment);
        await activate(client, assignment, { person });
        return { before, after: await noticesOf(client, assignment) };
      });
      expect(noted).toEqual({ before: 0, after: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    'an assignment already active, a revoked one, one without a granter, one granted by the person and a context that is not live note nothing',
    async () => {
      const result = await rolledBack(async (client) => {
        const granter = await addPerson(client, 'Granter');
        const person = await addPerson(client, 'Person');
        // The control of every case below: the same statement, one notice.
        const control = await addAssignment(client, person, 'coordinator', { grantedBy: granter });
        await activate(client, control, { person });

        // active to active: the notice is removed, the statement repeated, and nothing is written again.
        await client.query(`delete from role_activation_notice where assignment_id = $1`, [
          control,
        ]);
        await client.query(`update role_assignment set active = true where id = $1`, [control]);
        const stillActive = await noticesOf(client, control);

        await unguarded(client);
        const revoked = await addAssignment(client, person, 'editor', {
          grantedBy: granter,
          revoked: true,
        });
        await activate(client, revoked, { person });
        const noGranter = await addAssignment(client, person, 'treasurer', { grantedBy: null });
        await activate(client, noGranter, { person });
        const own = await addAssignment(client, person, 'director', { grantedBy: person });
        await activate(client, own, { person });
        const idle = await addAssignment(client, person, 'system_admin', { grantedBy: granter });
        await activate(client, idle, { person, live: false });
        return {
          stillActive,
          revoked: await noticesOf(client, revoked),
          noGranter: await noticesOf(client, noGranter),
          own: await noticesOf(client, own),
          idle: await noticesOf(client, idle),
        };
      });
      expect(result).toEqual({ stillActive: 0, revoked: 0, noGranter: 0, own: 0, idle: 0 });
    },
    LONG_TIMEOUT,
  );

  test(
    'an assignment that turns active a second time keeps its one notice',
    async () => {
      const noticed = await rolledBack(async (client) => {
        const granter = await addPerson(client, 'Granter');
        const person = await addPerson(client, 'Person');
        const assignment = await addAssignment(client, person, 'coordinator', {
          grantedBy: granter,
        });
        await activate(client, assignment, { person });
        await unguarded(client);
        await client.query(`update role_assignment set active = false where id = $1`, [assignment]);
        await activate(client, assignment, { person });
        return noticesOf(client, assignment);
      });
      expect(noticed).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('role_activation_notices_due is the reminders job, tells a granter who can be mailed, and marks each notice sent once', () => {
  const DUE = `select notice::text as notice, email, role from role_activation_notices_due()`;

  test(
    'refuses every context but reminders with 42501; reminders is let through',
    async () => {
      const refused = await rolledBack(async (client) => {
        await client.query('set local role worker_rw');
        await writeContext(client, { system: 'digest' });
        return refusalCode(client.query(DUE));
      });
      expect(refused).toBe('42501');
      const idle = await rolledBack(async (client) => {
        await client.query('set local role worker_rw');
        await writeContext(client, {});
        return refusalCode(client.query(DUE));
      });
      expect(idle).toBe('42501');
      const allowed = await rolledBack(async (client) => {
        await client.query('set local role worker_rw');
        await writeContext(client, { system: 'reminders' });
        return refusalCode(client.query(DUE));
      });
      expect(allowed).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'gives a row only for a granter that is not suspended and has a verified address, and marks every notice sent once',
    async () => {
      const result = await rolledBack(async (client) => {
        const person = await addPerson(client, 'Person');
        const admin = await addPerson(client, 'Admin');
        const good = await addPerson(client, 'Good', { verified: true });
        const suspended = await addPerson(client, 'Suspended', {
          verified: true,
          suspendedBy: admin,
        });
        const unverified = await addPerson(client, 'Unverified', { verified: false });
        const noAddress = await addPerson(client, 'Bare');
        const made: Record<string, string> = {};
        for (const [name, granter, role] of [
          ['good', good, 'coordinator'],
          ['suspended', suspended, 'editor'],
          ['unverified', unverified, 'treasurer'],
          ['noAddress', noAddress, 'director'],
        ] as const) {
          const assignment = await addAssignment(client, person, role, { grantedBy: granter });
          const { rows } = await client.query<{ id: string }>(
            `insert into role_activation_notice (assignment_id) values ($1) returning id::text as id`,
            [assignment],
          );
          made[name] = rows[0]?.id ?? '';
        }
        await client.query('set local role worker_rw');
        await writeContext(client, { system: 'reminders' });
        const first = await client.query<{ notice: string; email: string; role: string }>(DUE);
        const second = await client.query<{ notice: string }>(DUE);
        await client.query('reset role');
        const unsent = await client.query<{ n: number }>(
          `select count(*)::integer as n from role_activation_notice where sent_at is null`,
        );
        return {
          told: first.rows.map((row) => ({ notice: row.notice, role: row.role })),
          good: made['good'],
          again: second.rows.length,
          unsent: unsent.rows[0]?.n,
        };
      });
      expect(result.told).toEqual([{ notice: result.good, role: 'coordinator' }]);
      expect(result.again).toBe(0);
      expect(result.unsent).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('merge_alumni gives the Alumni role of each archived season of a merged imported record, once', () => {
  const MERGE = `select merge_alumni($1::uuid) as given`;
  const MERGER: Hand = {
    person: SAM,
    purpose: 'applications.decide',
    permissions: ['applications.decide'],
  };

  /** Archives a season as the superuser, past `season_guard`, inside the open transaction. */
  async function archive(client: pg.Client, season: string): Promise<void> {
    await client.query('alter table season disable trigger season_guard');
    await client.query(`update season set state = 'archived', featured = false where id = $1`, [
      season,
    ]);
    await client.query('alter table season enable always trigger season_guard');
  }

  /** An imported record merged into a person with an account, the record in `seasons`. */
  async function scene(
    client: pg.Client,
    seasons: string[],
    options: { source?: string; merged?: boolean; account?: boolean; targetAccount?: boolean } = {},
  ): Promise<{ record: string; target: string }> {
    const target = await addPerson(client, 'Target', {
      source: 'self',
      account: options.targetAccount ?? true,
    });
    const record = await addPerson(client, 'Record', {
      source: options.source ?? 'imported',
      account: options.account ?? false,
    });
    if (options.merged !== false) {
      await client.query(`update person set merged_into = $2, merged_at = now() where id = $1`, [
        record,
        target,
      ]);
    }
    for (const season of seasons) {
      await client.query(`insert into participation (person_id, season_id) values ($1, $2)`, [
        record,
        season,
      ]);
    }
    return { record, target };
  }

  async function merge(client: pg.Client, record: string, hand: Hand = MERGER): Promise<number> {
    await client.query('set local role app_rw');
    await writeContext(client, hand);
    const { rows } = await client.query<{ given: number }>(MERGE, [record]);
    await client.query('reset role');
    return rows[0]?.given ?? -1;
  }

  async function alumniOf(client: pg.Client, person: string): Promise<string[]> {
    const { rows } = await client.query<{ season: string }>(
      `select season_id::text as season from role_assignment
        where person_id = $1 and role = 'alumni' order by season_id`,
      [person],
    );
    return rows.map((row) => row.season);
  }

  test(
    'refuses a context without applications.decide with 42501; the same call with it gives the role',
    async () => {
      const refused = await rolledBack(async (client) => {
        const { record } = await scene(client, [SUMMER_CAMPS_2025]);
        return refusalCode(merge(client, record, { person: SAM, permissions: [] }));
      });
      expect(refused).toBe('42501');
      const given = await rolledBack(async (client) => {
        const { record } = await scene(client, [SUMMER_CAMPS_2025]);
        return merge(client, record);
      });
      expect(given).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'gives 0 for a record that is not imported, one not merged, one with an account, or a target without account',
    async () => {
      const result = await rolledBack(async (client) => {
        const seasons = [SUMMER_CAMPS_2025];
        const own = await scene(client, seasons, { source: 'self' });
        const unmerged = await scene(client, seasons, { merged: false });
        const withAccount = await scene(client, seasons, { account: true });
        const bare = await scene(client, seasons, { targetAccount: false });
        return {
          own: await merge(client, own.record),
          unmerged: await merge(client, unmerged.record),
          withAccount: await merge(client, withAccount.record),
          bare: await merge(client, bare.record),
          held: [
            await alumniOf(client, own.target),
            await alumniOf(client, unmerged.target),
            await alumniOf(client, withAccount.target),
            await alumniOf(client, bare.target),
          ],
        };
      });
      expect(result).toEqual({
        own: 0,
        unmerged: 0,
        withAccount: 0,
        bare: 0,
        held: [[], [], [], []],
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'grants each archived season once, none already held and none open, one audit entry each',
    async () => {
      const result = await rolledBack(async (client) => {
        // The featured season is open: its participation gives nothing until it is archived.
        const first = await scene(client, [SUMMER_CAMPS_2025, SUMMER_CAMPS]);
        const givenOpen = await merge(client, first.record);
        const heldOpen = await alumniOf(client, first.target);

        await archive(client, SUMMER_CAMPS);
        // The target already holds the role of the older season.
        const second = await scene(client, [SUMMER_CAMPS_2025, SUMMER_CAMPS]);
        await client.query(
          `insert into role_assignment (person_id, role, scope_type, season_id, active)
           values ($1, 'alumni', 'season', $2, true)`,
          [second.target, SUMMER_CAMPS_2025],
        );
        const givenOne = await merge(client, second.record);
        const heldOne = await alumniOf(client, second.target);
        const again = await merge(client, second.record);

        const third = await scene(client, [SUMMER_CAMPS_2025, SUMMER_CAMPS]);
        const givenBoth = await merge(client, third.record);
        const heldBoth = await alumniOf(client, third.target);
        const audit = await client.query<{ n: number }>(
          `select count(*)::integer as n from audit_event a
            where a.action = 'role_assignment.grant' and a.entity = 'role_assignment'
              and a.actor_person = $2
              and a.entity_id in (select id::text from role_assignment where person_id = $1)`,
          [third.target, SAM],
        );
        return {
          givenOpen,
          heldOpen,
          givenOne,
          heldOne,
          again,
          givenBoth,
          heldBoth,
          audit: audit.rows[0]?.n,
        };
      });
      expect(result.givenOpen).toBe(1);
      expect(result.heldOpen).toEqual([SUMMER_CAMPS_2025]);
      expect(result.givenOne).toBe(1);
      expect(result.heldOne).toEqual([SUMMER_CAMPS_2025, SUMMER_CAMPS].sort());
      expect(result.again).toBe(0);
      expect(result.givenBoth).toBe(2);
      expect(result.heldBoth).toEqual([SUMMER_CAMPS_2025, SUMMER_CAMPS].sort());
      expect(result.audit).toBe(2);
    },
    LONG_TIMEOUT,
  );
});

describe('a muted task kind writes no notification (notification_add under task_assignee_notify and task_due_notices)', () => {
  const MANAGER: Hand = { person: SAM, purpose: 'tasks.manage', seasons: [SUMMER_CAMPS] };
  const ASSIGNED = `select count(*)::integer as n from notification where kind = 'task_assigned' and person_id = $1 and subject_id = $2`;
  const DUE_TOLD = `select count(*)::integer as n from notification where kind = 'task_due' and person_id = $1 and subject_id = $2`;

  async function mute(client: pg.Client, person: string, kind: string): Promise<void> {
    await client.query(
      `insert into notification_pref (person_id, kind, enabled) values ($1, $2, false)`,
      [person, kind],
    );
  }

  async function assignAs(client: pg.Client, person: string): Promise<number> {
    await client.query('set local role app_rw');
    await writeContext(client, MANAGER);
    await client.query(
      `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)`,
      [GAMES, TEAM_NORTH, person],
    );
    await client.query('reset role');
    return (await client.query<{ n: number }>(ASSIGNED, [person, GAMES])).rows[0]?.n ?? -1;
  }

  test(
    'an assignment tells the person unless they muted task_assigned; muting task_due does not stop it',
    async () => {
      const open = await rolledBack((client) => assignAs(client, HELPER));
      expect(open).toBe(1);
      const otherKind = await rolledBack(async (client) => {
        await mute(client, HELPER, 'task_due');
        return assignAs(client, HELPER);
      });
      expect(otherKind).toBe(1);
      const muted = await rolledBack(async (client) => {
        await mute(client, HELPER, 'task_assigned');
        return assignAs(client, HELPER);
      });
      expect(muted).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'the due job tells each assignee unless they muted task_due; muting task_assigned does not stop it',
    async () => {
      async function run(mutedKind: string | null): Promise<{ muted: number; others: number }> {
        return rolledBack(async (client) => {
          await client.query(`update task set due_on = current_date where id = $1`, [PRINT]);
          await client.query(`update task set due_on = current_date + 5 where id = $1`, [CRAFTS]);
          await client.query(`update task set due_on = current_date + 5 where id = $1`, [GAMES]);
          await client.query(`update task set due_on = current_date + 5 where id = $1`, [FORMS]);
          const { rows } = await client.query<{ person_id: string }>(
            `select person_id::text from task_assignee where task_id = $1 order by person_id`,
            [PRINT],
          );
          const [target, ...rest] = rows.map((row) => row.person_id);
          if (target === undefined || rest.length === 0)
            throw new Error('The seed gives PRINT two assignees');
          if (mutedKind !== null) await mute(client, target, mutedKind);
          await client.query('set local role worker_rw');
          await writeContext(client, { system: 'reminders' });
          await client.query(`select task_due_notices()`);
          await client.query('reset role');
          const mine =
            (await client.query<{ n: number }>(DUE_TOLD, [target, PRINT])).rows[0]?.n ?? -1;
          let others = 0;
          for (const person of rest) {
            others +=
              (await client.query<{ n: number }>(DUE_TOLD, [person, PRINT])).rows[0]?.n ?? 0;
          }
          return { muted: mine, others: others - rest.length };
        });
      }
      expect(await run(null)).toEqual({ muted: 1, others: 0 });
      expect(await run('task_assigned')).toEqual({ muted: 1, others: 0 });
      expect(await run('task_due')).toEqual({ muted: 0, others: 0 });
    },
    LONG_TIMEOUT,
  );
});
