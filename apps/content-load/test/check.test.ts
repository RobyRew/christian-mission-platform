// Acceptance tests 6 and 7 of P1-15: `checkBundle`, and the `check` command's exit code and lines, over the
// two invented fixtures. What each finding should be is read from the fixtures themselves: a translated text
// is an object of `en` and optional `ro` and `es`, and the first fixture leaves some of those out. Besides
// the first fixture's own faults, errors are planted one at a time on the complete fixture, so each is shown
// to come from the fault it plants. The fixtures' files are generated at test time by test/support/bundle.ts
// (decision 5). The first fixture holds the planted word in its texts, its file names, map keys out of form
// and a field name inside a block, and no line of `check` holds it (the lead's ruling 14).

import { spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isRedirectTarget } from '@platform/core/redirects';
import { afterEach, describe, expect, test } from 'vitest';

import { readBundle } from '../src/bundle.ts';
import { checkBundle } from '../src/check.ts';
import { type Finding, formatFinding } from '../src/finding.ts';
import {
  namedFiles,
  PLANTED_WORD,
  png,
  PNG_NAMED_AS_PDF,
  readFixture,
  writeBundle as writeFixture,
} from './support/bundle.ts';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;
type Path = (string | number)[];
type Bundle = Parameters<typeof checkBundle>[0]['bundle'];
type Files = Parameters<typeof checkBundle>[0]['files'];
type Locale = 'ro' | 'es';

const MAIN = join(import.meta.dirname, '..', 'src', 'main.ts');
const ALL: readonly ('en' | 'ro' | 'es')[] = ['en', 'ro', 'es'];
const TRANSLATED_FIELDS = new Set(['en', 'ro', 'es']);
/** Starting Node on the tool's sources takes a moment; the tests that do so allow for it. */
const COMMAND_TIMEOUT = 60_000;

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function incompleteFixture(): JsonObject {
  return readFixture('first');
}

function completeFixture(): JsonObject {
  return readFixture('complete');
}

/** Every path whose value passes `match`, depth first, in the order of the document. */
function pathsWhere(
  value: Json,
  match: (value: Json, path: Path) => boolean,
  path: Path = [],
): Path[] {
  const here = match(value, path) ? [path] : [];
  if (Array.isArray(value)) {
    return [...here, ...value.flatMap((item, index) => pathsWhere(item, match, [...path, index]))];
  }
  if (isObject(value)) {
    return [
      ...here,
      ...Object.entries(value).flatMap(([name, item]) => pathsWhere(item, match, [...path, name])),
    ];
  }
  return here;
}

function at(value: Json, path: readonly (string | number)[]): Json {
  let current: Json = value;
  for (const step of path) {
    if (Array.isArray(current) && typeof step === 'number') current = current[step] ?? null;
    else if (isObject(current) && typeof step === 'string') current = current[step] ?? null;
    else return null;
  }
  return current;
}

function isTranslated(value: Json): value is JsonObject {
  return (
    isObject(value) &&
    typeof value['en'] === 'string' &&
    Object.keys(value).every((name) => TRANSLATED_FIELDS.has(name))
  );
}

function translatedPaths(bundle: Json): Path[] {
  return pathsWhere(bundle, (value) => isTranslated(value));
}

/** Writes the bundle and every file it names, as the support generates them, into a new directory. */
function writeBundle(bundle: JsonObject): string {
  const written = writeFixture({ bundle });
  made.push(written.dir);
  return written.dir;
}

async function read(dir: string): Promise<{ bundle: Bundle; files: Files }> {
  const result = await readBundle(dir);
  if (!('bundle' in result)) {
    throw new Error(
      `readBundle refused the fixture: ${result.findings.map(formatFinding).join('; ')}`,
    );
  }
  return result;
}

async function check(
  dir: string,
  languages: readonly ('en' | 'ro' | 'es')[] = ALL,
  bundle?: Bundle,
): Promise<Finding[]> {
  const read_ = await read(dir);
  return checkBundle({ bundle: bundle ?? read_.bundle, files: read_.files, dir, languages });
}

