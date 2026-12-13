/**
 * The public resources' fixture (docs/slices/P1-08.md, acceptance tests 25 and 26): resources of its own in
 * the database of the fifth instance of the site (`WEB_HOME_ORIGIN`), which `restoreResources` writes back
 * before the spec's tests, whatever an earlier spec or run left.
 *
 * The rows follow what the seed is to hold ("The seed"): a lesson, a song and an unpublished planning
 * document tagged with the seeded 2027 season, a game tagged with the archived 2025 season and a game
 * without a tag. They carry ids and titles of their own, so that the spec reads them beside whatever the
 * seed writes, and two of them carry more than the seed does: the song has two generated PDFs (one under a
 * megabyte, one over), and the lesson a description with a line break, a blank line and a `{…}` written as
 * typed. Every text and address is invented; the links lead to example.org.
 *
 * The rows of the resource editor's browser test (acceptance test 32) are at the end of the file, written and
 * taken away by that spec alone.
 *
 * The resource tables have no guard that asks for a context (migrations/0017_resources.sql, decision 16),
 * so they are written through the superuser's address, as the seed writes them. A season's insert passes
 * its guard without a context; only a change of a season's row needs one.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { type Client, withClient } from '@platform/db/client';
import { SEED_SEASONS } from '@platform/db/seed/data';
import { publishAsset } from '@platform/media/publish';
import { directoryStore, type MediaStores } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';

import {
  HOME_FILES_DIR,
  HOME_PUBLIC_DIR,
  HOME_SEASON,
  homeDatabaseUrls,
  setFeaturedState,
} from './home-fixture.ts';

/** A text per language, English always there, as the tables hold it. */
export interface Words {
  en: string;
  ro?: string;
  es?: string;
}

/** The stores of the fifth instance: the same directories as the home fixture's. */
const STORES: MediaStores = {
  private: directoryStore(join(HOME_FILES_DIR, 'private')),
  public: directoryStore(HOME_PUBLIC_DIR),
};

const [SEEDED] = SEED_SEASONS;
if (SEEDED === undefined) throw new Error('The seed holds no season');
const SEEDED_ENGLISH = SEEDED.name['en'];
if (SEEDED_ENGLISH === undefined) throw new Error('The seeded season has no English name');

/** The seeded season, featured in `registration_open` by `restoreResources`. */
export const CURRENT_SEASON: { slug: string; name: Words } = {
  slug: SEEDED.slug,
  name: { ...SEEDED.name, en: SEEDED_ENGLISH },
};

/** The archived season of 2025, as the seed is to write it ("The seed"); written here when it is absent. */
const PAST_SEASON_ROW = {
  slug: 'summer-camps-2025',
  name: { en: 'Summer Camps 2025', ro: 'Tabere de vară 2025' },
  timeZone: 'Europe/Bucharest',
  registrationOpensOn: '2024-11-01',
  registrationClosesOn: '2025-05-31',
  startsOn: '2025-08-04',
  endsOn: '2025-08-15',
} as const;

export const PAST_SEASON_SLUG = PAST_SEASON_ROW.slug;

/** The sizes of the two generated PDFs: under a megabyte, and over one (decision 13, "As built" 5). */
export const PDF_BYTES = { small: 2_000, large: 1_500_000 } as const;

type Kind = 'lesson' | 'song' | 'planning' | 'game';
type Locale = 'en' | 'ro' | 'es';

interface FixtureItem {
  locale: Locale;
  /** An address, or the size of a generated PDF. */
  target: { url: string } | { pdfBytes: number };
}

export interface FixtureResource {
  id: string;
  kind: Kind;
  title: Words;
  description: Words | null;
  /** Far past the seed's places, so that the two never meet in the order of a kind. */
  position: number;
  published: boolean;
  /** The slugs of the seasons it is tagged with. */
  seasons: readonly string[];
  items: readonly FixtureItem[];
}

/** The lesson's description: two paragraphs, the first with a line break and a `{…}` as typed. */
export const LESSON_DESCRIPTION = {
  firstLine: 'Read it before {season.start} with your group.',
  secondLine: 'Bring a loaf to share at the end.',
  secondParagraph: 'Leaders find the questions on the last page.',
} as const;

