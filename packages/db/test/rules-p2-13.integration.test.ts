/**
 * Rules of P2-13 (docs/hardening.md, "The rules their builders named"), read from their sentences and put to
 * the database and to the code over it: who the functions of 0044_reports.sql answer, what the outbox and
 * suppression policies of the owner open, what a person's report choice holds, what the filters of an
 * address refuse, what the figures do with the rows they are given, and who takes a report. Rows are written
 * as the superuser; each question is asked as `app_rw` (or `worker_rw`, or the owner) in a context made by
 * hand. Each check of "refused" sits beside the same call made by someone allowed.
 */
import { type Actor, type Assignment } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type ActorContext, type Context, type Queryable, withContext } from '../src/context.ts';
import { ReportError } from '../src/reports/errors.ts';
import { exportHistory, historyFilterOf, type Reach, readHistory } from '../src/reports/audit.ts';
import { seesVisits, setReportPref, takesReport } from '../src/reports/prefs.ts';
import {
  CURVE_SEASONS,
  MOST_WEEKS,
  periodParameter,
  readApplicationFigures,
  readSeasonComparison,
  seasonParameter,
} from '../src/reports/statistics.ts';
import { readStoragePeople } from '../src/reports/system.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const DENIED = '42501';
const CHECK = '23514';

const ids = (number: number): string =>
  `5eed1301-0001-4000-8000-${String(number).padStart(12, '0')}`;
const STAFF = ids(1);
const OTHER = ids(2);
const APPLICANT_ONE = ids(11);
const APPLICANT_TWO = ids(12);
const APPLICANT_THREE = ids(13);
const SEASON = ids(21);
const REGION_ONE = ids(31);
const REGION_TWO = ids(32);
const FORM = ids(41);
const APPLICATION_ONE = ids(51);
const APPLICATION_TWO = ids(52);
const APPLICATION_THREE = ids(53);

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;
let owner: pg.Pool;

async function admin<T extends object = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

/** A context of `person` made for `purpose`, holding `permissions` for the organisation. */
function handMade(
  permissions: readonly string[],
  extra: Partial<ActorContext> & { person?: string } = {},
): Context {
  const { person = STAFF, ...rest } = extra;
  return {
    actor: { person, permissions, regions: [], seasons: [], teams: [], ...rest },
  };
}

async function rowsAs<T extends object = Record<string, unknown>>(
  pool: pg.Pool,
  context: Context,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withContext(pool, context, async (client) => (await client.query<T>(text, values)).rows);
}

