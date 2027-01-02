// What the page editor works out without a page (docs/slices/P1-22.md, 3.8 and repair 31): the mark of a part, the
// fields that are drawn in a language, what differs between two who wrote in one part, the names of the parts, what
// changed from one version to the next, the hour in the reader's zone, and what the script makes of the answers of a
// save. Every word and id is invented.
import { describe, expect, test } from 'vitest';

import type { Block } from '@platform/content/blocks';
import { translator } from '@platform/i18n';

import { BASE, baseOf } from '../src/components/page-editor/base.ts';
import { differingFields, DIFFERING_MAX } from '../src/components/page-editor/clash.ts';
import { BLOCK_FIELDS } from '../src/components/page-editor/fields.ts';
import { blockValues } from '../src/components/page-editor/form.ts';
import { changedParts } from '../src/components/page-editor/frame.ts';
import { datesIn, hourText } from '../src/components/page-editor/hours.ts';
import { hiddenFields, shownFields } from '../src/components/page-editor/shown.ts';
import { outcomeOf, wordsOf } from '../src/components/page-editor/typing.ts';
import { changesBetween } from '../src/components/page-editor/versions.ts';
import { partName } from '../src/components/page-editor/words.ts';

const t = translator('en');

const TEXT = {
  key: 'bexampletx1',
  type: 'rich_text',
  body: { en: '## Who we are\n\nExample words.', ro: '## Cine suntem\n\nCuvinte.' },
} as const satisfies Block;
const QUESTIONS = {
  key: 'bexampleqs1',
  type: 'questions',
  heading: { en: 'Example questions', ro: 'Întrebări exemplu' },
  items: [
    { question: { en: 'One?' }, answer: { en: 'Yes.', ro: 'Da.' } },
    { question: { en: 'Two?' }, answer: { en: 'No.' } },
  ],
} as const satisfies Block;

describe('the mark of a part', () => {
  test('is the same for the same words, whatever the order of the names and however often it is read', () => {
    const other = { body: { ro: TEXT.body.ro, en: TEXT.body.en }, type: TEXT.type, key: TEXT.key };
    expect(baseOf(other as Block)).toBe(baseOf(TEXT));
    expect(baseOf({ ...TEXT, body: { ...TEXT.body, es: undefined } } as unknown as Block)).toBe(
      baseOf(TEXT),
    );
    expect(baseOf(TEXT)).toMatch(BASE);
  });

  test('is another for another word, another language and another order of the items', () => {
    const marks = [
      TEXT,
      { ...TEXT, body: { ...TEXT.body, en: 'Example words!' } },
      { ...TEXT, body: { ...TEXT.body, es: 'Palabras.' } },
      QUESTIONS,
      { ...QUESTIONS, items: [...QUESTIONS.items].reverse() },
    ].map((block) => baseOf(block as Block));
    expect(new Set(marks).size).toBe(marks.length);
  });
});

describe('the fields of a part in one language', () => {
  const specs = BLOCK_FIELDS.questions;
  const values = blockValues(QUESTIONS);

  test('English draws what a part is made of, with an empty item at the end', () => {
    const shown = [...shownFields(specs, values, 'en')];
    expect(shown).toEqual(
      expect.arrayContaining(['heading.en', 'items.0.question.en', 'items.2.question.en']),
    );
    expect(shown.filter((name) => !name.endsWith('.en'))).toEqual([]);
  });

  test('another language draws the words that are written in English, and no new item', () => {
    expect([...shownFields(specs, values, 'es')]).toEqual([
      'heading.es',
      'items.0.question.es',
      'items.0.answer.es',
      'items.1.question.es',
      'items.1.answer.es',
    ]);
    const without = blockValues({ ...QUESTIONS, heading: { en: '' } });
    expect([...shownFields(specs, without, 'ro')]).not.toContain('heading.ro');
  });

  test('what is not drawn is sent with the form all the same, and nothing twice', () => {
    for (const language of ['en', 'ro', 'es'] as const) {
      const shown = shownFields(specs, values, language);
      const hidden = hiddenFields(specs, values, shown).map(([name]) => name);
      expect(hidden.filter((name) => shown.has(name))).toEqual([]);
      expect(new Set([...hidden, ...shown]).size).toBe(hidden.length + shown.size);
      for (const name of Object.keys(values).filter((each) => /^(heading|items)\./.test(each))) {
        expect(shown.has(name) || hidden.includes(name), `${language}: ${name}`).toBe(true);
      }
    }
  });
});

describe('two who wrote in one part', () => {
  test('the fields that differ stand with the words of both, by their names, and the same ones do not', () => {
    const yours = { ...blockValues(QUESTIONS), 'items.1.answer.en': 'No, mine.' };
    const theirs = {
      ...QUESTIONS,
      heading: { ...QUESTIONS.heading, ro: 'Alte întrebări' },
    } as Block;
    expect(differingFields(t, 'questions', yours, theirs)).toEqual([
      { label: 'Heading (Romanian)', yours: 'Întrebări exemplu', theirs: 'Alte întrebări' },
      { label: 'Question 2, Answer (English)', yours: 'No, mine.', theirs: 'No.' },
    ]);
    // The line ends a browser writes its own way are no difference.
    const posted = { ...blockValues(TEXT), 'body.en': TEXT.body.en.replace(/\n/g, '\r\n') };
    expect(differingFields(t, 'rich_text', posted, TEXT)).toEqual([]);
  });

  test('a part written anew shows the first ones alone', () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      question: { en: `Question ${String(index)}?` },
      answer: { en: 'Example.' },
    }));
    const theirs = { ...QUESTIONS, items } as Block;
    expect(differingFields(t, 'questions', blockValues(QUESTIONS), theirs)).toHaveLength(
      DIFFERING_MAX,
    );
  });
});