export const LESSON: FixtureResource = {
  id: 'e2e08000-0000-4000-8000-000000000001',
  kind: 'lesson',
  title: { en: 'Harvest Lesson: Sharing Bread', ro: 'Lecția recoltei: pâinea împărțită' },
  description: {
    en: `${LESSON_DESCRIPTION.firstLine}\n${LESSON_DESCRIPTION.secondLine}\n\n${LESSON_DESCRIPTION.secondParagraph}`,
  },
  position: 901,
  published: true,
  seasons: [CURRENT_SEASON.slug],
  items: [
    { locale: 'en', target: { url: 'https://example.org/resources/e2e-harvest-lesson-en' } },
    { locale: 'ro', target: { url: 'https://example.org/resources/e2e-harvest-lesson-ro' } },
  ],
};

export const SONG: FixtureResource = {
  id: 'e2e08000-0000-4000-8000-000000000002',
  kind: 'song',
  title: {
    en: 'Morning Road Song',
    ro: 'Cântecul drumului de dimineață',
    es: 'Canción del camino de la mañana',
  },
  description: null,
  position: 902,
  published: true,
  seasons: [CURRENT_SEASON.slug],
  items: [
    { locale: 'en', target: { pdfBytes: PDF_BYTES.small } },
    { locale: 'ro', target: { pdfBytes: PDF_BYTES.large } },
  ],
};

export const PLANNING: FixtureResource = {
  id: 'e2e08000-0000-4000-8000-000000000003',
  kind: 'planning',
  title: { en: 'Camp Week Planning Sheet' },
  description: null,
  position: 903,
  published: false,
  seasons: [CURRENT_SEASON.slug],
  items: [{ locale: 'en', target: { url: 'https://example.org/resources/e2e-planning-sheet' } }],
};

export const PAST_GAME: FixtureResource = {
  id: 'e2e08000-0000-4000-8000-000000000004',
  kind: 'game',
  title: { en: 'Lantern Relay Game', ro: 'Ștafeta felinarelor' },
  description: null,
  position: 904,
  published: true,
  seasons: [PAST_SEASON_SLUG],
  items: [{ locale: 'en', target: { url: 'https://example.org/resources/e2e-lantern-relay' } }],
};

export const UNTAGGED_GAME: FixtureResource = {
  id: 'e2e08000-0000-4000-8000-000000000005',
  kind: 'game',
  title: { en: 'Rope Circle Game' },
  description: null,
  position: 905,
  published: true,
  seasons: [],
  items: [{ locale: 'en', target: { url: 'https://example.org/resources/e2e-rope-circle' } }],
};

export const FIXTURE_RESOURCES: readonly FixtureResource[] = [
  LESSON,
  SONG,
  PLANNING,
  PAST_GAME,
  UNTAGGED_GAME,
];

/** The address of a resource's item in `locale`, for an item that is a link. */
export function linkOf(resource: FixtureResource, locale: Locale): string {
  const item = resource.items.find((each) => each.locale === locale);
  if (item === undefined || !('url' in item.target)) {
    throw new Error(`${resource.title.en} has no link in ${locale}`);
  }
  return item.target.url;
}

/**
 * A generated PDF of exactly `bytes` bytes: a header the media library recognises, a comment of filler and
 * the end marker. Its text names the size, so that two sizes are two files with two hashes.
 */
export function generatedPdf(bytes: number): Uint8Array {
  const head = `%PDF-1.4\n% Generated for the resources test, ${String(bytes)} bytes\n%`;
  const tail = '\n%%EOF\n';
  const filler = bytes - head.length - tail.length;
  if (filler < 0) throw new RangeError('A generated PDF is longer than its header');
  return new TextEncoder().encode(`${head}${'x'.repeat(filler)}${tail}`);
}

/**
 * A public, ready PDF of `bytes` bytes, with its public name: one this fixture made earlier in the run
 * (found by the hash of the generated bytes), else one uploaded now; published when it is not public.
 * Outside a transaction, as the media library asks.
 */
