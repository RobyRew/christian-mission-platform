import { describe, expect, test } from 'vitest';

import {
  DATA_CLASSES,
  definitionSchema,
  FILE_KINDS,
  FORM_KINDS,
  missingTranslations,
  newKey,
  OPTION_KEY,
  QUESTION_KEY,
  QUESTION_TYPES,
  textIn,
} from '../src/definition.ts';
import type { Definition, QuestionType } from '../src/definition.ts';
import {
  LABEL_MAX,
  MAX_QUESTIONS,
  OPTIONS_MAX,
  OPTIONS_MIN,
  SCHEMA_MAX_BYTES,
} from '../src/limits.ts';
import {
  allTypes,
  dateQuestion,
  fileQuestion,
  longText,
  multipleChoice,
  numberQuestion,
  optionKey,
  options,
  parseDefinition,
  questionKey,
  rating,
  rawDefinition,
  shortText,
  singleChoice,
  text,
  yesNo,
} from './support/definitions.ts';
import type { Raw } from './support/definitions.ts';

// docs/slices/P1-11.md, acceptance tests 1 to 5.

function accepts(raw: unknown): boolean {
  return definitionSchema.safeParse(raw).success;
}

function questionOf(definition: Definition, type: QuestionType): Definition['questions'][number] {
  const found = definition.questions.find((question) => question.type === type);
  if (found === undefined) {
    throw new Error(`no question of the type ${type}`);
  }
  return found;
}

describe('the names of the schema', () => {
  test('lists the types, kinds, classes and file kinds the contract names', () => {
    expect([...QUESTION_TYPES]).toEqual([
      'short_text',
      'long_text',
      'single_choice',
      'multiple_choice',
      'number',
      'date',
      'yes_no',
      'rating',
      'file',
    ]);
    expect([...FORM_KINDS]).toEqual(['application', 'survey', 'testimonial', 'travel']);
    expect([...DATA_CLASSES]).toEqual(['C2', 'C3']);
    expect([...FILE_KINDS]).toEqual(['image', 'pdf']);
  });

  test('has key patterns of a prefix and ten of a-z0-9', () => {
    expect(QUESTION_KEY.test('qabcdefghij')).toBe(true);
    expect(QUESTION_KEY.test('q0123456789')).toBe(true);
    expect(QUESTION_KEY.test('oabcdefghij')).toBe(false);
    expect(OPTION_KEY.test('oabcdefghij')).toBe(true);
    expect(OPTION_KEY.test('qabcdefghij')).toBe(false);
    expect(OPTION_KEY.test('oabcdefghi')).toBe(false);
  });
});

