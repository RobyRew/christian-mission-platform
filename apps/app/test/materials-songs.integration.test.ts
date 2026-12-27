/**
 * A song put in the list of a season it does not belong to (docs/slices/P1-23.md, picture 34; POR-03), from the seed: the
 * office's list takes any song, and the database gives the people of a season none that is of other seasons alone
 * (`resource_readable`). The act gives the song the season with its place, in one transaction, and Undo takes both back.
 * Every value is invented.
 */
import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';

import { SEED_PEOPLE, SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import { SEED_TEAM_PEOPLE } from '../../../packages/db/src/seed/teams.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { loadResources } from '../src/components/portal-resources/load.ts';
import { performSetlistAction } from '../src/components/setlists/actions.ts';

const LONG_TIMEOUT = 180_000;

describe('a song of another season in the list of this one', () => {
  let database: MigratedDatabase;
  let app: pg.Pool;
  /** Ana, who changes the materials, and Nadia, who goes. */
  let ana: Actor;
  let nadia: Actor;
  let season: string;
  let past: string;
  let song: string;

  beforeAll(async () => {
    database = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: database.urls.admin });
    app = createPool(database.urls.app, 2);
    const actorOf = async (
      people: readonly { id: string; accountSub?: string | null | undefined }[],
      account: string,
    ): Promise<Actor> => {
      const person = people.find((each) => each.accountSub === account)?.id;
      const actor =
        person === undefined ? undefined : await loadActor(app, person, { secondFactor: true });
      if (actor === undefined) throw new Error(`The seed holds no ${account}`);
      return actor;
    };
    ana = await actorOf(SEED_PEOPLE, 'user-ana');
    nadia = await actorOf(SEED_TEAM_PEOPLE, 'user-nadia');
    const archived = SEED_SEASONS.find((each) => each.state === 'archived')?.id;
    const standing = (await loadResources(app, nadia, null)).season?.id;
    if (archived === undefined || standing === undefined) throw new Error('The seed has no season');
    past = archived;
    season = standing;
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await app.end();
    await database.drop();
  }, LONG_TIMEOUT);

  beforeEach(async () => {
    song = randomUUID();
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await client.query(
        `insert into resource (id, kind, title, position, access_level, published_at)
         values ($1, 'song', '{"en":"Example song of another year"}'::jsonb,
                 (select coalesce(max(position), 0) + 1 from resource where kind = 'song'), 'public', now())`,
        [song],
      );
      await client.query('insert into song (resource_id) values ($1)', [song]);
      await client.query(
        `insert into song_lyrics (resource_id, locale, lyrics) values ($1, 'en', 'Example words')`,
        [song],
      );
      await client.query(`insert into resource_season (resource_id, season_id) values ($1, $2)`, [
        song,
        past,
      ]);
      await client.query('commit');
    });
  });

  /** Whether whoever goes has the song in the list of the season, and among its materials. */
  const nadiaHas = async (): Promise<{ list: boolean; materials: boolean }> => {
    const { setlist, resources } = await loadResources(app, nadia, season);
    return {
      list: setlist.some((entry) => entry.resource === song),
      materials: resources.some((each) => each.id === song),
    };
  };
  const seasonsOf = async (): Promise<string[]> =>
    withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ season_id: string }>(
        'select season_id from resource_season where resource_id = $1',
        [song],
      );
      return rows.map((row) => row.season_id).toSorted();
    });

  test(
    'is read by the people of the season once it is in, and by none of them after Undo',
    async () => {
      expect(await nadiaHas()).toEqual({ list: false, materials: false });

      const added = await performSetlistAction(app, {
        actor: ana,
        action: { action: 'add', season, resource: song, position: undefined },
      });
      expect(added).toMatchObject({ action: 'add', tagged: true });
      expect(await seasonsOf()).toEqual([past, season].toSorted());
      expect(await nadiaHas()).toEqual({ list: true, materials: true });

      await performSetlistAction(app, {
        actor: ana,
        action: { action: 'remove', season, resource: song, tag: true },
      });
      expect(await seasonsOf()).toEqual([past]);
      expect(await nadiaHas()).toEqual({ list: false, materials: false });
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps its seasons when the list refuses it',
    async () => {
      const add = (): Promise<unknown> =>
        performSetlistAction(app, {
          actor: ana,
          action: { action: 'add', season: randomUUID(), resource: song, position: undefined },
        });
      await expect(add()).rejects.toMatchObject({ code: 'not_found' });
      expect(await seasonsOf()).toEqual([past]);
    },
    LONG_TIMEOUT,
  );
});
