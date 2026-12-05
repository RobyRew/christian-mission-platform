import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Block } from '@platform/content/blocks';
import { publishPage } from '@platform/content/publish';
import { openDraft as openPageDraft, saveDraft as savePageDraft } from '@platform/content/store';
import type { SeasonState } from '@platform/core/season/states';
import { type Client, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { seed } from '@platform/db/seed';
import { SEED_PEOPLE, SEED_REGIONS } from '@platform/db/seed/data';
import type { Definition } from '@platform/forms/definition';
import { openDraft, publishDraft, saveDraft } from '@platform/forms/store';
import { directoryStore, type MediaStores } from '@platform/media/store';

import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { changeState } from '../src/change.ts';
import { SeasonError } from '../src/errors.ts';
import { type ReadinessItem, readiness } from '../src/readiness.ts';
import { getSeason, type Season } from '../src/store.ts';
import { organisationManager } from './support/contexts.ts';

// docs/slices/P1-01.md, acceptance tests 12 and 13 of part 1: the readiness check of decision 12, against a
// seeded database (its regions, its published pages, its featured season and its people).

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let root: string;
let stores: MediaStores;
let ana: string;
let sam: string;

function seededPerson(givenName: string): string {
  const found = SEED_PEOPLE.find((row) => row.givenName === givenName);
  if (found === undefined) throw new Error(`the seed has no person ${givenName}`);
  return found.id;
}

function seededRegion(key: string): string {
  const found = SEED_REGIONS.find((row) => row.key === key);
  if (found === undefined) throw new Error(`the seed has no region ${key}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  root = await mkdtemp(join(tmpdir(), 'season-readiness-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  ana = seededPerson('Ana');
  sam = seededPerson('Sam');
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

function manager(): Context {
  return organisationManager(ana);
}

/** An announced season with every date of a public state, written as the superuser; returns its id. */
async function announcedSeason(
  options: { featured?: boolean; name?: Record<string, string> } = {},
): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into season (slug, name, time_zone, state, featured, registration_opens_on,
                           registration_closes_on, starts_on, ends_on)
       values ($1, $2::jsonb, 'Europe/Bucharest', 'announced', $3, '2027-01-10', '2027-03-31',
               '2027-07-01', '2027-07-10')
       returning id`,
      [
        `example-${randomBytes(6).toString('hex')}`,
        JSON.stringify(options.name ?? { en: 'Example Season', ro: 'Sezon', es: 'Temporada' }),
        options.featured ?? false,
      ],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no season');
    return row.id;
  });
}

/** Runs `work` in a transaction of the staff application's role, with no context, and commits. */
async function inApp<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, async (client) => {
    await client.query('begin');
    try {
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/** Opens the season's application draft, saves `definition` into it and publishes it (P-89). */
async function publishApplication(season: string, definition: Definition): Promise<void> {
  await inApp(async (client) => {
    const draft = await openDraft(client, { seasonId: season, kind: 'application', personId: ana });
    await saveDraft(client, { id: draft.id, definition });
    await publishDraft(client, { id: draft.id, personId: ana });
  });
}

async function seasonOf(id: string): Promise<Season> {
  const found = await withClient(database.urls.app, (client) =>
    withContext(client, manager(), (inner) => getSeason(inner, id)),
  );
  if (found === null) throw new Error('no such season');
  return found;
}

async function itemsOf(id: string, target: SeasonState): Promise<ReadinessItem[]> {
  const season = await seasonOf(id);
  return withClient(database.urls.app, (client) =>
    withContext(client, manager(), (inner) => readiness(inner, season, target)),
  );
}

async function versionAndState(id: string): Promise<{ version: number; state: string }> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ version: number; state: string }>(
      `select version, state from season where id = $1`,
      [id],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such season');
    return row;
  });
}

async function transitionCount(id: string): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ count: number }>(
      `select count(*)::int as count from season_transition where season_id = $1`,
      [id],
    );
    return result.rows[0]?.count ?? -1;
  });
}

async function refusalOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error('nothing was refused');
}

const ITEM_KEYS = new Set([
  'code',
  'weight',
  'field',
  'page',
  'block',
  'locale',
  'region',
  'variable',
  'resource',
]);
/** A code or a key: what an item may hold. A text of a person or of a page has a space or capitals. */
const KEY_LIKE = /^[a-z0-9_.-]+$/;

