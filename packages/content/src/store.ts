/**
 * The pages of the public site in the tables `page`, `page_revision` and `page_revision_media`
 * (docs/slices/P1-04.md, decisions 10 to 15; migration 0014_page_content.sql): the one draft of a page, its
 * published revisions, saving, discarding and restoring.
 *
 * Every function takes a connection inside a transaction its caller opened (`withContext` in a route), and
 * sends raw SQL with bound values only. Nothing of `@platform/db` is imported: `Queryable` is this module's
 * own, and a `pg` client fits it.
 *
 * The database holds the rules a bug here must not break: a published revision never changes (its
 * trigger), every write of a draft raises its `version` by one (the same trigger), one draft per page (a
 * unique index), one row per number (a unique constraint). This module adds the shape of the blocks, which
 * only the block library knows.
 */
import {
  assetsOf,
  PAGE_KEYS,
  parseBlocks,
  parseStoredBlock,
  storedBlockName,
  type Block,
  type PageKey,
} from './blocks.ts';
import { ContentError, type BlockError } from './errors.ts';

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

export interface Revision {
  id: string;
  pageKey: PageKey;
  number: number;
  status: 'draft' | 'published';
  /** Raised by one by every write of the row; a save names the one it read (decision 15). */
  version: number;
  /**
   * The stored blocks as this reading of the row gives them: of a draft, the ones that pass `draft` mode;
   * of a published revision, the ones that pass `parseStoredBlock` one by one, as the public site reads
   * them (`readPublishedPage`).
   */
  blocks: Block[];
  /**
   * The stored blocks of this row that `blocks` does not hold, by key and type: of a draft, the ones that
   * fail `draft` mode; of a published revision, the ones the public site leaves out, so that the editor
   * sees them. A row the library has outgrown is still read, so that its page is not locked out of
   * editing, and nothing is dropped unseen (the review's rulings 5 and 23, docs/slices/P1-04.md). Not
   * stored.
   */
  leftOut: LeftOut[];
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
}

/**
 * A stored block a reading leaves out, as `storedBlockName` names it: its key where it is in form and its
 * type where it is one of the library's, an empty text where they are not.
 */
export interface LeftOut {
  key: string;
  type: string;
}

/**
 * The draft `openDraft` and `restoreRevision` give: a revision, and `notCarried`, the blocks of the
 * revision it was filled from that it did not carry since they fail `draft` mode (the review's ruling 23).
 * Empty for a draft that already existed. Not stored: the editor carries it through the answer of the
 * action that opened or restored the draft.
 */
export interface OpenedDraft extends Revision {
  notCarried: LeftOut[];
}

export interface PageSummary {
  key: PageKey;
  current: { number: number; publishedAt: Date } | null;
  draft: { updatedAt: Date } | null;
}

/** A picture of a page's blocks: the block's key, the dotted path of its `asset` field and the asset's id. */
export interface PictureField {
  block: string;
  field: string;
  asset: string;
}

/** True when `value` is one of the page keys of the code; any other text names no page (decision 11). */
export function isPageKey(value: unknown): value is PageKey {
  return typeof value === 'string' && (PAGE_KEYS as readonly string[]).includes(value);
}

/**
 * The lock of a page key for the length of the transaction (decision 15, P-95), taken by the opening and
 * the publishing of a draft, so that two calls at once give one draft and one next number.
 */
export const PAGE_LOCK = `select pg_advisory_xact_lock(hashtextextended('page/' || $1::text, 0))`;

/** The columns of a revision, in the order `revisionOf` reads them; `p` is `page`, `r` is `page_revision`. */
const COLUMNS = `r.id, r.number, r.status, r.version, r.blocks, r.created_at, r.updated_at, r.published_at`;

/** The same columns, as an `update` or `insert` of `page_revision` returns them. */
const RETURNED = `id, number, status, version, blocks, created_at, updated_at, published_at`;

