/**
 * The parts of About us (packages/home, pages/about.ts; docs/slices/P1-22.md, 3.14): what becomes a part and under which address, whose
 * name it has, how the people of the contact page join the ones of the page, and how the words of a part are set.
 */
import { describe, expect, test } from 'vitest';

import type { Block, PeopleBlock, RichTextBlock } from '@platform/content/blocks';
import type { Locale } from '@platform/i18n';

import {
  type AboutPart,
  aboutParts,
  LEAD_MAX,
  openingOf,
  wordsOf,
} from '@platform/home/pages/about.ts';

const NAMES = { who: 'Who we are', people: 'The people' };

function text(key: string, en: string, ro?: string): RichTextBlock {
  return { key, type: 'rich_text', body: ro === undefined ? { en } : { en, ro } };
}

const HERO: Block = {
  key: 'bhero000001',
  type: 'hero',
  headline: { en: 'About Lantern Hollow' },
};

function team(key: string, people: PeopleBlock['people'], heading?: string): PeopleBlock {
  return {
    key,
    type: 'people',
    people,
    ...(heading === undefined ? {} : { heading: { en: heading } }),
  };
}

function read(
  about: readonly Block[],
  contact: readonly Block[] = [],
  { locale = 'en', routes = ['general', 'director'] }: { locale?: Locale; routes?: string[] } = {},
): ReturnType<typeof aboutParts> {
  return aboutParts({
    about,
    contact,
    images: new Map(),
    values: new Map(),
    locale,
    routes,
    names: NAMES,
  });
}

/** The address, the second address and the name of each part that is not a block. */
const addresses = (parts: readonly AboutPart[]): unknown[] =>
  parts.map((part) => (part.kind === 'block' ? part.block.key : [part.id, part.anchor, part.name]));

const peopleOf = (parts: readonly AboutPart[]) =>
  parts.flatMap((part) => (part.kind === 'people' ? part.people : []));

describe('the parts', () => {
  test('the opening hero is the head of the page and no part', () => {
    expect(openingOf([HERO, text('btext000001', 'Words.')]).hero).toBe(HERO);
    expect(openingOf([text('btext000001', 'Words.'), HERO]).hero).toBeUndefined();
    expect(addresses(read([HERO, text('btext000001', 'Words.')]).parts)).toEqual([
      ['who', 'btext000001', 'Who we are'],
    ]);
  });

  test('a heading of the Editor is the name of its part; the first text and the first people have an address of the site', () => {
    const { parts } = read([
      text('btext000001', '## What we believe\n\nWords.\n\n## Where we work\n\nMore words.'),
      team('bteam000001', [{ name: 'Dan Example', role: { en: 'Director' } }], 'The team'),
      team('bteam000002', [{ name: 'Ina Example', role: { en: 'Treasurer' } }], 'The board'),
    ]);
    expect(addresses(parts)).toEqual([
      ['who', 'btext000001', 'What we believe'],
      ['btext000001-2', undefined, 'Where we work'],
      ['people', 'bteam000001', 'The team'],
      ['bteam000002', undefined, 'The board'],
    ]);
  });

  test('any other block keeps its place among the parts', () => {
    const steps = { key: 'bsteps00001', type: 'steps', items: [] } as unknown as Block;
    expect(addresses(read([text('btext000001', 'Words.'), steps], [HERO]).parts)).toEqual([
      ['who', 'btext000001', 'Who we are'],
      'bsteps00001',
    ]);
  });

  test('in Spanish the first text and the first people have the name of the site where the Editor’s is in English, and every other part says it is English', () => {
    const { parts } = read(
      [
        text('btext000001', '## Who\n\nWords.', '## Cine\n\nCuvinte.'),
        text('btext000002', '## More\n\nWords.'),
        team('bteam000001', [{ name: 'Dan Example', role: { en: 'Director' } }], 'The team'),
        team('bteam000002', [{ name: 'Ina Example', role: { en: 'Treasurer' } }], 'The board'),
      ],
      [],
      { locale: 'es' },
    );
    expect(
      parts.map((part) => (part.kind === 'block' ? part.kind : [part.name, part.lang])),
    ).toEqual([
      [NAMES.who, undefined],
      ['More', 'en'],
      [NAMES.people, undefined],
      ['The board', 'en'],
    ]);
  });

  test('in the language the Editor wrote, the name is the Editor’s', () => {
    const [first] = read([text('btext000001', '## Who\n\nWords.', '## Cine\n\nCuvinte.')], [], {
      locale: 'ro',
    }).parts;
    expect(first).toMatchObject({ name: 'Cine', lang: undefined });
  });
});

