/**
 * The bundle (docs/slices/P1-15.md, decisions 5 and 6, "src/bundle.ts"): a directory holding `bundle.json`
 * and the files it names, each by a plain name in the same directory. This module reads the directory and
 * the shape of `bundle.json`; whether each text, date, block and file passes the platform's rules is
 * `check.ts`'s question.
 *
 * Only regular files directly in the directory are read: a link, a subdirectory or any other kind of entry
 * is refused, and every file is opened without following a link. `bundle.json` is read to at most
 * `BUNDLE_MAX_BYTES` and one byte, and a named file larger than the largest of P-72's limits is refused
 * before its bytes are read. A refusal is a finding that names where it is, never what the bundle holds
 * (the lead's ruling 14): a file's name is the owner's text, so a file is named by the place in
 * `bundle.json` that names it, and a step of that place is written only when it is an index, a field name
 * the format knows, a public state or a key in the form of an item's key.
 */
import { createHash } from 'node:crypto';
import { constants, type Dirent } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { BLOCK_KEY, blocksSchema, PAGE_KEYS } from '@platform/content/blocks';
import { PUBLIC_STATES } from '@platform/core/season/states';
import { definitionSchema } from '@platform/forms/definition';
import { KINDS } from '@platform/media/kinds';
import { z } from 'zod';

import type { Finding, Section } from './finding.ts';

/**
 * The name of a file the bundle names: a plain name, never a path, never starting with a dot, and never
 * holding `..` anywhere (docs/content-bundle.md).
 */
export const FILE_NAME = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

/** The key of an item, unique in its section (decision 6). */
export const ITEM_KEY = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** The file of the bundle's words, in the bundle's directory. */
export const BUNDLE_FILE = 'bundle.json';

/** The most bytes `bundle.json` may hold: 5 MiB. */
export const BUNDLE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The most bytes a file the bundle names may hold: the largest of P-72's limits. A larger file is refused
 * before it is hashed; `check` holds each file to its own kind's limit.
 */
export const FILE_MAX_BYTES = Math.max(...Object.values(KINDS).map((kind) => kind.maxBytes));

/** The most distinct files a bundle may name. */
export const FILES_MAX = 2000;

/** The most items of one section. */
export const ITEMS_MAX = 2000;

/** The sections of a bundle, in the order a run takes them. */
export const SECTIONS = [
  'regions',
  'seasons',
  'pages',
  'resources',
  'contactRoutes',
  'redirects',
] as const;

export type BundleSection = (typeof SECTIONS)[number];

/**
 * Names of fields that would carry a person, an account or a way to reach someone (decision 6). A bundle
 * never holds one; met anywhere, even where a block's or a question's own rules would refuse it as
 * unknown, it is refused as `personal_data`. Compared in lower case.
 */
export const PERSONAL_FIELDS: ReadonlySet<string> = new Set([
  'person',
  'persons',
  'personid',
  'email',
  'emails',
  'emailaddress',
  'e-mail',
  'mail',
  'phone',
  'phones',
  'telephone',
  'mobile',
  'account',
  'accounts',
  'accountid',
  'assignment',
  'assignments',
  'roleassignment',
  'roleassignments',
  'contactperson',
  'addressedperson',
  'application',
  'applications',
  'testimonial',
  'testimonials',
  'password',
  'birthdate',
  'dateofbirth',
]);

