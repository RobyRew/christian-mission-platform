/**
 * What the place Website reads (docs/slices/P1-23.md, section 4; docs/slices/P1-04.md, rulings 30 and 31): the list of
 * the pages with the translations each lacks and its visits, and the page that is open, with its parts, their pictures,
 * its versions and the opening of the season. Each permission reads in a transaction of its own.
 */
import {
  assetsOf,
  type Block,
  missingTranslations,
  type PageKey,
  textsOf,
} from '@platform/content/blocks';
import {
  currentRevision,
  getDraft,
  listPages,
  type PageSummary,
  type Revision,
} from '@platform/content/store';
import { type PageSchedule, readSchedule } from '@platform/content/schedule';
import type { Actor } from '@platform/core/access/authorize';
import { readPageVisits } from '@platform/db/reports/statistics';
import type { Translated } from '@platform/forms/definition';
import { LOCALES } from '@platform/i18n';
import { ASSET_COLUMNS, assetOf, type MediaAsset } from '@platform/media/assets';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type pg from 'pg';

import { sees } from '../../panel/nav.ts';
import { asStaff } from '../../staff.ts';
import { VISITS_PATH } from '../reports/paths.ts';

import { loadOpening, type Opening, preparesSeason } from './opening.ts';
import { loadVersions, publisherNames, type Version } from './versions.ts';
import type { View } from './view.ts';
import { missingCounts } from './words.ts';

/** Who has which role (src/pages/settings): whoever opens it reads the names of those who publish. */
const ACCESS_PATH = '/settings/access';

/** The pages in the order visitors meet them on the site. */
const SITE_ORDER: readonly PageKey[] = [
  'home',
  'rules',
  'about',
  'get-involved',
  'privacy',
  'terms',
];

/**
 * Two pages of before whose words the site puts into another (apps/web/src/moved.ts): what the mission is, in Get ready,
 * and the words over the contact form, in About us. They come last, and only where somebody wrote them. The words of the
 * old pages of materials and dates are on no page of the site now and are not listed.
 */
const INSIDE_ANOTHER: readonly PageKey[] = ['mission', 'contact'];

/** A page of the list: its summary, and the Romanian and Spanish texts missing. */
export interface ListedPage extends PageSummary {
  missing: { ro: number; es: number };
}

/**
 * Every page in the order of the site, with its current revision, its draft, and the count of
 * Romanian and Spanish texts missing from the draft, or from the current revision when there is no draft
 * (ruling 30). A page with neither lacks none.
 */
export async function loadPageList(client: pg.PoolClient): Promise<ListedPage[]> {
  const all = new Map((await listPages(client)).map((page) => [page.key, page]));
  const pages = [...SITE_ORDER, ...INSIDE_ANOTHER].flatMap((key) => {
    const page = all.get(key);
    if (page === undefined) return [];
    const written = page.draft !== null || page.current !== null;
    return written || SITE_ORDER.includes(key) ? [page] : [];
  });
  const listed: ListedPage[] = [];
  for (const page of pages) {
    const revision =
      page.draft !== null
        ? await getDraft(client, page.key)
        : page.current !== null
          ? await currentRevision(client, page.key)
          : null;
    const blocks: readonly Block[] = revision?.blocks ?? [];
    listed.push({ ...page, missing: missingCounts(missingTranslations(blocks)) });
  }
  return listed;
}

/** A subject the contact form offers a visitor: its key and its words, none for the one the site words itself. */
export interface ContactRoute {
  key: string;
  label: Translated | null;
}

/**
 * The subjects the contact form offers, in its order: what `contact_route_public` gives the site. Who a
 * subject is addressed to is not read here, and a page's writer is not told.
 */
async function contactRoutes(client: pg.PoolClient): Promise<ContactRoute[]> {
  const { rows } = await client.query<ContactRoute>(
    'select key, label from contact_route where listed order by position, key',
  );
  return rows.map(({ key, label }) => ({ key, label }));
}