async function publicPdf(
  client: Client,
  bytes: number,
): Promise<{ id: string; publicName: string }> {
  const body = generatedPdf(bytes);
  const hash = createHash('sha256').update(body).digest('hex');
  const found = await client.query<{ id: string }>(
    `select id from media_asset
      where kind = 'pdf' and state = 'ready' and hash = $1
      order by created_at desc limit 1`,
    [hash],
  );
  const id =
    found.rows[0]?.id ??
    (
      await acceptUpload({
        client,
        store: STORES.private,
        body,
        kinds: ['pdf'],
        name: `generated-${String(bytes)}.pdf`,
      })
    ).id;
  // An asset already public is returned as it is, with nothing written.
  const asset = await publishAsset({ client, stores: STORES, id });
  if (asset.publicName === null) throw new Error('The generated PDF has no public name');
  return { id, publicName: asset.publicName };
}

/** The archived season of 2025: the seed's row when it wrote one, otherwise one written here. */
async function pastSeason(client: Client): Promise<{ id: string; name: Words }> {
  const row = PAST_SEASON_ROW;
  await client.query(
    `insert into season (slug, name, kind, time_zone, featured, state, registration_opens_on,
                         registration_closes_on, starts_on, ends_on)
     values ($1, $2::jsonb, 'mission', $3, false, 'archived', $4, $5, $6, $7)
     on conflict (slug) do nothing`,
    [
      row.slug,
      JSON.stringify(row.name),
      row.timeZone,
      row.registrationOpensOn,
      row.registrationClosesOn,
      row.startsOn,
      row.endsOn,
    ],
  );
  const { rows } = await client.query<{ id: string; name: Words; state: string }>(
    'select id, name, state from season where slug = $1',
    [row.slug],
  );
  const [season] = rows;
  if (season?.state !== 'archived') {
    throw new Error(`The season ${row.slug} is not archived in the home database`);
  }
  return { id: season.id, name: season.name };
}

/** What `restoreResources` put in place, for the spec's expectations. */
export interface RestoredResources {
  /** The archived season's name as the database holds it (the seed's, when it wrote the row). */
  pastSeasonName: Words;
  /** The public names of the song's two PDFs, by locale. */
  songPdf: { en: string; ro: string };
}

/** The public PDFs of `resources`, made or found, by their size. Outside a transaction. */
async function pdfsOf(
  client: Client,
  resources: readonly FixtureResource[],
): Promise<Map<number, { id: string; publicName: string }>> {
  const assets = new Map<number, { id: string; publicName: string }>();
  for (const resource of resources) {
    for (const item of resource.items) {
      if ('pdfBytes' in item.target && !assets.has(item.target.pdfBytes)) {
        assets.set(item.target.pdfBytes, await publicPdf(client, item.target.pdfBytes));
      }
    }
  }
  return assets;
}

/**
 * Writes `resources` with their tags and their items again in one transaction, whose deferred rule of
 * visibility is checked at the commit: the ids of the seasons by slug, the PDFs by size.
 */
