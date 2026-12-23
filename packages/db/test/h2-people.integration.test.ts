/**
 * The hardening reviews H2 and H3 (docs/hardening.md, "Hardening review H2 and H3"): the people directory, the
 * contributions and the claim of an imported record, each as a test of 0067_people_contributions.sql or of the
 * code beside it; and what the first wave left owed (the holdings of a person, two clauses of the role guard's
 * branch for an erasure). The seed gives the season summer-camps-2027 (open, with accepted applications and
 * contributions) and summer-camps-2025 (archived); the test adds people, roles and invitations of its own.
 * Rows are written as the superuser; staff questions are asked as `app_rw` in a context made by hand. Names
 * and addresses are invented.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { authorize } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { readPerson } from '../../apply/src/people/directory.ts';
import { loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;
const RETENTION: Context = { system: 'retention' };
const IMPORT_CLI = fileURLToPath(new URL('../../apply/src/people/import-cli.ts', import.meta.url));

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;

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

/** A context of `person` made for `permission`, held for the organisation (with `also` beside it). */
function staff(person: string, permission: string, also: string[] = []): Context {
  return {
    actor: {
      person,
      purpose: permission,
      permissions: [permission, ...also],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A context of `person` made for `permission` in the seasons named, held for none of the organisation. */
function inSeasons(person: string, permission: string, seasons: string[]): Context {
  return {
    actor: { person, purpose: permission, permissions: [], regions: [], seasons, teams: [] },
  };
}

async function asApp<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

/** What a statement answered: its rows written, or the SQLSTATE and constraint it was refused with. */
type Answer = { rows: number } | { code: string | undefined; constraint: string | undefined };

async function answerOf(work: () => Promise<{ rowCount: number | null }>): Promise<Answer> {
  try {
    return { rows: (await work()).rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** A statement of `app_rw` in `context`, rolled back whatever it answered. */
async function tryAsApp(context: Context, text: string, values: unknown[] = []): Promise<Answer> {
  const marker = new Error('roll back');
  let answer: Answer = { rows: -1 };
  await withContext(app, context, async (client) => {
    answer = await answerOf(() => client.query(text, values));
    throw marker;
  }).catch((error: unknown) => {
    if (error !== marker) throw error;
  });
  return answer;
}

async function addPerson(
  givenName: string,
  familyName = 'Example',
  source: 'staff' | 'imported' = 'staff',
): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, $2, $3) returning id::text as value`,
    [givenName, familyName, source],
  );
}

/** An invitation to Coordinator of the organisation made by `invitedBy`, accepted by `acceptedBy` if given. */
async function addInvitation(invitedBy: string, acceptedBy?: string): Promise<string> {
  return adminValue<string>(
    `insert into role_invitation (token_hash, address_hash, masked, role, scope_type, invited_by, created_at,
                                  expires_at, accepted_at, accepted_by, assignment_id)
     values (sha256(gen_random_uuid()::text::bytea), sha256(gen_random_uuid()::text::bytea), 'i***@example.org',
             'coordinator', 'org', $1, now() - interval '2 days', now() + interval '5 days',
             case when $2::uuid is null then null else now() - interval '1 day' end, $2::uuid,
             case when $2::uuid is null then null else gen_random_uuid() end)
     returning id::text as value`,
    [invitedBy, acceptedBy ?? null],
  );
}

let actor: string;
let open: string;
let archived: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);
  actor = await addPerson('Ilie');
  open = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  archived = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2025' and state = 'archived'`,
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// P2-01.1. No actor is made for a suspended person.
// ---------------------------------------------------------------------------------------------------------

describe('a suspended person has no actor (P2-01.1)', () => {
  let silvia: string;
  let sorin: string;

  beforeAll(async () => {
    silvia = await addPerson('Silvia');
    sorin = await addPerson('Sorin');
    await adminRows(
      `insert into role_assignment (person_id, role, scope_type, active)
       select p, 'system_admin', 'org', true from unnest(array[$1, $2]::uuid[]) p`,
      [silvia, sorin],
    );
    await adminRows('update person set suspended_at = now(), suspended_by = $2 where id = $1', [
      sorin,
      silvia,
    ]);
  });

  test('loadActor gives none for a suspended System Admin, and the actor of one who stands', async () => {
    expect(await loadActor(app, sorin, { secondFactor: true })).toBeUndefined();
    const standing = await loadActor(app, silvia, { secondFactor: true });
    expect(standing).toBeDefined();
    if (standing === undefined) return;
    expect(authorize(standing, 'system.manage', ORGANISATION).allowed).toBe(true);
  });

  test(
    'the import command refuses a suspended --as with exit 1, and runs for one who stands',
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'h2-people-'));
      try {
        const file = join(directory, 'sheet.csv');
        await writeFile(file, 'Given name,Family name\nToma,Exemplu\n');
        const run = (as: string): Promise<{ code: number; stderr: string }> =>
          new Promise((resolve) => {
            execFile(
              process.execPath,
              [
                IMPORT_CLI,
                '--file',
                file,
                '--season',
                'summer-camps-2025',
                '--as',
                as,
                '--dry-run',
              ],
              { env: { ...process.env, DATABASE_APP_URL: database.urls.app } },
              (error, _stdout, stderr) => {
                resolve({ code: error === null ? 0 : Number(error.code ?? 1), stderr });
              },
            );
          });
        const refused = await run(sorin);
        expect(refused.code).toBe(1);
        expect(refused.stderr).toContain('suspended');
        const done = await run(silvia);
        expect(done).toEqual({ code: 0, stderr: '' });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// P2-01.2. A person's page records the person and the candidates for a merge it read.
// ---------------------------------------------------------------------------------------------------------

describe("the access record of a person's page names and counts what it read (P2-01.2)", () => {
  test('the person and each candidate are named; the row count is all of them', async () => {
    const teodor = await addPerson('Teodor', 'Vulpescu');
    const teofil = await addPerson('Teofil', 'Vulpescu', 'imported');
    const teona = await addPerson('Teona', 'Vulpescu', 'imported');

    const page = await withContext(app, staff(actor, 'applications.read'), (client) =>
      readPerson(client, teodor),
    );
    const read = page.candidates.map((candidate) => candidate.id).sort();
    expect(read).toEqual([teofil, teona].sort());

    const [record] = await adminRows<{
      filter: { id: string; candidates?: string[] };
      rows: number;
    }>(
      `select filter, row_count as rows from data_access_event
        where subject = 'person' and filter ->> 'id' = $1
        order by id desc limit 1`,
      [teodor],
    );
    expect(record?.filter.id).toBe(teodor);
    expect([...(record?.filter.candidates ?? [])].sort()).toEqual(read);
    expect(record?.rows).toBe(1 + read.length);
  });
});

// ---------------------------------------------------------------------------------------------------------
// P2-04.1. contribution_list gives the country only to a reader of the application.
// ---------------------------------------------------------------------------------------------------------

describe('contribution_list gives the country only where the application may be read (P2-04.1)', () => {
  const list = (context: Context) =>
    asApp<{ application: string; country: string | null }>(
      context,
      'select application::text as application, country from contribution_list($1) order by application',
      [open],
    );

  test('a context of applications.read_contribution alone gets every row and no country', async () => {
    const rows = await list(staff(actor, 'applications.read_contribution'));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.country === null)).toBe(true);
    const inSeason = await list(inSeasons(actor, 'contributions.set', [open]));
    expect(inSeason.length).toBe(rows.length);
    expect(inSeason.every((row) => row.country === null)).toBe(true);
  });

  test('a context that also reads the applications gets each country as the application holds it', async () => {
    const rows = await list(staff(actor, 'applications.read_contribution', ['applications.read']));
    const held = await adminRows<{ application: string; country: string | null }>(
      `select id::text as application, country from application
        where season_id = $1 and status = 'accepted' order by id`,
      [open],
    );
    expect(rows).toEqual(held);
    expect(rows.some((row) => row.country !== null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------
// P2-04.2. A write of a contribution out of reach answers one refusal, whatever the application is.
// ---------------------------------------------------------------------------------------------------------

describe('a contribution out of reach is refused before anything of its application is told (P2-04.2)', () => {
  const INSERT = `insert into contribution (application_id, state) values ($1, 'paid')
                  on conflict (application_id) do nothing`;
  const ROW_SECURITY = { code: '42501', constraint: undefined };
  let submitted: string;
  let ownPerson: string;
  let own: string;
  let withContribution: string;
  let withoutContribution: string;

  /**
   * The insert of `app_rw` in a context made by hand for `contributions.set` in `seasons`, after the open
   * season was archived in the same transaction (as the superuser, past the season's guard), rolled back:
   * the seed has no accepted application in an archived season.
   */
  async function tryInArchived(
    person: string,
    seasons: string[],
    application: string,
  ): Promise<Answer> {
    return withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      try {
        // The season's own guard moves a season one state at a time; this test needs only its state. Its
        // history row names a person.
        await client.query('alter table season disable trigger season_guard');
        await client.query(
          `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true)`,
          [actor],
        );
        await client.query(`update season set state = 'archived', featured = false where id = $1`, [
          open,
        ]);
        await client.query('set local role app_rw');
        await client.query(
          `select set_config('platform.person', $1, true),
                  set_config('platform.purpose', 'contributions.set', true),
                  set_config('platform.seasons', $2, true)`,
          [person, seasons.join(',')],
        );
        return await answerOf(() => client.query(INSERT, [application]));
      } finally {
        await client.query('rollback');
      }
    });
  }

  beforeAll(async () => {
    submitted = await adminValue<string>(
      `select id::text as value from application where season_id = $1 and status = 'submitted' limit 1`,
      [open],
    );
    [ownPerson, own] = await adminRows<{ person: string; id: string }>(
      `select a.person_id::text as person, a.id::text as id from application a
        where a.season_id = $1 and a.status = 'accepted'
          and not exists (select from contribution c where c.application_id = a.id)
        order by a.id limit 1`,
      [open],
    ).then(([row]) => {
      if (row === undefined)
        throw new Error('The seed gives no accepted application without a contribution');
      return [row.person, row.id];
    });
    withContribution = await adminValue<string>(
      `select application_id::text as value from contribution where season_id = $1 order by 1 limit 1`,
      [open],
    );
    withoutContribution = await adminValue<string>(
      `select a.id::text as value from application a
        where a.season_id = $1 and a.status = 'accepted' and a.id <> $2
          and not exists (select from contribution c where c.application_id = a.id)
        order by a.id limit 1`,
      [open, own],
    );
  });

  test('out of reach: not accepted, accepted and archived, one own, one with a row, and none at all', async () => {
    const elsewhere = inSeasons(actor, 'contributions.set', [archived]);
    expect(await tryAsApp(elsewhere, INSERT, [submitted])).toEqual(ROW_SECURITY);
    expect(await tryAsApp(elsewhere, INSERT, [withoutContribution])).toEqual(ROW_SECURITY);
    expect(await tryAsApp(elsewhere, INSERT, [withContribution])).toEqual(ROW_SECURITY);
    expect(
      await tryAsApp(inSeasons(ownPerson, 'contributions.set', [archived]), INSERT, [own]),
    ).toEqual(ROW_SECURITY);
    expect(await tryAsApp(elsewhere, INSERT, ['00000000-0000-4000-8000-000000000000'])).toEqual(
      ROW_SECURITY,
    );
    expect(await tryInArchived(actor, [archived], withoutContribution)).toEqual(ROW_SECURITY);
  });

  test('in reach, the guard still says what the application is, and an accepted one is written', async () => {
    const here = inSeasons(actor, 'contributions.set', [open]);
    expect(await tryAsApp(here, INSERT, [submitted])).toEqual({
      code: '23514',
      constraint: 'contribution_accepted',
    });
    expect(
      await tryAsApp(inSeasons(ownPerson, 'contributions.set', [open]), INSERT, [own]),
    ).toEqual({ code: '23514', constraint: 'contribution_self' });
    expect(await tryAsApp(here, INSERT, [withoutContribution])).toEqual({ rows: 1 });
    expect(await tryInArchived(actor, [open], withoutContribution)).toEqual({
      code: '23514',
      constraint: 'contribution_archived',
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// P4-01.3. A claim writes the audit entry of each Alumni role it gives, outside any context too.
// ---------------------------------------------------------------------------------------------------------

describe('the claim of an imported record writes the audit entry of each Alumni role (P4-01.3)', () => {
  test('claimed outside any context: one role_assignment.grant per role, the claimant its actor', async () => {
    const imported = await addPerson('Iosif', 'Exemplu', 'imported');
    await adminRows(
      `insert into person_contact (person_id, email) values ($1, 'iosif.exemplu@example.org')`,
      [imported],
    );
    await adminRows('insert into participation (person_id, season_id) values ($1, $2)', [
      imported,
      archived,
    ]);

    const claimed = await withClient(
      database.urls.app,
      async (client) =>
        (
          await client.query<{ id: string }>(
            `select claim_person('sub-iosif-exemplu', 'iosif.exemplu@example.org', 'Iosif', 'Exemplu', 'en')::text as id`,
          )
        ).rows[0]?.id,
    );
    expect(claimed).toBe(imported);

    const roles = await adminRows<{ id: string; season: string }>(
      `select id::text as id, season_id::text as season from role_assignment
        where person_id = $1 and role = 'alumni'`,
      [imported],
    );
    expect(roles.map((role) => role.season)).toEqual([archived]);
    const entries = await adminRows<{
      entity: string;
      actor: string | null;
      system: string | null;
    }>(
      `select entity_id as entity, actor_person::text as actor, actor_system as system from audit_event
        where action = 'role_assignment.grant' and entity = 'role_assignment' and entity_id = $1`,
      [roles[0]?.id],
    );
    expect(entries).toEqual([{ entity: roles[0]?.id, actor: imported, system: null }]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Owed from H1. The holdings count an invitation the person made that someone accepted as kept.
// ---------------------------------------------------------------------------------------------------------

describe('the holdings of a person and their erasure agree on the invitations (H1, owed)', () => {
  let iacob: string;
  let holdings: { entity: string; holding: string; rows: number; kept: boolean }[];
  let removed: Record<string, number>;

  beforeAll(async () => {
    iacob = await addPerson('Iacob');
    const ilinca = await addPerson('Ilinca');
    const ivan = await addPerson('Ivan');
    await addInvitation(iacob, ilinca);
    await addInvitation(iacob);
    await addInvitation(ivan, iacob);

    holdings = await asApp(
      staff(actor, 'seasons.delete_data'),
      'select entity, holding, rows, kept from lifecycle_holdings($1)',
      [iacob],
    );
    await adminRows('insert into erasure (person_id, decided_by) values ($1, $2)', [iacob, actor]);
    await withContext(worker, RETENTION, (client) =>
      client.query('select person from erasure_carry_out()'),
    );
    removed = await adminValue<Record<string, number>>(
      'select removed as value from erasure where person_id = $1',
      [iacob],
    );
  }, LONG_TIMEOUT);

  test('the accepted invitation the person made is kept, in the group roles; the other two go', () => {
    expect(holdings.filter((row) => row.entity === 'role_invitation')).toEqual([
      { entity: 'role_invitation', holding: 'portal', rows: 2, kept: false },
      { entity: 'role_invitation', holding: 'roles', rows: 1, kept: true },
    ]);
  });

  test('what the page says goes is what the erasure removed, table by table', () => {
    const going: Record<string, number> = {};
    for (const row of holdings) {
      if (!row.kept) going[row.entity] = (going[row.entity] ?? 0) + row.rows;
    }
    expect(removed).toEqual(going);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Owed from H1. The two clauses of role_assignment_guard's branch for an erasure (0065, kept by 0066).
// ---------------------------------------------------------------------------------------------------------

describe("the role guard's branch for an erasure holds for the owner's statement of a scheduled erasure", () => {
  let person: string;
  let assignment: string;

  beforeAll(async () => {
    person = await addPerson('Eugen');
    assignment = await adminValue<string>(
      `insert into role_assignment (person_id, role, scope_type, season_id, active)
       values ($1, 'coordinator', 'season', $2, true) returning id::text as value`,
      [person, open],
    );
  });

  /**
   * As the superuser, in a transaction rolled back: `before` (an erasure, as the superuser), then `role`
   * when one is named, the system context `retention`, and the revocation the erasure makes.
   */
  async function revokeUnderRetention(
    before: string | undefined,
    role: string | undefined,
  ): Promise<Answer> {
    return withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      try {
        if (before !== undefined) await client.query(before, [person, actor]);
        if (role !== undefined) await client.query(`set local role ${role}`);
        await client.query(
          `select set_config('platform.at', now()::text, true), set_config('platform.system', 'retention', true)`,
        );
        return await answerOf(() =>
          client.query('update role_assignment set revoked_at = now() where id = $1', [assignment]),
        );
      } finally {
        await client.query('rollback');
      }
    });
  }

  const SCHEDULED = 'insert into erasure (person_id, decided_by) values ($1, $2)';
  const DONE = `insert into erasure (person_id, decided_by, state, done_at)
                values ($1, $2, 'done', now())`;
  const REFUSED = { code: '23514', constraint: 'role_assignment_guard' };

  test("the owner's statement of a person whose erasure is scheduled passes", async () => {
    expect(await revokeUnderRetention(SCHEDULED, 'migrator')).toEqual({ rows: 1 });
  });

  // Under the rule of 0071 (`retention_runs`) the branch holds for the worker's role, the owner and a
  // superuser; this test asked it as the superuser, which the rule lets through. It now asks it of `app_rw`:
  // a superuser that set the role, and a session of its own. Policies that open the assignments of the test
  // to `app_rw` (which holds the update of `revoked_at`) leave the guard alone to answer; they are dropped
  // after. The session of its own reads an invented person whose erasure is scheduled for good (an erasure
  // is never removed), so that the person of the other tests keeps none.
  test('a statement that is not the owner’s is refused, also of a person whose erasure is scheduled', async () => {
    const other = await addPerson('Emil');
    const otherAssignment = await adminValue<string>(
      `insert into role_assignment (person_id, role, scope_type, season_id, active)
       values ($1, 'coordinator', 'season', $2, true) returning id::text as value`,
      [other, open],
    );
    await adminRows(SCHEDULED, [other, actor]);
    // The guard reads the person and the erasure as the role of the statement: two more policies let `app_rw`
    // read the rows of the two people, so that `retention_runs` alone stands between it and the exemption.
    const people = `('${person}'::uuid, '${other}'::uuid)`;
    await adminRows(
      `create policy h2_people_open on role_assignment for all to app_rw
         using (id in ('${assignment}'::uuid, '${otherAssignment}'::uuid))
         with check (id in ('${assignment}'::uuid, '${otherAssignment}'::uuid))`,
    );
    await adminRows(
      `create policy h2_people_open on person for select to app_rw using (id in ${people})`,
    );
    await adminRows(
      `create policy h2_people_open on erasure for select to app_rw using (person_id in ${people})`,
    );
    /**
     * The revocation the erasure makes, on `url` (as `role` when one is named), under the system value
     * `system` (none for the empty text), rolled back; with what `ctx_system()` and `retention_runs()` read.
     */
    const revoke = (
      url: string,
      role?: string,
      system = 'retention',
    ): Promise<{ answer: Answer; system: string | null; runs: boolean }> =>
      withClient(url, async (client) => {
        await client.query('begin');
        try {
          if (role !== undefined) await client.query(`set local role ${role}`);
          await client.query(
            `select set_config('platform.at', now()::text, true), set_config('platform.system', $1, true)`,
            [system],
          );
          const { rows } = await client.query<{ system: string | null; runs: boolean }>(
            'select ctx_system() as system, retention_runs() as runs',
          );
          const answer = await answerOf(() =>
            client.query('update role_assignment set revoked_at = now() where id = $1', [
              otherAssignment,
            ]),
          );
          return { answer, system: rows[0]?.system ?? null, runs: rows[0]?.runs ?? false };
        } finally {
          await client.query('rollback');
        }
      });
    try {
      expect(await revokeUnderRetention(SCHEDULED, 'app_rw')).toEqual(REFUSED);
      // Since 0075 a session of `app_rw` is not given the value `retention`, which only the worker runs: its
      // hand-written value reads as no value, the exemption stays closed, and the statement is answered as
      // one with no context at all, which the test's own policy above opens (before 0075 the guard refused
      // it as a system context's revocation).
      const handWritten = await revoke(database.urls.app);
      expect(handWritten).toMatchObject({ system: null, runs: false });
      expect(handWritten.answer).toEqual((await revoke(database.urls.app, undefined, '')).answer);
      // The controls: the owner's statement of the same assignment passes, and so does the owner's function
      // the worker's job runs, which carries the erasure out and revokes the role.
      expect(await revoke(database.urls.admin, 'migrator')).toEqual({
        answer: { rows: 1 },
        system: 'retention',
        runs: true,
      });
      await withContext(worker, RETENTION, (client) =>
        client.query('select person from erasure_carry_out()'),
      );
      expect(
        await adminValue<boolean>(
          'select revoked_at is not null as value from role_assignment where id = $1',
          [otherAssignment],
        ),
      ).toBe(true);
    } finally {
      await adminRows('drop policy h2_people_open on role_assignment');
      await adminRows('drop policy h2_people_open on person');
      await adminRows('drop policy h2_people_open on erasure');
    }
  });

  test("the owner's statement is refused for a person with no erasure, or one already carried out", async () => {
    expect(await revokeUnderRetention(undefined, 'migrator')).toEqual(REFUSED);
    expect(await revokeUnderRetention(DONE, 'migrator')).toEqual(REFUSED);
  });
});
