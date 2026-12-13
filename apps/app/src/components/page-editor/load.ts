/**
 * What the page editor's pages read, each inside the page's transaction (docs/slices/P1-04.md, rulings 30
 * and 31): the list of pages with the translations each lacks, and the editor of one page with its draft,
 * its current revision and the pictures its draft uses.
 */
import { assetsOf, type Block, missingTranslations, type PageKey } from '@platform/content/blocks';
import {
  currentRevision,
  getDraft,
  listPages,
  type PageSummary,
  type Revision,
} from '@platform/content/store';
import { type PageSchedule, readSchedule } from '@platform/content/schedule';
import { ASSET_COLUMNS, assetOf, type MediaAsset } from '@platform/media/assets';
import type pg from 'pg';

import { missingCounts } from './words.ts';

/** A page of the list: its summary, and the Romanian and Spanish texts missing. */
export interface ListedPage extends PageSummary {
  missing: { ro: number; es: number };
}

/**
 * Every page key in the order of `PAGE_KEYS`, with its current revision, its draft, and the count of
 * Romanian and Spanish texts missing from the draft, or from the current revision when there is no draft
 * (ruling 30). A page with neither lacks none.
 */
export async function loadPageList(client: pg.PoolClient): Promise<ListedPage[]> {
  const pages = await listPages(client);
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

/** What the editor of one page draws. */
export interface EditorPage {
  key: PageKey;
  draft: Revision | null;
  current: { number: number; publishedAt: Date } | null;
  /** The pictures the draft uses, by their id in lower case; an id that names no asset is not here. */
  assets: ReadonlyMap<string, MediaAsset>;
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

/**
 * The draft of `key`, its current revision's number and time, the pictures the draft uses, and its schedule.
 */
export async function loadEditor(client: pg.PoolClient, key: PageKey): Promise<EditorPage> {
  const draft = await getDraft(client, key);
  const current = await currentRevision(client, key);
  const assets = await assetsById(client, draft === null ? [] : assetsOf(draft.blocks));
  const publishedAt = current?.publishedAt ?? null;
  const schedule = await readSchedule(client, key);
  return {
    key,
    draft,
    current:
      current === null || publishedAt === null ? null : { number: current.number, publishedAt },
    assets,
    schedule,
  };
}
