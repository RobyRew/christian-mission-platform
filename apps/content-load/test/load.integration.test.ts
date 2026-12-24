/**
 * Acceptance tests 14 to 18 of docs/slices/P1-15.md, part 1 (decisions 7 to 11): `load` of the invented
 * bundle whose texts are complete, as the seeded System Admin, with the worker's processing stood in for by
 * `processPending`, against temporary stores; a second load of the same bundle; a bundle changed in one
 * page, one resource and one season; the refusals before any write; a picture that processing marks
 * `failed`; and `--dry-run`. Written from the contract alone. The rulings 20 to 22 of "After the review:
 * part 1": the audit entries of the publications, the files another person uploaded that the load never
 * takes, and a page already published as the bundle has it.
 *
 * The tool reaches the database only through the pool this file gives it, connected as `app_rw`; the reads
 * that check its work are made as the superuser, apart from it. The bundle's files are generated here at
 * test time (decision 5): a PNG for every picture, a PDF for every file of a resource.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { redirectSource } from '@platform/core/redirects';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, createPool, withClient } from '../../../packages/db/src/client.ts';
import { withContext } from '../../../packages/db/src/context.ts';
import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { processPending } from '../../../packages/media/src/process.ts';
import {
  type BlobStore,
  directoryStore,
  type MediaStores,
} from '../../../packages/media/src/store.ts';
import { acceptUpload } from '../../../packages/media/src/upload.ts';
import { brokenPng, plainPdf, plainPng } from '../../../packages/media/test/support/images.ts';
import { readBundle } from '../src/bundle.ts';
import { type Finding, formatFinding } from '../src/finding.ts';
import { loadBundle } from '../src/load.ts';

const LONG_TIMEOUT = 180_000;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

const FIXTURES = join(import.meta.dirname, 'fixtures');
const FIRST_FIXTURE = 'bundle.json';
const MAIN = join(import.meta.dirname, '..', 'src', 'main.ts');

/** The sections of a bundle, in the order of decision 9's ledger items. */
const SECTIONS = [
  'regions',
  'seasons',
  'pages',
  'resources',
  'contactRoutes',
  'redirects',
] as const;
type Section = (typeof SECTIONS)[number];

/** The levels of a finding that make a run exit 1 (decision 9). */
const FAILING: readonly string[] = ['error', 'missing', 'refused'];

/** The tables a load writes, counted to show that a run wrote nothing. */
const WRITTEN_TABLES = [
  'region',
  'country_region',
  'season',
  'season_cost',
  'season_state_text',
  'season_transition',
  'form_definition',
  'page_revision',
  'resource',
  'resource_season',
  'resource_item',
  'contact_route',
  'redirect',
  'content_load',
  'media_asset',
  'audit_event',
] as const;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

/** The seeded System Admin and the Coordinator of the seeded season. */
const ANA = seeded('Ana');
const SAM = seeded('Sam');
/** The seeded Director, an editor of the content, and an applicant of the seeded season. */
const DAN = seeded('Dan');
const LUCIA = seeded('Lucía');

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The second fixture: the one beside `bundle.json` whose texts are complete. */
async function completeFixture(): Promise<JsonObject> {
  const names = (await readdir(FIXTURES)).filter(
    (name) => name.endsWith('.json') && name !== FIRST_FIXTURE,
  );
  expect(names, 'one complete fixture beside bundle.json').toHaveLength(1);
  const [name] = names;
  if (name === undefined) throw new Error('no complete fixture');
  const parsed = JSON.parse(await readFile(join(FIXTURES, name), 'utf8')) as Json;
  if (!isObject(parsed)) throw new Error('the fixture is not an object');
  return parsed;
}

function itemsOf(bundle: JsonObject, section: Section): JsonObject[] {
  const items = bundle[section];
  if (items === undefined) return [];
  if (!Array.isArray(items)) throw new Error(`the section ${section} is not a list`);
  return items.filter(isObject);
}

function keyOf(item: JsonObject): string {
  const { key } = item;
  if (typeof key !== 'string') throw new Error('an item without a key');
  return key;
}

function textOf(item: JsonObject, field: string): string {
  const value = item[field];
  if (typeof value !== 'string') throw new Error(`no text at ${field}`);
  return value;
}

/** Every `<section>:<key>` of a bundle. */
function itemNames(bundle: JsonObject): string[] {
  return SECTIONS.flatMap((section) =>
    itemsOf(bundle, section).map((item) => `${section}:${keyOf(item)}`),
  );
}

/** The names of the files a part of a bundle names, in the order met. */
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

/** The values of every `asset` field under a value: the media ids a stored block names. */
function assetsNamed(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((each: unknown) => assetsNamed(each));
  if (typeof value !== 'object' || value === null) return [];
  const record = value as Record<string, unknown>;
  const own = typeof record['asset'] === 'string' ? [record['asset']] : [];
  return [
    ...own,
    ...Object.entries(record)
      .filter(([name]) => name !== 'asset')
      .flatMap(([, each]) => assetsNamed(each)),
  ];
}

function countOf(value: Json | undefined): number {
  if (Array.isArray(value)) return value.length;
  if (isObject(value)) return Object.keys(value).length;
  return 0;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const madeDirectories: string[] = [];

async function temporaryDirectory(prefix: string): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), prefix));
  madeDirectories.push(made);
  return made;
}

/**
 * Writes a bundle into a directory of its own: `bundle.json` and a generated file for every name it gives,
 * a PDF for a file of a resource and a PNG for any other. Each file's bytes differ from every other's, so
 * no two uploads are taken for one. A name in `broken` is written as a PNG that does not decode.
 */
async function writeBundle(
  bundle: JsonObject,
  broken: ReadonlySet<string> = new Set(),
): Promise<string> {
  const dir = await temporaryDirectory('content-load-bundle-');
  await writeFile(join(dir, 'bundle.json'), JSON.stringify(bundle, null, 2));
  const pdfs = new Set(filesNamed(bundle['resources']));
  const names = [...new Set(filesNamed(bundle))];
  for (const [index, name] of names.entries()) {
    let bytes: Buffer;
    if (broken.has(name)) bytes = brokenPng();
    else if (pdfs.has(name))
      bytes = Buffer.concat([
        plainPdf(),
        Buffer.from(`%Example file ${String(index)}\n`, 'latin1'),
      ]);
    else bytes = await plainPng(40 + index, 30);
    await writeFile(join(dir, name), bytes);
  }
  return dir;
}