function isPersonalField(name: string): boolean {
  return PERSONAL_FIELDS.has(name.toLowerCase());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function customIssue(ctx: z.RefinementCtx, code: string, path: readonly (string | number)[]): void {
  ctx.addIssue({ code: 'custom', message: code, params: { code }, path: [...path] });
}

/**
 * Walks a value the schema leaves open (a page's blocks, a season's questions) and refuses, wherever they
 * are, a field named for personal data, a picture's `asset` (a bundle names a picture by `file`), and a
 * `file` whose name is out of form. Inside an open value the list of personal fields is the only rule
 * `readBundle` applies to a field's name: the block library's and the questions' strict objects refuse an
 * unknown field only when `check` or `load` reads them.
 */
function refuseInOpenValue(value: unknown, ctx: z.RefinementCtx): void {
  // A step of the path is written as a finding writes it: a field's name is the owner's text until the
  // format is shown to know it.
  const walk = (node: unknown, path: (string | number)[]): void => {
    if (Array.isArray(node)) {
      node.forEach((child: unknown, index) => {
        walk(child, [...path, index]);
      });
      return;
    }
    if (!isRecord(node)) return;
    for (const [name, child] of Object.entries(node)) {
      if (isPersonalField(name)) {
        // Reported on the object that holds the field, as an unknown field is.
        customIssue(ctx, 'personal_data', path);
        continue;
      }
      if (name === 'asset') customIssue(ctx, 'asset', [...path, name]);
      if (name === 'file' && (typeof child !== 'string' || !FILE_NAME.test(child))) {
        customIssue(ctx, 'file_name', [...path, name]);
      }
      walk(child, [...path, fieldStep(name)]);
    }
  };
  walk(value, []);
}

/** A section's items: at most `ITEMS_MAX`, each key once (`duplicate_key` on the later item). */
function section<T extends z.ZodType<{ key: string }>>(item: T) {
  return z
    .array(item)
    .max(ITEMS_MAX)
    .superRefine(
      (items: unknown, ctx) => {
        if (!Array.isArray(items)) return;
        const seen = new Set<string>();
        items.forEach((raw: unknown, index) => {
          const key = isRecord(raw) ? raw['key'] : undefined;
          if (typeof key !== 'string') return;
          if (seen.has(key)) customIssue(ctx, 'duplicate_key', [index, 'key']);
          seen.add(key);
        });
      },
      { when: () => true },
    )
    .optional();
}

const itemKey = z.string().regex(ITEM_KEY);
const fileName = z.string().regex(FILE_NAME);

/** A text in the three languages, as the owner wrote it; its rules are checked by `check.ts`. */
const translated = z.strictObject({
  en: z.string(),
  ro: z.string().optional(),
  es: z.string().optional(),
});

/** A value of `SeasonInput` that may be left out: a day, an hour or a line. */
const optionalValue = z.string().nullable().optional();

const regionItem = z.strictObject({
  key: itemKey,
  name: translated,
  position: z.number(),
  countries: z.array(z.string()).max(300),
});

const costItem = z.strictObject({
  amountMinor: z.number().nullable().optional(),
  currency: z.string().nullable().optional(),
  note: translated.nullable().optional(),
});

const wordsItem = z.strictObject({
  headline: translated,
  sentence: translated.nullable().optional(),
});

const seasonItem = z.strictObject({
  /** The season's slug. */
  key: itemKey,
  state: z.enum(['draft', 'archived']),
  name: translated,
  /** Left out, a season keeps the place it has; `null` clears it (docs/slices/P1-21.md). */
  place: translated.nullable().optional(),
  kind: z.string().optional(),
  timeZone: z.string(),
  registrationOpensOn: optionalValue,
  registrationClosesOn: optionalValue,
  trainingDay: optionalValue,
  startsOn: optionalValue,
  endsOn: optionalValue,
  evaluationDay: optionalValue,
  startHour: optionalValue,
  trainingVenue: optionalValue,
  trainingAddress: optionalValue,
  trainingHour: optionalValue,
  /** By region key. */
  costs: z.record(z.string(), costItem).optional(),
  /** By public state. */
  words: z.record(z.string(), wordsItem).optional(),
  /** `alt` null is a decorative picture. */
  hero: z.strictObject({ file: fileName, alt: translated.nullable() }).optional(),
  /** The season's questions in P1-11's shape (`{ questions: [...] }`). */
  questions: z
    .unknown()
    .superRefine(refuseInOpenValue, { when: () => true })
    .optional(),
});

const pageItem = z.strictObject({
  key: z.enum(PAGE_KEYS),
  /** P1-04's blocks, a picture written `{ file, alt, decorative? }`. */
  blocks: z.array(z.unknown()).superRefine(refuseInOpenValue, { when: () => true }),
});

const resourceFile = z.union([
  z.strictObject({ file: fileName }),
  z.strictObject({ url: z.string() }),
]);

const resourceItem = z.strictObject({
  key: itemKey,
  kind: z.string(),
  title: translated,
  description: z
    .strictObject({
      en: z.string().optional(),
      ro: z.string().optional(),
      es: z.string().optional(),
    })
    .nullable()
    .optional(),
  /** Season slugs, each a season of the bundle. */
  seasons: z.array(z.string()).max(300).default([]),
  items: z.strictObject({
    en: resourceFile.optional(),
    ro: resourceFile.optional(),
    es: resourceFile.optional(),
  }),
  published: z.boolean(),
});

const contactRouteItem = z.strictObject({
  key: itemKey,
  label: translated,
  /** A role's key: a route of the bundle goes to a role, never a person. */
  role: z.string(),
  position: z.number(),
});

const redirectItem = z.strictObject({
  key: itemKey,
  /** An old address: a path, with a query for `/?p=` and `/?page_id=`. */
  from: z.string(),
  /** A path of the site with an optional query. */
  to: z.string(),
});

/** `bundle.json`, format 1 (decision 6). Every object is strict: an unknown section or field is refused. */
export const bundleSchema = z.strictObject({
  format: z.literal(1),
  regions: section(regionItem),
  seasons: section(seasonItem),
  pages: section(pageItem),
  resources: section(resourceItem),
  contactRoutes: section(contactRouteItem),
  redirects: section(redirectItem),
});

export type Bundle = z.output<typeof bundleSchema>;
export type BundleRegion = z.output<typeof regionItem>;
export type BundleSeason = z.output<typeof seasonItem>;
export type BundlePage = z.output<typeof pageItem>;
export type BundleResource = z.output<typeof resourceItem>;
export type BundleContactRoute = z.output<typeof contactRouteItem>;
export type BundleRedirect = z.output<typeof redirectItem>;
export type TranslatedInput = z.output<typeof translated>;

/** A file the bundle names, as read: its size in bytes and the SHA-256 of its bytes in hexadecimal. */
export interface BundleFile {
  size: number;
  sha256: string;
}

export type BundleFiles = ReadonlyMap<string, BundleFile>;

// --- Where a finding is ----------------------------------------------------------------------------------

/**
 * The names of the fields of a Zod schema, at every depth: the keys of each object, through lists, maps,
 * unions, pipes and the wrappers that make a value optional, nullable or defaulted. A wrapper this walk
 * does not open hides its names, which are then written `?`.
 */
function fieldNamesOf(schema: z.ZodType, names: Set<string>, seen: Set<z.ZodType>): void {
  if (seen.has(schema)) return;
  seen.add(schema);
  const children: z.ZodType[] = [];
  if (schema instanceof z.ZodObject) {
    const shape: z.core.$ZodShape = schema._zod.def.shape;
    for (const [name, child] of Object.entries(shape)) {
      names.add(name);
      children.push(child as z.ZodType);
    }
  } else if (schema instanceof z.ZodArray) {
    children.push(schema.element as z.ZodType);
  } else if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    children.push(schema.unwrap() as z.ZodType);
  } else if (schema instanceof z.ZodPipe) {
    children.push(schema.in as z.ZodType, schema.out as z.ZodType);
  } else if (schema instanceof z.ZodUnion) {
    children.push(...(schema.options as readonly z.ZodType[]));
  } else if (schema instanceof z.ZodRecord) {
    children.push(schema.valueType as z.ZodType);
  }
  for (const child of children) fieldNamesOf(child, names, seen);
}

