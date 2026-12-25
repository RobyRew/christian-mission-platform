import { readFileSync } from 'node:fs';

import postcss from 'postcss';
import { describe, expect, test } from 'vitest';

import {
  conditionalProperties,
  customProperties,
  DARK_OF_DEVICE,
  DARK_SET,
  designSystemTokensFile,
  effectiveTokens,
  INSTANCE_TOKENS,
  LIGHT_SET,
  ON_A_DARK_SCREEN,
  ON_A_SCREEN,
  readTheme,
  resolve,
} from '../scripts/lib/tokens.ts';

describe('customProperties', () => {
  const css = [
    '/* a comment with a brace { and a name --ground: #123 */',
    ':root { --radius: 10px; --space: 4px; }',
    ':root,',
    '[data-theme="dark"] { --ground: #000; }',
    '@media (prefers-color-scheme: light) {',
    '  :root:not([data-theme="dark"]) { --ground: #eee; }',
    '}',
    '@media (prefers-reduced-motion: reduce) {',
    '  :root { --travel: 0; }',
    '}',
    '[data-theme="light"] { --ground: #f2f2f2; }',
  ].join('\n');

  test('reads the first rule whose selector is exactly the one asked for', () => {
    expect([...customProperties(css, ':root')]).toEqual([
      ['--radius', '10px'],
      ['--space', '4px'],
    ]);
    expect([...customProperties(css, '[data-theme="light"]')]).toEqual([['--ground', '#f2f2f2']]);
  });

  test('passes over a rule that lists the selector among others, wherever it stands', () => {
    const shared = ':root, [data-theme="dark"] { --ground: #000; }\n:root { --radius: 10px; }';
    expect([...customProperties(shared, ':root')]).toEqual([['--radius', '10px']]);
  });

  test('reads a rule of several selectors when all of them are named, whatever the quotes', () => {
    expect([...customProperties(css, ":root, [data-theme='dark']")]).toEqual([
      ['--ground', '#000'],
    ]);
  });

  test('reads a rule inside the @media block whose condition is named', () => {
    expect([...customProperties(css, ':root', 'prefers-reduced-motion: reduce')]).toEqual([
      ['--travel', '0'],
    ]);
  });

  test('fails when no rule has that selector, at the top or in the block', () => {
    expect(() => customProperties(css, '[data-theme="sepia"]')).toThrow(
      'no rule with the selector',
    );
    expect(() => customProperties(css, '[data-theme="dark"]')).toThrow('no rule with the selector');
    expect(() => customProperties(css, ':root', 'prefers-contrast: more')).toThrow(
      'no @media block',
    );
    expect(() => customProperties(css, '.a', 'prefers-reduced-motion: reduce')).toThrow(
      'no rule with the selector ".a" in the @media block',
    );
  });

  test('puts a value written over several lines on one, and keeps the last of a name declared twice', () => {
    const sheet = ':root {\n  --b:\n    x,\n    y;\n  --a: 1;\n  --a: 2;\n  color: red;\n}';
    expect([...customProperties(sheet, ':root')]).toEqual([
      ['--b', 'x, y'],
      ['--a', '2'],
    ]);
  });

  test('reads the last declaration when it has no semicolon', () => {
    expect([...customProperties(':root { --a: 1; --ink-3: #625e57 }', ':root')]).toEqual([
      ['--a', '1'],
      ['--ink-3', '#625e57'],
    ]);
  });

  test('reads a value that holds a semicolon inside a string or an address whole', () => {
    const found = customProperties(
      ':root { --icon: url("data:image/svg+xml;utf8,<svg/>"); --quote: "a;b"; --ink: #111; }',
      ':root',
    );
    expect(found.get('--icon')).toBe('url("data:image/svg+xml;utf8,<svg/>")');
    expect(found.get('--quote')).toBe('"a;b"');
    expect(found.get('--ink')).toBe('#111');
  });

  test('leaves out what a nested block declares, and what its condition names', () => {
    const nested = [
      ':root {',
      '  --ground: #fbf8f3;',
      '  @media (prefers-color-scheme: dark) { --ground: #000; --only: 1; }',
      '  @container style(--ground: #000) { --ink: #fff; }',
      '  @supports (--a: 2) { --b: 3; }',
      '  --ink: #111;',
      '  &:hover { --ground: #222; }',
      '}',
    ].join('\n');
    expect([...customProperties(nested, ':root')]).toEqual([
      ['--ground', '#fbf8f3'],
      ['--ink', '#111'],
    ]);
  });

  test('fails on a sheet that cannot be parsed', () => {
    expect(() => customProperties(':root { --a: 1;', ':root')).toThrow('Unclosed block');
  });
});

