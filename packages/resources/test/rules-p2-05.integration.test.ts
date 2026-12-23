/**
 * Rules of P2-05 (docs/hardening.md, "P2-05 — resources by level, songs, offline reading") that live in
 * packages/resources and the migration 0036_portal_resources.sql, written from their sentences. Four parts,
 * each in a block of its own: the rules of the database (public views, `asset_in_public_use`,
 * `resource_readable`, `portal_reach`, the song triggers, audio never public), the functions over a database
 * (`setAccess`, `publishResource`, `setItem`, `deleteResource`, `removeLyrics`, the set list), and the pure
 * functions (`lyricsInput`, `videoInput`, the joins of two readings). Every value is invented.
 */
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { withClient } from '../../db/src/client.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MediaClient } from '../../media/src/assets.ts';
import { directoryStore, type MediaStores } from '../../media/src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import { ResourceError } from '../src/errors.ts';
import { SETLIST_MAX, LYRICS_MAX } from '../src/limits.ts';
import {
  type ChangeResult,
  deleteResource,
  publishResource,
  setAccess,
  setItem,
} from '../src/publish.ts';
import { addToSetlist, getSetlist, moveInSetlist, removeFromSetlist } from '../src/setlist.ts';
import { removeLyrics, setAudio, setLyrics } from '../src/song.ts';
import { createResource, getResource, type Resource, setSeasons } from '../src/store.ts';
import { lyricsInput, videoInput } from '../src/input.ts';
import {
  joinResources,
  joinSeasons,
  joinSetlists,
  type PortalResource,
  type PortalSeason,
  type PortalSetlistEntry,
} from '../src/portal.ts';

