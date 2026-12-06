import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';

// Test 20 (docs/slices/P0-10.md, decision 12): a kind's helper module is the only source file that names
// its table.

const REPOSITORY = fileURLToPath(new URL('../../../', import.meta.url));

// Each C3 table (docs/plan/03-data-and-permissions.md §2) and the one source file that may name it.
const HELPER_OF: Readonly<Record<string, string>> = {
  application_medical: 'packages/db/src/c3/medical.ts',
  application_guardian: 'packages/db/src/c3/guardian.ts',
  application_pastor: 'packages/db/src/c3/pastor.ts',
  application_note: 'packages/db/src/c3/note.ts',
  application_sensitive_answer: 'packages/db/src/c3/sensitive-answer.ts',
};

const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|astro|sql)$/;
/** Directories that hold no source of the platform, wherever they are. */
const NEVER_SOURCE = new Set(['node_modules', 'dist', '.astro']);
/** The trees that hold sources: the root `tests` holds the browser tests, which are tests. */
const ROOTS = ['apps', 'packages', 'tools'];

/**
 * A directory left out by its place, not by its name alone: the migrations of the database, which name
 * the tables they make, and the tests of a workspace. A directory called `test` or `migrations` anywhere
 * else is read like any other.
 */
function leftOut(name: string): boolean {
  return (
    name === 'packages/db/migrations' ||
    /^(?:apps|packages)\/[^/]+\/(?:test|tests|__tests__)$/.test(name)
  );
}

// The source files under a directory of a tree, tests left out, each with its path from the root.
function sourcesUnder(root: string, directory: string): { file: string; name: string }[] {
  const found: { file: string; name: string }[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    const name = relative(root, file).split(sep).join('/');
    if (entry.isDirectory()) {
      if (!NEVER_SOURCE.has(entry.name) && !leftOut(name)) found.push(...sourcesUnder(root, file));
    } else if (SOURCE_FILE.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      found.push({ file, name });
    }
  }
  return found;
}

// Every source file of a tree, read once.
function sourcesOf(root: string): { name: string; text: string }[] {
  const sources: { name: string; text: string }[] = [];
  for (const top of ROOTS) {
    let files: { file: string; name: string }[];
    try {
      files = sourcesUnder(root, join(root, top));
    } catch {
      continue;
    }
    for (const { file, name } of files) sources.push({ name, text: readFileSync(file, 'utf8') });
  }
  return sources;
}

/**
 * The two lists of the database package that name every table, a C3 one included: the tables as the
 * database has them, and the class of each (docs/slices/P1-12.md, "As built: the migrations"). Neither
 * holds a statement; what the first one exports for a C3 table is watched below.
 */
const SCHEMA_LIST = 'packages/db/src/schema.ts';
const TABLE_LISTS = new Set([SCHEMA_LIST, 'packages/db/src/classes.ts']);

// The files that name a C3 table outside the helper module of that table, as `file: table` lines. A name
// is looked for in any case: the database reads `APPLICATION_MEDICAL` as the same table. A name put
// together when the code runs is not found by reading the sources.
function misplacedTableNames(root: string): string[] {
  const misplaced: string[] = [];
  for (const { name, text } of sourcesOf(root)) {
    if (TABLE_LISTS.has(name)) continue;
    for (const [table, helper] of Object.entries(HELPER_OF)) {
      if (name !== helper && new RegExp(`\\b${table}\\b`, 'i').test(text)) {
        misplaced.push(`${name}: ${table}`);
      }
    }
  }
  return misplaced;
}

