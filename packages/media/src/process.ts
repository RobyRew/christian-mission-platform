/**
 * The image pipeline (docs/slices/P1-03.md, docs/plan/02-architecture.md §5): an accepted image is
 * re-encoded into AVIF and WebP at the widths of the ladder, upright, in sRGB and without its metadata. The
 * one module of the package that imports `sharp`, and only the worker imports it, so neither `web` nor `app`
 * bundles the image library.
 *
 * The asset's `state` is the work list: a pending image is claimed with `FOR UPDATE SKIP LOCKED`, so two
 * runs never take one image, and processed in a transaction of its own.
 */
import sharp, { type Metadata, type OutputInfo, type Sharp } from 'sharp';

import {
  ASSET_COLUMNS,
  assetOf,
  inTransaction,
  isAssetId,
  type MediaAsset,
  type MediaClient,
  originalKey,
  storedVariant,
  variantKey,
} from './assets.ts';
import { type Box, cropFor, type Size } from './crop.ts';
import { PendingError } from './errors.ts';
import { MAX_IMAGE_PIXELS, type MediaContentType } from './kinds.ts';
import { type BlobStore } from './store.ts';
import { VARIANT_FORMATS, type Variant, type VariantFormat, variantWidths } from './variants.ts';

export const AVIF_QUALITY = 50;
export const WEBP_QUALITY = 75;

/** Why an image has no variants: the library could not read it, it is too large, or its original is gone. */
export type ProcessFailure = 'decode' | 'pixels' | 'missing';

export type ProcessOutcome =
  { id: string; state: 'ready' } | { id: string; state: 'failed'; failure: ProcessFailure };

// One large image must not take the memory of a server shared by every service: libvips keeps no cache of
// its operations, and images are processed one after another, never side by side.
sharp.cache(false);

/** What reading and encoding an image gave: its variants, or why it has none. */
type Encoded =
  | { state: 'ready'; width: number; height: number; variants: Variant[] }
  | { state: 'failed'; failure: ProcessFailure };

/** Marks an error of `sharp`, which fails the image, from one of the store, which leaves it pending. */
class DecodeFailure extends Error {
  constructor() {
    super('The image could not be read or encoded');
    this.name = 'DecodeFailure';
  }
}

/** The end of the last run of `sharp` that was let in: the next one waits for it. */
let lastTurn: Promise<unknown> = Promise.resolve();

/**
 * One run of `sharp` that opens an image, alone in the process (docs/slices/P1-21.md, "The job"). The worker's two
 * lanes draw a season's picture and decode a receipt's photograph with the same library, in the memory of one
 * small container. The turn is held for one run and not for all the copies of an upload, because the reading of
 * a receipt waits for it under a lease of its own.
 */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = lastTurn.then(work);
  // Whether a run gave an image or an error is its caller's: the next one begins either way.
  lastTurn = turn.catch(() => undefined);
  return turn;
}

async function decoding<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch {
    throw new DecodeFailure();
  }
}

/** The whole of a stored file. The private store holds originals of 25 MiB at most. */
async function bytesOf(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const pieces: Uint8Array[] = [];
  for await (const piece of stream) pieces.push(piece);
  return Buffer.concat(pieces);
}

/**
 * True when the format the header read reports is the one the upload was accepted as. The library picks
 * its decoder by its own look at the bytes, so a file accepted as one type could otherwise be decoded as
 * another. For AVIF the library reports the container, `heif`, with the compression `av1`.
 */
function isAcceptedFormat(contentType: MediaContentType, metadata: Metadata): boolean {
  switch (contentType) {
    case 'image/jpeg':
      return metadata.format === 'jpeg';
    case 'image/png':
      return metadata.format === 'png';
    case 'image/webp':
      return metadata.format === 'webp';
    case 'image/avif':
      return metadata.format === 'heif' && metadata.compression === 'av1';
    default:
      return false;
  }
}