describe('P2-05 the database', () => {
  const LONG_TIMEOUT = 120_000;
  const CHECK_VIOLATION = '23514';

  let database: MigratedDatabase;

  beforeAll(async () => {
    database = await migratedDatabase();
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await database.drop();
  }, LONG_TIMEOUT);

  // ---------------------------------------------------------------------------------------------------------
  // Contexts and connections
  // ---------------------------------------------------------------------------------------------------------

  interface Hand {
    person?: string;
    purpose?: string;
    permissions?: readonly string[];
    seasons?: readonly string[];
    teams?: readonly string[];
  }

  async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
    await client.query(
      `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
            set_config('platform.teams', $5, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
      [
        hand.person ?? '',
        hand.purpose ?? '',
        (hand.permissions ?? []).join(','),
        (hand.seasons ?? []).join(','),
        (hand.teams ?? []).join(','),
      ],
    );
  }

  /**
   * Runs `setup` as the superuser outside every context, then `work` as `role` in the context `hand`, in one
   * transaction that is rolled back.
   */
  async function inContext<T>(
    hand: Hand,
    setup: (client: pg.Client) => Promise<void>,
    work: (client: pg.Client) => Promise<T>,
    role = 'app_rw',
  ): Promise<T> {
    return withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      try {
        await setup(client);
        await client.query(`set local role ${role}`);
        await writeContext(client, hand);
        return await work(client);
      } finally {
        await client.query('rollback');
      }
    });
  }

  interface Refusal {
    code: string | undefined;
    constraint: string | undefined;
  }

  /** `work` on a savepoint: its refusal, or null when it went through. */
  async function refusalOf(
    client: pg.Client,
    work: () => Promise<unknown>,
  ): Promise<Refusal | null> {
    await client.query('savepoint refusal');
    try {
      await work();
      await client.query('release savepoint refusal');
      return null;
    } catch (error) {
      await client.query('rollback to savepoint refusal');
      const { code, constraint } = error as { code?: string; constraint?: string };
      return { code, constraint };
    }
  }

  const nothing = (): Promise<void> => Promise.resolve();

  async function scalar<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T> {
    const result = await client.query<{ v: T }>(text, values);
    const [row] = result.rows;
    if (row === undefined) throw new Error('no row');
    return row.v;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Rows the superuser writes
  // ---------------------------------------------------------------------------------------------------------

  async function addSeason(client: pg.Client, state: string): Promise<string> {
    return scalar<string>(
      client,
      `insert into season (slug, name, kind, time_zone, state,
                         registration_opens_on, registration_closes_on, starts_on, ends_on)
     values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Chisinau', $2,
             current_date + 200, current_date + 260, current_date + 300, current_date + 310)
     returning id::text as v`,
      [`example-${randomBytes(5).toString('hex')}`, state],
    );
  }

  async function addTeam(client: pg.Client, season: string): Promise<string> {
    const location = await scalar<string>(
      client,
      `insert into location (name) values ('Example Meadow ' || gen_random_uuid()::text) returning id::text as v`,
    );
    return scalar<string>(
      client,
      `insert into team (season_id, location_id, name) values ($1, $2, 'Example Lakeside')
     returning id::text as v`,
      [season, location],
    );
  }

  interface AssetOptions {
    kind: 'pdf' | 'audio';
    visibility?: 'private' | 'public';
  }

  async function addAsset(client: pg.Client, options: AssetOptions): Promise<string> {
    const isPublic = options.visibility === 'public';
    return scalar<string>(
      client,
      `insert into media_asset (kind, content_type, hash, byte_size, state, visibility, public_name,
                             published_at)
     values ($1, $2, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 10, 'ready', $3,
             case when $4 and $1 = 'pdf' then md5(gen_random_uuid()::text) || '.pdf' end,
             case when $4 then now() end)
     returning id::text as v`,
      [
        options.kind,
        options.kind === 'pdf' ? 'application/pdf' : 'audio/mpeg',
        isPublic ? 'public' : 'private',
        isPublic,
      ],
    );
  }

  interface ResourceOptions {
    kind?: 'lesson' | 'song';
    access?: 'public' | 'missionaries' | 'leaders';
    published?: boolean;
    seasons?: readonly string[];
    /** A link item in English. */
    link?: boolean;
    /** A PDF item in Romanian. */
    pdf?: string;
    lyrics?: readonly ('en' | 'ro' | 'es')[];
  }

  async function addResource(client: pg.Client, options: ResourceOptions = {}): Promise<string> {
    const kind = options.kind ?? 'lesson';
    const id = await scalar<string>(
      client,
      `insert into resource (kind, title, position, access_level, published_at)
     values ($1, '{"en":"Example resource"}'::jsonb,
             (select coalesce(max(position), 0) + 1 from resource where kind = $1), $2,
             case when $3 then now() end)
     returning id::text as v`,
      [kind, options.access ?? 'public', options.published ?? true],
    );
    for (const season of options.seasons ?? []) {
      await client.query(`insert into resource_season (resource_id, season_id) values ($1, $2)`, [
        id,
        season,
      ]);
    }
    if (options.link === true) {
      await client.query(
        `insert into resource_item (resource_id, locale, url) values ($1, 'en', 'https://example.org/a')`,
        [id],
      );
    }
    if (options.pdf !== undefined) {
      await client.query(
        `insert into resource_item (resource_id, locale, asset_id) values ($1, 'ro', $2)`,
        [id, options.pdf],
      );
    }
    if (kind === 'song') {
      await client.query(`insert into song (resource_id) values ($1)`, [id]);
    }
    for (const locale of options.lyrics ?? []) {
      await client.query(
        `insert into song_lyrics (resource_id, locale, lyrics) values ($1, $2, 'Line one')`,
        [id, locale],
      );
    }
    return id;
  }

  // ---------------------------------------------------------------------------------------------------------
  // The public site reads the public level alone
  // ---------------------------------------------------------------------------------------------------------

  describe('P2-05: a resource below the public level is in no public view', () => {
    test(
      'resource_public, resource_season_public and resource_item_public give the public resource and neither of the others',
      async () => {
        const ids = { publicOne: '', missionaries: '', leaders: '' };
        const rows = await inContext(
          {},
          async (client) => {
            const season = await addSeason(client, 'announced');
            for (const [key, access] of [
              ['publicOne', 'public'],
              ['missionaries', 'missionaries'],
              ['leaders', 'leaders'],
            ] as const) {
              const asset = await addAsset(client, { kind: 'pdf', visibility: 'public' });
              ids[key] = await addResource(client, {
                access,
                seasons: [season],
                link: true,
                pdf: asset,
              });
            }
          },
          async (client) => ({
            resources: (
              await client.query<{ id: string }>(`select id::text as id from resource_public`)
            ).rows.map((row) => row.id),
            seasons: (
              await client.query<{ id: string }>(
                `select resource_id::text as id from resource_season_public`,
              )
            ).rows.map((row) => row.id),
            items: (
              await client.query<{ id: string }>(
                `select resource_id::text as id from resource_item_public`,
              )
            ).rows.map((row) => row.id),
          }),
          'web_ro',
        );
        // The control: the public resource is in each view, so a view that gave nothing would not pass.
        expect(rows.resources).toEqual([ids.publicOne]);
        expect(rows.seasons).toEqual([ids.publicOne]);
        expect([...new Set(rows.items)]).toEqual([ids.publicOne]);
        expect(rows.items).toHaveLength(2);
      },
      LONG_TIMEOUT,
    );
  });

  describe('P2-05: asset_in_public_use counts a PDF only for a published resource at the public level', () => {
    test(
      'the PDF of a published public resource is in public use; that of a lower level or of an unpublished one is not',
      async () => {
        const assets = { publicOne: '', missionaries: '', leaders: '', unpublished: '' };
        const used = await inContext(
          {},
          async (client) => {
            for (const [key, access, published] of [
              ['publicOne', 'public', true],
              ['missionaries', 'missionaries', true],
              ['leaders', 'leaders', true],
              ['unpublished', 'public', false],
            ] as const) {
              assets[key] = await addAsset(client, { kind: 'pdf', visibility: 'public' });
              await addResource(client, { access, published, link: true, pdf: assets[key] });
            }
          },
          async (client) => {
            const answers: Record<string, boolean> = {};
            for (const [key, asset] of Object.entries(assets)) {
              answers[key] = await scalar<boolean>(
                client,
                `select asset_in_public_use($1::uuid) as v`,
                [asset],
              );
            }
            return answers;
          },
          'app_rw',
        );
        expect(used).toEqual({
          publicOne: true,
          missionaries: false,
          leaders: false,
          unpublished: false,
        });
      },
      LONG_TIMEOUT,
    );
  });

  // ---------------------------------------------------------------------------------------------------------
  // resource_readable and portal_reach
  // ---------------------------------------------------------------------------------------------------------

  const PERSON = '5ca1e001-0000-4000-8000-000000000001';

  /** A context made for `purpose` that holds `permissions` for the whole organisation. */
  function org(purpose: string, ...permissions: string[]): Hand {
    return { person: PERSON, purpose, permissions };
  }

  interface Scene {
    season: string;
    otherSeason: string;
    draftSeason: string;
    team: string;
    otherTeam: string;
    publicOne: string;
    missionaries: string;
    leaders: string;
    unpublished: string;
    tagged: string;
    taggedElsewhere: string;
  }

  async function scene(client: pg.Client): Promise<Scene> {
    const season = await addSeason(client, 'preparation');
    const otherSeason = await addSeason(client, 'preparation');
    const draftSeason = await addSeason(client, 'draft');
    return {
      season,
      otherSeason,
      draftSeason,
      team: await addTeam(client, season),
      otherTeam: await addTeam(client, otherSeason),
      publicOne: await addResource(client, { link: true }),
      missionaries: await addResource(client, { access: 'missionaries', link: true }),
      leaders: await addResource(client, { access: 'leaders', link: true }),
      unpublished: await addResource(client, { published: false, link: true }),
      tagged: await addResource(client, { link: true, seasons: [season] }),
      taggedElsewhere: await addResource(client, { link: true, seasons: [otherSeason] }),
    };
  }

  let seen: Scene | undefined;

  function sceneOf(): Scene {
    if (seen === undefined) throw new Error('no scene');
    return seen;
  }

  async function readable(client: pg.Client, resource: string, season: string): Promise<boolean> {
    return scalar<boolean>(client, `select resource_readable($1::uuid, $2::uuid) as v`, [
      resource,
      season,
    ]);
  }

  describe('P2-05: resource_readable', () => {
    test(
      'a context made for portal.read opens the public and missionaries levels, published and untagged or tagged with the season, and not the leaders level',
      async () => {
        const answers = await inContext(
          org('portal.read', 'portal.read'),
          async (client) => {
            seen = await scene(client);
          },
          async (client) => {
            const s = sceneOf();
            return {
              publicOne: await readable(client, s.publicOne, s.season),
              missionaries: await readable(client, s.missionaries, s.season),
              leaders: await readable(client, s.leaders, s.season),
              unpublished: await readable(client, s.unpublished, s.season),
              tagged: await readable(client, s.tagged, s.season),
              taggedElsewhere: await readable(client, s.taggedElsewhere, s.season),
              taggedInItsSeason: await readable(client, s.taggedElsewhere, s.otherSeason),
              draftSeason: await readable(client, s.publicOne, s.draftSeason),
            };
          },
        );
        expect(answers).toEqual({
          publicOne: true,
          missionaries: true,
          leaders: false,
          unpublished: false,
          tagged: true,
          taggedElsewhere: false,
          taggedInItsSeason: true,
          draftSeason: false,
        });
      },
      LONG_TIMEOUT,
    );

    test(
      'a context made for teams.read opens the leaders level and no other',
      async () => {
        const answers = await inContext(
          org('teams.read', 'teams.read'),
          async (client) => {
            seen = await scene(client);
          },
          async (client) => {
            const s = sceneOf();
            return {
              leaders: await readable(client, s.leaders, s.season),
              publicOne: await readable(client, s.publicOne, s.season),
              missionaries: await readable(client, s.missionaries, s.season),
            };
          },
        );
        expect(answers).toEqual({ leaders: true, publicOne: false, missionaries: false });
      },
      LONG_TIMEOUT,
    );

    test(
      'a context made for any other permission opens nothing, whatever it holds',
      async () => {
        const answers = await inContext(
          org('content.manage', 'content.manage', 'portal.read', 'teams.read'),
          async (client) => {
            seen = await scene(client);
          },
          async (client) => {
            const s = sceneOf();
            return {
              publicOne: await readable(client, s.publicOne, s.season),
              leaders: await readable(client, s.leaders, s.season),
              open: await scalar<boolean>(client, `select resource_open($1::uuid) as v`, [
                s.publicOne,
              ]),
            };
          },
        );
        expect(answers).toEqual({ publicOne: false, leaders: false, open: false });
      },
      LONG_TIMEOUT,
    );

    test(
      'a context made for portal.read that holds nothing opens no season',
      async () => {
        const answers = await inContext(
          { person: PERSON, purpose: 'portal.read', permissions: [] },
          async (client) => {
            seen = await scene(client);
          },
          async (client) => {
            const s = sceneOf();
            return { publicOne: await readable(client, s.publicOne, s.season) };
          },
        );
        expect(answers).toEqual({ publicOne: false });
      },
      LONG_TIMEOUT,
    );
  });

  describe('P2-05: portal_reach', () => {
    test(
      'a team-scoped teams.read context reaches the season of its team and no other season',
      async () => {
        const answers = await withClient(database.urls.admin, async (client) => {
          await client.query('begin');
          try {
            const s = await scene(client);
            await client.query(`set local role app_rw`);
            await writeContext(client, {
              person: PERSON,
              purpose: 'teams.read',
              permissions: [],
              teams: [s.team],
            });
            return {
              own: await scalar<boolean>(
                client,
                `select portal_reach('teams.read', $1::uuid) as v`,
                [s.season],
              ),
              other: await scalar<boolean>(
                client,
                `select portal_reach('teams.read', $1::uuid) as v`,
                [s.otherSeason],
              ),
              leaders: await readable(client, s.leaders, s.season),
              leadersElsewhere: await readable(client, s.leaders, s.otherSeason),
            };
          } finally {
            await client.query('rollback');
          }
        });
        expect(answers).toEqual({
          own: true,
          other: false,
          leaders: true,
          leadersElsewhere: false,
        });
      },
      LONG_TIMEOUT,
    );

    test(
      'a team held under a context made for another permission reaches nothing',
      async () => {
        const answers = await withClient(database.urls.admin, async (client) => {
          await client.query('begin');
          try {
            const s = await scene(client);
            await client.query(`set local role app_rw`);
            await writeContext(client, {
              person: PERSON,
              purpose: 'portal.read',
              permissions: [],
              teams: [s.team],
            });
            return {
              teams: await scalar<boolean>(
                client,
                `select portal_reach('teams.read', $1::uuid) as v`,
                [s.season],
              ),
            };
          } finally {
            await client.query('rollback');
          }
        });
        expect(answers).toEqual({ teams: false });
      },
      LONG_TIMEOUT,
    );
  });

  // ---------------------------------------------------------------------------------------------------------
  // Songs
  // ---------------------------------------------------------------------------------------------------------

  const MANAGE: Hand = org('content.manage', 'content.manage');

  describe('P2-05: song_guard and resource_song_kind', () => {
    test(
      'a song row is refused for a resource that is not of the kind song, and taken for one that is',
      async () => {
        const result = await inContext(MANAGE, nothing, async (client) => {
          await client.query(`reset role`);
          const lesson = await addResource(client, { kind: 'lesson', published: false });
          const song = await addResource(client, { kind: 'song', published: false });
          await client.query('delete from song where resource_id = $1', [song]);
          await client.query(`set local role app_rw`);
          return {
            lesson: await refusalOf(client, () =>
              client.query(`insert into song (resource_id) values ($1)`, [lesson]),
            ),
            song: await refusalOf(client, () =>
              client.query(`insert into song (resource_id) values ($1)`, [song]),
            ),
          };
        });
        expect(result.lesson).toEqual({ code: CHECK_VIOLATION, constraint: 'song_guard' });
        expect(result.song).toBeNull();
      },
      LONG_TIMEOUT,
    );

    test(
      'a song names an audio file and refuses a PDF, on insert and on update',
      async () => {
        const result = await inContext(MANAGE, nothing, async (client) => {
          await client.query(`reset role`);
          const song = await addResource(client, { kind: 'song', published: false });
          const pdf = await addAsset(client, { kind: 'pdf' });
          const audio = await addAsset(client, { kind: 'audio' });
          await client.query(`set local role app_rw`);
          return {
            pdf: await refusalOf(client, () =>
              client.query(`update song set audio_asset_id = $2 where resource_id = $1`, [
                song,
                pdf,
              ]),
            ),
            audio: await refusalOf(client, () =>
              client.query(`update song set audio_asset_id = $2 where resource_id = $1`, [
                song,
                audio,
              ]),
            ),
          };
        });
        expect(result.pdf).toEqual({ code: CHECK_VIOLATION, constraint: 'song_audio' });
        expect(result.audio).toBeNull();
      },
      LONG_TIMEOUT,
    );

    test(
      'a resource that holds the rows of a song keeps its kind; one without them changes it',
      async () => {
        const result = await inContext(MANAGE, nothing, async (client) => {
          await client.query(`reset role`);
          const withRows = await addResource(client, { kind: 'song', published: false });
          const without = await addResource(client, { kind: 'song', published: false });
          await client.query('delete from song where resource_id = $1', [without]);
          await client.query(`set local role app_rw`);
          return {
            withRows: await refusalOf(client, () =>
              client.query(`update resource set kind = 'lesson', position = 90 where id = $1`, [
                withRows,
              ]),
            ),
            without: await refusalOf(client, () =>
              client.query(`update resource set kind = 'lesson', position = 91 where id = $1`, [
                without,
              ]),
            ),
          };
        });
        expect(result.withRows).toEqual({
          code: CHECK_VIOLATION,
          constraint: 'resource_song_kind',
        });
        expect(result.without).toBeNull();
      },
      LONG_TIMEOUT,
    );
  });

  describe('P2-05: a published song without items stays visible with lyrics', () => {
    async function visibleAt(
      client: pg.Client,
      work: () => Promise<unknown>,
    ): Promise<Refusal | null> {
      return refusalOf(client, async () => {
        await work();
        await client.query(`set constraints all immediate`);
      });
    }

    test(
      'a published song with lyrics and no item is visible; with its last lyrics deleted it is refused',
      async () => {
        const result = await inContext(MANAGE, nothing, async (client) => {
          await client.query(`reset role`);
          const withLyrics = await addResource(client, { kind: 'song', lyrics: ['en'] });
          const twoLanguages = await addResource(client, { kind: 'song', lyrics: ['en', 'ro'] });
          const bare = await addResource(client, { kind: 'song', published: false });
          await client.query(`set local role app_rw`);
          return {
            kept: await visibleAt(client, () => client.query(`select 1`)),
            lastLyrics: await visibleAt(client, () =>
              client.query(`delete from song_lyrics where resource_id = $1`, [withLyrics]),
            ),
            oneOfTwo: await visibleAt(client, () =>
              client.query(`delete from song_lyrics where resource_id = $1 and locale = 'ro'`, [
                twoLanguages,
              ]),
            ),
            publishBare: await visibleAt(client, () =>
              client.query(`update resource set published_at = now() where id = $1`, [bare]),
            ),
          };
        });
        expect(result.kept).toBeNull();
        expect(result.lastLyrics).toEqual({
          code: CHECK_VIOLATION,
          constraint: 'resource_visible',
        });
        expect(result.oneOfTwo).toBeNull();
        expect(result.publishBare).toEqual({
          code: CHECK_VIOLATION,
          constraint: 'resource_visible',
        });
      },
      LONG_TIMEOUT,
    );

    test(
      'a published song with a link and no lyrics stays visible when its lyrics are deleted',
      async () => {
        const result = await inContext(MANAGE, nothing, async (client) => {
          await client.query(`reset role`);
          const id = await addResource(client, { kind: 'song', link: true, lyrics: ['en'] });
          await client.query(`set local role app_rw`);
          return visibleAt(client, () =>
            client.query(`delete from song_lyrics where resource_id = $1`, [id]),
          );
        });
        expect(result).toBeNull();
      },
      LONG_TIMEOUT,
    );
  });

  describe('P2-05: media_asset_audio_private', () => {
    test(
      'an audio asset is private; one marked public is refused, while a PDF may be public',
      async () => {
        const result = await inContext({}, nothing, async (client) => {
          await client.query(`reset role`);
          return {
            privateAudio: await refusalOf(client, () => addAsset(client, { kind: 'audio' })),
            publicAudio: await refusalOf(client, () =>
              addAsset(client, { kind: 'audio', visibility: 'public' }),
            ),
            publicPdf: await refusalOf(client, () =>
              addAsset(client, { kind: 'pdf', visibility: 'public' }),
            ),
          };
        });
        expect(result.privateAudio).toBeNull();
        expect(result.publicAudio).toEqual({
          code: CHECK_VIOLATION,
          constraint: 'media_asset_audio_private',
        });
        expect(result.publicPdf).toBeNull();
      },
      LONG_TIMEOUT,
    );
  });
});

describe('P2-05 the functions over a database', () => {
  type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

  const LONG_TIMEOUT = 120_000;

  let database: Migrated;
  let root: string;
  let stores: MediaStores;
  let person: string;
  let announced: string;
  let counter = 0;

  beforeAll(async () => {
    database = await migratedDatabase();
    root = await mkdtemp(join(tmpdir(), 'resources-p2-05-'));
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
    announced = await insertSeason('announced');
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await database.drop();
    await rm(root, { recursive: true, force: true });
  }, LONG_TIMEOUT);

  // ---------------------------------------------------------------------------------------------------------
  // Contexts, seasons, files and resources
  // ---------------------------------------------------------------------------------------------------------

  function manager(): Context {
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

  async function insertSeason(state: string): Promise<string> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into season (slug, name, kind, time_zone, state, featured, registration_opens_on,
                           registration_closes_on, starts_on, ends_on)
       values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Bucharest', $2, false,
               '2027-01-10', '2027-03-31', '2027-07-01', '2027-07-10')
       returning id`,
        [`example-${randomBytes(6).toString('hex')}`, state],
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error('no season');
      return row.id;
    });
  }

  function generatedPdf(): Buffer {
    counter += 1;
    return Buffer.from(
      `%PDF-1.4\n% example ${String(counter)}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
      'latin1',
    );
  }

  /** A few bytes that start with an ID3 tag, each different from the others. */
  function generatedAudio(): Buffer {
    counter += 1;
    return Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0]),
      Buffer.from(`example ${String(counter)}`, 'latin1'),
      Buffer.alloc(64),
    ]);
  }

  async function storedPdf(): Promise<string> {
    const result = await withClient(database.urls.app, (client) =>
      acceptUpload({ client, store: stores.private, body: generatedPdf(), kinds: ['pdf'] }),
    );
    expect(result.state).toBe('ready');
    return result.id;
  }

  async function storedAudio(): Promise<string> {
    const result = await withClient(database.urls.app, (client) =>
      acceptUpload({ client, store: stores.private, body: generatedAudio(), kinds: ['audio'] }),
    );
    expect(result.state).toBe('ready');
    return result.id;
  }

  async function newResource(kind: 'lesson' | 'song', seasons: string[] = []): Promise<Resource> {
    return withClient(database.urls.app, (client) =>
      withContext(client, manager(), async (inner) => {
        const created = await createResource(inner, {
          kind,
          title: { en: 'Example resource' },
          description: null,
        });
        if (seasons.length === 0) return created;
        return setSeasons(inner, { id: created.id, seasons, expected: created.version });
      }),
    );
  }

  async function resourceOf(id: string): Promise<Resource> {
    const found = await withClient(database.urls.app, (client) =>
      withContext(client, manager(), (inner) => getResource(inner, id)),
    );
    if (found === null) throw new Error('no such resource');
    return found;
  }

  function onApp<T>(work: (client: MediaClient) => Promise<T>, client?: MediaClient): Promise<T> {
    if (client !== undefined) return work(client);
    return withClient(database.urls.app, (opened) => work(opened));
  }

  function base(id: string, expected: number, client: MediaClient) {
    return { client, stores, context: manager(), id, expected };
  }

  function access(
    id: string,
    expected: number,
    level: 'public' | 'missionaries' | 'leaders',
    client?: MediaClient,
  ): Promise<ChangeResult> {
    return onApp(
      (opened) => setAccess({ ...base(id, expected, opened), input: { level, offline: false } }),
      client,
    );
  }

  function publish(id: string, expected: number): Promise<ChangeResult> {
    return onApp((client) => publishResource(base(id, expected, client)));
  }

  function setPdf(id: string, asset: string, expected: number): Promise<ChangeResult> {
    return onApp((client) =>
      setItem({ ...base(id, expected, client), locale: 'en', value: { asset } }),
    );
  }

  async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error('the promise was not rejected');
  }

  async function visibilityOf(asset: string): Promise<string | null> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ visibility: string }>(
        `select visibility from media_asset where id = $1`,
        [asset],
      );
      return result.rows[0]?.visibility ?? null;
    });
  }

  type NoticeListener = (notice: { code?: string | undefined }) => void;

  /** A connection that runs `before` ahead of each statement, and passes the server's notices on. */
  function watchedClient(
    client: pg.Client,
    before: (text: string) => Promise<void>,
  ): MediaClient & {
    on(event: 'notice', listener: NoticeListener): unknown;
    off(event: 'notice', listener: NoticeListener): unknown;
  } {
    return {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the shape of MediaClient's query
      async query<R = Record<string, unknown>>(text: string, values?: unknown[]) {
        await before(text);
        const result = await client.query(text, values);
        return { rows: result.rows as R[], rowCount: result.rowCount };
      },
      on(event: 'notice', listener: NoticeListener) {
        client.on(event, listener);
        return this;
      },
      off(event: 'notice', listener: NoticeListener) {
        client.off(event, listener);
        return this;
      },
    };
  }

  // ---------------------------------------------------------------------------------------------------------
  // setAccess, publishResource and setItem
  // ---------------------------------------------------------------------------------------------------------

  describe('P2-05: setAccess and the PDFs of a published resource', () => {
    test(
      'a resource published below the public level keeps its PDF private; going to public makes it public and leaving public withdraws it',
      async () => {
        const asset = await storedPdf();
        const created = await newResource('lesson', [announced]);
        const withLevel = await access(created.id, created.version, 'missionaries');
        const withItem = await setPdf(created.id, asset, withLevel.resource.version);
        const published = await publish(created.id, withItem.resource.version);

        // Below the public level nothing is made public by the publication.
        expect(published.published).toEqual([]);
        expect(await visibilityOf(asset)).toBe('private');

        const toPublic = await access(created.id, published.resource.version, 'public');
        expect(toPublic.published).toEqual([asset]);
        expect(toPublic.resource.access).toBe('public');
        expect(await visibilityOf(asset)).toBe('public');

        const away = await access(created.id, toPublic.resource.version, 'leaders');
        expect(away.withdrawn).toEqual([asset]);
        expect(away.resource.access).toBe('leaders');
        expect(await visibilityOf(asset)).toBe('private');
      },
      LONG_TIMEOUT,
    );

    test(
      'a resource published at the public level has its PDF made public by publishResource (the control of the one above)',
      async () => {
        const asset = await storedPdf();
        const created = await newResource('lesson', [announced]);
        const withItem = await setPdf(created.id, asset, created.version);
        const published = await publish(created.id, withItem.resource.version);
        expect(published.published).toEqual([asset]);
        expect(await visibilityOf(asset)).toBe('public');
      },
      LONG_TIMEOUT,
    );

    test(
      'setItem on a published resource below the public level leaves the new PDF private; at the public level it is made public',
      async () => {
        const first = await storedPdf();
        const second = await storedPdf();
        const lower = await newResource('lesson', [announced]);
        const lowered = await access(lower.id, lower.version, 'missionaries');
        const lowerItem = await setPdf(lower.id, first, lowered.resource.version);
        const lowerPublished = await publish(lower.id, lowerItem.resource.version);
        const lowerChanged = await setPdf(lower.id, second, lowerPublished.resource.version);
        expect(lowerChanged.published).toEqual([]);
        expect(await visibilityOf(second)).toBe('private');

        const third = await storedPdf();
        const fourth = await storedPdf();
        const open = await newResource('lesson', [announced]);
        const openItem = await setPdf(open.id, third, open.version);
        const openPublished = await publish(open.id, openItem.resource.version);
        const openChanged = await setPdf(open.id, fourth, openPublished.resource.version);
        expect(openChanged.published).toEqual([fourth]);
        expect(await visibilityOf(fourth)).toBe('public');
      },
      LONG_TIMEOUT,
    );

    test(
      'a failure of the mark withdraws again the PDFs setAccess made public before it, and leaves the level as it was',
      async () => {
        const asset = await storedPdf();
        const created = await newResource('lesson', [announced]);
        const lowered = await access(created.id, created.version, 'missionaries');
        const withItem = await setPdf(created.id, asset, lowered.resource.version);
        const published = await publish(created.id, withItem.resource.version);
        const failure = new Error('the audit entry was refused');

        const error = await withClient(database.urls.app, (client) => {
          const failing = watchedClient(client, (text) =>
            /insert\s+into\s+audit_event/i.test(text) ? Promise.reject(failure) : Promise.resolve(),
          );
          return rejectionOf(access(created.id, published.resource.version, 'public', failing));
        });

        expect(error).toBe(failure);
        expect(await visibilityOf(asset)).toBe('private');
        expect((await resourceOf(created.id)).access).toBe('missionaries');
        // The control: the same call without the failure makes the PDF public.
        const done = await access(created.id, published.resource.version, 'public');
        expect(done.published).toEqual([asset]);
        expect(await visibilityOf(asset)).toBe('public');
      },
      LONG_TIMEOUT,
    );

    test(
      'a version other than the one read is stale, and nothing changes; the version read is taken',
      async () => {
        const created = await newResource('lesson');
        const error = await rejectionOf(access(created.id, created.version + 1, 'leaders'));
        expect(error).toBeInstanceOf(ResourceError);
        expect(error).toMatchObject({ code: 'stale' });
        expect((await resourceOf(created.id)).access).toBe('public');
        const taken = await access(created.id, created.version, 'leaders');
        expect(taken.resource.access).toBe('leaders');
      },
      LONG_TIMEOUT,
    );
  });

  // ---------------------------------------------------------------------------------------------------------
  // Songs
  // ---------------------------------------------------------------------------------------------------------

  async function audioRows(asset: string): Promise<number> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ n: string }>(
        `select count(*)::text as n from media_asset where id = $1`,
        [asset],
      );
      return Number(result.rows[0]?.n);
    });
  }

  describe('P2-05: deleteResource deletes a song’s audio', () => {
    test(
      'the audio of a deleted song is deleted with it, and the audio of another song stays',
      async () => {
        const mine = await storedAudio();
        const other = await storedAudio();
        const song = await newResource('song');
        const otherSong = await newResource('song');
        const set = await onApp((client) =>
          setAudio({ ...base(song.id, song.version, client), asset: mine }),
        );
        await onApp((client) =>
          setAudio({ ...base(otherSong.id, otherSong.version, client), asset: other }),
        );

        const result = await onApp((client) =>
          deleteResource(base(song.id, set.resource.version, client)),
        );
        expect(result.deleted).toEqual([mine]);
        expect(await audioRows(mine)).toBe(0);
        expect(await audioRows(other)).toBe(1);
      },
      LONG_TIMEOUT,
    );
  });

  describe('P2-05: removeLyrics on a published song', () => {
    test(
      'the last lyrics of a published song with no item are refused with items; with another language or a link they are removed',
      async () => {
        const alone = await newResource('song', [announced]);
        const written = await withClient(database.urls.app, (client) =>
          withContext(client, manager(), async (inner) => {
            const one = await setLyrics(inner, {
              id: alone.id,
              expected: alone.version,
              input: { locale: 'en', lyrics: 'First line' },
            });
            return setLyrics(inner, {
              id: alone.id,
              expected: one.version,
              input: { locale: 'ro', lyrics: 'Prima linie' },
            });
          }),
        );
        const published = await publish(alone.id, written.version);
        expect(published.resource.publishedAt).not.toBeNull();

        const afterOne = await withClient(database.urls.app, (client) =>
          withContext(client, manager(), (inner) =>
            removeLyrics(inner, {
              id: alone.id,
              expected: published.resource.version,
              locale: 'ro',
            }),
          ),
        );
        const error = await withClient(database.urls.app, (client) =>
          rejectionOf(
            withContext(client, manager(), (inner) =>
              removeLyrics(inner, { id: alone.id, expected: afterOne.version, locale: 'en' }),
            ),
          ),
        );
        expect(error).toBeInstanceOf(ResourceError);
        expect(error).toMatchObject({ code: 'invalid', fields: ['items'] });
        const kept = await resourceOf(alone.id);
        expect(kept.version).toBe(afterOne.version);

        // The control: with a link beside them, the last lyrics may go.
        const withLink = await newResource('song', [announced]);
        await withClient(database.urls.admin, (client) =>
          client.query(
            `insert into resource_item (resource_id, locale, url) values ($1, 'en', 'https://example.org/a')`,
            [withLink.id],
          ),
        );
        const lyrics = await withClient(database.urls.app, (client) =>
          withContext(client, manager(), (inner) =>
            setLyrics(inner, {
              id: withLink.id,
              expected: withLink.version,
              input: { locale: 'en', lyrics: 'First line' },
            }),
          ),
        );
        const linkPublished = await publish(withLink.id, lyrics.version);
        const removed = await withClient(database.urls.app, (client) =>
          withContext(client, manager(), (inner) =>
            removeLyrics(inner, {
              id: withLink.id,
              expected: linkPublished.resource.version,
              locale: 'en',
            }),
          ),
        );
        expect(removed.version).toBeGreaterThan(linkPublished.resource.version);
      },
      LONG_TIMEOUT,
    );
  });

  // ---------------------------------------------------------------------------------------------------------
  // The set list
  // ---------------------------------------------------------------------------------------------------------

  async function listOf(season: string): Promise<string[]> {
    return withClient(database.urls.app, (client) =>
      withContext(client, manager(), async (inner) =>
        (await getSetlist(inner, season)).map((entry) => entry.resource),
      ),
    );
  }

  async function positionsOf(season: string): Promise<number[]> {
    return withClient(database.urls.app, (client) =>
      withContext(client, manager(), async (inner) =>
        (await getSetlist(inner, season)).map((entry) => entry.position),
      ),
    );
  }

  function inList<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
    return withClient(database.urls.app, (client) => withContext(client, manager(), work));
  }

  describe('P2-05: the set list', () => {
    test(
      'add puts a song last and never twice; move swaps neighbours; remove closes the gap',
      async () => {
        const season = await insertSeason('announced');
        const a = (await newResource('song')).id;
        const b = (await newResource('song')).id;
        const c = (await newResource('song')).id;
        for (const song of [a, b, c]) {
          await inList((client) => addToSetlist(client, { season, resource: song }));
        }
        expect(await listOf(season)).toEqual([a, b, c]);
        expect(await positionsOf(season)).toEqual([1, 2, 3]);

        await inList((client) => addToSetlist(client, { season, resource: a }));
        expect(await listOf(season)).toEqual([a, b, c]);

        await inList((client) => moveInSetlist(client, { season, resource: c, direction: 'up' }));
        expect(await listOf(season)).toEqual([a, c, b]);
        await inList((client) => moveInSetlist(client, { season, resource: a, direction: 'down' }));
        expect(await listOf(season)).toEqual([c, a, b]);
        // At either end a move changes nothing.
        await inList((client) => moveInSetlist(client, { season, resource: c, direction: 'up' }));
        await inList((client) => moveInSetlist(client, { season, resource: b, direction: 'down' }));
        expect(await listOf(season)).toEqual([c, a, b]);
        expect(await positionsOf(season)).toEqual([1, 2, 3]);

        await inList((client) => removeFromSetlist(client, { season, resource: c }));
        expect(await listOf(season)).toEqual([a, b]);
        expect(await positionsOf(season)).toEqual([1, 2]);
      },
      LONG_TIMEOUT,
    );

    test(
      'a resource that is not a song is refused',
      async () => {
        const season = await insertSeason('announced');
        const lesson = (await newResource('lesson')).id;
        const song = (await newResource('song')).id;
        const error = await rejectionOf(
          inList((client) => addToSetlist(client, { season, resource: lesson })),
        );
        expect(error).toBeInstanceOf(ResourceError);
        expect(error).toMatchObject({ code: 'invalid', fields: ['resource'] });
        expect(await listOf(season)).toEqual([]);
        await inList((client) => addToSetlist(client, { season, resource: song }));
        expect(await listOf(season)).toEqual([song]);
      },
      LONG_TIMEOUT,
    );

    test(
      'the list stops at SETLIST_MAX songs',
      async () => {
        const season = await insertSeason('announced');
        const ids = await withClient(database.urls.admin, async (client) => {
          const made: string[] = [];
          for (let index = 0; index <= SETLIST_MAX; index += 1) {
            const inserted = await client.query<{ id: string }>(
              `insert into resource (kind, title, position)
             values ('song', '{"en":"Example song"}'::jsonb,
                     (select coalesce(max(position), 0) + 1 from resource where kind = 'song'))
             returning id`,
            );
            const [row] = inserted.rows;
            if (row === undefined) throw new Error('no song');
            await client.query(`insert into song (resource_id) values ($1)`, [row.id]);
            made.push(row.id);
          }
          for (const [index, id] of made.slice(0, SETLIST_MAX - 1).entries()) {
            await client.query(
              `insert into season_setlist (season_id, resource_id, position) values ($1, $2, $3)`,
              [season, id, index + 1],
            );
          }
          return made;
        });
        const last = ids[SETLIST_MAX - 1];
        const over = ids[SETLIST_MAX];
        if (last === undefined || over === undefined) throw new Error('no songs');
        const filled = await inList((client) => addToSetlist(client, { season, resource: last }));
        expect(filled).toHaveLength(SETLIST_MAX);
        const error = await rejectionOf(
          inList((client) => addToSetlist(client, { season, resource: over })),
        );
        expect(error).toBeInstanceOf(ResourceError);
        expect(error).toMatchObject({ code: 'invalid', fields: ['setlist'] });
        expect(await listOf(season)).toHaveLength(SETLIST_MAX);
      },
      LONG_TIMEOUT,
    );
  });
});

describe('P2-05 the pure functions', () => {
  describe('P2-05: lyricsInput', () => {
    test('takes lyrics alone, with the chords as none', () => {
      const parsed = lyricsInput.safeParse({ locale: 'en', lyrics: 'Line one\nLine two' });
      expect(parsed.success).toBe(true);
      expect(parsed.data).toEqual({ locale: 'en', lyrics: 'Line one\nLine two', chords: null });
    });

    test('takes chords beside the lyrics and reads blank chords as none', () => {
      expect(lyricsInput.parse({ locale: 'ro', lyrics: 'Text', chords: 'G  C' }).chords).toBe(
        'G  C',
      );
      expect(lyricsInput.parse({ locale: 'ro', lyrics: 'Text', chords: '   ' }).chords).toBeNull();
    });

    test('refuses lyrics that are missing or blank', () => {
      expect(lyricsInput.safeParse({ locale: 'en' }).success).toBe(false);
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: ' \n ' }).success).toBe(false);
    });

    test('refuses a language out of the three', () => {
      expect(lyricsInput.safeParse({ locale: 'fr', lyrics: 'Text' }).success).toBe(false);
    });

    test('normalises the text: line endings to line feeds, both ends trimmed', () => {
      const parsed = lyricsInput.parse({ locale: 'es', lyrics: '  a\r\nb\rc  ' });
      expect(parsed.lyrics).toBe('a\nb\nc');
    });

    test('refuses markup and control characters in the lyrics and in the chords', () => {
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: 'a <b>bold</b> word' }).success).toBe(
        false,
      );
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: 'a\u0007b' }).success).toBe(false);
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: 'ok', chords: 'G<i>' }).success).toBe(
        false,
      );
    });

    test('takes LYRICS_MAX code points and refuses one more, counting an astral character once', () => {
      const edge = 'a'.repeat(LYRICS_MAX);
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: edge }).success).toBe(true);
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: `${edge}a` }).success).toBe(false);
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: edge, chords: edge }).success).toBe(
        true,
      );
      expect(
        lyricsInput.safeParse({ locale: 'en', lyrics: edge, chords: `${edge}a` }).success,
      ).toBe(false);
      const astral = '\u{1d11e}'.repeat(LYRICS_MAX);
      expect(lyricsInput.safeParse({ locale: 'en', lyrics: astral }).success).toBe(true);
    });
  });

  describe('P2-05: videoInput', () => {
    test('takes an https: address of another site, as written by the address parser', () => {
      expect(videoInput.parse('https://video.example.org/watch?v=1')).toBe(
        'https://video.example.org/watch?v=1',
      );
    });

    test('reads nothing or blank as none', () => {
      expect(videoInput.parse(undefined)).toBeNull();
      expect(videoInput.parse('   ')).toBeNull();
    });

    test('refuses a path of this site, an http: address and other schemes', () => {
      for (const value of [
        '/portal/resources',
        'http://video.example.org/a',
        'javascript:alert(1)',
        'ftp://video.example.org/a',
        'https://video.example.org/a b',
        'https://user:pass@video.example.org/a',
      ]) {
        expect(videoInput.safeParse(value).success, value).toBe(false);
      }
    });
  });

  function resource(id: string, kind: PortalResource['kind'], position: number): PortalResource {
    return {
      id,
      kind,
      title: { en: id },
      description: null,
      position,
      access: 'public',
      offline: false,
      version: 1,
      items: [],
      song: null,
    };
  }

  describe('P2-05: joinResources', () => {
    test('orders by the kinds, then by place, then by id', () => {
      const joined = joinResources([
        resource('c', 'game', 1),
        resource('b', 'song', 2),
        resource('a', 'song', 2),
        resource('d', 'lesson', 9),
        resource('e', 'song', 1),
      ]);
      expect(joined.map((r) => r.id)).toEqual(['d', 'e', 'a', 'b', 'c']);
    });

    test('keeps each resource once across two readings, and takes the second reading of it', () => {
      const first = [resource('a', 'lesson', 1), resource('b', 'song', 1)];
      const second = [
        { ...resource('b', 'song', 1), access: 'leaders' as const },
        resource('c', 'game', 1),
      ];
      const joined = joinResources(first, second);
      expect(joined.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    });

    test('gives nothing for nothing', () => {
      expect(joinResources([], [])).toEqual([]);
    });
  });

  describe('P2-05: joinSetlists', () => {
    const entry = (resourceId: string, position: number): PortalSetlistEntry => ({
      resource: resourceId,
      position,
      title: { en: resourceId },
    });

    test('orders by place and keeps each song once', () => {
      const joined = joinSetlists([entry('x', 2), entry('y', 1)], [entry('x', 2), entry('z', 3)]);
      expect(joined.map((e) => e.resource)).toEqual(['y', 'x', 'z']);
    });
  });

  describe('P2-05: joinSeasons', () => {
    const season = (id: string, slug: string, startsOn: string | null): PortalSeason => ({
      id,
      slug,
      name: { en: slug },
      state: 'announced',
      startsOn,
    });

    test('orders the newest start first, a season with no start last, ties by slug, each once', () => {
      const joined = joinSeasons(
        [season('1', 'b-camp', '2026-07-01'), season('2', 'old', '2025-07-01')],
        [
          season('1', 'b-camp', '2026-07-01'),
          season('3', 'a-camp', '2026-07-01'),
          season('4', 'none', null),
        ],
      );
      expect(joined.map((s) => s.slug)).toEqual(['a-camp', 'b-camp', 'old', 'none']);
    });
  });
});
