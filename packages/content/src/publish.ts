/**
 * Publishing a page (docs/slices/P1-04.md, decision 13): its draft becomes its current revision, the
 * pictures it uses are made public before that, and the pictures the page stopped using are withdrawn
 * after, unless the current revision of another page uses them.
 *
 * The order keeps a page from being current while a picture of it is missing from the public store. A
 * failure before the mark withdraws again the pictures this call made public, unless a current revision
 * uses them, and names in `NotWithdrawnError` what that undo left public; a failure of a withdrawal after
 * the mark is named in the answer, and the next publication of the page withdraws what it left (the
 * review's rulings 2, 3 and 18, docs/slices/P1-04.md). The functions of `@platform/media` begin their own
 * transactions, so `publishPage` takes one connection outside a transaction and begins its own for the
 * mark; no lock is held for the session (ruling 17).
 */
import {
  ASSET_COLUMNS,
  assetOf,
  inTransaction,
  type MediaAsset,
  type MediaClient,
  refuseInTransaction,
} from '@platform/media/assets';
import { AssetError } from '@platform/media/errors';
import { publishAsset, withdrawAsset } from '@platform/media/publish';
import { type MediaStores } from '@platform/media/store';

import { assetsOf, parseBlocks, type Block, type PageKey } from './blocks.ts';
import { ContentError, NotWithdrawnError, type BlockError } from './errors.ts';
import {
  getDraft,
  getRevision,
  isPageKey,
  PAGE_LOCK,
  pictureFields,
  type Revision,
} from './store.ts';

export interface PublishResult {
  /** The revision the draft became: the page's current one. */
  revision: Revision;
  /** The assets this call made public, which were private when the draft was read. */
  published: string[];
  /** The assets this call withdrew. */
  withdrawn: string[];
  /**
   * The assets this call was to withdraw and could not: the page is published all the same, and a later
   * publication of the page withdraws them.
   */
  notWithdrawn: string[];
}

/**
 * The lock between putting a picture in public use and withdrawing pictures, held for a transaction. A
 * mark takes it shared, so that pages are published side by side, and so does a change of a season's state
 * that makes its hero public use (docs/slices/P1-01.md, decision 16); the withdrawal of one picture takes it
 * alone, inside the transaction of `withdrawAsset`, so that no such write comes between the question "is it
 * in public use" and the withdrawal. Its text cannot be a page lock's, which starts `page/`.
 */
const MEDIA_LOCK = 'page_media';

/**
 * Takes the lock of public use shared for the transaction under way on `client`: a write that puts a
 * picture in public use takes it before it writes, and waits for a withdrawal under way to end.
 */
export async function lockPublicUseShared(client: MediaClient): Promise<void> {
  await client.query(`select pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))`, [
    MEDIA_LOCK,
  ]);
}

/**
 * The settings of a context (migrations/0002_context.sql), as `withContext` of `@platform/db` writes them:
 * the person's, then every other one, each empty. This package imports nothing of `@platform/db` (see
 * store.ts), so the names are listed here.
 */
const OTHER_SETTINGS = [
  'platform.system',
  'platform.purpose',
  'platform.permissions',
  'platform.regions',
  'platform.seasons',
  'platform.teams',
  'platform.reason',
  'platform.conditions',
] as const;

const ACT_AS_PERSON = `select set_config('platform.at', now()::text, true),
  set_config('platform.person', $1::uuid::text, true),
  ${OTHER_SETTINGS.map((name) => `set_config('${name}', '', true)`).join(',\n  ')}`;

/**
 * Writes into the transaction under way on `client` the context of the person who publishes, holding no
 * permission: the audit entry `record` writes through `recordChange` takes its actor from the context
 * (0003_records.sql), so it names that person for every caller of `publishPage` (docs/slices/P1-15.md,
 * ruling 20). Without one the entry has no actor and the table refuses it. Every setting is written, the
 * others empty, so that nothing set on the connection for its whole session is read with the person. One
 * statement of the mark reaches a table under row security: `endSchedule` deletes from `page_schedule`,
 * which is open to `app_rw` for `content.manage` only, so it names that permission for its one statement
 * and puts the permissions back to none after it.
 */
