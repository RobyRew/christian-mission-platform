import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

// docs/slices/P1-21.md, "Tests to write", Boundaries: the site and the application read the pictures and never draw
// one, so neither carries the round, the composition or the three cuts of the font.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PICTURES = join(ROOT, 'packages/season/src/pictures');
const SOURCE = /\.(?:[cm]?[jt]sx?|astro)$/;
const SKIPPED = new Set(['node_modules', 'dist', '.astro', 'test-results']);

function sourcesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    if (SKIPPED.has(entry)) return [];
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return SOURCE.test(entry) ? [path] : [];
  });
}

/** What a source imports, statically or not. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:\bfrom|\bimport|\bimport\s*\()\s*['"]([^'"]+)['"]/g)].map(
    (match) => match[1] ?? '',
  );
}

/** The modules that draw, by their names under `pictures/`. */
const DRAWS = ['compose.ts', 'recipe.ts', 'sweep.ts', 'qr.ts', 'fonts/'];
const isDrawing = (path: string): boolean => {
  const name = relative(PICTURES, path);
  return DRAWS.some((each) => (each.endsWith('/') ? name.startsWith(each) : name === each));
};

/** The modules of `pictures/` that `file` reaches, itself included. */
function reached(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const specifier of importsOf(file)) {
    if (!specifier.startsWith('.')) continue;
    const path = join(dirname(file), specifier);
    if (path.startsWith(PICTURES) && existsSync(path)) reached(path, seen);
  }
  return seen;
}

test('the round reaches every module that draws: the scan follows the imports', () => {
  const found = [...reached(join(PICTURES, 'sweep.ts'))].filter(isDrawing);
  expect(found.map((path) => relative(PICTURES, path)).sort()).toEqual([
    'compose.ts',
    'fonts/inter-pictures.ts',
    'fonts/text.ts',
    'qr.ts',
    'recipe.ts',
    'sweep.ts',
  ]);
});

test('what the site and the application read of the pictures reaches none of them', () => {
  for (const module of ['formats.ts', 'words.ts', 'public.ts', 'photos.ts']) {
    const found = [...reached(join(PICTURES, module))].filter(isDrawing);
    expect(
      found.map((path) => relative(PICTURES, path)),
      module,
    ).toEqual([]);
  }
});

test('formats.ts imports nothing: a script of a page takes it alone', () => {
  expect(importsOf(join(PICTURES, 'formats.ts'))).toEqual([]);
});

describe.each(['apps/web', 'apps/app', 'packages/home', 'packages/ui', 'packages/content'])(
  '%s',
  (part) => {
    test('imports none of the modules that draw', () => {
      const sources = sourcesUnder(join(ROOT, part));
      expect(sources.length).toBeGreaterThan(10);
      const drawing = sources.flatMap((file) =>
        importsOf(file)
          .filter((specifier) =>
            /(?:^@platform\/season|season\/src)\/pictures\/(?:sweep|compose|recipe|qr|fonts)/.test(
              specifier,
            ),
          )
          .map((specifier) => `${relative(ROOT, file)}: ${specifier}`),
      );
      expect(drawing).toEqual([]);
    });
  },
);

test('the package offers the round, and neither the composition nor the fonts', () => {
  const { exports } = JSON.parse(
    readFileSync(join(ROOT, 'packages/season/package.json'), 'utf8'),
  ) as { exports: Record<string, string> };
  const offered = Object.keys(exports).filter((name) => name.startsWith('./pictures/'));
  expect(offered.sort()).toEqual([
    './pictures/formats',
    './pictures/photos',
    './pictures/public',
    './pictures/sweep',
    './pictures/words',
  ]);
});
