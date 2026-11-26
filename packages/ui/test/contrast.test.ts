import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { measure, paint, report } from '../scripts/check-contrast.ts';
import { toHex } from '../scripts/lib/colour.ts';
import {
  conditionalProperties,
  designSystemTokensFile,
  INSTANCE_TOKENS,
  readTheme,
} from '../scripts/lib/tokens.ts';
import { CONTRAST_PAIRS, type ContrastPair, type Paint } from '../src/contrast-pairs.ts';

const theme = readTheme();

function withTokens(changes: Record<string, string>): Map<string, string> {
  return new Map([...theme, ...Object.entries(changes)]);
}

describe('paint', () => {
  const tokens = new Map([
    ['--white', '#ffffff'],
    ['--black', '#000000'],
    ['--veil', 'rgb(0 0 0 / .5)'],
    ['--glass', '0 0 0'],
    ['--half', '.5'],
    ['--alias', 'var(--white)'],
    ['--wrong', '2'],
  ]);

  test('reads an opaque token, through a reference', () => {
    expect(toHex(paint(tokens, '--alias'))).toBe('#ffffff');
  });

  test('lays a translucent token over what is under it', () => {
    expect(toHex(paint(tokens, { wash: '--veil', over: '--white' }))).toBe('#808080');
  });

  test('takes the opacity given as a number or held by a token', () => {
    expect(toHex(paint(tokens, { wash: '--black', alpha: 0.5, over: '--white' }))).toBe('#808080');
    expect(toHex(paint(tokens, { wash: '--glass', alpha: '--half', over: '--white' }))).toBe(
      '#808080',
    );
  });

  test('stacks washes', () => {
    const stacked = paint(tokens, { wash: '--veil', over: { wash: '--veil', over: '--white' } });
    expect(toHex(stacked)).toBe('#404040');
  });

  test('mixes two tokens', () => {
    expect(toHex(paint(tokens, { mix: ['--black', '--white'], share: 0.5 }))).toBe('#636363');
  });

  test('refuses a translucent token with nothing under it', () => {
    expect(() => paint(tokens, '--veil')).toThrow('translucent and has nothing under it');
  });

  test('refuses an opacity outside 0 to 1, a missing token and a value that is not a colour', () => {
    expect(() => paint(tokens, { wash: '--glass', alpha: '--wrong', over: '--white' })).toThrow(
      'not an opacity',
    );
    expect(() => paint(tokens, '--absent')).toThrow('--absent has no value');
    expect(() => paint(tokens, '--half')).toThrow('not a colour this check can read');
  });
});

describe('the combinations of the theme', () => {
  test('all reach their minimum with the installed design system', () => {
    const short = measure(theme).filter(({ passes }) => !passes);
    expect(short).toEqual([]);
  });

  test('ask for 4.5:1 or 3:1 and each have their own description', () => {
    expect(CONTRAST_PAIRS.length).toBeGreaterThan(60);
    expect(new Set(CONTRAST_PAIRS.map(({ min }) => min))).toEqual(new Set([4.5, 3]));
    expect(new Set(CONTRAST_PAIRS.map(({ what }) => what)).size).toBe(CONTRAST_PAIRS.length);
  });

  test('cover the main action, the three inks on the three surfaces, and the focus ring', () => {
    const described = CONTRAST_PAIRS.map(({ what }) => what);
    expect(described).toContain('main action: on-brand on brand');
    for (const ink of ['ink', 'ink-2', 'ink-3']) {
      for (const surface of ['ground', 'ground-2', 'panel']) {
        expect(described).toContain(`text: ${ink} on ${surface}`);
      }
    }
    expect(described).toContain('focus ring: focus on brand');
  });

  test('cover a state on a wash of itself, the destructive button, and where an input control is', () => {
    const described = CONTRAST_PAIRS.map(({ what }) => what);
    for (const surface of ['ground', 'ground-2', 'panel']) {
      for (const state of ['ok', 'warn', 'danger']) {
        expect(described).toContain(`state badge: ${state} on ${state} at 14% over ${surface}`);
      }
      expect(described).toContain(`destructive action: danger on fill-2 over ${surface}`);
      expect(described).toContain(
        `destructive action under a pointer: danger on danger at 14% over ${surface}`,
      );
      expect(described).toContain(`outline of a field: control-line on ${surface}`);
      expect(described).toContain(`outline of a field: control-line on fill over ${surface}`);
      expect(described).toContain(`outline of a field: control-line on fill-2 over ${surface}`);
      expect(described).toContain(
        `outline of a field when more contrast is asked for: ink-2 on fill over ${surface}`,
      );
      expect(described).toContain(
        `placeholder in a field under a pointer: ink-3 on fill-2 over ${surface}`,
      );
      expect(described).toContain(`track of a switch that is off: control-line on ${surface}`);
    }
  });
});