describe('readiness before registration_open (12)', () => {
  test(
    '12: without a published application definition the change is not_ready with form_unpublished; after publishDraft of an empty definition it passes',
    async () => {
      const id = await announcedSeason();
      const before = await versionAndState(id);
      expect(before.state).toBe('announced');

      const items = await itemsOf(id, 'registration_open');
      expect(items).toContainEqual(
        expect.objectContaining({ code: 'form_unpublished', weight: 'blocking' }),
      );

      const error = await refusalOf(
        withClient(database.urls.app, (client) =>
          changeState({
            client,
            stores,
            context: manager(),
            season: id,
            target: 'registration_open',
            expected: before.version,
          }),
        ),
      );
      expect(error).toBeInstanceOf(SeasonError);
      const refused = error as SeasonError;
      expect(refused.code).toBe('not_ready');
      expect(refused.items).toContainEqual(
        expect.objectContaining({ code: 'form_unpublished', weight: 'blocking' }),
      );
      expect(refused.items?.every((item) => item.weight === 'blocking')).toBe(true);
      // Nothing written: the row and its history are as they were.
      expect(await versionAndState(id)).toEqual(before);
      expect(await transitionCount(id)).toBe(0);

      await publishApplication(id, { questions: [] });

      const after = await itemsOf(id, 'registration_open');
      expect(after.map((item) => item.code)).not.toContain('form_unpublished');
      expect(after.filter((item) => item.weight === 'blocking')).toEqual([]);

      const moved = await withClient(database.urls.app, (client) =>
        changeState({
          client,
          stores,
          context: manager(),
          season: id,
          target: 'registration_open',
          expected: before.version,
        }),
      );
      expect(moved.season.state).toBe('registration_open');
      expect((await versionAndState(id)).state).toBe('registration_open');
      expect(await transitionCount(id)).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('readiness warnings (13)', () => {
  const VARIABLES_BLOCK: Block = {
    key: 'bvariable01',
    type: 'rich_text',
    body: { en: 'Bring {season.colour} and come back on {season.evaluation_day}.' },
  };

  let featured: string;
  let plain: string;

  beforeAll(async () => {
    // The seeded season is featured: the feature is taken off it so that the season of this test holds it.
    const seeded = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ id: string }>(`select id from season where featured`);
      return result.rows.map((row) => row.id);
    });
    for (const id of seeded) {
      await withClient(database.urls.app, (client) =>
        withContext(client, manager(), (inner) =>
          inner.query(
            `update season set featured = false, version = version + 1, updated_at = now() where id = $1`,
            [id],
          ),
        ),
      );
    }

    // English only in its name, no words, a cost in the West alone, a contact in the East alone, no hero.
    featured = await announcedSeason({ featured: true, name: { en: 'Example Readiness Season' } });
    plain = await announcedSeason({ name: { en: 'Example Plain Season' } });
    await withClient(database.urls.admin, async (client) => {
      for (const season of [featured, plain]) {
        await client.query(
          `insert into season_cost (season_id, region_id, amount_minor, currency) values ($1, $2, 10000, 'EUR')`,
          [season, seededRegion('west')],
        );
        await client.query(
          `insert into season_region_contact (season_id, region_id, person_id) values ($1, $2, $3)`,
          [season, seededRegion('east'), sam],
        );
      }
    });

    // A published application definition whose one question has English only (P-90).
    const englishOnly: Definition = {
      questions: [
        {
          key: 'q0000000001',
          type: 'short_text',
          label: { en: 'Your favourite game' },
          required: false,
          class: 'C2',
          maxLength: 100,
        },
      ],
    };
    await publishApplication(featured, englishOnly);
    await publishApplication(plain, englishOnly);

    // A published page naming a variable the grammar knows no value for and one this season leaves empty.
    const draft = await inApp(async (client) => {
      const opened = await openPageDraft(client, { key: 'mission', personId: ana });
      return savePageDraft(client, {
        key: 'mission',
        blocks: [VARIABLES_BLOCK],
        expected: opened.version,
        personId: ana,
      });
    });
    await withClient(database.urls.app, (client) =>
      publishPage({ client, stores, key: 'mission', expected: draft.version, personId: ana }),
    );
  }, LONG_TIMEOUT);

  test(
    '13: lists name_untranslated, words_missing, cost_missing, contact_missing, hero_missing, form_untranslated and block_untranslated (seeded home page), each a warning',
    async () => {
      const items = await itemsOf(featured, 'registration_open');

      expect(items).toContainEqual(
        expect.objectContaining({ code: 'name_untranslated', locale: 'ro' }),
      );
      expect(items).toContainEqual(
        expect.objectContaining({ code: 'name_untranslated', locale: 'es' }),
      );
      expect(items.map((item) => item.code)).toContain('words_missing');
      expect(
        items
          .filter((item) => item.code === 'cost_missing')
          .map((item) => item.region)
          .sort(),
      ).toEqual(['americas', 'east']);
      expect(
        items
          .filter((item) => item.code === 'contact_missing')
          .map((item) => item.region)
          .sort(),
      ).toEqual(['americas', 'west']);
      expect(items.map((item) => item.code)).toContain('hero_missing');
      expect(items.map((item) => item.code)).toContain('form_untranslated');
      // The seed's home hero has a sentence with no Spanish.
      expect(items).toContainEqual(
        expect.objectContaining({
          code: 'block_untranslated',
          page: 'home',
          block: 'bseedhero01',
          locale: 'es',
        }),
      );

      // Every date is there and the form is published: nothing blocks, and every item is a warning.
      expect(items.length).toBeGreaterThan(0);
      expect(items.filter((item) => item.weight !== 'warning')).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '13: for a featured season lists variable_unknown and variable_unresolved from a published page, and not for a season that is not featured',
    async () => {
      const items = await itemsOf(featured, 'registration_open');
      expect(items).toContainEqual(
        expect.objectContaining({
          code: 'variable_unknown',
          variable: 'season.colour',
          page: 'mission',
          weight: 'warning',
        }),
      );
      expect(items).toContainEqual(
        expect.objectContaining({
          code: 'variable_unresolved',
          variable: 'season.evaluation_day',
          page: 'mission',
          weight: 'warning',
        }),
      );

      const plainItems = await itemsOf(plain, 'registration_open');
      const plainCodes = plainItems.map((item) => item.code);
      // The same season's other warnings stand, so the check ran.
      expect(plainCodes).toContain('hero_missing');
      expect(plainCodes).not.toContain('variable_unknown');
      expect(plainCodes).not.toContain('variable_unresolved');
    },
    LONG_TIMEOUT,
  );

  test(
    '13: no item holds a text: only codes and keys, under the fields of a readiness item',
    async () => {
      const items = await itemsOf(featured, 'registration_open');
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        for (const [name, value] of Object.entries(item)) {
          expect(ITEM_KEYS.has(name)).toBe(true);
          expect(typeof value).toBe('string');
          expect(value).toMatch(KEY_LIKE);
        }
      }
      const written = JSON.stringify(items);
      for (const text of ['Example', 'Bring', 'favourite', 'Ten days', 'summer']) {
        expect(written).not.toContain(text);
      }
    },
    LONG_TIMEOUT,
  );
});

describe("the variables of a rich text are read after parsing (the lead's ruling 17)", () => {
  /** A page of its own, so that the other tests' pages stand as they are. */
  const PAGE = 'resources';
  let featured: string;

  /** Publishes `blocks` as the page's current revision. */
  async function publishBlocks(blocks: Block[]): Promise<void> {
    const draft = await inApp(async (client) => {
      const opened = await openPageDraft(client, { key: PAGE, personId: ana });
      return savePageDraft(client, { key: PAGE, blocks, expected: opened.version, personId: ana });
    });
    await withClient(database.urls.app, (client) =>
      publishPage({ client, stores, key: PAGE, expected: draft.version, personId: ana }),
    );
  }

  function variableItemsOf(items: ReadinessItem[]): ReadinessItem[] {
    return items.filter(
      (item) =>
        item.page === PAGE &&
        (item.code === 'variable_unknown' || item.code === 'variable_unresolved'),
    );
  }

  beforeAll(async () => {
    // The feature moves to this season, so that the check of the pages' variables runs for it.
    await withClient(database.urls.app, (client) =>
      withContext(client, manager(), (inner) =>
        inner.query(
          `update season set featured = false, version = version + 1, updated_at = now() where featured`,
        ),
      ),
    );
    featured = await announcedSeason({ featured: true });
  }, LONG_TIMEOUT);

  test(
    '17: a brace in the address of a link gives no variable item',
    async () => {
      await publishBlocks([
        {
          key: 'baddress001',
          type: 'rich_text',
          body: { en: 'Read [the guide](https://example.org/{season.colour}) before you come.' },
        },
      ]);
      expect(variableItemsOf(await itemsOf(featured, 'registration_open'))).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '17: the same name in the text of a link gives one item',
    async () => {
      await publishBlocks([
        {
          key: 'blinktext01',
          type: 'rich_text',
          body: { en: 'Read [{season.colour}](https://example.org/guide) before you come.' },
        },
      ]);
      expect(variableItemsOf(await itemsOf(featured, 'registration_open'))).toEqual([
        {
          code: 'variable_unknown',
          weight: 'warning',
          page: PAGE,
          block: 'blinktext01',
          variable: 'season.colour',
        },
      ]);
    },
    LONG_TIMEOUT,
  );
});