/**
 * The field names a finding may write: those of the bundle's schema, of the block library in both modes
 * (P1-04) and of the season's questions (P1-11's form, which the bundle's format takes as it is).
 */
const FIELD_NAMES: ReadonlySet<string> = (() => {
  const names = new Set<string>();
  const seen = new Set<z.ZodType>();
  for (const schema of [
    bundleSchema,
    blocksSchema('draft'),
    blocksSchema('publish'),
    definitionSchema,
  ]) {
    fieldNamesOf(schema, names, seen);
  }
  return names;
})();

const STATE_NAMES: ReadonlySet<string> = new Set(PUBLIC_STATES);

/** A field's name as a finding writes it: a name of the format, or `?` for any other. */
export function fieldStep(name: string): string {
  return FIELD_NAMES.has(name) ? name : '?';
}

/** A key of a map of public states (a season's words) as a finding writes it: the state, or `?`. */
export function stateStep(name: string): string {
  return STATE_NAMES.has(name) ? name : '?';
}

/**
 * A step of a path as it may be written (the lead's ruling 14): an index, a field name of the format, a
 * public state, or a key in the form of an item's key (`ITEM_KEY`, which a block's, a question's and a
 * region's keys are in as well). Any other string came from what the owner typed and is written `?`. The
 * callers write a field's name through `fieldStep` first, so that a name in the form of a key is not
 * taken for a key.
 */
