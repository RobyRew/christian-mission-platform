/**
 * Acceptance test 29 of docs/slices/P1-01.md (part 2, ruling 28; P1-04 decision 23), the parts of it that
 * need no database: the cap of an upload's body, refused with 413 before a byte of it is read, the counting
 * reader, and the limit of 30 uploads per person in ten minutes. Written from the slice's text and the
 * interface of apps/app/src/upload.ts; the route's own answers are tested over HTTP in
 * season-hero.integration.test.ts.
 */
import { describe, expect, test } from 'vitest';

import { MAX_IMAGE_BYTES } from '../../../packages/media/src/kinds.ts';
import {
  FORM_OVERHEAD_BYTES,
  UPLOAD_LIMIT,
  UPLOAD_MAX_BYTES,
  UploadRefusal,
  capUpload,
  countedBody,
  plainRefusal,
  readUploadForm,
  takeUpload,
  uploadBucket,
} from '../src/upload.ts';

const BOUNDARY = 'example-boundary-29';
const MULTIPART = `multipart/form-data; boundary=${BOUNDARY}`;

/**
 * A body that records whether anything asked it for a byte and throws when one does. Its high-water mark
 * is 0, so the platform pulls it only when a reader reads, not when it is made.
 */
function untouchable(): { stream: ReadableStream<Uint8Array>; pulled: () => boolean } {
  let pulled = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull() {
        pulled = true;
        throw new Error('the body of a refused upload was read');
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulled: () => pulled };
}

/** A body sent in the chunks given. */
function streamOf(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

/**
 * A request with exactly the headers and the body the test names. A request made by the platform's fetch
 * may drop or compute a `Content-Length` of its own, so the test gives the reader the parts it reads.
 */
function requestOf(
  headers: Record<string, string>,
  body: ReadableStream<Uint8Array> | null,
): Request {
  return { headers: new Headers(headers), body } as unknown as Request;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A multipart form of one text field and one file of `size` bytes. */
function multipartOf(size: number): Uint8Array {
  const head = bytes(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="expected"\r\n\r\n3\r\n` +
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="example.png"\r\n` +
      'Content-Type: image/png\r\n\r\n',
  );
  const tail = bytes(`\r\n--${BOUNDARY}--\r\n`);
  const whole = new Uint8Array(head.byteLength + size + tail.byteLength);
  whole.set(head, 0);
  whole.fill(0x61, head.byteLength, head.byteLength + size);
  whole.set(tail, head.byteLength + size);
  return whole;
}

/** The status `readUploadForm` refuses the request with, or `undefined` when it reads it. */
async function refusalOf(request: Request, maxBytes?: number): Promise<number | undefined> {
  try {
    await readUploadForm(request, maxBytes);
    return undefined;
  } catch (error) {
    if (error instanceof UploadRefusal) return error.status;
    throw error;
  }
}

describe('29. the cap of an upload (ruling 28, P1-04 decision 23)', () => {
  test('the cap is the largest image and 64 KiB for the rest of the form', () => {
    expect(FORM_OVERHEAD_BYTES).toBe(65_536);
    expect(UPLOAD_MAX_BYTES).toBe(MAX_IMAGE_BYTES + 65_536);
  });

  test('capUpload: a body without Content-Length is 413, and nothing of it is read', () => {
    const body = untouchable();
    const answer = capUpload(requestOf({ 'content-type': MULTIPART }, body.stream));
    expect(answer?.status).toBe(413);
    expect(answer?.headers.get('cache-control')).toBe('no-store');
    expect(body.pulled(), 'the body was asked for a byte').toBe(false);
  });

  test('capUpload: a Content-Length above the cap is 413, and nothing of it is read', () => {
    const body = untouchable();
    const answer = capUpload(
      requestOf(
        { 'content-type': MULTIPART, 'content-length': String(UPLOAD_MAX_BYTES + 1) },
        body.stream,
      ),
    );
    expect(answer?.status).toBe(413);
    expect(body.pulled(), 'the body was asked for a byte').toBe(false);
  });

  test('capUpload: a Content-Length that is no whole number is 413', () => {
    // `Headers` trims a value's surrounding whitespace, so none is given here.
    for (const declared of ['', '-1', '12.5', '1e9', '0x10', '10, 10', '9'.repeat(16)]) {
      const answer = capUpload(
        requestOf({ 'content-type': MULTIPART, 'content-length': declared }, null),
      );
      expect(answer?.status, `Content-Length ${JSON.stringify(declared)}`).toBe(413);
    }
  });

  test('capUpload: a Content-Length of exactly the cap passes (positive control)', () => {
    const answer = capUpload(
      requestOf({ 'content-type': MULTIPART, 'content-length': String(UPLOAD_MAX_BYTES) }, null),
    );
    expect(answer).toBeNull();
  });

  test('readUploadForm: without Content-Length it refuses with 413 before reading the body', async () => {
    const body = untouchable();
    expect(await refusalOf(requestOf({ 'content-type': MULTIPART }, body.stream))).toBe(413);
    expect(body.pulled(), 'the body was asked for a byte').toBe(false);
  });

  test('readUploadForm: above the cap it refuses with 413 before reading the body', async () => {
    const body = untouchable();
    const status = await refusalOf(
      requestOf(
        { 'content-type': MULTIPART, 'content-length': String(UPLOAD_MAX_BYTES + 1) },
        body.stream,
      ),
    );
    expect(status).toBe(413);
    expect(body.pulled(), 'the body was asked for a byte').toBe(false);
  });

  test('readUploadForm: a body that is no multipart form is 415 before reading it', async () => {
    const body = untouchable();
    const status = await refusalOf(
      requestOf(
        { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '10' },
        body.stream,
      ),
    );
    expect(status).toBe(415);
    expect(body.pulled(), 'the body was asked for a byte').toBe(false);
  });

  test('readUploadForm: a body that runs past the cap, whatever Content-Length said, is 413', async () => {
    const form = multipartOf(4_096);
    const status = await refusalOf(
      requestOf({ 'content-type': MULTIPART, 'content-length': '1000' }, streamOf([form])),
      1_000,
    );
    expect(status).toBe(413);
  });

  test('readUploadForm: a form within the cap is read with its field and its file (positive control)', async () => {
    const form = multipartOf(100);
    const fields = await readUploadForm(
      requestOf(
        { 'content-type': MULTIPART, 'content-length': String(form.byteLength) },
        streamOf([form.subarray(0, 50), form.subarray(50)]),
      ),
    );
    expect(fields.get('expected')).toBe('3');
    const file = fields.get('file');
    expect(file).toBeInstanceOf(Blob);
    expect(file instanceof Blob ? file.size : -1).toBe(100);
  });
});

describe('29. the counting reader', () => {
  test('stops at the piece that takes the count above the cap and asks for nothing after it', async () => {
    let asked = 0;
    const pieces = [bytes('aaaa'), bytes('bbbb'), bytes('cccc'), bytes('dddd')];
    const source = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const piece = pieces[asked];
          asked += 1;
          if (piece === undefined) controller.close();
          else controller.enqueue(piece);
        },
      },
      { highWaterMark: 0 },
    );
    const counted = countedBody(source, 10);
    const reader = counted.stream.getReader();
    expect((await reader.read()).value).toEqual(bytes('aaaa'));
    expect((await reader.read()).value).toEqual(bytes('bbbb'));
    const third = await reader.read().then(
      () => 'read',
      (error: unknown) => error,
    );
    expect(third).toBeInstanceOf(UploadRefusal);
    expect(third instanceof UploadRefusal ? third.status : 0).toBe(413);
    expect(counted.passed()).toBe(true);
    expect(asked, 'the source was asked for a piece past the one that passed the cap').toBe(3);
  });

  test('passes a body within the cap whole (positive control)', async () => {
    const counted = countedBody(streamOf([bytes('abc'), bytes('def')]), 6);
    expect(await new Response(counted.stream).text()).toBe('abcdef');
    expect(counted.passed()).toBe(false);
  });
});

