import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { hero, makeWorld, people, richText, type World } from '../../content/test/support/world.ts';
import { withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import type { MediaClient } from '../../media/src/assets.ts';
import { withdrawAsset } from '../../media/src/publish.ts';
import type { MediaStores } from '../../media/src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import { plainPng } from '../../media/test/support/images.ts';
import { changeState } from '../src/change.ts';
import { SeasonError } from '../src/errors.ts';
import { setHeroAsset } from '../src/store.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

// docs/slices/P1-01.md, acceptance test 17 (decision 16, "src/change.ts", the lead's rulings L4 and L5):
// announcing publishes a ready hero; archiving withdraws it unless a current page revision or another
// public season uses it; P1-04's publication no longer withdraws a picture a public season uses as its
// hero. Written from the contract alone.

const LONG_TIMEOUT = 120_000;

/** The states a person moves a season through between `announced` and `archived`. */
const TO_THANKS = ['registration_open', 'preparation', 'in_mission', 'thanks'] as const;

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.drop();
}, LONG_TIMEOUT);

/** A draft season with every date a public state shows, written by the superuser. */
async function newSeason(): Promise<string> {
  const id = randomUUID();
  const slug = `hero-${randomBytes(4).toString('hex')}`;
  await withClient(world.database.urls.admin, async (client) => {
    await client.query(
      `insert into season (id, slug, name, time_zone, registration_opens_on, registration_closes_on,
                           starts_on, ends_on)
       values ($1, $2, $3::jsonb, 'Europe/Bucharest', '2030-03-01', '2030-05-31', '2030-07-01',
               '2030-07-12')`,
      [id, slug, JSON.stringify({ en: 'Example Season' })],
    );
  });
  return id;
}

interface SeasonRow {
  state: string;
  version: number;
  featured: boolean;
  hero_asset_id: string | null;
}

async function seasonRow(id: string): Promise<SeasonRow> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<SeasonRow>(
      `select state, version, featured, hero_asset_id::text as hero_asset_id from season where id = $1`,
      [id],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such season');
    return row;
  });
}

async function inPublicUse(asset: string): Promise<boolean> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<{ used: boolean }>(
      `select asset_in_public_use($1::uuid) as used`,
      [asset],
    );
    return result.rows[0]?.used === true;
  });
}

/** The context the changes act under: `seasons.manage` for the organisation, for the world's person. */
function manager(): ReturnType<typeof organisationManager> {
  return organisationManager(world.person);
}

/** Sets the season's hero through the store, against the version it has now. */
async function setHero(season: string, asset: string): Promise<void> {
  const { version } = await seasonRow(season);
  await withClient(world.database.urls.app, (client) =>
    withContext(client, manager(), (inner) =>
      setHeroAsset(inner, { season, asset, alt: { en: 'A field' }, expected: version }),
    ),
  );
}

/**
 * Moves the season with `changeState`, on one connection outside a transaction. `extras` give another
 * context, other stores, or a wrap that stands between `changeState` and its connection.
 */
async function change(
  season: string,
  target: 'announced' | 'archived',
  extras: {
    context?: Context;
    stores?: MediaStores;
    wrap?: (client: MediaClient) => MediaClient;
  } = {},
): Promise<Awaited<ReturnType<typeof changeState>>> {
  const { version } = await seasonRow(season);
  return withClient(world.database.urls.app, (client) =>
    changeState({
      client: extras.wrap === undefined ? client : extras.wrap(client),
      stores: extras.stores ?? world.stores,
      context: extras.context ?? manager(),
      season,
      target,
      expected: version,
    }),
  );
}

/** A connection that runs `act` once, just before the first statement whose text holds `mark` is sent. */
function beforeStatement(
  mark: string,
  act: () => Promise<void>,
): (client: MediaClient) => MediaClient {
  let done = false;
  return (client) => ({
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the shape of pg's query
    async query<R = Record<string, unknown>>(text: string, values?: unknown[]) {
      if (!done && text.includes(mark)) {
        done = true;
        await act();
      }
      return client.query<R>(text, values);
    },
  });
}

async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error('the work was not refused');
}

/** The audit entries of a season, as the superuser reads them. */
async function auditOf(season: string): Promise<{ action: string }[]> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<{ action: string }>(
      `select action from audit_event where entity_id = $1 order by id`,
      [season],
    );
    return result.rows;
  });
}