async function writeResources(
  client: Client,
  resources: readonly FixtureResource[],
  seasonIds: ReadonlyMap<string, string>,
  assets: ReadonlyMap<number, { id: string }>,
): Promise<void> {
  await client.query('begin');
  try {
    for (const resource of resources) {
      await client.query(
        `insert into resource (id, kind, title, description, position, published_at)
         values ($1, $2, $3::jsonb, $4::jsonb, $5, case when $6 then now() end)
         on conflict (id) do update
           set kind = excluded.kind, title = excluded.title, description = excluded.description,
               position = excluded.position, published_at = excluded.published_at,
               version = resource.version + 1, updated_at = now()`,
        [
          resource.id,
          resource.kind,
          JSON.stringify(resource.title),
          resource.description === null ? null : JSON.stringify(resource.description),
          resource.position,
          resource.published,
        ],
      );
      await client.query('delete from resource_season where resource_id = $1', [resource.id]);
      for (const slug of resource.seasons) {
        const season = seasonIds.get(slug);
        if (season === undefined) throw new Error(`No season ${slug} for ${resource.title.en}`);
        await client.query('insert into resource_season (resource_id, season_id) values ($1, $2)', [
          resource.id,
          season,
        ]);
      }
      await client.query('delete from resource_item where resource_id = $1', [resource.id]);
      for (const item of resource.items) {
        const asset = 'pdfBytes' in item.target ? assets.get(item.target.pdfBytes)?.id : undefined;
        await client.query(
          'insert into resource_item (resource_id, locale, asset_id, url) values ($1, $2, $3, $4)',
          [resource.id, item.locale, asset ?? null, 'url' in item.target ? item.target.url : null],
        );
      }
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  }
}

/**
 * Puts the fixture's resources back as described above, and the seeded season featured in
 * `registration_open`: the PDFs are made public first, outside a transaction, then the resources are
 * written (`writeResources`).
 */
export async function restoreResources(): Promise<RestoredResources> {
  await setFeaturedState(HOME_SEASON.state);
  return withClient(homeDatabaseUrls().admin, async (client) => {
    const assets = await pdfsOf(client, FIXTURE_RESOURCES);
    const past = await pastSeason(client);
    const seasonIds = new Map<string, string>([
      [CURRENT_SEASON.slug, HOME_SEASON.id],
      [PAST_SEASON_SLUG, past.id],
    ]);
    await writeResources(client, FIXTURE_RESOURCES, seasonIds, assets);

    const nameOf = (bytes: number): string => {
      const asset = assets.get(bytes);
      if (asset === undefined) throw new Error(`No generated PDF of ${String(bytes)} bytes`);
      return asset.publicName;
    };
    return {
      pastSeasonName: past.name,
      songPdf: { en: nameOf(PDF_BYTES.small), ro: nameOf(PDF_BYTES.large) },
    };
  });
}

/**
 * Withdraws every published resource from the public page (its row only: the files stay as they are), runs
 * `work`, and publishes the same resources again, whether `work` passed or not. For the page's empty state
 * when nothing is published (decision 13).
 */
export async function withNothingPublished(work: () => Promise<void>): Promise<void> {
  const { admin } = homeDatabaseUrls();
  const ids = await withClient(admin, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `update resource set published_at = null, version = version + 1, updated_at = now()
        where published_at is not null
        returning id`,
    );
    return rows.map(({ id }) => id);
  });
  try {
    await work();
  } finally {
    await withClient(admin, async (client) => {
      await client.query(
        `update resource set published_at = now(), version = version + 1, updated_at = now()
          where id = any($1::uuid[])`,
        [ids],
      );
    });
  }
}

// ---------------------------------------------------------------------------------------------------------
// The rows of the resource editor's browser test (docs/slices/P1-08.md, acceptance test 32)
// ---------------------------------------------------------------------------------------------------------

/** A season in draft, whose tag a resource carries with the mark "not shown until announced". */
const DRAFT_SEASON_ROW = {
  id: 'e2e08002-0000-4000-8000-000000000001',
  slug: 'example-draft-season',
  name: { en: 'Example Winter Gathering', ro: 'Întâlnirea de iarnă exemplu' },
  timeZone: 'Europe/Bucharest',
} as const;

/**
 * A published resource with everything its page draws: long texts, two seasons of which one is a draft, a
 * PDF, a link with a long address, and a language without an item.
 */
export const FULL_RESOURCE: FixtureResource = {
  id: 'e2e08001-0000-4000-8000-000000000001',
  kind: 'lesson',
  title: {
    en: 'Example lesson: the long walk to the harvest, told in four evenings',
    ro: 'Lecție exemplu: drumul lung spre recoltă, povestit în patru seri',
  },
  description: {
    en: 'Four short evenings with a story, a question and something to make.\n\nLeaders find the list of what to bring on the last page.',
    ro: 'Patru seri scurte cu o poveste, o întrebare și ceva de făcut.',
  },
  position: 911,
  published: true,
  seasons: [CURRENT_SEASON.slug, DRAFT_SEASON_ROW.slug],
  items: [
    { locale: 'en', target: { pdfBytes: PDF_BYTES.large } },
    {
      locale: 'ro',
      target: {
        url: 'https://example.org/resources/lessons/2027/example-lesson-the-long-walk-to-the-harvest-ro',
      },
    },
  ],
};

/** A resource with a link, whose only season is a draft: a publication of it is refused. */
export const DRAFT_RESOURCE: FixtureResource = {
  id: 'e2e08001-0000-4000-8000-000000000002',
  kind: 'planning',
  title: { en: 'Example packing list', es: 'Lista de equipaje de ejemplo' },
  description: null,
  position: 912,
  published: false,
  seasons: [DRAFT_SEASON_ROW.slug],
  items: [{ locale: 'en', target: { url: 'https://example.org/resources/packing-list' } }],
};

