/**
 * The rows of `media_asset` (docs/slices/P1-03.md, migrations/0005_media.sql): reading one, deleting one
 * with its files, and what the modules that change a row share: a transaction of their own on one
 * connection, the public store's lock, and the removal of public copies no other asset names.
 */
import { AssetError } from './errors.ts';
import { type Kind, type MediaContentType } from './kinds.ts';
import { type MediaStores } from './store.ts';
import { type Variant, type VariantFormat } from './variants.ts';

/**
 * One connection to the database: a `pg.Client`, or a client taken from a pool, never a pool. A pool may
 * send each query on another connection, and a transaction begun on one of them would stay open there.
 */
export interface MediaClient {
  // The contract's shape (docs/slices/P1-03.md): a caller names the type of the rows it reads, as `pg` lets it.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the shape of pg's query
  query<R = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface MediaAsset {
  id: string;
  kind: Kind;
  contentType: MediaContentType;
  /** The SHA-256 of the file as uploaded, in lower-case hexadecimal. */
  hash: string;
  byteSize: number;
  /** The name a download is offered under. */
  name: string | null;
  /** Of the image turned upright, once its variants are made. */
  width: number | null;
  height: number | null;
  state: 'pending' | 'ready' | 'failed';
  failure: 'decode' | 'pixels' | 'missing' | null;
  variants: Variant[];
  /** The name of a published PDF's copy; an image's copies are named in its variants. */
  publicName: string | null;
  visibility: 'private' | 'public';
  uploadedBy: string | null;
  createdAt: Date;
  processedAt: Date | null;
  publishedAt: Date | null;
}

/** The key of an asset's original in the private store. */
export function originalKey(id: string): string {
  return `${id}/original`;
}

/** The key of one of an image's variants in the private store. */
export function variantKey(id: string, width: number, format: VariantFormat): string {
  return `${id}/${String(width)}.${format}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when `id` can be an asset's id. A value that cannot is answered without asking the database. */
export function isAssetId(id: string): boolean {
  return UUID.test(id);
}

/**
 * The key of the advisory lock under which the public store is changed: two assets of one file share their
 * public copies, so publishing, withdrawing and deleting take turns. Different from the migration runner's
 * key; the number has no meaning of its own.
 */
export const PUBLIC_STORE_LOCK = '7340016259';

/** The columns of an asset, in the order `assetOf` reads them. */
export const ASSET_COLUMNS = `id, kind, content_type, hash, byte_size, name, width, height, state, failure,
  variants, public_name, visibility, uploaded_by, created_at, processed_at, published_at`;

interface StoredVariant {
  format: VariantFormat;
  width: number;
  height: number;
  bytes: number;
  public_name?: string;
}

/** A variant as the `variants` column holds it, which calls the public name `public_name`. */
export function storedVariant(variant: Variant): StoredVariant {
  const stored: StoredVariant = {
    format: variant.format,
    width: variant.width,
    height: variant.height,
    bytes: variant.bytes,
  };
  if (variant.publicName !== undefined) stored.public_name = variant.publicName;
  return stored;
}

function variantOf(stored: StoredVariant): Variant {
  const variant: Variant = {
    format: stored.format,
    width: stored.width,
    height: stored.height,
    bytes: stored.bytes,
  };
  if (stored.public_name !== undefined) variant.publicName = stored.public_name;
  return variant;
}

function dateOf(value: unknown): Date {
  if (value instanceof Date) return value;
  return typeof value === 'string' || typeof value === 'number'
    ? new Date(value)
    : new Date(Number.NaN);
}

function dateOrNull(value: unknown): Date | null {
  return value === null || value === undefined ? null : dateOf(value);
}

function numberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** An asset from a row of `ASSET_COLUMNS`. The database's checks hold each column to its list. */
export function assetOf(row: Record<string, unknown>): MediaAsset {
  const variants = (Array.isArray(row['variants']) ? row['variants'] : []) as StoredVariant[];
  return {
    id: String(row['id']),
    kind: row['kind'] as Kind,
    contentType: row['content_type'] as MediaContentType,
    hash: String(row['hash']),
    // A bigint comes from the driver as text; a file of 25 MiB at most is far inside a number.
    byteSize: Number(row['byte_size']),
    name: stringOrNull(row['name']),
    width: numberOrNull(row['width']),
    height: numberOrNull(row['height']),
    state: row['state'] as MediaAsset['state'],
    failure: (row['failure'] ?? null) as MediaAsset['failure'],
    variants: variants.map(variantOf),
    publicName: stringOrNull(row['public_name']),
    visibility: row['visibility'] as MediaAsset['visibility'],
    uploadedBy: stringOrNull(row['uploaded_by']),
    createdAt: dateOf(row['created_at']),
    processedAt: dateOrNull(row['processed_at']),
    publishedAt: dateOrNull(row['published_at']),
  };
}

/** The names of an asset's copies in the public store. */
export function publicNamesOf(asset: MediaAsset): string[] {
  const names = asset.variants.flatMap((variant) =>
    variant.publicName === undefined ? [] : [variant.publicName],
  );
  if (asset.publicName !== null) names.push(asset.publicName);
  return names;
}

type NoticeListener = (notice: { code?: string }) => void;

/** How the driver's clients tell of the server's warnings. */
interface NoticeEmitter {
  on(event: 'notice', listener: NoticeListener): unknown;
  off(event: 'notice', listener: NoticeListener): unknown;
}

function noticesOf(client: object): NoticeEmitter | undefined {
  const emitter = client as Partial<NoticeEmitter>;
  return typeof emitter.on === 'function' && typeof emitter.off === 'function'
    ? (emitter as NoticeEmitter)
    : undefined;
}

/** The code of the server's warning that BEGIN was sent inside a transaction. */
const ALREADY_IN_TRANSACTION = '25001';

/**
 * Sends BEGIN and tells whether the connection was in a transaction already: inside one, BEGIN begins
 * nothing, the server only warns (25001), and the caller's transaction is left open and as it was.
 */
async function begin(client: MediaClient): Promise<{ nested: boolean }> {
  const seen = { nested: false };
  const listener: NoticeListener = (notice) => {
    if (notice.code === ALREADY_IN_TRANSACTION) seen.nested = true;
  };
  const notices = noticesOf(client);
  notices?.on('notice', listener);
  try {
    await client.query('begin');
  } finally {
    notices?.off('notice', listener);
  }
  return seen;
}

/**
 * Refuses, with `AssetError('in_transaction')`, a connection that is in a transaction, and leaves that
 * transaction open and as it was. For a function that writes outside a transaction of its own, so that
 * what it writes is kept the moment it is written and no rollback of a caller's can take it back. The
 * BEGIN it sends to find out is rolled back at once.
 */
export async function refuseInTransaction(client: MediaClient, id: string): Promise<void> {
  const { nested } = await begin(client);
  if (nested) throw new AssetError('in_transaction', id);
  await client.query('rollback');
}

/**
 * Runs `work` in a transaction of its own on `client` and commits; whatever `work` throws rolls it back and
 * is thrown on. A connection already in a transaction is refused with `AssetError('in_transaction')`: the
 * BEGIN sent in it begins nothing, the server only warns, and a COMMIT here would end the caller's
 * transaction. That transaction is left open and as it was.
 *
 * `beforeRollback` runs when `work` throws, inside the transaction and before the rollback, so that what
 * `work` wrote outside the database is undone while the rows it locked are still held. A failure of
 * `beforeRollback` does not hide the error of `work`. A COMMIT that fails runs nothing: whether it took
 * effect is not known then, and what it would have kept may need the files.
 */
export async function inTransaction<T>(
  client: MediaClient,
  id: string,
  work: () => Promise<T>,
  beforeRollback?: () => Promise<void>,
): Promise<T> {
  const { nested } = await begin(client);
  if (nested) throw new AssetError('in_transaction', id);
  let result: T;
  try {
    // A foreign key checked at the commit would refuse a deletion after its files were removed.
    await client.query('set constraints all immediate');
    result = await work();
  } catch (error) {
    if (beforeRollback !== undefined) await beforeRollback().catch(() => undefined);
    await client.query('rollback').catch(() => undefined);
    throw error;
  }
  try {
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  }
  return result;
}

/** Takes the public store's lock until the end of the transaction. */
export async function lockPublicStore(client: MediaClient): Promise<void> {
  await client.query('select pg_advisory_xact_lock($1::bigint)', [PUBLIC_STORE_LOCK]);
}

/**
 * True when a public asset other than `id` names `name`, as a PDF's copy or as a variant's. Asked under
 * the public store's lock, so the answer holds until the transaction ends.
 */
export async function namedElsewhere(
  client: MediaClient,
  id: string,
  name: string,
): Promise<boolean> {
  const { rows } = await client.query<{ named: boolean }>(
    `select exists (
       select from media_asset
        where id <> $1 and visibility = 'public' and (public_name = $2 or variants @> $3::jsonb)
     ) as named`,
    [id, name, JSON.stringify([{ public_name: name }])],
  );
  return rows[0]?.named === true;
}

/**
 * Removes from the public store each of `names` that no public asset but `id` names. Run under the public
 * store's lock, in the transaction that makes `id` private or deletes it.
 */
export async function removeUnsharedCopies(options: {
  client: MediaClient;
  stores: MediaStores;
  id: string;
  names: readonly string[];
}): Promise<void> {
  const { client, stores, id, names } = options;
  for (const name of names) {
    if (!(await namedElsewhere(client, id, name))) await stores.public.delete(name);
  }
}

/** The asset with this id, or `null` when the id is not a UUID or there is no such asset. */
export async function getAsset(client: MediaClient, id: string): Promise<MediaAsset | null> {
  if (!isAssetId(id)) return null;
  const { rows } = await client.query(`select ${ASSET_COLUMNS} from media_asset where id = $1`, [
    id,
  ]);
  const [row] = rows;
  return row === undefined ? null : assetOf(row);
}

/** The code of a foreign key violation. */
const FOREIGN_KEY_VIOLATION = '23503';

function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === FOREIGN_KEY_VIOLATION
  );
}

/**
 * Deletes an asset and its files, in one transaction: under the public store's lock it deletes the row (a
 * row another table refers to is refused by its foreign key, `AssetError('in_use')`, and nothing is
 * removed), removes the public copies no other public asset names, then each variant and the original from
 * the private store, and commits. An error of a store rolls the row back and is thrown on; run again, it
 * removes the rest. Returns `false` when there was no such asset.
 */
export async function deleteAsset(options: {
  client: MediaClient;
  stores: MediaStores;
  id: string;
}): Promise<boolean> {
  const { client, stores, id } = options;
  if (!isAssetId(id)) return false;
  return inTransaction(client, id, async () => {
    await lockPublicStore(client);
    const { rows } = await client.query(
      `select ${ASSET_COLUMNS} from media_asset where id = $1 for update`,
      [id],
    );
    const [row] = rows;
    if (row === undefined) return false;
    const asset = assetOf(row);
    try {
      await client.query('delete from media_asset where id = $1', [id]);
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new AssetError('in_use', id);
      throw error;
    }
    await removeUnsharedCopies({ client, stores, id, names: publicNamesOf(asset) });
    for (const variant of asset.variants) {
      await stores.private.delete(variantKey(id, variant.width, variant.format));
    }
    await stores.private.delete(originalKey(id));
    return true;
  });
}
