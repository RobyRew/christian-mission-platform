/**
 * The behaviour every `BlobStore` driver has to show (docs/slices/P1-03.md, acceptance tests 13 to 16). A
 * driver's own test file calls `describeStoreContract` with a function that makes a store.
 */
import { randomBytes } from 'node:crypto';

import { afterEach, describe, expect, test } from 'vitest';

import { StoreError } from '../src/errors.ts';
import type { BlobStore } from '../src/store.ts';

export interface StoreFixture {
  store: BlobStore;
  cleanup(): Promise<void>;
  /**
   * What the medium holds, as paths relative to its root, sorted: the files (the bytes, what records their
   * content types and anything half written) and the directories, each of these with a trailing slash. A
   * driver that can list them lets the contract check that a refused or failed call wrote nothing and made
   * no directory. A place the driver keeps for its own work, made once and kept, may be left out; what it
   * holds may not.
   */
  entries?(): Promise<string[]>;
}

export type MakeStore = () => Promise<StoreFixture>;

/** A stream that gives the chunks one by one. */
export function streamOf(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index];
      if (chunk === undefined) {
        controller.close();
        return;
      }
      index += 1;
      controller.enqueue(chunk);
    },
  });
}

/** A stream that gives the chunks and then fails. */
export function failingStream(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index];
      if (chunk === undefined) {
        controller.error(new Error('the body failed'));
        return;
      }
      index += 1;
      controller.enqueue(chunk);
    },
  });
}

async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(body).arrayBuffer());
}

async function attempt(action: () => unknown): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectStoreError(error: unknown, code: 'key' | 'content_type' | 'io'): void {
  expect(error).toBeInstanceOf(StoreError);
  expect(error).toMatchObject({ name: 'StoreError', code });
}

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

const BAD_KEYS: readonly (readonly [string, string])[] = [
  ['an empty key', ''],
  ['a .. segment', '../outside'],
  ['a .. segment inside', 'a/../b'],
  ['a leading slash', '/etc/passwd'],
  ['a trailing slash', 'a/'],
  ['an empty segment', 'a//b'],
  ['a backslash', 'a\\b'],
  ['a NUL', 'a\u0000b'],
  ['a capital letter', 'Abc/original'],
  ['a space', 'a b'],
  ['an underscore', 'a_b'],
  ['a segment starting with a dot', 'a/.hidden'],
  ['a first segment starting with a dot', '.types/a'],
  ['a single dot', '.'],
  ['two extensions', 'a.b.c'],
  ['an extension in a middle segment', 'a.b/c'],
  ['an empty extension', 'a.'],
  ['a letter outside ASCII', 'café/original'],
  ['more than 200 characters', 'a'.repeat(201)],
  ['more than 200 characters in segments', `${'a'.repeat(100)}/${'b'.repeat(101)}`],
];

const BAD_CONTENT_TYPES: readonly (readonly [string, string])[] = [
  ['a space', 'image/ avif'],
  ['a space before', ' image/avif'],
  ['a line feed', 'image/avif\n'],
  ['a line feed inside', 'image/avif\nX-Injected: 1'],
  ['a carriage return', 'image/avif\r'],
  ['a capital letter', 'Image/avif'],
  ['no slash', 'image'],
  ['nothing after the slash', 'image/'],
  ['a parameter', 'text/plain; charset=utf-8'],
  ['an empty value', ''],
];

