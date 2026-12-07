// Acceptance test 5 of P1-15: `bundleSchema` and `readBundle` refuse what decisions 5 and 6 keep out of a
// bundle, each with its code (the lead's ruling 15). Each case starts from the complete invented fixture,
// which `readBundle` takes (the positive control), changes one thing, and expects a refusal of the code
// named. The fixture's files are generated at test time by test/support/bundle.ts, so no file of the
// organisation enters the repository (decision 5). The word the tests plant stands in the file names, map
// keys and field names a case writes, and no line of a refusal may hold it (the lead's ruling 14).

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import type * as FsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PAGE_KEYS } from '@platform/content/blocks';
import { KINDS } from '@platform/media/kinds';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  BUNDLE_MAX_BYTES,
  bundleSchema,
  FILE_NAME,
  PERSONAL_FIELDS,
  readBundle,
} from '../src/bundle.ts';
import { type Finding, formatFinding } from '../src/finding.ts';
import {
  namedFiles,
  PLANTED_WORD,
  pdf,
  readFixture,
  writeBundle as writeFixture,
} from './support/bundle.ts';

// `open` passes through to Node's own unless a test gives it another implementation for one call.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();
  return { ...actual, open: vi.fn(actual.open) };
});

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

/** The largest of P-72's limits: no file a bundle names may hold more bytes. */
const LARGEST_FILE = Math.max(...Object.values(KINDS).map((kind) => kind.maxBytes));

/**
 * The names of fields that carry a person, written as an owner might spell them; `bundle.ts` compares them
 * in lower case. The list is written out here so that a case per name fails if the module's list loses it.
 */
const PERSONAL_NAMES = [
  'person',
  'persons',
  'personId',
  'email',
  'emails',
  'emailAddress',
  'e-mail',
  'mail',
  'phone',
  'phones',
  'telephone',
  'mobile',
  'account',
  'accounts',
  'accountId',
  'assignment',
  'assignments',
  'roleAssignment',
  'roleAssignments',
  'contactPerson',
  'addressedPerson',
  'application',
  'applications',
  'testimonial',
  'testimonials',
  'password',
  'birthDate',
  'dateOfBirth',
] as const;

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function completeFixture(): JsonObject {
  return readFixture('complete');
}

/** Every path to a field named `file` whose value is a string. */
function fileFields(value: Json, path: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(value))
    return value.flatMap((item, index) => fileFields(item, [...path, index]));
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([name, item]) =>
    name === 'file' && typeof item === 'string'
      ? [[...path, name]]
      : fileFields(item, [...path, name]),
  );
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

/**
 * Writes the complete fixture with its generated files, then `bundle.json` with the words given: a name
 * out of form is then never used as a path to write to, and every file of the complete fixture is there.
 */
function writeBundle(bundle: JsonObject): string {
  const written = writeFixture({ fixture: 'complete' });
  made.push(written.dir);
  writeFileSync(join(written.dir, 'bundle.json'), JSON.stringify(bundle, null, 2));
  return written.dir;
}

function section(bundle: JsonObject, name: string): JsonObject[] {
  const items = bundle[name];
  expect(Array.isArray(items), `the fixture has the section ${name}`).toBe(true);
  const objects = (Array.isArray(items) ? items : []).filter(isObject);
  expect(objects.length, `the section ${name} has an item`).toBeGreaterThan(0);
  return objects;
}

function first(bundle: JsonObject, name: string): JsonObject {
  const [item] = section(bundle, name);
  if (item === undefined) throw new Error(`no item in ${name}`);
  return item;
}

/** The fixture's blocks of `type`, across its pages. */
function blocksOf(bundle: JsonObject, type: string): JsonObject[] {
  return section(bundle, 'pages')
    .flatMap((page) => (Array.isArray(page['blocks']) ? page['blocks'] : []))
    .filter(isObject)
    .filter((block) => block['type'] === type);
}

/** The first person of the fixture's people blocks. */
function firstPerson(bundle: JsonObject): JsonObject {
  const [person] = blocksOf(bundle, 'people')
    .flatMap((block) => (Array.isArray(block['people']) ? block['people'] : []))
    .filter(isObject);
  if (person === undefined) throw new Error('the fixture has no people block with a person');
  return person;
}

/** The season of the fixture that has costs. */
function seasonWithCosts(bundle: JsonObject): JsonObject {
  const season = section(bundle, 'seasons').find((item) => isObject(item['costs']));
  if (season === undefined) throw new Error('no season of the fixture has costs');
  return season;
}

