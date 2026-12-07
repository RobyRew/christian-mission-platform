import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { StoreError } from '../src/errors.ts';
import { directoryStore } from '../src/store.ts';
import { describeStoreContract, failingStream, streamOf } from './store-contract.ts';

const made: string[] = [];

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'media-store-'));
  made.push(root);
  return root;
}

/** Every file under a directory, relative to it, sorted; directories are not listed. */
function filesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .sort();
}

/** Every directory under a directory, relative to it, sorted. */
function directoriesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .sort();
}

afterEach(() => {
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true });
});

/**
 * The files and directories under a store's root for the contract: directories with a trailing slash. The
 * directory `.tmp` itself is left out, as the place the driver writes in, made at its first write and
 * kept; a file left in it is listed.
 */
function entriesUnder(root: string): string[] {
  const directories = directoriesUnder(root)
    .filter((directory) => directory !== '.tmp')
    .map((directory) => `${directory}/`);
  return [...filesUnder(root), ...directories].sort();
}

describeStoreContract('directoryStore', () => {
  const root = temporaryRoot();
  return Promise.resolve({
    store: directoryStore(root),
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      return Promise.resolve();
    },
    entries: () => Promise.resolve(entriesUnder(root)),
  });
});

describe('directoryStore on a directory', () => {
  async function bytes(root: string, key: string): Promise<Uint8Array> {
    const file = await directoryStore(root).get(key);
    return new Uint8Array(await new Response(file?.body).arrayBuffer());
  }

  test('writes the bytes at <root>/<key> and the content type as one line at <root>/.types/<key>', async () => {
    const root = temporaryRoot();
    const content = Uint8Array.from(randomBytes(500));

    await directoryStore(root).put('abc/320.avif', content, 'image/avif');

    expect(new Uint8Array(readFileSync(join(root, 'abc/320.avif')))).toEqual(content);
    const typeFile = readFileSync(join(root, '.types/abc/320.avif'), 'utf8');
    expect(typeFile.trim()).toBe('image/avif');
    expect(typeFile.trim().split('\n')).toHaveLength(1);
    expect(filesUnder(root)).toEqual(['.types/abc/320.avif', 'abc/320.avif']);
  });

  test('writes files with mode 0600 and the directories it makes with mode 0700', async () => {
    const root = temporaryRoot();

    await directoryStore(root).put('abc/def/original', Uint8Array.from([1, 2, 3]), 'image/png');

    for (const file of ['abc/def/original', '.types/abc/def/original']) {
      expect(statSync(join(root, file)).mode & 0o777).toBe(0o600);
    }
    for (const directory of ['abc', 'abc/def', '.types/abc', '.types/abc/def']) {
      expect(statSync(join(root, directory)).mode & 0o777).toBe(0o700);
    }
  });

  test('gives the size from the file', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);
    await store.put('abc/original', streamOf([new Uint8Array(10), new Uint8Array(5)]), 'image/png');

    expect((await store.get('abc/original'))?.size).toBe(15);
  });

  test('replaces the bytes and leaves no temporary file', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);

    await store.put('abc/original', Uint8Array.from([1]), 'image/png');
    await store.put('abc/original', Uint8Array.from([2, 3]), 'image/png');

    expect(filesUnder(root)).toEqual(['.types/abc/original', 'abc/original']);
    expect(await bytes(root, 'abc/original')).toEqual(Uint8Array.from([2, 3]));
  });

  test('writes in <root>/.tmp and removes there the files older than an hour, not the newer ones', async () => {
    const root = temporaryRoot();
    const temporary = join(root, '.tmp');
    mkdirSync(temporary, { mode: 0o700 });
    writeFileSync(join(temporary, 'left-by-a-dead-process'), 'old');
    writeFileSync(join(temporary, 'being-written'), 'new');
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);
    utimesSync(join(temporary, 'left-by-a-dead-process'), twoHoursAgo, twoHoursAgo);
    const fiftyMinutesAgo = new Date(Date.now() - 50 * 60_000);
    utimesSync(join(temporary, 'being-written'), fiftyMinutesAgo, fiftyMinutesAgo);

    await directoryStore(root).put('abc/original', Uint8Array.from([1]), 'image/png');

    expect(readdirSync(temporary)).toEqual(['being-written']);
    expect(filesUnder(root)).toEqual(['.tmp/being-written', '.types/abc/original', 'abc/original']);
  });

  test('makes no directory of the key when the body fails', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);

    await expect(
      store.put('new/dir/original', failingStream([Uint8Array.from([1, 2, 3])]), 'image/png'),
    ).rejects.toThrow();

    expect(directoriesUnder(root)).toEqual(['.tmp']);
    expect(filesUnder(root)).toEqual([]);
  });

  test('leaves no temporary file and no bytes at the key when the body fails, in the key directory or in .types', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);
    await store.put('abc/keep', Uint8Array.from([9]), 'image/png');

    await expect(
      store.put('abc/new', failingStream([Uint8Array.from([1, 2, 3])]), 'image/png'),
    ).rejects.toThrow();

    expect(filesUnder(root)).toEqual(['.types/abc/keep', 'abc/keep']);
  });

  test('gives StoreError io when the bytes exist without a type file', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);
    await store.put('abc/original', Uint8Array.from([1]), 'image/png');
    rmSync(join(root, '.types/abc/original'));

    const error = await store.get('abc/original').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(StoreError);
    expect(error).toMatchObject({ code: 'io', key: 'abc/original' });
  });

  test('gives StoreError io for a root that does not exist, on the first call', async () => {
    const root = join(temporaryRoot(), 'not-there');
    const store = directoryStore(root);

    expect(await store.get('abc/original').catch((caught: unknown) => caught)).toMatchObject({
      name: 'StoreError',
      code: 'io',
    });
    expect(
      await store.put('abc/original', Uint8Array.from([1]), 'image/png').catch((c: unknown) => c),
    ).toMatchObject({ name: 'StoreError', code: 'io' });
    expect(() => readdirSync(root)).toThrow();
  });

  test('gives StoreError io for a root that is a file', async () => {
    const parent = temporaryRoot();
    const root = join(parent, 'a-file');
    writeFileSync(root, 'not a directory');

    const store = directoryStore(root);

    expect(await store.get('abc/original').catch((caught: unknown) => caught)).toMatchObject({
      name: 'StoreError',
      code: 'io',
    });
    expect(
      await store.put('abc/original', Uint8Array.from([1]), 'image/png').catch((c: unknown) => c),
    ).toMatchObject({ name: 'StoreError', code: 'io' });
  });

  test('gives StoreError io when a write is refused', async () => {
    const root = temporaryRoot();
    mkdirSync(join(root, 'locked'), { mode: 0o700 });
    chmodSync(join(root, 'locked'), 0o500);
    const store = directoryStore(root);
    try {
      const error = await store
        .put('locked/original', Uint8Array.from([1]), 'image/png')
        .catch((caught: unknown) => caught);

      // A process that may write anywhere (root) is not refused: the test then has nothing to show.
      if (process.getuid?.() !== 0) {
        expect(error).toBeInstanceOf(StoreError);
        expect(error).toMatchObject({ code: 'io' });
        expect(filesUnder(root).filter((file) => file.startsWith('.tmp'))).toEqual([]);
        expect(filesUnder(root)).toEqual([]);
      }
    } finally {
      chmodSync(join(root, 'locked'), 0o700);
    }
  });

  test('removes the directories a delete leaves empty and never the root', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);
    await store.put('a/b/c/original', Uint8Array.from([1]), 'image/png');

    await store.delete('a/b/c/original');

    expect(
      directoriesUnder(root).filter(
        (directory) => !directory.startsWith('.types') && directory !== '.tmp',
      ),
    ).toEqual([]);
    expect(filesUnder(root)).toEqual([]);
    expect(statSync(root).isDirectory()).toBe(true);
  });

  test('keeps a directory that still holds another key', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);
    await store.put('a/b/one', Uint8Array.from([1]), 'image/png');
    await store.put('a/b/two', Uint8Array.from([2]), 'image/png');
    await store.put('a/three', Uint8Array.from([3]), 'image/png');

    await store.delete('a/b/one');

    expect(directoriesUnder(root)).toContain('a/b');
    expect(filesUnder(root)).toEqual(['.types/a/b/two', '.types/a/three', 'a/b/two', 'a/three']);

    await store.delete('a/b/two');

    expect(directoriesUnder(root)).not.toContain('a/b');
    expect(directoriesUnder(root)).toContain('a');
    expect(filesUnder(root)).toEqual(['.types/a/three', 'a/three']);
  });

  test('writes nothing outside its root', async () => {
    const parent = temporaryRoot();
    const root = join(parent, 'store');
    mkdirSync(root);
    const store = directoryStore(root);

    await store.put('abc/original', Uint8Array.from([1]), 'image/png');
    await store.put('../escape', Uint8Array.from([1]), 'image/png').catch(() => undefined);
    await store.delete('abc/original');

    expect(readdirSync(parent)).toEqual(['store']);
  });

  // A stream a reader leaves before its end (a visitor who goes away mid-download) is never cancelled by
  // some servers: a file it held open would be closed by the garbage collector, which Node answers with an
  // uncaught ERR_INVALID_STATE that ends the process. So no file stays open between two reads.
  test('holds no file open before the first read, between two reads, or after the last', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);
    const body = Uint8Array.from(randomBytes(200_000));
    await store.put('abc/original', body, 'image/png');

    // The descriptors of this process open on the stored file, found by its inode: other descriptors the
    // test runner opens or closes meanwhile do not count.
    const { ino } = statSync(join(root, 'abc', 'original'));
    const openFiles = (): number =>
      readdirSync('/dev/fd').filter((name) => {
        try {
          return fstatSync(Number(name)).ino === ino;
        } catch {
          return false;
        }
      }).length;
    const before = openFiles();
    expect(before).toBe(0);
    const file = await store.get('abc/original');
    if (file === null) throw new Error('the file was not found');
    expect(openFiles()).toBe(before);

    const reader = file.body.getReader();
    const read: Uint8Array[] = [];
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      read.push(next.value);
      expect(openFiles()).toBe(before);
    }
    expect(read.length).toBeGreaterThan(2);
    expect(Buffer.concat(read).equals(Buffer.from(body))).toBe(true);
    expect(openFiles()).toBe(before);
  });

  test('errors a stream whose file was replaced between two reads', async () => {
    const root = temporaryRoot();
    const store = directoryStore(root);
    await store.put('abc/original', Uint8Array.from(randomBytes(200_000)), 'image/png');
    const file = await store.get('abc/original');
    if (file === null) throw new Error('the file was not found');
    const reader = file.body.getReader();
    expect((await reader.read()).done).toBe(false);

    await store.put('abc/original', Uint8Array.from(randomBytes(200_000)), 'image/png');
    await expect(
      (async () => {
        for (;;) if ((await reader.read()).done) return;
      })(),
    ).rejects.toBeInstanceOf(StoreError);
  });
});
