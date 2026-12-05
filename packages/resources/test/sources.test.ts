/**
 * Acceptance test 7 of docs/slices/P1-08.md: no source under `packages/resources/src` or
 * `apps/web/src/components/resources` holds `set:html`, a `style` attribute or `define:vars` (the site's
 * policy of styles refuses an inline style, and text is never drawn as markup, 04 §7.7). Every file under
 * both directories is read. The tests of this package are left out, since this file names what it looks for.
 *
 * In a component the frontmatter is left out of the search for a style attribute written in the markup,
 * since a constant there named `style` is code, not markup; `set:html`, `define:vars` and a style set by a
 * script are searched in the whole file.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PACKAGE_SOURCES = fileURLToPath(new URL('../src', import.meta.url));
const COMPONENT_SOURCES = fileURLToPath(
  new URL('../../../apps/web/src/components/resources', import.meta.url),
);
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

function filesUnder(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

const FILES = [...filesUnder(PACKAGE_SOURCES), ...filesUnder(COMPONENT_SOURCES)].map((path) => ({
  // Written from the repository's root with `/` on every system, so the names below compare alike.
  name: relative(ROOT, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));

/** The markup of a component: the file without its frontmatter fence. */
function markupOf(text: string): string {
  return text.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
}

/** A `style` attribute of an element, written in the markup. */
const STYLE_ATTRIBUTE = /\sstyle\s*=/i;
/** A `style` attribute set by a script. */
const STYLE_FROM_SCRIPT = /setAttribute\(\s*['"`]style['"`]/i;
const DEFINE_VARS = 'define:vars';
const SET_HTML = 'set:html';

describe('acceptance 7: the sources of packages/resources and the resource components', () => {
  it('7: include the modules and components of "The pieces", so the searches below read them', () => {
    const names = FILES.map((file) => file.name);
    for (const module of [
      'errors.ts',
      'limits.ts',
      'input.ts',
      'listing.ts',
      'store.ts',
      'publish.ts',
      'public.ts',
    ]) {
      expect(names).toContain(`packages/resources/src/${module}`);
    }
    for (const component of ['ResourceFilter.astro', 'ResourceList.astro', 'ResourceCard.astro']) {
      expect(names).toContain(`apps/web/src/components/resources/${component}`);
    }
  });

  it('7: use set:html nowhere', () => {
    const found = FILES.filter((file) => file.text.includes(SET_HTML)).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('7: write define:vars nowhere', () => {
    const found = FILES.filter((file) => file.text.includes(DEFINE_VARS)).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('7: write no style attribute in the markup of a component', () => {
    const found = FILES.filter(
      (file) => file.name.endsWith('.astro') && STYLE_ATTRIBUTE.test(markupOf(file.text)),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('7: set no style attribute from a script', () => {
    const found = FILES.filter((file) => STYLE_FROM_SCRIPT.test(file.text)).map(
      (file) => file.name,
    );
    expect(found).toEqual([]);
  });

  it('7: the searches find what they look for where it is written, and nothing else', () => {
    for (const written of [
      '<p style="color: red">',
      "<div\n  style='x'>",
      '<span style={value}>',
    ]) {
      expect(STYLE_ATTRIBUTE.test(written), written).toBe(true);
    }
    for (const plain of ['<p class="x">', '<style>', '<style is:global>', 'element.style.color']) {
      expect(STYLE_ATTRIBUTE.test(plain), plain).toBe(false);
    }
    expect(STYLE_FROM_SCRIPT.test("element.setAttribute('style', 'x')")).toBe(true);
    expect(STYLE_FROM_SCRIPT.test("element.setAttribute('class', 'x')")).toBe(false);
    expect('<style define:vars={{ a }}>'.includes(DEFINE_VARS)).toBe(true);
    expect('<div set:html={text} />'.includes(SET_HTML)).toBe(true);
    expect(markupOf('---\nconst style = 1;\n---\n<p>x</p>\n')).toBe('<p>x</p>\n');
  });
});