function step(value: string | number): string {
  if (typeof value === 'number') return String(value);
  return FIELD_NAMES.has(value) || STATE_NAMES.has(value) || ITEM_KEY.test(value) ? value : '?';
}

function isSection(value: unknown): value is BundleSection {
  return typeof value === 'string' && (SECTIONS as readonly string[]).includes(value);
}

/** Each string of `steps` written as a field's name, each index as it is. */
function fieldSteps(steps: readonly (string | number)[]): (string | number)[] {
  return steps.map((value) => (typeof value === 'number' ? value : fieldStep(value)));
}

/**
 * Where a path into `bundle.json` points, as a finding names it: the section; the item's key when the item
 * has one in form, or else its index as the first step of the field; the field, a page's blocks named by
 * their keys, a season's costs by their region's key and its words by their state; and a last step `ro` or
 * `es` as the locale. Every other string of the path is a field's name, written through `fieldStep`.
 */
export function locate(
  path: readonly PropertyKey[],
  raw: unknown,
): Pick<Finding, 'section' | 'key' | 'field' | 'locale'> {
  const steps = path.map((value) => (typeof value === 'number' ? value : String(value)));
  const [first, second, ...rest] = steps;
  if (!isSection(first) || typeof second !== 'number') {
    return place('bundle', undefined, fieldSteps(steps));
  }
  const items = isRecord(raw) ? raw[first] : undefined;
  const item: unknown = Array.isArray(items) ? items[second] : undefined;
  const key = isRecord(item) ? item['key'] : undefined;
  const keyed = typeof key === 'string' && ITEM_KEY.test(key) ? key : undefined;

  let head: (string | number)[] = [];
  let tail = rest;
  if (first === 'pages' && tail[0] === 'blocks') {
    // A page's field is its block's key, or the block's index, then the path inside the block.
    const index = tail[1];
    const blocks = isRecord(item) ? item['blocks'] : undefined;
    const block: unknown =
      typeof index === 'number' && Array.isArray(blocks) ? blocks[index] : undefined;
    const blockKey = isRecord(block) ? block['key'] : undefined;
    const name = typeof blockKey === 'string' && BLOCK_KEY.test(blockKey) ? blockKey : index;
    head = name === undefined ? [] : [name];
    tail = tail.slice(2);
  } else if (first === 'seasons' && (tail[0] === 'costs' || tail[0] === 'words')) {
    // A map's key: a region's key, written by `place` when it is in the form of a key, or a state.
    const map = tail[0];
    const mapKey = tail[1];
    head = [
      map,
      ...(mapKey === undefined
        ? []
        : [typeof mapKey === 'string' && map === 'words' ? stateStep(mapKey) : mapKey]),
    ];
    tail = tail.slice(2);
  }
  const written = [...head, ...fieldSteps(tail)];
  return place(first, keyed, keyed === undefined ? [second, ...written] : written);
}

