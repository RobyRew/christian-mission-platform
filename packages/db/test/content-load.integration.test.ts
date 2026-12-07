/**
 * Acceptance test 12 of docs/slices/P1-15.md, part 1 (migration 0025): the map of old addresses and the
 * content tool's ledger carry their class and their checks; `web_ro` reads the map through `redirect_public`
 * and neither table; `app_rw` writes `region` and `country_region` by the columns of the grant and no other;
 * and the region guard refuses a write of either table without `seasons.manage` held for the organisation.
 * Written from the contract alone, on a seeded database of its own.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { TABLE_CLASSES } from '../src/classes.ts';
import { type Client, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { SEED_PEOPLE, SEED_REGIONS, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;

/** PostgreSQL's codes: a check that fails, and a privilege that is missing. */
const CHECK_FAILED = '23514';
const NOT_PERMITTED = '42501';

let database: MigratedDatabase;
let ana: string;
let sam: string;
let east: string;
let west: string;
let season: string;
let digestCount = 0;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

function seededRegion(key: string): string {
  const found = SEED_REGIONS.find((each) => each.key === key);
  if (found === undefined) throw new Error(`The seed has no region ${key}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  ana = seeded('Ana');
  sam = seeded('Sam');
  east = seededRegion('east');
  west = seededRegion('west');
  season = SEED_SEASONS[0]?.id ?? '';
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** A context made for `seasons.manage` held for the organisation (a System Admin). */
function organisationManager(person: string): Context {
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

/** A context made for `seasons.manage` held in one season only (a Coordinator). */
function seasonManager(person: string, seasons: readonly string[]): Context {
  return {
    actor: {
      person,
      purpose: 'seasons.manage',
      permissions: [],
      regions: [],
      seasons,
      teams: [],
    },
  };
}

/** A context made for `content.manage` held for the organisation, which is not `seasons.manage`. */
function contentManager(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'content.manage',
      permissions: ['content.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

async function asAdmin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function asApp<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, work);
}

async function asAppIn<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

async function asWeb<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.web, work);
}

/** The SQLSTATE a piece of work is refused with; throws when it is not refused. */
async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
      return error.code;
    }
    throw error;
  }
  throw new Error('the work was not refused');
}

/** A digest of the form the ledger keeps, different on each call. */
function newDigest(): string {
  digestCount += 1;
  return digestCount.toString(16).padStart(64, '0');
}

async function regionRow(key: string): Promise<{ id: string; name: unknown; position: number }> {
  const found = await asAdmin(async (client) => {
    const result = await client.query<{ id: string; name: unknown; position: number }>(
      'select id, name, position from region where key = $1',
      [key],
    );
    return result.rows[0];
  });
  if (found === undefined) throw new Error(`no region ${key}`);
  return found;
}

async function regionOfCountry(country: string): Promise<string | null> {
  return asAdmin(async (client) => {
    const result = await client.query<{ region_id: string }>(
      'select region_id from country_region where country = $1',
      [country],
    );
    return result.rows[0]?.region_id ?? null;
  });
}

describe('acceptance 12: the classes of the new tables', () => {
  test('records redirect and content_load as C1, with no row security in the database', async () => {
    expect(TABLE_CLASSES['redirect']).toBe('C1');
    expect(TABLE_CLASSES['content_load']).toBe('C1');

    const tables = await asAdmin(async (client) => {
      const result = await client.query<{ name: string; enabled: boolean; forced: boolean }>(
        `select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relname in ('redirect', 'content_load')
          order by c.relname`,
      );
      return result.rows;
    });
    expect(tables).toEqual([
      { name: 'content_load', enabled: false, forced: false },
      { name: 'redirect', enabled: false, forced: false },
    ]);
  });

  test('gives redirect_public as a view with a security barrier over source and target only', async () => {
    const view = await asAdmin(async (client) => {
      const result = await client.query<{ kind: string; options: string[] | null }>(
        `select c.relkind as kind, c.reloptions as options
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relname = 'redirect_public'`,
      );
      return result.rows[0];
    });
    expect(view?.kind).toBe('v');
    expect(view?.options).toContain('security_barrier=true');

    const columns = await asAdmin(async (client) => {
      const result = await client.query<{ name: string }>(
        `select column_name as name from information_schema.columns
          where table_schema = 'public' and table_name = 'redirect_public' order by ordinal_position`,
      );
      return result.rows.map((row) => row.name);
    });
    expect(columns).toEqual(['source', 'target']);
  });
});

describe('acceptance 12: the checks of redirect, written as app_rw', () => {
  async function insertRedirect(source: string, target: string): Promise<void> {
    await asApp((client) =>
      client.query('insert into redirect (source, target) values ($1, $2)', [source, target]),
    );
  }

  test('takes a path, the root, the root with page_id or p, and a target with a query', async () => {
    await insertRedirect('/old-page-for-checks', '/about');
    await insertRedirect('/', '/');
    await insertRedirect('/?page_id=4021', '/mission');
    await insertRedirect('/?p=4022', '/resources?season=mission-2024&kind=lesson');
    await insertRedirect('/ro/pagina-veche', '/about?lang=ro');
    // Ruling 12: the three names of a target's query, together.
    await insertRedirect('/old-three-names', '/about?lang=ro&season=mission-2024&kind=lesson');

    const stored = await asAdmin(async (client) => {
      const result = await client.query<{ source: string; target: string }>(
        `select source, target from redirect
          where source in ('/old-page-for-checks', '/', '/?page_id=4021', '/?p=4022', '/ro/pagina-veche',
                           '/old-three-names')
          order by source`,
      );
      return result.rows;
    });
    expect(stored).toEqual([
      { source: '/', target: '/' },
      { source: '/?p=4022', target: '/resources?season=mission-2024&kind=lesson' },
      { source: '/?page_id=4021', target: '/mission' },
      { source: '/old-page-for-checks', target: '/about' },
      { source: '/old-three-names', target: '/about?lang=ro&season=mission-2024&kind=lesson' },
      { source: '/ro/pagina-veche', target: '/about?lang=ro' },
    ]);
  });

  test.each([
    ['in capitals', '/Old-Capitals'],
    ['with a trailing slash', '/old-trailing/'],
    ['with another query parameter', '/?utm_source=example'],
    ['with page_id on a path other than the root', '/old-page?page_id=12'],
    // The short link's form is anchored at the start: on a path ending in `/` it would match at the end.
    ['with page_id after a path that ends in a slash', '/old-page/?page_id=12'],
    ['with page_id that is not digits', '/?page_id=x'],
    // Ruling 12: the forms `redirectSource` never gives, which no request could match.
    ['with page_id written with a leading zero', '/?page_id=012'],
    ['with p written with a leading zero', '/?p=07'],
    ['in NFD', '/cafe\u0301'],
    ['without a leading slash', 'old-no-slash'],
    ['with a control character', '/old\tpage'],
    ['empty', ''],
    ['of 501 characters', `/${'a'.repeat(500)}`],
  ])('refuses a source %s', async (_name, source) => {
    expect(await codeOf(insertRedirect(source, '/about'))).toBe(CHECK_FAILED);
  });

  test('takes in NFC the source it refuses in NFD', async () => {
    await insertRedirect('/caf\u00e9', '/about');
    const count = await asAdmin(async (client) => {
      const result = await client.query<{ count: number }>(
        'select count(*)::int as count from redirect where source = $1',
        ['/caf\u00e9'],
      );
      return result.rows[0]?.count;
    });
    expect(count).toBe(1);
  });

  test('takes a source of 500 characters, the longest the check allows', async () => {
    const source = `/${'b'.repeat(499)}`;
    await insertRedirect(source, '/about');
    const count = await asAdmin(async (client) => {
      const result = await client.query<{ count: number }>(
        'select count(*)::int as count from redirect where source = $1',
        [source],
      );
      return result.rows[0]?.count;
    });
    expect(count).toBe(1);
  });

  test.each([
    ['starting //', '//host.example.org/'],
    ['with a scheme', 'https://example.org/'],
    ['with a backslash', '/\\host'],
    ['in capitals', '/About'],
    ['with a space', '/a b'],
    ['with a slash in its query', '/about?next=/x'],
    // Ruling 12: a query name outside lang, season and kind.
    ['with a query name outside lang, season and kind', '/about?next=x'],
    // Ruling 28: the pattern of a path takes these two; only the clause against `//` refuses them.
    ['starting // with a path after a bare host', '//host/'],
    ['starting // with a bare host', '//evil-host'],
    ['without a leading slash', 'about'],
  ])('refuses a target %s', async (_name, target) => {
    digestCount += 1;
    expect(await codeOf(insertRedirect(`/target-check-${String(digestCount)}`, target))).toBe(
      CHECK_FAILED,
    );
  });
});