describe('definitionSchema accepts', () => {
  test('one valid question of each of the nine types', () => {
    const result = definitionSchema.safeParse(rawDefinition(...allTypes()));
    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.data.questions.map((question) => question.type)).toEqual([...QUESTION_TYPES]);
    expect(result.data.questions.map((question) => question.key)).toEqual(
      allTypes().map((question) => question['key']),
    );
  });

  test.each([...QUESTION_TYPES])('a lone question of the type %s', (type) => {
    const raw = allTypes().find((question) => question['type'] === type);
    expect(raw).toBeDefined();
    expect(accepts(rawDefinition(raw ?? {}))).toBe(true);
  });

  test('a definition with no questions', () => {
    expect(parseDefinition({ questions: [] })).toEqual({ questions: [] });
  });

  test('the defaults of the contract on every question', () => {
    const definition = parseDefinition(rawDefinition(...allTypes()));
    for (const question of definition.questions) {
      expect(question.required).toBe(false);
      expect(question.class).toBe('C2');
    }
    expect(questionOf(definition, 'short_text')).toMatchObject({ maxLength: 100 });
    expect(questionOf(definition, 'long_text')).toMatchObject({ maxLength: 2000 });
    expect(questionOf(definition, 'number')).toMatchObject({ integer: true });
    expect(questionOf(definition, 'rating')).toMatchObject({ scale: 5 });
  });

  test('the settings it is given in place of the defaults', () => {
    const definition = parseDefinition(
      rawDefinition(
        shortText(1, { maxLength: 200, required: true, class: 'C3' }),
        longText(2, { maxLength: 4000 }),
        numberQuestion(3, { integer: false, min: -1.5, max: 1e15 }),
        rating(4, { scale: 10 }),
        multipleChoice(5, { minSelected: 2, maxSelected: 4 }),
        dateQuestion(6, { min: '2027-02-28', max: '2028-02-29' }),
        fileQuestion(7, { kinds: ['pdf'] }),
      ),
    );
    expect(definition.questions[0]).toMatchObject({
      maxLength: 200,
      required: true,
      class: 'C3',
    });
    expect(definition.questions[1]).toMatchObject({ maxLength: 4000 });
    expect(definition.questions[2]).toMatchObject({ integer: false, min: -1.5, max: 1e15 });
    expect(definition.questions[3]).toMatchObject({ scale: 10 });
    expect(definition.questions[4]).toMatchObject({ minSelected: 2, maxSelected: 4 });
    expect(definition.questions[5]).toMatchObject({ min: '2027-02-28', max: '2028-02-29' });
    expect(definition.questions[6]).toMatchObject({ kinds: ['pdf'] });
  });

  test.each<[string, Raw]>([
    ['a label of 200 characters', shortText(1, { label: text('x'.repeat(LABEL_MAX)) })],
    [
      'a label of 200 code points that are 400 UTF-16 units',
      shortText(1, { label: text('\u{1f600}'.repeat(LABEL_MAX)) }),
    ],
    ['a hint with a line break', shortText(1, { hint: text('first\nsecond') })],
    ['a hint of 500 characters', shortText(1, { hint: text('x'.repeat(500)) })],
    ['a lone `<` in a label', shortText(1, { label: text('a < b, 3<4, <3') })],
    ['two options', singleChoice(1, { options: options(OPTIONS_MIN) })],
    ['thirty options', singleChoice(1, { options: options(OPTIONS_MAX) })],
    ['thirty options on a multiple choice', multipleChoice(1, { options: options(OPTIONS_MAX) })],
    [
      'selected counts at the option count',
      multipleChoice(1, { options: options(3), minSelected: 3, maxSelected: 3 }),
    ],
    ['one selected at the least', multipleChoice(1, { minSelected: 1 })],
    ['a number whose min equals its max', numberQuestion(1, { min: 4, max: 4 })],
    [
      'a decimal bound on a non-integer number',
      numberQuestion(1, { integer: false, min: 0.5, max: 2.5 }),
    ],
    ['a date whose min equals its max', dateQuestion(1, { min: '2027-07-15', max: '2027-07-15' })],
    ['29 February of a leap year', dateQuestion(1, { min: '2028-02-29' })],
    ['a scale of 3', rating(1, { scale: 3 })],
    ['a scale of 10', rating(1, { scale: 10 })],
    ['a file question of both kinds', fileQuestion(1, { kinds: ['pdf', 'image'] })],
    ['a yes/no question', yesNo(1)],
    ['a class of C3', yesNo(1, { class: 'C3' })],
  ])('%s', (_name, question) => {
    expect(accepts(rawDefinition(question))).toBe(true);
  });

  test('40 questions', () => {
    const questions = Array.from({ length: MAX_QUESTIONS }, (_, i) => shortText(i + 1));
    expect(accepts(rawDefinition(...questions))).toBe(true);
  });

  test('40 questions of 30 options, the largest shape a person is likely to write', () => {
    const questions = Array.from({ length: MAX_QUESTIONS }, (_, i) =>
      singleChoice(i + 1, { options: options(OPTIONS_MAX) }),
    );
    expect(Buffer.byteLength(JSON.stringify(rawDefinition(...questions)), 'utf8')).toBeLessThan(
      SCHEMA_MAX_BYTES,
    );
    expect(accepts(rawDefinition(...questions))).toBe(true);
  });
});

