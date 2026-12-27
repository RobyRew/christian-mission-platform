/**
 * What the readers' Materials read from the seed (docs/slices/P1-22.md, 3.13 and repair 16; docs/slices/P2-05.md, choices
 * 1 to 3 and 8), as the seed's team leader whose role is not active yet, for whom the database opens what a
 * missionary reads:
 *
 * - a season is the same named by its slug, as whoever goes has it, and by its id, as the office's frame has it;
 * - every address the page counts by stands in the list a device keeps: one that did not would never be saved, and the
 *   page would ask for "the rest" for ever;
 * - what is for leaders, or not marked for phones, is in neither;
 *   the assistant leader of the same team, whose role is active, has the first in both;
 * - an account that holds no role has no season, no material and nothing to keep, also by the address of one;
 * - the kept list has the songs of the season the page opens with.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool } from '@platform/db/client';

import { SEED_RESOURCES } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import { SEED_TEAM_PEOPLE, SEED_TEAM_ROLES } from '../../../packages/db/src/seed/teams.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { keptAddresses } from '../src/components/portal-resources/kept.ts';
import {
  loadOffline,
  loadOfflineSetlist,
  loadResource,
  loadResources,
} from '../src/components/portal-resources/load.ts';

const LONG_TIMEOUT = 180_000;

describe('the materials of whoever goes, from the seed', () => {
  let database: MigratedDatabase;
  let app: pg.Pool;
  let nadia: Actor;

  beforeAll(async () => {
    database = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: database.urls.admin });
    app = createPool(database.urls.app, 2);
    const person = SEED_TEAM_PEOPLE.find((each) => each.accountSub === 'user-nadia')?.id;
    if (person === undefined) throw new Error('The seed holds no Nadia');
    const loaded = await loadActor(app, person, { secondFactor: false });
    if (loaded === undefined) throw new Error('Nadia of the seed is missing');
    nadia = loaded;
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await app.end();
    await database.drop();
  }, LONG_TIMEOUT);

  /** The seed's resources by a level, or by the mark for phones. */
  const ofSeed = (which: (each: (typeof SEED_RESOURCES)[number]) => boolean): Set<string> =>
    new Set(SEED_RESOURCES.filter(which).map((each) => each.id));

  test(
    'a season is the same named by its slug and by its id, and the one that stands when neither is known',
    async () => {
      const standing = await loadResources(app, nadia, null);
      const { season } = standing;
      if (season === undefined) throw new Error('Nadia has no season');
      expect(standing.resources.length).toBeGreaterThan(2);
      expect(await loadResources(app, nadia, season.slug)).toEqual(standing);
      expect(await loadResources(app, nadia, season.id)).toEqual(standing);
      expect(await loadResources(app, nadia, 'zebra')).toEqual(standing);
    },
    LONG_TIMEOUT,
  );

  test(
    'every address the page counts by is one the kept list names',
    async () => {
      const { resources } = await loadResources(app, nadia, null);
      const counted = resources.flatMap(keptAddresses);
      const named = new Set((await loadOffline(app, nadia)).flatMap(keptAddresses));
      expect(counted.length).toBeGreaterThan(0);
      expect(counted.filter((address) => !named.has(address))).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'what is for leaders is in neither, and what is not marked for phones is not kept',
    async () => {
      const read = (await loadResources(app, nadia, null)).resources.map((each) => each.id);
      const kept = (await loadOffline(app, nadia)).map((each) => each.id);
      const leaders = ofSeed((each) => each.accessLevel === 'leaders');
      const unmarked = ofSeed((each) => each.offline !== true);
      expect(leaders.size).toBeGreaterThan(0);
      expect([...read, ...kept].filter((id) => leaders.has(id))).toEqual([]);
      expect(kept.length).toBeGreaterThan(0);
      expect(kept.filter((id) => unmarked.has(id))).toEqual([]);
      // The control: one that is not marked is read all the same.
      expect(read.some((id) => unmarked.has(id))).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'who leads by an active role has what is for leaders, by its address and in the kept list as well',
    async () => {
      const iris = SEED_TEAM_ROLES.find((each) => each.role === 'assistant_leader' && each.active);
      const leader =
        iris === undefined
          ? undefined
          : await loadActor(app, iris.personId, { secondFactor: false });
      if (leader === undefined) throw new Error('The seed holds no assistant leader');
      const [forLeaders] = ofSeed((each) => each.accessLevel === 'leaders');
      if (forLeaders === undefined) throw new Error('The seed holds nothing for leaders');
      const has = async (actor: Actor): Promise<Record<string, boolean>> => ({
        list: (await loadResources(app, actor, null)).resources.some(({ id }) => id === forLeaders),
        kept: (await loadOffline(app, actor)).some(({ id }) => id === forLeaders),
        address: (await loadResource(app, actor, forLeaders)) !== null,
      });
      expect(await has(leader)).toEqual({ list: true, kept: true, address: true });
      expect(await has(nadia)).toEqual({ list: false, kept: false, address: false });
    },
    LONG_TIMEOUT,
  );

  test(
    'an account that holds no role has nothing, also by the slug of a season and the address of a material',
    async () => {
      const { season, resources } = await loadResources(app, nadia, null);
      const [first] = resources;
      if (season === undefined || first === undefined) throw new Error('Nadia reads nothing');
      const nobody: Actor = { ...nadia, assignments: [] };
      expect(await loadResources(app, nobody, season.slug)).toEqual({
        seasons: [],
        season: undefined,
        resources: [],
        setlist: [],
      });
      expect(await loadOffline(app, nobody)).toEqual([]);
      expect(await loadOfflineSetlist(app, nobody)).toEqual([]);
      expect(await loadResource(app, nobody, first.id)).toBeNull();
      expect(await loadResource(app, nadia, first.id)).not.toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'the kept list has the songs of the season the page opens with, in their order',
    async () => {
      const { setlist } = await loadResources(app, nadia, null);
      expect(setlist.length).toBeGreaterThan(1);
      expect(await loadOfflineSetlist(app, nadia)).toEqual(setlist);
    },
    LONG_TIMEOUT,
  );
});
