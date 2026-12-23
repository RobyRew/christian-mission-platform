/**
 * The hardening review H6 (docs/hardening.md, "Hardening review H6"), findings X-system.1 to .4, as tests of
 * 0075_system_value_roles.sql: `ctx_system()` gives a system value only in a session of a role that runs that
 * context (`system_context_roles()`), the owner of the database and a superuser passing for every value.
 * Each session under test is a real connection as its role, never a `set role` from a superuser's session,
 * whose `session_user` stays the superuser. Rows are written as the superuser; names and addresses are
 * invented.
 */
import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { SYSTEM_CONTEXTS } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

// A value the test relies on, or a failed test.
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
}

/** Writes a context naming `system` alone into the transaction open on `client`, as `withContext` does. */
async function writeSystem(client: pg.ClientBase, system: string): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', '', true), set_config('platform.system', $1, true),
            set_config('platform.purpose', '', true), set_config('platform.permissions', '', true),
            set_config('platform.regions', '', true), set_config('platform.seasons', '', true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [system],
  );
}

/** Runs `work` in a transaction of a connection of `pool` that holds `system`, then rolls it back. */
async function under<T>(
  pool: pg.Pool,
  system: string,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await writeSystem(client, system);
    return await work(client);
  } finally {
    await client.query('rollback').catch(() => undefined);
    client.release();
  }
}

/** As `under`, committing what `work` did. */
async function committedUnder<T>(
  pool: pg.Pool,
  system: string,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await writeSystem(client, system);
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** The refusal a promise ends in, as the driver gives it, or null when it went through. */
async function refusalOf(
  work: Promise<unknown>,
): Promise<{ code: string | undefined; constraint: string | undefined } | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;
let owner: pg.Pool;
let admin: pg.Pool;

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    return must(rows[0]).value;
  });
}

/** A season in `announced`, moved forward by the auto-advance: its registration opened ten days ago. */
async function addAnnouncedSeason(slug: string): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'announced',
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [slug],
  );
}

/** The season's state, read by the superuser. */
async function stateOf(season: string): Promise<string> {
  return adminValue<string>(`select state as value from season where id = $1`, [season]);
}

/** The statement of the season's advance, as packages/season/src/advance.ts sends it. */
function advance(client: pg.ClientBase, season: string): Promise<pg.QueryResult> {
  return client.query(
    `update season set state = 'registration_open', version = version + 1, updated_at = now()
      where id = $1 returning state`,
    [season],
  );
}

/** A message queued under the context of the transaction, as the outbox's code queues one. */
function queueMessage(client: pg.ClientBase, id: string): Promise<pg.QueryResult> {
  return client.query(
    `insert into email_outbox (id, kind, recipient, recipient_class, subject, body_text, body_html, locale,
                               priority)
     values ($1, 'report', 'reader@example.org', 'C2', 'Example', 'Example', '<p>Example</p>', 'en', 1)`,
    [id],
  );
}

let season: string;
const DAY = '2026-01-05';

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);
  owner = createPool(database.urls.migrator, 1);
  admin = createPool(database.urls.admin, 1);

  // The fixture of the campaign's contacts: one region, one contact, one season.
  season = await addAnnouncedSeason('example-h6-contacts');
  const region = await adminValue<string>(
    `insert into region (key, name) values ('example-h6', jsonb_build_object('en', 'Example Region'))
     returning id::text as value`,
  );
  const contact = await adminValue<string>(
    `insert into person (given_name, family_name, source, locale)
     values ('Ilinca', 'Example', 'staff', 'en') returning id::text as value`,
  );
  await adminValue<number>(
    `insert into season_region_contact (season_id, region_id, person_id) values ($1, $2, $3)
     returning 1 as value`,
    [season, region, contact],
  );
  // The figures of the public site: one day of visits and one of the donate action.
  await adminValue<number>(
    `insert into visit_day (day, country, visitors, views) values ($1, 'RO', 3, 5) returning 1 as value`,
    [DAY],
  );
  await adminValue<number>(
    `insert into stat_counter (day, kind, country, referrer, count) values ($1, 'donate', 'RO', '', 2)
     returning 1 as value`,
    [DAY],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await owner.end();
  await admin.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the table of the contexts and the roles that run them', () => {
  test('every name of SYSTEM_CONTEXTS has a row, and the table names no other', async () => {
    const { rows } = await admin.query<{ context: string; roles: string[] }>(
      `select context, roles from system_context_roles() order by context`,
    );
    const named = rows.map((row) => row.context);
    expect(new Set(named).size).toBe(named.length);
    expect([...named].sort()).toEqual([...SYSTEM_CONTEXTS].sort());
    // A role of the table is one of the two services that write: web_ro runs no system context.
    for (const row of rows) {
      for (const role of row.roles) expect(['app_rw', 'worker_rw']).toContain(role);
    }
  });
});

