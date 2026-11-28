import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE = /\.(?:[cm]?[jt]sx?|astro|svelte|vue)$/;
const SKIPPED = new Set(['node_modules', 'dist', '.astro', 'test-results']);

/** The files of a directory tree that can hold an import, as paths relative to the repository's root. */
function sourcesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(ROOT, directory))) {
    if (SKIPPED.has(entry)) continue;
    const relative = join(directory, entry);
    if (statSync(join(ROOT, relative)).isDirectory()) found.push(...sourcesUnder(relative));
    else if (SOURCE.test(entry)) found.push(relative);
  }
  return found.sort();
}

function read(file: string): string {
  return readFileSync(join(ROOT, file), 'utf8');
}

/** Whether the text imports (statically, dynamically or by require) a specifier that satisfies `matches`. */
function importsSpecifier(text: string, matches: (specifier: string) => boolean): boolean {
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]/g,
  ];
  return patterns.some((pattern) =>
    [...text.matchAll(pattern)].some((match) => matches(match[1] ?? '')),
  );
}

const isSharp = (specifier: string): boolean =>
  specifier === 'sharp' || specifier.startsWith('sharp/');
const isProcess = (specifier: string): boolean =>
  specifier === '@platform/media/process' || /(^|\/)process\.(?:ts|js)$/.test(specifier);

describe('where sharp is imported', () => {
  const sources = sourcesUnder('packages/media/src');

  test('the scan finds the sources of the package', () => {
    expect(sources).toContain('packages/media/src/process.ts');
    expect(sources.length).toBeGreaterThan(5);
  });

  test('process.ts is the one source of packages/media/src that imports sharp', () => {
    const importing = sources.filter((file) => importsSpecifier(read(file), isSharp));

    expect(importing).toEqual(['packages/media/src/process.ts']);
  });

  test('no other source of packages/media/src imports process.ts', () => {
    const importing = sources
      .filter((file) => file !== 'packages/media/src/process.ts')
      .filter((file) => importsSpecifier(read(file), isProcess));

    expect(importing).toEqual([]);
  });
});

describe.each(['apps/web', 'apps/app'])('%s', (application) => {
  const sources = sourcesUnder(application);

  test('the scan finds the sources of the application', () => {
    expect(sources.length).toBeGreaterThan(0);
  });

  test('no source imports @platform/media/process or sharp', () => {
    const importing = sources.filter((file) =>
      importsSpecifier(
        read(file),
        (specifier) => isSharp(specifier) || specifier === '@platform/media/process',
      ),
    );

    expect(importing).toEqual([]);
  });
});
