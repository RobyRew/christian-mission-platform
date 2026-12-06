/**
 * Acceptance test 25 of docs/slices/P1-12.md (decision 29): the readiness items `form_sensitive_file` and
 * `privacy_unpublished` block a move to `registration_open`.
 *
 * Two databases of the file's own. The seeded one holds a published `privacy` page, so that a season there
 * meets every other item the move asks for and the file question is what decides it. The bare one holds no
 * page at all, so that the `privacy` page is missing until the test publishes it. The versions of the
 * questions and the pages' revisions are written by the superuser: the check is read against rows as they
 * stand, a version the form engine would refuse to publish included.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { SeasonState } from '@platform/core/season/states';
import { withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { seed } from '@platform/db/seed';
import { SEED_PEOPLE } from '@platform/db/seed/data';
import type { Question } from '@platform/forms/definition';
import { directoryStore, type MediaStores } from '@platform/media/store';

import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { definitionOf, fileQuestion, longText, shortText } from '../../forms/test/support/store.ts';
import { changeState } from '../src/change.ts';
import { SeasonError } from '../src/errors.ts';
import { type ReadinessItem, readiness } from '../src/readiness.ts';
import { getSeason, type Season } from '../src/store.ts';
import { organisationManager } from './support/contexts.ts';

const LONG_TIMEOUT = 120_000;

const SENSITIVE_FILE = 'form_sensitive_file';
const PRIVACY_UNPUBLISHED = 'privacy_unpublished';

let root: string;
let stores: MediaStores;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'season-readiness-apply-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
}, LONG_TIMEOUT);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

/** What the tests of one database share: its address and the staff member who acts in it. */
interface Place {
  database: MigratedDatabase;
  person: string;
}

function manager(place: Place): Context {
  return organisationManager(place.person);
}

/** The one row of a statement run by the superuser. */
async function adminRow<R extends Record<string, unknown>>(
  place: Place,
  text: string,
  values: unknown[] = [],
): Promise<R> {
  return withClient(place.database.urls.admin, async (client) => {
    const result = await client.query<R>(text, values);
    expect(result.rows).toHaveLength(1);
    const [row] = result.rows;
    if (row === undefined) throw new Error('no row');
    return row;
  });
}

/** An announced season with every date of a public state, written by the superuser; returns its id. */
async function announcedSeason(place: Place): Promise<string> {
  const row = await adminRow<{ id: string }>(
    place,
    `insert into season (slug, name, kind, time_zone, state, featured, registration_opens_on,
                         registration_closes_on, starts_on, ends_on)
     values ($1, '{"en":"Example Season","ro":"Sezon Example","es":"Temporada Example"}'::jsonb, 'mission',
             'Europe/Bucharest', 'announced', false, '2027-01-10', '2027-03-31', '2027-07-01', '2027-07-10')
     returning id`,
    [`example-${randomBytes(6).toString('hex')}`],
  );
  return row.id;
}

/** A published version of the season's application questions, written by the superuser. */
async function publishedVersion(
  place: Place,
  season: string,
  version: number,
  questions: Question[],
): Promise<void> {
  await adminRow(
    place,
    `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
     values ($1, 'application', $2, 'published', $3::jsonb, $4, now(), $4)
     returning id`,
    [season, version, JSON.stringify(definitionOf(...questions)), place.person],
  );
}

/** A revision of the page `key`, made with the page when it is not there; published or a draft. */
async function pageRevision(
  place: Place,
  key: string,
  status: 'published' | 'draft',
): Promise<void> {
  await withClient(place.database.urls.admin, (client) =>
    client.query('insert into page (key) values ($1) on conflict (key) do nothing', [key]),
  );
  await adminRow(
    place,
    `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
     select p.id, coalesce((select max(r.number) from page_revision r where r.page_id = p.id), 0) + 1,
            $2::text, '[]'::jsonb, $3::uuid,
            case when $2::text = 'published' then now() end,
            case when $2::text = 'published' then $3::uuid end
       from page p where p.key = $1
     returning id`,
    [key, status, place.person],
  );
}

