/**
 * Acceptance tests 4 and 5 of docs/slices/P1-13.md (decision 25): which texts a spreadsheet would read as a
 * formula, by their first character alone.
 */
import { describe, expect, test } from 'vitest';

import { startsFormula } from '../src/formula.ts';

/** The eleven characters of decision 25, by name. */
const STARTS: readonly (readonly [string, string])[] = [
  ['an equals sign', '='],
  ['a plus', '+'],
  ['a minus', '-'],
  ['an at sign', '@'],
  ['a tab', '\t'],
  ['a carriage return', '\r'],
  ['a line feed', '\n'],
  ['a full-width equals sign', '＝'],
  ['a full-width plus', '＋'],
  ['a full-width minus', '－'],
  ['a full-width at sign', '＠'],
];

describe('startsFormula', () => {
  test('there are eleven such characters', () => {
    expect(new Set(STARTS.map(([, character]) => character)).size).toBe(11);
  });

  test.each(STARTS)('%s at the start', (_name, character) => {
    expect(startsFormula(`${character}1+1`)).toBe(true);
    expect(startsFormula(character)).toBe(true);
  });

  test.each(STARTS)('%s in the middle or at the end is a character like any other', (_name, c) => {
    expect(startsFormula(`a${c}b`)).toBe(false);
    expect(startsFormula(`1${c}`)).toBe(false);
    expect(startsFormula(`'${c}1`)).toBe(false);
  });

  test('a plain text does not start a formula', () => {
    for (const text of ['', 'Ana', 'Ștefan', '0722 123 456', "'=1", '"=1"', '(1)', '😀', '−1']) {
      expect(startsFormula(text), text).toBe(false);
    }
  });
});
