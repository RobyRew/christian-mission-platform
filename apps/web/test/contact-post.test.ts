/**
 * Two guards of a post to the contact forms (docs/slices/P1-09.md, decisions 8 and 9, "The pieces":
 * `src/forms/post.ts` and `src/forms/limit.ts`):
 *
 * - acceptance test 4: `readFormBody` takes `application/x-www-form-urlencoded` only (else `media_type`, the
 *   415 of step 2) and reads at most 131,072 bytes (else `too_large`, the 413), never past the limit;
 * - acceptance test 5: the one bucket of decision 9, keyed by `addressKey(clientAddress(peer,
 *   X-Forwarded-For, trusted))`, holds 5 posts per address and refuses the sixth with a wait of at least one
 *   second.
 *
 * The bucket is one for the process, so each test below posts from addresses no other test uses.
 */
import { describe, expect, test } from 'vitest';

import { takeFor } from '../src/forms/limit.ts';
import { FORM_BODY_MAX, readFormBody } from '../src/forms/post.ts';

const FORM = 'application/x-www-form-urlencoded';

function post(body: BodyInit, contentType: string | null): Request {
  const headers = new Headers();
  if (contentType !== null) headers.set('Content-Type', contentType);
  return new Request('https://example.org/contact', { method: 'POST', headers, body });
}

/** A form body of exactly `size` bytes: one field whose value fills the rest. */
function formOfSize(size: number): string {
  const head = 'body=';
  return `${head}${'a'.repeat(size - head.length)}`;
}

/**
 * A body that never ends, handed out in chunks of `chunk` bytes only when read, with the count of the bytes
 * handed out so far.
 */
function endless(chunk: number): { request: Request; sent: () => number } {
  let sent = 0;
  const piece = new TextEncoder().encode('a'.repeat(chunk));
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        sent += piece.byteLength;
        controller.enqueue(piece.slice());
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request('https://example.org/contact', {
    method: 'POST',
    headers: { 'Content-Type': FORM },
    body: stream,
    duplex: 'half',
  } as RequestInit);
  return { request, sent: () => sent };
}

describe('test 4: readFormBody', () => {
  test('the limit is 131,072 bytes', () => {
    expect(FORM_BODY_MAX).toBe(131_072);
  });

  test('reads a form body into its fields', async () => {
    const read = await readFormBody(
      post('name=Ioana+Exemplescu&email=ioana%40example.org&website=', FORM),
      FORM_BODY_MAX,
    );
    expect(read).toBeInstanceOf(URLSearchParams);
    if (!(read instanceof URLSearchParams)) return;
    expect(read.get('name')).toBe('Ioana Exemplescu');
    expect(read.get('email')).toBe('ioana@example.org');
    expect(read.get('website')).toBe('');
  });

  test('takes a body of exactly 131,072 bytes', async () => {
    const body = formOfSize(FORM_BODY_MAX);
    expect(new TextEncoder().encode(body).byteLength).toBe(131_072);
    const read = await readFormBody(post(body, FORM), FORM_BODY_MAX);
    expect(read).toBeInstanceOf(URLSearchParams);
    if (!(read instanceof URLSearchParams)) return;
    expect(read.get('body')).toHaveLength(131_072 - 'body='.length);
  });

  test('refuses a body of 131,073 bytes as too large (413)', async () => {
    const body = formOfSize(FORM_BODY_MAX + 1);
    expect(new TextEncoder().encode(body).byteLength).toBe(131_073);
    expect(await readFormBody(post(body, FORM), FORM_BODY_MAX)).toBe('too_large');
  });

  test('counts bytes, not characters: 65,537 two-byte letters are too large', async () => {
    const body = `body=${'ă'.repeat(65_534)}`;
    expect(body.length).toBeLessThan(FORM_BODY_MAX);
    expect(new TextEncoder().encode(body).byteLength).toBe(131_073);
    expect(await readFormBody(post(body, FORM), FORM_BODY_MAX)).toBe('too_large');
  });

  test('stops reading a body that goes past the limit, which never ends', async () => {
    const chunk = 16_384;
    const { request, sent } = endless(chunk);
    expect(await readFormBody(request, FORM_BODY_MAX)).toBe('too_large');
    // What was handed out is the limit and at most the chunks in flight when the reading stopped.
    expect(sent()).toBeGreaterThan(FORM_BODY_MAX);
    expect(sent()).toBeLessThanOrEqual(FORM_BODY_MAX + 3 * chunk);
  });

  test('applies the limit it is given', async () => {
    expect(await readFormBody(post(formOfSize(101), FORM), 100)).toBe('too_large');
    expect(await readFormBody(post(formOfSize(100), FORM), 100)).toBeInstanceOf(URLSearchParams);
  });

  test.each([
    ['multipart', 'multipart/form-data; boundary=----example'],
    ['JSON', 'application/json'],
    ['plain text', 'text/plain'],
    ['a type near the right one', 'application/x-www-form-urlencoded-extra'],
  ])('refuses another content type (%s) as 415', async (_what, contentType) => {
    expect(await readFormBody(post('name=Ioana', contentType), FORM_BODY_MAX)).toBe('media_type');
  });

  test('refuses a post without a content type as 415', async () => {
    const request = new Request('https://example.org/contact', {
      method: 'POST',
      body: new Uint8Array(new TextEncoder().encode('name=Ioana')),
    });
    expect(request.headers.get('Content-Type')).toBeNull();
    expect(await readFormBody(request, FORM_BODY_MAX)).toBe('media_type');
  });

  test('refuses another content type without reading the body', async () => {
    const { request, sent } = endless(1024);
    request.headers.set('Content-Type', 'text/plain');
    expect(await readFormBody(request, FORM_BODY_MAX)).toBe('media_type');
    expect(sent()).toBeLessThanOrEqual(1024);
  });
});