interface Row {
  id: string;
  number: number;
  status: string;
  version: number;
  blocks: unknown;
  created_at: Date | string;
  updated_at: Date | string;
  published_at: Date | string | null;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function refuseKey(key: unknown): asserts key is PageKey {
  if (!isPageKey(key)) throw new ContentError('not_found');
}

/** A number of a revision as the column holds one; another value names no revision and is not sent. */
function isRevisionNumber(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647
  );
}

/** Blocks checked in `draft` mode, as the library gives them back; `invalid` with the places otherwise. */
function draftBlocks(value: unknown): Block[] {
  const result = parseBlocks(value, 'draft');
  if ('errors' in result) throw new ContentError('invalid', result.errors);
  return result.blocks;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The stored blocks of a draft as they are read, and of a revision as a draft is filled from them: all of
 * them as `draft` mode gives them back when they pass as a whole. When the library has changed since they
 * were stored, the blocks that still pass `draft` mode one by one are carried and the rest named in
 * `leftOut`; when even those fail as a whole (two of them sharing a key), none is carried and every one is
 * named.
 */
function carriedBlocks(value: unknown): { blocks: Block[]; leftOut: LeftOut[] } {
  const whole = parseBlocks(value, 'draft');
  if ('blocks' in whole) return { blocks: whole.blocks, leftOut: [] };
  if (!Array.isArray(value)) return { blocks: [], leftOut: [] };
  const kept: unknown[] = [];
  const leftOut: LeftOut[] = [];
  for (const block of value as unknown[]) {
    if ('blocks' in parseBlocks([block], 'draft')) kept.push(block);
    else leftOut.push(storedBlockName(block));
  }
  const rest = parseBlocks(kept, 'draft');
  if ('blocks' in rest) return { blocks: rest.blocks, leftOut };
  return { blocks: [], leftOut: (value as unknown[]).map(storedBlockName) };
}

/**
 * The stored blocks of a published revision as the public site reads them (`readPublishedPage`): each one
 * on its own through `parseStoredBlock`, the ones that fail named in `leftOut`.
 */
function publishedBlocks(value: unknown): { blocks: Block[]; leftOut: LeftOut[] } {
  const blocks: Block[] = [];
  const leftOut: LeftOut[] = [];
  for (const stored of Array.isArray(value) ? (value as unknown[]) : []) {
    const block = parseStoredBlock(stored);
    if (block === null) leftOut.push(storedBlockName(stored));
    else blocks.push(block);
  }
  return { blocks, leftOut };
}

/**
 * A row as the editor reads it: a draft's stored blocks as `carriedBlocks` gives them, a published
 * revision's as `publishedBlocks` does, the others named in `leftOut`. Reading never refuses a row for its
 * blocks; a write does (`draftBlocks`).
 */
function revisionOf(value: unknown, key: PageKey): Revision {
  const row = value as Row;
  if (row.status !== 'draft' && row.status !== 'published') {
    throw new ContentError('invalid', [{ block: '', field: 'status', code: 'type' }]);
  }
  const { blocks, leftOut } =
    row.status === 'draft' ? carriedBlocks(row.blocks) : publishedBlocks(row.blocks);
  return {
    id: row.id,
    pageKey: key,
    number: row.number,
    status: row.status,
    version: row.version,
    blocks,
    leftOut,
    createdAt: dateOf(row.created_at),
    updatedAt: dateOf(row.updated_at),
    publishedAt: row.published_at === null ? null : dateOf(row.published_at),
  };
}

/**
 * Each picture of the blocks, in order of appearance, with the block and the field that name it: a
 * picture is an object with a text `asset` (decision 9), wherever the block holds one. For the errors of a
 * save and of a publication, which name the field of an asset that is no image or not ready.
 */
export function pictureFields(blocks: readonly Block[]): PictureField[] {
  const found: PictureField[] = [];
  const visit = (block: string, value: unknown, path: string[]): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        visit(block, item, [...path, String(index)]);
      });
      return;
    }
    if (!isRecord(value)) return;
    const asset = value['asset'];
    if (typeof asset === 'string') {
      found.push({ block, field: [...path, 'asset'].join('.'), asset });
    }
    for (const [name, child] of Object.entries(value)) {
      if (name !== 'asset') visit(block, child, [...path, name]);
    }
  };
  for (const block of blocks) {
    for (const [name, child] of Object.entries(block)) {
      if (name !== 'key' && name !== 'type') visit(block.key, child, [name]);
    }
  }
  return found;
}

