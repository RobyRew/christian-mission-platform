import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { readTheme } from '../scripts/lib/tokens.ts';
import {
  APPEARANCE_COOKIE,
  APPEARANCE_PARAMETER,
  appearanceCookie,
  appearanceOf,
  APPEARANCES,
  askedAppearance,
} from '../src/appearance.ts';
import { colourIn, themeColours } from '../src/theme-colour.ts';

describe('the choice of light or dark (docs/slices/P1-23.md, section 6)', () => {
  test('is one of two words, in a cookie and a parameter of the same name', () => {
    expect(APPEARANCES).toEqual(['light', 'dark']);
    expect(APPEARANCE_COOKIE).toBe('appearance');
    expect(APPEARANCE_PARAMETER).toBe('appearance');
  });

  test.each([
    ['light', 'light'],
    ['dark', 'dark'],
    ['device', undefined],
    ['Dark', undefined],
    ['dark; Path=/', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('reads %s of a cookie as %s', (value, read) => {
    expect(appearanceOf(value)).toBe(read);
  });

  test('is kept for a year, out of reach of scripts and of other sites', () => {
    expect(appearanceCookie('dark', true)).toBe(
      'appearance=dark; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax; Secure',
    );
    expect(appearanceCookie('light', false)).toBe(
      'appearance=light; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax',
    );
  });

  test('is taken away when it goes back to the device', () => {
    expect(appearanceCookie(undefined, true)).toBe(
      'appearance=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure',
    );
  });

  test('an address asks for light, for dark, for the device, or for nothing', () => {
    expect(askedAppearance('light')).toEqual({ value: 'light' });
    expect(askedAppearance('dark')).toEqual({ value: 'dark' });
    expect(askedAppearance('device')).toEqual({ value: undefined });
    for (const other of [null, '', 'auto', 'DARK']) expect(askedAppearance(other)).toBeUndefined();
  });
});

describe('the colour of the browser around a page', () => {
  test('is the canvas of the set that was chosen, in one line', () => {
    expect(themeColours('light')).toEqual([{ colour: readTheme().get('--ground') }]);
    expect(themeColours('dark')).toEqual([{ colour: readTheme('dark').get('--ground') }]);
  });

  test('is both, each for what the device asks for, where nobody chose', () => {
    expect(themeColours(undefined)).toEqual([
      { colour: '#fbf8f3', media: '(prefers-color-scheme: light)' },
      { colour: '#1e1b18', media: '(prefers-color-scheme: dark)' },
    ]);
  });

  test('is another ground of the theme where a page names one, read from the right set', () => {
    expect(themeColours('dark', '--mp-frame')).toEqual([{ colour: '#13110f' }]);
    expect(colourIn('light', '--mp-frame')).toBe('#f1eadf');
    expect(() => colourIn('light', '--mp-absent')).toThrow('no colour for --mp-absent in light');
  });

  test('is read from a sheet whose light set stands before its dark one', () => {
    const css = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8');
    expect(css.indexOf('--ground: #fbf8f3')).toBeLessThan(css.indexOf('--ground: #1e1b18'));
  });
});
