/**
 * The parts of a page of text (docs/slices/P1-22.md, 3.14): where a part starts, its address, its name and its
 * language, and the size of a page's name. Every text is invented.
 */
import { describe, expect, test } from 'vitest';

import type { RichTextBlock } from '@platform/content/blocks';
import {
  hasWords,
  headingsBelow,
  partLinks,
  textParts,
  titleSize,
  withoutHeading,
} from '@platform/home/pages/parts.ts';

const text = (en: string, more: Omit<RichTextBlock['body'], 'en'> = {}): RichTextBlock => ({
  key: 'btext000001',
  type: 'rich_text',
  body: { en, ...more },
});

describe('the parts of a text', () => {
  test('start at each heading of level two, the first at the address of the block', () => {
    const parts = textParts(
      text('## What we keep\n\nA name.\n\n### Smaller\n\nMore.\n\n## Who reads it\n\nNobody.'),
      'en',
      undefined,
    );
    expect(parts.map(({ id, name }) => [id, name])).toEqual([
      ['btext000001', 'What we keep'],
      ['btext000001-2', 'Who reads it'],
    ]);
    expect(parts[0]?.block?.body.en).toBe('A name.\n\n### Smaller\n\nMore.');
    expect(parts[1]?.block?.body.en).toBe('Nobody.');
  });

  test('hold the words before the first heading as a part without a name', () => {
    const parts = textParts(text('A first line.\n\n## Named\n\nWords.'), 'en', undefined);
    expect(parts.map(({ name }) => name)).toEqual([null, 'Named']);
    expect(partLinks(parts)).toEqual([{ id: 'btext000001-2', name: 'Named', lang: undefined }]);
  });

  test('say a heading with nothing under it as one, and read a heading without its marks', () => {
    const parts = textParts(text('## **Strong** words\n\n## Alone'), 'en', undefined);
    expect(parts.map(({ name, block }) => [name, block])).toEqual([
      ['Strong words', null],
      ['Alone', null],
    ]);
  });

  test('are read in the language of the page, and marked where English stands in', () => {
    const both = text('## Dates\n\nWords.', { ro: '## Date\n\nCuvinte.' });
    expect(textParts(both, 'ro', undefined)).toMatchObject([{ name: 'Date', lang: undefined }]);
    expect(textParts(both, 'es', undefined)).toMatchObject([{ name: 'Dates', lang: 'en' }]);
    expect(textParts(both, 'es', undefined)[0]?.block?.body).toEqual({ en: 'Words.' });
  });

  test('are none for an empty text, and none for one whose variable has no value', () => {
    expect(textParts(text(''), 'en', undefined)).toEqual([]);
    const open = text('## Until\n\nBy {season.registration_closes_on}.');
    expect(textParts(open, 'en', undefined)).toEqual([]);
    expect(hasWords(open, 'en', undefined)).toBe(false);
  });

  test('without the heading a text opens with, for a part the page names itself', () => {
    const block = text('## Other ways to give\n\nBy transfer.', {
      ro: '## Altfel\n\nPrin virament.',
    });
    expect(withoutHeading(block, 'en').body.en).toBe('By transfer.');
    expect(withoutHeading(block, 'ro').body.ro).toBe('Prin virament.');
    expect(withoutHeading(text('No heading here.'), 'en').body.en).toBe('No heading here.');
  });

  test('with their headings a level lower, for a part whose name stands above them', () => {
    const block = text('## By transfer\n\nTo ## an account.\n\n### Abroad\n\nWords.', {
      ro: '## Prin virament\n\nCuvinte.',
    });
    expect(headingsBelow(block, 'en').body.en).toBe(
      '### By transfer\n\nTo ## an account.\n\n### Abroad\n\nWords.',
    );
    expect(headingsBelow(block, 'ro').body.ro).toBe('### Prin virament\n\nCuvinte.');
    expect(headingsBelow(block, 'es').body).toEqual(headingsBelow(block, 'en').body);
  });
});

describe('the size of a page’s name', () => {
  test('is less for a longer word, by its letters and not by its marks', () => {
    const short = titleSize('Privacy');
    const long = titleSize('Confidențialitate');
    expect(long).not.toBe(short);
    // A title of several short words is a short one: it wraps between them.
    expect(titleSize('Terms and more of them')).toBe(short);
    expect(titleSize('Anunță-mă')).toBe(short);
    // An editor's sentence stands as a heading does, whatever the length of its words.
    const sentence = titleSize('Give a village a week that it will remember for a long time');
    expect(sentence).toContain('min(var(--mp-text-title),');
    expect(sentence).not.toContain('--mp-text-display');
    // A word too long for a phone makes the sentence smaller still, as it does a name.
    expect(titleSize('Confidențialitatea celor care vin cu noi vara')).not.toBe(sentence);
    // Never more than the size of the theme.
    for (const size of [short, long]) expect(size).toContain('min(var(--mp-text-display),');
  });
});
