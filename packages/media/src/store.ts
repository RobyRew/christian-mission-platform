/**
 * Where the platform keeps the bytes of its files (docs/slices/P1-03.md, docs/plan/02-architecture.md §5).
 * One interface, `BlobStore`, and its directory driver. The platform has two stores behind it: a private one
 * (originals and variants) and a public one (published copies), each on a directory of its own, so that a
 * deployment can mount only the public one in `web`.
 */
import { randomBytes } from 'node:crypto';
import type { Stats } from 'node:fs';
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rmdir,
  stat,
  unlink,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { StoreError } from './errors.ts';

/** What a file is written from: a stream read to its end, or bytes in memory. */
export type Body = ReadableStream<Uint8Array> | Uint8Array;

export interface StoredFile {
  body: ReadableStream<Uint8Array>;
  size: number;
  contentType: string;
}

export interface BlobStore {
  /**
   * Writes the file at `key` whole, or leaves the key as it was. A key keeps its content type: a `put` to
   * a key that holds another is refused with `StoreError('content_type')`.
   */
  put(key: string, body: Body, contentType: string): Promise<void>;
  /** The file at `key`, or `null` when there is none. */
  get(key: string): Promise<StoredFile | null>;
  /** Removes the file at `key`; a key with no file is no error. */
  delete(key: string): Promise<void>;
}

/** The two stores of the platform. The public one holds published copies and nothing else. */
export interface MediaStores {
  private: BlobStore;
  public: BlobStore;
}

/**
 * Lower-case segments of letters, digits and hyphens joined by slashes, with an extension on the last. It
 * shuts out `..`, an absolute path, a backslash, NUL, capitals and a segment starting with a dot, so a key
 * names a file under the root and never the directory of content types.
 */
export const KEY_PATTERN = /^[a-z0-9-]+(\/[a-z0-9-]+)*(\.[a-z0-9]+)?$/;

/** The longest key a store takes. */
const KEY_MAX_LENGTH = 200;

/** A content type as the store keeps it: one line, a type and a subtype. */
const CONTENT_TYPE_PATTERN = /^[a-z]+\/[a-z0-9.+-]+$/;

/** The directory under the root that holds each key's content type. No key can name it. */
const TYPES_DIRECTORY = '.types';

/**
 * The directory under the root where a file is written before it is renamed into place. No key can name
 * it. It is made at the first write and kept.
 */
const TEMPORARY_DIRECTORY = '.tmp';

/**
 * How old a temporary file is when a `put` removes it: what a process that died half way through a write
 * left. A write in progress touches its file with every piece, so it is far younger.
 */
const TEMPORARY_LIFETIME_MS = 3_600_000;

/** How much of a file a read of its stream takes at a time. */
const READ_CHUNK = 65_536;

function checkKey(key: string): void {
  if (key.length > KEY_MAX_LENGTH || !KEY_PATTERN.test(key)) throw new StoreError('key', key);
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const { code } = error;
  return typeof code === 'string' ? code : undefined;
}

/** A failure of the medium becomes a `StoreError`; the error of the disk, which names a path, is dropped. */
async function medium<T>(key: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch {
    throw new StoreError('io', key);
  }
}

/** Removes `path` and treats a file that is not there as removed. */
async function removeFile(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
}

/** Removes the directories above `path` that are left empty, up to the root and never the root. */
async function pruneDirectories(root: string, path: string): Promise<void> {
  let directory = dirname(path);
  while (directory !== root && directory.startsWith(`${root}/`)) {
    try {
      await rmdir(directory);
    } catch (error) {
      // A directory that holds something else stays, and so does every one above it.
      if (codeOf(error) !== 'ENOENT') return;
    }
    directory = dirname(directory);
  }
}