/** The item a path leads into: its section (the path's first step) and the `key` of the item. */
function itemOf(bundle: Json, path: Path): { section: string; key: string } {
  const [section, index] = path;
  const item = at(bundle, [section ?? '', index ?? -1]);
  const key = isObject(item) ? item['key'] : undefined;
  if (typeof section !== 'string' || typeof key !== 'string') {
    throw new Error(`no keyed item at ${path.join('.')}`);
  }
  return { section, key };
}

/** The name of the field a translated text sits in: the last field name of its path. */
function fieldName(path: Path): string {
  const name = path.findLast((step): step is string => typeof step === 'string');
  if (name === undefined) throw new Error('a translated text with no field name');
  return name;
}

interface Expected {
  section: string;
  key: string;
  locale: Locale;
  field: string;
}

/** The `missing` and `same` findings a bundle should give, read from its translated texts. */
function expectedFindings(
  bundle: JsonObject,
  locales: readonly Locale[],
): Record<'missing' | 'same', Expected[]> {
  const missing: Expected[] = [];
  const same: Expected[] = [];
  for (const path of translatedPaths(bundle)) {
    const text = at(bundle, path);
    if (!isObject(text)) continue;
    for (const locale of locales) {
      const entry = { ...itemOf(bundle, path), locale, field: fieldName(path) };
      if (text[locale] === undefined) missing.push(entry);
      else if (text[locale] === text['en']) same.push(entry);
    }
  }
  return { missing, same };
}

/** Each expected entry matched by a distinct finding of that level, and no finding of that level left over. */
function expectMatches(
  findings: readonly Finding[],
  level: 'missing' | 'same',
  expected: readonly Expected[],
): void {
  const left = findings.filter((finding) => finding.level === level);
  for (const entry of expected) {
    const index = left.findIndex(
      (finding) =>
        finding.section === entry.section &&
        finding.key === entry.key &&
        finding.locale === entry.locale &&
        typeof finding.field === 'string' &&
        finding.field.includes(entry.field),
    );
    expect(
      index,
      `${level} ${entry.section} ${entry.key} ${entry.field} ${entry.locale}`,
    ).toBeGreaterThanOrEqual(0);
    left.splice(index, 1);
  }
  expect(left, `${level} findings beyond the fixture's texts`).toEqual([]);
}

/** Every text of every translated object of the bundle. */
function texts(bundle: JsonObject): string[] {
  return translatedPaths(bundle).flatMap((path) => {
    const text = at(bundle, path);
    return isObject(text)
      ? Object.values(text).filter((v): v is string => typeof v === 'string')
      : [];
  });
}

/**
 * No line holds a value of the bundle: not the word planted in every text (in any case), and not any text
 * of eight characters or more. The fixture's planting is checked first, so the test cannot pass on a
 * fixture that planted nothing.
 */
function expectNoValue(lines: readonly string[], bundle: JsonObject): void {
  const all = texts(bundle);
  expect(all.length).toBeGreaterThan(0);
  for (const text of all) expect(text, 'every text holds the planted word').toContain(PLANTED_WORD);
  const planted = PLANTED_WORD.toLowerCase();
  const long = texts(bundle).filter((text) => text.length >= 8);
  for (const line of lines) {
    expect(line.toLowerCase()).not.toContain(planted);
    for (const text of long) expect(line).not.toContain(text);
  }
}

interface Outcome {
  code: number | null;
  lines: string[];
  errors: string[];
}

/** Whether `name` holds the planted word, in any case. */
function holdsWord(name: string): boolean {
  return name.toLowerCase().includes(PLANTED_WORD.toLowerCase());
}

/** The names of the fields of every object inside the pages' blocks, at any depth. */
function blockFieldNames(bundle: JsonObject): string[] {
  const names: string[] = [];
  const walk = (value: Json): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!isObject(value)) return;
    for (const [name, item] of Object.entries(value)) {
      names.push(name);
      walk(item);
    }
  };
  const pages = Array.isArray(bundle['pages']) ? bundle['pages'].filter(isObject) : [];
  for (const page of pages) walk(page['blocks'] ?? null);
  return names;
}

