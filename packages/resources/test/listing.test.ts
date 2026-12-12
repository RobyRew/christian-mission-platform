/**
 * Acceptance tests 3 to 6 of docs/slices/P1-08.md (decisions 2, 4 and 13): the pure functions of the
 * public listing. One invented set of published resources serves every test; its seasons cover the orders
 * of decision 13 (not archived before archived, newest start first, no start last, then by slug), and its
 * resources are given out of order so that an order in a result comes from the function.
 */
import { describe, expect, test } from 'vitest';

import {
  downloadName,
  itemsInOrder,
  kindsOffered,
  listed,
  readFilter,
  seasonChoices,
  sizeLabel,
  type PublicResource,
} from '../src/listing.ts';

type Season = PublicResource['seasons'][number];

function season(slug: string, startsOn: string | null, archived: boolean): Season {
  return {
    slug,
    name: { en: `Season ${slug}`, ro: `Sezonul ${slug}` },
    startsOn,
    archived,
  };
}

const WINTER_2026 = season('winter-2026', '2026-12-20', false);
const SUMMER_2026 = season('summer-2026', '2026-07-01', false);
const OPEN_DAYS = season('open-days', null, false);
const FAMILY_DAYS = season('family-days', null, false);
const SUMMER_2025 = season('summer-2025', '2025-07-01', true);
const SUMMER_2024 = season('summer-2024', '2024-07-01', true);
const SPRING_DAYS = season('spring-days', null, true);

function resource(
  id: string,
  kind: PublicResource['kind'],
  position: number,
  seasons: Season[],
): PublicResource {
  return {
    id,
    kind,
    title: { en: `Resource ${id}` },
    description: null,
    position,
    seasons,
    items: [{ locale: 'en', type: 'link', href: `https://example.org/${id}` }],
  };
}

const R1 = resource('r1', 'lesson', 2, [SUMMER_2026]);
const R2 = resource('r2', 'lesson', 1, [SUMMER_2026, SUMMER_2025]);
const R3 = resource('r3', 'song', 1, [SUMMER_2026]);
const R4 = resource('r4', 'game', 1, []);
const R5 = resource('r5', 'game', 2, [SUMMER_2025]);
const R6 = resource('r6', 'planning', 1, [WINTER_2026]);
const R7 = resource('r7', 'song', 2, [SPRING_DAYS, SUMMER_2024]);
const R8 = resource('r8', 'planning', 2, [OPEN_DAYS, FAMILY_DAYS]);

/** Out of the order of kind and position, so a sorted result is the function's work. */
const RESOURCES: readonly PublicResource[] = [R5, R8, R1, R7, R4, R3, R6, R2];

const ALL_SLUGS = [
  'winter-2026',
  'summer-2026',
  'family-days',
  'open-days',
  'summer-2025',
  'summer-2024',
  'spring-days',
];

function filterOf(query: string, featured: string | null): ReturnType<typeof readFilter> {
  return readFilter(new URLSearchParams(query), RESOURCES, featured);
}

/** The ids of each kind's section, so a comparison names what was listed. */
function sections(
  filter: Parameters<typeof listed>[1],
  resources: readonly PublicResource[] = RESOURCES,
): { kind: string; ids: string[] }[] {
  return listed(resources, filter).map((section) => ({
    kind: section.kind,
    ids: section.resources.map((item) => item.id),
  }));
}