/** A store's keys, without the directory of content types. */
async function keysOf(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .filter((path) => !path.startsWith('.types/'))
    .sort();
}

async function bytesOf(store: BlobStore, key: string): Promise<Buffer> {
  const stored = await store.get(key);
  if (stored === null) throw new Error('no file at that key');
  return Buffer.from(await new Response(stored.body).arrayBuffer());
}

function exitsWithOne(findings: readonly Finding[]): boolean {
  return findings.some((finding: Finding) => FAILING.includes(finding.level));
}

/** The findings as lines, for a failure's message: they hold no value of the bundle (decision 5). */
function lines(findings: readonly Finding[]): string {
  return findings.map((finding) => formatFinding(finding)).join('\n');
}

/** A seeded database, two temporary stores and a pool of `app_rw`: what one run of the tool meets. */
interface Bench {
  database: MigratedDatabase;
  pool: pg.Pool;
  root: string;
  privateDir: string;
  publicDir: string;
  stores: MediaStores;
}

async function makeBench(): Promise<Bench> {
  const database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const root = await temporaryDirectory('content-load-stores-');
  const privateDir = join(root, 'private');
  const publicDir = join(root, 'public');
  await mkdir(privateDir);
  await mkdir(publicDir);
  return {
    database,
    pool: createPool(database.urls.app, 4),
    root,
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

function asAdmin<T>(bench: Bench, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(bench.database.urls.admin, work);
}

async function rowsOf<T extends pg.QueryResultRow>(
  bench: Bench,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return asAdmin(bench, async (client) => (await client.query<T>(text, values)).rows);
}

async function oneOf<T extends pg.QueryResultRow>(
  bench: Bench,
  text: string,
  values: unknown[] = [],
): Promise<T> {
  const [row] = await rowsOf<T>(bench, text, values);
  if (row === undefined) throw new Error('no row');
  return row;
}

/** The worker's round, as the tests' stand-in between the upload and the wait (decision 10). */
function processing(bench: Bench): () => Promise<void> {
  return async () => {
    await withClient(bench.database.urls.worker, async (client) => {
      await processPending({ client, store: bench.stores.private, limit: 200 });
    });
  };
}

async function load(
  bench: Bench,
  dir: string,
  options: { as?: string; dryRun?: boolean } = {},
): Promise<Finding[]> {
  const read = await readBundle(dir);
  if ('findings' in read) throw new Error(`the bundle was refused:\n${lines(read.findings)}`);
  return loadBundle({
    pool: bench.pool,
    stores: bench.stores,
    dir,
    bundle: read.bundle,
    files: read.files,
    as: options.as ?? ANA,
    waitSeconds: 60,
    dryRun: options.dryRun ?? false,
    process: processing(bench),
  });
}

/** The number of rows of each table a load writes. */
async function counts(bench: Bench): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  for (const table of WRITTEN_TABLES) {
    const row = await oneOf<{ count: number }>(
      bench,
      `select count(*)::int as count from ${table}`,
    );
    result[table] = row.count;
  }
  return result;
}

async function lastAuditId(bench: Bench): Promise<number> {
  const row = await oneOf<{ id: string | null }>(
    bench,
    'select max(id)::text as id from audit_event',
  );
  return Number(row.id ?? 0);
}

interface LedgerRow {
  item: string;
  entity: string;
  entity_id: string;
  digest: string;
  loaded_at: Date;
}

async function ledger(bench: Bench): Promise<LedgerRow[]> {
  return rowsOf<LedgerRow>(
    bench,
    'select item, entity, entity_id, digest, loaded_at from content_load order by item',
  );
}

async function entityOf(bench: Bench, item: string): Promise<string> {
  const row = await oneOf<{ entity_id: string }>(
    bench,
    'select entity_id from content_load where item = $1',
    [item],
  );
  return row.entity_id;
}

interface RevisionRow {
  id: string;
  number: number;
  blocks: unknown;
  published_by: string | null;
}

async function publishedRevisions(bench: Bench, page: string): Promise<RevisionRow[]> {
  return rowsOf<RevisionRow>(
    bench,
    `select r.id, r.number, r.blocks, r.published_by
       from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.status = 'published'
      order by r.number`,
    [page],
  );
}

function bundleSeasons(bundle: JsonObject, state: 'draft' | 'archived'): JsonObject[] {
  return itemsOf(bundle, 'seasons').filter((season) => season['state'] === state);
}

/** The keys of the seasons no resource of the bundle names: the ones a bundle can leave out alone. */
function unreferencedSeasons(bundle: JsonObject): string[] {
  const named = new Set(
    itemsOf(bundle, 'resources').flatMap((resource) =>
      Array.isArray(resource['seasons'])
        ? resource['seasons'].filter((each) => typeof each === 'string')
        : [],
    ),
  );
  return itemsOf(bundle, 'seasons')
    .map((season) => keyOf(season))
    .filter((key) => !named.has(key));
}

/** Appends a word to every text of the first translated text under a value; returns whether it did. */
function reviseFirstText(value: Json | undefined): boolean {
  if (Array.isArray(value)) return value.some((each) => reviseFirstText(each));
  if (!isObject(value)) return false;
  if (typeof value['en'] === 'string') {
    for (const [locale, text] of Object.entries(value)) {
      if (typeof text === 'string') value[locale] = `${text} Revised`;
    }
    return true;
  }
  return Object.values(value).some((each) => reviseFirstText(each));
}

function clone(bundle: JsonObject): JsonObject {
  return structuredClone(bundle);
}

let complete: JsonObject;

beforeAll(async () => {
  complete = await completeFixture();
});

afterAll(async () => {
  for (const dir of madeDirectories.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('acceptance 14 to 16: loads of the complete invented bundle', () => {
  let bench: Bench | undefined;
  let dir: string;
  let firstFindings: Finding[];
  let auditBefore: number;

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  beforeAll(async () => {
    bench = await makeBench();
    dir = await writeBundle(complete);
    auditBefore = await lastAuditId(bench);
    firstFindings = await load(bench, dir);
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  test('14: the bundle holds what the test needs', () => {
    expect(bundleSeasons(complete, 'archived').length).toBeGreaterThanOrEqual(2);
    expect(bundleSeasons(complete, 'draft')).toHaveLength(1);
    for (const section of SECTIONS) {
      expect([section, itemsOf(complete, section).length > 0]).toEqual([section, true]);
    }
  });

  test('14: the load reports nothing that would exit 1', () => {
    expect(exitsWithOne(firstFindings), lines(firstFindings)).toBe(false);
  });

  test('14: the pool the tool was given is app_rw, which is no superuser', async () => {
    const client = await theBench().pool.connect();
    try {
      const { rows } = await client.query<{ name: string; superuser: boolean; bypass: boolean }>(
        `select current_user as name, r.rolsuper as superuser, r.rolbypassrls as bypass
           from pg_roles r where r.rolname = current_user`,
      );
      expect(rows).toEqual([{ name: 'app_rw', superuser: false, bypass: false }]);
    } finally {
      client.release();
    }
  });

  test('14: regions and their countries', async () => {
    for (const item of itemsOf(complete, 'regions')) {
      const key = keyOf(item);
      const row = await oneOf<{ id: string; name: unknown; position: number }>(
        theBench(),
        'select id, name, position from region where key = $1',
        [key],
      );
      expect(row.name).toEqual(item['name']);
      expect(row.position).toBe(item['position']);
      expect(await entityOf(theBench(), `regions:${key}`)).toBe(row.id);
      const countries = Array.isArray(item['countries']) ? item['countries'] : [];
      expect(countries.length).toBeGreaterThan(0);
      for (const country of countries) {
        const mapped = await rowsOf<{ region_id: string }>(
          theBench(),
          'select region_id from country_region where country = $1',
          [country],
        );
        expect([country, mapped.map((each) => each.region_id)]).toEqual([country, [row.id]]);
      }
    }
  });

  test('14: two seasons archived through changeState, their history naming the person', async () => {
    for (const item of bundleSeasons(complete, 'archived')) {
      const key = keyOf(item);
      const id = await entityOf(theBench(), `seasons:${key}`);
      const season = await oneOf<{ slug: string; state: string; name: unknown }>(
        theBench(),
        'select slug, state, name from season where id = $1',
        [id],
      );
      expect(season).toEqual({ slug: key, state: 'archived', name: item['name'] });
      const transitions = await rowsOf<{
        from_state: string;
        to_state: string;
        actor_person: string | null;
        actor_system: string | null;
      }>(
        theBench(),
        `select from_state, to_state, actor_person, actor_system from season_transition
          where season_id = $1 order by id`,
        [id],
      );
      expect(transitions).toEqual([
        { from_state: 'draft', to_state: 'archived', actor_person: ANA, actor_system: null },
      ]);
    }
  });

  test('14: one draft season with its costs, words, hero and published questions', async () => {
    const [item] = bundleSeasons(complete, 'draft');
    if (item === undefined) throw new Error('no draft season in the bundle');
    const key = keyOf(item);
    const id = await entityOf(theBench(), `seasons:${key}`);
    const season = await oneOf<{
      slug: string;
      state: string;
      place: unknown;
      hero_asset_id: string | null;
      hero_alt: unknown;
    }>(theBench(), 'select slug, state, place, hero_asset_id, hero_alt from season where id = $1', [
      id,
    ]);
    expect(season.slug).toBe(key);
    expect(season.state).toBe('draft');
    expect(isObject(item['place'])).toBe(true);
    expect(season.place).toEqual(item['place']);

    const costs = await oneOf<{ count: number }>(
      theBench(),
      'select count(*)::int as count from season_cost where season_id = $1',
      [id],
    );
    expect(countOf(item['costs'])).toBeGreaterThan(0);
    expect(costs.count).toBe(countOf(item['costs']));

    const words = await oneOf<{ count: number }>(
      theBench(),
      'select count(*)::int as count from season_state_text where season_id = $1',
      [id],
    );
    expect(countOf(item['words'])).toBeGreaterThan(0);
    expect(words.count).toBe(countOf(item['words']));

    const hero = item['hero'];
    if (!isObject(hero)) throw new Error('the draft season has no hero in the bundle');
    expect(season.hero_alt).toEqual(hero['alt']);
    expect(season.hero_asset_id).not.toBeNull();
    const asset = await oneOf<{ state: string; uploaded_by: string | null }>(
      theBench(),
      'select state, uploaded_by from media_asset where id = $1',
      [season.hero_asset_id],
    );
    expect(asset).toEqual({ state: 'ready', uploaded_by: ANA });

    expect(item['questions']).toBeDefined();
    const definitions = await rowsOf<{ published_by: string | null }>(
      theBench(),
      `select published_by from form_definition where season_id = $1 and status = 'published'`,
      [id],
    );
    expect(definitions.length).toBeGreaterThan(0);
    expect(definitions.map((each) => each.published_by)).toEqual(definitions.map(() => ANA));
  });

  test('14: resources tagged with the archived seasons, published, their PDFs in the public store', async () => {
    const archived = bundleSeasons(complete, 'archived').map((season) => keyOf(season));
    let tagged = 0;
    let pdfs = 0;
    for (const item of itemsOf(complete, 'resources')) {
      const key = keyOf(item);
      const id = await entityOf(theBench(), `resources:${key}`);
      const resource = await oneOf<{ title: unknown; published_at: Date | null }>(
        theBench(),
        'select title, published_at from resource where id = $1',
        [id],
      );
      expect(resource.title).toEqual(item['title']);
      expect([key, resource.published_at !== null]).toEqual([key, item['published'] === true]);

      const slugs = Array.isArray(item['seasons'])
        ? item['seasons'].filter((each) => typeof each === 'string')
        : [];
      const seasons = await rowsOf<{ slug: string }>(
        theBench(),
        `select s.slug from resource_season rs join season s on s.id = rs.season_id
          where rs.resource_id = $1 order by s.slug`,
        [id],
      );
      expect(seasons.map((each) => each.slug)).toEqual([...slugs].sort());
      if (slugs.some((slug) => archived.includes(slug))) tagged += 1;

      // Each PDF of the resource has its copy in the public store, byte for byte.
      const wanted = await Promise.all(
        filesNamed(item).map(async (name) => sha256(await readFile(join(dir, name)))),
      );
      const items = await rowsOf<{ public_name: string | null; visibility: string }>(
        theBench(),
        `select a.public_name, a.visibility from resource_item i join media_asset a on a.id = i.asset_id
          where i.resource_id = $1`,
        [id],
      );
      expect(items).toHaveLength(wanted.length);
      if (item['published'] !== true) continue;
      const copies: string[] = [];
      for (const each of items) {
        expect(each.visibility).toBe('public');
        if (each.public_name === null) throw new Error('a published PDF without a public name');
        copies.push(sha256(await bytesOf(theBench().stores.public, each.public_name)));
      }
      expect(copies.sort()).toEqual([...wanted].sort());
      pdfs += copies.length;
    }
    expect(tagged).toBeGreaterThan(0);
    expect(pdfs).toBeGreaterThan(0);
  });

  test('14: pages published with their pictures', async () => {
    let pictures = 0;
    for (const item of itemsOf(complete, 'pages')) {
      const key = keyOf(item);
      expect(await entityOf(theBench(), `pages:${key}`)).toBe(key);
      const revisions = await publishedRevisions(theBench(), key);
      const current = revisions.at(-1);
      if (current === undefined) throw new Error(`the page ${key} has no published revision`);
      expect(current.published_by).toBe(ANA);
      expect(JSON.stringify(current.blocks)).not.toContain('"file"');
      const assets = assetsNamed(current.blocks);
      expect([key, assets.length]).toEqual([key, filesNamed(item).length]);
      for (const asset of assets) {
        const row = await oneOf<{ state: string; uploaded_by: string | null }>(
          theBench(),
          'select state, uploaded_by from media_asset where id = $1',
          [asset],
        );
        expect(row).toEqual({ state: 'ready', uploaded_by: ANA });
      }
      pictures += assets.length;
    }
    expect(pictures).toBeGreaterThan(0);
  });

  test('14: a contact route to a role', async () => {
    for (const item of itemsOf(complete, 'contactRoutes')) {
      const key = keyOf(item);
      const row = await oneOf<{
        label: unknown;
        addressed_role: string | null;
        addressed_person: string | null;
        position: number;
      }>(
        theBench(),
        'select label, addressed_role, addressed_person, position from contact_route where key = $1',
        [key],
      );
      expect(row.label).toEqual(item['label']);
      expect(row.position).toBe(item['position']);
      expect(row.addressed_person).toBeNull();
      expect(row.addressed_role).not.toBeNull();
      expect(Object.values(item)).toContain(row.addressed_role);
    }
  });

  test('14: redirects, each from its reduced source', async () => {
    for (const item of itemsOf(complete, 'redirects')) {
      const address = new URL(textOf(item, 'from'), 'https://old.example.org');
      const source = redirectSource(address.pathname, address.searchParams);
      if (source === null) throw new Error('a redirect of the bundle has no source');
      const rows = await rowsOf<{ target: string }>(
        theBench(),
        'select target from redirect where source = $1',
        [source],
      );
      expect(rows).toEqual([{ target: textOf(item, 'to') }]);
      expect(await entityOf(theBench(), `redirects:${keyOf(item)}`)).toBe(source);
    }
  });

  test('14: the ledger holds one row for each item of the bundle', async () => {
    const rows = await ledger(theBench());
    expect(rows.map((row) => row.item)).toEqual(itemNames(complete).sort());
    for (const row of rows) expect(row.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  test('14: every audit entry of the run names the person, and one is the run itself', async () => {
    const entries = await rowsOf<{
      action: string;
      actor_person: string | null;
      actor_system: string | null;
    }>(
      theBench(),
      'select action, actor_person, actor_system from audit_event where id > $1 order by id',
      [auditBefore],
    );
    expect(entries.length).toBeGreaterThan(itemNames(complete).length);
    for (const entry of entries) {
      expect([entry.action, entry.actor_person, entry.actor_system]).toEqual([
        entry.action,
        ANA,
        null,
      ]);
    }
    expect(entries.filter((entry) => entry.action === 'content.load')).toHaveLength(1);
  });

  test('ruling 20: each page published writes page.publish, and the questions form_definition.publish, as the person', async () => {
    const entries = await rowsOf<{
      action: string;
      entity: string;
      entity_id: string | null;
      actor_person: string | null;
    }>(
      theBench(),
      `select action, entity, entity_id, actor_person from audit_event
        where id > $1 and action in ('page.publish', 'form_definition.publish')
        order by entity_id`,
      [auditBefore],
    );

    const pages: { action: string; entity: string; entity_id: string; actor_person: string }[] = [];
    for (const item of itemsOf(complete, 'pages')) {
      const current = (await publishedRevisions(theBench(), keyOf(item))).at(-1);
      if (current === undefined) throw new Error(`the page ${keyOf(item)} is not published`);
      pages.push({
        action: 'page.publish',
        entity: 'page_revision',
        entity_id: current.id,
        actor_person: ANA,
      });
    }
    expect(entries.filter((entry) => entry.action === 'page.publish')).toEqual(
      pages.sort((one, other) => one.entity_id.localeCompare(other.entity_id)),
    );

    const [season] = bundleSeasons(complete, 'draft');
    if (season === undefined) throw new Error('no draft season in the bundle');
    const definitions = await rowsOf<{ id: string }>(
      theBench(),
      `select id from form_definition where season_id = $1 and status = 'published' order by id`,
      [await entityOf(theBench(), `seasons:${keyOf(season)}`)],
    );
    expect(definitions).toHaveLength(1);
    expect(entries.filter((entry) => entry.action === 'form_definition.publish')).toEqual(
      definitions.map((definition) => ({
        action: 'form_definition.publish',
        entity: 'form_definition',
        entity_id: definition.id,
        actor_person: ANA,
      })),
    );
  });

  describe('15: a second load of the same bundle', () => {
    interface State {
      seasons: unknown[];
      revisions: unknown[];
      resources: unknown[];
      routes: unknown[];
      regions: unknown[];
      redirects: unknown[];
      ledger: LedgerRow[];
      counts: Record<string, number>;
      publicKeys: string[];
    }

    async function state(): Promise<State> {
      const bench = theBench();
      return {
        seasons: await rowsOf(bench, 'select id, version, state from season order by id'),
        revisions: await rowsOf(
          bench,
          `select p.key, count(*)::int as count, max(r.number) as number
             from page_revision r join page p on p.id = r.page_id group by p.key order by p.key`,
        ),
        resources: await rowsOf(
          bench,
          'select id, version, published_at from resource order by id',
        ),
        routes: await rowsOf(bench, 'select key, version from contact_route order by key'),
        regions: await rowsOf(bench, 'select key, name, position from region order by key'),
        redirects: await rowsOf(
          bench,
          'select source, target, created_at from redirect order by source',
        ),
        ledger: await ledger(bench),
        counts: await counts(bench),
        publicKeys: await keysOf(bench.publicDir),
      };
    }

    let before: State;
    let after: State;
    let findings: Finding[];
    let auditBeforeSecond: number;

    beforeAll(async () => {
      before = await state();
      auditBeforeSecond = await lastAuditId(theBench());
      findings = await load(theBench(), dir);
      after = await state();
    }, LONG_TIMEOUT);

    test('15: leaves versions, revision counts and the ledger as they were', () => {
      expect(after.seasons).toEqual(before.seasons);
      expect(after.revisions).toEqual(before.revisions);
      expect(after.resources).toEqual(before.resources);
      expect(after.routes).toEqual(before.routes);
      expect(after.regions).toEqual(before.regions);
      expect(after.redirects).toEqual(before.redirects);
      expect(after.ledger).toEqual(before.ledger);
      expect(after.publicKeys).toEqual(before.publicKeys);
      const { audit_event: auditAfter, ...restAfter } = after.counts;
      const { audit_event: auditCountBefore, ...restBefore } = before.counts;
      expect(restAfter).toEqual(restBefore);
      // The run's own entry is the one audit entry a run that changed nothing may add.
      expect((auditAfter ?? 0) - (auditCountBefore ?? 0)).toBeLessThanOrEqual(1);
    });

    test('15: writes no audit entry but the run of its own', async () => {
      const entries = await rowsOf<{ action: string }>(
        theBench(),
        'select action from audit_event where id > $1',
        [auditBeforeSecond],
      );
      expect(entries.filter((entry) => entry.action !== 'content.load')).toEqual([]);
    });

    test('15: reports every item unchanged', () => {
      expect(exitsWithOne(findings), lines(findings)).toBe(false);
      for (const name of itemNames(complete)) {
        const [section, key] = name.split(':');
        expect(
          findings.filter((finding: Finding) => finding.section === section && finding.key === key),
          name,
        ).toEqual([expect.objectContaining({ level: 'unchanged', section, key })]);
      }
      const keyed = findings.filter((finding: Finding) => finding.key !== undefined);
      expect(keyed.map((finding) => finding.level)).toEqual(keyed.map(() => 'unchanged'));
    });
  });

  describe('16: a bundle changed in one page, one resource and one season', () => {
    let changed: JsonObject;
    let pageKey: string;
    let resourceKey: string;
    let seasonKey: string;
    let revisionsBefore: RevisionRow[];
    let resourceBefore: { version: number; published_at: Date | null };
    let seasonBefore: unknown;
    let findings: Finding[];

    beforeAll(async () => {
      changed = clone(complete);
      const [page] = itemsOf(changed, 'pages');
      const [resource] = itemsOf(changed, 'resources');
      const [left] = unreferencedSeasons(changed);
      if (page === undefined || resource === undefined || left === undefined) {
        throw new Error('the bundle has no page, resource or unreferenced season to change');
      }
      pageKey = keyOf(page);
      resourceKey = keyOf(resource);
      seasonKey = left;
      expect(reviseFirstText(page['blocks'])).toBe(true);
      expect(reviseFirstText(resource['title'])).toBe(true);
      changed['seasons'] = itemsOf(changed, 'seasons').filter(
        (season) => keyOf(season) !== seasonKey,
      );

      const bench = theBench();
      revisionsBefore = await publishedRevisions(bench, pageKey);
      const resourceId = await entityOf(bench, `resources:${resourceKey}`);
      resourceBefore = await oneOf(
        bench,
        'select version, published_at from resource where id = $1',
        [resourceId],
      );
      seasonBefore = await oneOf(
        bench,
        'select id, version, state, name from season where slug = $1',
        [seasonKey],
      );
      findings = await load(bench, await writeBundle(changed));
    }, LONG_TIMEOUT);

    test('16: the changed page gets a new published revision holding the new text', async () => {
      const revisions = await publishedRevisions(theBench(), pageKey);
      expect(revisions).toHaveLength(revisionsBefore.length + 1);
      const current = revisions.at(-1);
      expect(current?.published_by).toBe(ANA);
      expect(JSON.stringify(current?.blocks)).toContain(' Revised');
      expect(findings).toContainEqual(
        expect.objectContaining({ level: 'updated', section: 'pages', key: pageKey }),
      );
    });

    test('16: the changed resource is updated and published again', async () => {
      const bench = theBench();
      const resourceId = await entityOf(bench, `resources:${resourceKey}`);
      const after = await oneOf<{ version: number; title: unknown; published_at: Date | null }>(
        bench,
        'select version, title, published_at from resource where id = $1',
        [resourceId],
      );
      const [resource] = itemsOf(changed, 'resources');
      expect(after.title).toEqual(resource?.['title']);
      expect(after.version).toBeGreaterThan(resourceBefore.version);
      expect(after.published_at).not.toBeNull();
      expect(findings).toContainEqual(
        expect.objectContaining({ level: 'updated', section: 'resources', key: resourceKey }),
      );
    });

    test('16: the season left out is untouched and reported absent', async () => {
      const after = await oneOf(
        theBench(),
        'select id, version, state, name from season where slug = $1',
        [seasonKey],
      );
      expect(after).toEqual(seasonBefore);
      expect(findings).toContainEqual(
        expect.objectContaining({ level: 'absent', section: 'seasons', key: seasonKey }),
      );
    });

    test('16: the items not changed are reported unchanged, and nothing would exit 1', () => {
      expect(exitsWithOne(findings), lines(findings)).toBe(false);
      for (const item of itemsOf(changed, 'regions')) {
        expect(findings).toContainEqual(
          expect.objectContaining({ level: 'unchanged', section: 'regions', key: keyOf(item) }),
        );
      }
    });
  });
});

describe('acceptance 17 and 18: refusals, a failed picture and a dry run', () => {
  let bench: Bench | undefined;

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  beforeAll(async () => {
    bench = await makeBench();
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  /** Runs the tool's command as its operator would, and gives its exit code and output. */
  function runTool(args: readonly string[]): Promise<{ code: number; output: string }> {
    const current = theBench();
    return new Promise((resolve) => {
      execFile(
        process.execPath,
        [MAIN, ...args],
        {
          env: {
            PATH: process.env['PATH'] ?? '',
            DATABASE_APP_URL: current.database.urls.app,
            FILES_PRIVATE_DIR: current.privateDir,
            FILES_PUBLIC_DIR: current.publicDir,
            CONTENT_LOAD_WAIT_SECONDS: '60',
          },
          timeout: 120_000,
        },
        (error, stdout, stderr) => {
          const code =
            error === null ? 0 : typeof error.code === 'number' ? error.code : Number.NaN;
          resolve({ code, output: `${stdout}${stderr}` });
        },
      );
    });
  }

  async function nothingWritten(before: Record<string, number>): Promise<void> {
    expect(await counts(theBench())).toEqual(before);
    expect(await keysOf(theBench().privateDir)).toEqual([]);
    expect(await keysOf(theBench().publicDir)).toEqual([]);
  }

  test(
    '17: --as the seeded Coordinator of a season exits 1 before any write',
    async () => {
      const dir = await writeBundle(complete);
      const before = await counts(theBench());
      const run = await runTool(['load', dir, '--as', SAM]);
      expect(run.code, run.output).toBe(1);
      await nothingWritten(before);
    },
    LONG_TIMEOUT,
  );

  test(
    '17: --as a text that is no id exits 2',
    async () => {
      const dir = await writeBundle(complete);
      const before = await counts(theBench());
      const run = await runTool(['load', dir, '--as', 'not-a-person']);
      expect(run.code, run.output).toBe(2);
      await nothingWritten(before);
    },
    LONG_TIMEOUT,
  );

  test(
    '17: a bundle that needs inbox.manage, with a person who holds it only when addressed, exits 1 before any write',
    async () => {
      // A Treasurer of the organisation holds inbox.manage under `addressed_to_actor` only (P1-09).
      const treasurer = await asAdmin(theBench(), async (client) => {
        const person = await client.query<{ id: string }>(
          `insert into person (given_name, family_name, source) values ('Tess', 'Example', 'staff')
           returning id`,
        );
        const id = person.rows[0]?.id;
        if (id === undefined) throw new Error('no person');
        await client.query(
          `insert into role_assignment (person_id, role, scope_type, reason, active)
           values ($1, 'treasurer', 'org', 'Invented for a test', true)`,
          [id],
        );
        return id;
      });
      const routesOnly: JsonObject = Object.fromEntries(
        Object.entries(complete).filter(
          ([name]) => name === 'contactRoutes' || !(SECTIONS as readonly string[]).includes(name),
        ),
      );
      expect(itemsOf(routesOnly, 'contactRoutes').length).toBeGreaterThan(0);
      const dir = await writeBundle(routesOnly);
      const before = await counts(theBench());

      const run = await runTool(['load', dir, '--as', treasurer]);

      expect(run.code, run.output).toBe(1);
      await nothingWritten(before);
      for (const item of itemsOf(routesOnly, 'contactRoutes')) {
        const label = item['label'];
        if (!isObject(label)) continue;
        for (const text of Object.values(label)) {
          if (typeof text === 'string') expect(run.output).not.toContain(text);
        }
      }
    },
    LONG_TIMEOUT,
  );

  test(
    '18: --dry-run writes no row and no file',
    async () => {
      const dir = await writeBundle(complete);
      const before = await counts(theBench());
      await load(theBench(), dir, { dryRun: true });
      await nothingWritten(before);
    },
    LONG_TIMEOUT,
  );

  test(
    '18: a picture that processing marks failed leaves its page unpublished, publishes the rest, and exits 1',
    async () => {
      const heroFiles = new Set(filesNamed(complete['seasons']));
      const pages = itemsOf(complete, 'pages');
      const victim = pages.find((page) => filesNamed(page).some((name) => !heroFiles.has(name)));
      if (victim === undefined) throw new Error('no page of the bundle has a picture of its own');
      const victimKey = keyOf(victim);
      const brokenName = filesNamed(victim).find((name) => !heroFiles.has(name));
      if (brokenName === undefined) throw new Error('no picture to break');
      const others = pages.filter((page) => keyOf(page) !== victimKey).map((page) => keyOf(page));
      expect(others.length).toBeGreaterThan(0);

      const victimBefore = await publishedRevisions(theBench(), victimKey);
      const othersBefore = new Map<string, number>();
      for (const key of others) {
        othersBefore.set(key, (await publishedRevisions(theBench(), key)).length);
      }

      const dir = await writeBundle(complete, new Set([brokenName]));
      const findings = await load(theBench(), dir);

      expect(exitsWithOne(findings), lines(findings)).toBe(true);
      expect(
        findings.some(
          (finding: Finding) =>
            finding.section === 'pages' &&
            finding.key === victimKey &&
            FAILING.includes(finding.level),
        ),
        lines(findings),
      ).toBe(true);
      // The load refuses the page itself, naming the picture's field and the processing's state, before
      // it asks publishPage, whose own refusal of a failed asset names neither.
      expect(
        findings.some(
          (finding: Finding) =>
            finding.section === 'pages' &&
            finding.key === victimKey &&
            finding.code === 'failed' &&
            finding.field?.endsWith('.file') === true,
        ),
        lines(findings),
      ).toBe(true);
      expect(await publishedRevisions(theBench(), victimKey)).toEqual(victimBefore);

      const failed = await rowsOf<{ state: string }>(
        theBench(),
        `select state from media_asset where state = 'failed'`,
      );
      expect(failed).toHaveLength(1);

      for (const key of others) {
        const revisions = await publishedRevisions(theBench(), key);
        expect([key, revisions.length]).toEqual([key, (othersBefore.get(key) ?? 0) + 1]);
        expect(revisions.at(-1)?.published_by).toBe(ANA);
      }
    },
    LONG_TIMEOUT,
  );
});

/** A media asset as the reads of rulings 21 and 22 compare it. */
interface AssetRow {
  id: string;
  hash: string;
  uploaded_by: string | null;
  visibility: string;
}

async function assetsOf(bench: Bench, ids: readonly string[]): Promise<AssetRow[]> {
  return rowsOf<AssetRow>(
    bench,
    'select id, hash, uploaded_by, visibility from media_asset where id = any($1::uuid[]) order by id',
    [ids],
  );
}

// Ruling 21 (docs/slices/P1-15.md, "After the review: part 1"): an asset is reused only when this tool's
// ledger made it. Before the first load an editor uploads a picture with the bytes of a page's picture, and
// an applicant a private document with the bytes of a resource's PDF; the load takes neither, and uploads
// both files as the person of `--as`.
describe('ruling 21: a file is reused only when the ledger made it', () => {
  let bench: Bench | undefined;
  let dir: string;
  let pageKey: string;
  let pictureName: string;
  let resourceKey: string;
  let pdfName: string;
  let editorAsset: string;
  let applicantAsset: string;
  let findings: Finding[];

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  /** Uploads a file of the bundle as `person`, in the way an editor's or an applicant's upload goes. */
  async function uploadAs(name: string, kind: 'image' | 'pdf', person: string): Promise<string> {
    const current = theBench();
    const body = await readFile(join(dir, name));
    const accepted = await withClient(current.database.urls.app, (client) =>
      acceptUpload({
        client,
        store: current.stores.private,
        body,
        kinds: [kind],
        name: 'example-upload',
        uploadedBy: person,
      }),
    );
    return accepted.id;
  }

  beforeAll(async () => {
    bench = await makeBench();
    const current = bench;
    dir = await writeBundle(complete);

    const heroFiles = new Set(filesNamed(complete['seasons']));
    const page = itemsOf(complete, 'pages').find((each) =>
      filesNamed(each).some((name) => !heroFiles.has(name)),
    );
    const resource = itemsOf(complete, 'resources').find(
      (each) => each['published'] === true && filesNamed(each).length > 0,
    );
    if (page === undefined || resource === undefined) {
      throw new Error('the bundle has no page picture or published resource file to copy');
    }
    pageKey = keyOf(page);
    resourceKey = keyOf(resource);
    const picture = filesNamed(page).find((name) => !heroFiles.has(name));
    const pdf = filesNamed(resource)[0];
    if (picture === undefined || pdf === undefined) throw new Error('no file to copy');
    pictureName = picture;
    pdfName = pdf;

    editorAsset = await uploadAs(pictureName, 'image', DAN);
    await processing(current)();
    applicantAsset = await uploadAs(pdfName, 'pdf', LUCIA);
    await asAdmin(current, async (client) => {
      const application = await client.query<{ id: string }>(
        'select id from application where person_id = $1 order by created_at limit 1',
        [LUCIA],
      );
      const id = application.rows[0]?.id;
      if (id === undefined) throw new Error('the seed gives the applicant no application');
      await client.query(
        `insert into document (application_id, question_key, asset_id, uploaded_by)
         values ($1, 'qdocument01', $2, $3)`,
        [id, applicantAsset, LUCIA],
      );
    });
    const [editor] = await assetsOf(current, [editorAsset]);
    expect(editor?.uploaded_by).toBe(DAN);

    findings = await load(current, dir);
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  test('the load reports nothing that would exit 1', () => {
    expect(exitsWithOne(findings), lines(findings)).toBe(false);
  });

  test("the page's picture is the person's upload, not the editor's asset with the same bytes", async () => {
    const current = (await publishedRevisions(theBench(), pageKey)).at(-1);
    if (current === undefined) throw new Error('the page is not published');
    const used = await assetsOf(theBench(), assetsNamed(current.blocks));
    const wanted = sha256(await readFile(join(dir, pictureName)));
    const copies = used.filter((asset) => asset.hash === wanted);
    expect(copies).toHaveLength(1);
    expect(copies[0]?.id).not.toBe(editorAsset);
    expect(copies[0]?.uploaded_by).toBe(ANA);
    const [editor] = await assetsOf(theBench(), [editorAsset]);
    expect(editor).toMatchObject({ uploaded_by: DAN, visibility: 'private' });
  });

  test("the resource's PDF is the person's upload, not the applicant's private document", async () => {
    const id = await entityOf(theBench(), `resources:${resourceKey}`);
    const items = await rowsOf<{ asset_id: string }>(
      theBench(),
      'select asset_id from resource_item where resource_id = $1 and asset_id is not null',
      [id],
    );
    const used = await assetsOf(
      theBench(),
      items.map((item) => item.asset_id),
    );
    const wanted = sha256(await readFile(join(dir, pdfName)));
    const copies = used.filter((asset) => asset.hash === wanted);
    expect(copies).toHaveLength(1);
    expect(copies[0]?.id).not.toBe(applicantAsset);
    expect(copies[0]).toMatchObject({ uploaded_by: ANA, visibility: 'public' });
    const [applicant] = await assetsOf(theBench(), [applicantAsset]);
    expect(applicant).toMatchObject({ uploaded_by: LUCIA, visibility: 'private' });
    const shown = await rowsOf<{ public_name: string | null }>(
      theBench(),
      'select public_name from media_asset where id = $1',
      [applicantAsset],
    );
    expect(shown).toEqual([{ public_name: null }]);
  });

  describe('a later run of a bundle with that page changed', () => {
    let assetsBefore: number;
    let pictureBefore: string | undefined;
    let changedFindings: Finding[];

    beforeAll(async () => {
      const current = theBench();
      const wanted = sha256(await readFile(join(dir, pictureName)));
      const revision = (await publishedRevisions(current, pageKey)).at(-1);
      const used = await assetsOf(current, assetsNamed(revision?.blocks));
      pictureBefore = used.find((asset) => asset.hash === wanted)?.id;
      assetsBefore = (await counts(current))['media_asset'] ?? 0;

      const changed = clone(complete);
      const page = itemsOf(changed, 'pages').find((each) => keyOf(each) === pageKey);
      if (page === undefined) throw new Error('no page');
      expect(reviseFirstText(page['blocks'])).toBe(true);
      changedFindings = await load(current, await writeBundle(changed));
    }, LONG_TIMEOUT);

    test('reuses the asset the ledger made, and uploads nothing', async () => {
      expect(exitsWithOne(changedFindings), lines(changedFindings)).toBe(false);
      expect(changedFindings).toContainEqual(
        expect.objectContaining({ level: 'updated', section: 'pages', key: pageKey }),
      );
      const current = theBench();
      const wanted = sha256(await readFile(join(dir, pictureName)));
      const revision = (await publishedRevisions(current, pageKey)).at(-1);
      const used = await assetsOf(current, assetsNamed(revision?.blocks));
      expect(pictureBefore).toBeDefined();
      expect(used.find((asset) => asset.hash === wanted)?.id).toBe(pictureBefore);
      expect((await counts(current))['media_asset']).toBe(assetsBefore);
    });
  });
});

// Ruling 22: a page whose current published revision holds the bundle's blocks is not published again, and
// each item's ledger row is written as soon as the item is whole. A run stopped after a page's publication
// and before its ledger row is stood in for by deleting that row, as the superuser.
describe('ruling 22: a page already published as the bundle has it', () => {
  let bench: Bench | undefined;
  let dir: string;
  let pageKey: string;
  let revisionsBefore: RevisionRow[];
  let assetsBefore: number;
  let ledgerBefore: LedgerRow | undefined;
  let findings: Finding[];

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  beforeAll(async () => {
    bench = await makeBench();
    const current = bench;
    dir = await writeBundle(complete);
    const first = await load(current, dir);
    expect(exitsWithOne(first), lines(first)).toBe(false);

    const page = itemsOf(complete, 'pages').find((each) => filesNamed(each).length > 0);
    if (page === undefined) throw new Error('no page of the bundle has a picture');
    pageKey = keyOf(page);
    revisionsBefore = await publishedRevisions(current, pageKey);
    assetsBefore = (await counts(current))['media_asset'] ?? 0;
    ledgerBefore = (await ledger(current)).find((row) => row.item === `pages:${pageKey}`);
    await asAdmin(current, (client) =>
      client.query('delete from content_load where item = $1', [`pages:${pageKey}`]),
    );

    findings = await load(current, dir);
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  test('the next run gives the page no second revision and uploads no file again', async () => {
    expect(exitsWithOne(findings), lines(findings)).toBe(false);
    expect(await publishedRevisions(theBench(), pageKey)).toEqual(revisionsBefore);
    expect((await counts(theBench()))['media_asset']).toBe(assetsBefore);
  });

  test('the next run records the page in the ledger again', async () => {
    expect(ledgerBefore).toBeDefined();
    const row = (await ledger(theBench())).find((each) => each.item === `pages:${pageKey}`);
    expect(row).toMatchObject({
      entity: 'page',
      entity_id: pageKey,
      digest: ledgerBefore?.digest,
    });
    expect(findings).toContainEqual(
      expect.objectContaining({ section: 'pages', key: pageKey, level: 'created' }),
    );
  });
});

/**
 * docs/slices/P1-21.md, "The season's place": `updateSeason` writes every column of a season, and a bundle may leave
 * the place out, which a person of the staff types in the editor.
 */
describe('the place of a season a bundle loads again', () => {
  let bench: Bench | undefined;

  function theBench(): Bench {
    if (bench === undefined) throw new Error('no bench');
    return bench;
  }

  beforeAll(async () => {
    bench = await makeBench();
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await dropBench(bench);
  }, LONG_TIMEOUT);

  /** Loads the draft season alone, its name and dates only, with what `changes` says; gives its place. */
  async function placeAfter(changes: JsonObject): Promise<unknown> {
    const [item] = bundleSeasons(complete, 'draft');
    if (item === undefined) throw new Error('no draft season in the bundle');
    const season = Object.fromEntries(
      Object.entries(item).filter(
        ([name]) => !['place', 'costs', 'words', 'hero', 'questions'].includes(name),
      ),
    );
    const bundle: JsonObject = { format: 1, seasons: [{ ...season, ...changes }] };
    const findings = await load(theBench(), await writeBundle(bundle));
    expect(exitsWithOne(findings), lines(findings)).toBe(false);
    expect(findings.map((finding) => finding.level)).not.toContain('unchanged');
    const row = await oneOf<{ place: unknown }>(
      theBench(),
      'select place from season where id = $1',
      [await entityOf(theBench(), `seasons:${keyOf(item)}`)],
    );
    return row.place;
  }

  async function typedByStaff(place: JsonObject): Promise<void> {
    const [item] = bundleSeasons(complete, 'draft');
    const id = await entityOf(theBench(), `seasons:${item === undefined ? '' : keyOf(item)}`);
    await withClient(theBench().database.urls.admin, (client) =>
      withContext(
        client,
        {
          actor: {
            person: ANA,
            purpose: 'seasons.manage',
            permissions: ['seasons.manage'],
            regions: [],
            seasons: [],
            teams: [],
          },
        },
        (inner) =>
          inner.query('update season set place = $2::jsonb, version = version + 1 where id = $1', [
            id,
            JSON.stringify(place),
          ]),
      ),
    );
  }

  test(
    'is kept when the bundle does not name it, written when it does, and cleared by null',
    async () => {
      const typed = { en: 'Example Valley', ro: 'Valea Exemplu' };
      expect(await placeAfter({})).toBeNull();
      await typedByStaff(typed);
      expect(await placeAfter({ name: { en: 'Example mission renamed' } })).toEqual(typed);
      const given = { en: 'Example Hills', ro: 'Dealurile Exemplu', es: 'Colinas Ejemplo' };
      expect(await placeAfter({ place: given })).toEqual(given);
      expect(await placeAfter({ place: null })).toBeNull();
    },
    LONG_TIMEOUT,
  );
});