async function seasonOf(place: Place, id: string): Promise<Season> {
  const found = await withClient(place.database.urls.app, (client) =>
    withContext(client, manager(place), (inner) => getSeason(inner, id)),
  );
  if (found === null) throw new Error('no such season');
  return found;
}

async function itemsOf(place: Place, id: string, target: SeasonState): Promise<ReadinessItem[]> {
  const season = await seasonOf(place, id);
  return withClient(place.database.urls.app, (client) =>
    withContext(client, manager(place), (inner) => readiness(inner, season, target)),
  );
}

function blockingCodes(items: readonly ReadinessItem[]): string[] {
  return items
    .filter((item) => item.weight === 'blocking')
    .map((item) => item.code)
    .sort();
}

async function versionAndState(
  place: Place,
  id: string,
): Promise<{ version: number; state: string }> {
  return adminRow<{ version: number; state: string }>(
    place,
    `select version, state from season where id = $1`,
    [id],
  );
}

async function transitionCount(place: Place, id: string): Promise<number> {
  const row = await adminRow<{ count: number }>(
    place,
    `select count(*)::int as count from season_transition where season_id = $1`,
    [id],
  );
  return row.count;
}

function openRegistration(
  place: Place,
  season: string,
  expected: number,
): ReturnType<typeof changeState> {
  return withClient(place.database.urls.app, (client) =>
    changeState({
      client,
      stores,
      context: manager(place),
      season,
      target: 'registration_open',
      expected,
    }),
  );
}

/** The refusal of a move, as a `SeasonError`; fails the test when the move goes through. */
async function notReady(work: Promise<unknown>): Promise<SeasonError> {
  let refusal: unknown;
  try {
    await work;
  } catch (error) {
    refusal = error;
  }
  expect(refusal).toBeInstanceOf(SeasonError);
  if (!(refusal instanceof SeasonError)) throw new Error('the move was not refused');
  expect(refusal.code).toBe('not_ready');
  return refusal;
}

