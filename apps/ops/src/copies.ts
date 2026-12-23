/**
 * What a copy of the platform is (docs/slices/P1-20.md, "A copy"): one directory named by the UTC moment it
 * was begun, with the database's dump, the two stores of files, a list of sums beside each store and a
 * manifest. The manifest is written last, in a directory of another name that is then renamed into place, so
 * a directory without one is no copy: nothing here counts, removes or restores it.
 *
 * This file names the parts, reads and writes the manifest, lists the copies and says which of them are kept.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { codeOf } from './errors.ts';
import { Refusal } from './settings.ts';

export const DUMP = 'database.dump';
export const MANIFEST = 'manifest.json';

/** The two stores, by the name of their directory in a copy; the list of each is `<name>.sha256`. */
export const STORES = ['files-private', 'files-public'] as const;
export type StoreName = (typeof STORES)[number];

export function listName(store: StoreName): string {
  return `${store}.sha256`;
}

/** The name a copy is made under, and the one a copy about to be removed is given: neither is a copy's. */
export const PARTIAL = '.partial-';
export const REMOVED = '.removed-';

/** What is counted in the database, in the transaction whose snapshot the dump is taken of. */
export const COUNTED = ['person', 'application', 'season'] as const;
export type Counted = (typeof COUNTED)[number];

export interface Part {
  bytes: number;
  /** Of the dump, or of a store's list, which holds the sum of each of its files. */
  sha256: string;
}

export interface Manifest {
  format: 1;
  /** The moment the copy was begun, in UTC: `2026-12-23T03:15:00Z`. */
  taken: string;
  /** The name of the last migration applied. */
  schema: string;
  /** The commit the image was built from; null when the image does not say. */
  commit: string | null;
  /** The mark of the database's environment; null for production, which carries none. */
  mark: string | null;
  /** The rows of each counted table, and the files of the two stores without their lists of types. */
  counts: Record<Counted | 'files', number>;
  parts: Record<typeof DUMP | StoreName, Part>;
}

/** What a copy cannot hold, said by the commands that make and restore one. */
export const NOT_IN_A_COPY =
  'not in a copy: C3_MASTER_KEY and every other secret of the deployment; without that key the sealed answers stay closed';

const NAME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

