/**
 * The hardening review H1, second round (docs/hardening.md, "Hardening review H1"): what the verifiers of
 * 0062, 0063 and 0064 found, each as a test of 0065_h1_second_round.sql. The seed gives the featured season
 * (live, its teams published), a Team Leader of it, and items of its tasks a person ticked; the test adds a
 * Coordinator, delegations and invitations of its own. Rows are written as the superuser; staff questions are
 * asked as `app_rw` in a context made by hand, the job's as `worker_rw` in the system context `retention`.
 * Names and addresses are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { RUN_RULES } from '../src/lifecycle/periods.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;
const RETENTION: Context = { system: 'retention' };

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

/** A context of `person` made for `permission`, held for the organisation. */
function staff(person: string, permission: string): Context {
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

async function asApp<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

/**
 * Runs `work` as the superuser in a transaction whose context is the system `retention`, written by hand as
 * `withContext` writes it, after `before` ran outside any context; then rolls everything back.
 */
async function inRetentionThenRollBack<T>(
  before: (client: pg.Client) => Promise<unknown>,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await before(client);
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.system', 'retention', true)`,
      );
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

async function addPerson(givenName: string, extra: { experience?: number } = {}): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source, experience_level)
     values ($1, 'Example', 'staff', $2) returning id::text as value`,
    [givenName, extra.experience ?? null],
  );
}

/** An invitation to Coordinator of the organisation, with its times as intervals from now. */
async function addInvitation(row: {
  invitedBy: string;
  createdAgo: string;
  expiresAgo: string;
  acceptedBy?: string;
}): Promise<string> {
  return adminValue<string>(
    `insert into role_invitation (token_hash, address_hash, masked, role, scope_type, invited_by, created_at,
                                  expires_at, accepted_at, accepted_by, assignment_id)
     values (sha256(gen_random_uuid()::text::bytea), sha256(gen_random_uuid()::text::bytea), 'i***@example.org',
             'coordinator', 'org', $1, now() - $2::interval, now() - $3::interval,
             case when $4::uuid is null then null else now() - $2::interval + interval '1 hour' end, $4::uuid,
             case when $4::uuid is null then null else gen_random_uuid() end)
     returning id::text as value`,
    [row.invitedBy, row.createdAgo, row.expiresAgo, row.acceptedBy ?? null],
  );
}

/** A delegation of `source` to `person`: of one permission, or of the whole role when `permission` is null. */
async function addDelegation(
  source: string,
  person: string,
  permission: string | null,
): Promise<string> {
  return adminValue<string>(
    `insert into role_assignment (person_id, role, scope_type, season_id, region_id, team_id, starts_at,
                                  granted_by, delegated_from, permission, active)
     select $2, s.role, s.scope_type, s.season_id, s.region_id, s.team_id, now() - interval '1 hour',
            s.person_id, s.id, $3, true
       from role_assignment s where s.id = $1
     returning id::text as value`,
    [source, person, permission],
  );
}

let actor: string;
let season: string;
let region: string;
// Radu: the seed's active Team Leader of the featured season, which is live.
let radu: string;
let raduRole: string;
// The seed's person who ticked items of the featured season's tasks.
let ticker: string;
// Coralia: a Coordinator of the featured season, made here, with an experience level and a delegate.
let coralia: string;
let coraliaRole: string;
let deliaDelegation: string;
// Iacob: made invitations to a role, one accepted by Ilinca.
let iacob: string;
let ilinca: string;
let iacobAccepted: string;
let iacobOpen: string;
let iacobExpired: string;
let acceptedByIacob: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);

  actor = await addPerson('Ilie');
  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  region = await adminValue<string>(`select id::text as value from region order by id limit 1`);
  [radu, raduRole] = await adminRows<{ person: string; role: string }>(
    `select r.person_id::text as person, r.id::text as role
       from role_assignment r join team t on t.id = r.team_id
      where t.season_id = $1 and r.role = 'team_leader' and r.active and r.revoked_at is null
      order by r.id limit 1`,
    [season],
  ).then(([row]) => {
    if (row === undefined) throw new Error('The seed gives no active Team Leader');
    return [row.person, row.role];
  });
  ticker = await adminValue<string>(
    `select i.done_by::text as value from task_check_item i join task t on t.id = i.task_id
      where t.season_id = $1 and i.done_by is not null and i.done_by <> $2
      order by i.done_by limit 1`,
    [season, radu],
  );

  coralia = await addPerson('Coralia', { experience: 2 });
  coraliaRole = await adminValue<string>(
    `insert into role_assignment (person_id, role, scope_type, season_id, active)
     values ($1, 'coordinator', 'season', $2, true) returning id::text as value`,
    [coralia, season],
  );
  const delia = await addPerson('Delia');
  deliaDelegation = await addDelegation(coraliaRole, delia, 'teams.read');

  iacob = await addPerson('Iacob');
  ilinca = await addPerson('Ilinca');
  iacobAccepted = await addInvitation({
    invitedBy: iacob,
    createdAgo: '3 days',
    expiresAgo: '-5 days',
    acceptedBy: ilinca,
  });
  iacobOpen = await addInvitation({ invitedBy: iacob, createdAgo: '1 day', expiresAgo: '-5 days' });
  iacobExpired = await addInvitation({
    invitedBy: iacob,
    createdAgo: '20 days',
    expiresAgo: '10 days',
  });
  acceptedByIacob = await addInvitation({
    invitedBy: actor,
    createdAgo: '2 days',
    expiresAgo: '-5 days',
    acceptedBy: iacob,
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe("a team member removed under retention keeps their team role only while the season's deletion runs (1)", () => {
  const removeRadu = async (client: pg.Client): Promise<unknown> => {
    await client.query('delete from team_member where person_id = $1 and season_id = $2', [
      radu,
      season,
    ]);
    const { rows } = await client.query<{ revoked: boolean }>(
      'select revoked_at is not null as revoked from role_assignment where id = $1',
      [raduRole],
    );
    return rows[0]?.revoked;
  };

  test('in a season not being deleted, as in a person erasure, the Team Leader role is revoked', async () => {
    expect(await inRetentionThenRollBack(() => Promise.resolve(), removeRadu)).toBe(true);
  });

  test('in a season whose deletion is decided and not carried out, the role stays as it was', async () => {
    expect(
      await inRetentionThenRollBack(
        (client) =>
          client.query('insert into season_erasure (season_id, decided_by) values ($1, $2)', [
            season,
            actor,
          ]),
        removeRadu,
      ),
    ).toBe(false);
  });
});

describe('a one-permission delegation makes nobody a region contact candidate (6)', () => {
  test('the delegate of one permission is left out; the delegate of the whole role is offered', async () => {
    const source = await adminValue<string>(
      `select id::text as value from role_assignment
        where role = 'coordinator' and scope_type = 'season' and season_id = $1 and delegated_from is null
          and revoked_at is null and person_id <> $2
        order by id limit 1`,
      [season, coralia],
    );
    const vera = await addPerson('Vera');
    const wanda = await addPerson('Wanda');
    await addDelegation(source, vera, 'teams.read');
    await addDelegation(source, wanda, null);

    const candidates = (
      await asApp<{ person: string }>(
        staff(actor, 'seasons.manage'),
        'select person::text as person from season_contact_candidates($1, $2)',
        [season, region],
      )
    ).map((row) => row.person);
    expect(candidates).toContain(wanda);
    expect(candidates).not.toContain(vera);
  });
});

describe("the erasure's exemption of the experience guard is the owner's alone (7)", () => {
  test('app_rw with its own id and the system value set by hand does not change its own level', async () => {
    const client = await app.connect();
    let answer: { changed: number } | { code: string | undefined };
    try {
      await client.query('begin');
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.system', 'retention', true)`,
        [coralia],
      );
      try {
        const result = await client.query('update person set experience_level = 3 where id = $1', [
          coralia,
        ]);
        answer = { changed: result.rowCount ?? 0 };
      } catch (error) {
        answer = { code: (error as { code?: string }).code };
      }
    } finally {
      await client.query('rollback').catch(() => undefined);
      client.release();
    }
    expect(answer).toEqual({ code: '23514' });
  });
});