async function actAsPerson(client: MediaClient, personId: string): Promise<void> {
  await client.query(ACT_AS_PERSON, [personId]);
}

/** Turns the media package's refusal of a connection inside a transaction into this package's. */
async function asContentError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AssetError && error.code === 'in_transaction') {
      throw new ContentError('in_transaction');
    }
    throw error;
  }
}

/** The assets of these ids, by their id in lower case; an id that names no asset is not in the map. */
async function assetsById(
  client: MediaClient,
  ids: readonly string[],
): Promise<Map<string, MediaAsset>> {
  if (ids.length === 0) return new Map();
  const { rows } = await client.query(
    `select ${ASSET_COLUMNS} from media_asset where id = any($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map((row) => [String(row['id']).toLowerCase(), assetOf(row)]));
}

/** The pictures of `blocks` whose asset is not in `passing`, as errors of the code `not_ready`. */
function notReady(blocks: readonly Block[], passing: (id: string) => boolean): BlockError[] {
  return pictureFields(blocks)
    .filter((picture) => !passing(picture.asset.toLowerCase()))
    .map((picture) => ({ block: picture.block, field: picture.field, code: 'not_ready' }));
}

/** The draft read and checked in `publish` mode, with the assets it uses: step 1. */
export async function readDraft(
  client: MediaClient,
  key: PageKey,
  expected: number,
): Promise<{ draft: Revision; blocks: Block[]; ids: string[]; assets: Map<string, MediaAsset> }> {
  const draft = await getDraft(client, key);
  if (draft === null) throw new ContentError('no_draft');
  if (draft.version !== expected) throw new ContentError('stale');
  // The mark publishes the row as it is stored. A stored block the library no longer takes would go out
  // with it, to be left out of the page at every reading: the editor saves the draft first, which writes
  // only the blocks that pass.
  if (draft.leftOut.length > 0) {
    throw new ContentError(
      'invalid',
      draft.leftOut.map((block) => ({ block: block.key, field: '', code: 'type' })),
    );
  }
  const checked = parseBlocks(draft.blocks, 'publish');
  if ('errors' in checked) throw new ContentError('invalid', checked.errors);
  const { blocks } = checked;
  const ids = assetsOf(blocks);
  const assets = await assetsById(client, ids);
  const errors = notReady(blocks, (id) => {
    const asset = assets.get(id);
    return asset?.kind === 'image' && asset.state === 'ready';
  });
  if (errors.length > 0) throw new ContentError('not_ready', errors);
  return { draft, blocks, ids, assets };
}

/**
 * Removes the schedule that names the draft `revisionId`, in the mark's transaction (docs/slices/P2-10.md,
 * choice 2: publishing now ends the schedule). docs/hardening.md, review H5, P2-10.3: the mark left the row,
 * since only a discard removed it (its `on delete cascade`), so the schedule stayed until its moment, up to
 * 366 days, naming the person who made it, and the job then dropped it and recorded a drop of a schedule the
 * staff member had ended by publishing.
 *
 * `page_schedule` is read under forced row security, open to `app_rw` for `content.manage` only
 * (0041_page_schedule_season_clone.sql), and the mark acts for the person with no permission. The editor
 * publishes only on routes whose target is `content.manage` (docs/slices/P1-04.md, decision 22), so the
 * context names that permission for this one statement and is put back to none after it: `record` and
 * every other statement of the mark run as before.
 */
async function endSchedule(client: MediaClient, revisionId: string): Promise<void> {
  await client.query(`select set_config('platform.permissions', 'content.manage', true)`);
  await client.query(`delete from page_schedule where revision_id = $1`, [revisionId]);
  await client.query(`select set_config('platform.permissions', '', true)`);
}

/**
 * Step 3, in one transaction acting for the person who publishes: the lock of the page key, the mark lock
 * shared, the draft locked and compared with what step 1 read, each picture still public (one withdrawn in
 * between is `not_ready`, and a later call publishes it again), the draft marked published, its schedule
 * removed (`endSchedule`), the candidates of the withdrawal read, then `record`.
 *
 * The pictures are read `for share`, in the order of their ids (ruling 16): a withdrawal under way by
 * `withdrawAsset` alone, which takes no lock of the pages, holds the row, so the mark waits for it to end
 * and reads what it left; and a picture read here stays public until this transaction ends.
 *
 * The candidates are every public picture named by a published revision of the page that is not the one
 * just marked, and not used by it: a picture whose withdrawal failed in an earlier publication is a
 * candidate again. They are read here, before the commit, so that a failure after it still knows them.
 */
async function markPublished(options: {
  client: MediaClient;
  key: PageKey;
  draft: Revision;
  blocks: readonly Block[];
  ids: readonly string[];
  personId: string;
  record: ((client: MediaClient, revision: Revision) => Promise<void>) | undefined;
}): Promise<{ revision: Revision; candidates: string[] }> {
  const { client, key, draft, blocks, ids, personId, record } = options;
  return inTransaction(client, '', async () => {
    await actAsPerson(client, personId);
    await client.query(PAGE_LOCK, [key]);
    await lockPublicUseShared(client);

    const locked = await client.query<{ id: string; page_id: string; version: number }>(
      `select r.id, r.page_id, r.version from page_revision r join page p on p.id = r.page_id
        where p.key = $1 and r.status = 'draft'
        for update of r`,
      [key],
    );
    const [row] = locked.rows;
    if (row === undefined) throw new ContentError('no_draft');
    if (row.id !== draft.id || row.version !== draft.version) throw new ContentError('stale');

    if (ids.length > 0) {
      const read = await client.query<{ id: string; visibility: string; state: string }>(
        `select id, visibility, state from media_asset
          where id = any($1::uuid[])
          order by id
          for share`,
        [ids],
      );
      const shown = new Set(
        read.rows
          .filter((asset) => asset.visibility === 'public' && asset.state === 'ready')
          .map((asset) => asset.id.toLowerCase()),
      );
      const errors = notReady(blocks, (id) => shown.has(id));
      if (errors.length > 0) throw new ContentError('not_ready', errors);
    }

    const marked = await client.query<{ number: number }>(
      `update page_revision
          set status = 'published', published_at = now(), published_by = $3,
              version = version + 1, updated_at = now()
        where id = $1 and version = $2 and status = 'draft'
        returning number`,
      [row.id, row.version, personId],
    );
    const [mark] = marked.rows;
    if (mark === undefined) throw new ContentError('stale');
    await endSchedule(client, row.id);
    const revision = await getRevision(client, key, mark.number);
    if (revision === null) throw new ContentError('not_found');

    const earlier = await client.query<{ asset_id: string }>(
      `select distinct m.asset_id from page_revision_media m
         join page_revision r on r.id = m.revision_id
         join media_asset a on a.id = m.asset_id
        where r.page_id = $1 and r.status = 'published' and r.number <> $2
          and a.visibility = 'public'
          and not (m.asset_id = any($3::uuid[]))
        order by m.asset_id`,
      [row.page_id, mark.number, ids],
    );

    if (record !== undefined) await record(client, revision);
    return { revision, candidates: earlier.rows.map((asset) => asset.asset_id.toLowerCase()) };
  });
}

/**
 * The question `withdrawAsset` asks first in its transaction (ruling 17), shared with the seasons
 * (docs/slices/P1-01.md, decision 16): under the lock of public use taken alone for that transaction,
 * whether the current revision of a page, or a season in a public state as its hero, uses `id`
 * (`asset_in_public_use`, 0016_season.sql). A write that would put it in public use waits for the
 * withdrawal to end, and the withdrawal waits for such a write under way to commit.
 */
export async function assetInPublicUse(client: MediaClient, id: string): Promise<boolean> {
  await client.query(`select pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [MEDIA_LOCK]);
  const used = await client.query<{ used: boolean }>(
    `select asset_in_public_use($1::uuid) as used`,
    [id],
  );
  return used.rows[0]?.used === true;
}

