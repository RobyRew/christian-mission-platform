/**
 * The hardening review H1 (docs/hardening.md, "Hardening review H1"), findings P4-06.1 to P4-06.4, each as a
 * test of 0064_season_erasure_fixes.sql: the deletion of a season's personal data carried out on the seeded
 * featured season, moved five years back and archived, as the deletion meets it 24 months after a season
 * ends. The seed gives its teams, their roles, tasks with assignees and ticked items, and campaigns with
 * recipients; the test adds one unsubscribe row per person recipient, as a delivery writes it (0039). Every
 * row is written as the superuser; staff questions are asked as `app_rw` in a context made by hand, the job's
 * as `worker_rw` in the system context `retention`. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { carryOutSeasonErasures, type SeasonCarriedOut } from '../src/lifecycle/season.ts';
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

/** A context of `person` made for `seasons.delete_data`, held for the organisation. */
function deleter(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'seasons.delete_data',
      permissions: ['seasons.delete_data'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

async function exportRows(
  actor: string,
  season: string,
): Promise<{ entity: string; item: Record<string, unknown> }[]> {
  return withContext(
    app,
    deleter(actor),
    async (client) =>
      (
        await client.query<{ entity: string; item: Record<string, unknown> }>(
          'select entity, item from season_export_rows($1)',
          [season],
        )
      ).rows,
  );
}

async function holdings(actor: string, season: string): Promise<Record<string, number>> {
  const rows = await withContext(
    app,
    deleter(actor),
    async (client) =>
      (
        await client.query<{ entity: string; rows: number }>(
          'select entity, rows from season_holdings($1)',
          [season],
        )
      ).rows,
  );
  return Object.fromEntries(rows.map((row) => [row.entity, row.rows]));
}

/** A context of `person` made for `seasons.manage`, held for the organisation. */
function manager(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'seasons.manage',
      permissions: ['seasons.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

const TARGET_TASKS = `select t.id from task t where t.season_id = $1`;
const TARGET_CAMPAIGNS = `select c.id from campaign c where c.season_id = $1`;
const TARGET_TEAMS = `select t.id from team t where t.season_id = $1`;

/** Every role row of the season's teams, as it stands. */
async function teamRoles(season: string): Promise<Record<string, unknown>[]> {
  return adminRows(
    `select to_jsonb(r) as row from role_assignment r where r.team_id in (${TARGET_TEAMS}) order by r.id`,
    [season],
  ).then((rows) => rows.map((row) => (row as { row: Record<string, unknown> }).row));
}

async function counts(season: string): Promise<{
  assignees: number;
  tickedBy: number;
  ticked: number;
  unsubscribes: number;
  recipients: number;
  revokeEvents: number;
}> {
  const [row] = await adminRows<{
    assignees: number;
    ticked_by: number;
    ticked: number;
    unsubscribes: number;
    recipients: number;
    revoke_events: number;
  }>(
    `select
       (select count(*)::integer from task_assignee a where a.task_id in (${TARGET_TASKS})) as assignees,
       (select count(*)::integer from task_check_item i
         where i.task_id in (${TARGET_TASKS}) and i.done_by is not null) as ticked_by,
       (select count(*)::integer from task_check_item i
         where i.task_id in (${TARGET_TASKS}) and i.done and i.done_at is not null) as ticked,
       (select count(*)::integer from mail_unsubscribe u where u.campaign_id in (${TARGET_CAMPAIGNS}))
         as unsubscribes,
       (select count(*)::integer from campaign_recipient r where r.campaign_id in (${TARGET_CAMPAIGNS}))
         as recipients,
       (select count(*)::integer from audit_event e where e.action = 'role_assignment.revoke') as revoke_events`,
    [season],
  );
  if (row === undefined) throw new Error('The counts returned no row');
  return {
    assignees: row.assignees,
    tickedBy: row.ticked_by,
    ticked: row.ticked,
    unsubscribes: row.unsubscribes,
    recipients: row.recipients,
    revokeEvents: row.revoke_events,
  };
}

let actor: string;
let target: string;
let erasure: string;
let before: Awaited<ReturnType<typeof counts>>;
let rolesBefore: Record<string, unknown>[];
let holdingsBefore: Record<string, number>;
let exportBefore: { entity: string; item: Record<string, unknown> }[];
let outsideRefusal: { code: string | undefined; constraint: string | undefined } | undefined;
let carried: SeasonCarriedOut[] | undefined;
let carryError: { code: string | undefined; constraint: string | undefined } | undefined;
let after: Awaited<ReturnType<typeof counts>>;
let rolesAfter: Record<string, unknown>[];

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);

  actor = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
     returning id::text as value`,
  );
  target = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );

  // One unsubscribe row per person recipient of the season's campaigns, as a delivery writes it.
  await adminRows(
    `insert into mail_unsubscribe (token_hash, person_id, campaign_id)
     select sha256(gen_random_uuid()::text::bytea), r.person_id, r.campaign_id
       from campaign_recipient r
      where r.person_id is not null and r.campaign_id in (${TARGET_CAMPAIGNS})`,
    [target],
  );

  // Five years back and archived: the deletion is open, and the season's tasks are an archived season's.
  // `season_guard` moves a season one state at a time; the fixture steps past it alone, in one transaction
  // of the superuser in a staff context that turns it back on, so the history row and the archiving's own
  // triggers (0050: the Alumni roles) run as they do.
  await withClient(database.urls.admin, (client) =>
    withContext(client, manager(actor), async (inner) => {
      await inner.query('alter table season disable trigger season_guard');
      await inner.query(
        `update season
            set registration_opens_on = registration_opens_on - interval '5 years',
                registration_closes_on = registration_closes_on - interval '5 years',
                training_day = training_day - interval '5 years',
                starts_on = starts_on - interval '5 years',
                ends_on = ends_on - interval '5 years',
                evaluation_day = evaluation_day - interval '5 years',
                answers_on = answers_on - interval '5 years',
                contribution_due_on = contribution_due_on - interval '5 years',
                travel_due_on = travel_due_on - interval '5 years',
                featured = false,
                state = 'archived'
          where id = $1`,
        [target],
      );
      await inner.query('alter table season enable always trigger season_guard');
    }),
  );

  // The superuser, outside every context, still meets the guard of an archived season's tasks.
  outsideRefusal = await adminRows(`delete from task_assignee where task_id in (${TARGET_TASKS})`, [
    target,
  ]).then(
    () => undefined,
    (error: unknown) => {
      const { code, constraint } = error as { code?: string; constraint?: string };
      return { code, constraint };
    },
  );

  before = await counts(target);
  rolesBefore = await teamRoles(target);
  holdingsBefore = await holdings(actor, target);
  exportBefore = await exportRows(actor, target);

  await adminRows(
    `insert into season_export (season_id, made_by, expires_at, file, entries)
     values ($1, $2, now() + interval '7 days', decode(repeat('00', 22), 'hex'), 1)`,
    [target, actor],
  );
  erasure = await adminValue<string>(
    `insert into season_erasure (season_id, decided_by) values ($1, $2) returning id::text as value`,
    [target, actor],
  );

  try {
    carried = await withContext(worker, RETENTION, (client) => carryOutSeasonErasures(client));
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    carryError = { code, constraint };
  }
  after = await counts(target);
  rolesAfter = await teamRoles(target);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the seeded season, archived, holds what each finding needs', () => {
  test('assignees, ticked items, person recipients with unsubscribe rows and open team roles', () => {
    expect(before.assignees).toBeGreaterThan(0);
    expect(before.tickedBy).toBeGreaterThan(0);
    expect(before.unsubscribes).toBeGreaterThan(0);
    expect(rolesBefore.filter((row) => row['revoked_at'] === null).length).toBeGreaterThan(0);
  });
});

describe('a season deletion is carried out for an archived season with tasks (P4-06.1)', () => {
  test('the carry-out ends without error and marks the deletion done', async () => {
    expect(carryError).toBeUndefined();
    expect(carried?.map((row) => row.erasure)).toEqual([erasure]);
    const [row] = await adminRows<{ state: string }>(
      'select state from season_erasure where id = $1',
      [erasure],
    );
    expect(row?.state).toBe('done');
    expect(after.assignees).toBe(0);
  });

  test("outside retention the archived season's assignees still do not change", () => {
    expect(outsideRefusal).toEqual({ code: '23514', constraint: 'task_archived' });
  });
});

describe('a season deletion removes the unsubscribe rows of its campaigns (P4-06.2)', () => {
  test('they are counted, exported without their digest, and removed', async () => {
    expect(holdingsBefore['mail_unsubscribe']).toBe(before.unsubscribes);
    const exported = exportBefore.filter((row) => row.entity === 'mail_unsubscribe');
    expect(exported).toHaveLength(before.unsubscribes);
    expect(exported.every((row) => !('token_hash' in row.item))).toBe(true);

    expect(after.unsubscribes).toBe(0);
    expect(after.recipients).toBe(0);
    const [row] = await adminRows<{ removed: Record<string, number> }>(
      'select removed from season_erasure where id = $1',
      [erasure],
    );
    expect(row?.removed['mail_unsubscribe']).toBe(before.unsubscribes);
  });
});

describe('a season deletion leaves the roles of its teams as they were (P4-06.3)', () => {
  test("every role row of the season's teams is unchanged and no revocation is audited", () => {
    expect(carryError).toBeUndefined();
    expect(rolesAfter).toEqual(rolesBefore);
    expect(after.revokeEvents).toBe(before.revokeEvents);
  });
});

describe('a season deletion clears who ticked the items of its tasks (P4-06.4)', () => {
  test('the items a person ticked are counted, exported, and keep only that they were done', async () => {
    expect(holdingsBefore['task_check_item']).toBe(before.tickedBy);
    expect(exportBefore.filter((row) => row.entity === 'task_check_item')).toHaveLength(
      before.tickedBy,
    );

    expect(after.tickedBy).toBe(0);
    expect(after.ticked).toBe(before.ticked);
    const [row] = await adminRows<{ removed: Record<string, number> }>(
      'select removed from season_erasure where id = $1',
      [erasure],
    );
    expect(row?.removed['task_check_item']).toBe(before.tickedBy);
  });
});