describe('acceptance 12: the checks of content_load, written as app_rw', () => {
  async function insertItem(row: {
    item: string;
    entity: string;
    entityId: string;
    digest: string;
  }): Promise<void> {
    await asApp((client) =>
      client.query(
        'insert into content_load (item, entity, entity_id, digest) values ($1, $2, $3, $4)',
        [row.item, row.entity, row.entityId, row.digest],
      ),
    );
  }

  test('takes an item of each section with its entity', async () => {
    const rows = [
      { item: 'regions:north-check', entity: 'region', entityId: east },
      { item: 'seasons:mission-2024', entity: 'season', entityId: season },
      { item: 'pages:about', entity: 'page', entityId: 'about' },
      { item: 'resources:songbook', entity: 'resource', entityId: east },
      { item: 'contactRoutes:director', entity: 'contact_route', entityId: 'director' },
      { item: 'redirects:old-about', entity: 'redirect', entityId: '/old-about' },
    ];
    for (const row of rows) await insertItem({ ...row, digest: newDigest() });

    const stored = await asAdmin(async (client) => {
      const result = await client.query<{ item: string; entity: string; loaded: boolean }>(
        `select item, entity, loaded_at is not null as loaded from content_load
          where item = any ($1::text[]) order by item`,
        [rows.map((row) => row.item)],
      );
      return result.rows;
    });
    expect(stored).toEqual(
      rows
        .map((row) => ({ item: row.item, entity: row.entity, loaded: true }))
        .sort((one, other) => (one.item < other.item ? -1 : 1)),
    );
  });

  test.each([
    ['an item of another section', { item: 'people:someone' }],
    ['an item without a key', { item: 'pages:' }],
    ['an item whose key starts with a hyphen', { item: 'pages:-about' }],
    ['an item whose key holds a capital', { item: 'pages:About' }],
    ['an entity outside the list', { entity: 'person' }],
    ['an empty entity id', { entityId: '' }],
    ['an entity id of 501 characters', { entityId: 'x'.repeat(501) }],
    ['a digest of 63 characters', { digest: 'a'.repeat(63) }],
    ['a digest in capitals', { digest: 'A'.repeat(64) }],
  ])('refuses %s', async (_name, change) => {
    digestCount += 1;
    const row = {
      item: `pages:refused-${String(digestCount)}`,
      entity: 'page',
      entityId: 'about',
      digest: newDigest(),
      ...change,
    };
    expect(await codeOf(insertItem(row))).toBe(CHECK_FAILED);
  });
});