describe("a person's erasure", () => {
  let holdingsBefore: { entity: string; holding: string; rows: number; kept: boolean }[];
  let exportBefore: { entity: string; item: Record<string, unknown> }[];
  let tickedBefore: number;
  let rolesBefore: number;
  let erased: string[];
  let removed: Record<string, Record<string, number>>;

  beforeAll(async () => {
    holdingsBefore = await asApp(
      staff(actor, 'seasons.delete_data'),
      'select entity, holding, rows, kept from lifecycle_holdings($1)',
      [ticker],
    );
    exportBefore = await asApp(
      staff(actor, 'exports.people'),
      'select entity, item from lifecycle_export($1)',
      [ticker],
    );
    tickedBefore = await adminValue<number>(
      'select count(*)::integer as value from task_check_item where done_by = $1',
      [ticker],
    );
    rolesBefore = await adminValue<number>(
      'select count(*)::integer as value from role_assignment where person_id = any ($1::uuid[])',
      [[coralia, radu]],
    );

    await adminRows(
      `insert into erasure (person_id, decided_by)
       select p, $5 from unnest(array[$1, $2, $3, $4]::uuid[]) p`,
      [coralia, radu, ticker, iacob, actor],
    );
    erased = await withContext(worker, RETENTION, async (client) =>
      (
        await client.query<{ person: string }>(
          'select person::text as person from erasure_carry_out()',
        )
      ).rows.map((row) => row.person),
    );
    removed = Object.fromEntries(
      (
        await adminRows<{ person: string; removed: Record<string, number> }>(
          'select person_id::text as person, removed from erasure where person_id = any ($1::uuid[])',
          [[coralia, radu, ticker, iacob]],
        )
      ).map((row) => [row.person, row.removed]),
    );
  }, LONG_TIMEOUT);

  test('carries out the four erasures', () => {
    expect(erased.sort()).toEqual([coralia, radu, ticker, iacob].sort());
  });

  test('(2) a Coordinator and a Team Leader of a live season hold no live role; the rows stay', async () => {
    const [row] = await adminRows<{
      rows: number;
      open: number;
      coordinator: boolean;
      leader: boolean;
    }>(
      `select count(*)::integer as rows,
              count(*) filter (where revoked_at is null and (ends_at is null or ends_at > now()))::integer as open,
              bool_or(id = $2 and revoked_at is not null and revoked_by is null) as coordinator,
              bool_or(id = $3 and revoked_at is not null) as leader
         from role_assignment where person_id = any ($1::uuid[])`,
      [[coralia, radu], coraliaRole, raduRole],
    );
    expect(row).toEqual({ rows: rolesBefore, open: 0, coordinator: true, leader: true });
    expect(
      await adminValue<number>(
        `select count(*)::integer as value from audit_event
          where action = 'role_assignment.revoke' and entity_id = $1`,
        [coraliaRole],
      ),
    ).toBe(1);
  });

  test("(2) the delegation of the erased Coordinator's role follows its source", async () => {
    expect(
      await adminValue<boolean>(
        'select revoked_at is not null as value from role_assignment where id = $1',
        [deliaDelegation],
      ),
    ).toBe(true);
  });

  test('(3) the items the person ticked are listed in the group teams, exported, and counted', () => {
    expect(tickedBefore).toBeGreaterThan(0);
    expect(holdingsBefore.find((row) => row.entity === 'task_check_item')).toEqual({
      entity: 'task_check_item',
      holding: 'teams',
      rows: tickedBefore,
      kept: false,
    });
    const exported = exportBefore.filter((row) => row.entity === 'task_check_item');
    expect(exported).toHaveLength(tickedBefore);
    expect(exported.every((row) => row.item['done_by'] === ticker)).toBe(true);
    expect(removed[ticker]?.['task_check_item']).toBe(tickedBefore);
  });

  test('(3) the erasure clears who ticked them; the items stay done', async () => {
    const [row] = await adminRows<{ named: number }>(
      'select count(*)::integer as named from task_check_item where done_by = $1',
      [ticker],
    );
    expect(row).toEqual({ named: 0 });
    expect(
      await adminValue<number>(
        `select count(*)::integer as value from task_check_item i join task t on t.id = i.task_id
          where t.season_id = $1 and i.done and i.done_at is not null and i.done_by is null`,
        [season],
      ),
    ).toBeGreaterThanOrEqual(tickedBefore);
  });

  test('(4) an invitation the person made that someone accepted stays; the others go', async () => {
    const left = await adminRows<{ id: string }>(
      'select id::text as id from role_invitation where id = any ($1::uuid[])',
      [[iacobAccepted, iacobOpen, iacobExpired, acceptedByIacob]],
    );
    expect(left.map((row) => row.id)).toEqual([iacobAccepted]);
    expect(removed[iacob]?.['role_invitation']).toBe(3);
  });

  test("(7) the erasure, the owner's statement under retention, empties the experience level", async () => {
    expect(
      await adminValue<number | null>(
        'select experience_level as value from person where id = $1',
        [coralia],
      ),
    ).toBeNull();
  });
});

describe('the removal of ended invitations is the rule role_invitation (5)', () => {
  test('it writes its retention_run row and gives its row, as every rule does', async () => {
    await addInvitation({ invitedBy: actor, createdAgo: '50 days', expiresAgo: '40 days' });
    const due = await adminValue<number>(
      `select count(*)::integer as value from role_invitation i
        where (i.revoked_at is not null and i.revoked_at < now() - interval '30 days')
           or (i.accepted_at is null and i.revoked_at is null and i.expires_at < now() - interval '30 days')`,
    );
    expect(due).toBeGreaterThan(0);

    const runs = await withContext(
      worker,
      RETENTION,
      async (client) =>
        (
          await client.query<{ rule: string; removed: number }>(
            'select rule, removed from retention_apply()',
          )
        ).rows,
    );
    expect(runs.find((row) => row.rule === 'role_invitation')).toEqual({
      rule: 'role_invitation',
      removed: due,
    });
    expect(runs.every((row) => (RUN_RULES as readonly string[]).includes(row.rule))).toBe(true);
    expect(
      await adminRows<{ removed: number }>(
        `select removed from retention_run where rule = 'role_invitation' order by ran_at desc limit 1`,
      ),
    ).toEqual([{ removed: due }]);
  });
});
