// A class is drawn by the sheets the page loads, and a page loads the sheets its components import. A list that writes
// the classes of another component without that component, or its sheet, is drawn bare in the built app: its rows are
// blue links, one under another. Nothing in the markup shows it, so the pages, their components and the sheets are read
// here: every class that a sheet draws by itself reaches each page that may write it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'vitest';

import { YEARS_DRAWN } from '../src/components/people/directory/load.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const APP = join(ROOT, 'apps/app/src');
const UI = join(ROOT, 'packages/ui');

const filesOf = (folder: string, name: RegExp): string[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => name.test(file) && !file.includes('node_modules'))
    .map((file) => join(folder, file));

/** The selectors of a list, at its own commas: those inside `:is()` belong to one selector. */
function selectors(list: string): string[] {
  const parts: string[] = [];
  let part = '';
  let depth = 0;
  for (const letter of `${list},`) {
    if (letter === '(') depth += 1;
    if (letter === ')') depth -= 1;
    if (letter === ',' && depth === 0) {
      parts.push(part.trim());
      part = '';
    } else part += letter;
  }
  return parts;
}

/** The classes a sheet draws by themselves: `.pk-person { … }`, and not `.of-rows .pk-person { … }`. */
function drawnIn(css: string): string[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{/g)].flatMap(([, list]) =>
    selectors(list ?? '').flatMap((one) => /^(?:\.pn )?\.([a-z]+-[\w-]+)$/.exec(one)?.[1] ?? []),
  );
}

/** The classes a component writes, in `class` and in `class:list`. */
function writtenIn(markup: string): string[] {
  return [...markup.matchAll(/class(?::list)?=(?:"([^"]*)"|\{((?:[^{}]|\{[^{}]*\})*)\})/g)].flatMap(
    ([, text, code]) => (text ?? code ?? '').match(/(?<![\w-])[a-z]+-[\w-]+/g) ?? [],
  );
}

const SHARED = Object.entries(
  (
    JSON.parse(readFileSync(join(UI, 'package.json'), 'utf8')) as {
      exports: Record<string, string | Record<string, string>>;
    }
  ).exports,
).map(([name, to]) => [name, typeof to === 'string' ? to : (Object.values(to)[0] ?? '')] as const);

/** The file an import names, for a file of the app or of packages/ui. */
function fileOf(from: string, name: string): string | undefined {
  if (name.startsWith('.')) return resolve(dirname(from), name);
  if (!name.startsWith('@platform/ui/')) return undefined;
  const asked = `.${name.slice('@platform/ui'.length)}`;
  for (const [pattern, to] of SHARED) {
    const [before = '', after] = pattern.split('*');
    if (after === undefined ? asked === pattern : asked.startsWith(before) && asked.endsWith(after))
      return join(
        UI,
        to.replace('*', asked.slice(before.length, asked.length - (after ?? '').length)),
      );
  }
  return undefined;
}

const texts = new Map<string, string>();
function textOf(file: string): string {
  const text = texts.get(file) ?? readFileSync(file, 'utf8');
  texts.set(file, text);
  return text;
}

const imports = new Map<string, readonly string[]>();
function importsOf(file: string): readonly string[] {
  const known = imports.get(file);
  if (known !== undefined) return known;
  const found = [...textOf(file).matchAll(/(?:from|import)\s+'([^']+)'/g)]
    .map(([, name]) => fileOf(file, name ?? ''))
    .filter((each) => each !== undefined)
    .filter((each) => /\.(?:astro|css|ts)$/.test(each) && existsSync(each));
  imports.set(file, found);
  return found;
}

/** A page with everything it imports, directly or not. */
function reach(page: string): ReadonlySet<string> {
  const seen = new Set([page]);
  for (const file of seen) for (const each of importsOf(file)) seen.add(each);
  return seen;
}

