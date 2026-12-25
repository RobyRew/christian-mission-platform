/**
 * The rules of P4-06 that live in the database (docs/hardening.md, "The rules their builders named",
 * P4-06): the deletion of one season's personal data (0057_season_erasure.sql, with the definitions of
 * 0064, 0065 and 0071 that replaced parts of it), the retention rules it added, the reminders of surveys
 * and the seed's minor. Each test is written from the sentence of the rule and sets the control beside it:
 * the same call by someone allowed, or on a row the rule leaves alone. Every question runs on one connection:
 * the superuser writes what it needs outside every context, then becomes `app_rw` or `worker_rw` with a
 * context written by hand as `withContext` writes it; the transaction is rolled back. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { isLifecycleError } from '../src/lifecycle/errors.ts';
import { decideSeasonErasure, makeSeasonExport } from '../src/lifecycle/season.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';

let database: MigratedDatabase;
let actor: string;
let other: string;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

/** Writes the context `hand` into the open transaction, as `withContext` writes one. */
async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', '', true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [hand.person ?? '', hand.system ?? '', hand.purpose ?? '', (hand.permissions ?? []).join(',')],
  );
}

/** Makes the transaction one outside every context, as the seed's writes and a superuser's are. */
async function leaveContext(client: pg.Client): Promise<void> {
  await client.query(`select set_config('platform.at', '', true)`);
}

function deleter(): Hand {
  return { person: actor, purpose: 'seasons.delete_data', permissions: ['seasons.delete_data'] };
}

function manager(): Hand {
  return { person: actor, purpose: 'seasons.manage', permissions: ['seasons.manage'] };
}

/** Staff who export a person's data: the lifecycle's other staff context, which the database lets read the guards' rows. */
function exporter(): Hand {
  return { person: actor, purpose: 'exports.people', permissions: ['exports.people'] };
}

const RETENTION: Hand = { system: 'retention' };

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` (the superuser itself when
 * `null`) in the context `hand`, in one transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  options: { role?: string | null; setup?: (client: pg.Client) => Promise<void> } = {},
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await options.setup?.(client);
      await leaveContext(client);
      if (options.role !== null) await client.query(`set local role ${options.role ?? 'app_rw'}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through. */
async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** The code of the lifecycle refusal `work` ends in, or null when it went through. */
async function lifecycleCodeOf(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (isLifecycleError(error)) return error.code;
    throw error;
  }
}