/**
 * Refuses, with `invalid` and the fields named, blocks that name an asset that is not an image or no asset
 * at all (decision 9). A pending image passes: a draft may hold one (decision 5).
 */
async function refuseNonImages(client: Queryable, blocks: readonly Block[]): Promise<void> {
  const ids = assetsOf(blocks);
  if (ids.length === 0) return;
  const { rows } = await client.query(
    `select id from media_asset where id = any($1::uuid[]) and kind = 'image'`,
    [ids],
  );
  const images = new Set(rows.map((row) => (row as { id: string }).id.toLowerCase()));
  const errors: BlockError[] = pictureFields(blocks)
    .filter((picture) => !images.has(picture.asset.toLowerCase()))
    .map((picture) => ({ block: picture.block, field: picture.field, code: 'not_ready' }));
  if (errors.length > 0) throw new ContentError('invalid', errors);
}

/**
 * Brings the rows of `page_revision_media` of a draft to the asset ids of its blocks, changing only the
 * rows that differ: the rows of assets the blocks no longer name are deleted, and the new ones inserted
 * with `on conflict do nothing`. A row the draft keeps is not touched, so a save takes no lock of a kept
 * picture, and a deletion of that picture meets the row and is refused as `in_use` instead of waiting on
 * the save, which could end in a deadlock (the review's ruling 19, docs/slices/P1-04.md).
 */
async function writeDraftMedia(
  client: Queryable,
  revisionId: string,
  blocks: readonly Block[],
): Promise<void> {
  const ids = assetsOf(blocks);
  await client.query(
    `delete from page_revision_media
      where revision_id = $1 and not (asset_id = any($2::uuid[]))`,
    [revisionId, ids],
  );
  if (ids.length === 0) return;
  await client.query(
    `insert into page_revision_media (revision_id, asset_id)
      select distinct $1::uuid, asset from unnest($2::uuid[]) as asset
      on conflict do nothing`,
    [revisionId, ids],
  );
}

/** The draft of a page, locked for the rest of the transaction, as its id and version; `null` without one. */
async function lockedDraft(
  client: Queryable,
  key: PageKey,
): Promise<{ id: string; version: number } | null> {
  const { rows } = await client.query(
    `select r.id, r.version from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.status = 'draft'
      for update of r`,
    [key],
  );
  const [row] = rows;
  return row === undefined ? null : (row as { id: string; version: number });
}

/**
 * Writes blocks into a draft whose version the caller compared: checked in `draft` mode, every asset an
 * image, then the blocks, the version raised by one and the time, and the rows of `page_revision_media`.
 * The update names the version it expects, so a write that met another one in between changes nothing and
 * is `stale`.
 */
async function writeDraft(
  client: Queryable,
  key: PageKey,
  draft: { id: string; version: number },
  value: unknown,
): Promise<Revision> {
  const blocks = draftBlocks(value);
  await refuseNonImages(client, blocks);
  const { rows } = await client.query(
    `update page_revision
        set blocks = $3::jsonb, version = version + 1, updated_at = now()
      where id = $1 and version = $2 and status = 'draft'
      returning ${RETURNED}`,
    [draft.id, draft.version, JSON.stringify(blocks)],
  );
  const [row] = rows;
  if (row === undefined) throw new ContentError('stale');
  await writeDraftMedia(client, draft.id, blocks);
  return revisionOf(row, key);
}

