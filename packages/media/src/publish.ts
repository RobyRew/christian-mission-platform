/**
 * Publishing a file and withdrawing it (docs/slices/P1-03.md, docs/plan/02-architecture.md §5). A published
 * file is copied from the private store into the public store under a name made from its content, which
 * the public site serves with a long cache life. An image's variants are copied, never its original.
 *
 * Two assets of one file give the same public names, so the public store is changed under one lock:
 * publishing, withdrawing and deleting take `PUBLIC_STORE_LOCK` at the start of their transaction, then
 * lock the row.
 */
import {
  ASSET_COLUMNS,
  assetOf,
  getAsset,
  inTransaction,
  isAssetId,
  lockPublicStore,
  type MediaAsset,
  namedElsewhere,
  type MediaClient,
  originalKey,
  publicNamesOf,
  removeUnsharedCopies,
  storedVariant,
  variantKey,
} from './assets.ts';
import { AssetError, StoreError } from './errors.ts';
import { extensionOf } from './kinds.ts';
import { type BlobStore, type MediaStores } from './store.ts';
import { publicName, type Variant } from './variants.ts';

/** Defined beside `deleteAsset`, which takes it too, and named here as the lock of this module. */
export { PUBLIC_STORE_LOCK } from './assets.ts';

/** The whole of a private file, which is hashed for its public name before it is copied. */
async function readPrivate(store: BlobStore, key: string): Promise<Uint8Array> {
  const file = await store.get(key);
  if (file === null) throw new StoreError('io', key);
  const pieces: Uint8Array[] = [];
  for await (const piece of file.body) pieces.push(piece);
  return Buffer.concat(pieces);
}

/** Under the public store's lock, the row of `id` locked for this transaction, or `not_found`. */
async function lockAsset(client: MediaClient, id: string): Promise<MediaAsset> {
  await lockPublicStore(client);
  const { rows } = await client.query(
    `select ${ASSET_COLUMNS} from media_asset where id = $1 for update`,
    [id],
  );
  const [row] = rows;
  if (row === undefined) throw new AssetError('not_found', id);
  return assetOf(row);
}

function updated(rows: Record<string, unknown>[], id: string): MediaAsset {
  const [row] = rows;
  if (row === undefined) throw new AssetError('not_found', id);
  return assetOf(row);
}

/**
 * Publishes an asset: copies each variant of an image, or the file of a PDF, into the public store under
 * `publicName` of its bytes with its content type, writes the names into the row, sets it public with
 * `published_at`, and commits. An asset already public is returned as it is, with nothing written. Refused:
 * an unknown id with `not_found`; an asset that is not `ready` with `not_ready`, with nothing copied. On an
 * error before the commit, the copies this call wrote that no other public asset names are removed, under
 * the public store's lock and before the rollback, and the error is thrown on: the public store holds no
 * copy of a file that stayed private.
 */
export async function publishAsset(options: {
  client: MediaClient;
  stores: MediaStores;
  id: string;
}): Promise<MediaAsset> {
  const { client, stores, id } = options;
  if (!isAssetId(id)) throw new AssetError('not_found', id);
  /** The copies this call wrote that no other public asset names: removed again if it fails. */
  const written: string[] = [];
  /** Copies one file under its public name, noting it when no other public asset names it. */
  const copy = async (bytes: Uint8Array, name: string, contentType: string): Promise<void> => {
    // Asked before the write, while the transaction can still answer; under the public store's lock the
    // answer holds until it ends.
    const shared = await namedElsewhere(client, id, name);
    if (!shared) written.push(name);
    await stores.public.put(name, bytes, contentType);
  };
  const removeWritten = async (): Promise<void> => {
    for (const name of written) await stores.public.delete(name).catch(() => undefined);
  };
  return inTransaction(
    client,
    id,
    async () => {
      const asset = await lockAsset(client, id);
      if (asset.state !== 'ready') throw new AssetError('not_ready', id);
      if (asset.visibility === 'public') return asset;

      const variants: Variant[] = [];
      let pdfName: string | null = null;
      if (asset.kind === 'image') {
        for (const variant of asset.variants) {
          const bytes = await readPrivate(
            stores.private,
            variantKey(id, variant.width, variant.format),
          );
          const name = publicName(bytes, variant.format);
          await copy(bytes, name, `image/${variant.format}`);
          variants.push({ ...variant, publicName: name });
        }
      } else {
        const bytes = await readPrivate(stores.private, originalKey(id));
        pdfName = publicName(bytes, extensionOf(asset.contentType));
        await copy(bytes, pdfName, asset.contentType);
      }

      const { rows } = await client.query(
        `update media_asset
            set variants = $2::jsonb, public_name = $3, visibility = 'public', published_at = now()
          where id = $1
          returning ${ASSET_COLUMNS}`,
        [id, JSON.stringify(variants.map(storedVariant)), pdfName],
      );
      return updated(rows, id);
    },
    removeWritten,
  );
}

/**
 * Withdraws an asset: removes each of its public copies that no other public asset names, clears its
 * public names, sets it private, and commits. An asset already private is returned as it is. An unknown id
 * is refused with `not_found`. An error of a store rolls back and is thrown on; run again, it removes the
 * rest.
 *
 * `inUse`, when given, is asked first in the transaction, before the public store's lock, on the same
 * connection: a caller that withdraws an asset only when nothing uses it asks there, under a lock of its
 * own, so that the answer and the withdrawal are one transaction (docs/slices/P1-04.md, ruling 17). An
 * answer of `true` returns the asset as it is, with nothing removed or written; a question that throws rolls
 * back, and its error is thrown on.
 */
export async function withdrawAsset(options: {
  client: MediaClient;
  stores: MediaStores;
  id: string;
  inUse?: () => Promise<boolean>;
}): Promise<MediaAsset> {
  const { client, stores, id, inUse } = options;
  if (!isAssetId(id)) throw new AssetError('not_found', id);
  return inTransaction(client, id, async () => {
    if (inUse !== undefined && (await inUse())) {
      const kept = await getAsset(client, id);
      if (kept === null) throw new AssetError('not_found', id);
      return kept;
    }
    const asset = await lockAsset(client, id);
    if (asset.visibility === 'private') return asset;

    await removeUnsharedCopies({ client, stores, id, names: publicNamesOf(asset) });
    const variants = asset.variants.map(({ format, width, height, bytes }) =>
      storedVariant({ format, width, height, bytes }),
    );
    const { rows } = await client.query(
      `update media_asset
          set variants = $2::jsonb, public_name = null, visibility = 'private', published_at = null
        where id = $1
        returning ${ASSET_COLUMNS}`,
      [id, JSON.stringify(variants)],
    );
    return updated(rows, id);
  });
}