async function value<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T> {
  const { rows } = await client.query<{ value: T }>(text, values);
  const [row] = rows;
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

let sequence = 0;

/** A season whose last day was `ended` ago (an interval text) plus `extra` days, written outside every context. */
async function addSeason(
  client: pg.Client,
  ended: string,
  extra: number,
  more: { zone?: string; state?: string } = {},
): Promise<string> {
  sequence += 1;
  return value<string>(
    client,
    `insert into season (slug, name, time_zone, state, starts_on, ends_on)
     values ($1, '{"en": "Example season"}', $4, $5,
             (current_date - $2::interval)::date + $3::integer - 10,
             (current_date - $2::interval)::date + $3::integer)
     returning id::text as value`,
    [
      `example-p406-${sequence}-${Math.floor(Math.random() * 1e9)}`,
      ended,
      extra,
      more.zone ?? 'Europe/Bucharest',
      more.state ?? 'draft',
    ],
  );
}

type Kind = 'open' | 'early';

/**
 * Runs `work` on a season made for the question: `open` is one whose deletion opens today, `early` one whose
 * deletion opens tomorrow; `setup` may write more as the superuser.
 */
function onSeason<T>(
  kind: Kind,
  hand: Hand,
  work: (client: pg.Client, season: string) => Promise<T>,
  options: {
    role?: string | null;
    setup?: (client: pg.Client, season: string) => Promise<void>;
  } = {},
): Promise<T> {
  let season = '';
  return inContext(hand, (client) => work(client, season), {
    ...(options.role === undefined ? {} : { role: options.role }),
    setup: async (client) => {
      season = await addSeason(client, '24 months', kind === 'open' ? 0 : 1);
      await options.setup?.(client, season);
    },
  });
}

/** A kept export of `season`, as the superuser writes one outside every context. */
async function addExport(
  client: pg.Client,
  season: string,
  made: { created: string; expires: string },
): Promise<{ id: string; created: string }> {
  const { rows } = await client.query<{ id: string; created: string }>(
    `insert into season_export (season_id, made_by, created_at, expires_at, file, entries)
     values ($1, $2, now() - $3::interval, now() + $4::interval, decode(repeat('00', 22), 'hex'), 1)
     returning id::text as id, created_at::text as created`,
    [season, actor, made.created, made.expires],
  );
  const [row] = rows;
  if (row === undefined) throw new Error('The export was not written');
  return row;
}

const EXPORT_FILE = { readFile: () => Promise.resolve(null), readme: 'Example readme' };

const INSERT_EXPORT = `insert into season_export (season_id, file, entries)
                       values ($1, decode(repeat('00', 22), 'hex'), 1)`;
const INSERT_ERASURE = `insert into season_erasure (season_id) values ($1)`;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await withClient(database.urls.admin, async (client) => {
    actor = await value<string>(
      client,
      `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
       returning id::text as value`,
    );
    other = await value<string>(
      client,
      `insert into person (given_name, family_name, source) values ('Oana', 'Example', 'staff')
       returning id::text as value`,
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('season deletion is refused before ends_on + 24 months and without a kept export; exported_at is the newest kept export', () => {
  test('the day before the opening day the decision is refused as early, on the opening day it is decided', async () => {
    const early = await onSeason('early', deleter(), async (client, season) => ({
      code: await lifecycleCodeOf(decideSeasonErasure(client, { season })),
      raw: await refusalOf(client.query(INSERT_ERASURE, [season])),
    }));
    expect(early.code).toBe('early');
    expect(early.raw).toEqual({ code: '23514', constraint: 'season_erasure_early' });

    const opened = await onSeason('open', deleter(), async (client, season) => {
      await makeSeasonExport(client, { season }, EXPORT_FILE);
      return decideSeasonErasure(client, { season });
    });
    expect(opened.erasure?.state).toBe('scheduled');
  });

  test('a decision without a kept export is refused, also when the only export has expired', async () => {
    const none = await onSeason('open', deleter(), async (client, season) => ({
      code: await lifecycleCodeOf(decideSeasonErasure(client, { season })),
      raw: await refusalOf(client.query(INSERT_ERASURE, [season])),
    }));
    expect(none.code).toBe('no_export');
    expect(none.raw).toEqual({ code: '23514', constraint: 'season_erasure_export' });

    const expired = await onSeason(
      'open',
      deleter(),
      (client, season) => refusalOf(client.query(INSERT_ERASURE, [season])),
      {
        setup: async (client, season) => {
          await addExport(client, season, { created: '3 days', expires: '-1 hour' });
        },
      },
    );
    expect(expired).toEqual({ code: '23514', constraint: 'season_erasure_export' });
  });

  test('exported_at is the creation time of the newest export still kept, not of a newer one that has expired', async () => {
    let kept = '';
    const decided = await onSeason(
      'open',
      deleter(),
      async (client, season) => {
        await client.query(INSERT_ERASURE, [season]);
        return value<string>(
          client,
          `select exported_at::text as value from season_erasure where season_id = $1`,
          [season],
        );
      },
      {
        setup: async (client, season) => {
          kept = (await addExport(client, season, { created: '3 days', expires: '5 days' }))
            .created;
          await addExport(client, season, { created: '1 day', expires: '-1 hour' });
        },
      },
    );
    expect(kept).not.toBe('');
    expect(decided).toBe(kept);
  });
});

describe('a season export is refused before deletion opens and after it is done; the database sets made_by, created_at and expires_at; only retention removes one; none is updated', () => {
  test('before the opening day the export is refused, on it the export is made', async () => {
    const early = await onSeason('early', deleter(), (client, season) =>
      refusalOf(client.query(INSERT_EXPORT, [season])),
    );
    expect(early).toEqual({ code: '23514', constraint: 'season_export_early' });
    const opened = await onSeason('open', deleter(), (client, season) =>
      refusalOf(client.query(INSERT_EXPORT, [season])),
    );
    expect(opened).toBeNull();
  });

  test('once the deletion is done the export is refused, as a statement and through makeSeasonExport', async () => {
    const options = {
      setup: async (client: pg.Client, season: string): Promise<void> => {
        await addExport(client, season, { created: '1 day', expires: '5 days' });
        await client.query(`insert into season_erasure (season_id, decided_by) values ($1, $2)`, [
          season,
          actor,
        ]);
        await writeContext(client, RETENTION);
        await client.query('select * from season_erasure_carry_out()');
      },
    };
    const raw = await onSeason(
      'open',
      deleter(),
      (client, season) => refusalOf(client.query(INSERT_EXPORT, [season])),
      options,
    );
    expect(raw).toEqual({ code: '23514', constraint: 'season_export_erased' });
    const code = await onSeason(
      'open',
      deleter(),
      (client, season) => lifecycleCodeOf(makeSeasonExport(client, { season }, EXPORT_FILE)),
      options,
    );
    expect(code).toBe('erased');
  });

  test('made_by, created_at and expires_at are written by the database whatever the statement gives', async () => {
    const row = await onSeason(
      'open',
      deleter(),
      async (client, season) => {
        await client.query(
          `insert into season_export (season_id, made_by, created_at, expires_at, file, entries)
           values ($1, $2, timestamptz '2001-01-01', timestamptz '2999-01-01',
                   decode(repeat('00', 22), 'hex'), 1)`,
          [season, other],
        );
        const { rows } = await client.query<{ by: boolean; made: boolean; expires: boolean }>(
          `select x.made_by = $2 as by, x.created_at = now() as made,
                  x.expires_at = now() + make_interval(
                    days => (select p.days from retention_period p where p.rule = 'export_file')
                  ) as expires
             from season_export x where x.season_id = $1`,
          [season, actor],
        );
        return rows[0];
      },
      { role: null },
    );
    expect(row).toEqual({ by: true, made: true, expires: true });
  });

  test('a delete is refused outside the retention context and goes through in it', async () => {
    const remove = (hand: Hand) =>
      onSeason(
        'open',
        hand,
        async (client, season) => ({
          refused: await refusalOf(
            client.query(`delete from season_export where season_id = $1`, [season]),
          ),
        }),
        {
          role: null,
          setup: async (client, season) => {
            await addExport(client, season, { created: '1 day', expires: '5 days' });
          },
        },
      );
    expect(await remove(deleter())).toEqual({
      refused: { code: '23514', constraint: 'season_export_guard' },
    });
    expect(await remove(RETENTION)).toEqual({ refused: null });
  });

  test('an update is refused in the deleting context and in the retention context', async () => {
    for (const hand of [deleter(), RETENTION]) {
      const update = await onSeason(
        'open',
        hand,
        (client, season) =>
          refusalOf(
            client.query(`update season_export set entries = 2 where season_id = $1`, [season]),
          ),
        {
          role: null,
          setup: async (client, season) => {
            await addExport(client, season, { created: '1 day', expires: '5 days' });
          },
        },
      );
      expect(update).toEqual({ code: '23514', constraint: 'season_export_guard' });
    }
  });
});

/**
 * Moves every date of a seed season by the same number of days so that its last day is `ended` ago (plus
 * `extra` days), past `season_guard` and in a staff context for seasons, as the lifecycle's tests do.
 */
async function moveSeason(
  client: pg.Client,
  season: string,
  ended: string,
  extra: number,
  state?: 'archived',
): Promise<void> {
  await writeContext(client, manager());
  await client.query('alter table season disable trigger season_guard');
  await client.query(
    `with target as (
       select s.id, ((current_date - $2::interval)::date + $3::integer - s.ends_on) as days
         from season s where s.id = $1
     )
     update season s
        set registration_opens_on = s.registration_opens_on + t.days,
            registration_closes_on = s.registration_closes_on + t.days,
            training_day = s.training_day + t.days,
            starts_on = s.starts_on + t.days,
            ends_on = s.ends_on + t.days,
            evaluation_day = s.evaluation_day + t.days,
            answers_on = s.answers_on + t.days,
            contribution_due_on = s.contribution_due_on + t.days,
            travel_due_on = s.travel_due_on + t.days,
            featured = false,
            state = coalesce($4, s.state)
       from target t where s.id = t.id`,
    [season, ended, extra, state ?? null],
  );
  await client.query('alter table season enable always trigger season_guard');
  await leaveContext(client);
}

async function holdingsOf(client: pg.Client, season: string): Promise<Record<string, number>> {
  const { rows } = await client.query<{ entity: string; rows: number }>(
    'select entity, rows from season_holdings($1)',
    [season],
  );
  return Object.fromEntries(rows.map((row) => [row.entity, row.rows]));
}

describe.each([
  ['the featured season, the older one standing by', SUMMER_CAMPS, SUMMER_CAMPS_2025],
  ['the older season, the featured one standing by', SUMMER_CAMPS_2025, SUMMER_CAMPS],
] as const)(
  'season_erasure_carry_out removes the rows of the named season only, records counts by table, audits and writes the retention run: %s',
  (_label, named, standing) => {
    interface Seen {
      target: Record<string, number>;
      other: Record<string, number>;
    }
    let before: Seen;
    let after: Seen;
    let holdings: Record<string, number>;
    let erasure: { state: string; removed: Record<string, number> } | undefined;
    let audit: number;
    let runs: { removed: number }[];

    const COUNTS = `select (select count(*)::integer from application where season_id = $1) as application,
                           (select count(*)::integer from team_member where season_id = $1) as team_member,
                           (select count(*)::integer from participation where season_id = $1) as participation`;

    async function seen(client: pg.Client): Promise<Seen> {
      const one = async (season: string): Promise<Record<string, number>> => {
        const { rows } = await client.query<Record<string, number>>(COUNTS, [season]);
        return rows[0] ?? {};
      };
      return { target: await one(named), other: await one(standing) };
    }

    beforeAll(async () => {
      await inContext(
        RETENTION,
        async (client) => {
          await client.query('select * from season_erasure_carry_out()');
          await client.query('reset role');
          after = await seen(client);
          const { rows } = await client.query<{ state: string; removed: Record<string, number> }>(
            `select state, removed from season_erasure where season_id = $1`,
            [named],
          );
          erasure = rows[0];
          audit = await value<number>(
            client,
            `select count(*)::integer as value from audit_event
              where action = 'season_erasure.carry_out' and entity_id = $1`,
            [named],
          );
          runs = (
            await client.query<{ removed: number }>(
              `select removed from retention_run where rule = 'season_erasure'`,
            )
          ).rows;
        },
        {
          role: 'worker_rw',
          setup: async (client) => {
            // The named season, five years on and archived; each season also holds two participations.
            await moveSeason(client, named, '5 years', 0, 'archived');
            for (const season of [named, standing]) {
              for (const person of [actor, other]) {
                await client.query(
                  `insert into participation (person_id, season_id, church)
                   values ($1, $2, 'Example Church') on conflict do nothing`,
                  [person, season],
                );
              }
            }
            before = await seen(client);
            await writeContext(client, deleter());
            holdings = await holdingsOf(client, named);
            await leaveContext(client);
            await addExport(client, named, { created: '1 day', expires: '5 days' });
            await client.query(
              `insert into season_erasure (season_id, decided_by) values ($1, $2)`,
              [named, actor],
            );
          },
        },
      );
    }, LONG_TIMEOUT);

    test('both seasons hold rows before the deletion', () => {
      const total = (counts: Record<string, number>): number =>
        Object.values(counts).reduce((sum, count) => sum + count, 0);
      expect(total(before.target)).toBeGreaterThan(0);
      expect(total(before.other)).toBeGreaterThan(0);
    });

    test('the applications, team members and participations of the named season go and those of the other season stay', () => {
      expect(after.target).toEqual({ application: 0, team_member: 0, participation: 0 });
      expect(after.other).toEqual(before.other);
    });

    test('the deletion is marked done and records the rows it removed by table, as the holdings counted them', () => {
      expect(erasure?.state).toBe('done');
      expect(erasure?.removed).toEqual(holdings);
      expect(Object.keys(holdings)).toContain('participation');
    });

    test('the job audits the deletion once and writes its retention run', () => {
      expect(audit).toBe(1);
      expect(runs).toEqual([{ removed: 1 }]);
    });
  },
);

describe('season_holdings and season_export_rows return nothing outside a seasons.delete_data organisation context; the export rows also nothing before the opening day', () => {
  const asked = async (hand: Hand, kind: Kind): Promise<{ holdings: number; exported: number }> =>
    inContext(
      hand,
      async (client) => ({
        holdings:
          (await client.query('select entity from season_holdings($1)', [SUMMER_CAMPS])).rowCount ??
          0,
        exported:
          (await client.query('select entity from season_export_rows($1)', [SUMMER_CAMPS]))
            .rowCount ?? 0,
      }),
      {
        setup: (client) =>
          moveSeason(client, SUMMER_CAMPS, '24 months', kind === 'open' ? 0 : 1, 'archived'),
      },
    );

  test('staff who delete for the organisation are given the holdings and the rows once the deletion is open', async () => {
    const answer = await asked(deleter(), 'open');
    expect(answer.holdings).toBeGreaterThan(0);
    expect(answer.exported).toBeGreaterThan(0);
  });

  test('staff holding another permission, and a context holding none, are given nothing', async () => {
    expect(await asked(manager(), 'open')).toEqual({ holdings: 0, exported: 0 });
    expect(await asked({}, 'open')).toEqual({ holdings: 0, exported: 0 });
  });

  test('before the opening day the holdings are given and the export rows are not', async () => {
    const answer = await asked(deleter(), 'early');
    expect(answer.holdings).toBeGreaterThan(0);
    expect(answer.exported).toBe(0);
  });
});

describe('a season deletion happens once, only retention moves it from scheduled to done, and it is never deleted', () => {
  const decided = async (client: pg.Client, season: string): Promise<void> => {
    await addExport(client, season, { created: '1 day', expires: '5 days' });
    await client.query(`insert into season_erasure (season_id, decided_by) values ($1, $2)`, [
      season,
      actor,
    ]);
  };

  test('a second deletion of one season is refused by the unique season_id', async () => {
    const second = await onSeason(
      'open',
      deleter(),
      (client, season) =>
        refusalOf(
          client.query(`insert into season_erasure (season_id, decided_by) values ($1, $2)`, [
            season,
            actor,
          ]),
        ),
      { role: null, setup: decided },
    );
    expect(second?.code).toBe('23505');
  });

  test('a move to done is refused in every context but retention, and made by the retention job', async () => {
    const move = `update season_erasure set state = 'done', done_at = now() where season_id = $1`;
    for (const hand of [deleter(), {}]) {
      const refused = await onSeason(
        'open',
        hand,
        (client, season) => refusalOf(client.query(move, [season])),
        { role: null, setup: decided },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'season_erasure_guard' });
    }
    const carried = await onSeason(
      'open',
      RETENTION,
      async (client, season) => {
        await client.query('select * from season_erasure_carry_out()');
        await client.query('reset role');
        return value<string>(
          client,
          `select state as value from season_erasure where season_id = $1`,
          [season],
        );
      },
      { role: 'worker_rw', setup: decided },
    );
    expect(carried).toBe('done');
  });

  test('a deletion is not deleted, in the retention context either', async () => {
    for (const hand of [deleter(), RETENTION]) {
      const refused = await onSeason(
        'open',
        hand,
        (client, season) =>
          refusalOf(client.query(`delete from season_erasure where season_id = $1`, [season])),
        { role: null, setup: decided },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'season_erasure_guard' });
    }
  });
});

describe('app_rw reads and writes season_export and season_erasure only under lifecycle_deletes()', () => {
  const kept = async (client: pg.Client, season: string): Promise<void> => {
    await addExport(client, season, { created: '1 day', expires: '5 days' });
    await client.query(`insert into season_erasure (season_id, decided_by) values ($1, $2)`, [
      season,
      actor,
    ]);
  };
  const seen = (client: pg.Client) =>
    client
      .query<{ exports: number; erasures: number }>(
        `select (select count(*)::integer from season_export) as exports,
                (select count(*)::integer from season_erasure) as erasures`,
      )
      .then((result) => result.rows[0]);

  test('the deleting context reads both, every other context sees none', async () => {
    expect(await onSeason('open', deleter(), seen, { setup: kept })).toEqual({
      exports: 1,
      erasures: 1,
    });
    for (const hand of [manager(), exporter(), {}]) {
      expect(await onSeason('open', hand, seen, { setup: kept })).toEqual({
        exports: 0,
        erasures: 0,
      });
    }
  });

  test('an export is written in the deleting context and refused in another one', async () => {
    expect(
      await onSeason('open', deleter(), (client, season) =>
        refusalOf(client.query(INSERT_EXPORT, [season])),
      ),
    ).toBeNull();
    const refused = await onSeason('open', exporter(), (client, season) =>
      refusalOf(client.query(INSERT_EXPORT, [season])),
    );
    expect(refused?.code).toBe('42501');
  });

  test('a deletion is written in the deleting context and refused in another one', async () => {
    const options = {
      setup: async (client: pg.Client, season: string): Promise<void> => {
        await addExport(client, season, { created: '1 day', expires: '5 days' });
      },
    };
    expect(
      await onSeason(
        'open',
        deleter(),
        (client, season) => refusalOf(client.query(INSERT_ERASURE, [season])),
        options,
      ),
    ).toBeNull();
    const refused = await onSeason(
      'open',
      exporter(),
      (client, season) => refusalOf(client.query(INSERT_ERASURE, [season])),
      options,
    );
    expect(refused?.code).toBe('42501');
  });
});

interface RuleRow {
  rule: string;
  removed: number;
  files: string[];
}

/** Runs the retention rules as the job does, and keeps the superuser's view after them. */
async function retain(client: pg.Client): Promise<Record<string, RuleRow>> {
  const { rows } = await client.query<RuleRow>(
    'select rule, removed, files from retention_apply()',
  );
  await client.query('reset role');
  return Object.fromEntries(rows.map((row) => [row.rule, row]));
}

describe('retention_apply removes sync_write rows sent more than 30 days ago and keeps newer ones', () => {
  test('a row sent 31 days ago goes, a row sent 29 days ago stays, and the rule counts what went', async () => {
    const found = await inContext(
      RETENTION,
      async (client) => {
        const rules = await retain(client);
        const { rows } = await client.query<{ label: string }>(
          `select label from sync_write where label like 'Example retention line %' order by label`,
        );
        return { rules, kept: rows.map((row) => row.label) };
      },
      {
        role: 'worker_rw',
        setup: async (client) => {
          for (const [label, age] of [
            ['Example retention line old', '31 days'],
            ['Example retention line new', '29 days'],
          ] as const) {
            await client.query(
              `insert into sync_write (person_id, key, kind, label, made_at, sent_at, outcome)
               values ($1, gen_random_uuid(), 'task', $2, now() - $3::interval, now() - $3::interval, 'done')`,
              [actor, label, age],
            );
          }
        },
      },
    );
    expect(found.kept).toEqual(['Example retention line new']);
    expect(found.rules['sync_write']?.removed).toBeGreaterThanOrEqual(1);
  });
});

describe('retention_apply removes unjoined captures and receipt photographs older than 30 days, frees their assets, and never touches joined ones', () => {
  const ids = {
    oldPair: '',
    oldFile: '',
    oldTyped: '',
    youngFile: '',
    joinedFile: '',
    joinedBare: '',
    joinedCapture: '',
  };
  const assets = { oldPair: '', oldFile: '', youngFile: '', joinedFile: '', joinedBare: '' };
  let found: {
    rule: RuleRow | undefined;
    kept: string[];
    assetsKept: string[];
  };

  async function addAsset(client: pg.Client): Promise<string> {
    return value<string>(
      client,
      `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
       values ('image', 'image/jpeg', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1, 'pending', $1)
       returning id::text as value`,
      [actor],
    );
  }

  async function addFile(
    client: pg.Client,
    asset: string,
    made: { age: string; expense?: { id: string; season: string; team: string | null } },
  ): Promise<string> {
    return value<string>(
      client,
      `insert into receipt_file (season_id, team_id, expense_id, asset_id, added_by, created_at, joined_at)
       values (coalesce($1::uuid, $2::uuid), $3, $4, $5, $6, now() - $7::interval,
               case when $4::uuid is null then null else now() - $7::interval end)
       returning id::text as value`,
      [
        made.expense?.season ?? null,
        SUMMER_CAMPS,
        made.expense?.team ?? null,
        made.expense?.id ?? null,
        asset,
        actor,
        made.age,
      ],
    );
  }

  async function addCapture(
    client: pg.Client,
    made: {
      file: string | null;
      age: string;
      expense?: { id: string; season: string; team: string | null };
    },
  ): Promise<string> {
    return value<string>(
      client,
      `insert into receipt_extraction (season_id, team_id, file_id, captured_by, code_text, expense_id,
                                       created_at, joined_at)
       values (coalesce($1::uuid, $2::uuid), $3, $4, $5, 'EXAMPLE-CODE', $6, now() - $7::interval,
               case when $6::uuid is null then null else now() - $7::interval end)
       returning id::text as value`,
      [
        made.expense?.season ?? null,
        SUMMER_CAMPS,
        made.expense?.team ?? null,
        made.file,
        actor,
        made.expense?.id ?? null,
        made.age,
      ],
    );
  }

  beforeAll(async () => {
    found = await inContext(
      RETENTION,
      async (client) => {
        const rules = await retain(client);
        const one = async (table: string, id: string): Promise<boolean> =>
          (await value<number>(
            client,
            `select count(*)::integer as value from ${table} where id = $1`,
            [id],
          )) > 0;
        const kept: string[] = [];
        for (const [name, table] of [
          ['oldPair', 'receipt_file'],
          ['oldFile', 'receipt_file'],
          ['oldTyped', 'receipt_extraction'],
          ['youngFile', 'receipt_file'],
          ['joinedFile', 'receipt_file'],
          ['joinedBare', 'receipt_file'],
          ['joinedCapture', 'receipt_extraction'],
        ] as const) {
          if (await one(table, ids[name])) kept.push(name);
        }
        const { rows } = await client.query<{ id: string }>(
          `select id::text as id from media_asset where id = any ($1::uuid[])`,
          [Object.values(assets)],
        );
        return { rule: rules['unjoined_capture'], kept, assetsKept: rows.map((row) => row.id) };
      },
      {
        role: 'worker_rw',
        setup: async (client) => {
          const { rows } = await client.query<{ id: string; season: string; team: string | null }>(
            `select e.id::text as id, e.season_id::text as season, e.team_id::text as team
               from expense e
              where e.id not in (select expense_id from receipt_extraction where expense_id is not null)
              order by e.id limit 1`,
          );
          const expense = rows[0];
          if (expense === undefined) throw new Error('The seed holds no expense without a capture');
          assets.oldPair = await addAsset(client);
          assets.oldFile = await addAsset(client);
          assets.youngFile = await addAsset(client);
          assets.joinedFile = await addAsset(client);
          assets.joinedBare = await addAsset(client);
          ids.oldPair = await addFile(client, assets.oldPair, { age: '31 days' });
          await addCapture(client, { file: ids.oldPair, age: '31 days' });
          ids.oldFile = await addFile(client, assets.oldFile, { age: '31 days' });
          ids.oldTyped = await addCapture(client, { file: null, age: '31 days' });
          ids.youngFile = await addFile(client, assets.youngFile, { age: '29 days' });
          ids.joinedFile = await addFile(client, assets.joinedFile, { age: '31 days', expense });
          ids.joinedBare = await addFile(client, assets.joinedBare, { age: '31 days', expense });
          ids.joinedCapture = await addCapture(client, {
            file: ids.joinedFile,
            age: '31 days',
            expense,
          });
        },
      },
    );
  }, LONG_TIMEOUT);

  test('the captures and photographs older than 30 days that no expense joined are removed', () => {
    expect(found.kept).not.toContain('oldPair');
    expect(found.kept).not.toContain('oldFile');
    expect(found.kept).not.toContain('oldTyped');
    expect(found.rule?.removed).toBeGreaterThanOrEqual(4);
  });

  test('a photograph of 29 days and a capture and photograph joined to an expense stay', () => {
    expect(found.kept.sort()).toEqual(['joinedBare', 'joinedCapture', 'joinedFile', 'youngFile']);
  });

  test('the assets of the removed photographs are freed and their keys given, those of the kept ones are not', () => {
    expect(found.assetsKept.sort()).toEqual(
      [assets.joinedBare, assets.joinedFile, assets.youngFile].sort(),
    );
    expect(found.rule?.files).toEqual(
      expect.arrayContaining([`${assets.oldPair}/original`, `${assets.oldFile}/original`]),
    );
    expect(found.rule?.files).not.toContain(`${assets.joinedFile}/original`);
    expect(found.rule?.files).not.toContain(`${assets.joinedBare}/original`);
  });
});

describe('retention_apply counts expired season_export rows under export_file', () => {
  test('an expired export is removed and counted, a kept one stays', async () => {
    let expired = -1;
    const found = await onSeason(
      'open',
      RETENTION,
      async (client, season) => {
        const rules = await retain(client);
        const kept = await value<number>(
          client,
          `select count(*)::integer as value from season_export where season_id = $1`,
          [season],
        );
        return { removed: rules['export_file']?.removed, kept };
      },
      {
        role: 'worker_rw',
        setup: async (client, season) => {
          await addExport(client, season, { created: '9 days', expires: '-1 hour' });
          await addExport(client, season, { created: '8 days', expires: '-2 hours' });
          await addExport(client, season, { created: '1 day', expires: '6 days' });
          expired = await value<number>(
            client,
            `select (select count(*) from season_export where expires_at <= now())::integer
                  + (select count(*) from data_export where expires_at <= now())::integer as value`,
          );
        },
      },
    );
    expect(expired).toBe(2);
    expect(found.removed).toBe(2);
    expect(found.kept).toBe(1);
  });
});

describe('survey_reminders_due raises outside the reminders context, and reminds only what the rule lists', () => {
  interface Due {
    survey: string;
    email: string;
  }
  const names: Record<string, string> = {};
  let due: Due[];
  let marked: string[];
  let zone = '';

  async function addPerson(
    client: pg.Client,
    name: string,
    verified: boolean | null,
  ): Promise<string> {
    const id = await value<string>(
      client,
      `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
       returning id::text as value`,
      [name],
    );
    if (verified !== null) {
      await client.query(
        `insert into person_contact (person_id, email, verified_at)
         values ($1, $2, case when $3 then now() else null end)`,
        [id, `${name.toLowerCase()}@example.org`, verified],
      );
    }
    return id;
  }

  const forms = new Map<string, string>();

  async function formOf(client: pg.Client, season: string): Promise<string> {
    const held = forms.get(season);
    if (held !== undefined) return held;
    const made = await value<string>(
      client,
      `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at,
                                    published_by)
       values ($1, 'survey', 1, 'published', '{"questions": []}', $2, now(), $2)
       returning id::text as value`,
      [season, actor],
    );
    forms.set(season, made);
    return made;
  }

  /** An open survey (or the state given), its season's closing day `closes` days from today, its people assigned. */
  async function addSurvey(
    client: pg.Client,
    name: string,
    made: {
      season: string;
      state?: string;
      opened: string;
      reminded?: string | undefined;
      remindedAtWindow?: string | undefined;
      closes: number;
      people: { id: string; sent?: boolean }[];
    },
  ): Promise<void> {
    const state = made.state ?? 'open';
    const form = await formOf(client, made.season);
    const survey = await value<string>(
      client,
      `insert into survey (season_id, title, closes_on, state, form_definition_id, opened_at, closed_at,
                           reminded_at)
       values ($1, '{"en": "Example survey"}',
               (now() at time zone $2)::date + $3::integer, $4, $5, now() - $6::interval,
               case when $4 = 'closed' then now() - interval '1 hour' else null end,
               case when $7::text is not null then now() - $7::interval
                    when $8::text is not null
                      then (((now() at time zone $2)::date + $3::integer - 2)::timestamp at time zone $2)
                           - $8::interval
                    end)
       returning id::text as value`,
      [
        made.season,
        zone,
        made.closes,
        state,
        form,
        made.opened,
        made.reminded ?? null,
        made.remindedAtWindow ?? null,
      ],
    );
    names[name] = survey;
    for (const person of made.people) {
      const assignment = await value<string>(
        client,
        `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3)
         returning id::text as value`,
        [survey, made.season, person.id],
      );
      if (person.sent === true) {
        await client.query(
          `insert into survey_response
             (survey_id, season_id, assignment_id, person_id, form_definition_id, answers, days, state, sent_at)
           values ($1, $2, $3, $4, $5, '{}', '{}', 'sent', now())`,
          [survey, made.season, assignment, person.id, form],
        );
      }
    }
  }

  beforeAll(async () => {
    const found = await inContext(
      { system: 'reminders' },
      async (client) => {
        const rows = (
          await client.query<Due>(
            'select survey::text as survey, email from survey_reminders_due()',
          )
        ).rows;
        await client.query('reset role');
        const marked = (
          await client.query<{ id: string }>(
            `select id::text as id from survey where reminders > 0`,
          )
        ).rows.map((row) => row.id);
        return { rows, marked };
      },
      {
        role: 'worker_rw',
        setup: async (client) => {
          zone = await value<string>(
            client,
            `select name as value from pg_timezone_names
              where name ~ '^Etc/GMT[+-][0-9]+$'
                and extract(hour from now() at time zone name) between 2 and 9 limit 1`,
          );
          const live = await addSeason(client, '1 month', 0, { zone });
          const archived = await addSeason(client, '1 month', 0, { zone, state: 'archived' });
          const verified = await addPerson(client, 'Vera', true);
          const unverified = await addPerson(client, 'Una', false);
          const sender = await addPerson(client, 'Sara', true);
          const mixed = [{ id: verified }, { id: unverified }, { id: sender, sent: true }];
          const waiting = [{ id: verified }];
          await addSurvey(client, 'seven', {
            season: live,
            opened: '8 days',
            closes: 30,
            people: mixed,
          });
          await addSurvey(client, 'sixDays', {
            season: live,
            opened: '6 days',
            closes: 30,
            people: waiting,
          });
          await addSurvey(client, 'lastSeven', {
            season: live,
            opened: '30 days',
            reminded: '8 days',
            closes: 30,
            people: waiting,
          });
          await addSurvey(client, 'lastSix', {
            season: live,
            opened: '30 days',
            reminded: '6 days',
            closes: 30,
            people: waiting,
          });
          await addSurvey(client, 'windowFirst', {
            season: live,
            opened: '5 days',
            closes: 2,
            people: waiting,
          });
          await addSurvey(client, 'windowDone', {
            season: live,
            opened: '5 days',
            remindedAtWindow: '-1 minute',
            closes: 1,
            people: waiting,
          });
          await addSurvey(client, 'windowBefore', {
            season: live,
            opened: '5 days',
            remindedAtWindow: '1 minute',
            closes: 1,
            people: waiting,
          });
          await addSurvey(client, 'within20h', {
            season: live,
            opened: '10 days',
            remindedAtWindow: '1 minute',
            closes: 2,
            people: waiting,
          });
          await addSurvey(client, 'older20h', {
            season: live,
            opened: '10 days',
            remindedAtWindow: '30 hours',
            closes: 2,
            people: waiting,
          });
          await addSurvey(client, 'archived', {
            season: archived,
            opened: '8 days',
            closes: 30,
            people: waiting,
          });
          await addSurvey(client, 'closed', {
            season: live,
            state: 'closed',
            opened: '8 days',
            closes: 30,
            people: waiting,
          });
          await addSurvey(client, 'pastClosing', {
            season: live,
            opened: '8 days',
            closes: -1,
            people: waiting,
          });
          await addSurvey(client, 'allSent', {
            season: live,
            opened: '8 days',
            closes: 30,
            people: [{ id: sender, sent: true }],
          });
        },
      },
    );
    due = found.rows;
    marked = found.marked;
  }, LONG_TIMEOUT);

  /** Whether the survey was reminded: marked by the function, which marks a survey that has someone to email. */
  const listed = (name: string): boolean => marked.includes(names[name] ?? '');

  test('the function raises in the retention context and in a context without a system', async () => {
    for (const hand of [RETENTION, {}]) {
      const refused = await inContext(
        hand,
        (client) => refusalOf(client.query('select * from survey_reminders_due()')),
        { role: 'worker_rw' },
      );
      expect(refused?.code).toBe('42501');
    }
    expect(due.length).toBeGreaterThan(0);
  });

  test('a survey is due seven days after it opened or was last reminded, not before', () => {
    expect(listed('seven')).toBe(true);
    expect(listed('sixDays')).toBe(false);
    expect(listed('lastSeven')).toBe(true);
    expect(listed('lastSix')).toBe(false);
  });

  test('a survey is due once in the last-2-days window, and not again once reminded in it', () => {
    expect(listed('windowFirst')).toBe(true);
    expect(listed('windowBefore')).toBe(true);
    expect(listed('windowDone')).toBe(false);
  });

  test('a survey is never reminded within 20 hours of another reminder', () => {
    expect(listed('older20h')).toBe(true);
    expect(listed('within20h')).toBe(false);
  });

  test('an archived season, a closed survey, a past closing day and a survey whose people have all sent are skipped', () => {
    expect(listed('archived')).toBe(false);
    expect(listed('closed')).toBe(false);
    expect(listed('pastClosing')).toBe(false);
    expect(listed('allSent')).toBe(false);
  });

  test('the people given are those without a sent response who have a verified address', () => {
    expect(due.filter((row) => row.survey === names['seven']).map((row) => row.email)).toEqual([
      'vera@example.org',
    ]);
  });
});

describe("the seed's Petru ends accepted and minor with two guardian consents and no guardian_chat", () => {
  test('his application is accepted and minor, and his consents given by a guardian are the processing and the rules', async () => {
    const found = await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ status: string; minor: boolean; kinds: string[] }>(
        `select a.status, a.minor,
                coalesce(array_agg(c.kind order by c.kind) filter (where c.given_by = 'guardian' and c.given), '{}') as kinds
           from application a
           join person p on p.id = a.person_id
           left join consent c on c.application_id = a.id
          where p.given_name = 'Petru' and a.season_id = $1
          group by a.id`,
        [SUMMER_CAMPS],
      );
      return rows;
    });
    expect(found).toEqual([
      { status: 'accepted', minor: true, kinds: ['guardian_processing', 'guardian_rules'] },
    ]);
  });

  test('no consent of the seed is a guardian_chat consent', async () => {
    const chat = await withClient(database.urls.admin, async (client) =>
      value<number>(
        client,
        `select count(*)::integer as value from consent where kind = 'guardian_chat'`,
      ),
    );
    expect(chat).toBe(0);
  });
});
