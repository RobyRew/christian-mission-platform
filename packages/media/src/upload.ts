/**
 * Accepting a file (docs/slices/P1-03.md, docs/plan/04-security-privacy.md §2): its kind is decided from
 * its first bytes against the allowlist, never from what the caller declares; its size is held to its
 * kind's limit while it is read; it is stored privately with its SHA-256, and a row is added for it.
 */
import { createHash, randomUUID } from 'node:crypto';

import { originalKey, refuseInTransaction, type MediaClient } from './assets.ts';
import { UploadError } from './errors.ts';
import { KINDS, type Kind, type MediaContentType, SNIFF_BYTES, sniff } from './kinds.ts';
import { type BlobStore } from './store.ts';

/**
 * C0 and C1 control characters, U+007F, the two slashes, and the bidirectional embeddings, overrides and
 * isolates, which can make a name read as another (`invoice‮fdp.exe`).
 */
// eslint-disable-next-line no-control-regex -- control characters are what this removes
const UNSAFE_IN_NAME = /[\u0000-\u001f\u007f-\u009f/\\‪-‮⁦-⁩]/g;

/** The longest name kept, in code points, as the column allows. */
const NAME_MAX_CODE_POINTS = 200;

/**
 * The name a download is offered under: without control characters, slashes or bidirectional controls,
 * trimmed, at most 200 code points. `null` when nothing is left.
 */
export function cleanName(name: string): string | null {
  const kept = name.replace(UNSAFE_IN_NAME, '').trim();
  const cut = Array.from(kept).slice(0, NAME_MAX_CODE_POINTS).join('').trimEnd();
  return cut === '' ? null : cut;
}

/** A body as a reader, whichever form it came in. */
function readerOf(
  body: ReadableStream<Uint8Array> | Uint8Array,
): ReadableStreamDefaultReader<Uint8Array> {
  if (!(body instanceof Uint8Array)) return body.getReader();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (body.length > 0) controller.enqueue(body);
      controller.close();
    },
  }).getReader();
}

/** Gives the body back to its owner once this module has stopped reading it. */
function release(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    reader.releaseLock();
  } catch {
    // Released already.
  }
}

function concat(pieces: readonly Uint8Array[]): Uint8Array {
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const piece of pieces) {
    joined.set(piece, offset);
    offset += piece.length;
  }
  return joined;
}

/**
 * Stores a file in the private store and adds its row: an image `pending`, until the worker has made its
 * variants, a PDF `ready`. The body is read once. A head of no accepted type, or of a kind not in `kinds`,
 * is refused with `UploadError('type')`; a file over its kind's size with `UploadError('too_large')`, when
 * the count passes the limit, and the body is cancelled. On a refusal nothing is in the store and no row is
 * added. If the row cannot be added, the original is deleted and the database's error is thrown on.
 *
 * A connection inside a transaction of its caller is refused with `AssetError('in_transaction')` before
 * the body is read or anything stored: the row is inserted on its own and kept the moment it is, so no
 * later rollback of the caller's can leave bytes in the store that no row names.
 */
export async function acceptUpload(options: {
  client: MediaClient;
  store: BlobStore;
  body: ReadableStream<Uint8Array> | Uint8Array;
  kinds: readonly Kind[];
  name?: string | null;
  uploadedBy?: string | null;
}): Promise<{
  id: string;
  kind: Kind;
  contentType: MediaContentType;
  hash: string;
  byteSize: number;
  state: 'pending' | 'ready';
}> {
  const { client, store, body, kinds } = options;
  await refuseInTransaction(client, '');
  const reader = readerOf(body);

  // The head: the first bytes, or all of them when the body is shorter.
  const head: Uint8Array[] = [];
  let headLength = 0;
  let ended = false;
  try {
    while (headLength < SNIFF_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        ended = true;
        break;
      }
      head.push(value);
      headLength += value.length;
    }
  } catch (error) {
    release(reader);
    throw error;
  }

  const sniffed = sniff(concat(head).subarray(0, SNIFF_BYTES));
  if (sniffed === null || !kinds.includes(sniffed.kind)) {
    if (!ended) await reader.cancel().catch(() => undefined);
    release(reader);
    throw new UploadError('type');
  }
  const { kind, contentType } = sniffed;
  const { maxBytes } = KINDS[kind];

  const hash = createHash('sha256');
  let byteSize = 0;
  /** Set when the count passed the limit; read after the store has given up the body. */
  const limit = { passed: false };
  /** Counts and hashes a piece; past the limit, stops reading and cancels the body. */
  const take = async (piece: Uint8Array): Promise<boolean> => {
    byteSize += piece.length;
    if (byteSize > maxBytes) {
      limit.passed = true;
      if (!ended) await reader.cancel().catch(() => undefined);
      return false;
    }
    hash.update(piece);
    return true;
  };

  const pending = [...head];
  // Pulled one piece at a time as the store writes, with nothing read ahead: the body gives no more than
  // the store has asked for.
  const counted = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const buffered = pending.shift();
        let piece: Uint8Array | undefined = buffered;
        if (piece === undefined && !ended) {
          const { done, value } = await reader.read();
          if (done) ended = true;
          else piece = value;
        }
        if (piece === undefined) {
          controller.close();
          return;
        }
        if (await take(piece)) controller.enqueue(piece);
        else controller.error(new UploadError('too_large'));
      },
      async cancel() {
        if (!ended) await reader.cancel().catch(() => undefined);
      },
    },
    { highWaterMark: 0 },
  );

  const id = randomUUID();
  const key = originalKey(id);
  try {
    await store.put(key, counted, contentType);
  } catch (error) {
    if (limit.passed) throw new UploadError('too_large');
    throw error;
  } finally {
    release(reader);
  }

  const digest = hash.digest('hex');
  const state = kind === 'image' ? 'pending' : 'ready';
  try {
    await client.query(
      `insert into media_asset (id, kind, content_type, hash, byte_size, name, uploaded_by, state)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        kind,
        contentType,
        digest,
        byteSize,
        options.name === undefined || options.name === null ? null : cleanName(options.name),
        options.uploadedBy ?? null,
        state,
      ],
    );
  } catch (error) {
    // The original goes with the row it would have had. A failure to delete it does not hide the reason.
    await store.delete(key).catch(() => undefined);
    throw error;
  }
  return { id, kind, contentType, hash: digest, byteSize, state };
}