describe('definitionSchema refuses', () => {
  const full = { en: 'Full', ro: 'Plin', es: 'Lleno' };

  test.each<[string, Raw]>([
    ['a label without English', shortText(1, { label: { ro: 'Doar romana' } })],
    ['an empty English label', shortText(1, { label: { en: '' } })],
    ['an English label blank after trimming', shortText(1, { label: { en: ' \u00a0\t \n ' } })],
    ['a label of 201 characters', shortText(1, { label: text('x'.repeat(LABEL_MAX + 1)) })],
    [
      'a label of 201 code points',
      shortText(1, { label: text('\u{1f600}'.repeat(LABEL_MAX + 1)) }),
    ],
    [
      'a Romanian label of 201 characters',
      shortText(1, { label: text('ok', { ro: 'x'.repeat(LABEL_MAX + 1) }) }),
    ],
    ['a label with a line break', shortText(1, { label: text('one\ntwo') })],
    ['a label with a carriage return', shortText(1, { label: text('one\rtwo') })],
    ['a label with a tab', shortText(1, { label: text('one\ttwo') })],
    ['a label with markup', shortText(1, { label: text('<b>bold</b>') })],
    ['a Spanish label with markup', shortText(1, { label: text('ok', { es: '<i>x' }) })],
    ['a hint with markup', shortText(1, { hint: text('see <b>this</b>') })],
    ['a hint with a control character', shortText(1, { hint: text('a\u0000b') })],
    ['a hint of 501 characters', shortText(1, { hint: text('x'.repeat(501)) })],
    ['a hint without English', shortText(1, { hint: { ro: 'x' } })],
    [
      'an option label with markup',
      singleChoice(1, {
        options: [
          { key: optionKey(1), label: text('One') },
          { key: optionKey(2), label: text('<b>Two</b>') },
        ],
      }),
    ],
    [
      'an option label with a line break',
      singleChoice(1, {
        options: [
          { key: optionKey(1), label: text('One') },
          { key: optionKey(2), label: text('Two\nlines') },
        ],
      }),
    ],
    [
      'an option label of 101 characters',
      singleChoice(1, {
        options: [
          { key: optionKey(1), label: text('One') },
          { key: optionKey(2), label: text('x'.repeat(101)) },
        ],
      }),
    ],
    [
      'an option label without English',
      singleChoice(1, {
        options: [
          { key: optionKey(1), label: text('One') },
          { key: optionKey(2), label: { ro: 'Doi' } },
        ],
      }),
    ],
    ['a question key without the q', shortText(1, { key: 'aaaaaaaaaaa' })],
    ['a question key with an option prefix', shortText(1, { key: optionKey(1) })],
    ['a question key in capitals', shortText(1, { key: 'qABCDEFGHIJ' })],
    ['a question key of nine characters', shortText(1, { key: 'qaaaaaaaaa' })],
    ['a question key of eleven characters', shortText(1, { key: 'qaaaaaaaaaaa' })],
    ['a question key with a dash', shortText(1, { key: 'q-aaaaaaaaa' })],
    ['an empty question key', shortText(1, { key: '' })],
    ['a question without a key', { type: 'yes_no', label: text('No key') }],
    [
      'an option key with a question prefix',
      singleChoice(1, {
        options: [
          { key: questionKey(1), label: text('One') },
          { key: optionKey(2), label: text('Two') },
        ],
      }),
    ],
    [
      'an option key in capitals',
      singleChoice(1, {
        options: [
          { key: 'oABCDEFGHIJ', label: text('One') },
          { key: optionKey(2), label: text('Two') },
        ],
      }),
    ],
    [
      'an option key that is short',
      singleChoice(1, {
        options: [
          { key: 'o123', label: text('One') },
          { key: optionKey(2), label: text('Two') },
        ],
      }),
    ],
    ['a single choice with one option', singleChoice(1, { options: options(1) })],
    ['a single choice with no option', singleChoice(1, { options: [] })],
    ['a single choice with 31 options', singleChoice(1, { options: options(OPTIONS_MAX + 1) })],
    [
      'a single choice without options',
      {
        key: questionKey(1),
        type: 'single_choice',
        label: text('x'),
      },
    ],
    ['a multiple choice with one option', multipleChoice(1, { options: options(1) })],
    ['a multiple choice with 31 options', multipleChoice(1, { options: options(OPTIONS_MAX + 1) })],
    [
      'two options with one key',
      singleChoice(1, {
        options: [
          { key: optionKey(1), label: text('One') },
          { key: optionKey(1), label: text('Two') },
          { key: optionKey(3), label: text('Three') },
        ],
      }),
    ],
    [
      'two options with one key on a multiple choice',
      multipleChoice(1, {
        options: [
          { key: optionKey(1), label: text('One') },
          { key: optionKey(1), label: text('Two') },
        ],
      }),
    ],
    ['a number whose min is above its max', numberQuestion(1, { min: 5, max: 4 })],
    ['a number bound that is not finite', numberQuestion(1, { max: Number.POSITIVE_INFINITY })],
    ['a number bound beyond the magnitude limit', numberQuestion(1, { max: 2e15 })],
    ['a number bound below minus the limit', numberQuestion(1, { integer: false, min: -2e15 })],
    ['a non-integer min on an integer number', numberQuestion(1, { min: 1.5 })],
    ['a non-integer max on an integer number', numberQuestion(1, { integer: true, max: 9.25 })],
    [
      'a date whose min is after its max',
      dateQuestion(1, { min: '2027-07-16', max: '2027-07-15' }),
    ],
    ['a min date that does not exist', dateQuestion(1, { min: '2027-02-30' })],
    ['a max date that does not exist', dateQuestion(1, { max: '2027-02-29' })],
    ['a date bound in the wrong form', dateQuestion(1, { min: '15/07/2027' })],
    ['a date bound without padding', dateQuestion(1, { max: '2027-7-15' })],
    ['a month 13', dateQuestion(1, { min: '2027-13-01' })],
    ['a minSelected above maxSelected', multipleChoice(1, { minSelected: 3, maxSelected: 2 })],
    [
      'a minSelected above the option count',
      multipleChoice(1, { options: options(3), minSelected: 4 }),
    ],
    [
      'a maxSelected above the option count',
      multipleChoice(1, { options: options(3), maxSelected: 4 }),
    ],
    ['a minSelected of 0', multipleChoice(1, { minSelected: 0 })],
    ['a non-integer maxSelected', multipleChoice(1, { maxSelected: 2.5 })],
    ['a rating scale of 2', rating(1, { scale: 2 })],
    ['a rating scale of 11', rating(1, { scale: 11 })],
    ['a rating scale that is not an integer', rating(1, { scale: 5.5 })],
    ['a short text maxLength of 0', shortText(1, { maxLength: 0 })],
    ['a short text maxLength of 201', shortText(1, { maxLength: 201 })],
    ['a long text maxLength of 4001', longText(1, { maxLength: 4001 })],
    ['a long text maxLength of 0', longText(1, { maxLength: 0 })],
    ['a file question with no kind', fileQuestion(1, { kinds: [] })],
    [
      'a file question without kinds',
      {
        key: questionKey(1),
        type: 'file',
        label: text('x'),
      },
    ],
    ['a file question with an unknown kind', fileQuestion(1, { kinds: ['video'] })],
    ['a file question with a repeated kind', fileQuestion(1, { kinds: ['pdf', 'pdf'] })],
    ['an unknown type', shortText(1, { type: 'email' })],
    ['a type in capitals', shortText(1, { type: 'SHORT_TEXT' })],
    ['an unknown property on a question', shortText(1, { placeholder: 'x' })],
    ['a setting of another type on a question', shortText(1, { options: options(2) })],
    ['a scale on a number question', numberQuestion(1, { scale: 5 })],
    [
      'an unknown property on an option',
      singleChoice(1, {
        options: [
          { key: optionKey(1), label: text('One'), extra: true },
          { key: optionKey(2), label: text('Two') },
        ],
      }),
    ],
    ['an unknown property on a label', shortText(1, { label: { en: 'x', fr: 'y' } })],
    ['an unknown property on a hint', shortText(1, { hint: { en: 'x', fr: 'y' } })],
    ['a class of C1', shortText(1, { class: 'C1' })],
    ['a class of C4', shortText(1, { class: 'C4' })],
    ['a class in lower case', shortText(1, { class: 'c2' })],
    ['a required that is not a boolean', shortText(1, { required: 'yes' })],
  ])('%s', (_name, question) => {
    expect(accepts(rawDefinition(question))).toBe(false);
  });

  test('41 questions', () => {
    const questions = Array.from({ length: MAX_QUESTIONS + 1 }, (_, i) => shortText(i + 1));
    expect(accepts(rawDefinition(...questions))).toBe(false);
  });

  test('two questions with one key', () => {
    expect(accepts(rawDefinition(shortText(1), yesNo(1)))).toBe(false);
    expect(accepts(rawDefinition(shortText(1), yesNo(2), longText(1)))).toBe(false);
  });

  test('an unknown property on the definition', () => {
    expect(accepts({ questions: [], extra: true })).toBe(false);
    expect(accepts({ questions: [shortText(1)], version: 1 })).toBe(false);
  });

  test.each<[string, unknown]>([
    ['a definition without questions', {}],
    ['questions that are not an array', { questions: 'none' }],
    ['a null definition', null],
    ['an array in place of the definition', []],
    ['a text in place of the definition', 'questions'],
  ])('%s', (_name, input) => {
    expect(accepts(input)).toBe(false);
  });

  test('a definition over SCHEMA_MAX_BYTES', () => {
    // 40 questions of 30 options, each label in three languages at the 100-character limit.
    const big = 'x'.repeat(100);
    const questions = Array.from({ length: MAX_QUESTIONS }, (_, i) =>
      singleChoice(i + 1, {
        options: Array.from({ length: OPTIONS_MAX }, (_option, j) => ({
          key: optionKey(j + 1),
          label: { en: big, ro: big, es: big },
        })),
      }),
    );
    const raw = rawDefinition(...questions);
    expect(Buffer.byteLength(JSON.stringify(raw), 'utf8')).toBeGreaterThan(SCHEMA_MAX_BYTES);
    expect(accepts(raw)).toBe(false);
  });

  test('a definition over SCHEMA_MAX_BYTES by its multi-byte text, not its character count', () => {
    // Every option label is 100 code points of 3 bytes each; the characters alone stay far below
    // SCHEMA_MAX_BYTES, the UTF-8 bytes do not.
    const wide = '\u20ac'.repeat(100);
    const questions = Array.from({ length: MAX_QUESTIONS }, (_, i) =>
      singleChoice(i + 1, {
        options: Array.from({ length: 10 }, (_option, j) => ({
          key: optionKey(j + 1),
          label: { en: wide, ro: wide, es: wide },
        })),
      }),
    );
    const raw = rawDefinition(...questions);
    const characters = JSON.stringify(raw).length;
    const bytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
    expect(characters).toBeLessThan(SCHEMA_MAX_BYTES);
    expect(bytes).toBeGreaterThan(SCHEMA_MAX_BYTES);
    expect(accepts(raw)).toBe(false);
  });

  test('the same shapes at their limits stay accepted', () => {
    expect(
      accepts(
        rawDefinition(
          shortText(1, { label: full }),
          singleChoice(2, {
            options: [
              { key: optionKey(1), label: full },
              { key: optionKey(2), label: full },
            ],
          }),
        ),
      ),
    ).toBe(true);
  });
});

