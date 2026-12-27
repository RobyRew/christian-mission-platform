// What a file's name says of the material in it (src/components/resource-editor/propose.ts; docs/slices/P1-22.md, 3.8:
// start with the file, the title is proposed from its name): the title, the language and the material that has none in it.
import { describe, expect, test } from 'vitest';

import {
  choiceOf,
  proposed,
  type Taker,
  takerOf,
} from '../src/components/resource-editor/propose.ts';

describe('the name of a file', () => {
  test.each([
    ['A-son-comes-home_ES.pdf', 'A son comes home', 'es'],
    ['a son comes home (Spanish).pdf', 'A son comes home', 'es'],
    ['RO_Fiul se intoarce.pdf', 'Fiul se intoarce', 'ro'],
    ['Fiul se întoarce - română.pdf', 'Fiul se întoarce', 'ro'],
    ['04 A son comes home.pdf', 'A son comes home', undefined],
    ['4. A son comes home (2).pdf', 'A son comes home', undefined],
    ['3 candles.pdf', '3 candles', undefined],
    ['C:\\Users\\example\\rules.en.pdf', 'Rules', 'en'],
  ])('%s is %s', (name, title, locale) => {
    expect(proposed(name)).toEqual({ title, locale });
  });

  test('keeps a small word of the title that is written like a language', () => {
    expect(proposed('Pan en la mesa y pan es.pdf').locale).toBeUndefined();
    expect(proposed('En camino.pdf')).toEqual({ title: 'En camino', locale: undefined });
  });

  test('says nothing when it holds no words', () => {
    expect(proposed('.pdf').title).toBe('');
    expect(takerOf(proposed('.pdf'), [{ id: 'one', titles: [''], missing: ['en'] }])).toBe(
      undefined,
    );
  });
});

describe('the material a file goes to', () => {
  const takers: Taker[] = [
    { id: 'sea', titles: ['Who made the sea'], missing: ['es'], number: 1 },
    { id: 'son', titles: ['A son comes home', 'Fiul se întoarce'], missing: ['es'], number: 4 },
    { id: 'song', titles: ['Seven wells'], missing: ['ro', 'es'], number: Number.NaN },
  ];
  const goes = (name: string): string | undefined => takerOf(proposed(name), takers)?.id;

  test('is the one of its title in any language, written with or without accents', () => {
    expect(goes('a-son-comes-home-ES.pdf')).toBe('son');
    expect(goes('Fiul se intoarce_ES.pdf')).toBe('son');
    expect(goes('SEVEN WELLS.pdf')).toBe('song');
  });

  test('is the lesson of its number', () => {
    expect(goes('lectia-4-ES.pdf')).toBe('son');
    expect(goes('Lección 1 ES.pdf')).toBe('sea');
    expect(goes('lesson-4_A-son-comes-home_ES.pdf')).toBe('son');
    expect(goes('lesson 4 Another one ES.pdf')).toBeUndefined();
    expect(goes('lesson 9 ES.pdf')).toBeUndefined();
  });

  test('is none that has the language already', () => {
    expect(goes('a-son-comes-home-RO.pdf')).toBeUndefined();
    expect(goes('lesson-4-RO.pdf')).toBeUndefined();
  });
});

describe('the two lists of the strip', () => {
  const takers: Taker[] = [
    { id: 'son', titles: ['A son comes home'], missing: ['es'], number: 4 },
    { id: 'wells', titles: ['Seven wells'], missing: ['en', 'es'], number: Number.NaN },
  ];
  const opened = { to: 'new.lesson', locale: 'en' };

  test('take the material and the language the name says', () => {
    expect(choiceOf(proposed('A-son-comes-home_ES.pdf'), takers, opened, {})).toEqual({
      to: 'son',
      locale: 'es',
    });
    // No language in the name: the first the material has nothing in.
    expect(choiceOf(proposed('Seven wells.pdf'), takers, opened, {})).toEqual({
      to: 'wells',
      locale: 'en',
    });
  });

  test('go back to what the strip was opened with for a file whose name says nothing of them', () => {
    // The strip of a file chosen before stood at that file's lesson; the next one is a new material.
    expect(choiceOf(proposed('The long rope.pdf'), takers, opened, {})).toEqual(opened);
  });

  test('keep what the person chose, or opened the strip for', () => {
    const son = proposed('A-son-comes-home_ES.pdf');
    expect(choiceOf(son, takers, opened, { to: 'new.song' })).toEqual({
      to: 'new.song',
      locale: 'es',
    });
    expect(choiceOf(son, takers, opened, { locale: 'ro' })).toEqual({ to: 'son', locale: 'ro' });
    // From the row of a material for one of the two languages it misses.
    const row = { to: 'wells', locale: 'es' };
    expect(choiceOf(proposed('scan 12.pdf'), takers, row, row)).toEqual(row);
  });
});