/**
 * A finding's place from its section, its item's key and the steps of its field: each step written as
 * `step` writes it, and a last step `ro` or `es` taken out as the locale.
 */
export function place(
  section: Section,
  key: string | undefined,
  steps: readonly (string | number)[],
): Pick<Finding, 'section' | 'key' | 'field' | 'locale'> {
  const written = steps.map(step);
  const last = written[written.length - 1];
  const located: Pick<Finding, 'section' | 'key' | 'field' | 'locale'> = { section };
  if (key !== undefined) located.key = key;
  if (last === 'ro' || last === 'es') {
    located.locale = last;
    written.pop();
  }
  if (written.length > 0) located.field = written.join('.');
  return located;
}

/**
 * The code of an issue of a Zod schema: a custom issue's own code (its `params.code`, or a message written
 * as a code), `personal_data` for an unknown field named for personal data, otherwise Zod's code.
 */
export function issueCode(issue: z.core.$ZodIssue): string {
  if (issue.code === 'custom') {
    const code: unknown = issue.params?.['code'];
    if (typeof code === 'string') return code;
    return /^[a-z_]{1,40}$/.test(issue.message) ? issue.message : 'custom';
  }
  if (issue.code === 'unrecognized_keys' && issue.keys.some(isPersonalField)) {
    return 'personal_data';
  }
  return issue.code;
}

/** The issues of a failed parse of `bundle.json` as findings, each once. */
function schemaFindings(issues: readonly z.core.$ZodIssue[], raw: unknown): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const finding: Finding = { level: 'error', ...locate(issue.path, raw), code: issueCode(issue) };
    const id = JSON.stringify(finding);
    if (seen.has(id)) continue;
    seen.add(id);
    findings.push(finding);
  }
  return findings;
}

// --- The files a bundle names ----------------------------------------------------------------------------

/** A file named by the bundle, and the path in `bundle.json` that names it. */
export interface NamedFile {
  name: string;
  path: (string | number)[];
}

/**
 * Every file the value names, with its path: each string `file` of an object at any depth (a season's
 * hero, a page's picture, a resource's item), in the order of the value. Each index of the path is kept,
 * and each field's name is written through `fieldStep`, so that a path written into a finding holds no
 * name the owner made up.
 */
export function namedFiles(value: unknown, path: (string | number)[] = []): NamedFile[] {
  if (Array.isArray(value)) {
    return value.flatMap((child: unknown, index) => namedFiles(child, [...path, index]));
  }
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([name, child]): NamedFile[] =>
    name === 'file' && typeof child === 'string'
      ? [{ name: child, path: [...path, name] }]
      : namedFiles(child, [...path, fieldStep(name)]),
  );
}

/** Keys sorted at every depth, so that one value is written one way whatever order its fields came in. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}

/**
 * The digest of an item for the ledger (decision 9): the SHA-256, in hexadecimal, of the item written with
 * its fields sorted, together with the SHA-256 of the bytes of every file it names. A change of a text or
 * of a file's bytes changes it; a change of the order of fields does not. A file the map does not hold is
 * written with an empty digest.
 */
export function digestOf(item: unknown, files: BundleFiles): string {
  const named = [...new Set(namedFiles(item).map((file) => file.name))]
    .sort()
    .map((name) => [name, files.get(name)?.sha256 ?? '']);
  return createHash('sha256')
    .update(JSON.stringify({ item: canonical(item), files: named }))
    .digest('hex');
}

