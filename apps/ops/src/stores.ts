/**
 * The files of the two stores, copied out of a store and back (docs/slices/P1-20.md). A store is a directory
 * of packages/media/src/store.ts: the bytes of each key, the content type of each key under `.types`, and
 * `.tmp`, where a write in progress lives and which no copy holds.
 *
 * The list of a store is one line for each file, `<sha256>  <path>`, sorted by path: the form that
 * `sha256sum --check` reads from inside the store's directory, so a copy is checked without this program.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { codeOf } from './errors.ts';
import { Refusal } from './settings.ts';

const TEMPORARY = '.tmp';
const TYPES = '.types';

/** The characters of a key of the store and of its two directories: a line of the list holds no other. */
const PATH = /^[A-Za-z0-9._/-]+$/;

/**
 * The paths of the files under `root`, relative to it and sorted; `.tmp` at its top is left out. Anything but
 * a file or a directory (a link out of the store, say) stops the walk: a copy that passed over it would be
 * smaller than what it is a copy of.
 */
export async function filesIn(root: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(under: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(join(root, under), { withFileTypes: true });
    } catch (error) {
      // A directory below the root that the store emptied and removed since its parent was read.
      if (under !== '' && codeOf(error) === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      if (under === '' && entry.name === TEMPORARY) continue;
      const path = under === '' ? entry.name : `${under}/${entry.name}`;
      if (!PATH.test(path))
        throw new Refusal('a store holds a file whose name is no key of a store');
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) found.push(path);
      else throw new Refusal('a store holds something that is neither a file nor a directory');
    }
  }
  await walk('');
  return found.sort();
}

/** Refuses a directory that is not there, by the name of its setting: a mount that was left out. */
export async function requireThere(name: string, path: string): Promise<void> {
  let there = false;
  try {
    there = (await stat(path)).isDirectory();
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
  if (!there) throw new Refusal(`${name} is not a directory here`);
}

/**
 * The bytes of the files at `paths` under `root`, as `filesIn` gave them. A file removed since then counts
 * nothing, as `copyStore` leaves it out.
 */
export async function bytesOf(root: string, paths: readonly string[]): Promise<number> {
  let bytes = 0;
  for (const path of paths) {
    try {
      bytes += (await stat(join(root, path))).size;
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') throw error;
    }
  }
  return bytes;
}

/** Whether a path of a store is a stored file, and not the note of one's content type. */
export function isKey(path: string): boolean {
  return !path.startsWith(`${TYPES}/`);
}

export interface Summed {
  sha256: string;
  bytes: number;
}

/** The sum and the size of the file at `path`, read in pieces. */
export async function sumOf(path: string): Promise<Summed> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const piece of createReadStream(path) as AsyncIterable<Buffer>) {
    hash.update(piece);
    bytes += piece.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

/** Writes a new file, flushed to the disk, readable by its owner only, and gives its sum and size. */
export async function writeNew(
  path: string,
  pieces: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): Promise<Summed> {
  const hash = createHash('sha256');
  let bytes = 0;
  const handle = await open(path, 'wx', 0o600);
  try {
    for await (const piece of pieces) {
      hash.update(piece);
      bytes += piece.length;
      await handle.writeFile(piece);
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
  return { sha256: hash.digest('hex'), bytes };
}

export interface CopiedStore {
  /** The list's text. */
  list: string;
  bytes: number;
  /** The stored files, without the notes of their types. */
  keys: number;
}

/**
 * Copies every file of the store `from` into the directory `to`, which is made here, and gives the list of
 * what was written: the sum is of the bytes as they were copied. A file removed since the directory was read
 * is left out, as an erasure that ran beside the copy wants it.
 */
export async function copyStore(from: string, to: string): Promise<CopiedStore> {
  await mkdir(to, { mode: 0o700 });
  const lines: string[] = [];
  let bytes = 0;
  let keys = 0;
  for (const path of await filesIn(from)) {
    const target = join(to, path);
    let source;
    try {
      source = await open(join(from, path), 'r');
    } catch (error) {
      if (codeOf(error) === 'ENOENT') continue;
      throw error;
    }
    try {
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const written = await writeNew(
        target,
        source.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>,
      );
      lines.push(`${written.sha256}  ${path}\n`);
      bytes += written.bytes;
      if (isKey(path)) keys += 1;
    } finally {
      await source.close();
    }
  }
  return { list: lines.join(''), bytes, keys };
}

/** The list the files under `root` give now, in the form `copyStore` gives it. */
export async function listOf(root: string): Promise<CopiedStore> {
  const lines: string[] = [];
  let bytes = 0;
  let keys = 0;
  for (const path of await filesIn(root)) {
    const summed = await sumOf(join(root, path));
    lines.push(`${summed.sha256}  ${path}\n`);
    bytes += summed.bytes;
    if (isKey(path)) keys += 1;
  }
  return { list: lines.join(''), bytes, keys };
}

/** Whether a store holds no file; its own `.tmp` and empty directories do not count. */
export async function isEmptyStore(root: string): Promise<boolean> {
  return (await filesIn(root)).length === 0;
}

/**
 * Fills the empty store `to` from the directory `from` of a copy. The store's root is a mount and stays; its
 * directories are made inside it.
 */
export async function fillStore(from: string, to: string): Promise<void> {
  for (const path of await filesIn(from)) {
    const target = join(to, path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeNew(target, createReadStream(join(from, path)) as AsyncIterable<Buffer>);
  }
}

/** Empties a store that was empty when `fillStore` began, after a restore that failed. */
export async function emptyStore(root: string): Promise<void> {
  for (const name of await readdir(root)) {
    if (name !== TEMPORARY) await rm(join(root, name), { recursive: true, force: true });
  }
}