describe('conditionalProperties', () => {
  const css = [
    ':root { --always: 1; }',
    '@media (min-width: 40rem) { :root { --gutter: 2rem; } }',
    '@supports (color: red) { :root { --spring: x; .a { --deep: 1; } } }',
    '@media (prefers-color-scheme: light) { :root { --ground: #eee; } }',
    '@layer components { :root { --layered: 1; } }',
    '@container (width > 30rem) { .card { --wide: 1; } }',
  ].join('\n');

  test('names what a sheet sets inside a condition, at any depth', () => {
    expect([...conditionalProperties(css)].sort()).toEqual([
      '--deep',
      '--ground',
      '--gutter',
      '--spring',
      '--wide',
    ]);
  });

  test('passes over a block whose condition is to be skipped', () => {
    const skipped = conditionalProperties(css, (condition) =>
      condition.includes('prefers-color-scheme'),
    );
    expect(skipped.has('--ground')).toBe(false);
    expect(skipped.has('--gutter')).toBe(true);
  });
});

describe('resolve', () => {
  const tokens = new Map([
    ['--ink', '#1d1d1f'],
    ['--accent', 'var(--ink)'],
    ['--ring', 'var(--focus, var(--accent))'],
    ['--shadow', '0 1px 2px rgb(var(--shadow-rgb) / .1), 0 0 0 var(--ink)'],
    ['--shadow-rgb', '0 0 0'],
    ['--edge', 'initial'],
    ['--line', 'var(--edge, var(--ink))'],
    ['--loop-a', 'var(--loop-b)'],
    ['--loop-b', 'var(--loop-a)'],
    ['--orphan', 'var(--nowhere)'],
  ]);

  test('returns a plain value as it is', () => {
    expect(resolve(tokens, '--ink')).toBe('#1d1d1f');
  });

  test('follows a reference, and a fallback when the name has no value', () => {
    expect(resolve(tokens, '--accent')).toBe('#1d1d1f');
    expect(resolve(tokens, '--ring')).toBe('#1d1d1f');
  });

  test('replaces every reference in a longer value', () => {
    expect(resolve(tokens, '--shadow')).toBe('0 1px 2px rgb(0 0 0 / .1), 0 0 0 #1d1d1f');
  });

  test('treats a name set to initial as having no value', () => {
    expect(resolve(tokens, '--line')).toBe('#1d1d1f');
  });

  test('fails on a reference that goes round in a circle', () => {
    expect(() => resolve(tokens, '--loop-a')).toThrow('refers to itself');
  });

  test('fails on a name without a value and without a fallback', () => {
    expect(() => resolve(tokens, '--orphan')).toThrow('--nowhere is used and has no value');
    expect(() => resolve(tokens, '--missing')).toThrow('--missing has no value');
  });
});