describe('the output of definitionSchema', () => {
  test('holds labels, hints and option labels in NFC and trimmed', () => {
    const definition = parseDefinition(
      rawDefinition(
        singleChoice(1, {
          label: text('  Cafe\u0301 \u00a0', { ro: ' Cafe\u0301 ro ', es: 'Cafe\u0301 es\n' }),
          hint: text('\n Hint\u0301 \n', { ro: '  Ajutor\u0301' }),
          options: [
            { key: optionKey(1), label: text(' Re\u0301sume\u0301 ') },
            { key: optionKey(2), label: text('Two') },
          ],
        }),
      ),
    );
    const question = definition.questions[0];
    if (question?.type !== 'single_choice') {
      throw new Error('expected a single choice');
    }
    expect(question.label).toEqual({
      en: 'Caf\u00e9',
      ro: 'Caf\u00e9 ro',
      es: 'Caf\u00e9 es',
    });
    expect(question.hint).toEqual({
      en: 'Hint\u0301'.normalize('NFC'),
      ro: 'Ajutor\u0301'.normalize('NFC'),
    });
    expect(question.options[0]?.label.en).toBe('R\u00e9sum\u00e9');
  });

  test('turns line breaks of a hint to \\n and keeps them', () => {
    const definition = parseDefinition(
      rawDefinition(shortText(1, { hint: text('one\r\ntwo\rthree') })),
    );
    expect(definition.questions[0]?.hint).toEqual({ en: 'one\ntwo\nthree' });
  });

  test('leaves out a blank Romanian or Spanish text', () => {
    const definition = parseDefinition(
      rawDefinition(
        shortText(1, {
          label: { en: 'Name', ro: '   ', es: '' },
          hint: { en: 'Hint', ro: ' \n ', es: '\u00a0' },
        }),
        singleChoice(2, {
          options: [
            { key: optionKey(1), label: { en: 'One', ro: '', es: ' ' } },
            { key: optionKey(2), label: { en: 'Two', ro: 'Doi', es: '\t' } },
          ],
        }),
      ),
    );
    const [first, second] = definition.questions;
    expect(first?.label).toEqual({ en: 'Name' });
    expect(Object.keys(first?.label ?? {})).toEqual(['en']);
    expect(first?.hint).toEqual({ en: 'Hint' });
    if (second?.type !== 'single_choice') {
      throw new Error('expected a single choice');
    }
    expect(second.options[0]?.label).toEqual({ en: 'One' });
    expect(Object.keys(second.options[0]?.label ?? {})).toEqual(['en']);
    expect(second.options[1]?.label).toEqual({ en: 'Two', ro: 'Doi' });
  });

  test('keeps the other languages when they hold text', () => {
    const definition = parseDefinition(
      rawDefinition(shortText(1, { label: full3('A', 'B', 'C') })),
    );
    expect(definition.questions[0]?.label).toEqual({ en: 'A', ro: 'B', es: 'C' });
  });

  test('still refuses a Romanian or Spanish text that holds markup or a control character', () => {
    expect(accepts(rawDefinition(shortText(1, { label: { en: 'a', ro: '<b>' } })))).toBe(false);
    expect(accepts(rawDefinition(shortText(1, { label: { en: 'a', es: 'x\u0000' } })))).toBe(false);
  });
});

