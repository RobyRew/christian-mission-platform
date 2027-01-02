/**
 * Where the lowest age of a season may be named (docs/slices/P1-22.md, P-297): it is a staff value of `seasons.manage`,
 * so the sources that know of it are the store of the season, the list of the tables and the editor of the season.
 * A page of the site, the form, an answer, an email or a log that named it would be another file, and is found here.
 * Neither do the seed and the public documents give an example of one.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The one place each of its names is known in; the migration that makes the table is left out with the others. */
const KNOWN = [
  // The names of the fields and the sentences of the editor, in the three languages.
  'packages/i18n/src/messages/en.ts',
  'packages/i18n/src/messages/es.ts',
  'packages/i18n/src/messages/ro.ts',
  'packages/db/src/classes.ts',
  'packages/db/src/schema.ts',
  'packages/season/src/clone.ts',
  'packages/season/src/input.ts',
  'packages/season/src/store.ts',
  'apps/app/src/components/season-editor/DatesScreen.astro',
  'apps/app/src/components/season-editor/form.ts',
  'apps/app/src/components/season-editor/load.ts',
  'apps/app/src/components/season-editor/settings.ts',
  'apps/app/src/components/season-editor/values.ts',
];

const NAMES = /lowest_?age/i;

/** The files under `directory` whose name ends in one of `ends`, each by its path from the root. */
function filesUnder(directory: string, ends: RegExp): string[] {
  return readdirSync(join(ROOT, directory), { recursive: true, encoding: 'utf8' })
    .map((name) => `${directory}/${name.split(sep).join('/')}`)
    .filter((name) => ends.test(name) && !/\/(?:node_modules|dist|\.astro)\//.test(name));
}

const naming = (files: readonly string[]): string[] =>
  files.filter((file) => NAMES.test(readFileSync(join(ROOT, file), 'utf8')));

test('the lowest age is named by its store and by the editor of a season alone', () => {
  const sources = [
    ...readdirSync(join(ROOT, 'packages')).map((name) => `packages/${name}`),
    ...readdirSync(join(ROOT, 'apps')).map((name) => `apps/${name}`),
  ].flatMap((workspace) => {
    try {
      // A test beside its source may name it to say that it is not there.
      return filesUnder(`${workspace}/src`, /(?<!\.test)\.(?:ts|astro|js|mjs|css|json|sql)$/);
    } catch {
      // A name that is no workspace, or one without sources.
      return [];
    }
  });
  expect(sources.length).toBeGreaterThan(500);
  // The one other name is the constraint a refusal of the database carries, which holds no age.
  const found = naming(sources).filter((file) => file !== 'packages/apply/src/age.ts');
  expect(found.sort()).toEqual([...KNOWN].sort());
  const age = readFileSync(join(ROOT, 'packages/apply/src/age.ts'), 'utf8');
  expect(age.match(/lowest_age/g)).toHaveLength(1);
  expect(age).toContain("'application_lowest_age'");
});

test('no document gives a number for it', () => {
  const documents = filesUnder('docs', /\.md$/);
  expect(documents.length).toBeGreaterThan(20);
  for (const file of documents) {
    for (const line of readFileSync(join(ROOT, file), 'utf8').split('\n')) {
      if (/lowest age/i.test(line)) {
        expect(line, file).not.toMatch(/lowest age[^.|]{0,30}\b\d{1,2}\b(?! to 99)/i);
      }
    }
  }
});

test('no sentence of the seed or of the messages writes the age of a season itself', () => {
  // "Under 18" is what the law asks of a minor, and is no age of a season.
  const written =
    /\b(?:over|from|above|peste|de la|de peste|mayor(?:es)? de|a partir de|desde los)\s+(?:1[0-79]|2\d)\s*(?:\b(?:years|ani|años)\b|['".,])/i;
  const files = [
    ...filesUnder('packages/db/src/seed', /\.ts$/),
    ...filesUnder('packages/i18n/src/messages', /\.ts$/),
  ];
  expect(files.length).toBeGreaterThan(20);
  const said = files.flatMap((file) =>
    readFileSync(join(ROOT, file), 'utf8')
      .split('\n')
      .filter((line) => written.test(line))
      .map((line) => `${file}: ${line.trim()}`),
  );
  expect(said).toEqual([]);
  // The pattern finds the sentences it was written for.
  expect("en: 'Anyone over 16', ro: 'Oricine peste 16 ani'").toMatch(written);
});