/** A resource as it is after its creation: no item, no season, no description. */
export const BARE_RESOURCE: FixtureResource = {
  id: 'e2e08001-0000-4000-8000-000000000003',
  kind: 'song',
  title: { en: 'Example evening song' },
  description: null,
  position: 913,
  published: false,
  seasons: [],
  items: [],
};

const EDITOR_RESOURCES = [FULL_RESOURCE, DRAFT_RESOURCE, BARE_RESOURCE] as const;

/** Writes the draft season and the three resources above. */
export async function writeEditorResources(): Promise<void> {
  await withClient(homeDatabaseUrls().admin, async (client) => {
    const draft = DRAFT_SEASON_ROW;
    await client.query(
      `insert into season (id, slug, name, kind, time_zone, featured, state)
       values ($1, $2, $3::jsonb, 'mission', $4, false, 'draft')
       on conflict (id) do nothing`,
      [draft.id, draft.slug, JSON.stringify(draft.name), draft.timeZone],
    );
    const seasonIds = new Map<string, string>([
      [CURRENT_SEASON.slug, HOME_SEASON.id],
      [draft.slug, draft.id],
    ]);
    await writeResources(
      client,
      EDITOR_RESOURCES,
      seasonIds,
      await pdfsOf(client, EDITOR_RESOURCES),
    );
  });
}

/**
 * Takes away the rows of `writeEditorResources`. The generated PDFs stay: the fixture above finds them by
 * their hash.
 */
export async function removeEditorResources(): Promise<void> {
  await removeResources(EDITOR_RESOURCES.map(({ id }) => id));
  await withClient(homeDatabaseUrls().admin, async (client) => {
    await client.query('delete from season where id = $1', [DRAFT_SEASON_ROW.id]);
  });
}

/** Raises the version of a resource, as a write of another person does. */
export async function touchResource(id: string): Promise<void> {
  await withClient(homeDatabaseUrls().admin, async (client) => {
    await client.query(
      'update resource set version = version + 1, updated_at = now() where id = $1',
      [id],
    );
  });
}

/**
 * Tags a resource with the seeded season, or takes that tag away, without raising the resource's version: a
 * page drawn while the tag stood then offers a publication that the store refuses.
 */
export async function tagWithSeason(id: string, tagged: boolean): Promise<void> {
  await withClient(homeDatabaseUrls().admin, async (client) => {
    await client.query(
      tagged
        ? 'insert into resource_season (resource_id, season_id) values ($1, $2) on conflict do nothing'
        : 'delete from resource_season where resource_id = $1 and season_id = $2',
      [id, HOME_SEASON.id],
    );
  });
}

/** Withdraws and deletes the rows of the resources `ids`, with their tags and their items. */
export async function removeResources(ids: readonly string[]): Promise<void> {
  await withClient(homeDatabaseUrls().admin, async (client) => {
    await client.query('begin');
    try {
      await client.query('update resource set published_at = null where id = any($1::uuid[])', [
        ids,
      ]);
      await client.query('delete from resource where id = any($1::uuid[])', [ids]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/**
 * Takes every resource out of the tables, runs `work`, and writes the same rows back, whether `work`
 * passed or not: for the list when there is no resource at all.
 */
export async function withNoResources(work: () => Promise<void>): Promise<void> {
  const { admin } = homeDatabaseUrls();
  // A song's rows go with its resource when that is deleted (docs/slices/P2-05.md), and a published song may
  // hold its lyrics alone: they are kept and written back with it.
  const tables = [
    'resource',
    'resource_season',
    'resource_item',
    'song',
    'song_lyrics',
    'season_setlist',
  ] as const;
  const kept = await withClient(admin, async (client) => {
    const rows: string[] = [];
    for (const table of tables) {
      const found = await client.query<{ rows: string }>(
        `select coalesce(jsonb_agg(to_jsonb(r)), '[]')::text as rows from ${table} r`,
      );
      rows.push(found.rows[0]?.rows ?? '[]');
    }
    const ids = await client.query<{ id: string }>('select id from resource');
    return { rows, ids: ids.rows.map(({ id }) => id) };
  });
  await removeResources(kept.ids);
  try {
    await work();
  } finally {
    await withClient(admin, async (client) => {
      await client.query('begin');
      try {
        for (const [index, table] of tables.entries()) {
          await client.query(
            `insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)`,
            [kept.rows[index]],
          );
        }
        await client.query('commit');
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      }
    });
  }
}