/** `application_medical` as the list of tables exports it: `applicationMedical`. */
function exportOf(table: string): string {
  return table.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

// The files other than the list of tables that name what it exports for a C3 table, as `file: export`
// lines: a query built from that export would reach the table without its helper.
function usesOfTableExports(root: string): string[] {
  const uses: string[] = [];
  for (const { name, text } of sourcesOf(root)) {
    if (name === SCHEMA_LIST) continue;
    for (const table of Object.keys(HELPER_OF)) {
      if (new RegExp(`\\b${exportOf(table)}\\b`).test(text))
        uses.push(`${name}: ${exportOf(table)}`);
    }
  }
  return uses;
}

// The files of a directory that import something under a `c3` directory or module.
function importsOfC3(root: string): string[] {
  const importing: string[] = [];
  const pattern = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"`][^'"`]*\bc3\b[^'"`]*['"`]/;
  let files: { file: string; name: string }[];
  try {
    files = sourcesUnder(root, root);
  } catch {
    return importing;
  }
  for (const { file, name } of files) {
    if (pattern.test(readFileSync(file, 'utf8'))) importing.push(name);
  }
  return importing;
}

const C3_DIRECTORY = 'packages/db/src/c3/';
/** The two files that may name the function that opens: where it is, and the helper that calls it. */
const MAY_OPEN = new Set([`${C3_DIRECTORY}sealing.ts`, `${C3_DIRECTORY}helper.ts`]);

// The files that reach for opening without a record: one outside the directory of the helpers that names
// the sealing module, and one other than the two above that names the function that opens.
function reachesForOpening(root: string): string[] {
  const reaching: string[] = [];
  for (const { name, text } of sourcesOf(root)) {
    if (!name.startsWith(C3_DIRECTORY) && text.includes('c3/sealing')) {
      reaching.push(`${name}: the sealing module`);
    }
    if (!MAY_OPEN.has(name) && /\bopenSealed\b/.test(text)) {
      reaching.push(`${name}: openSealed`);
    }
  }
  return reaching;
}

const planted: string[] = [];

afterEach(() => {
  for (const directory of planted.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function plantedTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'c3-sources-'));
  planted.push(root);
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

describe('the sources that name a C3 table', () => {
  test('are the helper module of that table alone, outside migrations and tests', () => {
    expect(misplacedTableNames(REPOSITORY)).toEqual([]);
  });

  test('scan the places they claim to: the packages, the apps and the tools hold source files', () => {
    const names = sourcesOf(REPOSITORY).map((source) => source.name);
    expect(names.filter((name) => name.startsWith('packages/')).length).toBeGreaterThan(20);
    expect(names.filter((name) => name.startsWith('apps/')).length).toBeGreaterThan(5);
    expect(names.filter((name) => name.startsWith('tools/')).length).toBeGreaterThan(0);
    // The helpers themselves are read, and no test and no migration is.
    expect(names).toContain('packages/db/src/c3/medical.ts');
    expect(names.some((name) => /\.(?:test|spec)\./.test(name))).toBe(false);
    expect(names.some((name) => name.startsWith('packages/db/migrations/'))).toBe(false);
    expect(names.some((name) => name.startsWith('packages/db/test/'))).toBe(false);
  });

  test('fail the check when a file elsewhere names one of the five tables', () => {
    for (const table of Object.keys(HELPER_OF)) {
      const root = plantedTree({
        'packages/db/src/c3/medical.ts': "export const t = 'application_medical';\n",
        'packages/db/src/other.ts': `export const query = 'select * from ${table}';\n`,
      });
      const found = misplacedTableNames(root);
      expect(found, table).toContain(`packages/db/src/other.ts: ${table}`);
    }
  });

  test('fail the check when a helper module names the table of another kind', () => {
    const root = plantedTree({
      'packages/db/src/c3/medical.ts': "export const t = 'application_guardian';\n",
    });
    expect(misplacedTableNames(root)).toEqual([
      'packages/db/src/c3/medical.ts: application_guardian',
    ]);
  });

  test('pass the check on a helper module, a migration and a test that name their table', () => {
    const root = plantedTree({
      'packages/db/src/c3/medical.ts': "export const t = 'application_medical';\n",
      'packages/db/migrations/0099_x.sql': 'create table application_medical (id int);\n',
      'packages/db/test/x.test.ts': "export const t = 'application_pastor';\n",
      'apps/web/node_modules/y/index.js': "export const t = 'application_note';\n",
    });
    expect(misplacedTableNames(root)).toEqual([]);
  });
});

// Added with the tables themselves (docs/slices/P1-12.md, "As built: the migrations").
describe('the two lists that name every table', () => {
  test('may name a C3 table, and nothing else of the package may', () => {
    const root = plantedTree({
      'packages/db/src/schema.ts': "export const applicationMedical = 'application_medical';\n",
      'packages/db/src/classes.ts': "export const classes = { application_pastor: 'C3' };\n",
      'packages/db/src/queries.ts': "export const q = 'select 1 from application_pastor';\n",
    });
    expect(misplacedTableNames(root)).toEqual(['packages/db/src/queries.ts: application_pastor']);
  });

  test('what the list of tables exports for a C3 table is named by no other source', () => {
    expect(usesOfTableExports(REPOSITORY)).toEqual([]);
  });

  test('fail the check when a source names such an export, a helper module included', () => {
    const root = plantedTree({
      'packages/db/src/schema.ts': "export const applicationGuardian = 'application_guardian';\n",
      'packages/db/src/c3/guardian.ts': "import { applicationGuardian } from '../schema.ts';\n",
      'apps/app/src/x.ts': "import { applicationSensitiveAnswer } from '@platform/db/schema';\n",
    });
    expect(usesOfTableExports(root).sort()).toEqual([
      'apps/app/src/x.ts: applicationSensitiveAnswer',
      'packages/db/src/c3/guardian.ts: applicationGuardian',
    ]);
  });
});

// Added after the review of the slice (docs/slices/P0-10.md, "After the review").
describe('the sources that name a C3 table, however and wherever they do', () => {
  test('a name in capitals, which the database reads as the same table', () => {
    const root = plantedTree({
      'packages/x/src/a.ts': "export const q = 'select * from APPLICATION_MEDICAL';\n",
      'packages/x/src/b.ts': "export const q = 'select * from Application_Pastor';\n",
    });
    expect(misplacedTableNames(root).sort()).toEqual([
      'packages/x/src/a.ts: application_medical',
      'packages/x/src/b.ts: application_pastor',
    ]);
  });

  test('a file of the tools', () => {
    const root = plantedTree({
      'tools/db/x.ts': "export const q = 'delete from application_note';\n",
    });
    expect(misplacedTableNames(root)).toEqual(['tools/db/x.ts: application_note']);
  });

  test('a directory called test or migrations that is not the tests of a workspace or the migrations of the database', () => {
    const root = plantedTree({
      'packages/x/src/test/helper.ts': "export const t = 'application_guardian';\n",
      'apps/app/src/migrations/y.ts': "export const t = 'application_guardian';\n",
      'packages/x/migrations/0001.sql': 'select 1 from application_guardian;\n',
      'tools/test/z.ts': "export const t = 'application_guardian';\n",
    });
    expect(misplacedTableNames(root).sort()).toEqual([
      'apps/app/src/migrations/y.ts: application_guardian',
      'packages/x/migrations/0001.sql: application_guardian',
      'packages/x/src/test/helper.ts: application_guardian',
      'tools/test/z.ts: application_guardian',
    ]);
  });

  test('but not the tests of a workspace, nor the migrations of the database', () => {
    const root = plantedTree({
      'packages/x/test/support/tables.ts': "export const t = 'application_medical';\n",
      'apps/app/test/a.ts': "export const t = 'application_medical';\n",
      'packages/db/migrations/0099_x.sql': 'create table application_medical (id int);\n',
    });
    expect(misplacedTableNames(root)).toEqual([]);
  });
});

describe('opening a sealed value without a record of it', () => {
  test('is not within reach of an import of the package', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPOSITORY, 'packages/db/package.json'), 'utf8'),
    ) as { exports: Record<string, string> };
    const exported = Object.values(manifest.exports);
    expect(exported).toContain('./src/c3/core.ts');
    expect(exported).not.toContain('./src/c3/sealing.ts');
    expect(Object.keys(manifest.exports).some((name) => name.includes('*'))).toBe(false);
  });

  test('no source outside the helpers names the sealing module or the function that opens', () => {
    expect(reachesForOpening(REPOSITORY)).toEqual([]);
  });

  test('a planted source that does either is found', () => {
    const root = plantedTree({
      'packages/db/src/c3/sealing.ts': 'export function openSealed() {}\n',
      'packages/db/src/c3/helper.ts': "import { openSealed } from './sealing.ts';\n",
      'packages/db/src/c3/medical.ts': "import { openSealed } from './sealing.ts';\n",
      'packages/db/src/other.ts': "import { seal } from './c3/sealing.ts';\n",
      'apps/app/src/a.ts': "import { openSealed } from '../../../packages/db/src/c3/sealing.ts';\n",
      'tools/b.ts': 'const { openSealed } = await import(`@platform/db/c3/core`);\n',
    });
    expect(reachesForOpening(root).sort()).toEqual([
      'apps/app/src/a.ts: openSealed',
      'apps/app/src/a.ts: the sealing module',
      'packages/db/src/c3/medical.ts: openSealed',
      'packages/db/src/other.ts: the sealing module',
      'tools/b.ts: openSealed',
    ]);
  });
});

describe('the web service and the C3 helpers', () => {
  test('no source under apps/web imports packages/db/src/c3', () => {
    expect(importsOfC3(join(REPOSITORY, 'apps/web'))).toEqual([]);
  });

  test('the import check finds a planted import of the helpers', () => {
    const root = plantedTree({
      'src/a.ts': "import { medical } from '../../../packages/db/src/c3/medical.ts';\n",
      'src/b.ts': "const m = await import('@platform/db/c3');\n",
      'src/c.ts': "import { x } from './elsewhere.ts';\n",
      // Added after the review: an import written with a template literal.
      'src/d.ts': 'const m = await import(`@platform/db/c3/medical`);\n',
    });
    expect(importsOfC3(root).sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/d.ts']);
  });
});
