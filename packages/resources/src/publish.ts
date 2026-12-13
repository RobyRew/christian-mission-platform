/**
 * Publishing a resource, withdrawing it, changing its items and deleting it (docs/slices/P1-08.md,
 * decisions 7 to 9, 16, 17 and 19): a resource's PDFs are public exactly while it is published.
 *
 * The order is P1-04's (its decision 13, P-179): a PDF is made public before the mark that publishes the
 * resource or gives a published resource that PDF, and withdrawn after the mark that stops it being
 * shown. The functions of `@platform/media` begin their own transactions, so each function here takes one
 * connection outside a transaction and opens each transaction of its own on it with `withContext`.
 *
 * None of these writes changes a place in the order: each locks its own resource's row alone
 * (`lockedResource`) and never the lock of the order, as ruling 14 after the review narrows ruling 8. A move
 * of the order may wait for such a row until its transaction ends; the transaction holding the row never
 * waits for the move, so the two cannot wait on each other.
 *
 * A failure before the mark withdraws again what this call made public, unless something in public use
 * names it (`assetInPublicUse`), and names in `NotWithdrawnError` what that undo left public. Nothing is
 * thrown after the mark: a withdrawal that fails is in `notWithdrawn`, and a deletion of a PDF no row names
 * any longer that fails is logged by name and code.
 */
import { assetInPublicUse, lockPublicUseShared } from '@platform/content/publish';
import { createLogger, type Logger } from '@platform/core/log';
import { type Context, withContext } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import {
  deleteAsset,
  getAsset,
  type MediaClient,
  refuseInTransaction,
} from '@platform/media/assets';
import { AssetError } from '@platform/media/errors';
import { publishAsset, withdrawAsset } from '@platform/media/publish';
import type { MediaStores } from '@platform/media/store';

import { NotWithdrawnError, ResourceError } from './errors.ts';
import {
  type AccessInput,
  accessInput,
  fieldsOf,
  isResourceLocale,
  linkInput,
  type ResourceLocale,
} from './input.ts';
import {
  checkVisibleNow,
  getResource,
  hasLyrics,
  idOf,
  isVersion,
  lockedResource,
  raiseVersion,
  refused,
  reread,
  type Resource,
} from './store.ts';

export interface ChangeResult {
  /** The resource as the change left it. */
  resource: Resource;
  /** The assets this call made public. */
  published: string[];
  /** The assets this call withdrew. */
  withdrawn: string[];
  /**
   * The assets this call was to withdraw and could not: the change stands all the same, and the asset
   * stays public until it is withdrawn by hand.
   */
  notWithdrawn: string[];
  /** The assets this call deleted, since no row names them any longer. */
  deleted: string[];
}

export interface Base {
  client: MediaClient;
  stores: MediaStores;
  context: Context;
  id: string;
  expected: number;
  /** Where a deletion that fails is logged; a logger of the service `app` when none is given. */
  log?: Logger;
}

let defaultLog: Logger | undefined;

export function logOf(log: Logger | undefined): Logger {
  if (log !== undefined) return log;
  defaultLog ??= createLogger({ service: 'app' });
  return defaultLog;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * Turns the media package's refusals into this package's: a connection inside a transaction is
 * `in_transaction`, a PDF not ready `not_ready`, a PDF gone in between `stale`.
 */
async function asResourceError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AssetError) {
      if (error.code === 'in_transaction') throw new ResourceError('in_transaction');
      if (error.code === 'not_ready') throw new ResourceError('not_ready', ['file']);
      if (error.code === 'not_found') throw new ResourceError('stale');
    }
    throw error;
  }
}

/** The id in normal form, or `not_found` before any query; then a connection in a transaction refused. */
export async function begin(client: MediaClient, id: unknown, expected: unknown): Promise<string> {
  const resourceId = idOf(id);
  if (resourceId === null) throw new ResourceError('not_found');
  await asResourceError(() => refuseInTransaction(client, ''));
  if (!isVersion(expected)) throw new ResourceError('stale');
  return resourceId;
}

/** The resource read in a transaction of its own: `not_found` when there is none, `stale` on another version. */
async function readResource(
  client: MediaClient,
  context: Context,
  id: string,
  expected: number,
): Promise<{ resource: Resource; lyrics: boolean }> {
  return withContext(client, context, async (inner) => {
    const resource = await getResource(inner, id);
    if (resource === null) throw new ResourceError('not_found');
    if (resource.version !== expected) throw new ResourceError('stale');
    return { resource, lyrics: await hasLyrics(inner, id) };
  });
}