describe('effectiveTokens', () => {
  const designSystem = [
    '/* comment with a brace { */',
    ':root { --radius: 10px; --space: 4px; }',
    ':root,',
    '[data-theme="dark"] { --ground: #000; --ink: #fff; }',
    '@media (prefers-color-scheme: light) {',
    '  :root:not([data-theme="dark"]) { --ground: #eee; }',
    '}',
    '[data-theme="light"] { --ground: #f2f2f2; --ink: #111; }',
  ].join('\n');
  const instance = [
    ':root { --radius: 12px; }',
    ":root, [data-theme='light'] { --ground: #fbf8f3; --only-light: 1; }",
    "@media screen { [data-theme='dark'] { --ground: #1e1b18; } }",
    '@media (x) { :root { --ground: #000; } }',
  ].join('\n');

  test("lays the instance's values over the design system's light theme", () => {
    const tokens = effectiveTokens(designSystem, instance);
    expect(tokens.get('--ground')).toBe('#fbf8f3');
    expect(tokens.get('--radius')).toBe('12px');
  });

  test("keeps the design system's light value of a token the instance leaves alone", () => {
    const tokens = effectiveTokens(designSystem, instance);
    expect(tokens.get('--ink')).toBe('#111');
    expect(tokens.get('--space')).toBe('4px');
  });

  test("lays the instance's dark over its light, and both over the design system's dark theme", () => {
    const tokens = effectiveTokens(designSystem, instance, 'dark');
    expect(tokens.get('--ground')).toBe('#1e1b18');
    expect(tokens.get('--ink')).toBe('#fff');
    // What the dark set leaves out keeps the light value on a dark page, as in the cascade.
    expect(tokens.get('--only-light')).toBe('1');
    expect(tokens.get('--radius')).toBe('12px');
  });

  test('does not take a value from a block nested in the instance block', () => {
    const nested = [
      ':root { --radius: 12px; }',
      ":root, [data-theme='light'] { --ground: #fbf8f3; @media (prefers-color-scheme: dark) { --ground: #000; } }",
    ].join('\n');
    expect(effectiveTokens(designSystem, nested).get('--ground')).toBe('#fbf8f3');
  });

  test('fails when the design system or the instance has no block for the set', () => {
    expect(() => effectiveTokens(':root { --a: 1; }', instance)).toThrow(
      `no rule with the selector ${JSON.stringify("[data-theme='light']")}`,
    );
    expect(() => effectiveTokens(designSystem, ':root { --a: 1; }')).toThrow(
      `no rule with the selector ${JSON.stringify(LIGHT_SET)}`,
    );
  });
});