/** The keys of the seasons' maps of costs and of words. */
function mapKeys(bundle: JsonObject): string[] {
  const seasons = Array.isArray(bundle['seasons']) ? bundle['seasons'].filter(isObject) : [];
  return seasons.flatMap((season) =>
    ['costs', 'words'].flatMap((map) => {
      const value = season[map];
      return isObject(value) ? Object.keys(value) : [];
    }),
  );
}

/**
 * The first fixture plants the word where an owner types a name and not a text: in a file's name, in a
 * key of a season's map out of the key's form, and in a field's name inside a block.
 */
function expectPlantedInNames(bundle: JsonObject): void {
  expect(namedFiles(bundle).some(holdsWord), 'a file name holds the planted word').toBe(true);
  expect(
    mapKeys(bundle).filter(holdsWord).length,
    'a cost and a words key hold the planted word',
  ).toBeGreaterThanOrEqual(2);
  expect(
    blockFieldNames(bundle).some(holdsWord),
    'a field name inside a block holds the planted word',
  ).toBe(true);
}

/** Runs `node src/main.ts check <dir> …` with no setting of a database, as the owner runs it on his machine. */
function runCheck(args: readonly string[]): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, 'check', ...args], {
      cwd: join(import.meta.dirname, '..'),
      env: { PATH: process.env['PATH'] ?? '', HOME: tmpdir() },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      const split = (text: string): string[] => text.split('\n').filter((line) => line !== '');
      resolve({ code, lines: split(out), errors: split(err) });
    });
  });
}

/** The first translated text of a section's items, as a path into the bundle. */
function firstTranslatedIn(bundle: Json, section: string): Path {
  const path = translatedPaths(bundle).find((candidate) => candidate[0] === section);
  if (path === undefined) throw new Error(`no translated text in ${section}`);
  return path;
}

function asJson(bundle: Bundle): JsonObject {
  const copy = structuredClone(bundle) as unknown as Json;
  if (!isObject(copy)) throw new Error('the bundle is not an object');
  return copy;
}

function asBundle(json: JsonObject): Bundle {
  return json as unknown as Bundle;
}