/**
 * Whether the files of a resource in this state are on the public site: published at the level `public`
 * (docs/slices/P2-05.md, choice 3). A resource for missionaries or leaders keeps its PDFs private.
 */
function shownOf(resource: { publishedAt: Date | null; access: string }): boolean {
  return resource.publishedAt !== null && resource.access === 'public';
}

/**
 * Withdraws `id` when nothing in public use names it: one transaction of `withdrawAsset`, which asks
 * `assetInPublicUse` first under the lock of public use taken alone. An asset private already, or gone, is
 * left alone. It throws nothing: a question or a withdrawal that fails gives `failed`.
 */
async function withdrawUnused(
  client: MediaClient,
  stores: MediaStores,
  id: string,
): Promise<'withdrawn' | 'kept' | 'failed'> {
  try {
    const asset = await getAsset(client, id);
    if (asset === null || asset.visibility === 'private') return 'kept';
    const asked = { kept: false };
    await withdrawAsset({
      client,
      stores,
      id,
      inUse: async () => {
        asked.kept = await assetInPublicUse(client, id);
        return asked.kept;
      },
    });
    return asked.kept ? 'kept' : 'withdrawn';
  } catch {
    return 'failed';
  }
}

/** Withdraws each of `ids` as `withdrawUnused` does, and sorts them by what came of it. */
async function withdrawAll(
  client: MediaClient,
  stores: MediaStores,
  ids: readonly string[],
): Promise<{ withdrawn: string[]; notWithdrawn: string[] }> {
  const withdrawn: string[] = [];
  const notWithdrawn: string[] = [];
  for (const id of ids) {
    const outcome = await withdrawUnused(client, stores, id);
    if (outcome === 'withdrawn') withdrawn.push(id);
    if (outcome === 'failed') notWithdrawn.push(id);
  }
  return { withdrawn, notWithdrawn };
}

/**
 * Undoes step 2 of a change that failed: withdraws again each asset this call made public, unless something
 * in public use names it, then throws `error`, or `NotWithdrawnError` with `error` as its cause when the undo
 * left any of them public.
 */
async function undoAndThrow(
  client: MediaClient,
  stores: MediaStores,
  published: readonly string[],
  error: unknown,
): Promise<never> {
  const { notWithdrawn } = await withdrawAll(client, stores, published);
  if (notWithdrawn.length > 0) throw new NotWithdrawnError(error, notWithdrawn);
  throw error;
}

/**
 * Deletes each of `ids`, a PDF no row of a resource names any longer (decision 9). `deleteAsset` refuses
 * one another row still names with `in_use`, which keeps it; any other failure is logged by name and code
 * and not thrown, since the change it follows stands.
 */
export async function deleteUnnamed(
  client: MediaClient,
  stores: MediaStores,
  ids: readonly string[],
  log: Logger,
): Promise<string[]> {
  const deleted: string[] = [];
  for (const id of ids) {
    try {
      if (await deleteAsset({ client, stores, id })) deleted.push(id);
    } catch (error) {
      if (error instanceof AssetError && error.code === 'in_use') continue;
      const { name, code } = error as { name?: unknown; code?: unknown };
      log.warn('resource file not deleted', {
        asset: id,
        error: typeof name === 'string' ? name : 'Error',
        code: typeof code === 'string' ? code : null,
      });
    }
  }
  return deleted;
}

/**
 * Inside the transaction of a mark, under the lock of public use: the PDFs of `ids` read `for share`, in the
 * order of their ids, each still public and ready; `stale` when one is not, so that nothing is written and
 * the next attempt publishes it again (P1-01 ruling 10). A withdrawal under way holds the row, so the read
 * waits for it to end; a PDF read here stays public until the transaction ends.
 */
async function refuseUnshown(client: MediaClient, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const { rows } = await client.query<{ id: string; visibility: string; state: string }>(
    `select id, visibility, state from media_asset
      where id = any($1::uuid[])
      order by id
      for share`,
    [ids],
  );
  const shown = new Set(
    rows
      .filter((asset) => asset.visibility === 'public' && asset.state === 'ready')
      .map((asset) => asset.id.toLowerCase()),
  );
  if (ids.some((id) => !shown.has(id.toLowerCase()))) throw new ResourceError('stale');
}

