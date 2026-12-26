/**
 * The frame of the panel against the seeded database (src/panel/season.ts, src/panel/waiting.ts;
 * docs/slices/P1-22.md, section 2): the seasons each member of staff chooses among, the season a page's address
 * names, and the number beside Today, which is what the rows of Today say and never more. The staff are the seed's.
 */
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { placeOfPath } from '../src/panel/nav.ts';
import { QUEUE_KINDS, type QueueKind, readQueue } from '../src/panel/queue/queue.ts';
import { panelFrame } from '../src/panel/season.ts';
import { readWaits, waitsToday } from '../src/panel/waiting.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NAMES = ['Ana', 'Dan', 'Teo', 'Sam'] as const;

let database: MigratedDatabase;
let app: pg.Pool;
let past: { id: string; slug: string };
const staff = new Map<string, Actor>();

function actorNamed(name: string): Actor {
  const actor = staff.get(name);
  if (actor === undefined) throw new Error(`${name} was not loaded`);
  return actor;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  past = await withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ id: string; slug: string }>(
      `select id::text as id, slug from season where state = 'archived' order by starts_on desc limit 1`,
    );
    const [row] = rows;
    if (row === undefined) throw new Error('The seed holds no archived season');
    return row;
  });
  app = createPool(database.urls.app, 6);
  for (const name of NAMES) {
    const id = SEED_PEOPLE.find((person) => person.givenName === name)?.id ?? '';
    const actor = await loadActor(app, id, { secondFactor: true });
    if (actor === undefined) throw new Error(`${name} of the seed is missing`);
    staff.set(name, actor);
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

/** The frame of the page at `path` for `name`, as the layout reads it. */
function frameAt(name: string, path: string) {
  const url = new URL(path, 'https://app.example.org');
  const place = placeOfPath(url.pathname);
  if (place === undefined) throw new Error(`${path} is no page of the panel`);
  const locals = {
    requestId: 'example-request',
    services: () => ({ pool: app }),
  } as unknown as App.Locals;
  return panelFrame(locals, actorNamed(name), place, url);
}

describe('the season of the frame', () => {
  test('is the one on the website unasked, with the person’s own name', async () => {
    const frame = await frameAt('Ana', '/admin');
    expect(frame.name).toEqual({ given: 'Ana', family: 'Example' });
    expect(frame.season).toMatchObject({ id: SEASON, featured: true });
    expect(frame).toMatchObject({ carried: false, other: false });
    expect(frame.seasons.map((season) => season.id)).toContain(past.id);
  });

  test('is the one an address names, by its id, by its slug or in its path', async () => {
    for (const path of [
      `/admin/inbox?season=${past.id}`,
      `/admin/inbox?season=${past.slug}`,
      `/admin/seasons/${past.id}/state`,
    ]) {
      const frame = await frameAt('Ana', path);
      expect(frame.season?.id, path).toBe(past.id);
      expect(frame, path).toMatchObject({ carried: true, other: true });
    }
  });

  test('is the season of the record a page opens', async () => {
    const team = await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ id: string; season: string }>(
        `select id::text as id, season_id::text as season from team limit 1`,
      );
      return rows[0];
    });
    if (team === undefined) throw new Error('The seed holds no team');
    const frame = await frameAt('Ana', `/admin/seasons/${team.season}/teams/${team.id}`);
    expect(frame.season?.id).toBe(team.season);
  });

  test('is never one out of the person’s reach', async () => {
    const own = await frameAt('Sam', '/admin');
    expect(own.seasons.map((season) => season.id)).toEqual([SEASON]);
    const asked = await frameAt('Sam', `/admin?season=${past.id}`);
    expect(asked.season?.id).toBe(SEASON);
    expect(asked.carried).toBe(false);
  });
});

/** What stands in one row of Today for all of its kind, which is one thing to do. */
const ONE_ROW: readonly QueueKind[] = [
  'parents',
  'cash',
  'travel',
  'unplaced',
  'opening',
  'contributions',
  'jobs',
];
/** What waits in the organisation, whatever the season of the frame. */
const ORGANISATION: readonly QueueKind[] = [
  'requests',
  'messages',
  'testimonials',
  'pages',
  'materials',
  'jobs',
];

describe('the number beside Today', () => {
  test.each(NAMES)('for %s is what the rows of Today say', async (name) => {
    const actor = actorNamed(name);
    const { queue } = await readQueue(app, actor, SEASON, 'example-request');
    const things = (of: (kind: QueueKind) => boolean): number =>
      QUEUE_KINDS.filter(of).reduce((sum, kind) => {
        const read = queue[kind];
        if (read === 'failed') throw new Error(`${kind} was not read`);
        return sum + (ONE_ROW.includes(kind) ? Math.min(read?.count ?? 0, 1) : (read?.count ?? 0));
      }, 0);

    const waits = await readWaits(app, actor, 'example-request');
    expect(waits?.organisation).toBe(things((kind) => ORGANISATION.includes(kind)));
    expect(waits?.seasons.get(SEASON) ?? 0).toBe(things((kind) => !ORGANISATION.includes(kind)));
    expect(waitsToday(waits, SEASON)).toBe(things(() => true));
    // A season in the past asks for nothing.
    expect(waits?.seasons.get(past.id)).toBeUndefined();
  });

  test('is more than nothing for the System Admin of the seed', async () => {
    const waits = await readWaits(app, actorNamed('Ana'), 'example-request');
    expect(waits?.seasons.get(SEASON)).toBeGreaterThan(0);
    expect(waits?.organisation).toBeGreaterThan(0);
  });
});