/** One entry per page key, in the order of `PAGE_KEYS`: its current revision and its draft, if any. */
export async function listPages(client: Queryable): Promise<PageSummary[]> {
  const { rows } = await client.query(
    `select p.key, cur.number as current_number, cur.published_at, d.updated_at as draft_updated_at
       from page p
       left join lateral (
         select r.number, r.published_at from page_revision r
          where r.page_id = p.id and r.status = 'published'
          order by r.number desc
          limit 1
       ) cur on true
       left join page_revision d on d.page_id = p.id and d.status = 'draft'
      where p.key = any($1::text[])`,
    [[...PAGE_KEYS]],
  );
  const byKey = new Map(
    rows.map((value) => {
      const row = value as {
        key: string;
        current_number: number | null;
        published_at: Date | string | null;
        draft_updated_at: Date | string | null;
      };
      return [row.key, row] as const;
    }),
  );
  return PAGE_KEYS.map((key) => {
    const row = byKey.get(key);
    return {
      key,
      current:
        row?.current_number === null ||
        row?.current_number === undefined ||
        row.published_at === null
          ? null
          : { number: row.current_number, publishedAt: dateOf(row.published_at) },
      draft:
        row?.draft_updated_at === null || row?.draft_updated_at === undefined
          ? null
          : { updatedAt: dateOf(row.draft_updated_at) },
    };
  });
}

/**
 * The draft of a page, or `null` when it has none. A draft stored before the library changed is read with
 * the blocks that still pass, the others named in `leftOut`; saving it writes what the caller gives, and
 * it is not published while it holds a block that fails (`publishPage`).
 */
export async function getDraft(client: Queryable, key: PageKey): Promise<Revision | null> {
  refuseKey(key);
  const { rows } = await client.query(
    `select ${COLUMNS} from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.status = 'draft'`,
    [key],
  );
  const [row] = rows;
  return row === undefined ? null : revisionOf(row, key);
}

/** The revision of a page with this number, draft or published; `null` when there is none. */
export async function getRevision(
  client: Queryable,
  key: PageKey,
  number: number,
): Promise<Revision | null> {
  refuseKey(key);
  if (!isRevisionNumber(number)) return null;
  const { rows } = await client.query(
    `select ${COLUMNS} from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.number = $2`,
    [key, number],
  );
  const [row] = rows;
  return row === undefined ? null : revisionOf(row, key);
}

/** The published revision with the highest number: what the public site shows. A draft is never current. */
export async function currentRevision(client: Queryable, key: PageKey): Promise<Revision | null> {
  refuseKey(key);
  const { rows } = await client.query(
    `select ${COLUMNS} from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.status = 'published'
      order by r.number desc
      limit 1`,
    [key],
  );
  const [row] = rows;
  return row === undefined ? null : revisionOf(row, key);
}

/**
 * The published revisions of a page, newest first, with their number and time only: who published one is a
 * person, and an Editor sees no personal data (decision 14).
 */
export async function history(
  client: Queryable,
  key: PageKey,
): Promise<{ number: number; publishedAt: Date }[]> {
  refuseKey(key);
  const { rows } = await client.query(
    `select r.number, r.published_at from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.status = 'published'
      order by r.number desc`,
    [key],
  );
  return rows.map((value) => {
    const row = value as { number: number; published_at: Date | string };
    return { number: row.number, publishedAt: dateOf(row.published_at) };
  });
}

/**
 * The draft of a page: the one there is, as `getDraft` reads it, with an empty `notCarried`; or a new one
 * numbered one above the highest revision, holding the current published blocks that pass `draft` mode
 * (none when nothing is published yet) and the rows of `page_revision_media` they name, `notCarried` then
 * naming the published blocks it did not carry. The first draft of a key makes its `page` row.
 */