function unchanged(resource: Resource): ChangeResult {
  return { resource, published: [], withdrawn: [], notWithdrawn: [], deleted: [] };
}

/**
 * Publishes a resource, in the order of decision 8:
 *
 * 1. a read: the resource (`not_found`), its version (`stale`), tags of draft seasons only
 *    (`not_visible`), no item or no English title (`invalid`), each PDF `ready` (`not_ready`);
 * 2. `publishAsset` for each PDF not public;
 * 3. one transaction: the lock of public use shared, the row locked and compared again, each PDF read
 *    `for share` and still public (`stale` otherwise, nothing written), `published_at`, `version`, the rule
 *    of decision 7 checked, one `resource.publish`.
 *
 * A published resource is returned unchanged with empty lists.
 */
export async function publishResource(options: Base): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  const id = await begin(client, options.id, expected);

  const { resource: read, lyrics } = await readResource(client, context, id, expected);
  if (read.publishedAt !== null) return unchanged(read);
  if (read.seasons.length > 0 && read.seasons.every((season) => season.state === 'draft')) {
    throw new ResourceError('not_visible', ['seasons']);
  }
  // A song is visible with its lyrics alone (docs/slices/P2-05.md, choice 4).
  if (read.items.length === 0 && !lyrics) throw new ResourceError('invalid', ['items']);
  if (read.title.en.trim() === '') throw new ResourceError('invalid', ['title']);
  if (read.items.some((item) => item.file !== null && item.file.state !== 'ready')) {
    throw new ResourceError('not_ready', ['file']);
  }
  // Below the public level nothing is made public: its PDFs stay in the private store (choice 3).
  const shows = read.access === 'public';
  const files = shows ? read.items.flatMap((item) => (item.file === null ? [] : [item.file])) : [];

  const published: string[] = [];
  let resource: Resource;
  try {
    for (const file of files) {
      if (file.visibility === 'public') continue;
      await asResourceError(() => publishAsset({ client, stores, id: file.asset }));
      published.push(file.asset);
    }
    resource = await refused(() =>
      withContext(client, context, async (inner) => {
        await lockPublicUseShared(inner);
        const row = await lockedResource(inner, id, expected);
        if (row.published) throw new ResourceError('stale');
        const assets = shows
          ? rowsOf<{ asset_id: string }>(
              await inner.query(
                `select asset_id from resource_item where resource_id = $1 and asset_id is not null`,
                [id],
              ),
            ).map((item) => item.asset_id)
          : [];
        await refuseUnshown(inner, assets);
        const marked = await inner.query(
          `update resource set published_at = now(), version = version + 1, updated_at = now()
            where id = $1 and version = $2 and published_at is null`,
          [id, row.version],
        );
        if ((marked.rowCount ?? 0) !== 1) throw new ResourceError('stale');
        await checkVisibleNow(inner);
        await recordChange(inner, {
          action: 'resource.publish',
          entity: 'resource',
          entityId: id,
          fields: ['published_at'],
        });
        return reread(inner, id);
      }),
    );
  } catch (error) {
    return undoAndThrow(client, stores, published, error);
  }
  return { resource, published, withdrawn: [], notWithdrawn: [], deleted: [] };
}

/**
 * Withdraws a resource (decision 8): one transaction locks the row, compares its version, clears
 * `published_at` and writes one `resource.unpublish`; then each of its public PDFs is withdrawn unless
 * something in public use names it. A withdrawal that fails is in `notWithdrawn`, and the resource is
 * unpublished all the same. An unpublished resource is returned unchanged with empty lists.
 */
