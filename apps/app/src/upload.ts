/**
 * The limits of an upload to `app` (docs/slices/P1-01.md, part 2, ruling 28; docs/slices/P1-04.md, decision
 * 23; docs/slices/P1-08.md, decision 20), shared by the hero of a season, the pictures of a page and the PDFs
 * of a resource.
 *
 * - The cap: a body without `Content-Length`, or with one above the limit of the kind of file
 *   (`MAX_IMAGE_BYTES`, `MAX_PDF_BYTES`) and 64 KiB for the form's other parts, is refused with 413 before a
 *   byte of it is read. The framework's form parser holds a whole
 *   body in memory, on a server every service shares (02 §12), so nothing reaches it unbounded.
 * - The counting reader: the body is read through a counter that stops at the cap, whatever the header
 *   said, so a body that runs past the cap is refused with 413 too.
 * - The limit: 30 uploads per person in ten minutes, from P0-10's `TokenBucket`; beyond it 429 with
 *   `Retry-After`. It is counted in memory only and empties at a restart.
 * - The file goes to `acceptUpload` with the one kind the route takes, which decides its type from its
 *   bytes.
 *
 * A refusal here is answered as plain text, stored by no one.
 */
import { TokenBucket } from '@platform/core/http/rate-limit';
import type { MediaClient } from '@platform/media/assets';
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from '@platform/media/kinds';
import type { MediaStores } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';

/** Room for the parts of a multipart form other than its file: boundaries, headers and short fields. */
export const FORM_OVERHEAD_BYTES = 65_536;

/** The largest body of an image upload, in bytes (P1-04 decision 23). */
export const UPLOAD_MAX_BYTES = MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES;

/** The largest body of a PDF upload, in bytes (P1-08 decision 20). */
export const PDF_UPLOAD_MAX_BYTES = MAX_PDF_BYTES + FORM_OVERHEAD_BYTES;

/** The figures of ruling 28: 30 uploads at once and 30 more each ten minutes, per person. */
export const UPLOAD_LIMIT = {
  capacity: 30,
  /** Thirty tokens in six hundred seconds. */
  refillPerSecond: 30 / 600,
  maxKeys: 10_000,
} as const;

/** A bucket with the figures of ruling 28, on the clock `now` (milliseconds; the system clock by default). */
export function uploadBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...UPLOAD_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process, which every upload route of `app` takes from. */
export const UPLOAD_BUCKET: TokenBucket = uploadBucket();

/** The reason phrases of the plain answers of this module. */
const PHRASES = {
  400: 'Bad Request',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  429: 'Too Many Requests',
} as const;

export type RefusalStatus = keyof typeof PHRASES;

/**
 * A plain-text answer with its status's reason phrase, stored by no one; `retryAfter`, in whole seconds,
 * is written as `Retry-After` (at least 1).
 */
export function plainRefusal(status: RefusalStatus, retryAfter?: number): Response {
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  if (retryAfter !== undefined) {
    const seconds = Number.isFinite(retryAfter) ? Math.max(1, Math.ceil(retryAfter)) : 1;
    headers.set('Retry-After', String(seconds));
  }
  return new Response(`${PHRASES[status]}\n`, { status, headers });
}

/**
 * Takes one upload from `person`'s bucket (the process's one by default): `null` when it is allowed, the
 * 429 answer with `Retry-After` when it is not.
 */
export function takeUpload(person: string, bucket: TokenBucket = UPLOAD_BUCKET): Response | null {
  const taken = bucket.take(person);
  return taken.allowed ? null : plainRefusal(429, taken.retryAfterSeconds);
}

/** The essence of a content type, in lower case and without its parameters. */
export function mediaTypeOf(request: Request): string {
  const [essence = ''] = (request.headers.get('content-type') ?? '').split(';');
  return essence.trim().toLowerCase();
}

/**
 * The 413 answer for a request whose `Content-Length` is missing, out of form or above `maxBytes`; `null`
 * when the declared length is within it. Nothing of the body is read.
 */
export function capUpload(request: Request, maxBytes: number = UPLOAD_MAX_BYTES): Response | null {
  const declared = request.headers.get('content-length');
  if (declared === null || !/^[0-9]{1,15}$/.test(declared) || Number(declared) > maxBytes) {
    return plainRefusal(413);
  }
  return null;
}

/** A body this module refused while reading it: its status says why. */
export class UploadRefusal extends Error {
  readonly status: 400 | 413 | 415;

