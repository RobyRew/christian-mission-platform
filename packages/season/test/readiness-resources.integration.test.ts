/**
 * Acceptance test 20 of docs/slices/P1-08.md (decision 15): the readiness check `resources` lists each
 * resource without a season tag, published or not, as `resource_untagged`, a warning named by the
 * resource's id in the order of kind and position, and never refuses the change. The resources are written
 * by the superuser, so that the check is read against rows as they stand.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { directoryStore, type MediaStores } from '@platform/media/store';

import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { changeState } from '../src/change.ts';
import { type ReadinessItem, readiness } from '../src/readiness.ts';
import { getSeason, type Season } from '../src/store.ts';
import { organisationManager } from './support/contexts.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let root: string;
let stores: MediaStores;
let person: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  root = await mkdtemp(join(tmpdir(), 'season-readiness-resources-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

function manager(): Context {
  return organisationManager(person);
}

/** A draft season with every date a public state asks for, written by the superuser. */
async function draftSeason(): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into season (slug, name, kind, time_zone, state, featured, registration_opens_on,
                           registration_closes_on, starts_on, ends_on)
       values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Bucharest', 'draft', false,
               '2027-01-10', '2027-03-31', '2027-07-01', '2027-07-10')
       returning id`,
      [`example-${randomBytes(6).toString('hex')}`],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no season');
    return row.id;
  });
}

/** Runs `work` as the superuser in one transaction, so that the deferred checks read it whole. */
async function asAdmin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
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

/** A resource, tagged with `seasons`; a published one is given a link, which decision 7 asks of it. */
async function resource(options: {
  kind: string;
  position: number;
  published?: boolean;
  seasons?: string[];
}): Promise<string> {
  return asAdmin(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into resource (kind, title, position, published_at)
       values ($1, '{"en":"Example resource"}'::jsonb, $2, $3) returning id`,
      [options.kind, options.position, options.published === true ? new Date() : null],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no resource');
    if (options.published === true) {
      await client.query(
        `insert into resource_item (resource_id, locale, url) values ($1, 'en', 'https://example.org/resource')`,
        [row.id],
      );
    }
    for (const season of options.seasons ?? []) {
      await client.query(`insert into resource_season (resource_id, season_id) values ($1, $2)`, [
        row.id,
        season,
      ]);
    }
    return row.id;
  });
}

async function seasonOf(id: string): Promise<Season> {
  const found = await withClient(database.urls.app, (client) =>
    withContext(client, manager(), (inner) => getSeason(inner, id)),
  );
  if (found === null) throw new Error('no such season');
  return found;
}

async function itemsOf(id: string): Promise<ReadinessItem[]> {
  const season = await seasonOf(id);
  return withClient(database.urls.app, (client) =>
    withContext(client, manager(), (inner) => readiness(inner, season, 'announced')),
  );
}

function untagged(items: readonly ReadinessItem[]): ReadinessItem[] {
  return items.filter((item) => item.code === 'resource_untagged');
}

describe('20: the readiness item of untagged resources', () => {
  let season: string;
  let other: string;
  const expected: string[] = [];
  let tagged: string;

  beforeAll(async () => {
    season = await draftSeason();
    other = await draftSeason();
    // Written out of order: the item lists them by kind (lesson, song, planning, game), then position.
    const song = await resource({ kind: 'song', position: 1, published: true });
    const lessonTwo = await resource({ kind: 'lesson', position: 2 });
    const game = await resource({ kind: 'game', position: 1 });
    const lessonOne = await resource({ kind: 'lesson', position: 1, published: true });
    tagged = await resource({ kind: 'planning', position: 1, seasons: [other] });
    expected.push(lessonOne, lessonTwo, song, game);
  }, LONG_TIMEOUT);

  test(
    '20: into announced, lists resource_untagged as a warning once for each resource without a tag, by id, published or not, in the order of kind and position',
    async () => {
      const items = untagged(await itemsOf(season));
      expect(items).toEqual(
        expected.map((id) => ({ code: 'resource_untagged', weight: 'warning', resource: id })),
      );
      expect(items.map((item) => item.resource)).not.toContain(tagged);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: never refuses the change: the season moves into announced with the untagged resources listed',
    async () => {
      const before = await seasonOf(season);
      const result = await withClient(database.urls.app, (client) =>
        changeState({
          client,
          stores,
          context: manager(),
          season,
          target: 'announced',
          expected: before.version,
        }),
      );
      expect(result.season.state).toBe('announced');
      expect(untagged(result.items).map((item) => item.resource)).toEqual(expected);
      expect(untagged(result.items).every((item) => item.weight === 'warning')).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: lists nothing once every resource is tagged',
    async () => {
      await asAdmin(async (client) => {
        for (const id of expected) {
          await client.query(
            `insert into resource_season (resource_id, season_id) values ($1, $2)`,
            [id, season],
          );
        }
      });
      const items = await itemsOf(other);
      expect(untagged(items)).toEqual([]);
      // The check ran: the season's other warnings stand.
      expect(items.length).toBeGreaterThan(0);
    },
    LONG_TIMEOUT,
  );
});