export async function unpublishResource(options: Base): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  const id = await begin(client, options.id, expected);

  const marked = await refused(() =>
    withContext(client, context, async (inner) => {
      const row = await lockedResource(inner, id, expected);
      if (!row.published) return { resource: await reread(inner, id), candidates: null };
      const result = await inner.query(
        `update resource set published_at = null, version = version + 1, updated_at = now()
          where id = $1 and version = $2`,
        [id, row.version],
      );
      if ((result.rowCount ?? 0) !== 1) throw new ResourceError('stale');
      await recordChange(inner, {
        action: 'resource.unpublish',
        entity: 'resource',
        entityId: id,
        fields: ['published_at'],
      });
      const candidates = rowsOf<{ asset_id: string }>(
        await inner.query(
          `select i.asset_id from resource_item i join media_asset a on a.id = i.asset_id
            where i.resource_id = $1 and a.visibility = 'public'
            order by i.asset_id`,
          [id],
        ),
      ).map((item) => item.asset_id);
      return { resource: await reread(inner, id), candidates };
    }),
  );
  if (marked.candidates === null) return unchanged(marked.resource);

  const { withdrawn, notWithdrawn } = await withdrawAll(client, stores, marked.candidates);
  return { resource: marked.resource, published: [], withdrawn, notWithdrawn, deleted: [] };
}

/** The locale of an item, or `invalid` with `locale` before any query. */
function localeOf(locale: unknown): ResourceLocale {
  if (!isResourceLocale(locale)) throw new ResourceError('invalid', ['locale']);
  return locale;
}

/** The value of an item checked before any query: an asset's id in normal form, or an address by `safeHref`. */
function itemValue(value: unknown): { asset: string } | { url: string } {
  if (typeof value === 'object' && value !== null && 'asset' in value) {
    const asset = idOf(value.asset);
    if (asset === null) throw new ResourceError('invalid', ['file']);
    return { asset };
  }
  if (typeof value === 'object' && value !== null && 'url' in value) {
    const parsed = linkInput.safeParse(value.url);
    if (!parsed.success) throw new ResourceError('invalid', fieldsOf(parsed.error, 'url'));
    return { url: parsed.data };
  }
  throw new ResourceError('invalid', ['file', 'url']);
}

/**
 * Sets the item of one language: a PDF of the media library or an address (decision 9).
 *
 * The asset must be a PDF (`invalid`, field `file`) and `ready` (`not_ready`). On a published resource:
 * (1) `publishAsset` of the new PDF; (2) the mark, under the lock of public use shared, with the PDF read
 * `for share` and still public, one `resource.set_item`; (3) the replaced PDF withdrawn unless something
 * in public use names it; (4) the replaced PDF deleted when no row names it any longer. A failure in (1)
 * or (2) withdraws the new PDF again unless it is in public use. On an unpublished resource, (2) and (4)
 * only.
 */
export async function setItem(
  options: Base & { locale: ResourceLocale; value: { asset: string } | { url: string } },
): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  const locale = localeOf(options.locale);
  const value = itemValue(options.value);
  const id = await begin(client, options.id, expected);
  const asset = 'asset' in value ? value.asset : null;

  const read = await withContext(client, context, async (inner) => {
    const resource = await getResource(inner, id);
    if (resource === null) throw new ResourceError('not_found');
    if (resource.version !== expected) throw new ResourceError('stale');
    if (asset === null) return { resource, file: null };
    const file = await getAsset(inner, asset);
    if (file?.kind !== 'pdf') throw new ResourceError('invalid', ['file']);
    if (file.state !== 'ready') throw new ResourceError('not_ready', ['file']);
    return { resource, file };
  });
  const wasPublished = read.resource.publishedAt !== null;
  const shown = shownOf(read.resource);

  const published: string[] = [];
  let marked: { resource: Resource; replaced: string | null };
  try {
    const { file } = read;
    if (shown && file !== null && file.visibility === 'private') {
      await asResourceError(() => publishAsset({ client, stores, id: file.id }));
      published.push(file.id);
    }
    marked = await refused(() =>
      withContext(client, context, async (inner) => {
        if (shown && asset !== null) await lockPublicUseShared(inner);
        const row = await lockedResource(inner, id, expected);
        // Published or withdrawn in between raises the version, so the comparison above has refused it.
        if (row.published !== wasPublished) throw new ResourceError('stale');
        if (shown && asset !== null) await refuseUnshown(inner, [asset]);
        const [before] = rowsOf<{ asset_id: string | null; url: string | null }>(
          await inner.query(
            `select asset_id, url from resource_item where resource_id = $1 and locale = $2 for update`,
            [id, locale],
          ),
        );
        const url = 'url' in value ? value.url : null;
        await inner.query(
          `insert into resource_item (resource_id, locale, asset_id, url) values ($1, $2, $3, $4)
           on conflict (resource_id, locale) do update set asset_id = excluded.asset_id, url = excluded.url`,
          [id, locale, asset, url],
        );
        await raiseVersion(inner, id, row.version);
        await checkVisibleNow(inner);
        const fields: string[] = [];
        if (before === undefined) fields.push('locale');
        if ((before?.asset_id ?? null) !== asset) fields.push('asset_id');
        if ((before?.url ?? null) !== url) fields.push('url');
        await recordChange(inner, {
          action: 'resource.set_item',
          entity: 'resource',
          entityId: id,
          fields,
        });
        const replaced = before?.asset_id ?? null;
        return {
          resource: await reread(inner, id),
          replaced: replaced !== null && replaced !== asset ? replaced : null,
        };
      }),
    );
  } catch (error) {
    return undoAndThrow(client, stores, published, error);
  }

  return afterItemChange({
    client,
    stores,
    log: logOf(options.log),
    resource: marked.resource,
    published,
    removed: marked.replaced,
    shown,
  });
}

