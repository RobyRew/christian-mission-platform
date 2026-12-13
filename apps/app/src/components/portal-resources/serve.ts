/**
 * Answers that carry a private file of a resource (docs/slices/P2-05.md, choice 5): a PDF whole, and a song's
 * audio whole or by a range of bytes, since Safari plays audio only by asking for ranges. Each answer carries
 * `privateFileHeaders` (never kept by a shared cache, under a policy that runs nothing, `nosniff`).
 */
import { originalKey } from '@platform/media/assets';
import type { MediaContentType } from '@platform/media/kinds';
import { privateFileHeaders } from '@platform/media/serve';
import type { BlobStore } from '@platform/media/store';

/** An answer without a body that no one stores. */
export function bare(status: 404 | 416 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** The bytes a `Range` header asks for, from `start` to `end` both included. */
export interface ByteRange {
  start: number;
  end: number;
}

/**
 * The one range of `header` within a file of `size` bytes: `bytes=a-b`, `bytes=a-` or `bytes=-n`. Nothing for
 * no header or one this does not read (several ranges, another unit), which is answered with the whole file;
 * `unsatisfiable` for a range that starts past the end.
 */
export function rangeOf(
  header: string | null,
  size: number,
): ByteRange | 'unsatisfiable' | undefined {
  if (header === null) return undefined;
  const found = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (found === null) return undefined;
  const [, from = '', to = ''] = found;
  if (from === '' && to === '') return undefined;
  if (from === '') {
    const suffix = Number(to);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(from);
  if (start >= size) return 'unsatisfiable';
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (end < start) return undefined;
  return { start, end };
}

/** The bytes `start` to `end` of `body`, read as they come; the rest of the file is not read. */
export function sliceOf(
  body: ReadableStream<Uint8Array>,
  range: ByteRange,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || offset > range.end) {
          controller.close();
          await reader.cancel().catch(() => undefined);
          return;
        }
        const from = offset;
        offset += value.byteLength;
        if (offset <= range.start) continue;
        const begin = Math.max(0, range.start - from);
        const finish = Math.min(value.byteLength, range.end + 1 - from);
        controller.enqueue(value.subarray(begin, finish));
        return;
      }
    },
    async cancel() {
      await reader.cancel().catch(() => undefined);
    },
  });
}

/** A private file of the store as an answer: whole, or the range `request` asks for. */
export async function fileAnswer(options: {
  store: BlobStore;
  asset: { id: string; contentType: MediaContentType };
  /** The name it is offered under. */
  name: string;
  request: Request;
  /** Audio is played in the page, and answers ranges; a PDF is an attachment, whole. */
  audio: boolean;
}): Promise<Response> {
  const { store, asset, name, request, audio } = options;
  const file = await store.get(originalKey(asset.id));
  if (file === null) return bare(404);
  const headers: Record<string, string> = {
    ...privateFileHeaders({ id: asset.id, contentType: asset.contentType, name }),
  };
  if (!audio) {
    return new Response(file.body, {
      status: 200,
      headers: { ...headers, 'Content-Length': String(file.size) },
    });
  }
  headers['Accept-Ranges'] = 'bytes';
  const range = rangeOf(request.headers.get('range'), file.size);
  if (range === 'unsatisfiable') {
    await file.body.cancel().catch(() => undefined);
    return new Response(null, {
      status: 416,
      headers: { 'Cache-Control': 'no-store', 'Content-Range': `bytes */${String(file.size)}` },
    });
  }
  if (range === undefined) {
    return new Response(file.body, {
      status: 200,
      headers: { ...headers, 'Content-Length': String(file.size) },
    });
  }
  return new Response(sliceOf(file.body, range), {
    status: 206,
    headers: {
      ...headers,
      'Content-Length': String(range.end - range.start + 1),
      'Content-Range': `bytes ${String(range.start)}-${String(range.end)}/${String(file.size)}`,
    },
  });
}
