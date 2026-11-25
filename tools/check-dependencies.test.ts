import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  checkDependencies,
  compareWithLedger,
  declaredDependencies,
  ledgerEntries,
  workspaceDirectories,
} from './check-dependencies.ts';

let root: string;

function write(path: string, content: unknown): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ledger-'));
  write('package.json', {
    name: 'root',
    workspaces: ['apps/*', 'tests/e2e', 'absent/*'],
    devDependencies: { linter: '^1.0.0' },
  });
  write('apps/site/package.json', {
    name: '@scope/site',
    dependencies: { framework: '^2.0.0', '@scope/shared': '*' },
    peerDependencies: { peer: '^3.0.0' },
  });
  write('apps/shared/package.json', {
    name: '@scope/shared',
    optionalDependencies: { optional: '^4.0.0' },
  });
  write('apps/notes/readme.txt', 'a directory without a manifest is not a workspace');
  write('tests/e2e/package.json', { name: '@scope/e2e', devDependencies: { browser: '^5.0.0' } });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('workspaceDirectories', () => {
  test('resolves literal entries and one-level wildcards, skipping directories without a manifest', () => {
    expect(workspaceDirectories(root)).toEqual([
      join(root, 'apps/shared'),
      join(root, 'apps/site'),
      join(root, 'tests/e2e'),
    ]);
  });
});

describe('declaredDependencies', () => {
  test('collects every dependency field of every manifest and leaves out workspace packages', () => {
    expect([...declaredDependencies(root)].sort()).toEqual([
      'browser',
      'framework',
      'linter',
      'optional',
      'peer',
    ]);
  });
});

describe('ledgerEntries', () => {
  test('reads table rows whose first cell is a name in backticks', () => {
    const markdown = [
      '# Dependencies',
      '',
      '| Package | Used by | Why |',
      '|---|---|---|',
      '| `framework` | apps/site | Renders pages. |',
      '|  `@scope/tool`  | root | Has a scope. |',
      '',
      'A sentence that mentions `prose-only` is not a row.',
      '| plain | not a package cell |',
    ].join('\n');

    expect([...ledgerEntries(markdown)]).toEqual(['framework', '@scope/tool']);
  });
});

describe('compareWithLedger', () => {
  test('reports declared names without a row and rows without a declaration, sorted', () => {
    const declared = new Set(['b', 'a', 'shared']);
    const ledger = new Set(['shared', 'z', 'y']);

    expect(compareWithLedger(declared, ledger)).toEqual({ missing: ['a', 'b'], stale: ['y', 'z'] });
  });
});

describe('checkDependencies', () => {
  const row = (name: string) => `| \`${name}\` | somewhere | a reason |`;

  test('finds nothing when the ledger matches the manifests', () => {
    write(
      'docs/dependencies.md',
      ['browser', 'framework', 'linter', 'optional', 'peer'].map(row).join('\n'),
    );

    expect(checkDependencies(root)).toEqual({ missing: [], stale: [] });
  });

  test('names what is missing from the ledger and what is left over in it', () => {
    write(
      'docs/dependencies.md',
      ['browser', 'framework', 'linter', 'removed'].map(row).join('\n'),
    );

    expect(checkDependencies(root)).toEqual({ missing: ['optional', 'peer'], stale: ['removed'] });
  });
});
