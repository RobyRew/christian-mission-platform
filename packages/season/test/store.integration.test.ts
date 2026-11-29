/**
 * Acceptance tests 6, 7 and 8 of docs/slices/P1-01.md, part 1: creating and updating a season through the
 * store, as `app_rw` inside a context made for `seasons.manage`, and the rules the `season` table holds for
 * every role (0016_season.sql). Starting rows and people are written through the superuser. The removal of
 * a cost (the lead's ruling 13) runs against a seeded database of its own.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_REGIONS, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { SeasonError } from '../src/errors.ts';
import { createSeason, getSeason, removeCost, updateSeason } from '../src/store.ts';
import { organisationManager, SEASON_ADVANCE } from './support/contexts.ts';

type Input = Parameters<typeof createSeason>[1];

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

let database: MigratedDatabase;
let person: string;
/** Calendar days counted from the database's own day, as text: a day is never a JS Date (L2). */
const day: Record<'opens' | 'closes' | 'training' | 'starts' | 'ends' | 'evaluation', string> = {
  opens: '',
  closes: '',
  training: '',
  starts: '',
  ends: '',
  evaluation: '',
};
let slugCount = 0;

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    person = await insertPerson(client);
    day.opens = await dayFrom(client, 200);
    day.closes = await dayFrom(client, 260);
    day.training = await dayFrom(client, 280);
    day.starts = await dayFrom(client, 300);
    day.ends = await dayFrom(client, 310);
    day.evaluation = await dayFrom(client, 320);
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

function nextSlug(): string {
  slugCount += 1;
  return `example-season-${String(slugCount)}`;
}

function rowOf<R>(rows: R[]): R {
  const [row] = rows;
  if (row === undefined) throw new Error('no row');
  return row;
}

async function insertPerson(client: Client): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, source) values ('Ana', 'Example', 'staff') returning id`,
  );
  return rowOf(result.rows).id;
}

async function dayFrom(client: Client, offset: number): Promise<string> {
  const result = await client.query<{ day: string }>(
    `select (current_date + $1::int)::text as day`,
    [offset],
  );
  return rowOf(result.rows).day;
}

/** A full input of the season form, every date present and in order. */
function inputOf(slug: string): Input {
  return {
    slug,
    name: { en: 'Example Season' },
    kind: 'mission',
    timeZone: 'Europe/Chisinau',
    registrationOpensOn: day.opens,
    registrationClosesOn: day.closes,
    trainingDay: day.training,
    startsOn: day.starts,
    endsOn: day.ends,
    evaluationDay: day.evaluation,
    startHour: '09:30',
    trainingVenue: 'Example Hall',
    trainingAddress: '1 Example Street',
    trainingHour: '18:00',
  };
}

/** Runs `work` on a connection of `url` inside `context`, in a transaction that commits. */
function inContext<T>(
  url: string,
  context: Context,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return withClient(url, (client) => withContext(client, context, work));
}

function asManager<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return inContext(database.urls.app, organisationManager(person), work);
}

async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error('the work was not refused');
}

/** The code and fields of the store's refusal of `work`; throws when the refusal is not a SeasonError. */
async function storeRefusalOf(
  work: Promise<unknown>,
): Promise<{ code: string; fields: string[] | undefined }> {
  const error = await rejectionOf(work);
  if (!(error instanceof SeasonError)) throw new Error('the refusal is not a SeasonError');
  return { code: error.code, fields: error.fields };
}

interface Refusal {
  code: string;
  constraint: string;
}

/** The SQLSTATE and constraint of the statement `work` sends; throws when nothing is refused. */
async function refusalOf(work: Promise<unknown>): Promise<Refusal> {
  const error = await rejectionOf(work);
  const fields = error as { code?: unknown; constraint?: unknown };
  return {
    code: typeof fields.code === 'string' ? fields.code : 'no-code',
    constraint: typeof fields.constraint === 'string' ? fields.constraint : '',
  };
}

async function seasonCount(slug: string): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ count: number }>(
      `select count(*)::int as count from season where slug = $1`,
      [slug],
    );
    return rowOf(result.rows).count;
  });
}

interface SeasonRow {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: string;
  featured: boolean;
  version: number;
}

async function seasonRow(id: string): Promise<SeasonRow> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<SeasonRow>(
      `select id, slug, name, state, featured, version from season where id = $1`,
      [id],
    );
    return rowOf(result.rows);
  });
}

interface AuditRow {
  action: string;
  entity_id: string | null;
  fields: string[];
  actor_person: string | null;
  actor_system: string | null;
}

async function auditOf(id: string): Promise<AuditRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AuditRow>(
      `select action, entity_id, fields, actor_person, actor_system
         from audit_event where entity_id = $1 order by id`,
      [id],
    );
    return result.rows;
  });
}

/**
 * A season written by the superuser in `state`, with every date and `featured` as given. Offsets count days
 * from the database's day; null leaves the date out.
 */
async function insertSeason(options: {
  state: string;
  featured?: boolean;
  opens?: number | null;
  closes?: number | null;
  starts?: number | null;
  ends?: number | null;
}): Promise<string> {
  const slug = nextSlug();
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into season (slug, name, kind, time_zone, state, featured,
                           registration_opens_on, registration_closes_on, starts_on, ends_on)
       values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Chisinau', $2, $3,
               current_date + $4::int, current_date + $5::int, current_date + $6::int,
               current_date + $7::int)
       returning id`,
      [
        slug,
        options.state,
        options.featured ?? false,
        options.opens === undefined ? 200 : options.opens,
        options.closes === undefined ? 260 : options.closes,
        options.starts === undefined ? 300 : options.starts,
        options.ends === undefined ? 310 : options.ends,
      ],
    );
    return rowOf(result.rows).id;
  });
}

