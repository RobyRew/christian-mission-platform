import { describe, expect, test } from 'vitest';

import {
  conditionalProperties,
  customProperties,
  effectiveTokens,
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
  const instance =
    ':root { --ground: #fbf8f3; --radius: 12px; }\n@media (x) { :root { --ground: #000; } }';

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

  test('does not take a value from a block nested in the instance block', () => {
    const nested =
      ':root { --ground: #fbf8f3; @media (prefers-color-scheme: dark) { --ground: #000; } }';
    expect(effectiveTokens(designSystem, nested).get('--ground')).toBe('#fbf8f3');
  });

  test('fails when the design system has no light theme block', () => {
    expect(() => effectiveTokens(':root { --a: 1; }', instance)).toThrow(
      'no rule with the selector "[data-theme=\\"light\\"]"',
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

  test("holds the installed design system's light values for what the instance leaves alone", () => {
    expect(tokens.get('--rw-fill')).toBe('rgb(0 0 0 / .045)');
    expect(tokens.get('--g-ink')).toBe('#1d1d1f');
    expect(tokens.get('--t-alpha')).toBe('.66');
  });
});