function full3(en: string, ro: string, es: string): Raw {
  return { en, ro, es };
}

describe('newKey', () => {
  test('gives q and ten of a-z0-9 by default', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(newKey()).toMatch(/^q[a-z0-9]{10}$/);
    }
  });

  test('gives o and ten of a-z0-9 for an option', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(newKey('o')).toMatch(/^o[a-z0-9]{10}$/);
    }
  });

  test('gives keys the key patterns accept', () => {
    expect(QUESTION_KEY.test(newKey('q'))).toBe(true);
    expect(OPTION_KEY.test(newKey('o'))).toBe(true);
  });

  test('does not repeat itself over many draws', () => {
    const keys = new Set(Array.from({ length: 500 }, () => newKey()));
    expect(keys.size).toBe(500);
  });

  test('gives a fixed key for a fixed source of bytes', () => {
    const fixed = (length: number): Uint8Array => Uint8Array.from({ length }, (_, i) => i);
    const first = newKey('q', fixed);
    expect(first).toMatch(/^q[a-z0-9]{10}$/);
    expect(newKey('q', fixed)).toBe(first);
    expect(newKey('o', fixed)).toBe(`o${first.slice(1)}`);
  });

  test('maps a byte to the character at its place modulo 36 in a-z then 0-9', () => {
    const bytes = [0, 1, 2, 25, 26, 35, 36, 37, 71, 251];
    let at = 0;
    const source = (length: number): Uint8Array =>
      Uint8Array.from({ length }, () => {
        const byte = bytes[at % bytes.length] ?? 0;
        at += 1;
        return byte;
      });
    expect(newKey('q', source)).toBe('qabcz09ab99');
  });

  test('draws again for a byte of 252 or more rather than folding it', () => {
    let at = 0;
    const stream = [252, 253, 254, 255];
    const source = (length: number): Uint8Array =>
      Uint8Array.from({ length }, () => {
        const byte = stream[at] ?? 1;
        at += 1;
        return byte;
      });
    // Every byte that is kept is 1, which is `b`. A folded 252 to 255 would give `a`, `b`, `c` or `d`.
    expect(newKey('q', source)).toBe('qbbbbbbbbbb');
  });

  test('keeps a byte of 251 and draws 252 again', () => {
    let at = 0;
    const stream = [251, 252];
    const source = (length: number): Uint8Array =>
      Uint8Array.from({ length }, () => {
        const byte = stream[at] ?? 0;
        at += 1;
        return byte;
      });
    expect(newKey('q', source)).toBe('q9aaaaaaaaa');
  });
});