describe('6. checkBundle on the first invented bundle', () => {
  test('6. lists an error for each fault the first bundle plants, by section and key', async () => {
    const bundle = incompleteFixture();
    const items = (name: string): JsonObject[] =>
      Array.isArray(bundle[name]) ? bundle[name].filter(isObject) : [];
    const seasonKeys = new Set(items('seasons').map((season) => season['key']));
    const keyWhere = (name: string, match: (item: JsonObject) => boolean): Json | undefined =>
      items(name).find(match)?.['key'];
    // The resource whose file is a PNG under a PDF's name, the resource tagged with a season the bundle
    // lacks, and the redirect whose target fails.
    const pngAsPdf = keyWhere('resources', (item) => namedFiles(item).includes(PNG_NAMED_AS_PDF));
    const strayTag = keyWhere(
      'resources',
      (item) =>
        Array.isArray(item['seasons']) && item['seasons'].some((slug) => !seasonKeys.has(slug)),
    );
    const badTarget = keyWhere('redirects', (item) => !isRedirectTarget(item['to']));
    expect([typeof pngAsPdf, typeof strayTag, typeof badTarget]).toEqual([
      'string',
      'string',
      'string',
    ]);

    const findings = await check(writeBundle(bundle));
    const errors = findings.filter((finding) => finding.level === 'error');

    expect(errors).toContainEqual(expect.objectContaining({ section: 'resources', key: pngAsPdf }));
    expect(errors).toContainEqual(expect.objectContaining({ section: 'resources', key: strayTag }));
    expect(errors).toContainEqual(
      expect.objectContaining({ section: 'redirects', key: badTarget }),
    );
    // The block that publish mode refuses.
    expect(errors.some((finding) => finding.section === 'pages')).toBe(true);
    for (const error of errors) expect(typeof error.key).toBe('string');
  });

  test('6. lists missing for exactly the Romanian and Spanish texts it leaves out', async () => {
    const bundle = incompleteFixture();
    const expected = expectedFindings(bundle, ['ro', 'es']);
    expect(expected.missing.length, 'the first fixture leaves texts out').toBeGreaterThan(0);
    expect(expected.missing.some((entry) => entry.locale === 'ro')).toBe(true);
    expect(expected.missing.some((entry) => entry.locale === 'es')).toBe(true);

    const findings = await check(writeBundle(bundle));

    expectMatches(findings, 'missing', expected.missing);
  });

  test('6. lists same for exactly its texts equal to English', async () => {
    const bundle = incompleteFixture();
    const findings = await check(writeBundle(bundle));

    expectMatches(findings, 'same', expectedFindings(bundle, ['ro', 'es']).same);
  });

  test('6. no finding holds a value of the bundle', async () => {
    const bundle = incompleteFixture();
    expectPlantedInNames(bundle);
    const findings = await check(writeBundle(bundle));

    expect(findings.length).toBeGreaterThan(0);
    expectNoValue(
      findings.map((finding) => formatFinding(finding)),
      bundle,
    );
    for (const finding of findings)
      expect(finding.locale === undefined || ['ro', 'es'].includes(finding.locale)).toBe(true);
  });

  test('6. no finding holds a value of the bundle: a part out of form is written ?', () => {
    // The last guard of a line: whatever a caller puts in a finding, a part holding a space, an equals
    // sign, a line break or more than 300 characters is written `?`, so the line keeps its shape.
    const line = formatFinding({
      level: 'error',
      section: 'pages',
      key: 'Zorvex home',
      field: 'blocks.0.title=Zorvex',
      code: 'bad\ncode',
    });
    expect(line).toBe('error pages key=? field=? code=?');
    expect(formatFinding({ level: 'error', section: 'pages', key: 'a'.repeat(301) })).toBe(
      'error pages key=?',
    );
    expect(
      formatFinding({ level: 'error', section: 'pages', key: 'home', field: 'b1.picture.file' }),
    ).toBe('error pages key=home field=b1.picture.file');
  });
});