describe('readTheme', () => {
  const tokens = readTheme();

  test("holds the instance's values", () => {
    expect(tokens.get('--ground')).toBe('#fbf8f3');
    expect(tokens.get('--mp-brand')).toBe('#f8981d');
    expect(resolve(tokens, '--accent')).toBe('#1d1d1f');
    expect(resolve(tokens, '--rw-focus')).toBe('#1d1d1f');
  });

  test('gives the measure in em, which follows the text, and not in ch, the width of a zero', () => {
    const measure = /^([\d.]+)em$/.exec(tokens.get('--mp-measure') ?? '');
    expect(measure).not.toBeNull();
    expect(Number(measure?.[1])).toBeLessThanOrEqual(27);
  });

  test('keeps the words that close a page inside a phone whose text is twice the size', () => {
    const size = /^min\((\d+)vw, clamp\(([\d.]+)rem, /.exec(tokens.get('--mp-text-split') ?? '');
    const [share = Number.NaN, least = Number.NaN] = (size ?? []).slice(1).map(Number);
    // The widest word is "nosotros", four times as wide as its letters are high; a phone has 342 pixels for it.
    expect((390 * share * 4) / 100).toBeLessThan(342);
    // At the text's own size a phone of 320 pixels keeps the size it had.
    expect((320 * share) / 100).toBeGreaterThanOrEqual(least * 16);
  });

  test("holds the installed design system's light values for what the instance leaves alone", () => {
    expect(tokens.get('--rw-fill')).toBe('rgb(0 0 0 / 0.045)');
    expect(tokens.get('--g-ink')).toBe('#1d1d1f');
    expect(tokens.get('--t-alpha')).toBe('0.66');
    expect(tokens.get('--rw-focus-o')).toBe('2px');
  });

  test("holds the instance's dark values for a page in dark", () => {
    const night = readTheme('dark');
    expect(night.get('--ground')).toBe('#1e1b18');
    expect(night.get('--mp-frame')).toBe('#13110f');
    expect(resolve(night, '--accent')).toBe('#f6f1e9');
    expect(resolve(night, '--on-accent')).toBe('#1e1b18');
    expect(resolve(night, '--rw-focus')).toBe('#f6f1e9');
  });
});

describe('the two sets of tokens.css', () => {
  const css = readFileSync(INSTANCE_TOKENS, 'utf8');
  const sheet = postcss.parse(css);
  const light = customProperties(css, LIGHT_SET);
  const chosen = customProperties(css, DARK_SET, ON_A_SCREEN);
  const device = customProperties(css, DARK_OF_DEVICE, ON_A_DARK_SCREEN);

  /** Every declaration of the rule with this selector, custom properties and others, in its order. */
  function declared(selector: string): string[] {
    const found: string[] = [];
    sheet.walkRules((rule) => {
      if (rule.selector !== selector) return;
      rule.each((node) => {
        if (node.type === 'decl') found.push(`${node.prop}: ${node.value.replace(/\s+/g, ' ')}`);
      });
    });
    return found;
  }

  test('the dark set is the same for the choice and for the device, declaration by declaration', () => {
    expect(chosen.size).toBeGreaterThan(90);
    expect([...device]).toEqual([...chosen]);
    expect(declared(DARK_OF_DEVICE)).toEqual(declared(DARK_SET));
    expect(declared(DARK_SET)[0]).toBe('color-scheme: dark');
  });

  test('the dark set names what the light one does, all of it and nothing else', () => {
    expect([...chosen.keys()].sort()).toEqual([...light.keys()].sort());
  });

  test('the dark set holds for a screen alone, so that paper keeps the light one', () => {
    const conditions: string[] = [];
    sheet.walkRules((rule) => {
      if (![DARK_SET, DARK_OF_DEVICE].includes(rule.selector)) return;
      const { parent } = rule;
      conditions.push(parent?.type === 'atrule' ? (parent as postcss.AtRule).params : 'none');
    });
    expect(conditions).toEqual([ON_A_SCREEN, ON_A_DARK_SCREEN]);
  });

  test('no colour stands among the values that are the same in both sets', () => {
    const shared = [...customProperties(css, ':root')].filter(([, value]) =>
      /#[0-9a-f]{3,8}\b|rgba?\(/i.test(value),
    );
    expect(shared).toEqual([]);
  });

  test("the light set repeats the design system's own light values as they are installed", () => {
    // What the platform gives another value is its look; the rest is copied, so that paper has it.
    const own = new Set([
      '--ground',
      '--ground-2',
      '--panel',
      '--hair',
      '--hair-soft',
      '--ink-2',
      '--ink-3',
      '--accent',
      '--on-accent',
      '--rw-ok',
      '--rw-warn',
      '--rw-danger',
      '--glass-rgb',
    ]);
    const installed = customProperties(
      readFileSync(designSystemTokensFile(), 'utf8'),
      "[data-theme='light']",
    );
    const plain = (value: string | undefined): string | undefined =>
      value?.replace(/(?<![\d.])0\./g, '.').replace(/(\.\d*?)0+(?=\D|$)/g, '$1');
    const missing = [...installed.keys()].filter((name) => !light.has(name));
    const other = [...installed]
      .filter(([name, value]) => !own.has(name) && plain(light.get(name)) !== plain(value))
      .map(([name]) => name);
    expect({ missing, other }).toEqual({ missing: [], other: [] });
  });

  test('every season has a sea in both sets, and the archived one a sun of its own', () => {
    for (const set of [light, chosen]) {
      for (const colour of ['orange', 'green', 'rose', 'blue', 'violet', 'grey']) {
        for (const part of ['sky-a', 'sky-b', '1', '2', '3']) {
          expect(set.get(`--mp-sea-${colour}-${part}`), `${colour} ${part}`).toMatch(
            /^#[0-9a-f]{6}$/,
          );
        }
      }
      expect(set.has('--mp-sea-grey-sun')).toBe(true);
    }
    for (const colour of ['green', 'rose', 'blue', 'violet', 'grey']) {
      const sea = customProperties(css, `[data-season='${colour}']`);
      expect(sea.get('--mp-sea-1')).toBe(`var(--mp-sea-${colour}-1)`);
      expect(sea.get('--mp-sea-sky-a')).toBe(`var(--mp-sea-${colour}-sky-a)`);
    }
  });
});