/** `20261223T031500Z`: the moment to the second, in UTC. */
export function nameOf(moment: Date): string {
  return `${moment.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
}

/** The moment a name says, or nothing when it is not the name of a copy (`20261399T000000Z` is none). */
export function momentOf(name: string): Date | undefined {
  const parts = NAME.exec(name);
  if (parts === null) return undefined;
  const [, year, month, day, hour, minute, second] = parts.map(Number);
  const moment = new Date(
    Date.UTC(year ?? 0, (month ?? 0) - 1, day ?? 0, hour ?? 0, minute ?? 0, second ?? 0),
  );
  return nameOf(moment) === name ? moment : undefined;
}

// --- the manifest ---------------------------------------------------------------------------------------

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function whole(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function partOf(value: unknown): Part | undefined {
  const part = record(value);
  const bytes = part?.['bytes'];
  const sha256 = part?.['sha256'];
  if (!whole(bytes) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    return undefined;
  }
  return { bytes, sha256 };
}

function textOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value));
}

/** The manifest a text holds, or nothing when it holds none this code reads. */
export function parseManifest(text: string): Manifest | undefined {
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    return undefined;
  }
  const given = record(read);
  const counts = record(given?.['counts']);
  const parts = record(given?.['parts']);
  if (given?.['format'] !== 1 || counts === undefined || parts === undefined) return undefined;
  const { taken, schema, commit, mark } = given;
  if (typeof taken !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(taken))
    return undefined;
  if (typeof schema !== 'string' || !/^\d{4}_[a-z0-9_]+$/.test(schema)) return undefined;
  if (!textOrNull(commit) || !textOrNull(mark)) return undefined;
  const { person, application, season, files } = counts;
  if (!whole(person) || !whole(application) || !whole(season) || !whole(files)) return undefined;
  const dump = partOf(parts[DUMP]);
  const [first, second] = STORES.map((store) => partOf(parts[store]));
  if (dump === undefined || first === undefined || second === undefined) return undefined;
  return {
    format: 1,
    taken,
    schema,
    commit,
    mark,
    counts: { person, application, season, files },
    parts: { [DUMP]: dump, 'files-private': first, 'files-public': second },
  };
}

/** What a copy takes on the disk, as its manifest says it. */
export function sizeOf(manifest: Manifest): number {
  return Object.values(manifest.parts).reduce((sum, part) => sum + part.bytes, 0);
}

/** The counts of a manifest as a line says them: numbers and the names of tables, nothing else. */
export function countsLine(counts: Manifest['counts']): string {
  const of = (count: number, one: string, more: string): string =>
    `${String(count)} ${count === 1 ? one : more}`;
  return [
    of(counts.person, 'person', 'people'),
    of(counts.application, 'application', 'applications'),
    of(counts.season, 'season', 'seasons'),
    of(counts.files, 'file', 'files'),
  ].join(', ');
}

// --- the copies of a directory --------------------------------------------------------------------------

export interface Copy {
  name: string;
  manifest: Manifest;
}

/** The copies of a directory, the newest first: the directories named by a moment that hold a manifest. */
export async function copiesIn(directory: string): Promise<Copy[]> {
  const copies: Copy[] = [];
  for (const name of await readdir(directory)) {
    if (momentOf(name) === undefined) continue;
    let text: string;
    try {
      if (!(await stat(join(directory, name))).isDirectory()) continue;
      text = await readFile(join(directory, name, MANIFEST), 'utf8');
    } catch (error) {
      if (codeOf(error) === 'ENOENT') continue;
      throw error;
    }
    const manifest = parseManifest(text);
    if (manifest !== undefined) copies.push({ name, manifest });
  }
  return copies.sort((a, b) => (a.name < b.name ? 1 : -1));
}

/** The copy of that name, or a refusal that names the newest one there is. */
export async function copyNamed(directory: string, name: string): Promise<Copy> {
  const copies = await copiesIn(directory);
  const found = copies.find((copy) => copy.name === name);
  if (found !== undefined) return found;
  const [newest] = copies;
  throw new Refusal(
    newest === undefined
      ? 'no copy of that name, and no other: a copy is a directory with a manifest'
      : `no copy of that name; there are ${String(copies.length)}, the newest is ${newest.name}`,
  );
}

// --- which copies are kept ------------------------------------------------------------------------------

/** How many days and how many months of copies are kept (docs/plan/02-architecture.md §12). */
export const DAILY = 30;
export const MONTHLY = 12;

const DAY_MS = 86_400_000;

function dayOf(moment: Date): number {
  return Math.floor(moment.getTime() / DAY_MS);
}

function monthOf(moment: Date): number {
  return moment.getUTCFullYear() * 12 + moment.getUTCMonth();
}

/**
 * The names of the copies that stay, given the names there are: of each of the last 30 days and of each of
 * the last 12 months of the UTC calendar, the one of `now` included, the newest copy; every copy of the last
 * 24 hours; and always the newest of all. The windows are counted from `now`, the run's own moment, and not
 * by the number of copies: an erased person's data leaves the copies within 12 months also when copies were
 * missed in between (docs/slices/P1-20.md, choice 4). A copy dated after `now` was made under a clock that
 * was wrong, then or today, and stays for a person to look at.
 */
export function keptOf(names: readonly string[], now: Date): Set<string> {
  const newestFirst = [...names].sort().reverse();
  const kept = new Set(newestFirst.slice(0, 1));
  const days = new Set<number>();
  const months = new Set<number>();
  for (const name of newestFirst) {
    const moment = momentOf(name);
    if (moment === undefined) continue;
    if (now.getTime() - moment.getTime() < DAY_MS) kept.add(name);
    const day = dayOf(moment);
    if (dayOf(now) - day < DAILY && !days.has(day)) kept.add(name);
    days.add(day);
    const month = monthOf(moment);
    if (monthOf(now) - month < MONTHLY && !months.has(month)) kept.add(name);
    months.add(month);
  }
  return kept;
}