function isUsableSide(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** An original whose bytes are an image of the accepted format and of a usable size, or why it is not. */
type Opened =
  | { state: 'open'; input: Buffer; width: number; height: number }
  | { state: 'failed'; failure: ProcessFailure };

/**
 * Reads an original from the store, and its header; its sides are given upright. One that is not in the store
 * gives `missing`; an error of `sharp`, a format other than the accepted one or a header with no usable size
 * gives `decode`; an error of the store is thrown.
 */
async function openOriginal(
  store: BlobStore,
  asset: Pick<MediaAsset, 'id' | 'contentType'>,
): Promise<Opened> {
  const original = await store.get(originalKey(asset.id));
  if (original === null) return { state: 'failed', failure: 'missing' };
  const input = await bytesOf(original.body);

  // The header only, with no pixel limit of the library's: the library applies its own limit when it opens
  // a file, the header read included, and that would end a picture bomb as `decode`. `MAX_IMAGE_PIXELS`
  // decides here, from the size the header declares, before anything is decoded.
  let metadata: Metadata;
  try {
    metadata = await inTurn(() => sharp(input, { limitInputPixels: false }).metadata());
  } catch {
    return { state: 'failed', failure: 'decode' };
  }
  if (!isAcceptedFormat(asset.contentType, metadata)) return { state: 'failed', failure: 'decode' };
  if (!isUsableSide(metadata.width) || !isUsableSide(metadata.height)) {
    return { state: 'failed', failure: 'decode' };
  }
  if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
    return { state: 'failed', failure: 'pixels' };
  }
  const upright = metadata.autoOrient;
  if (!isUsableSide(upright.width) || !isUsableSide(upright.height)) {
    return { state: 'failed', failure: 'decode' };
  }
  return { state: 'open', input, width: upright.width, height: upright.height };
}

/** The quality of the copy a reading service is given: small print keeps its edges. */
const COPY_QUALITY = 82;

/**
 * An original as a JPEG copy made in memory for a service outside this server (docs/slices/P3-02.md): upright,
 * at most `side` pixels on its long side, on white where it was transparent, and with no metadata, so that
 * neither the place nor the phone it was taken with leaves with it. Nothing when it cannot be made; an error
 * of the store is thrown.
 */
export async function jpegCopy(
  store: BlobStore,
  asset: Pick<MediaAsset, 'id' | 'contentType'>,
  side: number,
): Promise<Buffer | null> {
  const opened = await openOriginal(store, asset);
  if (opened.state === 'failed') return null;
  try {
    const { input } = opened;
    return await inTurn(() =>
      sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, pages: 1, autoOrient: true })
        .toColourspace('srgb')
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .jpeg({ quality: COPY_QUALITY })
        .toBuffer(),
    );
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------
// A drawn picture (docs/slices/P1-21.md)
// ---------------------------------------------------------------------------------------------------------

/** The most bytes of a drawn picture: what WhatsApp asks of a preview, and what `season_picture` takes. */
export const PICTURE_MAX_BYTES = 600_000;

/** The first quality of a drawing, whose flat colours and letters keep their edges at 4:4:4, and of a photograph. */
const DRAWING_QUALITY = 82;
const PHOTO_QUALITY = 80;
/** What a picture that comes out too large is written at again. */
const LOWER_QUALITIES = [70, 60] as const;

/** Why a picture was not drawn: its photograph or its drawing could not be read, or it stays too large. */
export type DrawFailureCode = 'decode' | 'too_large';

export class DrawFailure extends Error {
  readonly code: DrawFailureCode;

  constructor(code: DrawFailureCode) {
    super(`The picture was not drawn: ${code}`);
    this.name = 'DrawFailure';
    this.code = code;
  }
}

/** The longest side of the small copy the point the eye goes to is looked for in. */
const FOCUS_SIDE = 240;

/**
 * The point of a photograph the eye goes to, in its own pixels, by the library's attention strategy; its middle
 * when the strategy has none. The strategy answers only where something is cut away, so the small copy is of
 * another proportion than the photograph: a square, and two to one for a photograph near a square.
 *
 * The copy is never larger than the photograph's shorter side. The library gives the point in the pixels of a
 * photograph it enlarged, so that of a banner 100 px high came out beyond its edge; and a strip 1 px wide was
 * enlarged 240 times both ways before anything was cut, which took minutes of the queue.
 */
async function focusOf(bytes: Uint8Array, photo: Size): Promise<{ x: number; y: number }> {
  const ratio = photo.width / photo.height;
  const nearSquare = ratio > 0.8 && ratio < 1.25;
  const side = Math.min(FOCUS_SIDE, photo.width, photo.height);
  const { info } = await sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS })
    .resize({
      width: side,
      height: nearSquare ? Math.ceil(side / 2) : side,
      fit: 'cover',
      position: sharp.strategy.attention,
    })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    x: info.attentionX ?? photo.width / 2,
    y: info.attentionY ?? photo.height / 2,
  };
}

/** The photograph a picture is drawn over: a copy of it, the part of the picture it fills, and what is seen of it. */
export interface PicturePhoto {
  bytes: Uint8Array;
  frame: Box;
  /** The part of the frame no words cover. */
  clear: Box;
}

/**
 * A picture as a JPEG in sRGB without metadata, at most `PICTURE_MAX_BYTES`: the drawing `svg`, over the
 * photograph when there is one. The drawing is made of paths alone, so no font is looked for. Throws a
 * `DrawFailure`. The two readings of the photograph are one run: the picture is held once and not twice.
 */