describe('25: form_sensitive_file blocks registration_open', () => {
  let place: Place;

  beforeAll(async () => {
    const database = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: database.urls.admin });
    const ana = SEED_PEOPLE.find((row) => row.givenName === 'Ana');
    if (ana === undefined) throw new Error('the seed has no person Ana');
    place = { database, person: ana.id };
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await place.database.drop();
  }, LONG_TIMEOUT);

  test(
    '25: a current version with a file question marked sensitive lists form_sensitive_file as blocking, and the move is refused with nothing written',
    async () => {
      const season = await announcedSeason(place);
      await publishedVersion(place, season, 1, [shortText(1), fileQuestion(2, { class: 'C3' })]);

      const items = await itemsOf(place, season, 'registration_open');
      expect(items).toContainEqual(
        expect.objectContaining({ code: SENSITIVE_FILE, weight: 'blocking' }),
      );
      expect(items.filter((item) => item.code === SENSITIVE_FILE)).toHaveLength(1);
      expect(items.map((item) => item.code)).not.toContain(PRIVACY_UNPUBLISHED);

      const before = await versionAndState(place, season);
      const refusal = await notReady(openRegistration(place, season, before.version));
      expect(refusal.items).toContainEqual(
        expect.objectContaining({ code: SENSITIVE_FILE, weight: 'blocking' }),
      );
      expect(await versionAndState(place, season)).toEqual(before);
      expect(await transitionCount(place, season)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    '25: a file question not marked sensitive and a sensitive long text list no form_sensitive_file, and the season opens (the positive control)',
    async () => {
      const season = await announcedSeason(place);
      await publishedVersion(place, season, 1, [fileQuestion(1), longText(2, { class: 'C3' })]);

      const items = await itemsOf(place, season, 'registration_open');
      expect(items.map((item) => item.code)).not.toContain(SENSITIVE_FILE);
      expect(blockingCodes(items)).toEqual([]);

      const before = await versionAndState(place, season);
      const moved = await openRegistration(place, season, before.version);
      expect(moved.season.state).toBe('registration_open');
      expect(await transitionCount(place, season)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '25: the check reads the current version: a later published version without the sensitive file question clears the item and the season opens',
    async () => {
      const season = await announcedSeason(place);
      await publishedVersion(place, season, 1, [fileQuestion(1, { class: 'C3' })]);
      expect(blockingCodes(await itemsOf(place, season, 'registration_open'))).toContain(
        SENSITIVE_FILE,
      );

      await publishedVersion(place, season, 2, [fileQuestion(1), shortText(2)]);
      const items = await itemsOf(place, season, 'registration_open');
      expect(items.map((item) => item.code)).not.toContain(SENSITIVE_FILE);
      expect(blockingCodes(items)).toEqual([]);

      const before = await versionAndState(place, season);
      const moved = await openRegistration(place, season, before.version);
      expect(moved.season.state).toBe('registration_open');
    },
    LONG_TIMEOUT,
  );

  test(
    '25: a later version that adds a sensitive file question brings the item back',
    async () => {
      const season = await announcedSeason(place);
      await publishedVersion(place, season, 1, [shortText(1)]);
      expect(blockingCodes(await itemsOf(place, season, 'registration_open'))).toEqual([]);

      await publishedVersion(place, season, 2, [
        shortText(1),
        fileQuestion(2, { class: 'C3', label: { en: 'Example scan', ro: 'Scan', es: 'Escaneo' } }),
      ]);
      expect(blockingCodes(await itemsOf(place, season, 'registration_open'))).toEqual([
        SENSITIVE_FILE,
      ]);
      // The key of the question is an item's only reference to it: never its label.
      const item = (await itemsOf(place, season, 'registration_open')).find(
        (found) => found.code === SENSITIVE_FILE,
      );
      expect(item).toBeDefined();
      expect(JSON.stringify(item)).not.toContain('Example scan');
    },
    LONG_TIMEOUT,
  );
});

describe('25: privacy_unpublished blocks registration_open', () => {
  let place: Place;
  let season: string;

  beforeAll(async () => {
    const database = await migratedDatabase({ environment: 'ci' });
    const person = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error('no person');
      return row.id;
    });
    place = { database, person };
    season = await announcedSeason(place);
    await publishedVersion(place, season, 1, [shortText(1)]);
    // Other pages published: a revision of another page does not stand for the privacy notice.
    await pageRevision(place, 'rules', 'published');
    await pageRevision(place, 'terms', 'published');
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await place.database.drop();
  }, LONG_TIMEOUT);

  test(
    '25: with no privacy page, privacy_unpublished is listed as blocking and the move is refused with nothing written',
    async () => {
      const items = await itemsOf(place, season, 'registration_open');
      expect(items).toContainEqual(
        expect.objectContaining({ code: PRIVACY_UNPUBLISHED, weight: 'blocking' }),
      );
      expect(items.filter((item) => item.code === PRIVACY_UNPUBLISHED)).toHaveLength(1);
      expect(items.map((item) => item.code)).not.toContain(SENSITIVE_FILE);

      const before = await versionAndState(place, season);
      const refusal = await notReady(openRegistration(place, season, before.version));
      expect(refusal.items).toContainEqual(
        expect.objectContaining({ code: PRIVACY_UNPUBLISHED, weight: 'blocking' }),
      );
      expect(await versionAndState(place, season)).toEqual(before);
      expect(await transitionCount(place, season)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    '25: a privacy page with a draft revision only still lists privacy_unpublished',
    async () => {
      await pageRevision(place, 'privacy', 'draft');
      const items = await itemsOf(place, season, 'registration_open');
      expect(items).toContainEqual(
        expect.objectContaining({ code: PRIVACY_UNPUBLISHED, weight: 'blocking' }),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    '25: once the privacy page has a published revision the item is gone and nothing else changes in the blocking list',
    async () => {
      const before = blockingCodes(await itemsOf(place, season, 'registration_open'));
      expect(before).toContain(PRIVACY_UNPUBLISHED);

      await pageRevision(place, 'privacy', 'published');

      const after = blockingCodes(await itemsOf(place, season, 'registration_open'));
      expect(after).not.toContain(PRIVACY_UNPUBLISHED);
      expect(after).toEqual(before.filter((code) => code !== PRIVACY_UNPUBLISHED));
    },
    LONG_TIMEOUT,
  );
});