type Context = Parameters<typeof takeFor>[0];
type Trusted = Parameters<typeof takeFor>[1];

/** The part of a request's context the bucket reads: the peer's address and `X-Forwarded-For`. */
function context(peer: string, forwardedFor?: string): Context {
  const headers = new Headers();
  if (forwardedFor !== undefined) headers.set('X-Forwarded-For', forwardedFor);
  const request = new Request('https://example.org/contact', { method: 'POST', headers });
  return { clientAddress: peer, request };
}

/**
 * No proxy trusted. `WEB_TRUSTED_PROXIES` empty is read as undefined in the settings (the lead's ruling);
 * `takeFor` takes a set, so the caller passes an empty one.
 */
const NONE: Trusted = new Set<string>();

/** Takes `count` tokens for the context and gives each answer. */
function takes(count: number, make: (index: number) => Context, trusted: Trusted) {
  return Array.from({ length: count }, (_, index) => takeFor(make(index), trusted));
}

describe('test 5: the bucket of the two forms', () => {
  test('allows five posts of an address and refuses the sixth with Retry-After of at least 1', () => {
    const answers = takes(6, () => context('198.51.100.11'), NONE);
    expect(answers.slice(0, 5).map((answer) => answer.allowed)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(answers[5]?.allowed).toBe(false);
    expect(answers[5]?.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    // Refilled at 5 an hour: one token comes back after 12 minutes, so the wait is at most that.
    expect(answers[5]?.retryAfterSeconds).toBeLessThanOrEqual(720);
  });

  test('keeps refusing the address after the sixth', () => {
    takes(6, () => context('198.51.100.12'), NONE);
    const seventh = takeFor(context('198.51.100.12'), NONE);
    expect(seventh.allowed).toBe(false);
    expect(seventh.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  test('does not refuse another address', () => {
    takes(6, () => context('198.51.100.13'), NONE);
    expect(takeFor(context('198.51.100.13'), NONE).allowed).toBe(false);
    expect(takeFor(context('198.51.100.14'), NONE).allowed).toBe(true);
  });

  test('gives two IPv6 addresses of one /64 one key', () => {
    const answers = takes(5, (index) => context(`2001:db8:5:7::${(index + 1).toString(16)}`), NONE);
    expect(answers.every((answer) => answer.allowed)).toBe(true);
    const sixth = takeFor(context('2001:db8:5:7:ffff:ffff:ffff:fffe'), NONE);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    // Another /64 is another key.
    expect(takeFor(context('2001:db8:5:8::1'), NONE).allowed).toBe(true);
  });

  test('with no proxy trusted keys by the peer whatever X-Forwarded-For says', () => {
    const answers = takes(5, (index) => context('203.0.113.21', `192.0.2.${index + 1}`), NONE);
    expect(answers.every((answer) => answer.allowed)).toBe(true);
    expect(takeFor(context('203.0.113.21', '192.0.2.99'), NONE).allowed).toBe(false);
    expect(takeFor(context('203.0.113.21'), NONE).allowed).toBe(false);
  });

  test('with the peer trusted as a proxy keys by the client X-Forwarded-For names', () => {
    // The positive control of the test above: a trusted peer passes the client's address on.
    const trusted: Trusted = new Set(['10.9.8.7']);
    const answers = takes(6, (index) => context('10.9.8.7', `192.0.2.${index + 151}`), trusted);
    expect(answers.every((answer) => answer.allowed)).toBe(true);
    const same = takes(5, () => context('10.9.8.7', '192.0.2.160'), trusted);
    expect(same.every((answer) => answer.allowed)).toBe(true);
    expect(takeFor(context('10.9.8.7', '192.0.2.160'), trusted).allowed).toBe(false);
  });
});