export async function drawPicture(options: {
  svg: string;
  width: number;
  height: number;
  photo: PicturePhoto | null;
}): Promise<Buffer> {
  const { width, height, photo } = options;
  const drawing = Buffer.from(options.svg);
  const layer = async (): Promise<Sharp> => {
    if (photo === null) return sharp(drawing);
    const { bytes, frame, clear } = photo;
    const { width: across, height: down } = await sharp(bytes, {
      limitInputPixels: MAX_IMAGE_PIXELS,
    }).metadata();
    const size = { width: across, height: down };
    const crop = cropFor({ photo: size, focus: await focusOf(bytes, size), frame, clear });
    return (
      sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS })
        .extract(crop)
        .resize({
          width: Math.round(frame.width),
          height: Math.round(frame.height),
          fit: 'fill',
        })
        .toColourspace('srgb')
        // On white where it was transparent, as `jpegCopy` lays it: the colour under a transparent pixel is often black.
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .extend({
          left: Math.round(frame.left),
          top: Math.round(frame.top),
          right: width - Math.round(frame.left) - Math.round(frame.width),
          bottom: height - Math.round(frame.top) - Math.round(frame.height),
          // Under the drawing everywhere but in the opening, which this never reaches.
          background: { r: 255, g: 255, b: 255 },
        })
        .composite([{ input: drawing }])
    );
  };
  return inTurn(async () => {
    let pixels: Buffer;
    let channels: 1 | 2 | 3 | 4;
    try {
      const { data, info } = await (
        await layer()
      )
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      pixels = data;
      ({ channels } = info);
    } catch {
      throw new DrawFailure('decode');
    }
    for (const quality of [photo === null ? DRAWING_QUALITY : PHOTO_QUALITY, ...LOWER_QUALITIES]) {
      const file = await sharp(pixels, { raw: { width, height, channels } })
        .jpeg({
          quality,
          chromaSubsampling: photo === null ? '4:4:4' : '4:2:0',
        })
        .toBuffer();
      if (file.length <= PICTURE_MAX_BYTES) return file;
    }
    throw new DrawFailure('too_large');
  });
}

/**
 * Opens the original, then decodes and encodes each variant, writing each to the store as it is made and
 * noting its key in `written`. An original `openOriginal` refuses gives `failed` with its reason, an error of
 * `sharp` `decode`; an error of the store is thrown.
 */
async function encode(options: {
  store: BlobStore;
  asset: MediaAsset;
  written: string[];
}): Promise<Encoded> {
  const { store, asset, written } = options;
  const { id } = asset;
  const opened = await openOriginal(store, asset);
  if (opened.state === 'failed') return opened;
  const { input, ...upright } = opened;

  const variants: Variant[] = [];
  try {
    for (const width of variantWidths(upright.width)) {
      for (const format of VARIANT_FORMATS) {
        const { data, info } = await decoding(() => inTurn(() => variant(input, width, format)));
        const variantPath = variantKey(id, width, format);
        // Noted before the write: a write that fails half way leaves nothing, and its key is removed anyway.
        written.push(variantPath);
        await store.put(variantPath, data, `image/${format}`);
        variants.push({ format, width: info.width, height: info.height, bytes: data.length });
      }
    }
  } catch (error) {
    if (error instanceof DecodeFailure) return { state: 'failed', failure: 'decode' };
    throw error;
  }
  return { state: 'ready', width: upright.width, height: upright.height, variants };
}

/**
 * One variant: the first frame only, turned upright from its orientation tag, in sRGB, resized to `width`
 * with its height in proportion, and encoded with no metadata, since none is asked for.
 */
async function variant(
  input: Buffer,
  width: number,
  format: VariantFormat,
): Promise<{ data: Buffer; info: OutputInfo }> {
  const pipeline = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, pages: 1, autoOrient: true })
    .toColourspace('srgb')
    .resize({ width, withoutEnlargement: true });
  const encoder =
    format === 'avif'
      ? pipeline.avif({ quality: AVIF_QUALITY })
      : pipeline.webp({ quality: WEBP_QUALITY });
  return encoder.toBuffer({ resolveWithObject: true });
}

/** Removes the variants a run wrote. A key that was never written is no error. */
async function removeWritten(store: BlobStore, written: readonly string[]): Promise<void> {
  for (const key of written) await store.delete(key);
}

/**
 * Processes a claimed asset inside its transaction and records the outcome. A failed image keeps no
 * variant: those written are removed before the commit.
 */
