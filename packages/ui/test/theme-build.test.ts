import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';
import { beforeAll, describe, expect, test } from 'vitest';

import { designSystemTokensFile } from '../scripts/lib/tokens.ts';

/**
 * Compiles a stand-in application stylesheet with the plugin the applications use, and reads the result:
 * which utilities exist, where the instance's values land in the cascade, which font files are served.
 */
const site = fileURLToPath(new URL('./fixtures/site/', import.meta.url));

let css = '';
let files: string[] = [];

beforeAll(async () => {
  const result = await build({
    root: site,
    configFile: false,
    logLevel: 'silent',
    plugins: [tailwindcss()],
    build: {
      write: false,
      minify: false,
      cssMinify: false,
      rolldownOptions: { input: join(site, 'entry.js') },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((one) =>
    'output' in one ? one.output : [],
  );
  files = outputs.map((output) => output.fileName);
  for (const output of outputs) {
    if (output.type === 'asset' && output.fileName.endsWith('.css')) {
      css +=
        typeof output.source === 'string' ? output.source : Buffer.from(output.source).toString();
    }
  }
}, 120_000);

/** The body of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string | undefined {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return undefined;
  return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
}

/** The at-rules that enclose the character at `index`, outermost first. */
function enclosing(index: number): string[] {
  const open: string[] = [];
  let prelude = '';
  for (const character of css.slice(0, index)) {
    if (character === '{') {
      open.push(prelude.trim());
      prelude = '';
    } else if (character === '}') {
      open.pop();
      prelude = '';
    } else if (character === ';') {
      prelude = '';
    } else {
      prelude += character;
    }
  }
  return open.filter((one) => one.startsWith('@'));
}

describe('the theme compiled for an application', () => {
  test('gives the design system tokens and the platform tokens their utilities', () => {
    expect(rule('.bg-ground')).toContain('background-color: var(--color-ground)');
    expect(rule('.text-ink-2')).toContain('color: var(--color-ink-2)');
    expect(rule('.bg-brand')).toContain('background-color: var(--color-brand)');
    expect(rule('.text-on-brand')).toContain('color: var(--color-on-brand)');
    expect(rule('.outline-focus')).toContain('outline-color: var(--color-focus)');
    expect(rule('.px-gutter')).toContain('padding-inline: var(--spacing-gutter)');
    expect(rule('.py-section')).toContain('padding-block: var(--spacing-section)');
    expect(rule('.h-bar')).toContain('height: var(--spacing-bar)');
    expect(rule('.min-h-target')).toContain('min-height: var(--spacing-target)');
    expect(rule('.max-w-content')).toContain('max-width: var(--container-content)');
    expect(rule('.max-w-measure')).toContain('max-width: var(--container-measure)');
    expect(rule('.rounded-media')).toContain('border-radius: var(--radius-media)');
    expect(rule('.rounded-card')).toContain('border-radius: var(--radius-card)');
    expect(rule('.shadow-e2')).toBeDefined();
    expect(rule('.ease-entrance')).toContain('var(--ease-entrance)');
    expect(rule('.ease-interface')).toContain('var(--ease-interface)');
    expect(rule('.duration-feedback')).toContain('var(--transition-duration-feedback)');
    expect(rule('.duration-interface')).toContain('var(--transition-duration-interface)');
    expect(rule('.duration-hero')).toContain('var(--transition-duration-hero)');
  });

  // docs/slices/P1-23.md, section 6: data-theme on a part of a page, such as the words on a photograph.
  test('says the names of its colours again where a set of colours begins', () => {
    const colours = (body: string): string[] =>
      [...body.matchAll(/(--color-[\w-]+):\s*(var\([^;]*\));/g)].map(
        ([, name = '', value = '']) => `${name}: ${value}`,
      );
    const part = colours(rule('[data-theme]') ?? '');
    const root = colours(rule(':root, :host') ?? '');
    expect(root).toContain('--color-ground: var(--ground)');
    expect(part).toEqual(expect.arrayContaining(root));
    // And those this fixture does not use: what the design system and this theme give Tailwind, less what is taken out.
    const source = (path: string): string =>
      readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const given = [
      ...colours(source(createRequire(import.meta.url).resolve('@robyrew/web-config/theme.css'))),
      ...colours(source(fileURLToPath(new URL('../src/theme.css', import.meta.url)))),
    ].filter((one) => !/^--color-(?:on-)?accent/.test(one));
    expect(new Set(part)).toEqual(new Set(given));
  });

  test('binds each large size of type to its line height, letter spacing and weight', () => {
    for (const size of ['display', 'scene', 'title', 'heading']) {
      const utility = rule(`.text-${size}`);
      expect(utility, size).toContain(`font-size: var(--text-${size})`);
      expect(utility, size).toContain(`var(--text-${size}--line-height)`);
      expect(utility, size).toContain(`var(--text-${size}--letter-spacing)`);
      expect(utility, size).toContain(`var(--text-${size}--font-weight)`);
    }
  });

  test('binds the two sizes of running text to their line height only', () => {
    for (const size of ['body', 'small']) {
      const utility = rule(`.text-${size}`);
      expect(utility, size).toContain(`font-size: var(--text-${size})`);
      expect(utility, size).toContain(`var(--text-${size}--line-height)`);
      expect(utility, size).not.toContain('letter-spacing');
      expect(utility, size).not.toContain('font-weight');
    }
  });

  test('keeps the spacing scale, the breakpoints, the widths, the ratios and the type details of Tailwind', () => {
    expect(rule('.p-4')).toContain('calc(var(--spacing) * 4)');
    expect(rule('.font-semibold')).toContain('var(--font-weight-semibold)');
    expect(rule('.max-w-md')).toContain('var(--container-md)');
    expect(rule('.aspect-video')).toContain('var(--aspect-video)');
    expect(rule('.leading-tight')).toContain('var(--leading-tight)');
    expect(rule('.tracking-tight')).toContain('var(--tracking-tight)');
    expect(css).toMatch(/@media \(width >= 48rem\)|@media \(min-width: 48rem\)/);
    expect(css).toContain(String.raw`.md\:px-gutter`);
  });

  test('has no utility for a value outside the theme', () => {
    for (const name of [
      'bg-red-500',
      'text-white',
      'text-xl',
      'rounded-lg',
      'shadow-md',
      'ease-out',
      'animate-spin',
      'font-serif',
      'blur-sm',
      'perspective-near',
    ]) {
      expect(css, name).not.toContain(`.${name}`);
    }
  });

  test('has no utility called accent', () => {
    expect(css).not.toContain('.bg-accent');
    expect(css).not.toContain('.text-on-accent');
    expect(css).not.toContain('--color-accent');
    expect(css).not.toContain('--color-on-accent');
  });

  test('takes its default transition from the motion tokens', () => {
    expect(css).toMatch(/--default-transition-duration:\s*var\(--rw-dur-1\)/);
    expect(css).toMatch(/--default-transition-timing-function:\s*var\(--rw-ease\)/);
  });

  test("writes the instance's values outside any layer, and the design system's inside one", () => {
    const instance = /--ground:\s*#fbf8f3/i.exec(css);
    const designSystem = /--ground:\s*#f2f2f2/i.exec(css);
    expect(instance).not.toBeNull();
    expect(designSystem).not.toBeNull();
    expect(enclosing(instance?.index ?? 0).filter((one) => one.startsWith('@layer'))).toEqual([]);
    expect(enclosing(designSystem?.index ?? 0)).toContain('@layer components');
  });

  test("gives the design system's filled button the orange and its ink, outside any layer", () => {
    const button =
      /\.rw-btn--primary\s*{\s*--accent:\s*var\(--mp-brand\);\s*--on-accent:\s*var\(--mp-on-brand\);\s*}/.exec(
        css,
      );
    expect(button).not.toBeNull();
    expect(enclosing(button?.index ?? 0)).toEqual([]);
    const fill = css.indexOf('.rw-btn--primary {\n    background: var(--accent)');
    expect(fill).toBeGreaterThan(-1);
    expect(enclosing(fill)).toContain('@layer components');
  });

  test('gives a field and a switch that is off the control line, outside any layer', () => {
    const field = /\.rw-field\s*{\s*--hair:\s*var\(--mp-control-line\);\s*}/.exec(css);
    const track =
      /\.rw-switch\s*{\s*--rw-fill-3:\s*var\(--mp-control-line\);\s*--accent:\s*var\(--mp-switch-on\);\s*}/.exec(
        css,
      );
    expect(field).not.toBeNull();
    expect(track).not.toBeNull();
    expect(enclosing(field?.index ?? 0)).toEqual([]);
    expect(enclosing(track?.index ?? 0)).toEqual([]);
    expect(css).toMatch(/\.rw-field\s*{[^}]*border:\s*1px solid var\(--hair\)/);
    expect(css).toMatch(/\.rw-switch\s*{[^}]*background:\s*var\(--rw-fill-3\)/);
  });

  test("sizes the close button of a sheet for a finger, with a selector that outweighs the sheet's own", () => {
    const close = /\.rw-sheet \.rw-sheet__close\s*{([^}]*)}/.exec(css);
    expect(close?.[1]).toContain('width: var(--mp-target)');
    expect(close?.[1]).toContain('height: var(--mp-target)');
    expect(close?.[1]).toContain('color: var(--g-ink)');
    expect(enclosing(close?.index ?? 0)).toEqual([]);
  });

  test('outweighs the rule the sheet brings for that button, which names one class', () => {
    // The sheet's style sheet is loaded with its component, not with the theme, so it is read where it is
    // installed. Were its selector to grow, the theme's two classes would no longer be sure to win.
    const sheet = readFileSync(
      createRequire(designSystemTokensFile()).resolve('@robyrew/ui/components/GlassSheet.css'),
      'utf8',
    );
    const selectors = [
      ...sheet.matchAll(/(^|})\s*([^{}]*\.rw-sheet__close[^{}]*){[^}]*\bwidth\s*:/g),
    ].map((match) => match[2]?.trim());
    expect(selectors).toEqual(['.rw-sheet__close']);
  });

  test('draws one focus ring from the tokens, in the base layer, where a control may still draw its own', () => {
    const ring =
      /\n\s*:focus-visible\s*{\s*outline:\s*var\(--rw-focus-w\) solid var\(--rw-focus\);\s*outline-offset:\s*var\(--rw-focus-o\);\s*}/.exec(
        css,
      );
    expect(ring).not.toBeNull();
    expect(enclosing(ring?.index ?? 0)).toEqual(['@layer base']);
  });

  test('draws the outline of a field in the second ink when more contrast is asked for', () => {
    const outline = css.search(/\.rw-field:not\([^{]*\)\s*{\s*border-color:\s*var\(--ink-2\);\s*}/);
    expect(outline).toBeGreaterThan(-1);
    expect(enclosing(outline)).toEqual(['@media (prefers-contrast: more)']);
    expect(css.slice(outline, outline + 120)).toContain(':focus');
    expect(css.slice(outline, outline + 120)).toContain('aria-invalid');
  });

  test('carries the instance values that depend on the screen and on the motion setting', () => {
    const wide = css.indexOf('--gutter: 2.5rem');
    const bar = css.indexOf('--mp-bar: 4rem');
    const still = css.search(/--mp-drift:\s*0vh/);
    expect(enclosing(wide).join(' ')).toMatch(/48rem/);
    expect(enclosing(bar).join(' ')).toMatch(/48rem/);
    expect(enclosing(still).join(' ')).toContain('prefers-reduced-motion');
  });

  test("leaves the design system's measure of its own header alone", () => {
    expect(css).not.toMatch(/--site-head:\s*3\.5rem/);
    expect(css).toMatch(/--spacing-bar:\s*var\(--mp-bar\)/);
  });

  test('serves the font for devices without the system font as one file of its own', () => {
    const faces = css.match(/@font-face\s*{[^}]*}/g) ?? [];
    expect(faces).toHaveLength(1);
    expect(faces[0]).toMatch(/font-family:\s*["']?Inter Variable/);
    expect(faces[0]).toMatch(/font-weight:\s*100 900/);
    expect(faces[0]).toMatch(/font-display:\s*swap/);
    expect(faces[0]).toMatch(/unicode-range:\s*U\+20-7e,\s*U\+a0-ac,\s*U\+ae-ff,\s*U\+102-103/i);
    expect(faces[0]).toMatch(/url\(["']?\/assets\/inter-en-ro-es-[\w-]+\.woff2["']?\)/);
    expect(files.filter((file) => file.endsWith('.woff2'))).toHaveLength(1);
    expect(css).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//);
  });

  test('names the system font first and the served font second', () => {
    expect(css).toMatch(/--g-font:\s*-apple-system,\s*BlinkMacSystemFont,\s*["']?Inter Variable/);
  });
});