describe('acceptance 12: what web_ro reads', () => {
  test('reads the map through redirect_public', async () => {
    const map = await asWeb(async (client) => {
      const result = await client.query<{ source: string; target: string }>(
        `select source, target from redirect_public where source = '/old-about-us'`,
      );
      return result.rows;
    });
    expect(map).toEqual([{ source: '/old-about-us', target: '/about' }]);
  });

  test('reads neither redirect nor content_load', async () => {
    expect(await codeOf(asWeb((client) => client.query('select source from redirect')))).toBe(
      NOT_PERMITTED,
    );
    expect(await codeOf(asWeb((client) => client.query('select item from content_load')))).toBe(
      NOT_PERMITTED,
    );
  });

  test('writes nothing through the view', async () => {
    expect(
      await codeOf(
        asWeb((client) =>
          client.query(`insert into redirect_public (source, target) values ('/web-ro', '/')`),
        ),
      ),
    ).toBe(NOT_PERMITTED);
  });
});

describe('acceptance 12: what app_rw does with redirect and content_load', () => {
  test('changes the target of a redirect, not its source, and deletes one', async () => {
    await asApp((client) =>
      client.query(`insert into redirect (source, target) values ('/app-rw-redirect', '/about')`),
    );
    await asApp((client) =>
      client.query(`update redirect set target = '/contact' where source = '/app-rw-redirect'`),
    );
    expect(
      await codeOf(
        asApp((client) =>
          client.query(
            `update redirect set source = '/app-rw-moved' where source = '/app-rw-redirect'`,
          ),
        ),
      ),
    ).toBe(NOT_PERMITTED);
    const target = await asApp(async (client) => {
      const result = await client.query<{ target: string }>(
        `select target from redirect where source = '/app-rw-redirect'`,
      );
      return result.rows[0]?.target;
    });
    expect(target).toBe('/contact');

    await asApp((client) => client.query(`delete from redirect where source = '/app-rw-redirect'`));
    const left = await asAdmin(async (client) => {
      const result = await client.query<{ count: number }>(
        `select count(*)::int as count from redirect where source = '/app-rw-redirect'`,
      );
      return result.rows[0]?.count;
    });
    expect(left).toBe(0);
  });

  test('changes the entity id, digest and time of a ledger row, not its item or entity, and deletes none', async () => {
    const first = newDigest();
    const second = newDigest();
    await asApp((client) =>
      client.query(
        `insert into content_load (item, entity, entity_id, digest) values ('pages:mission', 'page', 'mission', $1)`,
        [first],
      ),
    );
    await asApp((client) =>
      client.query(
        `update content_load set entity_id = 'mission', digest = $1, loaded_at = now() where item = 'pages:mission'`,
        [second],
      ),
    );
    expect(
      await codeOf(
        asApp((client) =>
          client.query(`update content_load set item = 'pages:rules' where item = 'pages:mission'`),
        ),
      ),
    ).toBe(NOT_PERMITTED);
    expect(
      await codeOf(
        asApp((client) =>
          client.query(`update content_load set entity = 'season' where item = 'pages:mission'`),
        ),
      ),
    ).toBe(NOT_PERMITTED);
    expect(
      await codeOf(
        asApp((client) => client.query(`delete from content_load where item = 'pages:mission'`)),
      ),
    ).toBe(NOT_PERMITTED);

    const row = await asAdmin(async (client) => {
      const result = await client.query<{ item: string; entity: string; digest: string }>(
        `select item, entity, digest from content_load where item = 'pages:mission'`,
      );
      return result.rows;
    });
    expect(row).toEqual([{ item: 'pages:mission', entity: 'page', digest: second }]);
  });

  test('is the only service that reads the ledger: worker_rw reads neither table', async () => {
    const worker = (text: string) =>
      withClient(database.urls.worker, (client) => client.query(text));
    expect(await codeOf(worker('select item from content_load'))).toBe(NOT_PERMITTED);
    expect(await codeOf(worker('select source from redirect'))).toBe(NOT_PERMITTED);
  });
});

