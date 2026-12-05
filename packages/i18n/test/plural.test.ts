// Acceptance test 9 of docs/slices/P1-06.md, its first part: `plural` chooses `.one`, `.few` or `.other` by
// `Intl.PluralRules`, and a form the messages lack falls to `.other` (decision 25).
import { describe, expect, test } from 'vitest';

import { LOCALES, MESSAGES, plural, type Locale } from '../src/index.ts';

const BASE = 'home.countdown.sentence';

/** The suffix a count takes: the category of `Intl.PluralRules`, or `.other` for one the keys do not have. */
function expectedSuffix(locale: Locale, count: number): 'one' | 'few' | 'other' {
  const category = new Intl.PluralRules(locale).select(count);
  return category === 'one' || category === 'few' ? category : 'other';
}

describe('acceptance 9: plural', () => {
  test('separates Romanian 1, 2 to 19 and 20 upwards', () => {
    expect(plural('ro', BASE, 1)).toBe(`${BASE}.one`);
    expect(plural('ro', BASE, 2)).toBe(`${BASE}.few`);
    expect(plural('ro', BASE, 19)).toBe(`${BASE}.few`);
    expect(plural('ro', BASE, 20)).toBe(`${BASE}.other`);
    expect(plural('ro', BASE, 21)).toBe(`${BASE}.other`);
    expect(plural('ro', BASE, 100)).toBe(`${BASE}.other`);
    expect(plural('ro', BASE, 101)).toBe(`${BASE}.few`);
    expect(plural('ro', BASE, 0)).toBe(`${BASE}.few`);
  });

  test('separates English and Spanish 1 from the rest', () => {
    for (const locale of ['en', 'es'] as const) {
      expect(plural(locale, BASE, 1), locale).toBe(`${BASE}.one`);
      expect(plural(locale, BASE, 2), locale).toBe(`${BASE}.other`);
      expect(plural(locale, BASE, 0), locale).toBe(`${BASE}.other`);
      expect(plural(locale, BASE, 19), locale).toBe(`${BASE}.other`);
    }
  });

  test('falls to .other for a category the keys do not have (Spanish "many")', () => {
    expect(new Intl.PluralRules('es').select(1_000_000)).toBe('many');
    expect(plural('es', BASE, 1_000_000)).toBe(`${BASE}.other`);
  });

  test('agrees with Intl.PluralRules from 0 to 250 in every language', () => {
    for (const locale of LOCALES) {
      for (let count = 0; count <= 250; count += 1) {
        expect(plural(locale, BASE, count), `${locale} ${String(count)}`).toBe(
          `${BASE}.${expectedSuffix(locale, count)}`,
        );
      }
    }
  });

  test('gives a key every language holds', () => {
    for (const locale of LOCALES) {
      for (const count of [0, 1, 2, 5, 20, 21, 101, 1_000_000]) {
        expect(
          MESSAGES[locale][plural(locale, BASE, count)],
          `${locale} ${String(count)}`,
        ).toBeTypeOf('string');
      }
    }
  });
});