async function processClaimed(options: {
  client: MediaClient;
  store: BlobStore;
  asset: MediaAsset;
  written: string[];
}): Promise<ProcessOutcome> {
  const { client, store, asset, written } = options;
  const encoded = await encode({ store, asset, written });
  if (encoded.state === 'failed') {
    await removeWritten(store, written);
    written.length = 0;
    await client.query(
      `update media_asset set state = 'failed', failure = $2, processed_at = now() where id = $1`,
      [asset.id, encoded.failure],
    );
    return { id: asset.id, state: 'failed', failure: encoded.failure };
  }
  await client.query(
    `update media_asset
        set width = $2, height = $3, variants = $4::jsonb, state = 'ready', processed_at = now()
      where id = $1`,
    [asset.id, encoded.width, encoded.height, JSON.stringify(encoded.variants.map(storedVariant))],
  );
  return { id: asset.id, state: 'ready' };
}

/**
 * Claims one pending image with `query` and `values` and processes it, in a transaction of its own.
 * `null` when there is none to claim. The id of the image claimed is set on `claimed` as soon as it is
 * claimed, so a caller knows which one an error came from.
 *
 * On an error before the commit, the variants written are removed while the row is still locked, before
 * the rollback: no other run can claim the image and write the same keys in between. The asset stays
 * pending and the error is thrown on. An error of the commit itself removes nothing, since whether the row
 * became `ready` is not known then, and a `ready` row needs its files.
 */
async function claimAndProcess(options: {
  client: MediaClient;
  store: BlobStore;
  id: string;
  query: string;
  values: unknown[];
  claimed: { id?: string };
}): Promise<ProcessOutcome | null> {
  const { client, store, id, query, values, claimed } = options;
  const written: string[] = [];
  return inTransaction(
    client,
    id,
    async () => {
      const { rows } = await client.query(query, values);
      const [row] = rows;
      if (row === undefined) return null;
      const asset = assetOf(row);
      claimed.id = asset.id;
      return processClaimed({ client, store, asset, written });
    },
    // The first error is the one thrown; a failure to remove a variant does not hide it.
    () => removeWritten(store, written),
  );
}

/**
 * Processes one image: when it is an image in state `pending` and no other run holds it, its variants are
 * made and it ends `ready`, or `failed` with `decode` (the image library could not read or encode it, or
 * it is not of the type it was accepted as), `pixels` (its header declares more than `MAX_IMAGE_PIXELS`)
 * or `missing` (its original is not in the store). `null`, with nothing changed, when there is no such
 * image to take.
 */
export async function processAsset(options: {
  client: MediaClient;
  store: BlobStore;
  id: string;
}): Promise<ProcessOutcome | null> {
  const { client, store, id } = options;
  if (!isAssetId(id)) return null;
  return claimAndProcess({
    client,
    store,
    id,
    query: `select ${ASSET_COLUMNS} from media_asset
             where id = $1 and kind = 'image' and state = 'pending'
               for update skip locked`,
    values: [id],
    claimed: {},
  });
}

/**
 * Processes up to `limit` pending images, the oldest first, one transaction each, and returns the outcomes
 * in order. `limit` counts the images claimed, those whose processing threw included. Stops early when no
 * pending image is left to claim.
 *
 * An image whose processing throws (an error of the store or the database) is left pending and passed
 * over: it is claimed at most once in a call, and the others are processed. Once they are, a
 * `PendingError` is thrown that carries their outcomes and the first error. An error that comes before an
 * image was claimed (the connection, the claim itself) ends the call, since it would come back for every
 * image: it is thrown as it is when nothing was processed before it, and inside a `PendingError` otherwise.
 */
export async function processPending(options: {
  client: MediaClient;
  store: BlobStore;
  limit: number;
}): Promise<ProcessOutcome[]> {
  const { client, store, limit } = options;
  const outcomes: ProcessOutcome[] = [];
  const passedOver: string[] = [];
  let firstError: { error: unknown } | undefined;
  for (let claims = 0; claims < limit; claims += 1) {
    const claimed: { id?: string } = {};
    let outcome: ProcessOutcome | null;
    try {
      outcome = await claimAndProcess({
        client,
        store,
        id: '',
        query: `select ${ASSET_COLUMNS} from media_asset
                 where kind = 'image' and state = 'pending' and id <> all ($1::uuid[])
                 order by created_at, id
                 limit 1
                   for update skip locked`,
        values: [passedOver],
        claimed,
      });
    } catch (error) {
      if (claimed.id === undefined) {
        if (firstError === undefined && outcomes.length === 0) throw error;
        throw new PendingError(outcomes, firstError === undefined ? error : firstError.error);
      }
      passedOver.push(claimed.id);
      firstError ??= { error };
      continue;
    }
    if (outcome === null) break;
    outcomes.push(outcome);
  }
  if (firstError !== undefined) throw new PendingError(outcomes, firstError.error);
  return outcomes;
}