describe('textIn', () => {
  const label = { en: 'Name', ro: 'Nume' };

  test('gives the text of the locale', () => {
    expect(textIn(label, 'ro')).toBe('Nume');
    expect(textIn(label, 'en')).toBe('Name');
  });

  test('falls back to English when the locale has none', () => {
    expect(textIn(label, 'es')).toBe('Name');
    expect(textIn({ en: 'Only' }, 'ro')).toBe('Only');
  });
});

describe('missingTranslations', () => {
  test('gives nothing for a definition complete in three languages', () => {
    const t = (word: string): Raw => ({ en: word, ro: `${word} ro`, es: `${word} es` });
    const definition = parseDefinition(
      rawDefinition(
        shortText(1, { label: t('A'), hint: t('Hint') }),
        singleChoice(2, {
          label: t('B'),
          options: [
            { key: optionKey(1), label: t('One') },
            { key: optionKey(2), label: t('Two') },
          ],
        }),
        yesNo(3, { label: t('C') }),
      ),
    );
    expect(missingTranslations(definition)).toEqual([]);
  });

  test('gives nothing for a definition with no questions', () => {
    expect(missingTranslations(parseDefinition({ questions: [] }))).toEqual([]);
  });

  test('lists the label, hint and option texts, per question, in the stated order', () => {
    const definition = parseDefinition(
      rawDefinition(
        shortText(1, {
          label: { en: 'One' },
          hint: { en: 'Hint one' },
        }),
        shortText(2, { label: { en: 'Two', ro: 'Doi', es: 'Dos' } }),
        singleChoice(3, {
          label: { en: 'Three', es: 'Tres' },
          hint: { en: 'Hint three', ro: 'Ajutor trei' },
          options: [
            { key: optionKey(1), label: { en: 'A', es: 'A es' } },
            { key: optionKey(2), label: { en: 'B', ro: 'B ro' } },
            { key: optionKey(3), label: { en: 'C', ro: 'C ro', es: 'C es' } },
          ],
        }),
      ),
    );
    expect(missingTranslations(definition)).toEqual([
      { key: questionKey(1), part: 'label', locale: 'ro' },
      { key: questionKey(1), part: 'label', locale: 'es' },
      { key: questionKey(1), part: 'hint', locale: 'ro' },
      { key: questionKey(1), part: 'hint', locale: 'es' },
      { key: questionKey(3), part: 'label', locale: 'ro' },
      { key: questionKey(3), part: 'hint', locale: 'es' },
      { key: questionKey(3), part: 'option', option: optionKey(1), locale: 'ro' },
      { key: questionKey(3), part: 'option', option: optionKey(2), locale: 'es' },
    ]);
  });

  test('gives no hint entry for a question without a hint', () => {
    const definition = parseDefinition(rawDefinition(shortText(1, { label: { en: 'One' } })));
    expect(missingTranslations(definition)).toEqual([
      { key: questionKey(1), part: 'label', locale: 'ro' },
      { key: questionKey(1), part: 'label', locale: 'es' },
    ]);
  });

  test('counts a blank Romanian or Spanish text as missing', () => {
    const definition = parseDefinition(
      rawDefinition(yesNo(1, { label: { en: 'One', ro: '  ', es: 'Uno' } })),
    );
    expect(missingTranslations(definition)).toEqual([
      { key: questionKey(1), part: 'label', locale: 'ro' },
    ]);
  });

  test('gives the option key on an option entry and none on the others', () => {
    const definition = parseDefinition(
      rawDefinition(
        multipleChoice(1, {
          label: { en: 'x', ro: 'x', es: 'x' },
          options: [
            { key: optionKey(1), label: { en: 'A', ro: 'A', es: 'A' } },
            { key: optionKey(2), label: { en: 'B', ro: 'B' } },
          ],
        }),
      ),
    );
    const found = missingTranslations(definition);
    expect(found).toHaveLength(1);
    expect(found[0]).toEqual({
      key: questionKey(1),
      part: 'option',
      option: optionKey(2),
      locale: 'es',
    });
    const label = missingTranslations(
      parseDefinition(rawDefinition(yesNo(1, { label: { en: 'x' } }))),
    )[0];
    expect(label?.option).toBeUndefined();
  });
});