/**
 * `readBundle` refuses the directory: it returns findings, all errors, and no bundle, and no line of them
 * holds the planted word in any case.
 */
async function refusal(dir: string): Promise<Finding[]> {
  const result = await readBundle(dir);
  expect('findings' in result).toBe(true);
  expect('bundle' in result).toBe(false);
  if (!('findings' in result)) return [];
  expect(result.findings.length).toBeGreaterThan(0);
  for (const finding of result.findings) expect(finding.level).toBe('error');
  for (const line of result.findings.map((finding) => formatFinding(finding))) {
    expect(line.toLowerCase()).not.toContain(PLANTED_WORD.toLowerCase());
  }
  return result.findings;
}

/** `readBundle` refuses the directory with exactly the codes named, each at least once. */
async function expectRefused(dir: string, ...codes: string[]): Promise<Finding[]> {
  const findings = await refusal(dir);
  expect([...new Set(findings.map((finding) => finding.code))].sort()).toEqual([...codes].sort());
  return findings;
}

describe('5. the complete fixture (positive control)', () => {
  test('5. readBundle takes it and gives each named file its size and SHA-256', async () => {
    const bundle = completeFixture();
    const dir = writeBundle(bundle);
    const result = await readBundle(dir);

    expect('bundle' in result).toBe(true);
    if (!('bundle' in result)) return;
    const names = namedFiles(bundle);
    expect(names.length).toBeGreaterThan(0);
    expect([...result.files.keys()].sort()).toEqual([...names].sort());
    for (const name of names) {
      const bytes = readFileSync(join(dir, name));
      expect(result.files.get(name)).toEqual({
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
  });

  test('5. bundleSchema takes it', () => {
    expect(bundleSchema.safeParse(completeFixture()).success).toBe(true);
  });
});

describe('5. bundleSchema and readBundle refuse a bundle out of form', () => {
  const cases: readonly [string, (bundle: JsonObject) => void, string][] = [
    [
      'an unknown section',
      (bundle) => {
        bundle[`${PLANTED_WORD}Section`] = [];
      },
      'unrecognized_keys',
    ],
    [
      'a section of testimonials',
      (bundle) => {
        bundle['testimonials'] = [];
      },
      'personal_data',
    ],
    [
      'an unknown field of an item',
      (bundle) => {
        first(bundle, 'regions')[`${PLANTED_WORD}Colour`] = 'blue';
      },
      'unrecognized_keys',
    ],
    [
      'an unknown field at the top',
      (bundle) => {
        bundle[`${PLANTED_WORD}Owner`] = `Example ${PLANTED_WORD} Owner`;
      },
      'unrecognized_keys',
    ],
    [
      'a duplicate key in a section',
      (bundle) => {
        const items = section(bundle, 'regions');
        const copy = structuredClone(first(bundle, 'regions'));
        if (typeof copy['position'] === 'number') copy['position'] += 1;
        bundle['regions'] = [...items, copy];
      },
      'duplicate_key',
    ],
    [
      'a key out of form',
      (bundle) => {
        first(bundle, 'regions')['key'] = `${PLANTED_WORD} North`;
      },
      'invalid_format',
    ],
    [
      'a season state other than draft or archived',
      (bundle) => {
        first(bundle, 'seasons')['state'] = 'announced';
      },
      'invalid_value',
    ],
    [
      'a page key outside PAGE_KEYS',
      (bundle) => {
        expect(PAGE_KEYS).not.toContain('blog');
        first(bundle, 'pages')['key'] = 'blog';
      },
      'invalid_value',
    ],
    [
      'an email field on an item',
      (bundle) => {
        first(bundle, 'contactRoutes')['email'] = `${PLANTED_WORD}@example.org`;
      },
      'personal_data',
    ],
    [
      'a person field on a season',
      (bundle) => {
        first(bundle, 'seasons')['person'] = '00000000-0000-4000-8000-000000000001';
      },
      'personal_data',
    ],
    [
      'a contact person on a season',
      (bundle) => {
        first(bundle, 'seasons')['contactPerson'] = `Example ${PLANTED_WORD}`;
      },
      'personal_data',
    ],
    [
      'a role assignment',
      (bundle) => {
        bundle['assignments'] = [{ key: 'example', role: 'admin', person: 'Example Person' }];
      },
      'personal_data',
    ],
    [
      "a picture's asset where a bundle names a file",
      (bundle) => {
        const [hero] = blocksOf(bundle, 'hero');
        const picture = hero?.['picture'];
        if (!isObject(picture)) throw new Error('the fixture has no hero picture');
        picture['asset'] = '00000000-0000-4000-8000-000000000001';
      },
      'asset',
    ],
    [
      'an asset under a field of a block the library does not name',
      (bundle) => {
        const [hero] = blocksOf(bundle, 'hero');
        if (hero === undefined) throw new Error('the fixture has no hero block');
        hero[`${PLANTED_WORD.toLowerCase()}Picture`] = {
          asset: '00000000-0000-4000-8000-000000000001',
        };
      },
      'asset',
    ],
    [
      "a page picture's file out of form, a name inside an open value",
      (bundle) => {
        const [hero] = blocksOf(bundle, 'hero');
        const picture = hero?.['picture'];
        if (!isObject(picture)) throw new Error('the fixture has no hero picture');
        picture['file'] = `${PLANTED_WORD} hero.png`;
      },
      'file_name',
    ],
    [
      'a cost under a map key out of form, with a value of the wrong kind',
      (bundle) => {
        const season = seasonWithCosts(bundle);
        const costs = season['costs'];
        if (!isObject(costs)) throw new Error('no costs');
        costs[`${PLANTED_WORD.toLowerCase()}_east`] = { amountMinor: 'many', currency: 'EUR' };
      },
      'invalid_type',
    ],
  ];

  for (const [name, change, code] of cases) {
    test(`5. refuses ${name}, with the code ${code}`, async () => {
      const bundle = completeFixture();
      change(bundle);

      expect(bundleSchema.safeParse(bundle).success).toBe(false);
      const findings = await expectRefused(writeBundle(bundle), code);
      // A finding names where the fault is, never the value it found there.
      for (const line of findings.map((finding) => formatFinding(finding))) {
        expect(line).not.toContain('example.org');
        expect(line).not.toContain('Example');
      }
    });
  }
});

describe('5. a field named for personal data, inside a block, is refused by the list alone', () => {
  // Inside a page's blocks the bundle's schema reads an open value: the block library's strict objects
  // refuse an unknown field only when `check` or `load` reads the blocks. In `readBundle` the list of
  // personal fields is the only rule that refuses such a field, so each name of the list has its case here.
  test('5. the list of bundle.ts names exactly the fields of this test', () => {
    expect([...PERSONAL_FIELDS].sort()).toEqual(
      [...new Set(PERSONAL_NAMES.map((name) => name.toLowerCase()))].sort(),
    );
  });

  for (const name of PERSONAL_NAMES) {
    test(`5. refuses ${name} on a person of a people block, with the code personal_data`, async () => {
      const bundle = completeFixture();
      firstPerson(bundle)[name] = `${PLANTED_WORD}@example.org`;

      const findings = await expectRefused(writeBundle(bundle), 'personal_data');
      for (const finding of findings) expect(finding.section).toBe('pages');
    });
  }
});

describe('5. readBundle refuses what the directory holds', () => {
  test('5. FILE_NAME takes a plain name and refuses a slash, a parent step anywhere and a leading dot', () => {
    expect(FILE_NAME.test('example-hero.png')).toBe(true);
    expect(FILE_NAME.test('Example_Songs.2024.pdf')).toBe(true);
    for (const name of [
      'sub/example.pdf',
      '../example.pdf',
      '..',
      '.example.pdf',
      '.hidden',
      'example..pdf',
      'example.pdf..',
      'example..',
      '',
    ]) {
      expect(FILE_NAME.test(name), name).toBe(false);
    }
  });

  for (const name of [
    `sub/${PLANTED_WORD}.pdf`,
    `../${PLANTED_WORD}.pdf`,
    `.${PLANTED_WORD}.pdf`,
    `example..${PLANTED_WORD}.png`,
  ]) {
    test(`5. refuses a file named ${JSON.stringify(name)}, with the code invalid_format`, async () => {
      const bundle = completeFixture();
      const [path] = fileFields(bundle);
      expect(path, 'the fixture names a file').toBeDefined();
      if (path === undefined) return;
      // The first file the fixture names is a season's hero, a field of the bundle's strict schema.
      expect(path.slice(0, 1).concat(path.slice(2))).toEqual(['seasons', 'hero', 'file']);
      const parent = at(bundle, path.slice(0, -1));
      if (!isObject(parent)) throw new Error('a file field outside an object');
      parent['file'] = name;
      const dir = writeBundle(bundle);
      // A name with no slash is a name a file can have: it is written, so only the name's form is at
      // fault. A name with a slash is never used as a path to write to.
      if (!name.includes('/')) writeFileSync(join(dir, name), pdf());

      await expectRefused(dir, 'invalid_format');
    });
  }

  test('5. refuses a symbolic link in the directory, with the code link', async () => {
    const bundle = completeFixture();
    const dir = writeBundle(bundle);
    const [target] = namedFiles(bundle);
    if (target === undefined) throw new Error('the fixture names no file');
    symlinkSync(join(dir, target), join(dir, `example-${PLANTED_WORD}-link.pdf`));

    await expectRefused(dir, 'link');
  });

  test('5. refuses a symbolic link standing for a named file, with the code link', async () => {
    const bundle = completeFixture();
    const dir = writeBundle(bundle);
    const [name] = namedFiles(bundle);
    if (name === undefined) throw new Error('the fixture names no file');
    const outside = mkdtempSync(join(tmpdir(), 'content-load-outside-'));
    made.push(outside);
    writeFileSync(join(outside, name), readFileSync(join(dir, name)));
    unlinkSync(join(dir, name));
    symlinkSync(join(outside, name), join(dir, name));

    await expectRefused(dir, 'link');
  });

  test('5. refuses a subdirectory, with the code directory', async () => {
    const dir = writeBundle(completeFixture());
    mkdirSync(join(dir, `${PLANTED_WORD}-extra`));

    await expectRefused(dir, 'directory');
  });

  test('5. refuses a file named and absent, with the code file_missing', async () => {
    const bundle = completeFixture();
    const names = namedFiles(bundle);
    const [absent] = names;
    if (absent === undefined) throw new Error('the fixture names no file');
    const dir = writeBundle(bundle);
    unlinkSync(join(dir, absent));

    await expectRefused(dir, 'file_missing');
  });

  test('5. refuses a directory with no bundle.json, with the code file_missing', async () => {
    const dir = writeBundle(completeFixture());
    unlinkSync(join(dir, 'bundle.json'));

    await expectRefused(dir, 'file_missing');
  });

  test('5. refuses a bundle.json that is not JSON, with the code json', async () => {
    const dir = writeBundle(completeFixture());
    writeFileSync(join(dir, 'bundle.json'), `{ "format": 1, "${PLANTED_WORD}":`);

    await expectRefused(dir, 'json');
  });
});

describe('5. readBundle reads no more than its limits', () => {
  test('5. takes a named file of exactly the largest upload limit', async () => {
    const bundle = completeFixture();
    const dir = writeBundle(bundle);
    const [name] = namedFiles(bundle);
    if (name === undefined) throw new Error('the fixture names no file');
    // Extended without writing a byte: the file holds zeros the file system does not store.
    truncateSync(join(dir, name), LARGEST_FILE);

    const result = await readBundle(dir);

    expect('bundle' in result).toBe(true);
    if ('bundle' in result) expect(result.files.get(name)?.size).toBe(LARGEST_FILE);
  });

  test('5. refuses a named file one byte over the largest upload limit, with the code too_large', async () => {
    const bundle = completeFixture();
    const dir = writeBundle(bundle);
    const [name] = namedFiles(bundle);
    if (name === undefined) throw new Error('the fixture names no file');
    truncateSync(join(dir, name), LARGEST_FILE + 1);

    await expectRefused(dir, 'too_large');
  });

  test('5. refuses a named file of a tebibyte before reading its bytes, with the code too_large', async () => {
    const bundle = completeFixture();
    const dir = writeBundle(bundle);
    const [name] = namedFiles(bundle);
    if (name === undefined) throw new Error('the fixture names no file');
    // A sparse file: no byte is written, and hashing its 2^40 bytes would outlast the test's 5 seconds.
    truncateSync(join(dir, name), 2 ** 40);

    await expectRefused(dir, 'too_large');
  });

  test('5. reads bundle.json to at most 5 MiB and one byte, whatever it grows to once measured', async () => {
    const dir = writeBundle(completeFixture());
    const path = join(dir, 'bundle.json');
    const actual = await vi.importActual<typeof FsPromises>('node:fs/promises');
    // The first file readBundle opens is bundle.json: it grows by 5 MiB of spaces, which JSON allows,
    // right after its size is read.
    vi.mocked(open).mockImplementationOnce(async (file, flags) => {
      const handle = await actual.open(file, flags);
      const measure = handle.stat.bind(handle);
      vi.spyOn(handle, 'stat').mockImplementation(async () => {
        const stats = await measure();
        appendFileSync(path, ' '.repeat(BUNDLE_MAX_BYTES));
        return stats;
      });
      return handle;
    });

    const findings = await expectRefused(dir, 'too_large');

    expect(findings).toEqual([
      { level: 'error', section: 'bundle', field: 'bundle.json', code: 'too_large' },
    ]);
  });
});