describe('acceptance 12: app_rw writes region by the columns of the grant', () => {
  const manager = (): Context => organisationManager(ana);

  test('inserts a region by key, name and position, and changes its name and position', async () => {
    await asAppIn(manager(), (client) =>
      client.query(`insert into region (key, name, position) values ('grant-north', $1, 7)`, [
        { en: 'North', ro: 'Nord', es: 'Norte' },
      ]),
    );
    await asAppIn(manager(), (client) =>
      client.query(`update region set name = $1, position = 8 where key = 'grant-north'`, [
        { en: 'Far North', ro: 'Nordul îndepărtat', es: 'Extremo norte' },
      ]),
    );
    const row = await regionRow('grant-north');
    expect(row.position).toBe(8);
    expect(row.name).toEqual({ en: 'Far North', ro: 'Nordul îndepărtat', es: 'Extremo norte' });
  });

  test('refuses an insert that names a column out of the grant', async () => {
    expect(
      await codeOf(
        asAppIn(manager(), (client) =>
          client.query(
            `insert into region (id, key, name, position) values (gen_random_uuid(), 'grant-id', $1, 0)`,
            [{ en: 'Id' }],
          ),
        ),
      ),
    ).toBe(NOT_PERMITTED);
    expect(
      await codeOf(
        asAppIn(manager(), (client) =>
          client.query(
            `insert into region (key, name, position, created_at) values ('grant-created', $1, 0, now())`,
            [{ en: 'Created' }],
          ),
        ),
      ),
    ).toBe(NOT_PERMITTED);
  });

  test('refuses a change of key, id or creation time, and a delete', async () => {
    const statements = [
      `update region set key = 'east-moved' where key = 'east'`,
      `update region set id = gen_random_uuid() where key = 'east'`,
      `update region set created_at = now() where key = 'east'`,
      `delete from region where key = 'americas'`,
    ];
    for (const statement of statements) {
      expect([
        statement,
        await codeOf(asAppIn(manager(), (client) => client.query(statement))),
      ]).toEqual([statement, NOT_PERMITTED]);
    }
    expect((await regionRow('east')).id).toBe(east);
    expect((await regionRow('americas')).id).toBe(seededRegion('americas'));
  });
});