async function refusalAs(
  pool: pg.Pool,
  context: Context,
  text: string,
): Promise<string | undefined> {
  try {
    await withContext(pool, context, (client) => client.query(text));
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);
  owner = createPool(database.urls.migrator, 2);
  await admin(
    `insert into person (id, given_name, family_name, source) values
       ($1, 'Staff', 'Example', 'staff'), ($2, 'Other', 'Example', 'staff'),
       ($3, 'Ana', 'Example', 'self'), ($4, 'Bea', 'Example', 'self'), ($5, 'Cora', 'Example', 'self')`,
    [STAFF, OTHER, APPLICANT_ONE, APPLICANT_TWO, APPLICANT_THREE],
  );
  await admin(
    `insert into season (id, slug, name, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, 'example-2027', '{"en":"Example 2027"}', 'Europe/Bucharest', 'registration_open',
             '2020-01-06', '2020-05-01', '2020-07-01', '2020-07-20')`,
    [SEASON],
  );
  await admin(
    `insert into region (id, key, name) values ($1, 'region-one', '{"en":"One"}'),
                                              ($2, 'region-two', '{"en":"Two"}')`,
    [REGION_ONE, REGION_TWO],
  );
  await admin(`insert into country_region (country, region_id) values ('RO', $1), ('ES', $2)`, [
    REGION_ONE,
    REGION_TWO,
  ]);
  await admin(
    `insert into form_definition (id, season_id, kind, version, status, schema, created_by, published_at, published_by)
     values ($1, $2, 'application', 1, 'published', '{"questions":[]}', $3, now(), $3)`,
    [FORM, SEASON, STAFF],
  );
  const sent: [string, string, string, string, string][] = [
    [APPLICATION_ONE, APPLICANT_ONE, 'RO', '2000-12-25', '2020-01-20T10:00:00Z'],
    [APPLICATION_TWO, APPLICANT_TWO, 'ES', '2012-01-01', '2020-01-27T10:00:00Z'],
  ];
  for (const [id, person, country, born, at] of sent) {
    await admin(
      `insert into application (id, season_id, person_id, form_definition_id, core)
       values ($1, $2, $3, $4, jsonb_build_object('givenName', 'X', 'familyName', 'Example',
                                                  'birthDate', $5::text, 'country', $6::text))`,
      [id, SEASON, person, FORM, born, country],
    );
    await admin(
      `update application set status = 'submitted', submitted_at = $2::timestamptz,
              idempotency_key = gen_random_uuid(), version = version + 1 where id = $1`,
      [id, at],
    );
  }
  // A draft: never counted.
  await admin(
    `insert into application (id, season_id, person_id, form_definition_id, core)
     values ($1, $2, $3, $4, '{"givenName":"X","familyName":"Example","country":"RO"}')`,
    [APPLICATION_THREE, SEASON, APPLICANT_THREE, FORM],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'system_admin', 'org', true)`,
    [STAFF],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await owner.end();
  await database.drop();
}, LONG_TIMEOUT);

const DIGEST: Context = { system: 'digest' };

/** The session a context is asked in: the digest is the worker's alone (0075), a person's the app's. */
const sessionOf = (context: Context): pg.Pool => (context === DIGEST ? worker : app);

describe('the owner reads the outbox and the suppression list (email_outbox_figures, email_suppression_figures)', () => {
  beforeAll(async () => {
    await admin(
      `insert into email_outbox (id, priority, kind, state, recipient, locale)
       select gen_random_uuid(), 0, kind, 'failed', 'someone@example.org', 'en'
         from unnest(array['notice.example', 'guardian.consent_request', 'application.status']) as kind`,
    );
    await admin(
      `insert into email_suppression (address, reason, source) values ('bounced@example.org', 'hard_bounce', 'smtp')`,
    );
  }, LONG_TIMEOUT);

  test('every row of the outbox where the context reaches the system, the guardian and application kinds elsewhere', async () => {
    const kinds = async (context: Context): Promise<string[]> =>
      (
        await rowsAs<{ kind: string }>(
          owner,
          context,
          'select kind from email_outbox order by kind',
        )
      ).map((row) => row.kind);
    expect(await kinds(handMade(['system.manage']))).toEqual([
      'application.status',
      'guardian.consent_request',
      'notice.example',
    ]);
    expect(await kinds(DIGEST)).toHaveLength(3);
    expect(await kinds(handMade(['statistics.people']))).toEqual([
      'application.status',
      'guardian.consent_request',
    ]);
  });

  test('every suppressed address where the context reaches the system, none elsewhere', async () => {
    const count = async (context: Context): Promise<number> =>
      (await rowsAs(owner, context, 'select address from email_suppression')).length;
    expect(await count(handMade(['system.manage']))).toBe(1);
    expect(await count(DIGEST)).toBe(1);
    expect(await count(handMade(['statistics.people']))).toBe(0);
  });
});

describe('application_mail_states', () => {
  const GUARDIAN_EVENT = ids(62);
  const APPLICATION_EVENT = ids(61);

  beforeAll(async () => {
    const messages = await admin<{ id: string; kind: string }>(
      `insert into email_outbox (id, priority, kind, state, recipient, locale)
       values (gen_random_uuid(), 0, 'application.status', 'failed', 'a@example.org', 'en'),
              (gen_random_uuid(), 0, 'notice.example', 'failed', 'b@example.org', 'en')
       returning id::text as id, kind`,
    );
    const applicationMessage = messages.find((message) => message.kind === 'application.status');
    const other = messages.find((message) => message.kind === 'notice.example');
    await admin(
      `insert into application_event (id, application_id, kind, outbox_id, actor_system) values
         ($1, $3, 'status', $4, 'seed'), ($2, $3, 'status', $5, 'seed')`,
      [APPLICATION_EVENT, GUARDIAN_EVENT, APPLICATION_ONE, applicationMessage?.id, other?.id],
    );
  }, LONG_TIMEOUT);

  test('answers the messages of the kinds application.* alone, even where the owner reads every row', async () => {
    const states = async (context: Context): Promise<string[]> =>
      (
        await rowsAs<{ event: string }>(
          sessionOf(context),
          context,
          'select event::text as event from application_mail_states($1::uuid)',
          [APPLICATION_ONE],
        )
      ).map((row) => row.event);
    // The control: a reader of applications is answered the message of the application.
    expect(await states(handMade(['applications.read']))).toEqual([APPLICATION_EVENT]);
    // With the system's reach the owner reads the other kind too, and the function still leaves it out.
    expect(await states(handMade(['applications.read', 'system.manage']))).toEqual([
      APPLICATION_EVENT,
    ]);
  });
});

describe('application_figures, season_figures and season_curve', () => {
  const statuses = async (context: Context): Promise<number> => {
    const rows = await rowsAs<{ total: number }>(
      sessionOf(context),
      context,
      `select total from application_figures(null) where dimension = 'status'`,
    );
    return rows.reduce((sum, row) => sum + row.total, 0);
  };
  const seasonTotal = async (context: Context): Promise<number> => {
    const rows = await rowsAs<{ total: number }>(
      sessionOf(context),
      context,
      'select total from season_figures()',
    );
    return rows.reduce((sum, row) => sum + row.total, 0);
  };
  const curveTotal = async (context: Context): Promise<number> => {
    const rows = await rowsAs<{ total: number }>(
      sessionOf(context),
      context,
      'select total from season_curve()',
    );
    return rows.reduce((sum, row) => sum + row.total, 0);
  };
  const regionCoordinator = (region: string): Context =>
    handMade([], { purpose: 'statistics.people', regions: [region] });

  test('count the sent applications alone, a draft being no one’s', async () => {
    const holder = handMade(['statistics.people']);
    expect(await statuses(holder)).toBe(2);
    expect(await seasonTotal(holder)).toBe(2);
    expect(await curveTotal(holder)).toBe(2);
  });

  test('count nothing for a context without statistics.people, and the statuses for the digest', async () => {
    for (const context of [
      handMade(['audit.read']),
      handMade([], { purpose: 'statistics.visits' }),
    ]) {
      expect(await statuses(context)).toBe(0);
      expect(await seasonTotal(context)).toBe(0);
      expect(await curveTotal(context)).toBe(0);
    }
    // The email of the statistics reads the statuses alone: the worker may not run the other two.
    expect(await statuses(DIGEST)).toBe(2);
    expect(await refusalAs(worker, DIGEST, 'select * from season_figures()')).toBe(DENIED);
    expect(await refusalAs(worker, DIGEST, 'select * from season_curve()')).toBe(DENIED);
  });

  test('count nothing for a session of the app that writes the digest by hand', async () => {
    const written: Context = { system: 'digest' };
    expect(await statuses(written)).toBe(0);
    expect(await seasonTotal(written)).toBe(0);
    expect(await curveTotal(written)).toBe(0);
  });

  test('give a region coordinator their region alone', async () => {
    expect(await statuses(regionCoordinator(REGION_ONE))).toBe(1);
    expect(await seasonTotal(regionCoordinator(REGION_ONE))).toBe(1);
    expect(await curveTotal(regionCoordinator(REGION_ONE))).toBe(1);
    const regions = await rowsAs<{ bucket: string }>(
      app,
      regionCoordinator(REGION_TWO),
      `select bucket from application_figures(null) where dimension = 'region'`,
    );
    expect(regions.map((row) => row.bucket)).toEqual(['region-two']);
  });
});

describe('age_band', () => {
  const band = async (born: string | null, first: string | null): Promise<string> => {
    const [row] = await admin<{ band: string }>(`select age_band($1::date, $2::date) as band`, [
      born,
      first,
    ]);
    return row?.band ?? '';
  };

  test('puts each age on the first day of the season in its band, the edges in the upper band', async () => {
    const day = '2027-07-01';
    expect(await band('2011-07-02', day)).toBe('under_16');
    expect(await band('2011-07-01', day)).toBe('16_17');
    expect(await band('2009-07-02', day)).toBe('16_17');
    expect(await band('2009-07-01', day)).toBe('18_24');
    expect(await band('2002-07-02', day)).toBe('18_24');
    expect(await band('2002-07-01', day)).toBe('25_34');
    expect(await band('1992-07-02', day)).toBe('25_34');
    expect(await band('1992-07-01', day)).toBe('35_49');
    expect(await band('1977-07-02', day)).toBe('35_49');
    expect(await band('1977-07-01', day)).toBe('50_plus');
  });

  test('says unknown without a birth date, without a first day, or for a birth after the first day', async () => {
    expect(await band(null, '2027-07-01')).toBe('unknown');
    expect(await band('2000-01-01', null)).toBe('unknown');
    expect(await band('2027-07-02', '2027-07-01')).toBe('unknown');
  });

  test('counts the ages of the applications on the first day of their season', async () => {
    const rows = await rowsAs<{ bucket: string }>(
      app,
      handMade(['statistics.people']),
      `select bucket from application_figures(null) where dimension = 'age' order by bucket`,
    );
    expect(rows.map((row) => row.bucket)).toEqual(['18_24', 'under_16']);
  });
});

describe('visit_figures, donate_figures and stat_counter', () => {
  beforeAll(async () => {
    await admin(
      `insert into visit_day (day, country, visitors, views) values ('2027-03-01', 'RO', 10, 30)`,
    );
    await admin(
      `insert into stat_counter (day, kind, country, referrer, count) values ('2027-03-01', 'donate', 'RO', '', 4)`,
    );
  }, LONG_TIMEOUT);

  const visits = async (context: Context): Promise<number> =>
    (
      await rowsAs(
        sessionOf(context),
        context,
        `select * from visit_figures('2027-03-01', '2027-03-01')`,
      )
    ).length;
  const donates = async (context: Context): Promise<number> =>
    (
      await rowsAs(
        sessionOf(context),
        context,
        `select * from donate_figures('2027-03-01', '2027-03-01')`,
      )
    ).length;

  test('return rows with statistics.visits or the digest context, and none to another permission', async () => {
    expect(await visits(handMade(['statistics.visits']))).toBe(1);
    expect(await visits(DIGEST)).toBe(1);
    expect(await visits(handMade(['statistics.people', 'system.manage']))).toBe(0);
    expect(await donates(handMade(['statistics.visits']))).toBe(1);
    expect(await donates(DIGEST)).toBe(1);
    expect(await donates(handMade(['statistics.people', 'system.manage']))).toBe(0);
  });

  test('leave stat_counter unreadable by app_rw and worker_rw, even under the digest', async () => {
    expect(
      await refusalAs(app, handMade(['statistics.visits']), 'select * from stat_counter'),
    ).toBe(DENIED);
    expect(await refusalAs(worker, DIGEST, 'select * from stat_counter')).toBe(DENIED);
  });
});

describe('the system figures and storage_people', () => {
  beforeAll(async () => {
    await admin(
      `insert into media_asset (kind, content_type, hash, byte_size, uploaded_by)
       values ('image', 'image/png', repeat('a', 64), 2048, $1)`,
      [OTHER],
    );
    await admin(
      `insert into email_outbox (id, priority, kind, state, recipient, locale)
       values (gen_random_uuid(), 0, 'notice.system', 'failed', 'system@example.org', 'en')`,
    );
    await admin(
      `insert into email_suppression (address, reason, source) values ('gone@example.org', 'complaint', 'webhook')
       on conflict do nothing`,
    );
    await admin(
      `insert into system_probe (kind, target, ok, value) values ('uptime', 'app.example.org', true, 20)`,
    );
    await admin(`update person set account_sub = 'example-sub' where id = $1`, [STAFF]);
  }, LONG_TIMEOUT);

  /** Each figure, and whether the email of the system's health reads it: the worker may run no other. */
  const figures: [string, string, boolean][] = [
    ['storage_figures', 'select * from storage_figures()', true],
    ['mail_figures', `select * from mail_figures(now() - interval '1 day')`, true],
    ['suppression_figures', `select * from suppression_figures(now() - interval '1 day')`, true],
    ['account_figures', 'select * from account_figures()', false],
    ['probe_figures', `select * from probe_figures(now() - interval '1 day')`, true],
    ['version_figures', 'select * from version_figures()', false],
  ];

  test.each(figures)(
    '%s answers system.manage, the digest where its email reads it, and no other context',
    async (_name, text, emailed) => {
      expect((await rowsAs(app, handMade(['system.manage']), text)).length).toBeGreaterThan(0);
      if (emailed) expect((await rowsAs(worker, DIGEST, text)).length).toBeGreaterThan(0);
      else expect(await refusalAs(worker, DIGEST, text)).toBe(DENIED);
      expect(await rowsAs(app, handMade(['statistics.people', 'audit.read']), text)).toEqual([]);
    },
  );

  test('storage_people answers system.manage alone, never the digest', async () => {
    const text = 'select * from storage_people(10)';
    const rows = await rowsAs<{ family_name: string; bytes: string }>(
      app,
      handMade(['system.manage']),
      text,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.family_name).toBe('Example');
    expect(await refusalAs(worker, DIGEST, text)).toBe(DENIED);
    expect(await rowsAs(app, handMade(['statistics.people', 'audit.read']), text)).toEqual([]);
  });
});

describe('history_trail, access_trail and audit_actors', () => {
  const THING = '0f0f0f0f-0000-4000-8000-000000000001';
  const ELSE = '0f0f0f0f-0000-4000-8000-000000000002';
  const SEALED = ['application_medical'];

  beforeAll(async () => {
    await admin(
      `insert into audit_event (actor_system, action, entity, entity_id, occurred_at) values
         ('seed', 'application.edit', 'application', '${THING}', '2025-03-01 10:00Z'),
         ('seed', 'person.update', 'person', '${ELSE}', '2025-03-02 10:00Z'),
         ('seed', 'team.application.edit', 'team', '4', '2025-03-02 10:00Z'),
         ('seed', 'c3_access_reason.create', 'c3_access_reason', '5', '2025-03-05 09:00Z')`,
    );
    await admin(
      `insert into data_access_event (actor_system, kind, subject, filter, row_count, occurred_at) values
         ('seed', 'read', 'application', '{"application": "${THING}"}', 1, '2025-03-02 10:00Z'),
         ('seed', 'read', 'application', '{"person": ["${ELSE}", "${THING}"]}', 2, '2025-03-03 10:00Z'),
         ('seed', 'export', 'application', '{}', 3, '2025-03-04 10:00Z')`,
    );
    await admin(
      `insert into data_access_event (actor_person, kind, subject, filter, row_count, occurred_at) values
         ($1, 'read', 'application_medical', '{"application": "${THING}"}', 1, '2025-03-05 10:00Z')`,
      [STAFF],
    );
  }, LONG_TIMEOUT);

  const reader = handMade(['audit.read']);
  const nobody = handMade(['system.manage', 'statistics.people']);

  interface Narrowed {
    shows?: string;
    who?: string;
    starts?: string[];
    subjects?: string[];
    about?: string;
    things?: string[];
    without?: string[];
    since?: string;
    until?: string;
    before?: string;
    most?: number;
  }
  /** The rows of the history as "list, act and thing", the newest first. */
  const trail = async (context: Context, n: Narrowed = {}): Promise<string[]> =>
    (
      await rowsAs<{ place: string; act: string; thing: string }>(
        sessionOf(context),
        context,
        `select left(source, 1) || id as place, act, thing
           from history_trail($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          where occurred_at < '2025-04-01'`,
        [
          n.shows ?? 'everything',
          n.who ?? null,
          n.starts ?? null,
          n.subjects ?? null,
          n.about ?? null,
          n.things ?? null,
          n.without ?? null,
          SEALED,
          n.since ?? null,
          n.until ?? '2025-04-01',
          n.before ?? null,
          n.most ?? 50,
        ],
      )
    ).map(({ act, thing }) => `${act} ${thing}`);

  const ALL = [
    'read application_medical',
    'c3_access_reason.create c3_access_reason',
    'export application',
    'read application',
    'read application',
    'team.application.edit team',
    'person.update person',
    'application.edit application',
  ];

  test('return nothing without audit.read, and the rows with it', async () => {
    expect(await trail(reader)).toEqual(ALL);
    expect(await trail(nobody)).toEqual([]);
    expect(
      await refusalAs(
        worker,
        DIGEST,
        `select * from history_trail('everything', null, null, null, null, null, null, '{}', null, null, null, 50)`,
      ),
    ).toBe(DENIED);
    const access = `select * from access_trail(null, null, null, null, null, null, 50)`;
    expect(await rowsAs(app, reader, access)).toHaveLength(4);
    expect(await rowsAs(app, nobody, access)).toEqual([]);
    const actors = 'select * from audit_actors()';
    expect(await rowsAs(app, reader, actors)).toHaveLength(1);
    expect(await rowsAs(app, nobody, actors)).toEqual([]);
  });

  test('shows the changes, what was opened, and what was exported, each alone', async () => {
    expect(await trail(reader, { shows: 'changes' })).toEqual(
      ALL.filter((row) => row.includes('.')),
    );
    expect(await trail(reader, { shows: 'opened' })).toEqual(
      ALL.filter((row) => row.startsWith('read ')),
    );
    expect(await trail(reader, { shows: 'exported' })).toEqual(['export application']);
  });

  test('matches the start of an action and the whole of a subject', async () => {
    const found = await trail(reader, { starts: ['application.'], subjects: ['application'] });
    expect(found).toEqual([
      'export application',
      'read application',
      'read application',
      'application.edit application',
    ]);
  });

  test('about somebody: the changes and the reads that name what is theirs, and none left out', async () => {
    const about = { about: OTHER, things: [THING] };
    expect(await trail(reader, about)).toEqual([
      'read application_medical',
      'read application',
      'read application',
      'application.edit application',
    ]);
    expect(await trail(reader, { ...about, without: SEALED })).not.toContain(
      'read application_medical',
    );
    // What the person opened of their own is not somebody who opened it.
    expect(await trail(reader, { ...about, about: STAFF })).not.toContain(
      'read application_medical',
    );
    expect(await trail(reader, { about: OTHER, things: [] })).toEqual([]);
  });

  test('with a reason: the reason itself, and what was opened while one stood', async () => {
    const reasons = { shows: 'reasons' };
    // Nobody had given a reason for the reading: only the record of one is there.
    expect(await trail(reader, reasons)).toEqual(['c3_access_reason.create c3_access_reason']);
  });

  test('keeps to the days, both ends', async () => {
    const days = { since: '2025-03-02', until: '2025-03-04' };
    expect(await trail(reader, days)).toEqual([
      'read application',
      'read application',
      'team.application.edit team',
      'person.update person',
    ]);
  });

  test('goes on piece by piece without a row twice or a row lost, at the same moment too', async () => {
    const seen: string[] = [];
    let before: string | undefined;
    for (let piece = 0; piece < 10; piece += 1) {
      const rows: { place: string; act: string; thing: string }[] = await rowsAs(
        app,
        reader,
        `select left(source, 1) || id as place, act, thing
           from history_trail('everything', null, null, null, null, null, null, '{}', null, '2025-04-01', $1, 2)`,
        [before ?? null],
      );
      if (rows.length === 0) break;
      seen.push(...rows.map(({ act, thing }) => `${act} ${thing}`));
      before = rows.at(-1)?.place;
    }
    expect(seen).toEqual(ALL);
    expect(await trail(reader, { before: 'c999999999' })).toEqual([]);
  });
});

describe('report_pref', () => {
  beforeAll(async () => {
    await admin(
      `insert into report_pref (person_id, report, cadence) values ($1, 'health', 'weekly')`,
      [OTHER],
    );
  }, LONG_TIMEOUT);

  test('a person reads and writes their own row alone', async () => {
    const own = handMade([], { person: STAFF });
    expect(await rowsAs(app, own, 'select * from report_pref')).toEqual([]);
    await rowsAs(
      app,
      own,
      `insert into report_pref (person_id, report, cadence) values ($1::uuid, 'health', 'off')`,
      [STAFF],
    );
    const mine = await rowsAs<{ person_id: string; cadence: string }>(
      app,
      own,
      'select person_id::text as person_id, cadence from report_pref',
    );
    expect(mine).toEqual([{ person_id: STAFF, cadence: 'off' }]);
    expect(
      await refusalAs(
        app,
        own,
        `insert into report_pref (person_id, report, cadence) values ('${OTHER}', 'statistics', 'off')`,
      ),
    ).toBe(DENIED);
    const changed = await withContext(app, own, (client) =>
      client.query(`update report_pref set cadence = 'weekly' where person_id = '${OTHER}'`),
    );
    expect(changed.rowCount).toBe(0);
  });

  test('the worker reads every row under the digest and none otherwise', async () => {
    const all = 'select person_id::text as person_id from report_pref order by person_id';
    expect((await rowsAs(worker, DIGEST, all)).length).toBe(2);
    expect(await rowsAs(worker, { system: 'retention' }, all)).toEqual([]);
  });

  test('refuses a daily statistics report and takes a daily health report', async () => {
    const attempt = async (report: string, cadence: string): Promise<unknown> =>
      withClient(database.urls.admin, async (client) => {
        try {
          await client.query(
            `insert into report_pref (person_id, report, cadence) values ($1, $2, $3)
             on conflict (person_id, report) do update set cadence = excluded.cadence`,
            [APPLICANT_ONE, report, cadence],
          );
          return 'accepted';
        } catch (error) {
          return { code: (error as { code?: string }).code };
        }
      });
    expect(await attempt('health', 'daily')).toBe('accepted');
    expect(await attempt('statistics', 'weekly')).toBe('accepted');
    expect(await attempt('statistics', 'daily')).toEqual({ code: CHECK });
  });
});

describe('what the code over the records writes', () => {
  beforeAll(async () => {
    await admin(
      `insert into audit_event (actor_system, action, entity, entity_id)
       select 'seed', 'bulk.edit', 'bulk', n::text from generate_series(1, 55) as n`,
    );
  }, LONG_TIMEOUT);

  const lastRead = async (subject: string): Promise<{ filter: object; row_count: number }[]> =>
    admin<{ filter: object; row_count: number }>(
      `select filter, row_count from data_access_event where subject = $1 and kind = 'read'
        order by id desc limit 1`,
      [subject],
    );

  const REACH: Reach = { starts: ['bulk.'], subjects: ['bulk'], sealed: [], zone: 'Europe/Madrid' };

  test('readHistory records a read of both records, each with the number of its rows shown', async () => {
    const page = await withContext(app, handMade(['audit.read']), (client) =>
      readHistory(client, historyFilterOf(new URLSearchParams('what=bulk')), REACH),
    );
    expect(page.rows).toHaveLength(50);
    expect(page.next).toMatch(/^c[0-9]+$/);
    const filter = { what: 'bulk' };
    expect(await lastRead('audit_event')).toEqual([{ filter, row_count: 50 }]);
    expect(await lastRead('data_access_event')).toEqual([{ filter, row_count: 0 }]);
  });

  test('readHistory of the changes alone records no read of the other record', async () => {
    const before = await admin<{ count: number }>(
      `select count(*)::integer as count from data_access_event where subject = 'data_access_event'`,
    );
    await withContext(app, handMade(['audit.read']), (client) =>
      readHistory(client, historyFilterOf(new URLSearchParams('show=changes')), REACH),
    );
    const after = await admin<{ count: number }>(
      `select count(*)::integer as count from data_access_event where subject = 'data_access_event'`,
    );
    expect(after).toEqual(before);
    expect(await lastRead('audit_event')).toEqual([{ filter: { show: 'changes' }, row_count: 50 }]);
  });

  test('exportHistory reads on past a piece, and records one export with what it held', async () => {
    const given = await withContext(app, handMade(['audit.read']), (client) =>
      exportHistory(
        client,
        historyFilterOf(new URLSearchParams('show=changes&what=bulk')),
        REACH,
        53,
      ),
    );
    expect(given.rows).toHaveLength(53);
    expect(given.more).toBe(true);
    const exports = await admin<{ row_count: number }>(
      `select row_count from data_access_event where subject = 'audit_event' and kind = 'export'`,
    );
    expect(exports).toEqual([{ row_count: 53 }]);
  });

  test('readStoragePeople records a read of storage_by_person', async () => {
    const people = await withContext(app, handMade(['system.manage']), (client) =>
      readStoragePeople(client),
    );
    expect(people).toHaveLength(1);
    expect(await lastRead('storage_by_person')).toEqual([{ filter: {}, row_count: 1 }]);
  });
});

describe('the filters of an address', () => {
  /** The fields a refusal names, or the text `accepted`. */
  function refusal(read: () => unknown): readonly string[] | 'accepted' {
    try {
      read();
    } catch (error) {
      if (error instanceof ReportError && error.code === 'invalid') return error.fields;
      throw error;
    }
    return 'accepted';
  }
  const query = (text: string): URLSearchParams => new URLSearchParams(text);

  test('seasonParameter reads an id, normalised, and refuses any other text', () => {
    expect(seasonParameter(null)).toBeUndefined();
    expect(seasonParameter('')).toBeUndefined();
    expect(seasonParameter(SEASON.toUpperCase())).toBe(SEASON);
    expect(refusal(() => seasonParameter('not-an-id'))).toEqual(['season']);
    expect(refusal(() => seasonParameter(`${SEASON}x`))).toEqual(['season']);
  });

  test('periodParameter takes the periods of the public site alone', () => {
    expect(periodParameter(null)).toBe(30);
    for (const days of [7, 30, 90, 365]) expect(periodParameter(String(days))).toBe(days);
    for (const text of ['1', '14', '0', '-7', '7.0', ' 7', 'week']) {
      expect(refusal(() => periodParameter(text))).toEqual(['days']);
    }
  });

  test('historyFilterOf refuses each malformed field by name', () => {
    expect(
      historyFilterOf(
        query(`show=opened&who=${OTHER}&what=health&from=2025-03-09&to=2025-03-02&before=r12`),
      ),
    ).toEqual({
      show: 'opened',
      who: OTHER,
      what: 'health',
      // A span is read either way round.
      from: '2025-03-02',
      to: '2025-03-09',
      before: 'r12',
    });
    expect(historyFilterOf(query(''))).toEqual({ show: 'everything' });
    expect(refusal(() => historyFilterOf(query('show=all')))).toEqual(['show']);
    expect(refusal(() => historyFilterOf(query('who=nobody')))).toEqual(['who']);
    expect(refusal(() => historyFilterOf(query('about=1')))).toEqual(['about']);
    expect(refusal(() => historyFilterOf(query('what=Bad Key')))).toEqual(['what']);
    expect(refusal(() => historyFilterOf(query('from=2025-02-30')))).toEqual(['from']);
    expect(refusal(() => historyFilterOf(query('to=yesterday')))).toEqual(['to']);
    expect(refusal(() => historyFilterOf(query('before=12')))).toEqual(['before']);
    expect(refusal(() => historyFilterOf(query('before=c0')))).toEqual(['before']);
  });
});

/** A client that answers each statement by its text, with the rows given. */
function answering(answers: [match: string, rows: object[]][]): Queryable {
  return {
    query: (text: string) => {
      const found = answers.find(([match]) => text.includes(match));
      const rows = found?.[1] ?? [];
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
}

describe('the weeks and the curves drawn from the figures', () => {
  const MONDAY = Date.UTC(2025, 0, 6);
  const weekOf = (index: number): string =>
    new Date(MONDAY + index * 7 * 86_400_000).toISOString().slice(0, 10);

  test('filledWeeks puts 0 in the weeks between the first and the last', async () => {
    const client = answering([
      [
        'application_figures',
        [
          { dimension: 'week', bucket: weekOf(0), total: 3 },
          { dimension: 'week', bucket: weekOf(3), total: 1 },
        ],
      ],
    ]);
    const figures = await readApplicationFigures(client, undefined);
    expect(figures.weeks).toEqual([
      { key: weekOf(0), count: 3 },
      { key: weekOf(1), count: 0 },
      { key: weekOf(2), count: 0 },
      { key: weekOf(3), count: 1 },
    ]);
  });

  test('filledWeeks keeps the last 104 weeks', async () => {
    const client = answering([
      [
        'application_figures',
        [
          { dimension: 'week', bucket: weekOf(0), total: 5 },
          { dimension: 'week', bucket: weekOf(119), total: 2 },
        ],
      ],
    ]);
    const { weeks } = await readApplicationFigures(client, undefined);
    expect(MOST_WEEKS).toBe(104);
    expect(weeks).toHaveLength(104);
    expect(weeks[0]?.key).toBe(weekOf(16));
    expect(weeks.at(-1)).toEqual({ key: weekOf(119), count: 2 });
    expect(weeks.slice(0, -1).every((week) => week.count === 0)).toBe(true);
  });

  const season = (index: number): object => ({
    season: ids(100 + index),
    name: { en: `Season ${String(index)}` },
    state: 'thanks',
    starts_on: `20${String(10 + index)}-07-01`,
    status: 'submitted',
    total: 1,
  });

  test('the season curve is cumulative and drawn for the six latest seasons', async () => {
    const seasons = [1, 2, 3, 4, 5, 6, 7].map(season);
    const client = answering([
      ['season_figures', seasons],
      [
        'season_curve',
        [1, 7].flatMap((index) => [
          { season: ids(100 + index), week: 0, total: 2 },
          { season: ids(100 + index), week: 2, total: 3 },
        ]),
      ],
    ]);
    const compared = await readSeasonComparison(client);
    expect(CURVE_SEASONS).toBe(6);
    expect(compared).toHaveLength(7);
    // The latest start comes first; the seventh, the oldest, has no line.
    expect(compared[0]?.id).toBe(ids(107));
    expect(compared[0]?.curve).toEqual([2, 2, 5]);
    expect(compared.at(-1)?.id).toBe(ids(101));
    expect(compared.at(-1)?.curve).toEqual([]);
  });

  test('the season curve ends at week 52, later submissions counted in the last', async () => {
    const client = answering([
      ['season_figures', [season(1)]],
      [
        'season_curve',
        [
          { season: ids(101), week: 51, total: 1 },
          { season: ids(101), week: 60, total: 4 },
        ],
      ],
    ]);
    const [compared] = await readSeasonComparison(client);
    expect(compared?.curve).toHaveLength(52);
    expect(compared?.curve.at(-1)).toBe(5);
    expect(compared?.curve[50]).toBe(0);
  });
});

describe('who takes a report (takesReport, seesVisits)', () => {
  function actorOf(permission: string, scope: Assignment['scope']): Actor {
    return {
      person: STAFF,
      secondFactor: true,
      assignments: [
        {
          role: 'example',
          staff: true,
          scope,
          grants: [{ permission, conditions: [], reach: 'scope' }],
        },
      ],
    };
  }
  const ORG: Assignment['scope'] = { type: 'org' };
  const NONE: Actor = { person: STAFF, secondFactor: true, assignments: [] };

  test('the health report is system.manage held plain for the organisation', () => {
    expect(takesReport(actorOf('system.manage', ORG), 'health')).toBe(true);
    expect(takesReport(actorOf('system.manage', { type: 'season', id: SEASON }), 'health')).toBe(
      false,
    );
    expect(takesReport(actorOf('statistics.people', ORG), 'health')).toBe(false);
    expect(takesReport(NONE, 'health')).toBe(false);
  });

  test('the statistics report is statistics.people plain for the organisation or a season, never a region alone', () => {
    expect(takesReport(actorOf('statistics.people', ORG), 'statistics')).toBe(true);
    expect(
      takesReport(actorOf('statistics.people', { type: 'season', id: SEASON }), 'statistics'),
    ).toBe(true);
    expect(
      takesReport(actorOf('statistics.people', { type: 'region', id: REGION_ONE }), 'statistics'),
    ).toBe(false);
    expect(takesReport(actorOf('system.manage', ORG), 'statistics')).toBe(false);
  });

  test('visits are statistics.visits held plain for the organisation', () => {
    expect(seesVisits(actorOf('statistics.visits', ORG))).toBe(true);
    expect(seesVisits(actorOf('statistics.visits', { type: 'season', id: SEASON }))).toBe(false);
    expect(seesVisits(actorOf('statistics.people', ORG))).toBe(false);
  });
});

describe('setReportPref', () => {
  function recording(): { client: Queryable; statements: { text: string; values: unknown[] }[] } {
    const statements: { text: string; values: unknown[] }[] = [];
    const client = {
      query: (text: string, values: unknown[] = []) => {
        statements.push({ text, values });
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
    } as unknown as Queryable;
    return { client, statements };
  }

  test('accepts the cadences of each report', async () => {
    for (const cadence of ['daily', 'weekly', 'off']) {
      const { client } = recording();
      expect(await setReportPref(client, STAFF, { report: 'health', cadence })).toBe('health');
    }
    for (const cadence of ['weekly', 'off']) {
      const { client } = recording();
      expect(await setReportPref(client, STAFF, { report: 'statistics', cadence })).toBe(
        'statistics',
      );
    }
  });

  test('refuses a daily statistics report and any other cadence or report, writing nothing', async () => {
    const attempts: [string, string, string][] = [
      ['statistics', 'daily', 'cadence'],
      ['health', 'hourly', 'cadence'],
      ['health', '', 'cadence'],
      ['money', 'weekly', 'report'],
    ];
    for (const [report, cadence, field] of attempts) {
      const { client, statements } = recording();
      const error: unknown = await setReportPref(client, STAFF, { report, cadence }).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(ReportError);
      expect((error as ReportError).fields).toEqual([field]);
      expect(statements).toEqual([]);
    }
  });

  test('records report_pref.set with the field cadence', async () => {
    const { client, statements } = recording();
    await setReportPref(client, STAFF, { report: 'statistics', cadence: 'weekly' });
    const audit = statements.find((statement) =>
      statement.text.includes('insert into audit_event'),
    );
    expect(audit?.values).toEqual(['report_pref.set', 'report_pref', 'statistics', ['cadence']]);
  });
});