describe('acceptance 3: readFilter', () => {
  test('3: no season gives the featured season when a resource carries it', () => {
    expect(filterOf('', 'summer-2026')).toEqual({ season: 'summer-2026', kind: 'all' });
    expect(filterOf('', 'winter-2026')).toEqual({ season: 'winter-2026', kind: 'all' });
  });

  test('3: no season gives all when no resource carries the featured season, or none is featured', () => {
    expect(filterOf('', 'autumn-2026')).toEqual({ season: 'all', kind: 'all' });
    expect(filterOf('', null)).toEqual({ season: 'all', kind: 'all' });
  });

  test('3: season=all gives all, even beside a featured season a resource carries', () => {
    expect(filterOf('season=all', 'summer-2026')).toEqual({ season: 'all', kind: 'all' });
    expect(filterOf('season=all', null)).toEqual({ season: 'all', kind: 'all' });
  });

  test('3: a season a resource carries is kept, an archived one included', () => {
    expect(filterOf('season=summer-2025', 'summer-2026')).toEqual({
      season: 'summer-2025',
      kind: 'all',
    });
    expect(filterOf('season=open-days', null)).toEqual({ season: 'open-days', kind: 'all' });
  });

  test('3: an unknown slug is read as absent', () => {
    expect(filterOf('season=autumn-2030', null)).toEqual({ season: 'all', kind: 'all' });
    expect(filterOf('season=autumn-2030', 'autumn-2026')).toEqual({ season: 'all', kind: 'all' });
  });

  test.each([
    ['capitals', 'Summer-2026'],
    ['an underscore', 'summer_2026'],
    ['a path', '../summer-2026'],
    ['a trailing hyphen', 'summer-2026-'],
    ['nothing', ''],
  ])('3: a slug out of form (%s) is read as absent', (_name, slug) => {
    const query = new URLSearchParams({ season: slug }).toString();
    expect(filterOf(query, null)).toEqual({ season: 'all', kind: 'all' });
  });

  test('3: a kind with resources under the season is kept', () => {
    expect(filterOf('season=all&kind=song', null)).toEqual({ season: 'all', kind: 'song' });
    expect(filterOf('season=summer-2025&kind=game', null)).toEqual({
      season: 'summer-2025',
      kind: 'game',
    });
    expect(filterOf('kind=lesson', 'summer-2026')).toEqual({
      season: 'summer-2026',
      kind: 'lesson',
    });
  });

  test.each(['video', 'Song', 'songs', 'all-kinds', ''])(
    '3: an unknown kind (%s) is read as absent',
    (kind) => {
      const query = new URLSearchParams({ season: 'all', kind }).toString();
      expect(filterOf(query, null)).toEqual({ season: 'all', kind: 'all' });
    },
  );

  test('3: a kind the chosen season leaves nothing in is read as absent', () => {
    expect(filterOf('season=summer-2026&kind=game', null)).toEqual({
      season: 'summer-2026',
      kind: 'all',
    });
    expect(filterOf('kind=planning', 'summer-2026')).toEqual({
      season: 'summer-2026',
      kind: 'all',
    });
  });

  test('3: with no resource at all, every filter is all', () => {
    expect(
      readFilter(new URLSearchParams('season=summer-2026&kind=song'), [], 'summer-2026'),
    ).toEqual({ season: 'all', kind: 'all' });
  });
});

describe('acceptance 4: listed', () => {
  test('4: under all, every kind in the order lesson, song, planning, game, each by position', () => {
    expect(sections({ season: 'all', kind: 'all' })).toEqual([
      { kind: 'lesson', ids: ['r2', 'r1'] },
      { kind: 'song', ids: ['r3', 'r7'] },
      { kind: 'planning', ids: ['r6', 'r8'] },
      { kind: 'game', ids: ['r4', 'r5'] },
    ]);
  });

  test('4: under a season, only the resources tagged with it, and a kind with nothing is left out', () => {
    expect(sections({ season: 'summer-2026', kind: 'all' })).toEqual([
      { kind: 'lesson', ids: ['r2', 'r1'] },
      { kind: 'song', ids: ['r3'] },
    ]);
    expect(sections({ season: 'winter-2026', kind: 'all' })).toEqual([
      { kind: 'planning', ids: ['r6'] },
    ]);
  });

  test('4: a resource with two tags is listed under each', () => {
    expect(sections({ season: 'summer-2025', kind: 'all' })).toEqual([
      { kind: 'lesson', ids: ['r2'] },
      { kind: 'game', ids: ['r5'] },
    ]);
    expect(sections({ season: 'spring-days', kind: 'all' })).toEqual([
      { kind: 'song', ids: ['r7'] },
    ]);
    expect(sections({ season: 'summer-2024', kind: 'all' })).toEqual([
      { kind: 'song', ids: ['r7'] },
    ]);
  });

  test('4: a resource without a tag is listed only under all', () => {
    for (const slug of ALL_SLUGS) {
      const ids = sections({ season: slug, kind: 'all' }).flatMap((section) => section.ids);
      expect(ids, slug).not.toContain('r4');
    }
    const everything = sections({ season: 'all', kind: 'all' }).flatMap((section) => section.ids);
    expect(everything).toContain('r4');
  });

  test('4: a kind narrows the list to its one section', () => {
    expect(sections({ season: 'all', kind: 'game' })).toEqual([
      { kind: 'game', ids: ['r4', 'r5'] },
    ]);
    expect(sections({ season: 'summer-2026', kind: 'lesson' })).toEqual([
      { kind: 'lesson', ids: ['r2', 'r1'] },
    ]);
    expect(sections({ season: 'summer-2026', kind: 'game' })).toEqual([]);
  });

  test('4: within a kind the order is by position, whatever the order given', () => {
    const reversed = [...RESOURCES].reverse();
    expect(sections({ season: 'all', kind: 'all' }, reversed)).toEqual(
      sections({ season: 'all', kind: 'all' }),
    );
  });

  test('4: no resource gives no section', () => {
    expect(listed([], { season: 'all', kind: 'all' })).toEqual([]);
  });

  test('4: the sections hold the resources as given', () => {
    const [lessons] = listed(RESOURCES, { season: 'all', kind: 'lesson' });
    expect(lessons?.resources).toEqual([R2, R1]);
  });
});