describe('6. checkBundle on the second invented bundle', () => {
  test('6. lists nothing', async () => {
    expect(await check(writeBundle(completeFixture()))).toEqual([]);
  });

  test('6. lists same, a warning, for a Romanian text planted equal to English', async () => {
    const bundle = completeFixture();
    const path = firstTranslatedIn(bundle, 'pages');
    const text = at(bundle, path);
    if (!isObject(text)) throw new Error('no text');
    text['ro'] = text['en'] ?? '';

    const findings = await check(writeBundle(bundle));

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ level: 'same', locale: 'ro', ...itemOf(bundle, path) });
  });

  test('6. lists missing for a Spanish text taken out', async () => {
    const bundle = completeFixture();
    const path = firstTranslatedIn(bundle, 'seasons');
    const text = at(bundle, path);
    if (!isObject(text)) throw new Error('no text');
    delete text['es'];

    const findings = await check(writeBundle(bundle));

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ level: 'missing', locale: 'es', ...itemOf(bundle, path) });
    expect(findings[0]?.field).toContain(fieldName(path));
  });

  test('6. lists an error for a PNG named as a PDF', async () => {
    const bundle = completeFixture();
    const paths = pathsWhere(
      bundle,
      (value, path) =>
        path.at(-1) === 'file' && typeof value === 'string' && value.toLowerCase().endsWith('.pdf'),
    );
    const [path] = paths;
    expect(path, 'the fixture names a PDF').toBeDefined();
    if (path === undefined) return;
    const name = at(bundle, path);
    if (typeof name !== 'string') throw new Error('no file name');
    const dir = writeBundle(bundle);
    writeFileSync(join(dir, name), png(name));

    const findings = await check(dir);

    const errors = findings.filter((finding) => finding.level === 'error');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors).toContainEqual(expect.objectContaining(itemOf(bundle, path)));
    expect(findings.every((finding) => finding.level === 'error')).toBe(true);
  });

  test('6. lists an error for a block that publish mode refuses', async () => {
    const dir = writeBundle(completeFixture());
    const json = asJson((await read(dir)).bundle);
    const blockPath = pathsWhere(
      json,
      (value, path) => path[0] === 'pages' && path.at(-2) === 'blocks' && isObject(value),
    )[0];
    if (blockPath === undefined) throw new Error('the fixture has no block');
    const block = at(json, blockPath);
    if (!isObject(block) || typeof block['key'] !== 'string')
      throw new Error('a block with no key');
    const textPath = translatedPaths(block)[0];
    if (textPath === undefined) throw new Error('a block with no text');
    const text = at(block, textPath);
    if (!isObject(text)) throw new Error('no text');
    // Publish mode refuses a blank English text, which a draft may keep.
    text['en'] = '';

    const findings = await check(dir, ALL, asBundle(json));

    const errors = findings.filter((finding) => finding.level === 'error');
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors) {
      expect(error).toMatchObject(itemOf(json, blockPath));
      expect(error.field).toContain(block['key']);
    }
  });

  test('6. lists an error for a resource whose season is not in the bundle', async () => {
    const dir = writeBundle(completeFixture());
    const json = asJson((await read(dir)).bundle);
    const seasonKeys = new Set(
      (Array.isArray(json['seasons']) ? json['seasons'] : [])
        .filter(isObject)
        .map((season) => season['key'])
        .filter((key): key is string => typeof key === 'string'),
    );
    expect(seasonKeys.has('mission-1999')).toBe(false);
    // The field of a resource that lists season slugs: an array of strings, each a season of the bundle.
    const tagPath = pathsWhere(
      json,
      (value, path) =>
        path[0] === 'resources' &&
        path.length === 3 &&
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((slug) => typeof slug === 'string' && seasonKeys.has(slug)),
    )[0];
    if (tagPath === undefined) throw new Error('no resource of the fixture names a season');
    const resource = at(json, tagPath.slice(0, 2));
    const field = tagPath[2];
    if (!isObject(resource) || typeof field !== 'string') throw new Error('no resource');
    resource[field] = ['mission-1999'];

    const findings = await check(dir, ALL, asBundle(json));

    expect(findings.length).toBeGreaterThan(0);
    for (const finding of findings) {
      expect(finding).toMatchObject({ level: 'error', ...itemOf(json, tagPath) });
    }
  });

  test('6. lists format for a from holding a backslash, which a browser reads as a slash', async () => {
    const dir = writeBundle(completeFixture());
    const json = asJson((await read(dir)).bundle);
    const redirects = Array.isArray(json['redirects']) ? json['redirects'].filter(isObject) : [];
    const [redirect] = redirects;
    if (redirect === undefined) throw new Error('the fixture has no redirect');
    redirect['from'] = '/example\\zorvex-camp/';

    const findings = await check(dir, ALL, asBundle(json));

    expect(findings).toEqual([
      { level: 'error', section: 'redirects', key: redirect['key'], field: 'from', code: 'format' },
    ]);
  });

  test('6. lists an error for a redirect whose target fails', async () => {
    const dir = writeBundle(completeFixture());
    const json = asJson((await read(dir)).bundle);
    const redirects = Array.isArray(json['redirects']) ? json['redirects'].filter(isObject) : [];
    const [redirect] = redirects;
    if (redirect === undefined) throw new Error('the fixture has no redirect');
    expect(typeof redirect['to']).toBe('string');
    redirect['to'] = '//example.org/elsewhere';

    const findings = await check(dir, ALL, asBundle(json));

    expect(findings.length).toBeGreaterThan(0);
    for (const finding of findings) {
      expect(finding).toMatchObject({ level: 'error', section: 'redirects', key: redirect['key'] });
    }
  });
});

/** A text longer than every limit of a translated text the bundle holds. */
const TOO_LONG = `${PLANTED_WORD} ${'x'.repeat(400)}`;