/** Classes that a page may write without the sheet that draws them, each with the reason. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  'components/finance/Bar.astro in pages/admin/index.astro':
    'components/today/office.css draws the bar of its card (`.of-money .fi-bar`)',
  'components/finance/PhotoPick.astro in pages/home.astro':
    'components/portal/today.css draws the field as one button (`.pe-drop .fi-pick--button`)',
  'components/application/TravelCard.astro in pages/apply/[season]/index.astro':
    'components/application/own.css draws the fault (`.own-second .pk-frow-fault`)',
  'components/trip/DayPick.astro in pages/apply/[season]/index.astro':
    'components/application/own.css draws the fault (`.own-second .pk-frow-fault`)',
  'components/campaigns/Mail.astro in pages/messages/sent/[campaign].astro':
    'the class hides the line while a message is written; one that was sent shows it',
  'pages/surveys/[survey].astro in pages/surveys/[survey].astro':
    'components/surveys/answer.css draws the words before the questions (`.sv-lead`)',
};

test('every class that a sheet draws reaches each page that writes it', { timeout: 60_000 }, () => {
  const sheets = new Map<string, Set<string>>();
  for (const sheet of [APP, join(UI, 'src')].flatMap((folder) => filesOf(folder, /\.css$/))) {
    for (const name of drawnIn(textOf(sheet))) {
      sheets.set(name, (sheets.get(name) ?? new Set()).add(sheet));
    }
  }
  // The controls: the readers find a class that is drawn, one that is written, and what a page imports.
  expect(sheets.get('pk-person')).toEqual(new Set([join(APP, 'components/panel/person-row.css')]));
  expect(writtenIn(`<li class:list={['pk-person', open && 'pk-person--current']}>`)).toEqual([
    'pk-person',
    'pk-person--current',
  ]);
  expect(reach(join(APP, 'pages/messages/sent/index.astro'))).toContain(
    join(APP, 'components/panel/person-row.css'),
  );

  const bare = new Map<string, Set<string>>();
  for (const page of filesOf(join(APP, 'pages'), /\.astro$/)) {
    const loaded = reach(page);
    for (const component of loaded) {
      if (!component.endsWith('.astro')) continue;
      for (const name of writtenIn(textOf(component))) {
        const drawers = sheets.get(name);
        if (drawers === undefined || [...drawers].some((sheet) => loaded.has(sheet))) continue;
        const where = `${relative(APP, component)} in ${relative(APP, page)}`;
        bare.set(where, (bare.get(where) ?? new Set()).add(name));
      }
    }
  }
  const unexplained = [...bare].filter(([where]) => ELSEWHERE[where] === undefined);
  expect(unexplained.map(([where, names]) => `${where}: ${[...names].join(' ')}`)).toEqual([]);
  // A reason whose place is gone leaves the list.
  expect(Object.keys(ELSEWHERE).filter((where) => !bare.has(where))).toEqual([]);
});

// The policy of the pages (style-src) leaves out every style attribute of the markup, and nothing says so but the console
// of the browser: the table of All people took the number of its columns from one and fell apart in the built app. A script
// may still set a style.
test('no element of a page carries a style attribute', () => {
  const said = [APP, join(ROOT, 'apps/web/src'), join(UI, 'src')]
    .flatMap((folder) => filesOf(folder, /\.astro$/))
    .flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return [...text.matchAll(/(?<=\s)style=(?=["{`])/g)]
        .filter(({ index }) => /^<[a-z]/.test(text.slice(text.lastIndexOf('<', index))))
        .map(() => relative(ROOT, file));
    });
  expect(said).toEqual([]);
});

test('the sheet of All people knows every number of years the table may draw', () => {
  const sheet = readFileSync(join(APP, 'components/people/directory/everyone.css'), 'utf8');
  for (let years = 2; years <= YEARS_DRAWN; years += 1)
    expect(sheet).toContain(
      `.ev[data-years='${String(years)}'] {\n  --ev-years: ${String(years)};`,
    );
});