/**
 * Withdraws each of `candidates` that the current revision of no page uses: step 4, and the undoing of
 * step 2 when a later step fails. Each candidate is one transaction of `withdrawAsset`, which asks
 * `assetInPublicUse` first; a candidate it keeps as in use is neither withdrawn nor in `notWithdrawn`.
 *
 * It throws nothing: a candidate whose question or withdrawal fails is in `notWithdrawn`. Step 4 runs after
 * the commit, when the page is published, and a throw would tell the caller the publication failed.
 *
 * Scheduling a draft (apps/app/src/components/page-editor/schedule.ts) undoes with it the pictures its first
 * part made public when its second part is refused (review H5, P2-10.4); `assetInPublicUse` keeps a picture
 * a scheduled draft uses (`page_scheduled_asset`, 0041).
 */
export async function withdrawUnused(options: {
  client: MediaClient;
  stores: MediaStores;
  candidates: readonly string[];
}): Promise<{ withdrawn: string[]; notWithdrawn: string[] }> {
  const { client, stores, candidates } = options;
  const withdrawn: string[] = [];
  const notWithdrawn: string[] = [];
  for (const id of candidates) {
    const asked = { kept: false };
    const inUse = async (): Promise<boolean> => {
      asked.kept = await assetInPublicUse(client, id);
      return asked.kept;
    };
    try {
      await withdrawAsset({ client, stores, id, inUse });
      if (!asked.kept) withdrawn.push(id);
    } catch {
      notWithdrawn.push(id);
    }
  }
  return { withdrawn, notWithdrawn };
}