function itemIn(bundle: JsonObject, section: string, key: string): JsonObject {
  const items = Array.isArray(bundle[section]) ? bundle[section].filter(isObject) : [];
  const item = items.find((candidate) => candidate['key'] === key);
  if (item === undefined) throw new Error(`no item ${key} in ${section}`);
  return item;
}

function objectAt(value: Json, path: readonly (string | number)[]): JsonObject {
  const found = at(value, path);
  if (!isObject(found)) throw new Error(`no object at ${path.join('.')}`);
  return found;
}

describe('6. checkBundle applies the rules of the packages that own the tables', () => {
  // One fault planted on the complete fixture per case, and the exact findings it gives: the rules of a
  // region, a cost, a state's words, a hero and a season's identity are packages/season's
  // (`@platform/season/input`), those of a contact route packages/contact's (`@platform/contact/routes`).
  const cases: readonly [string, (bundle: JsonObject) => void, Finding[]][] = [
    [
      'a region key out of the form of a region',
      (bundle) => {
        const regions = Array.isArray(bundle['regions']) ? bundle['regions'] : [];
        bundle['regions'] = [
          ...regions,
          {
            key: '9north',
            name: {
              en: `${PLANTED_WORD} north`,
              ro: `${PLANTED_WORD} nord`,
              es: `${PLANTED_WORD} norte`,
            },
            position: 12,
            countries: [],
          },
        ];
      },
      [{ level: 'error', section: 'regions', key: '9north', field: 'key', code: 'format' }],
    ],
    [
      'a region position past 999',
      (bundle) => {
        itemIn(bundle, 'regions', 'zone-east')['position'] = 1000;
      },
      [
        {
          level: 'error',
          section: 'regions',
          key: 'zone-east',
          field: 'position',
          code: 'too_big',
        },
      ],
    ],
    [
      'a country that is none',
      (bundle) => {
        itemIn(bundle, 'regions', 'zone-east')['countries'] = ['XX'];
      },
      [
        {
          level: 'error',
          section: 'regions',
          key: 'zone-east',
          field: 'countries.0',
          code: 'unknown',
        },
      ],
    ],
    [
      'a country named twice',
      (bundle) => {
        itemIn(bundle, 'regions', 'zone-east')['countries'] = ['UA', 'UA'];
      },
      [
        {
          level: 'error',
          section: 'regions',
          key: 'zone-east',
          field: 'countries.1',
          code: 'repeated',
        },
      ],
    ],
    [
      'a season time zone that is none',
      (bundle) => {
        itemIn(bundle, 'seasons', 'mission-2027')['timeZone'] = 'Example/Nowhere';
      },
      [
        {
          level: 'error',
          section: 'seasons',
          key: 'mission-2027',
          field: 'timeZone',
          code: 'unknown',
        },
      ],
    ],
    [
      'a cost in a currency that is none',
      (bundle) => {
        const season = itemIn(bundle, 'seasons', 'mission-2027');
        objectAt(season, ['costs', 'zone-east'])['currency'] = 'ZZZ';
      },
      [
        {
          level: 'error',
          section: 'seasons',
          key: 'mission-2027',
          field: 'costs.zone-east.currency',
          code: 'invalid',
        },
      ],
    ],
    [
      "a cost's note too long",
      (bundle) => {
        const season = itemIn(bundle, 'seasons', 'mission-2027');
        objectAt(season, ['costs', 'zone-east', 'note'])['en'] = TOO_LONG;
      },
      [
        {
          level: 'error',
          section: 'seasons',
          key: 'mission-2027',
          field: 'costs.zone-east.note.en',
          code: 'too_long',
        },
      ],
    ],
    [
      "a state's headline too long",
      (bundle) => {
        const season = itemIn(bundle, 'seasons', 'mission-2027');
        objectAt(season, ['words', 'announced', 'headline'])['en'] = TOO_LONG;
      },
      [
        {
          level: 'error',
          section: 'seasons',
          key: 'mission-2027',
          field: 'words.announced.headline.en',
          code: 'too_long',
        },
      ],
    ],
    [
      "a hero's alternative text too long",
      (bundle) => {
        const season = itemIn(bundle, 'seasons', 'mission-2027');
        objectAt(season, ['hero', 'alt'])['en'] = TOO_LONG;
      },
      [
        {
          level: 'error',
          section: 'seasons',
          key: 'mission-2027',
          field: 'hero.alt.en',
          code: 'too_long',
        },
      ],
    ],
    [
      'a route key out of the form of a route',
      (bundle) => {
        itemIn(bundle, 'contactRoutes', 'missions')['key'] = 'missions-1';
      },
      [
        {
          level: 'error',
          section: 'contactRoutes',
          key: 'missions-1',
          field: 'key',
          code: 'format',
        },
      ],
    ],
    [
      'the route location, which is never listed',
      (bundle) => {
        itemIn(bundle, 'contactRoutes', 'missions')['key'] = 'location';
      },
      [{ level: 'error', section: 'contactRoutes', key: 'location', field: 'key', code: 'listed' }],
    ],
    [
      "a route's label too long",
      (bundle) => {
        objectAt(itemIn(bundle, 'contactRoutes', 'missions'), ['label'])['en'] = TOO_LONG;
      },
      [
        {
          level: 'error',
          section: 'contactRoutes',
          key: 'missions',
          field: 'label',
          code: 'label',
        },
      ],
    ],
    [
      "a route's role out of the form of a role",
      (bundle) => {
        itemIn(bundle, 'contactRoutes', 'missions')['role'] = 'Director';
      },
      [
        {
          level: 'error',
          section: 'contactRoutes',
          key: 'missions',
          field: 'role',
          code: 'format',
        },
      ],
    ],
    [
      "a route's position past 99",
      (bundle) => {
        itemIn(bundle, 'contactRoutes', 'missions')['position'] = 100;
      },
      [
        {
          level: 'error',
          section: 'contactRoutes',
          key: 'missions',
          field: 'position',
          code: 'invalid',
        },
      ],
    ],
  ];

  for (const [name, change, expected] of cases) {
    test(`6. refuses ${name}`, async () => {
      const bundle = completeFixture();
      change(bundle);

      expect(await check(writeBundle(bundle))).toEqual(expected);
    });
  }
});

