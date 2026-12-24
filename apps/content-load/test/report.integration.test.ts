/**
 * Acceptance test 19 of docs/slices/P1-15.md, part 1 (decision 4): `report` over the seeded database lists
 * the seed's intended gaps of translation (P-183) by page, block, field and locale and exits 1; over a
 * database loaded only with the invented bundle whose texts are complete, it exits 0. Written from the
 * contract alone. Ruling 23 ("After the review: part 1"): on a database loaded with that bundle less one
 * language in each part of decision 4, each gap is found with its section, key, field and locale.
 *
 * The expected gaps are computed here from the seed's own rows with the block library's
 * `missingTranslations`, so the test follows the seed when its words change. The command is run as its
 * operator runs it, for its exit code and its lines; `translationReport` is called for the findings.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { missingTranslations, parseBlocks } from '@platform/content/blocks';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import {
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_PEOPLE,
} from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { processPending } from '../../../packages/media/src/process.ts';
import { directoryStore, type MediaStores } from '../../../packages/media/src/store.ts';
import { plainPdf, plainPng } from '../../../packages/media/test/support/images.ts';
import { readBundle } from '../src/bundle.ts';
import { type Finding, formatFinding } from '../src/finding.ts';
import { loadBundle } from '../src/load.ts';
import { translationReport } from '../src/report.ts';

const LONG_TIMEOUT = 180_000;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

const FIXTURES = join(import.meta.dirname, 'fixtures');
const FIRST_FIXTURE = 'bundle.json';
const MAIN = join(import.meta.dirname, '..', 'src', 'main.ts');
const LANGUAGES = ['en', 'ro', 'es'] as const;

/** The levels of a finding that make a run exit 1 (decisions 4 and 9). */
const FAILING: readonly string[] = ['error', 'missing', 'refused'];

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

/** The seeded System Admin. */
const ANA = seeded('Ana');

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function lines(findings: readonly Finding[]): string {
  return findings.map((finding) => formatFinding(finding)).join('\n');
}

const madeDirectories: string[] = [];

async function temporaryDirectory(prefix: string): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), prefix));
  madeDirectories.push(made);
  return made;
}

afterAll(async () => {
  for (const dir of madeDirectories.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A database, two temporary stores and a pool of `app_rw`. */
interface Bench {
  database: MigratedDatabase;
  pool: pg.Pool;
  privateDir: string;
  publicDir: string;
  stores: MediaStores;
}

async function makeBench(withSeed: boolean): Promise<Bench> {
  const database = await migratedDatabase({ environment: 'ci' });
  if (withSeed) await seed({ adminUrl: database.urls.admin });
  const root = await temporaryDirectory('content-report-stores-');
  const privateDir = join(root, 'private');
  const publicDir = join(root, 'public');
  await mkdir(privateDir);
  await mkdir(publicDir);
  return {
    database,
    pool: createPool(database.urls.app, 4),
    privateDir,
    publicDir,
    stores: { private: directoryStore(privateDir), public: directoryStore(publicDir) },
  };
}

async function dropBench(bench: Bench | undefined): Promise<void> {
  if (bench === undefined) return;
  await bench.pool.end();
  await bench.database.drop();
}

/** Runs `report` as its operator would, and gives its exit code and output. */
function runReport(bench: Bench, as: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [MAIN, 'report', '--as', as, '--languages', LANGUAGES.join(',')],
      {
        env: { PATH: process.env['PATH'] ?? '', DATABASE_APP_URL: bench.database.urls.app },
        timeout: 120_000,
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : Number.NaN;
        resolve({ code, output: `${stdout}${stderr}` });
      },
    );
  });
}

interface Gap {
  page: string;
  block: string;
  field: string;
  locale: 'ro' | 'es';
  english: string;
}