/**
 * Steps (3) and (4) of an item change: the PDF the change let go of withdrawn when the resource is
 * published, then deleted when no row names it any longer. A PDF deleted is no longer public either, so it
 * leaves `notWithdrawn`.
 */
async function afterItemChange(options: {
  client: MediaClient;
  stores: MediaStores;
  log: Logger;
  resource: Resource;
  published: string[];
  removed: string | null;
  shown: boolean;
}): Promise<ChangeResult> {
  const { client, stores, log, resource, published, removed, shown } = options;
  if (removed === null)
    return { resource, published, withdrawn: [], notWithdrawn: [], deleted: [] };
  const { withdrawn, notWithdrawn } = shown
    ? await withdrawAll(client, stores, [removed])
    : { withdrawn: [], notWithdrawn: [] };
  const deleted = await deleteUnnamed(client, stores, [removed], log);
  return {
    resource,
    published,
    withdrawn,
    notWithdrawn: notWithdrawn.filter((asset) => !deleted.includes(asset)),
    deleted,
  };
}

/**
 * Removes the item of one language (decision 9): `not_found` when the resource has none in it; the last
 * item of a published resource is `invalid` with `items` (the deferred trigger holds it too). One
 * transaction removes the row and writes one `resource.remove_item`; then, as `setItem` (3) and (4), its
 * PDF is withdrawn when the resource is published and deleted when no row names it any longer.
 */
export async function removeItem(
  options: Base & { locale: ResourceLocale },
): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  const locale = localeOf(options.locale);
  const id = await begin(client, options.id, expected);

  const marked = await refused(() =>
    withContext(client, context, async (inner) => {
      const row = await lockedResource(inner, id, expected);
      const items = rowsOf<{ locale: string; asset_id: string | null; url: string | null }>(
        await inner.query(
          `select locale, asset_id, url from resource_item where resource_id = $1 for update`,
          [id],
        ),
      );
      const item = items.find((candidate) => candidate.locale === locale);
      if (item === undefined) throw new ResourceError('not_found');
      if (row.published && items.length === 1 && !(await hasLyrics(inner, id))) {
        throw new ResourceError('invalid', ['items']);
      }
      await inner.query(`delete from resource_item where resource_id = $1 and locale = $2`, [
        id,
        locale,
      ]);
      await raiseVersion(inner, id, row.version);
      await checkVisibleNow(inner);
      await recordChange(inner, {
        action: 'resource.remove_item',
        entity: 'resource',
        entityId: id,
        fields: ['locale', item.asset_id === null ? 'url' : 'asset_id'],
      });
      return {
        resource: await reread(inner, id),
        removed: item.asset_id,
        shown: row.published && row.access_level === 'public',
      };
    }),
  );

  return afterItemChange({
    client,
    stores,
    log: logOf(options.log),
    resource: marked.resource,
    published: [],
    removed: marked.removed,
    shown: marked.shown,
  });
}

/**
 * Deletes a resource (decision 16): a published one is `published`, and the table's trigger refuses it for
 * every role too. Otherwise one transaction deletes the row, its items and tags going by cascade, and
 * writes one `resource.delete`; then each of its PDFs is deleted when no row names it any longer.
 */