/** The body's bytes, one piece at a time, as they are read. */
async function* piecesOf(body: Body): AsyncGenerator<Uint8Array, void, undefined> {
  if (body instanceof Uint8Array) {
    yield body;
    return;
  }
  const reader = body.getReader();
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      yield value;
    }
  } finally {
    // Stopped before the end by a failure of the disk: the source is told so that it stops producing.
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Marks an error thrown by the body, which is thrown on as it is, from one thrown by the disk. */
class BodyFailure extends Error {
  readonly error: unknown;

  constructor(error: unknown) {
    super('The body of a file could not be read');
    this.name = 'BodyFailure';
    this.error = error;
  }
}

/**
 * Removes the files of the temporary directory older than `TEMPORARY_LIFETIME_MS`. A file that cannot be
 * looked at or removed is left: the sweep tidies, and a write does not depend on it.
 */
async function sweepTemporary(directory: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return;
  }
  const cutoff = Date.now() - TEMPORARY_LIFETIME_MS;
  for (const name of names) {
    const path = join(directory, name);
    try {
      const found = await lstat(path);
      if (found.isFile() && found.mtimeMs < cutoff) await unlink(path);
    } catch {
      // Removed by another put in between, or not ours to remove.
    }
  }
}

/** Writes the body to a new file at `path`, flushed to the disk, with mode 0600. */
async function writeFile(path: string, body: Body): Promise<void> {
  const handle = await open(path, 'wx', 0o600);
  try {
    const pieces = piecesOf(body);
    for (;;) {
      let next: IteratorResult<Uint8Array>;
      try {
        next = await pieces.next();
      } catch (error) {
        throw new BodyFailure(error);
      }
      if (next.done === true) break;
      try {
        await handle.write(next.value);
      } catch (error) {
        await pieces.return(undefined).catch(() => undefined);
        throw error;
      }
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * The bytes of the file at `path` as a stream. No file stays open between two reads: each read opens the
 * file, checks that it is the one `get` measured (same inode and size), reads one chunk at its place and
 * closes it. A reader that leaves the stream before its end (a visitor who goes away mid-download, a
 * server that does not cancel the body) then leaves no open file behind, which Node would close at garbage
 * collection with an uncaught error that ends the process. A file replaced or cut between two reads errors
 * the stream, so the size given and the bytes read agree and no stream mixes two files.
 */
function streamOf(
  key: string,
  path: string,
  expected: { ino: number; size: number },
): ReadableStream<Uint8Array> {
  let position = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (position >= expected.size) {
          controller.close();
          return;
        }
        let handle: FileHandle | undefined;
        let chunk: Uint8Array;
        try {
          handle = await open(path, 'r');
          const found = await handle.stat();
          if (found.ino !== expected.ino || found.size !== expected.size) {
            throw new Error('replaced');
          }
          const length = Math.min(READ_CHUNK, expected.size - position);
          const buffer = new Uint8Array(length);
          const { bytesRead } = await handle.read(buffer, 0, length, position);
          if (bytesRead === 0) throw new Error('cut');
          position += bytesRead;
          chunk = buffer.subarray(0, bytesRead);
        } catch {
          controller.error(new StoreError('io', key));
          return;
        } finally {
          // Closed before the chunk is handed over: a reader is given the chunk only once the file is
          // closed, so a busy machine that finishes the close late leaves no file open between two reads.
          await handle?.close().catch(() => undefined);
        }
        controller.enqueue(chunk);
      },
    },
    // No read ahead: with the default high-water mark of 1 the stream would pull, and open the file, as
    // soon as it is made.
    { highWaterMark: 0 },
  );
}

/**
 * A store on a directory: the bytes of key `k` at `<root>/k`, its content type as one line of text at
 * `<root>/.types/k`. A file is written in `<root>/.tmp/` and renamed into place. Files are written with
 * mode 0600 and directories with 0700. A key keeps the content type of its first `put`.
 */