/** The value at a dotted path of a block, such as `items.2.label`. */
function at(value: unknown, path: string): unknown {
  let current = value;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** The seed's gaps: each missing translation of the current published revision of each seeded page. */
function seedGaps(): Gap[] {
  const gaps: Gap[] = [];
  for (const page of SEED_PAGES) {
    const published = SEED_PAGE_REVISIONS.filter(
      (revision) => revision.pageId === page.id && revision.status === 'published',
    ).sort((one, other) => other.number - one.number);
    const [current] = published;
    if (current === undefined) continue;
    const parsed = parseBlocks(current.blocks, 'publish');
    if ('errors' in parsed) throw new Error(`the seeded page ${page.key} does not parse`);
    const blocks = parsed.blocks;
    for (const missing of missingTranslations(blocks)) {
      const block = blocks.find((each) => each.key === missing.block);
      const text = at(block, missing.field);
      const english =
        typeof text === 'object' && text !== null && 'en' in text && typeof text.en === 'string'
          ? text.en
          : '';
      gaps.push({
        page: page.key,
        block: missing.block,
        field: missing.field,
        locale: missing.locale,
        english,
      });
    }
  }
  return gaps;
}

/** Whether a finding names a gap: its page, its locale, and a field path holding the block key and field. */
function names(finding: Finding, gap: Gap): boolean {
  return (
    finding.section === 'pages' &&
    finding.level === 'missing' &&
    finding.key === gap.page &&
    finding.locale === gap.locale &&
    (finding.field ?? '').endsWith(`${gap.block}.${gap.field}`)
  );
}

describe('acceptance 19: report over the seeded database', () => {
  let bench: Bench | undefined;

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  beforeAll(async () => {
    bench = await makeBench(true);
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  test(
    '19: lists the seed’s intended gaps by page, block, field and locale, each once',
    async () => {
      const gaps = seedGaps();
      // The seed leaves gaps in both languages on purpose (P-183): there is something to list.
      expect(gaps.some((gap) => gap.locale === 'ro')).toBe(true);
      expect(gaps.some((gap) => gap.locale === 'es')).toBe(true);

      const findings = await translationReport({
        pool: theBench().pool,
        as: ANA,
        languages: LANGUAGES,
      });

      for (const gap of gaps) {
        const named = findings.filter((finding: Finding) => names(finding, gap));
        expect(named, `${gap.page} ${gap.block} ${gap.field} ${gap.locale}`).toHaveLength(1);
      }
      // No page gap is listed that the seed does not leave.
      const pageGaps = findings.filter(
        (finding: Finding) => finding.section === 'pages' && finding.level === 'missing',
      );
      expect(pageGaps).toHaveLength(gaps.length);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: the command exits 1, and none of its lines holds a text of the seed',
    async () => {
      const run = await runReport(theBench(), ANA);
      expect(run.code, run.output).toBe(1);
      const gaps = seedGaps();
      expect(run.output.trim().split('\n').length).toBeGreaterThanOrEqual(gaps.length);
      for (const gap of gaps) {
        if (gap.english.length >= 8) expect(run.output).not.toContain(gap.english);
      }
    },
    LONG_TIMEOUT,
  );
});

/** The second fixture: the one beside `bundle.json` whose texts are complete. */
async function completeFixture(): Promise<JsonObject> {
  const found = (await readdir(FIXTURES)).filter(
    (name) => name.endsWith('.json') && name !== FIRST_FIXTURE,
  );
  expect(found, 'one complete fixture beside bundle.json').toHaveLength(1);
  const [name] = found;
  if (name === undefined) throw new Error('no complete fixture');
  const parsed = JSON.parse(await readFile(join(FIXTURES, name), 'utf8')) as Json;
  if (!isObject(parsed)) throw new Error('the fixture is not an object');
  return parsed;
}

/** The names of the files a part of a bundle names. */
function filesNamed(value: Json | undefined): string[] {
  if (Array.isArray(value)) return value.flatMap((each) => filesNamed(each));
  if (!isObject(value)) return [];
  const own = typeof value['file'] === 'string' ? [value['file']] : [];
  return [
    ...own,
    ...Object.entries(value)
      .filter(([name]) => name !== 'file')
      .flatMap(([, each]) => filesNamed(each)),
  ];
}

/** Writes the bundle and a generated file for every name it gives: a PDF for a resource's, a PNG else. */
async function writeBundle(bundle: JsonObject): Promise<string> {
  const dir = await temporaryDirectory('content-report-bundle-');
  await writeFile(join(dir, 'bundle.json'), JSON.stringify(bundle, null, 2));
  const pdfs = new Set(filesNamed(bundle['resources']));
  for (const [index, name] of [...new Set(filesNamed(bundle))].entries()) {
    const bytes = pdfs.has(name)
      ? Buffer.concat([plainPdf(), Buffer.from(`%Example file ${String(index)}\n`, 'latin1')])
      : await plainPng(40 + index, 30);
    await writeFile(join(dir, name), bytes);
  }
  return dir;
}

describe('acceptance 19: report over a database loaded only with the complete bundle', () => {
  let bench: Bench | undefined;
  let admin: string;
  let loadFindings: Finding[];

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  beforeAll(async () => {
    bench = await makeBench(false);
    const current = bench;
    // The one person of this database: an invented System Admin, written as the instance step would.
    admin = await withClient(current.database.urls.admin, async (client) => {
      const person = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Reza', 'Example', 'staff')
         returning id`,
      );
      const id = person.rows[0]?.id;
      if (id === undefined) throw new Error('no person');
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, reason, active)
         values ($1, 'system_admin', 'org', 'Invented for a test', true)`,
        [id],
      );
      return id;
    });
    const dir = await writeBundle(await completeFixture());
    const read = await readBundle(dir);
    if ('findings' in read) throw new Error(`the bundle was refused:\n${lines(read.findings)}`);
    loadFindings = await loadBundle({
      pool: current.pool,
      stores: current.stores,
      dir,
      bundle: read.bundle,
      files: read.files,
      as: admin,
      waitSeconds: 60,
      dryRun: false,
      process: async () => {
        await withClient(current.database.urls.worker, async (client) => {
          await processPending({ client, store: current.stores.private, limit: 200 });
        });
      },
    });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  test(
    '19: the load went through, and the report finds no gap',
    async () => {
      expect(
        loadFindings.some((finding) => FAILING.includes(finding.level)),
        lines(loadFindings),
      ).toBe(false);
      // The database holds what the load wrote: a report over nothing would pass too.
      const pages = await withClient(theBench().database.urls.admin, async (client) => {
        const result = await client.query<{ count: number }>(
          `select count(*)::int as count from page_revision where status = 'published'`,
        );
        return result.rows[0]?.count ?? 0;
      });
      expect(pages).toBeGreaterThan(0);

      const findings = await translationReport({
        pool: theBench().pool,
        as: admin,
        languages: LANGUAGES,
      });
      expect(
        findings.filter((finding: Finding) => FAILING.includes(finding.level)),
        lines(findings),
      ).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: the command exits 0',
    async () => {
      const run = await runReport(theBench(), admin);
      expect(run.code, run.output).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

/** The item of a section of a bundle with that key. */
function itemOf(bundle: JsonObject, section: string, key: string): JsonObject {
  const items = bundle[section];
  const item = Array.isArray(items)
    ? items.find((each) => isObject(each) && each['key'] === key)
    : undefined;
  if (!isObject(item)) throw new Error(`the bundle has no ${section} item ${key}`);
  return item;
}

/** The translated text at a path of an item, which the caller then leaves without one language. */
function textAt(item: JsonObject, path: readonly (string | number)[]): JsonObject {
  let current: Json | undefined = item;
  for (const step of path) {
    if (Array.isArray(current) && typeof step === 'number') current = current[step];
    else if (isObject(current) && typeof step === 'string') current = current[step];
    else current = undefined;
  }
  if (!isObject(current) || typeof current['en'] !== 'string') {
    throw new Error(`no translated text at ${path.join('.')}`);
  }
  return current;
}

// docs/slices/P1-15.md, ruling 23: every part of decision 4, each left without one language in a database
// loaded through the tool, is found with its section, its key, its field and that locale.
describe('ruling 23: report finds each part of decision 4 that lacks a language', () => {
  const SEASON = 'mission-2027';
  const RESOURCE = 'songs-2022';
  const ROUTE = 'missions';
  let bench: Bench | undefined;
  let admin: string;
  let resourceId: string;
  let loadFindings: Finding[];
  let expected: Finding[];

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  beforeAll(async () => {
    bench = await makeBench(false);
    const current = bench;
    admin = await withClient(current.database.urls.admin, async (client) => {
      const person = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Reza', 'Example', 'staff')
         returning id`,
      );
      const id = person.rows[0]?.id;
      if (id === undefined) throw new Error('no person');
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, reason, active)
         values ($1, 'system_admin', 'org', 'Invented for a test', true)`,
        [id],
      );
      return id;
    });

    const bundle = structuredClone(await completeFixture());
    const season = itemOf(bundle, 'seasons', SEASON);
    const resource = itemOf(bundle, 'resources', RESOURCE);
    const route = itemOf(bundle, 'contactRoutes', ROUTE);
    expect(resource['published']).toBe(true);
    const questions = season['questions'];
    const [question] =
      isObject(questions) && Array.isArray(questions['questions']) ? questions['questions'] : [];
    if (!isObject(question) || typeof question['key'] !== 'string') {
      throw new Error('the season has no question');
    }
    const words = season['words'];
    const state = isObject(words) ? Object.keys(words)[0] : undefined;
    const costs = season['costs'];
    const region = isObject(costs)
      ? Object.keys(costs).find((key) => {
          const cost = costs[key];
          return isObject(cost) && isObject(cost['note']);
        })
      : undefined;
    if (state === undefined || region === undefined) {
      throw new Error('the season has no words or no cost with a note');
    }

    // Each part loses one language; the two languages take turns.
    const gaps: { item: JsonObject; path: (string | number)[]; locale: 'ro' | 'es' }[] = [
      { item: season, path: ['name'], locale: 'ro' },
      { item: season, path: ['place'], locale: 'es' },
      { item: season, path: ['words', state, 'headline'], locale: 'es' },
      { item: season, path: ['costs', region, 'note'], locale: 'ro' },
      { item: season, path: ['hero', 'alt'], locale: 'es' },
      { item: resource, path: ['title'], locale: 'ro' },
      { item: resource, path: ['description'], locale: 'es' },
      { item: route, path: ['label'], locale: 'ro' },
      { item: season, path: ['questions', 'questions', 0, 'label'], locale: 'es' },
    ];
    for (const gap of gaps) {
      const text = textAt(gap.item, gap.path);
      expect(typeof text[gap.locale]).toBe('string');
      if (gap.locale === 'ro') delete text['ro'];
      else delete text['es'];
    }

    const dir = await writeBundle(bundle);
    const read = await readBundle(dir);
    if ('findings' in read) throw new Error(`the bundle was refused:\n${lines(read.findings)}`);
    loadFindings = await loadBundle({
      pool: current.pool,
      stores: current.stores,
      dir,
      bundle: read.bundle,
      files: read.files,
      as: admin,
      waitSeconds: 60,
      dryRun: false,
      process: async () => {
        await withClient(current.database.urls.worker, async (client) => {
          await processPending({ client, store: current.stores.private, limit: 200 });
        });
      },
    });
    resourceId = await withClient(current.database.urls.admin, async (client) => {
      const row = await client.query<{ entity_id: string }>(
        'select entity_id from content_load where item = $1',
        [`resources:${RESOURCE}`],
      );
      const id = row.rows[0]?.entity_id;
      if (id === undefined) throw new Error('the resource was not loaded');
      return id;
    });

    expected = [
      { level: 'missing', section: 'seasons', key: SEASON, field: 'name', locale: 'ro' },
      { level: 'missing', section: 'seasons', key: SEASON, field: 'place', locale: 'es' },
      {
        level: 'missing',
        section: 'seasons',
        key: SEASON,
        field: `words.${state}.headline`,
        locale: 'es',
      },
      {
        level: 'missing',
        section: 'seasons',
        key: SEASON,
        field: `costs.${region}.note`,
        locale: 'ro',
      },
      { level: 'missing', section: 'seasons', key: SEASON, field: 'hero.alt', locale: 'es' },
      { level: 'missing', section: 'resources', key: resourceId, field: 'title', locale: 'ro' },
      {
        level: 'missing',
        section: 'resources',
        key: resourceId,
        field: 'description',
        locale: 'es',
      },
      { level: 'missing', section: 'contactRoutes', key: ROUTE, field: 'label', locale: 'ro' },
      {
        level: 'missing',
        section: 'seasons',
        key: SEASON,
        field: `questions.${question['key']}.label`,
        locale: 'es',
      },
    ];
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  test('the load wrote every item: the stores take a text without a translation', () => {
    expect(
      loadFindings.filter((finding: Finding) => finding.level === 'refused'),
      lines(loadFindings),
    ).toEqual([]);
  });

  test(
    'finds each one, with its section, key, field and locale, and no other',
    async () => {
      const findings = await translationReport({
        pool: theBench().pool,
        as: admin,
        languages: LANGUAGES,
      });
      const missing = findings.filter((finding: Finding) => finding.level === 'missing');
      for (const each of expected) {
        expect(missing, formatFinding(each)).toContainEqual(each);
      }
      expect(missing, lines(missing)).toHaveLength(expected.length);
    },
    LONG_TIMEOUT,
  );

  test(
    'reports only the language each lacks: with Romanian alone, the Romanian ones',
    async () => {
      const findings = await translationReport({
        pool: theBench().pool,
        as: admin,
        languages: ['en', 'ro'],
      });
      const missing = findings.filter((finding: Finding) => finding.level === 'missing');
      expect(missing).toEqual(
        expect.arrayContaining(expected.filter((each) => each.locale === 'ro')),
      );
      expect(missing, lines(missing)).toHaveLength(
        expected.filter((each) => each.locale === 'ro').length,
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'the command exits 1',
    async () => {
      const run = await runReport(theBench(), admin);
      expect(run.code, run.output).toBe(1);
      for (const each of expected) expect(run.output).toContain(formatFinding(each));
    },
    LONG_TIMEOUT,
  );
});