// --- Reading the directory -------------------------------------------------------------------------------

type EntryKind = 'file' | 'link' | 'directory' | 'other';

function kindOf(entry: Dirent): EntryKind {
  if (entry.isSymbolicLink()) return 'link';
  if (entry.isFile()) return 'file';
  if (entry.isDirectory()) return 'directory';
  return 'other';
}

/** The code of an entry that is not a regular file, or of one that is not there. */
function entryCode(kind: EntryKind | undefined): string {
  if (kind === undefined) return 'file_missing';
  if (kind === 'link') return 'link';
  return kind === 'directory' ? 'directory' : 'not_a_file';
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : undefined;
}

/** The code of a failure to open a file that the listing gave as a regular file. */
function openCode(error: unknown): string {
  const code = errorCode(error);
  if (code === 'ELOOP' || code === 'EMLINK') return 'link';
  if (code === 'ENOENT') return 'file_missing';
  return 'unreadable';
}

const NO_FOLLOW = constants.O_RDONLY | constants.O_NOFOLLOW;

/**
 * Reads a regular file of the directory without following a link: its bytes when it holds at most
 * `maxBytes`, or the code of what stopped the read. At most `maxBytes` and one byte are read, whatever the
 * file grows to after its size was read: a byte past the limit is `too_large`.
 */
export async function readRegularFile(
  dir: string,
  name: string,
  maxBytes: number,
): Promise<{ bytes: Buffer } | { code: string }> {
  let handle;
  try {
    handle = await open(join(dir, name), NO_FOLLOW);
  } catch (error) {
    return { code: openCode(error) };
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) return { code: 'not_a_file' };
    if (stats.size > maxBytes) return { code: 'too_large' };
    const chunks: Buffer[] = [];
    let size = 0;
    // `end` counts from 0 and is read: bytes 0 to `maxBytes`, one past the limit.
    for await (const chunk of handle.createReadStream({ autoClose: false, end: maxBytes })) {
      const bytes = chunk as Buffer;
      chunks.push(bytes);
      size += bytes.length;
    }
    if (size > maxBytes) return { code: 'too_large' };
    return { bytes: Buffer.concat(chunks, size) };
  } catch {
    return { code: 'unreadable' };
  } finally {
    await handle.close();
  }
}

/** The first `length` bytes of a regular file of the directory, read without following a link. */
export async function readHead(
  dir: string,
  name: string,
  length: number,
): Promise<{ head: Uint8Array; size: number } | { code: string }> {
  let handle;
  try {
    handle = await open(join(dir, name), NO_FOLLOW);
  } catch (error) {
    return { code: openCode(error) };
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) return { code: 'not_a_file' };
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return { head: buffer.subarray(0, bytesRead), size: stats.size };
  } catch {
    return { code: 'unreadable' };
  } finally {
    await handle.close();
  }
}

/**
 * The size and SHA-256 of a regular file of the directory, read as a stream without following a link. A
 * file larger than `FILE_MAX_BYTES` is `too_large` before a byte of it is read, and at most
 * `FILE_MAX_BYTES` and one byte are read whatever it grows to after its size was read.
 */
async function hashFile(dir: string, name: string): Promise<BundleFile | { code: string }> {
  let handle;
  try {
    handle = await open(join(dir, name), NO_FOLLOW);
  } catch (error) {
    return { code: openCode(error) };
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) return { code: 'not_a_file' };
    if (stats.size > FILE_MAX_BYTES) return { code: 'too_large' };
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false, end: FILE_MAX_BYTES })) {
      const bytes = chunk as Buffer;
      size += bytes.length;
      hash.update(bytes);
    }
    if (size > FILE_MAX_BYTES) return { code: 'too_large' };
    return { size, sha256: hash.digest('hex') };
  } catch {
    return { code: 'unreadable' };
  } finally {
    await handle.close();
  }
}