describe('the tokens the combinations name', () => {
  /** Every token a paint names: the colours, and the token that holds an opacity. */
  function tokensOf(paint: Paint): string[] {
    if (typeof paint === 'string') return [paint];
    if ('mix' in paint) return [...paint.mix];
    const alpha = typeof paint.alpha === 'string' ? [paint.alpha] : [];
    return [paint.wash, ...alpha, ...tokensOf(paint.over)];
  }

  const named = new Set(
    CONTRAST_PAIRS.flatMap(({ text, on }) => [...tokensOf(text), ...tokensOf(on)]),
  );

  test('all have a value in the theme', () => {
    expect([...named].filter((token) => !theme.has(token))).toEqual([]);
    expect(named.size).toBeGreaterThan(25);
  });

  /** The tokens of the list that a sheet sets under a condition, each with why the check still holds. */
  const UNDER_A_CONDITION: Record<string, string> = {
    '--t-alpha':
      'more contrast makes the glass dense: the list holds the dense glass for every ink and surface',
  };

  test('are set under a condition only where the list holds that case as well', () => {
    // The design system repeats its light theme for a device that prefers light: the same values, which
    // its own check compares.
    const designSystem = conditionalProperties(
      readFileSync(designSystemTokensFile(), 'utf8'),
      (condition) => condition.includes('prefers-color-scheme: light'),
    );
    const instance = conditionalProperties(readFileSync(INSTANCE_TOKENS, 'utf8'));
    expect(designSystem.size).toBeGreaterThan(0);
    expect(instance.size).toBeGreaterThan(0);
    const conditional = [...named].filter(
      (token) => designSystem.has(token) || instance.has(token),
    );
    expect(conditional.sort()).toEqual(Object.keys(UNDER_A_CONDITION).sort());
    const described = CONTRAST_PAIRS.map(({ what }) => what);
    for (const ink of ['g-ink', 'g-ink-dim', 'g-ink-mute']) {
      for (const surface of ['ground', 'ground-2', 'panel']) {
        expect(described).toContain(`text on dense glass: ${ink} on glass over ${surface}`);
      }
    }
  });
});

describe('measure', () => {
  test("fails the design system's text in the accent colour when the accent is the orange", () => {
    const short = measure(withTokens({ '--accent': '#f8981d' })).filter(({ passes }) => !passes);
    expect(short.map(({ what }) => what)).toEqual(
      expect.arrayContaining([
        'link or plain button: accent on ground',
        'link or plain button: accent on panel',
        'set chip or badge: accent on accent-soft over panel',
      ]),
    );
    expect(short.every(({ ratio }) => ratio < 4.5)).toBe(true);
  });

  test("fails the design system's own state colours on a wash of themselves", () => {
    const short = measure(
      withTokens({ '--rw-ok': '#18794a', '--rw-warn': '#9a5a00', '--rw-danger': '#c8102e' }),
    ).filter(({ passes }) => !passes);
    expect(short.map(({ what }) => what)).toEqual(
      expect.arrayContaining([
        'state badge: ok on ok at 14% over ground-2',
        'state badge: warn on warn at 14% over ground',
        'destructive action: danger on fill-2 over ground-2',
        'destructive action under a pointer: danger on danger at 14% over ground',
      ]),
    );
  });

  test('fails a field outlined with the separator line', () => {
    const short = measure(withTokens({ '--mp-control-line': 'var(--hair)' })).filter(
      ({ passes }) => !passes,
    );
    expect(short.map(({ what }) => what)).toEqual(
      expect.arrayContaining([
        'outline of a field: control-line on panel',
        'track of a switch that is off: control-line on ground',
      ]),
    );
  });

  test('fails a focus ring that takes the orange', () => {
    const short = measure(withTokens({ '--rw-focus': 'var(--mp-brand)' })).filter(
      ({ passes }) => !passes,
    );
    expect(short.map(({ what }) => what)).toContain('focus ring: focus on ground');
  });

  test('fails white on the orange and passes ink on it', () => {
    const pair = (text: string): ContrastPair => ({ what: text, text, on: '--mp-brand', min: 4.5 });
    const [white, ink] = measure(theme, [pair('--panel'), pair('--ink')]);
    expect(white).toMatchObject({ passes: false, text: '#ffffff', on: '#f8981d' });
    expect(white?.ratio).toBeCloseTo(2.21, 2);
    expect(ink).toMatchObject({ passes: true, text: '#1d1d1f' });
    expect(ink?.ratio).toBeCloseTo(7.61, 2);
  });

  test('counts a ratio equal to the minimum as reaching it', () => {
    const [same] = measure(theme, [{ what: 'same', text: '--ink', on: '--ink', min: 1 }]);
    expect(same).toMatchObject({ ratio: 1, passes: true });
  });
});

describe('report', () => {
  const rows = measure(theme, [
    { what: 'label on the orange', text: '--ink', on: '--mp-brand', min: 4.5 },
    { what: 'white on the orange', text: '--panel', on: '--mp-brand', min: 4.5 },
  ]);

  test('writes one line per combination with its verdict, ratio, minimum and colours', () => {
    const [first, second] = report(rows).split('\n');
    expect(first).toBe('pass   7.61:1  (at least 4.5)  #1d1d1f on #f8981d  label on the orange');
    expect(second).toBe('FAIL   2.21:1  (at least 4.5)  #ffffff on #f8981d  white on the orange');
  });

  test('ends with the number that fell short, or says that none did', () => {
    expect(report(rows).split('\n').at(-1)).toBe('1 of 2 combinations below their minimum.');
    expect(report(rows.slice(0, 1)).split('\n').at(-1)).toBe(
      '1 combinations, none below its minimum.',
    );
  });
});