/**
 * Publishes the draft of a page, in the order of decision 13:
 *
 * 1. a read: the draft (`no_draft`), its version against `expected` (`stale`), no stored block that the
 *    library no longer takes (`invalid`, each named), its blocks in `publish` mode (`invalid`), every
 *    picture an image that is `ready` (`not_ready`, the block and field named);
 * 2. `publishAsset` for each picture not public;
 * 3. one transaction that acts for the person `personId` (a context of that person, with no permission),
 *    marks the draft published, removes the schedule that names it (`endSchedule`) and calls `record` when
 *    given, so that the audit entry `record` writes names the person;
 * 4. `withdrawAsset` for each public picture named by a published revision of the page that is not the
 *    new one, that the current revision of no page uses.
 *
 * A key outside the page keys is `not_found` before any query; a connection inside a transaction is
 * `in_transaction` before anything is read. An error in step 2 or 3 leaves the draft a draft, withdraws
 * again the pictures this call made public that no current revision uses, and is thrown on; when that undo
 * leaves any of them public, `NotWithdrawnError` is thrown instead, with the error as its `cause` and those
 * pictures in `notWithdrawn`. Nothing is thrown after the mark: a picture step 4 could not withdraw is in
 * `notWithdrawn`, and a later publication of the page withdraws it.
 */
export async function publishPage(options: {
  client: MediaClient;
  stores: MediaStores;
  key: PageKey;
  expected: number;
  personId: string;
  record?: (client: MediaClient, revision: Revision) => Promise<void>;
}): Promise<PublishResult> {
  const { client, stores, key, expected, personId, record } = options;
  if (!isPageKey(key)) throw new ContentError('not_found');
  await asContentError(() => refuseInTransaction(client, ''));

  const { draft, blocks, ids, assets } = await readDraft(client, key, expected);

  const published: string[] = [];
  let marked: { revision: Revision; candidates: string[] };
  try {
    for (const id of ids) {
      const asset = assets.get(id.toLowerCase());
      if (asset === undefined || asset.visibility === 'public') continue;
      await asContentError(() => publishAsset({ client, stores, id: asset.id }));
      published.push(asset.id);
    }
    marked = await asContentError(() =>
      markPublished({ client, key, draft, blocks, ids, personId, record }),
    );
  } catch (error) {
    // The draft is still a draft: a picture this call made public is served by no page unless a current
    // revision uses it, so it is withdrawn again. No published revision names such a picture, so no later
    // publication would withdraw what this leaves public: the caller is told which, beside the error that
    // stopped the publication.
    const { notWithdrawn } = await withdrawUnused({ client, stores, candidates: published });
    if (notWithdrawn.length > 0) throw new NotWithdrawnError(error, notWithdrawn);
    throw error;
  }

  const { revision, candidates } = marked;
  const { withdrawn, notWithdrawn } = await withdrawUnused({ client, stores, candidates });
  return { revision, published, withdrawn, notWithdrawn };
}