describe('the name of a part', () => {
  test('is its heading, or the heading its text begins with, in the reader’s language', () => {
    expect(partName(t, QUESTIONS, 'en')).toBe('Example questions');
    expect(partName(t, QUESTIONS, 'ro')).toBe('Întrebări exemplu');
    expect(partName(t, TEXT, 'en')).toBe('Who we are');
    expect(partName(t, TEXT, 'ro')).toBe('Cine suntem');
  });

  test('is its kind for a part without one, and no heading further down is taken for it', () => {
    const plain = { ...TEXT, body: { en: 'Example words.\n\n## Later' } } as Block;
    expect(partName(t, plain, 'en')).toBe(t('content.type.rich_text'));
  });
});

describe('what a version changed', () => {
  test('the parts written, added and taken out, then the order, then nothing', () => {
    const written = { ...TEXT, body: { en: 'Other words.' } } as Block;
    const added = { ...TEXT, key: 'bexampletx2' } as Block;
    expect(changesBetween([TEXT, QUESTIONS], [written, QUESTIONS, added])).toEqual({
      kind: 'parts',
      changed: [written, added],
      removed: [],
    });
    expect(changesBetween([TEXT, QUESTIONS], [TEXT])).toEqual({
      kind: 'parts',
      changed: [],
      removed: [QUESTIONS],
    });
    expect(changesBetween([TEXT, QUESTIONS], [QUESTIONS, TEXT])).toEqual({ kind: 'order' });
    expect(changesBetween([TEXT, QUESTIONS], [TEXT, QUESTIONS])).toEqual({ kind: 'same' });
  });
});

describe('an hour in the zone of whoever reads it', () => {
  const at = new Date('2026-12-02T22:30:00.000Z');
  const now = new Date('2026-12-02T22:45:00.000Z');
  const words = (shape: string) => ({
    shape,
    today: 'Today, {time}',
    yesterday: 'Yesterday, {time}',
  });
  const said = (shape: string, zone: string, from = now): string =>
    hourText(at, words(shape), 'en-GB', zone, from);

  test('the day is the reader’s own', () => {
    expect(said('saved', 'Europe/Madrid')).toBe('23:30');
    expect(said('when', 'Europe/Madrid')).toBe('Today, 23:30');
    expect(said('when', 'Europe/Bucharest')).toBe('Today, 00:30');
    // An hour later it is the next day in Madrid, and the saving was the day before.
    const later = new Date('2026-12-02T23:30:00.000Z');
    expect(said('when', 'Europe/Madrid', later)).toBe('Yesterday, 23:30');
    expect(said('saved', 'Europe/Madrid', later)).toBe('2 Dec, 23:30');
  });

  test('a year that is not this one is written', () => {
    expect(said('date', 'UTC')).toBe('2 Dec, 22:30');
    expect(said('date', 'UTC', new Date('2027-02-01T09:00:00.000Z'))).toBe('2 Dec 2026, 22:30');
  });

  test('an hour inside a sentence is named with its instant', () => {
    expect(JSON.parse(datesIn([['3 Dec 2026, 00:30', at]]))).toEqual({
      '3 Dec 2026, 00:30': '2026-12-02T22:30:00.000Z',
    });
  });
});

describe('the script of the editor', () => {
  test('the version and the mark of a part are no words: a save that only moved them on is none', () => {
    const form = (fields: Record<string, string>): URLSearchParams =>
      new URLSearchParams({ action: 'save', 'body.en': 'Example', ...fields });
    expect(wordsOf(form({ expected: '3', base: 'a' }))).toBe(
      wordsOf(form({ expected: '4', base: 'b' })),
    );
    expect(wordsOf(form({}))).not.toBe(wordsOf(form({ 'body.en': 'Example.' })));
  });

  test('an answer is what its status and its body say together, and any other keeps the words', () => {
    const saved = { expected: 4 };
    expect(outcomeOf(200, { saved })).toEqual({ kind: 'saved', saved });
    expect(outcomeOf(422, { invalid: [] })).toEqual({ kind: 'invalid', faults: [] });
    // Somebody else's words in the part, and a draft that is gone: the editor draws both with what was typed.
    expect(outcomeOf(409, { clash: true })).toEqual({ kind: 'drawn' });
    expect(outcomeOf(409, { no_draft: true })).toEqual({ kind: 'drawn' });
    expect(outcomeOf(409, { waits: true })).toEqual({ kind: 'waits' });
    // What trying again cannot change says what happened.
    expect(outcomeOf(401, { error: 'unauthenticated' })).toEqual({ kind: 'ended' });
    expect(outcomeOf(403, { saved })).toEqual({ kind: 'refused' });
    expect(outcomeOf(404, { gone: true })).toEqual({ kind: 'removed' });
    for (const [status, body] of [
      [200, {}],
      [200, null],
      [302, 'a page'],
      [409, {}],
      [409, { gone: true }],
      [500, undefined],
    ] as const) {
      expect(outcomeOf(status, body), String(status)).toEqual({ kind: 'kept' });
    }
  });

  test('the page in the frame is drawn anew part by part, and whole when its parts are others', () => {
    const part = (name: string, markup = name) => ({ part: name, markup });
    expect(changedParts([part('a'), part('b')], [part('a'), part('b', 'new')])).toEqual([1]);
    expect(changedParts([part('a')], [part('a')])).toEqual([]);
    expect(changedParts([part('a'), part('b')], [part('b'), part('a')])).toBeUndefined();
    expect(changedParts([part('a')], [part('a'), part('b')])).toBeUndefined();
  });
});