describe('the people of the contact page', () => {
  const DAN = { name: 'Dan Example', role: { en: 'Director' }, contact: 'director' };
  const SAM = { name: 'Sam Example', role: { en: 'Coordinator' }, region: { en: 'North' } };

  test('stand after the ones of About us, each person once', () => {
    const { parts } = read(
      [team('bteam000001', [DAN, SAM])],
      [
        team('bteam000009', [
          { name: 'Ana Example', role: { en: 'Office' }, contact: 'general' },
          {
            name: 'sam example',
            role: { en: 'Office' },
            region: { en: 'East' },
            contact: 'general',
          },
        ]),
      ],
    );
    expect(peopleOf(parts).map((person) => person.name)).toEqual([
      'Dan Example',
      'Sam Example',
      'Ana Example',
    ]);
    // About us says who a person is; the contact page adds the subject to write about.
    expect(peopleOf(parts)[1]).toMatchObject({
      role: 'Coordinator',
      region: 'North',
      route: 'general',
    });
  });

  test('two people of one name both stand there; one named twice stands once', () => {
    const office = { name: 'Ana Example', role: { en: 'Office' }, contact: 'general' };
    const { parts } = read(
      [team('bteam000001', [DAN])],
      [
        team('bteam000009', [office, { name: 'Ana Example', role: { en: 'Treasurer' } }]),
        team('bteam000010', [office]),
      ],
    );
    expect(peopleOf(parts).map(({ name, role }) => [name, role])).toEqual([
      ['Dan Example', 'Director'],
      ['Ana Example', 'Office'],
      ['Ana Example', 'Treasurer'],
    ]);
  });

  test.each([
    ['Dan Example', 'Dan'],
    ['Dr. Ionela Example', 'Ionela'],
    ['  Prof. Dr. Ionela Example', 'Ionela'],
    ['I.', 'I.'],
  ])('to %s one writes as to %s', (name, given) => {
    const { parts } = read([team('bteam000001', [{ name, role: { en: 'Director' } }])]);
    expect(peopleOf(parts)[0]?.given).toBe(given);
  });

  test('are the people of a page without any, under the site’s own name', () => {
    const { parts } = read([], [team('bteam000009', [SAM], 'Who answers')]);
    expect(addresses(parts)).toEqual([['people', undefined, 'The people']]);
  });

  test('its words stand under the form, not among the parts', () => {
    const { parts, answers } = read(
      [],
      [HERO, text('btext000009', '## How we answer\n\nBy email.')],
    );
    expect(parts).toEqual([]);
    expect(answers.map((answer) => answer.name)).toEqual(['How we answer']);
  });

  test('a person has a subject only while the form offers it, and one without a role is left out', () => {
    const { parts } = read(
      [team('bteam000001', [DAN, { name: 'Vera Example', role: { en: '' } }])],
      [],
      {
        routes: ['general'],
      },
    );
    expect(peopleOf(parts).map(({ given, route }) => [given, route])).toEqual([['Dan', undefined]]);
  });
});

describe('the words of a part', () => {
  const source = (block: RichTextBlock | undefined): string | undefined => block?.body.en;

  test('open with a short paragraph in large, and each `### ` heading starts a column', () => {
    const words = wordsOf(
      text(
        'btext000001',
        'We come back.\n\nEvery year.\n\n### Morning\n\nGames.\n\n### After lunch\n\nSongs.',
      ),
      'en',
    );
    expect(source(words.lead)).toBe('We come back.');
    expect(source(words.text)).toBe('Every year.');
    expect(words.columns.map((column) => source(column)?.trim())).toEqual([
      '### Morning\n\nGames.',
      '### After lunch\n\nSongs.',
    ]);
  });

  test.each([
    ['a list', '- Games\n- Songs'],
    ['a numbered list', '1. Games\n2. Songs'],
    ['a long paragraph', 'a'.repeat(LEAD_MAX + 1)],
  ])('%s is not set in large', (_, body) => {
    const words = wordsOf(text('btext000001', body), 'en');
    expect(words.lead).toBeUndefined();
    expect(source(words.text)).toBe(body);
  });

  test('words that start with a column have no opening', () => {
    const words = wordsOf(text('btext000001', '### Morning\n\nGames.'), 'en');
    expect([words.lead, words.text, words.columns.length]).toEqual([undefined, undefined, 1]);
  });

  test('are those of the page’s language, and stay English where that has none', () => {
    expect(wordsOf(text('btext000001', 'Words.', 'Cuvinte.'), 'ro').lead?.body.ro).toBe('Cuvinte.');
    expect(wordsOf(text('btext000001', 'Words.'), 'ro').lead?.body).toEqual({ en: 'Words.' });
  });
});