/** `bundle.json` read and parsed as JSON, or the finding that stops the read. */
async function readWords(
  dir: string,
  entries: ReadonlyMap<string, EntryKind>,
): Promise<{ raw: unknown } | { finding: Finding }> {
  const where = { level: 'error', section: 'bundle', field: BUNDLE_FILE } as const;
  const kind = entries.get(BUNDLE_FILE);
  if (kind !== 'file') return { finding: { ...where, code: entryCode(kind) } };
  const read = await readRegularFile(dir, BUNDLE_FILE, BUNDLE_MAX_BYTES);
  if ('code' in read) return { finding: { ...where, code: read.code } };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(read.bytes);
  } catch {
    return { finding: { ...where, code: 'encoding' } };
  }
  // An editor may write a byte order mark first; JSON has none.
  if (text.startsWith('﻿')) text = text.slice(1);
  try {
    return { raw: JSON.parse(text) as unknown };
  } catch {
    return { finding: { ...where, code: 'json' } };
  }
}

/**
 * Reads a bundle's directory: `bundle.json` against `bundleSchema`, and every file it names, which must be
 * a regular file directly in the directory. Refused: a directory that cannot be listed, a link, a
 * subdirectory or another kind of entry in it (named or not), a name out of `FILE_NAME`'s form, a file
 * named and absent, a file named over `FILE_MAX_BYTES`, more than `FILES_MAX` files named, `bundle.json`
 * over `BUNDLE_MAX_BYTES` or not JSON in UTF-8. A regular file the bundle does not name is left alone.
 */
export async function readBundle(
  dir: string,
): Promise<{ bundle: Bundle; files: BundleFiles } | { findings: Finding[] }> {
  let dirents: Dirent[];
  try {
    if (!(await stat(dir)).isDirectory()) {
      return { findings: [{ level: 'error', section: 'bundle', code: 'not_a_directory' }] };
    }
    dirents = await readdir(dir, { withFileTypes: true });
  } catch {
    return { findings: [{ level: 'error', section: 'bundle', code: 'not_a_directory' }] };
  }
  const entries = new Map(dirents.map((entry) => [entry.name, kindOf(entry)] as const));

  const words = await readWords(dir, entries);
  if ('finding' in words) return { findings: [words.finding] };
  const { raw } = words;

  const findings: Finding[] = [];
  const parsed = bundleSchema.safeParse(raw);
  if (!parsed.success) findings.push(...schemaFindings(parsed.error.issues, raw));

  // The files named, read from the words as written, so a file is checked even when a field beside it
  // failed. A name out of form is the schema's finding and is not looked for.
  const named = namedFiles(raw).filter((file) => FILE_NAME.test(file.name));
  const names = new Set(named.map((file) => file.name));
  if (names.size > FILES_MAX) {
    findings.push({ level: 'error', section: 'bundle', code: 'too_many_files' });
    return { findings };
  }

  const files = new Map<string, BundleFile>();
  const refused = new Map<string, string>();
  for (const name of names) {
    const kind = entries.get(name);
    if (kind !== 'file') {
      refused.set(name, entryCode(kind));
      continue;
    }
    const hashed = await hashFile(dir, name);
    if ('code' in hashed) refused.set(name, hashed.code);
    else files.set(name, hashed);
  }
  for (const file of named) {
    const code = refused.get(file.name);
    if (code !== undefined) findings.push({ level: 'error', ...locate(file.path, raw), code });
  }

  // An entry that is no regular file is refused whether the bundle names it or not; one it names was
  // reported above where it is named, and is not reported a second time.
  for (const [name, kind] of entries) {
    if (kind === 'file' || names.has(name) || name === BUNDLE_FILE) continue;
    findings.push({ level: 'error', section: 'bundle', code: entryCode(kind) });
  }

  if (findings.length > 0 || !parsed.success) return { findings };
  return { bundle: parsed.data, files };
}