/**
 * Moves an announced season to `thanks` one state at a time, as a person's plain update under a context
 * made for `seasons.manage`, which the table's guard allows: the steps between are not what this test is
 * about, and `registration_open` would otherwise need a published application form.
 */
async function toThanks(season: string): Promise<void> {
  for (const state of TO_THANKS) {
    await withClient(world.database.urls.app, (client) =>
      withContext(client, manager(), async (inner) => {
        await inner.query(
          `update season set state = $2, version = version + 1, updated_at = now() where id = $1`,
          [season, state],
        );
      }),
    );
  }
  expect((await seasonRow(season)).state).toBe('thanks');
}

/** An image that is uploaded and not processed: its state is `pending`. */
async function pendingImage(): Promise<string> {
  const body = await plainPng(997, 301);
  const accepted = await withClient(world.database.urls.app, (client) =>
    acceptUpload({ client, store: world.stores.private, body, kinds: ['image'] }),
  );
  expect(accepted.state).toBe('pending');
  return accepted.id;
}

describe('17. the hero picture follows the season into and out of public use', () => {
  test(
    '17: setting a hero writes the reference only, and announcing publishes the ready hero',
    async () => {
      const asset = await world.readyImage();
      const season = await newSeason();

      await setHero(season, asset);
      expect((await seasonRow(season)).hero_asset_id).toBe(asset);
      // L5: the store writes the reference; a draft's hero stays private until the season is announced.
      expect(await world.visibilityOf(asset)).toBe('private');
      expect(await inPublicUse(asset)).toBe(false);

      const result = await change(season, 'announced');
      expect(result.season.state).toBe('announced');
      expect(result.season.hero?.asset).toBe(asset);
      expect(result.published).toEqual([asset]);
      expect(result.withdrawn).toEqual([]);
      expect(result.notWithdrawn).toEqual([]);
      expect(await world.visibilityOf(asset)).toBe('public');
      expect(await inPublicUse(asset)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    '17: announcing with a hero that is not ready announces the season, lists hero_not_ready and publishes nothing',
    async () => {
      const asset = await pendingImage();
      const season = await newSeason();
      await setHero(season, asset);

      const result = await change(season, 'announced');
      expect(result.season.state).toBe('announced');
      expect(result.published).toEqual([]);
      expect(result.items.map((item) => item.code)).toContain('hero_not_ready');
      expect(result.items.find((item) => item.code === 'hero_not_ready')?.weight).toBe('warning');
      expect(await world.visibilityOf(asset)).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    '17: archiving withdraws a hero that no page and no other public season uses',
    async () => {
      const asset = await world.readyImage();
      const season = await newSeason();
      await setHero(season, asset);
      await change(season, 'announced');
      expect(await world.visibilityOf(asset)).toBe('public');
      await toThanks(season);

      const result = await change(season, 'archived');
      expect(result.season.state).toBe('archived');
      expect(result.season.featured).toBe(false);
      expect(result.published).toEqual([]);
      expect(result.withdrawn).toEqual([asset]);
      expect(result.notWithdrawn).toEqual([]);
      expect(await world.visibilityOf(asset)).toBe('private');
      expect(await inPublicUse(asset)).toBe(false);
      // The archived season keeps its reference: the hero is withdrawn, not unset.
      expect((await seasonRow(season)).hero_asset_id).toBe(asset);
    },
    LONG_TIMEOUT,
  );

  test(
    '17: archiving keeps public a hero that the current revision of a page uses',
    async () => {
      const asset = await world.readyImage();
      const draft = await world.draftOf('about', [hero(1, asset)]);
      const page = await world.publish('about', draft.version);
      expect(page.published).toEqual([asset]);

      const season = await newSeason();
      await setHero(season, asset);
      const announced = await change(season, 'announced');
      // Already public by the page: nothing for the announcement to publish.
      expect(announced.published).toEqual([]);
      await toThanks(season);

      const result = await change(season, 'archived');
      expect(result.season.state).toBe('archived');
      expect(result.withdrawn).toEqual([]);
      expect(result.notWithdrawn).toEqual([]);
      expect(await world.visibilityOf(asset)).toBe('public');
      expect(await inPublicUse(asset)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    '17: archiving keeps public a hero that another public season uses, and the last archiving withdraws it',
    async () => {
      const asset = await world.readyImage();
      const first = await newSeason();
      const second = await newSeason();
      await setHero(first, asset);
      await setHero(second, asset);

      expect((await change(first, 'announced')).published).toEqual([asset]);
      expect((await change(second, 'announced')).published).toEqual([]);

      await toThanks(first);
      const kept = await change(first, 'archived');
      expect(kept.season.state).toBe('archived');
      expect(kept.withdrawn).toEqual([]);
      expect(kept.notWithdrawn).toEqual([]);
      expect(await world.visibilityOf(asset)).toBe('public');

      await toThanks(second);
      const last = await change(second, 'archived');
      expect(last.withdrawn).toEqual([asset]);
      expect(await world.visibilityOf(asset)).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    '17: archiving a draft with a private hero withdraws nothing',
    async () => {
      const asset = await world.readyImage();
      const season = await newSeason();
      await setHero(season, asset);

      const result = await change(season, 'archived');
      expect(result.season.state).toBe('archived');
      expect(result.published).toEqual([]);
      expect(result.withdrawn).toEqual([]);
      expect(await world.visibilityOf(asset)).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    "17: P1-04's publication no longer withdraws a picture a public season uses as its hero",
    async () => {
      const heroAsset = await world.readyImage();
      const other = await world.readyImage();
      const first = await world.draftOf('mission', [hero(1, heroAsset), people(2, other)]);
      const firstPage = await world.publish('mission', first.version);
      expect([...firstPage.published].sort()).toEqual([heroAsset, other].sort());

      const season = await newSeason();
      await setHero(season, heroAsset);
      await change(season, 'announced');

      // The page stops using both pictures: the one no one else uses is withdrawn, the hero is kept.
      const second = await world.draftOf('mission', [richText(3)]);
      const secondPage = await world.publish('mission', second.version);
      expect(secondPage.withdrawn).toEqual([other]);
      expect(secondPage.notWithdrawn).toEqual([]);
      expect(await world.visibilityOf(other)).toBe('private');
      expect(await world.visibilityOf(heroAsset)).toBe('public');
      expect(await inPublicUse(heroAsset)).toBe(true);

      // Once the season leaves public use, its archiving withdraws the picture.
      await toThanks(season);
      const archived = await change(season, 'archived');
      expect(archived.withdrawn).toEqual([heroAsset]);
      expect(await world.visibilityOf(heroAsset)).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    '17: a context that does not reach the season is not_allowed before the hero is published (ruling 9)',
    async () => {
      const asset = await world.readyImage();
      const season = await newSeason();
      const another = await newSeason();
      await setHero(season, asset);
      const before = await seasonRow(season);
      const entries = await auditOf(season);

      // The public store records each write: a refusal before step 2 writes none.
      const written: string[] = [];
      const recording: MediaStores = {
        private: world.stores.private,
        public: {
          get: (name) => world.stores.public.get(name),
          put: async (name, body, contentType) => {
            written.push(name);
            await world.stores.public.put(name, body, contentType);
          },
          delete: (name) => world.stores.public.delete(name),
        },
      };

      const error = await rejectionOf(
        change(season, 'announced', {
          context: seasonManager(world.person, [another]),
          stores: recording,
        }),
      );
      expect(error).toBeInstanceOf(SeasonError);
      expect(error).toMatchObject({ code: 'not_allowed' });
      expect(written).toEqual([]);
      expect(await world.visibilityOf(asset)).toBe('private');
      expect(await seasonRow(season)).toEqual(before);
      expect(await auditOf(season)).toEqual(entries);
    },
    LONG_TIMEOUT,
  );

  test(
    '17: a hero withdrawn before the mark makes the change stale, and the next call publishes it again (ruling 10)',
    async () => {
      const asset = await world.readyImage();
      const season = await newSeason();
      await setHero(season, asset);
      const before = await seasonRow(season);

      // Step 2 has published the hero; on a connection of its own, the hero is withdrawn just before the
      // mark's transaction takes the lock of public use.
      const wrap = beforeStatement('pg_advisory_xact_lock_shared', async () => {
        await withClient(world.database.urls.app, (other) =>
          withdrawAsset({ client: other, stores: world.stores, id: asset }),
        );
      });
      const error = await rejectionOf(change(season, 'announced', { wrap }));
      expect(error).toBeInstanceOf(SeasonError);
      expect(error).toMatchObject({ code: 'stale' });
      expect(await seasonRow(season)).toEqual(before);
      expect(await world.visibilityOf(asset)).toBe('private');

      const again = await change(season, 'announced');
      expect(again.season.state).toBe('announced');
      expect(again.published).toEqual([asset]);
      expect(await world.visibilityOf(asset)).toBe('public');
    },
    LONG_TIMEOUT,
  );
});