/** Inserts a season straight into the table as the superuser; the statement is what a test expects refused. */
function insertRaw(options: {
  state: string;
  featured: boolean;
  opens: number | null;
  closes: number | null;
  starts: number | null;
  ends: number | null;
}): Promise<unknown> {
  return withClient(database.urls.admin, (client) =>
    client.query(
      `insert into season (slug, name, kind, time_zone, state, featured,
                           registration_opens_on, registration_closes_on, starts_on, ends_on)
       values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Chisinau', $2, $3,
               current_date + $4::int, current_date + $5::int, current_date + $6::int,
               current_date + $7::int)`,
      [
        nextSlug(),
        options.state,
        options.featured,
        options.opens,
        options.closes,
        options.starts,
        options.ends,
      ],
    ),
  );
}

// ---------------------------------------------------------------------------------------------------------
// 6. createSeason
// ---------------------------------------------------------------------------------------------------------

describe('6. createSeason', () => {
  test('6: writes a draft that is not featured, with the dates and hours as given', async () => {
    const input = inputOf(nextSlug());
    const season = await asManager((client) => createSeason(client, input));
    expect(season.state).toBe('draft');
    expect(season.featured).toBe(false);
    expect(season.version).toBe(1);
    expect(season.autoAdvance).toBe(true);
    expect(season.slug).toBe(input.slug);
    expect(season.timeZone).toBe('Europe/Chisinau');
    expect(season.registrationOpensOn).toBe(day.opens);
    expect(season.registrationClosesOn).toBe(day.closes);
    expect(season.startsOn).toBe(day.starts);
    expect(season.endsOn).toBe(day.ends);
    expect(season.startHour).toBe('09:30');
    expect(season.trainingHour).toBe('18:00');

    const row = await seasonRow(season.id);
    expect(row.state).toBe('draft');
    expect(row.featured).toBe(false);
    const read = await asManager((client) => getSeason(client, season.id));
    expect(read?.id).toBe(season.id);
  });

  test('6: app_rw cannot insert state', async () => {
    const slug = nextSlug();
    const refusal = await refusalOf(
      withClient(database.urls.app, (client) =>
        client.query(
          `insert into season (slug, name, kind, time_zone, state)
           values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Chisinau', 'draft')`,
          [slug],
        ),
      ),
    );
    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await seasonCount(slug)).toBe(0);
  });

  test('6: app_rw cannot insert featured', async () => {
    const slug = nextSlug();
    const refusal = await refusalOf(
      withClient(database.urls.app, (client) =>
        client.query(
          `insert into season (slug, name, kind, time_zone, featured)
           values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Chisinau', false)`,
          [slug],
        ),
      ),
    );
    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await seasonCount(slug)).toBe(0);
  });

  test('6: a second season with the same slug is invalid, naming slug, and not written', async () => {
    const slug = nextSlug();
    await asManager((client) => createSeason(client, inputOf(slug)));
    const refusal = await storeRefusalOf(
      asManager((client) => createSeason(client, inputOf(slug))),
    );
    expect(refusal).toEqual({ code: 'invalid', fields: ['slug'] });
    expect(await seasonCount(slug)).toBe(1);
  });

  test('6: a slug out of form is invalid, naming slug', async () => {
    const slug = 'Not A Slug!';
    const refusal = await storeRefusalOf(
      asManager((client) => createSeason(client, inputOf(slug))),
    );
    expect(refusal).toEqual({ code: 'invalid', fields: ['slug'] });
    expect(await seasonCount(slug)).toBe(0);
  });

  test('6: an unknown time zone (Mars/Base) is invalid, naming time_zone', async () => {
    const slug = nextSlug();
    const refusal = await storeRefusalOf(
      asManager((client) => createSeason(client, { ...inputOf(slug), timeZone: 'Mars/Base' })),
    );
    expect(refusal).toEqual({ code: 'invalid', fields: ['time_zone'] });
    expect(await seasonCount(slug)).toBe(0);
  });

  test('6: registration_closes_on on starts_on is invalid, naming registration_closes_on, and not written', async () => {
    const slug = nextSlug();
    const refusal = await storeRefusalOf(
      asManager((client) =>
        createSeason(client, { ...inputOf(slug), registrationClosesOn: day.starts }),
      ),
    );
    expect(refusal).toEqual({ code: 'invalid', fields: ['registration_closes_on'] });
    expect(await seasonCount(slug)).toBe(0);
  });

  test('6: registration_closes_on after starts_on is invalid, naming registration_closes_on, and not written', async () => {
    const slug = nextSlug();
    const refusal = await storeRefusalOf(
      asManager((client) =>
        createSeason(client, { ...inputOf(slug), registrationClosesOn: day.ends }),
      ),
    );
    expect(refusal).toEqual({ code: 'invalid', fields: ['registration_closes_on'] });
    expect(await seasonCount(slug)).toBe(0);
  });

  test('6: a kind other than mission is invalid, naming kind', async () => {
    const slug = nextSlug();
    const input = { ...inputOf(slug), kind: 'event' } as unknown as Input;
    const refusal = await storeRefusalOf(asManager((client) => createSeason(client, input)));
    expect(refusal).toEqual({ code: 'invalid', fields: ['kind'] });
    expect(await seasonCount(slug)).toBe(0);
  });

  test.each(['0000-01-01', '1899-12-31'])(
    '6: a starts_on of %s, before the year 1900, is invalid, naming starts_on, and not written',
    async (startsOn) => {
      const slug = nextSlug();
      const input: Input = {
        ...inputOf(slug),
        registrationOpensOn: null,
        registrationClosesOn: null,
        trainingDay: null,
        startsOn,
        endsOn: null,
        evaluationDay: null,
      };
      const refusal = await storeRefusalOf(asManager((client) => createSeason(client, input)));
      expect(refusal).toEqual({ code: 'invalid', fields: ['starts_on'] });
      expect(await seasonCount(slug)).toBe(0);
    },
  );

  test('6: a starts_on in the year 1900 is written (the control)', async () => {
    const input: Input = {
      ...inputOf(nextSlug()),
      registrationOpensOn: null,
      registrationClosesOn: null,
      trainingDay: null,
      startsOn: '1900-01-01',
      endsOn: null,
      evaluationDay: null,
    };
    const season = await asManager((client) => createSeason(client, input));
    expect(season.startsOn).toBe('1900-01-01');
  });

  describe('6: the database refuses what the store refuses first (raw SQL as app_rw)', () => {
    test("6: an update to time_zone 'Mars/Base' is refused by season_guard", async () => {
      const id = await insertSeason({ state: 'draft' });
      const before = await seasonRow(id);
      const refusal = await refusalOf(
        asManager((client) =>
          client.query(
            `update season set time_zone = 'Mars/Base', version = version + 1 where id = $1`,
            [id],
          ),
        ),
      );
      expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_guard' });
      expect((await seasonRow(id)).version).toBe(before.version);
    });

    test('6: registration_closes_on equal to starts_on is refused by season_closes_before_start', async () => {
      const id = await insertSeason({ state: 'draft' });
      const before = await seasonRow(id);
      const refusal = await refusalOf(
        asManager((client) =>
          client.query(
            `update season set registration_closes_on = starts_on, version = version + 1
              where id = $1`,
            [id],
          ),
        ),
      );
      expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_closes_before_start' });
      expect((await seasonRow(id)).version).toBe(before.version);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// 7. updateSeason
// ---------------------------------------------------------------------------------------------------------

describe('7. updateSeason', () => {
  const renamed = 'Example Season Renamed';

  test('7: a stale expected is stale and changes nothing', async () => {
    const input = inputOf(nextSlug());
    const season = await asManager((client) => createSeason(client, input));
    const auditBefore = await auditOf(season.id);

    const error = await rejectionOf(
      asManager((client) =>
        updateSeason(client, {
          id: season.id,
          input: { ...input, name: { en: renamed } },
          expected: season.version + 1,
        }),
      ),
    );
    expect(error).toBeInstanceOf(SeasonError);
    expect(error).toMatchObject({ code: 'stale' });

    const row = await seasonRow(season.id);
    expect(row.version).toBe(season.version);
    expect(row.name).toEqual({ en: 'Example Season' });
    expect(await auditOf(season.id)).toHaveLength(auditBefore.length);
  });

  test('7: a right expected raises version and writes one audit entry naming the fields and no value', async () => {
    const input = inputOf(nextSlug());
    const season = await asManager((client) => createSeason(client, input));
    const auditBefore = await auditOf(season.id);

    const updated = await asManager((client) =>
      updateSeason(client, {
        id: season.id,
        input: { ...input, name: { en: renamed } },
        expected: season.version,
      }),
    );
    expect(updated.version).toBe(season.version + 1);
    expect(updated.name).toEqual({ en: renamed });

    const row = await seasonRow(season.id);
    expect(row.version).toBe(season.version + 1);
    expect(row.name).toEqual({ en: renamed });

    const audit = await auditOf(season.id);
    expect(audit).toHaveLength(auditBefore.length + 1);
    const entry = audit.at(-1);
    expect(entry?.action).toBe('season.update');
    expect(entry?.actor_person).toBe(person);
    expect(entry?.fields).toEqual(['name']);
    expect(JSON.stringify(entry)).not.toContain(renamed);
  });

  test('7: the store refuses a slug change once the season has left draft (invalid, slug)', async () => {
    const id = await insertSeason({ state: 'announced' });
    const before = await seasonRow(id);
    const error = await rejectionOf(
      asManager((client) =>
        updateSeason(client, {
          id,
          input: { ...inputOf(nextSlug()) },
          expected: before.version,
        }),
      ),
    );
    expect(error).toBeInstanceOf(SeasonError);
    expect(error).toMatchObject({ code: 'invalid' });
    expect((error as SeasonError).fields).toContain('slug');
    const after = await seasonRow(id);
    expect(after.slug).toBe(before.slug);
    expect(after.version).toBe(before.version);
  });

  test('7: a slug change on a draft passes the trigger as app_rw (the control)', async () => {
    const id = await insertSeason({ state: 'draft' });
    const slug = nextSlug();
    await asManager((client) =>
      client.query(`update season set slug = $2, version = version + 1 where id = $1`, [id, slug]),
    );
    expect((await seasonRow(id)).slug).toBe(slug);
  });

  describe('7: a slug change after draft is refused by the trigger for every role', () => {
    let id: string;
    let slugBefore: string;

    beforeAll(async () => {
      id = await insertSeason({ state: 'announced' });
      slugBefore = (await seasonRow(id)).slug;
    });

    const changeSlug = (client: Client): Promise<unknown> =>
      client.query(`update season set slug = $2, version = version + 1 where id = $1`, [
        id,
        nextSlug(),
      ]);

    test.each([
      ['app_rw', 'app'],
      ['the owner', 'migrator'],
      ['the superuser', 'admin'],
    ] as const)('7: %s, under seasons.manage for the organisation', async (_name, role) => {
      const refusal = await refusalOf(
        inContext(database.urls[role], organisationManager(person), changeSlug),
      );
      expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_guard' });
      expect((await seasonRow(id)).slug).toBe(slugBefore);
    });

    test('7: worker_rw, under season-advance', async () => {
      const refusal = await refusalOf(inContext(database.urls.worker, SEASON_ADVANCE, changeSlug));
      expect([INSUFFICIENT_PRIVILEGE, CHECK_VIOLATION]).toContain(refusal.code);
      expect((await seasonRow(id)).slug).toBe(slugBefore);
    });

    test.each([
      ['web_ro', 'web'],
      ['the backup role', 'backup'],
    ] as const)('7: %s', async (_name, role) => {
      const refusal = await refusalOf(withClient(database.urls[role], changeSlug));
      expect([INSUFFICIENT_PRIVILEGE, CHECK_VIOLATION]).toContain(refusal.code);
      expect((await seasonRow(id)).slug).toBe(slugBefore);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// 8. The table's rules
// ---------------------------------------------------------------------------------------------------------

describe('8. the season table', () => {
  const all = { opens: 200, closes: 260, starts: 300, ends: 310 };

  test('8: an announced season with every date is written (the control)', async () => {
    const id = await insertSeason({ state: 'announced' });
    expect((await seasonRow(id)).state).toBe('announced');
  });

  test('8: refuses announced without starts_on', async () => {
    const refusal = await refusalOf(
      insertRaw({ ...all, state: 'announced', featured: false, starts: null }),
    );
    expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_public_dates' });
  });

  test('8: refuses registration_open without registration_closes_on', async () => {
    const refusal = await refusalOf(
      insertRaw({ ...all, state: 'registration_open', featured: false, closes: null }),
    );
    expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_registration_dates' });
  });

  test('8: refuses a featured draft, inserted', async () => {
    const refusal = await refusalOf(insertRaw({ ...all, state: 'draft', featured: true }));
    expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_featured_public' });
  });

  test('8: refuses a featured draft, by an update of app_rw under seasons.manage for the organisation', async () => {
    const id = await insertSeason({ state: 'draft' });
    const refusal = await refusalOf(
      asManager((client) =>
        client.query(`update season set featured = true, version = version + 1 where id = $1`, [
          id,
        ]),
      ),
    );
    expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_featured_public' });
    expect((await seasonRow(id)).featured).toBe(false);
  });

  test('8: refuses a featured archived season', async () => {
    const refusal = await refusalOf(insertRaw({ ...all, state: 'archived', featured: true }));
    expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_featured_public' });
  });

  test('8: refuses two featured seasons', async () => {
    // Unfeatures whatever an earlier test left featured, so that the first insert below is the one.
    await asManager((client) =>
      client.query(`update season set featured = false, version = version + 1 where featured`),
    );
    const first = await insertSeason({ state: 'announced', featured: true });
    expect((await seasonRow(first)).featured).toBe(true);
    const refusal = await refusalOf(insertRaw({ ...all, state: 'thanks', featured: true }));
    expect(refusal).toEqual({ code: UNIQUE_VIOLATION, constraint: 'season_one_featured' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// removeCost (the lead's ruling 13), on the seed
// ---------------------------------------------------------------------------------------------------------

describe('removeCost names the columns the removed row held', () => {
  let seeded: MigratedDatabase;
  const ana = SEED_PEOPLE.find((row) => row.givenName === 'Ana')?.id ?? '';
  const east = SEED_REGIONS.find((row) => row.key === 'east')?.id ?? '';
  const season = SEED_SEASONS[0]?.id ?? '';

  beforeAll(async () => {
    seeded = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: seeded.urls.admin });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await seeded.drop();
  }, LONG_TIMEOUT);

  test("13: removing the seed's note-only cost in the East records note alone", async () => {
    const version = await withClient(seeded.urls.admin, async (client) => {
      const cost = await client.query<{ amount_minor: string | null; currency: string | null }>(
        `select amount_minor::text as amount_minor, currency from season_cost
          where season_id = $1 and region_id = $2`,
        [season, east],
      );
      // The seed's East cost is a note without an amount: the case this test reads.
      expect(cost.rows).toEqual([{ amount_minor: null, currency: null }]);
      const row = await client.query<{ version: number }>(
        `select version from season where id = $1`,
        [season],
      );
      return rowOf(row.rows).version;
    });

    const saved = await inContext(seeded.urls.app, organisationManager(ana), (client) =>
      removeCost(client, { season, region: 'east', expected: version }),
    );
    expect(saved.version).toBe(version + 1);

    const entries = await withClient(seeded.urls.admin, async (client) => {
      const result = await client.query<{ action: string; fields: string[] }>(
        `select action, fields from audit_event where entity_id = $1 and action = 'season_cost.remove'`,
        [season],
      );
      return result.rows;
    });
    expect(entries).toEqual([{ action: 'season_cost.remove', fields: ['note'] }]);
  });

  test('13: removing a cost that is not there records no field', async () => {
    const version = await withClient(seeded.urls.admin, async (client) => {
      const row = await client.query<{ version: number }>(
        `select version from season where id = $1`,
        [season],
      );
      return rowOf(row.rows).version;
    });
    await inContext(seeded.urls.app, organisationManager(ana), (client) =>
      removeCost(client, { season, region: 'east', expected: version }),
    );
    const entries = await withClient(seeded.urls.admin, async (client) => {
      const result = await client.query<{ fields: string[] }>(
        `select fields from audit_event where entity_id = $1 and action = 'season_cost.remove'
          order by id`,
        [season],
      );
      return result.rows.map((row) => row.fields);
    });
    expect(entries).toEqual([['note'], []]);
  });
});