export function directoryStore(root: string): BlobStore {
  const base = resolve(root);
  const bytesPath = (key: string): string => join(base, ...key.split('/'));
  const typePath = (key: string): string => join(base, TYPES_DIRECTORY, ...key.split('/'));

  async function checkRoot(key: string): Promise<void> {
    const found = await medium(key, () => stat(base));
    if (!found.isDirectory()) throw new StoreError('io', key);
  }

  /**
   * The content type a key holds, or `null` when the key has no bytes. Bytes without a type file give
   * `null` too: such a key reads as broken (`StoreError('io')`), and a `put` of any type mends it.
   */
  async function heldType(key: string): Promise<string | null> {
    try {
      const found = await stat(bytesPath(key));
      if (!found.isFile()) return null;
    } catch (error) {
      if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') return null;
      throw new StoreError('io', key);
    }
    try {
      return (await readFile(typePath(key), 'utf8')).trim();
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return null;
      throw new StoreError('io', key);
    }
  }

  async function put(key: string, body: Body, contentType: string): Promise<void> {
    checkKey(key);
    if (!CONTENT_TYPE_PATTERN.test(contentType)) throw new StoreError('content_type', key);
    await checkRoot(key);
    // A key keeps its content type. With one type for good, a rename that fails between the type and the
    // bytes cannot leave the earlier bytes under a type that is not theirs.
    const held = await heldType(key);
    if (held !== null && held !== contentType) throw new StoreError('content_type', key);

    const target = bytesPath(key);
    const typeTarget = typePath(key);
    const temporaryDirectory = join(base, TEMPORARY_DIRECTORY);
    const suffix = randomBytes(8).toString('hex');
    const temporary = join(temporaryDirectory, suffix);
    const typeTemporary = join(temporaryDirectory, `${suffix}.type`);
    // The first directory each mkdir made, if any: a failed put removes what it made and nothing else, so
    // a directory that was there before stays even when it is empty.
    let madeBytes: string | undefined;
    let madeTypes: string | undefined;
    let placedType = false;
    try {
      await mkdir(temporaryDirectory, { recursive: true, mode: 0o700 });
      await sweepTemporary(temporaryDirectory);
      await writeFile(temporary, body);
      await writeFile(typeTemporary, new TextEncoder().encode(`${contentType}\n`));
      // The key's directories are made only once the body has been read whole: a body that fails makes
      // none.
      madeBytes = await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      madeTypes = await mkdir(dirname(typeTarget), { recursive: true, mode: 0o700 });
      // The type goes into place first: a reader that finds the new bytes finds their type with them.
      await rename(typeTemporary, typeTarget);
      placedType = true;
      await rename(temporary, target);
    } catch (error) {
      await removeFile(temporary).catch(() => undefined);
      await removeFile(typeTemporary).catch(() => undefined);
      // A new key keeps no type file of a put that did not place its bytes. A key that was there keeps
      // its type file, which holds the type it held.
      if (placedType && held === null) await removeFile(typeTarget).catch(() => undefined);
      if (madeBytes !== undefined) await pruneDirectories(dirname(madeBytes), target);
      if (madeTypes !== undefined) await pruneDirectories(dirname(madeTypes), typeTarget);
      if (error instanceof BodyFailure) throw error.error;
      throw new StoreError('io', key);
    }
  }

  async function get(key: string): Promise<StoredFile | null> {
    checkKey(key);
    await checkRoot(key);
    const path = bytesPath(key);
    let found: Stats;
    try {
      found = await stat(path);
    } catch (error) {
      if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') return null;
      throw new StoreError('io', key);
    }
    // A key whose path is a directory holding other keys has no file of its own.
    if (found.isDirectory()) return null;
    if (!found.isFile()) throw new StoreError('io', key);
    const contentType = await medium(key, async () =>
      (await readFile(typePath(key), 'utf8')).trim(),
    );
    if (!CONTENT_TYPE_PATTERN.test(contentType)) throw new StoreError('io', key);
    return {
      body: streamOf(key, path, { ino: found.ino, size: found.size }),
      size: found.size,
      contentType,
    };
  }

  async function remove(key: string): Promise<void> {
    checkKey(key);
    await checkRoot(key);
    const target = bytesPath(key);
    const typeTarget = typePath(key);
    await medium(key, async () => {
      await removeFile(target);
      await removeFile(typeTarget);
    });
    await pruneDirectories(base, target);
    await pruneDirectories(base, typeTarget);
  }

  return { put, get, delete: remove };
}