export async function openDraft(
  client: Queryable,
  input: { key: PageKey; personId: string },
): Promise<OpenedDraft> {
  const { key, personId } = input;
  refuseKey(key);
  await client.query(PAGE_LOCK, [key]);
  await client.query('insert into page (key) values ($1) on conflict (key) do nothing', [key]);

  const existing = await getDraft(client, key);
  if (existing !== null) return { ...existing, notCarried: [] };

  const page = await client.query('select id from page where key = $1', [key]);
  const [pageRow] = page.rows;
  if (pageRow === undefined) throw new ContentError('not_found');
  const pageId = (pageRow as { id: string }).id;

  const next = await client.query(
    `select coalesce(max(number), 0) + 1 as number from page_revision where page_id = $1`,
    [pageId],
  );
  const [counted] = next.rows;
  const number = Number((counted as { number: number | string } | undefined)?.number ?? 1);

  const current = await client.query(
    `select blocks from page_revision
      where page_id = $1 and status = 'published'
      order by number desc
      limit 1`,
    [pageId],
  );
  const [currentRow] = current.rows;
  const { blocks, leftOut: notCarried } =
    currentRow === undefined
      ? { blocks: [], leftOut: [] }
      : carriedBlocks((currentRow as { blocks: unknown }).blocks);

  const inserted = await client.query(
    `insert into page_revision (page_id, number, blocks, created_by)
      values ($1, $2, $3::jsonb, $4)
      returning ${RETURNED}`,
    [pageId, number, JSON.stringify(blocks), personId],
  );
  const [row] = inserted.rows;
  if (row === undefined) throw new ContentError('not_found');
  const draft = revisionOf(row, key);
  await writeDraftMedia(client, draft.id, draft.blocks);
  return { ...draft, notCarried };
}

/**
 * Writes the blocks of a page's draft, against the version the caller read: `no_draft` without a draft,
 * `stale` when its version is another, `invalid` with the places when the blocks fail `draft` mode or name
 * an asset that is no image. Of the draft's rows of `page_revision_media`, only the ones that change are
 * written (`writeDraftMedia`).
 *
 * `personId` is part of the call for the editor's routes; the row keeps who made a draft, not who saved it
 * last, so nothing is written from it.
 */
export async function saveDraft(
  client: Queryable,
  input: { key: PageKey; blocks: unknown; expected: number; personId: string },
): Promise<Revision> {
  const { key, blocks, expected } = input;
  refuseKey(key);
  const draft = await lockedDraft(client, key);
  if (draft === null) throw new ContentError('no_draft');
  if (draft.version !== expected) throw new ContentError('stale');
  return writeDraft(client, key, draft, blocks);
}

/** Deletes a page's draft, against the version the caller read; its rows of `page_revision_media` go with it. */
export async function discardDraft(
  client: Queryable,
  input: { key: PageKey; expected: number },
): Promise<void> {
  const { key, expected } = input;
  refuseKey(key);
  const draft = await lockedDraft(client, key);
  if (draft === null) throw new ContentError('no_draft');
  if (draft.version !== expected) throw new ContentError('stale');
  const { rowCount } = await client.query(
    `delete from page_revision where id = $1 and version = $2 and status = 'draft'`,
    [draft.id, draft.version],
  );
  if (rowCount !== 1) throw new ContentError('stale');
}

/**
 * Copies the blocks of the published revision `number` that pass `draft` mode into the page's draft, as
 * `saveDraft` writes them, and changes nothing else (decision 14); `notCarried` names the blocks of that
 * revision it did not carry. `not_found` when the page has no published revision of that number. A draft
 * that exists is compared with `expected` (`stale`); when the page has none, one is opened and written, and
 * `expected` is not compared, since there was no draft the caller could have read.
 */
export async function restoreRevision(
  client: Queryable,
  input: { key: PageKey; number: number; expected: number; personId: string },
): Promise<OpenedDraft> {
  const { key, number, expected, personId } = input;
  refuseKey(key);
  if (!isRevisionNumber(number)) throw new ContentError('not_found');
  const source = await client.query(
    `select r.blocks from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.number = $2 and r.status = 'published'`,
    [key, number],
  );
  const [sourceRow] = source.rows;
  if (sourceRow === undefined) throw new ContentError('not_found');
  const { blocks, leftOut: notCarried } = carriedBlocks((sourceRow as { blocks: unknown }).blocks);

  await client.query(PAGE_LOCK, [key]);
  let draft = await lockedDraft(client, key);
  if (draft === null) {
    const opened = await openDraft(client, { key, personId });
    draft = { id: opened.id, version: opened.version };
  } else if (draft.version !== expected) {
    throw new ContentError('stale');
  }
  return { ...(await writeDraft(client, key, draft, blocks)), notCarried };
}