export async function deleteResource(options: Base): Promise<{ deleted: string[] }> {
  const { client, stores, context, expected } = options;
  const id = await begin(client, options.id, expected);

  const assets = await refused(() =>
    withContext(client, context, async (inner) => {
      const row = await lockedResource(inner, id, expected);
      if (row.published) throw new ResourceError('published');
      // Its PDFs, and a song's audio (docs/slices/P2-05.md), which the cascade lets go of.
      const named = rowsOf<{ asset_id: string }>(
        await inner.query(
          `select asset_id from resource_item where resource_id = $1 and asset_id is not null
           union
           select audio_asset_id from song where resource_id = $1 and audio_asset_id is not null
           order by 1`,
          [id],
        ),
      ).map((item) => item.asset_id);
      await inner.query(`delete from resource where id = $1`, [id]);
      await recordChange(inner, {
        action: 'resource.delete',
        entity: 'resource',
        entityId: id,
      });
      return named;
    }),
  );

  return { deleted: await deleteUnnamed(client, stores, assets, logOf(options.log)) };
}

/**
 * Sets who may read a resource and whether a device keeps it for reading offline (docs/slices/P2-05.md,
 * choices 1, 3 and 8), against the version the caller read; `invalid` with `access` or `offline` when the
 * input fails its schema. A published resource that comes to the level `public` has its PDFs made public
 * before the mark, in the order of a publication (decision 8 of P1-08); one that leaves it has them withdrawn
 * after the mark, unless something in public use names them. One `resource.set_access` names the columns
 * that changed. Nothing changed gives the resource back with empty lists.
 */
export async function setAccess(options: Base & { input: AccessInput }): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  const parsed = accessInput.safeParse(options.input);
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  if (!parsed.success) {
    throw new ResourceError(
      'invalid',
      fieldsOf(parsed.error).map((field) => (field === 'level' ? 'access' : field)),
    );
  }
  const { level, offline } = parsed.data;
  const id = await begin(client, options.id, expected);

  const { resource: read } = await readResource(client, context, id, expected);
  if (read.access === level && read.offline === offline) return unchanged(read);
  const published = read.publishedAt !== null;
  const comes = published && read.access !== 'public' && level === 'public';
  const leaves = published && read.access === 'public' && level !== 'public';
  if (comes && read.items.some((item) => item.file !== null && item.file.state !== 'ready')) {
    throw new ResourceError('not_ready', ['file']);
  }

  const made: string[] = [];
  let marked: { resource: Resource; candidates: string[] };
  try {
    if (comes) {
      for (const item of read.items) {
        const { file } = item;
        if (file === null || file.visibility === 'public') continue;
        await asResourceError(() => publishAsset({ client, stores, id: file.asset }));
        made.push(file.asset);
      }
    }
    marked = await refused(() =>
      withContext(client, context, async (inner) => {
        if (comes) await lockPublicUseShared(inner);
        const row = await lockedResource(inner, id, expected);
        if (row.published !== published) throw new ResourceError('stale');
        const assets = rowsOf<{ asset_id: string; visibility: string }>(
          await inner.query(
            `select i.asset_id, a.visibility from resource_item i
               join media_asset a on a.id = i.asset_id
              where i.resource_id = $1
              order by i.asset_id`,
            [id],
          ),
        );
        if (comes)
          await refuseUnshown(
            inner,
            assets.map((asset) => asset.asset_id),
          );
        const result = await inner.query(
          `update resource set access_level = $3, offline = $4, version = version + 1, updated_at = now()
            where id = $1 and version = $2`,
          [id, row.version, level, offline],
        );
        if ((result.rowCount ?? 0) !== 1) throw new ResourceError('stale');
        const fields: string[] = [];
        if (row.access_level !== level) fields.push('access_level');
        if (row.offline !== offline) fields.push('offline');
        await recordChange(inner, {
          action: 'resource.set_access',
          entity: 'resource',
          entityId: id,
          fields,
        });
        return {
          resource: await reread(inner, id),
          candidates: leaves
            ? assets.filter((asset) => asset.visibility === 'public').map((asset) => asset.asset_id)
            : [],
        };
      }),
    );
  } catch (error) {
    return undoAndThrow(client, stores, made, error);
  }
  const { withdrawn, notWithdrawn } = await withdrawAll(client, stores, marked.candidates);
  return { resource: marked.resource, published: made, withdrawn, notWithdrawn, deleted: [] };
}
