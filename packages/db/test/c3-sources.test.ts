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
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  '.astro',
  'test',
  'tests',
  '__tests__',
  'migrations',
]);

function sourcesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) found.push(...sourcesUnder(path));
    } else if (SOURCE_FILE.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

// The files that name a C3 table outside the helper module of that table, as `file: table` lines.
function misplacedTableNames(root: string): string[] {
  const misplaced: string[] = [];
  for (const top of ['apps', 'packages']) {
    let files: string[];
    try {
      files = sourcesUnder(join(root, top));
    } catch {
      continue;
    }
    for (const file of files) {
      const name = relative(root, file).split(sep).join('/');
      const text = readFileSync(file, 'utf8');
      for (const [table, helper] of Object.entries(HELPER_OF)) {
        if (name !== helper && new RegExp(`\\b${table}\\b`).test(text)) {
          misplaced.push(`${name}: ${table}`);
        }
      }
    }
  }
  return misplaced;
}

// The files of a tree that import something under a `c3` directory or module.
function importsOfC3(root: string): string[] {
  const importing: string[] = [];
  const pattern = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"][^'"]*\bc3\b[^'"]*['"]/;
  let files: string[];
  try {
    files = sourcesUnder(root);
  } catch {
    return importing;
  }
  for (const file of files) {
    if (pattern.test(readFileSync(file, 'utf8'))) importing.push(relative(root, file));
  }
  return importing;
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

  test('scan the places they claim to: the packages and the apps hold source files', () => {
    expect(sourcesUnder(join(REPOSITORY, 'packages')).length).toBeGreaterThan(20);
    expect(sourcesUnder(join(REPOSITORY, 'apps')).length).toBeGreaterThan(5);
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

describe('the web service and the C3 helpers', () => {
  test('no source under apps/web imports packages/db/src/c3', () => {
    expect(importsOfC3(join(REPOSITORY, 'apps/web'))).toEqual([]);
  });

  test('the import check finds a planted import of the helpers', () => {
    const root = plantedTree({
      'src/a.ts': "import { medical } from '../../../packages/db/src/c3/medical.ts';\n",
      'src/b.ts': "const m = await import('@platform/db/c3');\n",
      'src/c.ts': "import { x } from './elsewhere.ts';\n",
    });
    expect(importsOfC3(root).sort()).toEqual(['src/a.ts', 'src/b.ts']);
  });
});
