/** What a form that sets who fetches a person says (src/trip/fetch.ts). Names are invented. */
import { describe, expect, test } from 'vitest';

import { TripError } from '../src/trip/errors.ts';
import { FETCHER_NAME_MAX, readFetcher } from '../src/trip/fetch.ts';

const PERSON = '9e130000-0000-4000-8000-000000000001';

describe('readFetcher', () => {
  test('a person by their id, a name in words, or nobody', () => {
    expect(readFetcher({ person: PERSON, words: '' })).toEqual({ person: PERSON });
    expect(readFetcher({ person: PERSON.toUpperCase() })).toEqual({ person: PERSON });
    expect(readFetcher({ words: '  Pavel Corn ' })).toEqual({ words: 'Pavel Corn' });
    for (const nobody of [{}, { person: '', words: '' }, { person: '', words: '  ' }]) {
      expect(readFetcher(nobody)).toBeNull();
    }
  });

  test('words count before a person', () => {
    expect(readFetcher({ person: PERSON, words: 'Pavel Corn' })).toEqual({ words: 'Pavel Corn' });
  });

  test('a name is at most as long as the table holds, counted in code points', () => {
    const longest = '\u{1F680}'.repeat(FETCHER_NAME_MAX);
    expect(readFetcher({ words: longest })).toEqual({ words: longest });
    expect(() => readFetcher({ words: `${longest}a` })).toThrow(TripError);
  });

  test('refused on the field: an id that is none, two lines, a control character, markup', () => {
    for (const input of [
      { person: 'pavel' },
      { words: 'Pavel\nCorn' },
      { words: 'Pavel\u0007' },
      { words: '<b>Pavel</b>' },
    ]) {
      expect(() => readFetcher(input)).toThrow(
        expect.objectContaining({ code: 'invalid', fields: ['fetcher'] }) as Error,
      );
    }
  });
});