describe('ctx_system() in a real session of each service', () => {
  test(
    'app_rw and worker_rw are given each value only where the table names them',
    async () => {
      const { rows } = await admin.query<{ context: string; roles: string[] }>(
        `select context, roles from system_context_roles()`,
      );
      const table = new Map(rows.map((row) => [row.context, row.roles]));
      for (const [role, pool] of [
        ['app_rw', app],
        ['worker_rw', worker],
      ] as const) {
        for (const name of SYSTEM_CONTEXTS) {
          const seen = await under(pool, name, async (client) => {
            const { rows: read } = await client.query<{ who: string; value: string | null }>(
              `select session_user::text as who, ctx_system() as value`,
            );
            return must(read[0]);
          });
          expect(seen.who).toBe(role);
          const runs = must(table.get(name)).includes(role);
          expect({ name, role, value: seen.value }).toEqual({
            name,
            role,
            value: runs ? name : null,
          });
        }
      }
    },
    LONG_TIMEOUT,
  );

  test('every worker-only value written by hand in a session of app_rw gives nothing', async () => {
    const { rows } = await admin.query<{ context: string }>(
      `select context from system_context_roles() where roles = array['worker_rw']`,
    );
    expect(rows.length).toBeGreaterThan(10);
    for (const { context } of rows) {
      const value = await under(app, context, async (client) => {
        const { rows: read } = await client.query<{ value: string | null }>(
          `select ctx_system() as value`,
        );
        return must(read[0]).value;
      });
      expect({ context, value }).toEqual({ context, value: null });
    }
  });

  test('app_rw cannot take the worker’s role in its session', async () => {
    const refusal = await under(app, 'digest', (client) =>
      refusalOf(client.query('set role worker_rw')),
    );
    expect(refusal?.code).toBe('42501');
  });

  test('the owner of the database and a superuser are given every value', async () => {
    for (const pool of [owner, admin]) {
      for (const name of SYSTEM_CONTEXTS) {
        const value = await under(pool, name, async (client) => {
          const { rows } = await client.query<{ value: string | null }>(
            `select ctx_system() as value`,
          );
          return must(rows[0]).value;
        });
        expect({ name, value }).toEqual({ name, value: name });
      }
    }
  });
});

describe('X-system.1: the season’s advance', () => {
  test(
    'app_rw under a hand-written season-advance moves no season; the worker’s session does',
    async () => {
      const held = await addAnnouncedSeason('example-h6-advance-app');
      const refusal = await under(app, 'season-advance', (client) =>
        refusalOf(advance(client, held)),
      );
      expect(refusal).toEqual({ code: '23514', constraint: 'season_guard' });
      expect(await stateOf(held)).toBe('announced');

      const moved = await addAnnouncedSeason('example-h6-advance-worker');
      const result = await committedUnder(worker, 'season-advance', (client) =>
        advance(client, moved),
      );
      expect(result.rowCount).toBe(1);
      expect(await stateOf(moved)).toBe('registration_open');
      const actor = await adminValue<string>(
        `select actor_system as value from season_transition where season_id = $1`,
        [moved],
      );
      expect(actor).toBe('season-advance');
    },
    LONG_TIMEOUT,
  );
});

describe('X-system.2: the report figures under digest', () => {
  test('app_rw under a hand-written digest reads no figure; the worker’s session reads them', async () => {
    const appRead = await under(app, 'digest', async (client) => ({
      version: (await client.query(`select * from version_figures()`)).rowCount,
      visits: (await client.query(`select * from visit_figures($1, $1)`, [DAY])).rowCount,
      donations: (await client.query(`select * from donate_figures($1, $1)`, [DAY])).rowCount,
    }));
    expect(appRead).toEqual({ version: 0, visits: 0, donations: 0 });

    const workerRead = await under(worker, 'digest', async (client) => ({
      visits: (await client.query(`select * from visit_figures($1, $1)`, [DAY])).rowCount,
      donations: (await client.query(`select * from donate_figures($1, $1)`, [DAY])).rowCount,
    }));
    expect(workerRead).toEqual({ visits: 1, donations: 1 });
  });
});

describe('X-system.3: the contacts of a campaign’s delivery', () => {
  interface Contact {
    region_key: string;
    name: string;
  }

  test('app_rw under a hand-written campaign-delivery reads no contact; the worker’s session reads them', async () => {
    const appRead = await under(
      app,
      'campaign-delivery',
      async (client) =>
        (await client.query<Contact>(`select * from campaign_contacts($1)`, [season])).rows,
    );
    expect(appRead).toEqual([]);

    const workerRead = await under(
      worker,
      'campaign-delivery',
      async (client) =>
        (await client.query<Contact>(`select * from campaign_contacts($1)`, [season])).rows,
    );
    expect(workerRead).toEqual([{ region_key: 'example-h6', name: 'Ilinca Example' }]);
  });
});

describe('X-system.4: a message queued under a worker’s context', () => {
  test('app_rw under a hand-written digest queues nothing; the worker’s session queues it as digest', async () => {
    const refused = randomUUID();
    const refusal = await under(app, 'digest', (client) =>
      refusalOf(queueMessage(client, refused)),
    );
    expect(refusal?.code).toBe('42501');

    const queued = randomUUID();
    await committedUnder(worker, 'digest', (client) => queueMessage(client, queued));
    const by = await adminValue<string>(
      `select queued_by_system as value from email_outbox where id = $1`,
      [queued],
    );
    expect(by).toBe('digest');
  });
});