/** What the editor of one page draws. */
export interface EditorPage {
  key: PageKey;
  draft: Revision | null;
  /** The version visitors read now. */
  current: Revision | null;
  /**
   * The parts that are written in: the draft's, or the ones visitors read while there is no draft. A change of the second
   * opens the draft.
   */
  blocks: readonly Block[];
  /** The pictures of those parts, by their id in lower case; an id that names no asset is not here. */
  assets: ReadonlyMap<string, MediaAsset>;
  /** The subjects of the contact form, when the page has people whose button may choose one. */
  routes: readonly ContactRoute[];
  /** The page's scheduled publication, or `null` (docs/slices/P2-10.md). */
  schedule: PageSchedule | null;
}

/** The assets of these ids, by their id in lower case. */
async function assetsById(
  client: pg.PoolClient,
  ids: readonly string[],
): Promise<Map<string, MediaAsset>> {
  if (ids.length === 0) return new Map();
  const { rows } = await client.query<Record<string, unknown>>(
    `select ${ASSET_COLUMNS} from media_asset where id = any($1::uuid[])`,
    [ids],
  );
  return new Map(
    rows.map((row) => {
      const asset = assetOf(row);
      return [asset.id.toLowerCase(), asset];
    }),
  );
}

/** The parts of `key`, their pictures, the subjects a person's button may choose, and the hour the page waits for. */
export async function loadEditor(client: pg.PoolClient, key: PageKey): Promise<EditorPage> {
  const draft = await getDraft(client, key);
  const current = await currentRevision(client, key);
  const blocks = (draft ?? current)?.blocks ?? [];
  const assets = await assetsById(client, assetsOf(blocks));
  const people = blocks.some((block) => block.type === 'people');
  const routes = people ? await contactRoutes(client) : [];
  const schedule = await readSchedule(client, key);
  return { key, draft, current, blocks, assets, routes, schedule };
}

/** What the place Website draws: the list of the pages, the one that is open, and what stands beside its fields. */
export interface Website {
  pages: readonly ListedPage[];
  /** How often each page was opened in the last seven days, for whoever may see the visits. */
  visits: ReadonlyMap<string, number> | undefined;
  page: EditorPage;
  /** The season's words and picture, on the home page. */
  opening: Opening | undefined;
  /** The versions, while their sheet is open, and the names of those who published them, for whoever may read them. */
  versions: readonly Version[] | undefined;
  names: ReadonlyMap<string, string> | undefined;
  /** What the texts name that is still a secret, for the question before a publication. */
  secrets: readonly SecretName[];
}

/** The days the list counts the visits of. */
const WEEK = 7;

export async function loadWebsite(
  pool: pg.Pool,
  actor: Actor,
  asked: { key: PageKey; view: View; asset: string | null; asksToPublish: boolean },
): Promise<Website> {
  const { key, view } = asked;
  const read = await asStaff(pool, actor, 'content.manage', async (client) => {
    const page = await loadEditor(client, key);
    return {
      pages: await loadPageList(client),
      page,
      opening:
        key === 'home'
          ? await loadOpening(client, {
              season: view.season,
              prepares: preparesSeason(actor),
              person: actor.person,
              asset: asked.asset,
            })
          : undefined,
      versions: view.shows === 'versions' ? await loadVersions(client, key) : undefined,
      secrets: asked.asksToPublish ? await findSecrets(client, null, wordsOf(page.blocks)) : [],
    };
  });
  const visits = sees(actor, VISITS_PATH, {})
    ? await asStaff(pool, actor, 'statistics.visits', (client) =>
        readPageVisits(client, WEEK, new Date()),
      )
    : undefined;
  const { versions } = read;
  const names =
    versions !== undefined && sees(actor, ACCESS_PATH, {})
      ? await asStaff(pool, actor, 'roles.assign', (client) => publisherNames(client, versions))
      : undefined;
  return { ...read, visits, names };
}

/** Every text of the parts, in every language, and the names of people, which are in none (`textsOf` has no name). */
function wordsOf(blocks: readonly Block[]): string[] {
  return blocks.flatMap((block) => [
    ...(block.type === 'people' ? block.people.map(({ name }) => name) : []),
    ...textsOf(block).flatMap(([, text]) => LOCALES.flatMap((locale) => text[locale] ?? [])),
  ]);
}