  constructor(status: 400 | 413 | 415) {
    super(`The upload was refused with ${String(status)}`);
    this.name = 'UploadRefusal';
    this.status = status;
  }
}

/**
 * The body read through a counter: each piece passes on as it is read, and the piece that takes the count
 * above `maxBytes` cancels the body and ends the stream with `UploadRefusal(413)`. Nothing is read ahead
 * of what the reader of the result asks for. `passed` is set when that happened, so that a caller whose
 * parser wraps the error can still tell why it failed.
 */
export function countedBody(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): { stream: ReadableStream<Uint8Array>; passed: () => boolean } {
  const reader = body.getReader();
  let total = 0;
  let passed = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        total += value.byteLength;
        if (total > maxBytes) {
          passed = true;
          await reader.cancel().catch(() => undefined);
          controller.error(new UploadRefusal(413));
          return;
        }
        controller.enqueue(value);
      },
      async cancel() {
        await reader.cancel().catch(() => undefined);
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, passed: () => passed };
}

/**
 * The fields of a form posted as `multipart/form-data`, its body capped and counted. Refused before
 * anything is read: a body of another type (415), or one without `Content-Length` or above `maxBytes`
 * (413). Refused while reading: a body that runs past `maxBytes` (413), or one that is no multipart form
 * (400). Each refusal is thrown as `UploadRefusal`.
 *
 * The parser is the platform's: it holds the form in memory, which the cap bounds.
 */
export async function readUploadForm(
  request: Request,
  maxBytes: number = UPLOAD_MAX_BYTES,
): Promise<FormData> {
  if (mediaTypeOf(request) !== 'multipart/form-data') throw new UploadRefusal(415);
  if (capUpload(request, maxBytes) !== null) throw new UploadRefusal(413);
  const body = request.body;
  if (body === null) throw new UploadRefusal(400);
  const counted = countedBody(body, maxBytes);
  const contentType = request.headers.get('content-type') ?? '';
  try {
    return await new Response(counted.stream, {
      headers: { 'Content-Type': contentType },
    }).formData();
  } catch {
    throw new UploadRefusal(counted.passed() ? 413 : 400);
  }
}

/**
 * Stores an image a person uploaded: `acceptUpload` with `kinds: ['image']`, the file's name kept as its
 * download name and `uploadedBy` the person. `client` is a connection outside any transaction:
 * `acceptUpload` adds the row on its own, so that no rollback can leave a stored file without one.
 */
export async function acceptImage(
  options: StoredUpload,
): Promise<{ id: string; state: 'pending' | 'ready' }> {
  return acceptOne(options, 'image');
}

/** Stores a PDF a person uploaded, as `acceptImage` stores an image: `acceptUpload` with `kinds: ['pdf']`. */
export async function acceptPdf(
  options: StoredUpload,
): Promise<{ id: string; state: 'pending' | 'ready' }> {
  return acceptOne(options, 'pdf');
}

/** A file to store: `client` is a connection outside any transaction. */
export interface StoredUpload {
  client: MediaClient;
  stores: MediaStores;
  file: Blob;
  name: string | null;
  uploadedBy: string;
}

async function acceptOne(
  options: StoredUpload,
  kind: 'image' | 'pdf',
): Promise<{ id: string; state: 'pending' | 'ready' }> {
  const accepted = await acceptUpload({
    client: options.client,
    store: options.stores.private,
    body: options.file.stream(),
    kinds: [kind],
    name: options.name,
    uploadedBy: options.uploadedBy,
  });
  return { id: accepted.id, state: accepted.state };
}

/**
 * The version a form of an endpoint carries in `expected`, multipart or not, or `undefined` when it is no
 * whole number from 1 the column holds.
 */
export function uploadVersion(form: FormData | URLSearchParams): number | undefined {
  const value = form.get('expected');
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) return undefined;
  const version = Number(value);
  return version <= 2_147_483_647 ? version : undefined;
}

/** A pool that hands out one connection at a time, as `pg.Pool` does. */
export interface ConnectionPool {
  connect(): Promise<MediaClient & { release(): void }>;
}

/**
 * Runs `work` on one connection of `pool`, outside any transaction, and gives the connection back. For the
 * functions of `@platform/media`, which begin their own transactions and refuse a connection inside one.
 */
export async function onConnection<T>(
  pool: ConnectionPool,
  work: (client: MediaClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}
