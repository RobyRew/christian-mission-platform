/**
 * Facts are not joined by dots (docs/slices/P1-23.md): a person reads a comma, a word or a line of its own. A line of
 * an expense whose team had gone ended with a dot between nothing, "Valea Mierlei · Food ·", so the sources are read
 * here, and not only the pages that show one today.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** What a person reads comes from these; the website's own pages are another slice's. */
const PLACES = [
  'apps/app/src',
  'packages/apply/src',
  'packages/email/src',
  'packages/forms/src',
  'packages/i18n/src/messages',
  'packages/season/src',
];

/** Where the sign stays, and why. */
const KEPT = new Map<string, string>([
  [
    'apps/app/src/layouts/One.astro',
    'the name of the site after that of the page, in the tab of a browser',
  ],
  ['apps/app/src/components/apply/link-preview.ts', 'the same, in the preview of a link'],
  ['apps/app/src/components/sync/words.ts', 'reads the lines a device kept before'],
  [
    'packages/season/src/pictures/words.ts',
    'the dates and the place in the preview of a link, which the website gives in the same words',
  ],
]);

function* filesOf(folder: string): Generator<string> {
  for (const entry of readdirSync(join(ROOT, folder), { withFileTypes: true })) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) yield* filesOf(path);
    else if (['.ts', '.astro', '.css'].includes(extname(entry.name))) yield path;
  }
}

/** The lines of a file that write a dot between two facts. */
const dotted = (text: string): string[] =>
  text
    .split('\n')
    .filter((line) => /[ }]\u00b7|\\u00b7|\\00b7|\u00b7[ $\\]|&middot;/i.test(line))
    .map((line) => line.trim());

describe('facts are not joined by dots', () => {
  test('a dot between two facts is found in every way it is written', () => {
    for (const line of ["join(' · ')", "'\\00a0·\\00a0'", '`${a}·${b}`', '<i>&middot;</i>']) {
      expect(dotted(line), line).toHaveLength(1);
    }
    expect(dotted('a col·lecció, a full stop. And, a comma')).toEqual([]);
  });

  test('no source of the app and no message writes one', () => {
    const found = PLACES.flatMap((place) =>
      [...filesOf(place)].flatMap((path) =>
        KEPT.has(path)
          ? []
          : dotted(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line}`),
      ),
    );
    expect(found).toEqual([]);
  });

  test('a file named as kept still has one', () => {
    for (const path of KEPT.keys()) {
      expect(dotted(readFileSync(join(ROOT, path), 'utf8')), path).not.toEqual([]);
    }
  });
});