describe('29. the limit: 30 uploads per person in ten minutes', () => {
  test('the figures of ruling 28', () => {
    expect(UPLOAD_LIMIT.capacity).toBe(30);
    expect(UPLOAD_LIMIT.capacity / UPLOAD_LIMIT.refillPerSecond).toBe(600);
  });

  test("the 31st upload in ten minutes by one person is 429 with Retry-After; another person's is not", async () => {
    // Every upload at the same instant: the bucket refills one upload each 20 seconds.
    let now = Date.UTC(2030, 0, 1, 9, 0, 0);
    const bucket = uploadBucket(() => now);
    for (let upload = 1; upload <= 30; upload += 1) {
      expect(takeUpload('person-example-a', bucket), `upload ${String(upload)}`).toBeNull();
    }
    const refused = takeUpload('person-example-a', bucket);
    expect(refused?.status).toBe(429);
    const retryAfter = refused?.headers.get('retry-after') ?? '';
    expect(retryAfter).toMatch(/^[1-9][0-9]*$/);
    expect(Number(retryAfter)).toBeLessThanOrEqual(20);
    expect(refused?.headers.get('cache-control')).toBe('no-store');
    expect(await refused?.text()).toBe('Too Many Requests\n');

    expect(takeUpload('person-example-b', bucket), "another person's first upload").toBeNull();

    // Once Retry-After has passed, the person may upload again.
    now += Number(retryAfter) * 1_000;
    expect(takeUpload('person-example-a', bucket)).toBeNull();
  });

  test('an upload taken from the bucket of another process is not counted here', () => {
    const now = Date.UTC(2030, 0, 1, 9, 0, 0);
    const first = uploadBucket(() => now);
    const second = uploadBucket(() => now);
    for (let upload = 0; upload < 30; upload += 1) takeUpload('person-example-a', first);
    expect(takeUpload('person-example-a', first)?.status).toBe(429);
    expect(takeUpload('person-example-a', second)).toBeNull();
  });

  test('plainRefusal writes Retry-After in whole seconds, at least 1', () => {
    expect(plainRefusal(429, 0.2).headers.get('retry-after')).toBe('1');
    expect(plainRefusal(429, 12.1).headers.get('retry-after')).toBe('13');
    expect(plainRefusal(413).headers.get('retry-after')).toBeNull();
    expect(plainRefusal(413).headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });
});