export function describeStoreContract(name: string, makeStore: MakeStore): void {
  describe(`${name} as a BlobStore`, () => {
    const fixtures: StoreFixture[] = [];

    async function open(): Promise<StoreFixture> {
      const fixture = await makeStore();
      fixtures.push(fixture);
      return fixture;
    }

    async function held(fixture: StoreFixture): Promise<string[] | undefined> {
      return fixture.entries?.();
    }

    afterEach(async () => {
      for (const fixture of fixtures.splice(0)) await fixture.cleanup();
    });

    describe('put and get', () => {
      test('reads back a Uint8Array byte for byte with its content type and size', async () => {
        const { store } = await open();
        const bytes = Uint8Array.from(randomBytes(70_000));

        await store.put('abc/original', bytes, 'image/png');
        const file = await store.get('abc/original');

        expect(file).not.toBeNull();
        expect(file?.contentType).toBe('image/png');
        expect(file?.size).toBe(bytes.length);
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(bytes);
      });

      test('reads back a stream byte for byte with its content type and size', async () => {
        const { store } = await open();
        const chunks = [
          randomBytes(1000),
          randomBytes(1),
          randomBytes(65_536),
          randomBytes(333),
        ].map((chunk) => Uint8Array.from(chunk));
        const whole = Uint8Array.from(Buffer.concat(chunks));

        await store.put('abc/320.avif', streamOf(chunks), 'image/avif');
        const file = await store.get('abc/320.avif');

        expect(file?.contentType).toBe('image/avif');
        expect(file?.size).toBe(whole.length);
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(whole);
      });

      test('keeps an empty body as a file of no bytes', async () => {
        const { store } = await open();

        await store.put('empty', new Uint8Array(0), 'application/octet-stream');
        const file = await store.get('empty');

        expect(file?.size).toBe(0);
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(new Uint8Array(0));
      });

      test('keeps the content type of each key apart', async () => {
        const { store } = await open();

        await store.put('a/one', bytesOf('1'), 'image/jpeg');
        await store.put('a/two', bytesOf('22'), 'application/pdf');

        expect((await store.get('a/one'))?.contentType).toBe('image/jpeg');
        expect((await store.get('a/two'))?.contentType).toBe('application/pdf');
      });

      test('replaces the bytes of a key put a second time with its content type', async () => {
        const { store } = await open();

        await store.put('abc/original', bytesOf('first version'), 'image/png');
        await store.put('abc/original', bytesOf('second'), 'image/png');
        const file = await store.get('abc/original');

        expect(file?.contentType).toBe('image/png');
        expect(file?.size).toBe(6);
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(bytesOf('second'));
      });

      test('refuses a put to a key with another content type and leaves the key as it was', async () => {
        const fixture = await open();
        await fixture.store.put('abc/original', bytesOf('the first bytes'), 'image/png');
        const before = await held(fixture);

        expectStoreError(
          await attempt(() => fixture.store.put('abc/original', bytesOf('other'), 'image/webp')),
          'content_type',
        );
        expectStoreError(
          await attempt(() =>
            fixture.store.put('abc/original', streamOf([bytesOf('other')]), 'application/pdf'),
          ),
          'content_type',
        );

        const file = await fixture.store.get('abc/original');
        expect(file?.contentType).toBe('image/png');
        expect(file?.size).toBe('the first bytes'.length);
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(
          bytesOf('the first bytes'),
        );
        expect(await held(fixture)).toEqual(before);
      });

      test('gives null for a key that is not there, also under a directory that is not there', async () => {
        const { store } = await open();
        await store.put('abc/original', bytesOf('x'), 'image/png');

        await expect(store.get('missing')).resolves.toBeNull();
        await expect(store.get('abc/missing')).resolves.toBeNull();
        await expect(store.get('nothing/here/at-all.avif')).resolves.toBeNull();
      });

      test('accepts a key of 200 characters and the keys the platform uses', async () => {
        const { store } = await open();
        const keys = [
          'a'.repeat(200),
          '5b0c1a7e-2f4d-4c1e-9a3b-0d6e8f1a2b3c/original',
          '5b0c1a7e-2f4d-4c1e-9a3b-0d6e8f1a2b3c/960.webp',
          '3fa9c0de3fa9c0de3fa9c0de3fa9c0de.avif',
        ];

        for (const key of keys) {
          await store.put(key, bytesOf(key), 'application/octet-stream');
          const file = await store.get(key);
          expect(file).not.toBeNull();
          expect(await readAll(file?.body ?? new ReadableStream())).toEqual(bytesOf(key));
        }
      });
    });

    describe('delete', () => {
      test('resolves for a key that is not there', async () => {
        const { store } = await open();

        await expect(store.delete('missing')).resolves.toBeUndefined();
        await expect(store.delete('no/such/directory')).resolves.toBeUndefined();
      });

      test('resolves a second time for a key it has deleted', async () => {
        const { store } = await open();
        await store.put('abc/original', bytesOf('x'), 'image/png');

        await store.delete('abc/original');

        await expect(store.delete('abc/original')).resolves.toBeUndefined();
      });

      test('gives null for a deleted key and leaves its neighbours', async () => {
        const { store } = await open();
        await store.put('abc/original', bytesOf('o'), 'image/png');
        await store.put('abc/320.avif', bytesOf('v'), 'image/avif');

        await store.delete('abc/original');

        await expect(store.get('abc/original')).resolves.toBeNull();
        const neighbour = await store.get('abc/320.avif');
        expect(neighbour?.contentType).toBe('image/avif');
        expect(await readAll(neighbour?.body ?? new ReadableStream())).toEqual(bytesOf('v'));
      });

      test('leaves no file of the deleted key in the medium', async () => {
        const fixture = await open();
        await fixture.store.put('abc/original', bytesOf('o'), 'image/png');
        await fixture.store.put('keep', bytesOf('k'), 'image/png');
        const before = await held(fixture);

        await fixture.store.delete('abc/original');

        const after = await held(fixture);
        if (before !== undefined && after !== undefined) {
          expect(after.length).toBeLessThan(before.length);
          expect(after.filter((entry) => entry.includes('abc'))).toEqual([]);
          expect(after.filter((entry) => entry.includes('keep')).length).toBeGreaterThan(0);
        }
      });

      test('lets a key be put again after it was deleted', async () => {
        const { store } = await open();
        await store.put('abc/original', bytesOf('old'), 'image/png');
        await store.delete('abc/original');

        await store.put('abc/original', bytesOf('new'), 'image/jpeg');

        const file = await store.get('abc/original');
        expect(file?.contentType).toBe('image/jpeg');
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(bytesOf('new'));
      });
    });

    describe('keys and content types', () => {
      test.each(BAD_KEYS)(
        'refuses a key with %s before anything is written',
        async (_case, key) => {
          const fixture = await open();
          await fixture.store.put('already', bytesOf('here'), 'image/png');
          const before = await held(fixture);

          expectStoreError(
            await attempt(() => fixture.store.put(key, bytesOf('x'), 'image/png')),
            'key',
          );
          expectStoreError(
            await attempt(() => fixture.store.put(key, streamOf([bytesOf('x')]), 'image/png')),
            'key',
          );
          expectStoreError(await attempt(() => fixture.store.get(key)), 'key');
          expectStoreError(await attempt(() => fixture.store.delete(key)), 'key');

          expect(await held(fixture)).toEqual(before);
        },
      );

      test('carries the refused key on the error', async () => {
        const { store } = await open();

        const error = await attempt(() => store.get('../outside'));

        expect(error).toMatchObject({ code: 'key', key: '../outside' });
      });

      test.each(BAD_CONTENT_TYPES)(
        'refuses a content type with %s before anything is written',
        async (_case, contentType) => {
          const fixture = await open();
          const before = await held(fixture);

          const error = await attempt(() =>
            fixture.store.put('abc/original', bytesOf('x'), contentType),
          );

          expectStoreError(error, 'content_type');
          await expect(fixture.store.get('abc/original')).resolves.toBeNull();
          expect(await held(fixture)).toEqual(before);
        },
      );

      test('leaves an existing key as it was when a put with a bad content type is refused', async () => {
        const { store } = await open();
        await store.put('abc/original', bytesOf('kept'), 'image/png');

        expectStoreError(
          await attempt(() => store.put('abc/original', bytesOf('other'), 'image/png\n')),
          'content_type',
        );

        const file = await store.get('abc/original');
        expect(file?.contentType).toBe('image/png');
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(bytesOf('kept'));
      });

      test('names no key, no content type and no file content in the message of its errors', async () => {
        const { store } = await open();

        const keyError = await attempt(() => store.get('../secret-looking-key'));
        const typeError = await attempt(() =>
          store.put('abc/original', bytesOf('secret-looking-content'), 'text/secret looking'),
        );

        for (const error of [keyError, typeError]) {
          expect((error as Error).message).not.toContain('secret');
        }
      });
    });

    describe('a body that fails', () => {
      test('leaves nothing at a new key and no temporary file', async () => {
        const fixture = await open();
        await fixture.store.put('other', bytesOf('o'), 'image/png');
        const before = await held(fixture);

        const error = await attempt(() =>
          fixture.store.put(
            'new/dir/original',
            failingStream([bytesOf('first half'), bytesOf('second half')]),
            'image/png',
          ),
        );

        expect(error).toBeInstanceOf(Error);
        await expect(fixture.store.get('new/dir/original')).resolves.toBeNull();
        expect(await held(fixture)).toEqual(before);
        const entries = (await held(fixture)) ?? [];
        expect(entries.filter((entry) => entry.startsWith('.tmp'))).toEqual([]);
      });

      test('leaves the bytes and the content type of an existing key as they were', async () => {
        const fixture = await open();
        await fixture.store.put('abc/original', bytesOf('the first bytes'), 'image/png');
        const before = await held(fixture);

        const error = await attempt(() =>
          fixture.store.put(
            'abc/original',
            failingStream([bytesOf('replacement, part one'), bytesOf('part two')]),
            'image/png',
          ),
        );

        expect(error).toBeInstanceOf(Error);
        const file = await fixture.store.get('abc/original');
        expect(file?.contentType).toBe('image/png');
        expect(file?.size).toBe('the first bytes'.length);
        expect(await readAll(file?.body ?? new ReadableStream())).toEqual(
          bytesOf('the first bytes'),
        );
        expect(await held(fixture)).toEqual(before);
      });

      test('fails at once when the stream fails before its first chunk', async () => {
        const fixture = await open();
        const before = await held(fixture);

        const error = await attempt(() =>
          fixture.store.put('abc/original', failingStream([]), 'image/png'),
        );

        expect(error).toBeInstanceOf(Error);
        await expect(fixture.store.get('abc/original')).resolves.toBeNull();
        expect(await held(fixture)).toEqual(before);
      });
    });
  });
}
