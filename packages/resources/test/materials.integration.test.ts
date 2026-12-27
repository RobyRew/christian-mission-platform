/**
 * What the page Materials reads and does in the store (docs/slices/P1-23.md, picture 34), over a database of its own: a song
 * let go over a place of the season's list stands there and those between move by one (`placeInSetlist`, POR-03), and the
 * languages a song has words in, with the size of its recording (`songFacts`). Every value is invented.
 */
import { randomBytes } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { addToSetlist, getSetlist, placeInSetlist } from '../src/setlist.ts';
import { songFacts } from '../src/song.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let person: string;

beforeAll(async () => {
  database = await migratedDatabase();
  person = await asAdmin((client) =>
    idOf(
      client,
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    ),
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

function asAdmin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

/** `work` in one transaction of a person who holds `content.manage`, as every action of the office. */
function asOffice<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const context: Context = {
    actor: {
      person,
      purpose: 'content.manage',
      permissions: ['content.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

async function idOf(client: pg.Client, text: string, values: unknown[] = []): Promise<string> {
  const [row] = (await client.query<{ id: string }>(text, values)).rows;
  if (row === undefined) throw new Error('no row');
  return row.id;
}

function addSeason(): Promise<string> {
  return asAdmin((client) =>
    idOf(
      client,
      `insert into season (slug, name, kind, time_zone, state, featured, registration_opens_on,
                           registration_closes_on, starts_on, ends_on)
       values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Bucharest', 'announced', false,
               '2027-01-10', '2027-03-31', '2027-07-01', '2027-07-10')
       returning id`,
      [`example-${randomBytes(6).toString('hex')}`],
    ),
  );
}

function addSong(title: string): Promise<string> {
  return asAdmin((client) =>
    idOf(
      client,
      `insert into resource (kind, title, position)
       values ('song', jsonb_build_object('en', $1::text),
               (select coalesce(max(position), 0) + 1 from resource where kind = 'song'))
       returning id`,
      [title],
    ),
  );
}

/** A season with `count` songs in its list, in the order they are given back. */
async function listed(count: number): Promise<{ season: string; songs: string[] }> {
  const season = await addSeason();
  const songs: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    songs.push(await addSong(`Example song ${String(index)}`));
  }
  for (const resource of songs) {
    await asOffice((client) => addToSetlist(client, { season, resource }));
  }
  return { season, songs };
}

/** The numbers the songs were given in, in the order of the list, beside the places it stores. */
async function orderOf(season: string, songs: readonly string[]): Promise<[number, number][]> {
  const list = await asOffice((client) => getSetlist(client, season));
  return list.map((entry) => [songs.indexOf(entry.resource) + 1, entry.position]);
}

function place(season: string, resource: string | undefined, position: number): Promise<unknown> {
  if (resource === undefined) throw new Error('no song');
  return asOffice((client) => placeInSetlist(client, { season, resource, position }));
}

function changesOf(season: string): Promise<number> {
  return asAdmin(async (client) => {
    const result = await client.query<{ count: string }>(
      `select count(*) from audit_event where action = 'season.setlist' and entity_id = $1`,
      [season],
    );
    return Number(result.rows[0]?.count);
  });
}

describe('a song put at a place of the list', () => {
  test(
    'stands there, and those between its place and that one move by one towards the place it left',
    async () => {
      const { season, songs } = await listed(5);

      await place(season, songs[4], 2);
      expect(await orderOf(season, songs)).toEqual([
        [1, 1],
        [5, 2],
        [2, 3],
        [3, 4],
        [4, 5],
      ]);

      await place(season, songs[0], 4);
      expect(await orderOf(season, songs)).toEqual([
        [5, 1],
        [2, 2],
        [3, 3],
        [1, 4],
        [4, 5],
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'goes last for a place past the end, and is recorded once for each change',
    async () => {
      const { season, songs } = await listed(3);
      const before = await changesOf(season);

      await place(season, songs[0], 900);
      expect((await orderOf(season, songs)).map(([song]) => song)).toEqual([2, 3, 1]);
      expect(await changesOf(season)).toBe(before + 1);

      // Its own place: nothing changes, and nothing is recorded.
      await place(season, songs[0], 3);
      await place(season, songs[0], 40);
      expect((await orderOf(season, songs)).map(([song]) => song)).toEqual([2, 3, 1]);
      expect(await changesOf(season)).toBe(before + 1);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused for a place below the first, for a song out of the list and for a season that is not there',
    async () => {
      const { season, songs } = await listed(2);
      const other = await addSong('Example song elsewhere');

      for (const position of [0, -1, 1.5, Number.NaN]) {
        await expect(place(season, songs[0], position)).rejects.toMatchObject({
          code: 'invalid',
          fields: ['position'],
        });
      }
      await expect(place(season, other, 1)).rejects.toMatchObject({ code: 'not_found' });
      await expect(
        place('5ca1e001-0000-4000-8000-000000000009', songs[0], 1),
      ).rejects.toMatchObject({ code: 'not_found' });
      expect((await orderOf(season, songs)).map(([song]) => song)).toEqual([1, 2]);
    },
    LONG_TIMEOUT,
  );

  test(
    'moves no song of another season',
    async () => {
      const { season, songs } = await listed(3);
      const next = await addSeason();
      for (const resource of songs) {
        await asOffice((client) => addToSetlist(client, { season: next, resource }));
      }

      await place(season, songs[2], 1);

      expect((await orderOf(season, songs)).map(([song]) => song)).toEqual([3, 1, 2]);
      expect((await orderOf(next, songs)).map(([song]) => song)).toEqual([1, 2, 3]);
    },
    LONG_TIMEOUT,
  );
});

describe('the facts of a song', () => {
  test(
    'are the languages it has words in, in the order English, Romanian, Spanish, and the size of its recording',
    async () => {
      const sung = await addSong('Example song with words');
      const silent = await addSong('Example song without words');
      const unknown = await addSong('Example song without rows');
      await asAdmin(async (client) => {
        const recording = await idOf(
          client,
          `insert into media_asset (kind, content_type, hash, byte_size, state, visibility)
           values ('audio', 'audio/mpeg', $1, 2400000, 'ready', 'private') returning id`,
          [randomBytes(32).toString('hex')],
        );
        await client.query(
          `insert into song (resource_id, audio_asset_id) values ($1, $2), ($3, null)`,
          [sung, recording, silent],
        );
        for (const locale of ['es', 'en', 'ro']) {
          await client.query(
            `insert into song_lyrics (resource_id, locale, lyrics) values ($1, $2, 'First line')`,
            [sung, locale],
          );
        }
      });

      const facts = await asOffice((client) => songFacts(client));

      expect(facts.get(sung)).toEqual({ words: ['en', 'ro', 'es'], audioBytes: 2_400_000 });
      expect(facts.get(silent)).toEqual({ words: [], audioBytes: null });
      expect(facts.has(unknown)).toBe(false);
    },
    LONG_TIMEOUT,
  );
});
