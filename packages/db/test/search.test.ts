// The words of a search (src/search.ts; docs/slices/P1-22.md, 3.2): folded as the database folds a name, bounded, and
// bound as a value in every condition. What the conditions find is in apps/app/test/search.integration.test.ts.
import { describe, expect, test } from 'vitest';

import {
  beginsWords,
  foldText,
  holdsWords,
  nearness,
  SEARCH_LONGEST,
  SEARCH_WORDS,
  searchWords,
} from '../src/search.ts';

describe('the words of a search', () => {
  test('lose their case, their accents and the spaces round them, and come once each', () => {
    expect(searchWords('  Sofía   EXAMPLE sofia ')).toEqual(['sofia', 'example']);
    expect(searchWords('Ștefan Țurcanu')).toEqual(['stefan', 'turcanu']);
    expect(foldText('  Lucía\n Example ')).toBe('lucia example');
  });

  test('are none for nothing, for accents alone, for a text too long and for what is no text', () => {
    for (const typed of [
      '',
      '   ',
      '\u0301',
      'a'.repeat(SEARCH_LONGEST + 1),
      undefined,
      7,
      ['a'],
    ]) {
      expect(searchWords(typed)).toEqual([]);
    }
    expect(searchWords('a'.repeat(SEARCH_LONGEST))).toHaveLength(1);
  });

  test('are parted by a control character and are no more than six', () => {
    expect(searchWords('ana\u0000example')).toEqual(['ana', 'example']);
    expect(searchWords('a b c d e f g h')).toHaveLength(SEARCH_WORDS);
  });

  test('stand in no condition: each names the place of the bound value', () => {
    for (const written of [holdsWords, beginsWords, nearness]) {
      const sql = written('p.given_name', '$3');
      expect(sql).toContain('$3::text[]');
      expect(sql).not.toMatch(/\blike\b|~/i);
    }
  });
});
