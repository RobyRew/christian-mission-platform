/**
 * The choice of the gallery in its addresses, and how its seasons are named (src/showcase.ts). Invented names.
 */
import { describe, expect, test } from 'vitest';

import { galleryHref, seasonLabels, seasonYear } from '../src/showcase.ts';

const season = (slug: string, en: string) => ({ slug, name: { en }, archived: false });

describe('galleryHref', () => {
  test('writes what is chosen and nothing else', () => {
    expect(galleryHref({ filter: 'all' })).toBe('/gallery');
    expect(galleryHref({ filter: 'all', season: 'camps-2027' }, { page: 3 })).toBe(
      '/gallery?season=camps-2027&page=3',
    );
    expect(galleryHref({ filter: 'instagram', season: null }, { item: 'abc', page: 1 })).toBe(
      '/gallery/abc?source=instagram',
    );
  });
});

describe('the seasons by their year', () => {
  test('the latest year first', () => {
    const labels = seasonLabels(
      [season('camps-2025', 'Camps 2025'), season('camps-2027', 'Camps 2027')],
      'en',
    );
    expect(labels).toEqual([
      { slug: 'camps-2027', label: '2027' },
      { slug: 'camps-2025', label: '2025' },
    ]);
  });

  test('two of one year by their whole names, and one without a year by its own', () => {
    const labels = seasonLabels(
      [
        season('spring', 'Spring 2027'),
        season('camps', 'Camps 2027'),
        season('first', 'The first'),
      ],
      'en',
    );
    expect(labels.map((one) => one.label)).toEqual(['Spring 2027', 'Camps 2027', 'The first']);
  });

  test('a name in English on a page in another language says so, a year says nothing', () => {
    expect(seasonYear({ name: { en: 'The first' } }, 'ro')).toEqual({
      text: 'The first',
      lang: 'en',
    });
    expect(seasonYear({ name: { en: 'Camps 2027' } }, 'ro')).toEqual({
      text: '2027',
      lang: undefined,
    });
  });
});
