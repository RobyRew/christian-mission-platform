/**
 * Acceptance test 16 of docs/slices/P1-06.md: the sources of `packages/home/src` hold no `set:html`, no
 * `style` attribute and no `define:vars` (the site's policy of styles refuses an inline style, and text is
 * never drawn as markup, 04 §7.7). Every file under `src` is read, the client scripts included.
 *
 * In a component the frontmatter is left out of the search for a style attribute, since a constant there
 * named `style` is code, not markup; `set:html` and `define:vars` are searched in the whole file.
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
  // Written with `/` on every system, so the names below compare alike.
  name: relative(SOURCE_ROOT, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));

/** The markup of a component: the file without its frontmatter fence. */
function markupOf(text: string): string {
  return text.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
}

/** A `style` attribute of an element, written in the markup or set by a script. */
const STYLE_ATTRIBUTE = /\sstyle\s*=|setAttribute\(\s*['"`]style['"`]/i;
const DEFINE_VARS = 'define:vars';
const SET_HTML = 'set:html';

const COMPONENTS = [
  'HomePage.astro',
  'HomeHero.astro',
  'Countdown.astro',
  'HomeFacts.astro',
  'Contribution.astro',
  'HomeCare.astro',
  'HomeDay.astro',
  'HomeDates.astro',
  'HomeVoices.astro',
  'HomePictures.astro',
  'HomeNumbers.astro',
  'FinalCall.astro',
  'HeroPicture.astro',
  'Yard.astro',
];

describe('acceptance 16: the sources of packages/home', () => {
  it('16: include the modules and every component of "The pieces", so the search below reads them', () => {
    const names = FILES.map((file) => file.name);
    for (const name of [
      'compose.ts',
      'day.ts',
      'facts.ts',
      'region.ts',
      'countdown.ts',
      'type-steps.ts',
      'poster.ts',
      'yard.ts',
      'client/countdown.ts',
      'client/count-up.ts',
    ]) {
      expect(names).toContain(name);
    }
    for (const component of COMPONENTS) expect(names).toContain(`components/${component}`);
  });

  it('16: use set:html nowhere', () => {
    const found = FILES.filter((file) => file.text.includes(SET_HTML)).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('16: write no define:vars in any file', () => {
    const found = FILES.filter((file) => file.text.includes(DEFINE_VARS)).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('16: write no style attribute in the markup of a component', () => {
    const found = FILES.filter(
      (file) => file.name.endsWith('.astro') && STYLE_ATTRIBUTE.test(markupOf(file.text)),
    ).map((file) => file.name);
    expect(found).toEqual([]);
  });

  it('16: set no style attribute from a script', () => {
    const found = FILES.filter((file) => /setAttribute\(\s*['"`]style['"`]/i.test(file.text)).map(
      (file) => file.name,
    );
    expect(found).toEqual([]);
  });

  it('16: the searches find what they look for where it is written', () => {
    for (const written of [
      '<p style="color: red">',
      "<div\n  style='x'>",
      '<span style={value}>',
      "element.setAttribute('style', 'x')",
    ]) {
      expect(STYLE_ATTRIBUTE.test(written), written).toBe(true);
    }
    for (const plain of [
      '<p class="x">',
      '<style>',
      '<style is:global>',
      'element.style.transform',
    ]) {
      expect(STYLE_ATTRIBUTE.test(plain), plain).toBe(false);
    }
    expect('<style define:vars={{ a }}>'.includes(DEFINE_VARS)).toBe(true);
    expect('<div set:html={text} />'.includes(SET_HTML)).toBe(true);
    expect(markupOf('---\nconst style = 1;\n---\n<p>x</p>\n')).toBe('<p>x</p>\n');
  });
});