describe('6. the check command', () => {
  test(
    '6. on the first bundle writes one line per finding, holds no value, and exits 1',
    async () => {
      const bundle = incompleteFixture();
      expectPlantedInNames(bundle);
      const dir = writeBundle(bundle);
      const findings = await check(dir);

      const outcome = await runCheck([dir]);

      expect(outcome.code).toBe(1);
      expect(outcome.lines.length).toBeGreaterThan(0);
      expect(outcome.lines).toEqual(findings.map((finding) => formatFinding(finding)));
      expectNoValue([...outcome.lines, ...outcome.errors], bundle);
    },
    COMMAND_TIMEOUT,
  );

  test(
    '6. on the second bundle writes nothing and exits 0',
    async () => {
      const outcome = await runCheck([writeBundle(completeFixture())]);

      expect(outcome).toEqual({ code: 0, lines: [], errors: [] });
    },
    COMMAND_TIMEOUT,
  );

  test(
    '6. a text equal to English is a warning: one line, and exit 0',
    async () => {
      const bundle = completeFixture();
      const path = firstTranslatedIn(bundle, 'pages');
      const text = at(bundle, path);
      if (!isObject(text)) throw new Error('no text');
      text['es'] = text['en'] ?? '';
      const dir = writeBundle(bundle);

      const outcome = await runCheck([dir]);

      expect(outcome.code).toBe(0);
      expect(outcome.lines).toEqual((await check(dir)).map((finding) => formatFinding(finding)));
      expect(outcome.lines).toHaveLength(1);
      expectNoValue(outcome.lines, bundle);
    },
    COMMAND_TIMEOUT,
  );

  test(
    '6. a bundle that cannot be read exits 2',
    async () => {
      const bundle = completeFixture();
      const [name] = namedFiles(bundle);
      if (name === undefined) throw new Error('the fixture names no file');
      const dir = writeBundle(bundle);
      rmSync(join(dir, name));

      const outcome = await runCheck([dir]);

      expect(outcome.code).toBe(2);
      expectNoValue([...outcome.lines, ...outcome.errors], bundle);
    },
    COMMAND_TIMEOUT,
  );

  test(
    '6. on a bundle refused for names the owner made up, exits 2 and writes none of them',
    async () => {
      const bundle = incompleteFixture();
      const pages = Array.isArray(bundle['pages']) ? bundle['pages'].filter(isObject) : [];
      const block = pages
        .flatMap((page) => (Array.isArray(page['blocks']) ? page['blocks'] : []))
        .find(isObject);
      if (block === undefined) throw new Error('the fixture has no block');
      // A picture of the media library under a field the block library does not know, and a file named
      // out of form under another: both refused by readBundle where they are written.
      block[`${PLANTED_WORD.toLowerCase()}picture`] = {
        asset: '00000000-0000-4000-8000-000000000001',
      };
      block[`${PLANTED_WORD.toLowerCase()}poster`] = { file: `${PLANTED_WORD} poster.png` };
      const dir = writeBundle(bundle);
      const refused = await readBundle(dir);
      expect('findings' in refused && refused.findings.map((finding) => finding.code)).toEqual([
        'asset',
        'file_name',
      ]);

      const outcome = await runCheck([dir]);

      expect(outcome.code).toBe(2);
      expect(outcome.lines.length).toBe(2);
      expectNoValue([...outcome.lines, ...outcome.errors], bundle);
    },
    COMMAND_TIMEOUT,
  );

  test(
    '6. a directory that does not exist exits 2',
    async () => {
      const outcome = await runCheck([join(tmpdir(), 'content-load-no-such-bundle-3f9a')]);

      expect(outcome.code).toBe(2);
    },
    COMMAND_TIMEOUT,
  );
});