describe('acceptance 12: app_rw writes country_region by the columns of the grant', () => {
  const manager = (): Context => organisationManager(ana);

  test('inserts a country, moves it to another region and deletes it', async () => {
    await asAppIn(manager(), (client) =>
      client.query(`insert into country_region (country, region_id) values ('FR', $1)`, [west]),
    );
    expect(await regionOfCountry('FR')).toBe(west);

    await asAppIn(manager(), (client) =>
      client.query(`update country_region set region_id = $1 where country = 'FR'`, [east]),
    );
    expect(await regionOfCountry('FR')).toBe(east);

    await asAppIn(manager(), (client) =>
      client.query(`delete from country_region where country = 'FR'`),
    );
    expect(await regionOfCountry('FR')).toBeNull();
  });

  test('refuses a change of the country itself', async () => {
    expect(
      await codeOf(
        asAppIn(manager(), (client) =>
          client.query(`update country_region set country = 'MX' where country = 'US'`),
        ),
      ),
    ).toBe(NOT_PERMITTED);
    expect(await regionOfCountry('US')).toBe(seededRegion('americas'));
    expect(await regionOfCountry('MX')).toBeNull();
  });
});

describe('acceptance 12: the region guard', () => {
  const contexts: readonly [string, () => Context | null][] = [
    ['without a context', () => null],
    ['under seasons.manage for one season only', () => seasonManager(sam, [season])],
    ['under content.manage for the organisation', () => contentManager(ana)],
  ];

  async function attempt(context: Context | null, statement: string, values: unknown[] = []) {
    if (context === null) return asApp((client) => client.query(statement, values));
    return asAppIn(context, (client) => client.query(statement, values));
  }

  test.each(contexts)('refuses an insert of a region %s', async (_name, make) => {
    expect(
      await codeOf(
        attempt(make(), `insert into region (key, name, position) values ('guard-new', $1, 0)`, [
          { en: 'Guard' },
        ]),
      ),
    ).toBe(NOT_PERMITTED);
    const count = await asAdmin(async (client) => {
      const result = await client.query<{ count: number }>(
        `select count(*)::int as count from region where key = 'guard-new'`,
      );
      return result.rows[0]?.count;
    });
    expect(count).toBe(0);
  });

  test.each(contexts)('refuses an update of a region %s', async (_name, make) => {
    expect(
      await codeOf(attempt(make(), `update region set position = 99 where key = 'west'`)),
    ).toBe(NOT_PERMITTED);
    expect((await regionRow('west')).position).toBe(1);
  });

  test.each(contexts)(
    'refuses an insert, a move and a delete of a country %s',
    async (_name, make) => {
      expect(
        await codeOf(
          attempt(make(), `insert into country_region (country, region_id) values ('PT', $1)`, [
            west,
          ]),
        ),
      ).toBe(NOT_PERMITTED);
      expect(
        await codeOf(
          attempt(make(), `update country_region set region_id = $1 where country = 'ES'`, [east]),
        ),
      ).toBe(NOT_PERMITTED);
      expect(await codeOf(attempt(make(), `delete from country_region where country = 'MD'`))).toBe(
        NOT_PERMITTED,
      );
      expect(await regionOfCountry('PT')).toBeNull();
      expect(await regionOfCountry('ES')).toBe(west);
      expect(await regionOfCountry('MD')).toBe(east);
    },
  );

  test('allows the same writes under seasons.manage held for the organisation', async () => {
    const manager = organisationManager(ana);
    await attempt(manager, `insert into region (key, name, position) values ('guard-new', $1, 0)`, [
      { en: 'Guard' },
    ]);
    await attempt(manager, `update region set position = 5 where key = 'guard-new'`);
    const guarded = await regionRow('guard-new');
    expect(guarded.position).toBe(5);

    await attempt(manager, `insert into country_region (country, region_id) values ('PT', $1)`, [
      guarded.id,
    ]);
    expect(await regionOfCountry('PT')).toBe(guarded.id);
    await attempt(manager, `update country_region set region_id = $1 where country = 'PT'`, [west]);
    expect(await regionOfCountry('PT')).toBe(west);
    await attempt(manager, `delete from country_region where country = 'PT'`);
    expect(await regionOfCountry('PT')).toBeNull();
  });
});