describe('acceptance 5: seasonChoices', () => {
  test('5: only the seasons a resource carries, each once', () => {
    const slugs = seasonChoices(RESOURCES).map((choice) => choice.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect([...slugs].sort()).toEqual([...ALL_SLUGS].sort());
    expect(seasonChoices([R4])).toEqual([]);
    expect(seasonChoices([R3, R1]).map((choice) => choice.slug)).toEqual(['summer-2026']);
  });

  test('5: not archived first, then archived, each newest start first, no start last, then by slug', () => {
    expect(seasonChoices(RESOURCES).map((choice) => choice.slug)).toEqual(ALL_SLUGS);
  });

  test('5: each choice carries the slug, name, start and whether it is archived', () => {
    const choices = seasonChoices(RESOURCES);
    expect(choices[0]).toEqual({
      slug: 'winter-2026',
      name: { en: 'Season winter-2026', ro: 'Sezonul winter-2026' },
      startsOn: '2026-12-20',
      archived: false,
    });
    expect(choices.find((choice) => choice.slug === 'summer-2025')).toEqual({
      slug: 'summer-2025',
      name: { en: 'Season summer-2025', ro: 'Sezonul summer-2025' },
      startsOn: '2025-07-01',
      archived: true,
    });
  });

  test('5: kindsOffered gives the kinds the season leaves something in, in the order of decision 2', () => {
    expect(kindsOffered(RESOURCES, 'all')).toEqual(['lesson', 'song', 'planning', 'game']);
    expect(kindsOffered(RESOURCES, 'summer-2026')).toEqual(['lesson', 'song']);
    expect(kindsOffered(RESOURCES, 'summer-2025')).toEqual(['lesson', 'game']);
    expect(kindsOffered(RESOURCES, 'winter-2026')).toEqual(['planning']);
    expect(kindsOffered(RESOURCES, 'spring-days')).toEqual(['song']);
    expect(kindsOffered([R4, R5], 'all')).toEqual(['game']);
    expect(kindsOffered([], 'all')).toEqual([]);
  });
});

/**
 * The support letter (docs/slices/P1-07.md, ruling 19): a fifth kind, after `game`, that the list and its
 * filter treat as the other four.
 */
describe('P1-07, ruling 19: a support letter in the public listing', () => {
  const LETTER = resource('r9', 'support_letter', 1, [SUMMER_2026]);
  // Given first, so its place at the end comes from the order of the kinds.
  const WITH_LETTER: readonly PublicResource[] = [LETTER, ...RESOURCES];

  test('is the last section of the list, after the games', () => {
    expect(
      sections({ season: 'all', kind: 'all' }, WITH_LETTER).map((section) => section.kind),
    ).toEqual(['lesson', 'song', 'planning', 'game', 'support_letter']);
    expect(sections({ season: 'summer-2026', kind: 'all' }, WITH_LETTER).at(-1)).toEqual({
      kind: 'support_letter',
      ids: ['r9'],
    });
  });

  test('is offered by the filter under its own season, and listed alone under its kind', () => {
    expect(kindsOffered(WITH_LETTER, 'summer-2026')).toEqual(['lesson', 'song', 'support_letter']);
    expect(kindsOffered(WITH_LETTER, 'winter-2026')).toEqual(['planning']);
    const filter = readFilter(
      new URLSearchParams('season=summer-2026&kind=support_letter'),
      WITH_LETTER,
      null,
    );
    expect(filter).toEqual({ season: 'summer-2026', kind: 'support_letter' });
    expect(sections(filter, WITH_LETTER)).toEqual([{ kind: 'support_letter', ids: ['r9'] }]);
  });

  test('is read as every kind under a season without one', () => {
    expect(
      readFilter(new URLSearchParams('season=winter-2026&kind=support_letter'), WITH_LETTER, null),
    ).toEqual({ season: 'winter-2026', kind: 'all' });
  });
});

describe('acceptance 6: itemsInOrder', () => {
  const EN: PublicResource['items'][number] = {
    locale: 'en',
    type: 'pdf',
    href: '/files/lesson-en.pdf',
    bytes: 120_000,
  };
  const RO: PublicResource['items'][number] = {
    locale: 'ro',
    type: 'link',
    href: 'https://example.org/lectia',
  };
  const ES: PublicResource['items'][number] = {
    locale: 'es',
    type: 'pdf',
    href: '/files/lesson-es.pdf',
    bytes: 2_400_000,
  };

  test('6: the visitor’s language first, then English, Romanian, Spanish', () => {
    const given = [ES, RO, EN];
    expect(itemsInOrder(given, 'en')).toEqual([EN, RO, ES]);
    expect(itemsInOrder(given, 'ro')).toEqual([RO, EN, ES]);
    expect(itemsInOrder(given, 'es')).toEqual([ES, EN, RO]);
  });

  test('6: a language without an item is passed over', () => {
    expect(itemsInOrder([ES, RO], 'en')).toEqual([RO, ES]);
    expect(itemsInOrder([RO, EN], 'es')).toEqual([EN, RO]);
    expect(itemsInOrder([ES], 'ro')).toEqual([ES]);
    expect(itemsInOrder([], 'ro')).toEqual([]);
  });

  test('6: the items given are left in their order', () => {
    const given = [ES, RO, EN];
    itemsInOrder(given, 'en');
    expect(given).toEqual([ES, RO, EN]);
  });
});

describe('acceptance 6: downloadName', () => {
  const TITLE = { en: 'The lost sheep', ro: 'Oaia pierdută', es: 'La oveja perdida' };

  test('6: the title in that language, then the language, ending .pdf', () => {
    expect(downloadName(TITLE, 'ro')).toBe('Oaia pierdută (RO).pdf');
    expect(downloadName(TITLE, 'es')).toBe('La oveja perdida (ES).pdf');
    expect(downloadName(TITLE, 'en')).toBe('The lost sheep (EN).pdf');
  });

  test('6: the English title when that language has none, with the item’s language', () => {
    expect(downloadName({ en: 'The lost sheep' }, 'ro')).toBe('The lost sheep (RO).pdf');
    expect(downloadName({ en: 'The lost sheep', ro: 'Oaia pierdută' }, 'es')).toBe(
      'The lost sheep (ES).pdf',
    );
  });

  test('6: without /, \\ or control characters', () => {
    const name = downloadName({ en: 'Songs/Hymns\\Psalms\u0007\u202e' }, 'ro');
    expect(name).not.toMatch(/[/\\]/);
    // eslint-disable-next-line no-control-regex -- control characters are what this looks for
    expect(name).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    expect(name.endsWith(' (RO).pdf')).toBe(true);
    expect(name).toBe('SongsHymnsPsalms (RO).pdf');
  });
});

describe('acceptance 6: sizeLabel', () => {
  test('6: under a megabyte, whole kilobytes', () => {
    expect(sizeLabel(450_000, 'en')).toMatch(/^450\s?kB$/i);
    expect(sizeLabel(450_400, 'ro')).toMatch(/^450\s?kB$/i);
    expect(sizeLabel(999_000, 'es')).toMatch(/^999\s?kB$/i);
  });

  test('6: from a megabyte, megabytes with at most one decimal, written by the locale', () => {
    expect(sizeLabel(2_500_000, 'en')).toMatch(/^2\.5\s?MB$/i);
    expect(sizeLabel(2_500_000, 'ro')).toMatch(/^2,5\s?MB$/i);
    expect(sizeLabel(2_500_000, 'es')).toMatch(/^2,5\s?MB$/i);
    expect(sizeLabel(1_000_000, 'en')).toMatch(/^1\s?MB$/i);
    expect(sizeLabel(3_000_000, 'ro')).toMatch(/^3\s?MB$/i);
    expect(sizeLabel(12_340_000, 'en')).toMatch(/^12\.3\s?MB$/i);
  });

  test('6: a kilobyte label names no megabyte and a megabyte label no kilobyte', () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      expect(sizeLabel(450_000, locale), locale).not.toMatch(/MB/i);
      expect(sizeLabel(2_500_000, locale), locale).not.toMatch(/kB/i);
    }
  });
});