describe('7. --languages en,ro', () => {
  test('7. checkBundle with en and ro reports no Spanish, and the Romanian still', async () => {
    const bundle = incompleteFixture();
    const dir = writeBundle(bundle);
    const expected = expectedFindings(bundle, ['ro']);
    expect(expected.missing.length).toBeGreaterThan(0);

    const findings = await check(dir, ['en', 'ro']);

    expect(findings.filter((finding) => finding.locale === 'es')).toEqual([]);
    expectMatches(findings, 'missing', expected.missing);
    expectMatches(findings, 'same', expected.same);
  });

  test(
    '7. check --languages en,ro writes no Spanish line and exits 1 for the Romanian left out',
    async () => {
      const bundle = incompleteFixture();
      const dir = writeBundle(bundle);
      const romanian = await check(dir, ['en', 'ro']);
      const all = await check(dir);
      const spanishLines = all
        .filter((finding) => finding.locale === 'es')
        .map((finding) => formatFinding(finding));
      expect(spanishLines.length).toBeGreaterThan(0);

      const outcome = await runCheck([dir, '--languages', 'en,ro']);

      expect(outcome.code).toBe(1);
      expect(outcome.lines).toEqual(romanian.map((finding) => formatFinding(finding)));
      for (const line of spanishLines) expect(outcome.lines).not.toContain(line);
    },
    COMMAND_TIMEOUT,
  );

  test(
    '7. on a bundle complete in Romanian and missing only Spanish, check --languages en,ro exits 0',
    async () => {
      const bundle = completeFixture();
      for (const path of translatedPaths(bundle)) {
        const text = at(bundle, path);
        if (isObject(text)) delete text['es'];
      }
      const dir = writeBundle(bundle);
      expect((await check(dir)).some((finding) => finding.locale === 'es')).toBe(true);

      const outcome = await runCheck([dir, '--languages', 'en,ro']);

      expect(outcome).toEqual({ code: 0, lines: [], errors: [] });
    },
    COMMAND_TIMEOUT,
  );
});
