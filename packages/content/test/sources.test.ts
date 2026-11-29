/**
 * What the sources of the package may not use (docs/slices/P1-04.md, acceptance test 15): no `set:html`, and
 * no import of `@platform/media/process` or `sharp`. The files read are every file under `src`, the
 * components included. A component also writes no `style` attribute and no `define:vars` (ruling 25), which
 * the site's policy of styles would refuse.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SOURCE_ROOT = fileURLToPath(new URL('../src', import.meta.url));

function filesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

const FILES = filesUnder(SOURCE_ROOT).map((path) => ({
  name: relative(SOURCE_ROOT, path),
  text: readFileSync(path, 'utf8'),
}));

/** A module specifier in an import, an export-from, a dynamic import or a require. */
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bimport\s+)(['"`])([^'"`\n]+)\1/g;

/** A `style` attribute of an element, or the `define:vars` directive. */
const STYLE_IN_MARKUP = /\sstyle\s*=|define:vars/;

function specifiersOf(text: string): string[] {
  return [...text.matchAll(SPECIFIER)].map((match) => match[2] ?? '');
}

describe('the sources of the package', () => {
  it('include the TypeScript modules of the library', () => {
    const names = FILES.map((file) => file.name);
    for (const name of ['blocks.ts', 'rich-text.ts', 'links.ts', 'public.ts', 'store.ts']) {
      expect(names).toContain(name);
    }
  });

  it('include the components, which are read as well', () => {
    const components = FILES.filter((file) => file.name.endsWith('.astro'));
    expect(components.length).toBeGreaterThanOrEqual(12);
  });

  it('use set:html nowhere', () => {
    const found = FILES.filter((file) => file.text.includes('set:html')).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('use innerHTML nowhere', () => {
    const found = FILES.filter((file) =>
      /innerHTML|insertAdjacentHTML|outerHTML/.test(file.text),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('import @platform/media/process nowhere', () => {
    const found = FILES.filter((file) =>
      specifiersOf(file.text).some((specifier) => specifier.startsWith('@platform/media/process')),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('import sharp nowhere', () => {
    const found = FILES.filter((file) =>
      specifiersOf(file.text).some(
        (specifier) => specifier === 'sharp' || specifier.startsWith('sharp/'),
      ),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('name sharp or the media processing module in no import statement of any form', () => {
    const found = FILES.filter((file) =>
      /(?:from|import|require)\s*\(?\s*['"`](?:sharp|@platform\/media\/process)/.test(file.text),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('write no script element in a component', () => {
    const found = FILES.filter(
      (file) => file.name.endsWith('.astro') && /<script[\s>]/i.test(file.text),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('write no style attribute and no define:vars in a component', () => {
    const found = FILES.filter(
      (file) =>
        file.name.startsWith(`components${sep}`) &&
        file.name.endsWith('.astro') &&
        STYLE_IN_MARKUP.test(file.text),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('find a style attribute or define:vars where one is written', () => {
    for (const written of [
      '<p style="color: red">',
      "<p\n  style='x'>",
      '<style define:vars={{ a }}>',
    ]) {
      expect(STYLE_IN_MARKUP.test(written)).toBe(true);
    }
    expect(STYLE_IN_MARKUP.test('<p class="x">')).toBe(false);
  });
});
