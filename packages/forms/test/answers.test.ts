import { describe, expect, test } from 'vitest';

import { FormError } from '../src/errors.ts';
import { addQuestion, updateQuestion } from '../src/builder.ts';
import { messageFor } from '../src/messages.ts';
import { answersSchema, validateAnswer, validateAnswers } from '../src/validate.ts';
import type { AnswerErrorCode } from '../src/validate.ts';
import type { Definition } from '../src/definition.ts';
import { LABEL_MAX } from '../src/limits.ts';
import {
  allTypes,
  dateQuestion,
  FILE_ID,
  fileQuestion,
  longText,
  multipleChoice,
  numberQuestion,
  optionKey,
  parseDefinition,
  parseQuestion,
  questionKey,
  rating,
  rawDefinition,
  shortText,
  single,
  singleChoice,
  yesNo,
} from './support/definitions.ts';
import type { Raw } from './support/definitions.ts';

// docs/slices/P1-11.md, acceptance tests 6 to 16.

type Mode = 'draft' | 'submit';
const MODES: Mode[] = ['draft', 'submit'];

/** What validateAnswers gives for one question and one raw value. */
function check(question: Raw, value: unknown, mode: Mode = 'submit') {
  const { definition, key } = single(question);
  return validateAnswers(definition, { [key]: value }, mode);
}

/** The code of the one error of a failed check, or `null` when the check passed. */
function codeOf(question: Raw, value: unknown, mode: Mode = 'submit'): string | null {
  const result = check(question, value, mode);
  if (result.ok) {
    return null;
  }
  expect(result.errors).toHaveLength(1);
  return result.errors[0]?.code ?? null;
}

/** The answer a passed check gives for the question, or `undefined` for none. */
function answerOf(question: Raw, value: unknown, mode: Mode = 'submit'): unknown {
  const result = check(question, value, mode);
  if (!result.ok) {
    throw new Error(`the check failed: ${JSON.stringify(result.errors)}`);
  }
  return result.answers[questionKey(1)];
}

describe('validateAnswers: required, draft and submit', () => {
  const required = shortText(1, { required: true });

  test('refuses a missing required answer with `required` in submit mode', () => {
    const { definition, key } = single(required);
    expect(validateAnswers(definition, {}, 'submit')).toEqual({
      ok: false,
      errors: [{ key, code: 'required' }],
    });
  });

  test.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['an empty string', ''],
    ['whitespace', ' \n\t '],
  ])('treats %s as not answered', (_name, value) => {
    expect(codeOf(required, value, 'submit')).toBe('required');
  });

  test('accepts it in draft mode and leaves the answer out', () => {
    const { definition } = single(required);
    expect(validateAnswers(definition, {}, 'draft')).toEqual({ ok: true, answers: {} });
    expect(check(required, '', 'draft')).toEqual({ ok: true, answers: {} });
  });

  test.each<[string, Raw, unknown]>([
    ['a short text', shortText(1, { required: true }), ''],
    ['a long text', longText(1, { required: true }), '   '],
    ['a single choice', singleChoice(1, { required: true }), ''],
    ['a multiple choice', multipleChoice(1, { required: true }), []],
    ['a number', numberQuestion(1, { required: true }), ' '],
    ['a date', dateQuestion(1, { required: true }), ''],
    ['a yes/no', yesNo(1, { required: true }), null],
    ['a rating', rating(1, { required: true }), ''],
    ['a file', fileQuestion(1, { required: true }), ''],
  ])('asks for a required %s only in submit mode', (_name, question, empty) => {
    expect(codeOf(question, empty, 'submit')).toBe('required');
    expect(codeOf(question, empty, 'draft')).toBeNull();
  });

  test('does not ask for an optional question in either mode', () => {
    for (const mode of MODES) {
      const { definition } = single(shortText(1));
      expect(validateAnswers(definition, {}, mode)).toEqual({ ok: true, answers: {} });
    }
  });

  test('accepts false as an answer to a required yes/no question', () => {
    expect(answerOf(yesNo(1, { required: true }), false)).toBe(false);
    expect(answerOf(yesNo(1, { required: true }), true)).toBe(true);
  });

  test('accepts 0 as an answer to a required number', () => {
    expect(answerOf(numberQuestion(1, { required: true }), 0)).toBe(0);
    expect(answerOf(numberQuestion(1, { required: true }), '0')).toBe(0);
  });

  test('still checks form and limits of an answer given in draft mode', () => {
    expect(codeOf(shortText(1, { maxLength: 3 }), 'abcd', 'draft')).toBe('too_long');
    expect(codeOf(numberQuestion(1), 'abc', 'draft')).toBe('not_a_number');
    expect(codeOf(dateQuestion(1), '2027-02-30', 'draft')).toBe('not_a_date');
    expect(codeOf(singleChoice(1), 'nope', 'draft')).toBe('unknown_option');
  });

  test('accepts a complete set in submit mode', () => {
    const definition = parseDefinition(
      rawDefinition(shortText(1, { required: true }), yesNo(2, { required: true })),
    );
    expect(
      validateAnswers(
        definition,
        { [questionKey(1)]: 'Example', [questionKey(2)]: false },
        'submit',
      ),
    ).toEqual({ ok: true, answers: { [questionKey(1)]: 'Example', [questionKey(2)]: false } });
  });
});

describe('validateAnswers: an answer of the wrong kind', () => {
  test.each(MODES)('gives wrong_type in %s mode', (mode) => {
    expect(codeOf(shortText(1), ['text'], mode)).toBe('wrong_type');
    expect(codeOf(shortText(1), 5, mode)).toBe('wrong_type');
    expect(codeOf(longText(1), ['text'], mode)).toBe('wrong_type');
    expect(codeOf(yesNo(1), 'yes', mode)).toBe('wrong_type');
    expect(codeOf(yesNo(1), 'true', mode)).toBe('wrong_type');
    expect(codeOf(singleChoice(1), 1, mode)).toBe('wrong_type');
    expect(codeOf(singleChoice(1), [optionKey(1)], mode)).toBe('wrong_type');
    expect(codeOf(multipleChoice(1), optionKey(1), mode)).toBe('wrong_type');
    expect(codeOf(multipleChoice(1), 'x', mode)).toBe('wrong_type');
    expect(codeOf(dateQuestion(1), 20270715, mode)).toBe('wrong_type');
    expect(codeOf(fileQuestion(1), 7, mode)).toBe('wrong_type');
    expect(codeOf(numberQuestion(1), true, mode)).toBe('wrong_type');
    expect(codeOf(numberQuestion(1), ['1'], mode)).toBe('wrong_type');
    expect(codeOf(rating(1), true, mode)).toBe('wrong_type');
  });

  test('gives wrong_type for an object', () => {
    expect(codeOf(shortText(1), { a: 1 })).toBe('wrong_type');
    expect(codeOf(yesNo(1), {})).toBe('wrong_type');
  });

  test('gives yes/no only for true and false', () => {
    for (const value of ['yes', 'no', 'true', 'false', 1, 0, 'on', [true]]) {
      expect(codeOf(yesNo(1), value)).toBe('wrong_type');
    }
    expect(codeOf(yesNo(1), true)).toBeNull();
    expect(codeOf(yesNo(1), false)).toBeNull();
  });
});

describe('validateAnswers: text', () => {
  test('refuses a short text one character over its maxLength with too_long', () => {
    const question = shortText(1, { maxLength: 5 });
    expect(codeOf(question, 'abcdef')).toBe('too_long');
    expect(codeOf(question, 'abcde')).toBeNull();
    expect(answerOf(question, 'abcde')).toBe('abcde');
  });

  test('refuses a long text one character over its maxLength with too_long', () => {
    const question = longText(1, { maxLength: 5 });
    expect(codeOf(question, 'abcdef')).toBe('too_long');
    expect(codeOf(question, 'abcde')).toBeNull();
  });

  test('counts after trimming', () => {
    const question = shortText(1, { maxLength: 5 });
    expect(codeOf(question, '   abcde   ')).toBeNull();
    expect(answerOf(question, '   abcde   ')).toBe('abcde');
  });

  test('counts after NFC: an e with a combining accent is one character', () => {
    const question = shortText(1, { maxLength: 4 });
    expect(codeOf(question, 'cafe\u0301')).toBeNull();
    expect(answerOf(question, 'cafe\u0301')).toBe('caf\u00e9');
    expect(codeOf(question, 'cafe\u0301s')).toBe('too_long');
  });

  test('counts code points: an emoji is one character', () => {
    const question = shortText(1, { maxLength: 3 });
    expect(codeOf(question, '\u{1f600}\u{1f600}\u{1f600}')).toBeNull();
    expect(codeOf(question, '\u{1f600}\u{1f600}\u{1f600}\u{1f600}')).toBe('too_long');
  });

  test('counts \\r\\n as one character in a long text', () => {
    const question = longText(1, { maxLength: 3 });
    expect(codeOf(question, 'a\r\nb')).toBeNull();
    expect(answerOf(question, 'a\r\nb')).toBe('a\nb');
    expect(codeOf(question, 'a\r\nbc')).toBe('too_long');
  });

  test('refuses a line break in a short text with control_character', () => {
    expect(codeOf(shortText(1), 'a\nb')).toBe('control_character');
    expect(codeOf(shortText(1), 'a\r\nb')).toBe('control_character');
    expect(codeOf(shortText(1), 'a\rb')).toBe('control_character');
  });

  test('keeps a line break in a long text as \\n', () => {
    expect(answerOf(longText(1), 'one\ntwo')).toBe('one\ntwo');
    expect(answerOf(longText(1), 'one\r\ntwo')).toBe('one\ntwo');
    expect(answerOf(longText(1), 'one\rtwo')).toBe('one\ntwo');
    expect(answerOf(longText(1), 'one\n\ntwo')).toBe('one\n\ntwo');
  });

  test.each([
    ['a tab', 'a\tb'],
    ['U+0000', 'a\u0000b'],
    ['U+007F', 'a\u007fb'],
    ['U+001B', 'a\u001bb'],
    ['U+0085', 'a\u0085b'],
  ])('refuses %s in a short and in a long text with control_character', (_name, value) => {
    expect(codeOf(shortText(1), value)).toBe('control_character');
    expect(codeOf(longText(1), value)).toBe('control_character');
  });

  test('treats whitespace alone as not answered', () => {
    for (const value of ['   ', '\n\n', ' \r\n ', '\u00a0']) {
      expect(answerOf(longText(1), value)).toBeUndefined();
      expect(codeOf(longText(1, { required: true }), value)).toBe('required');
    }
    expect(answerOf(shortText(1), '  \n  ')).toBeUndefined();
    expect(codeOf(shortText(1, { required: true }), '  \n  ')).toBe('required');
  });

  test.each(['<b>hi</b>', '<script>alert(1)</script>', '</p>', '<!--', '<?xml', 'x<a'])(
    'refuses %j with markup, in a short and in a long text',
    (value) => {
      expect(codeOf(shortText(1), value)).toBe('markup');
      expect(codeOf(longText(1), value)).toBe('markup');
      expect(codeOf(shortText(1), value, 'draft')).toBe('markup');
    },
  );

  test.each(['a < b', '3<4', '<3', 'x <- y', '<'])(
    'accepts %j, which begins no tag, and gives it back as written',
    (value) => {
      expect(answerOf(shortText(1), value)).toBe(value);
      expect(answerOf(longText(1), value)).toBe(value);
      expect(answerOf(shortText(1), `  ${value}  `)).toBe(value);
    },
  );

  test('refuses a direction control and a lone surrogate with control_character', () => {
    expect(codeOf(shortText(1), 'a\u202eb')).toBe('control_character');
    expect(codeOf(longText(1), 'a\u2067b')).toBe('control_character');
    expect(codeOf(shortText(1), 'a\ud800b')).toBe('control_character');
    expect(codeOf(longText(1), 'a\udc00')).toBe('control_character');
  });

  test('gives control_character when a text holds both a control character and markup', () => {
    expect(codeOf(shortText(1), '<b>\u0000')).toBe('control_character');
    expect(codeOf(longText(1), '<b>\u202e')).toBe('control_character');
  });

  test('gives one error for a text that is too long and holds markup', () => {
    const result = check(shortText(1, { maxLength: 3 }), '<b>long text');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(1);
    }
  });

  test('normalises the text it gives back', () => {
    expect(answerOf(shortText(1), '  Cafe\u0301  ')).toBe('Caf\u00e9');
  });
});

describe('validateAnswers: number', () => {
  const free = numberQuestion(1, { integer: false });

  test.each([
    ['abc', 'abc'],
    ['1e3', '1e3'],
    ['1.000,5', '1.000,5'],
    ['two separators', '1,2,3'],
    ['a thousands space', '1 000'],
    ['a plus sign', '+3'],
    ['a lone sign', '-'],
    ['a lone separator', ','],
    ['a text of 31 characters', '1'.repeat(31)],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['2e15 as a number', 2e15],
    ['-2e15 as a number', -2e15],
    ['2e15 as a text', '2000000000000000'],
  ])('gives not_a_number for %s', (_name, value) => {
    expect(codeOf(free, value)).toBe('not_a_number');
    expect(codeOf(numberQuestion(1), value)).toBe('not_a_number');
  });

  test('accepts the magnitude limit itself', () => {
    expect(answerOf(free, 1e15)).toBe(1e15);
    expect(answerOf(free, -1e15)).toBe(-1e15);
  });

  test('gives not_integer for 2.5 and 2,5 on an integer question', () => {
    const integer = numberQuestion(1);
    expect(codeOf(integer, '2.5')).toBe('not_integer');
    expect(codeOf(integer, '2,5')).toBe('not_integer');
    expect(codeOf(integer, 2.5)).toBe('not_integer');
    expect(codeOf(numberQuestion(1, { integer: true }), '-0,5')).toBe('not_integer');
  });

  test('gives 2.5 for 2.5 and 2,5 on a non-integer question', () => {
    expect(answerOf(free, '2.5')).toBe(2.5);
    expect(answerOf(free, '2,5')).toBe(2.5);
    expect(answerOf(free, 2.5)).toBe(2.5);
    expect(answerOf(free, '-2,5')).toBe(-2.5);
  });

  test('gives a number for an integer written as text', () => {
    const integer = numberQuestion(1);
    expect(answerOf(integer, '42')).toBe(42);
    expect(answerOf(integer, '-7')).toBe(-7);
    expect(answerOf(integer, 42)).toBe(42);
    expect(answerOf(integer, ' 12 ')).toBe(12);
    expect(typeof answerOf(integer, '42')).toBe('number');
  });

  test('gives out_of_range outside min and max', () => {
    const bounded = numberQuestion(1, { min: 1, max: 10 });
    expect(codeOf(bounded, 0)).toBe('out_of_range');
    expect(codeOf(bounded, '0')).toBe('out_of_range');
    expect(codeOf(bounded, 11)).toBe('out_of_range');
    expect(codeOf(bounded, '11')).toBe('out_of_range');
    expect(codeOf(bounded, '-5')).toBe('out_of_range');
    expect(codeOf(bounded, 1)).toBeNull();
    expect(codeOf(bounded, 10)).toBeNull();
    expect(answerOf(bounded, '10')).toBe(10);
  });

  test('checks only the bound that is set', () => {
    expect(codeOf(numberQuestion(1, { min: 5 }), 4)).toBe('out_of_range');
    expect(codeOf(numberQuestion(1, { min: 5 }), 1e6)).toBeNull();
    expect(codeOf(numberQuestion(1, { max: 5 }), 6)).toBe('out_of_range');
    expect(codeOf(numberQuestion(1, { max: 5 }), -1e6)).toBeNull();
  });

  test('checks the bounds of a non-integer question', () => {
    const bounded = numberQuestion(1, { integer: false, min: 0.5, max: 2.5 });
    expect(codeOf(bounded, '0,4')).toBe('out_of_range');
    expect(codeOf(bounded, '2.6')).toBe('out_of_range');
    expect(answerOf(bounded, '2,5')).toBe(2.5);
  });

  test('treats an empty text as not answered', () => {
    expect(answerOf(numberQuestion(1), '')).toBeUndefined();
    expect(answerOf(numberQuestion(1), '   ')).toBeUndefined();
    expect(codeOf(numberQuestion(1, { required: true }), '  ')).toBe('required');
  });
});

describe('validateAnswers: date', () => {
  const bounded = dateQuestion(1, { min: '2027-01-01', max: '2027-12-31' });

  test.each([
    '2027-02-30',
    '15/07/2027',
    '2027-7-15',
    '2027-13-01',
    '2027-02-29',
    'abc',
    '2027-07-15x',
    '20270715',
    ' 2027-07-15 ',
  ])('gives not_a_date for %j', (value) => {
    expect(codeOf(dateQuestion(1), value)).toBe('not_a_date');
  });

  test('accepts a day that exists, 29 February of a leap year included', () => {
    expect(answerOf(dateQuestion(1), '2027-07-15')).toBe('2027-07-15');
    expect(answerOf(dateQuestion(1), '2028-02-29')).toBe('2028-02-29');
    expect(answerOf(dateQuestion(1), '2027-12-31')).toBe('2027-12-31');
  });

  test('gives out_of_range before min and after max', () => {
    expect(codeOf(bounded, '2026-12-31')).toBe('out_of_range');
    expect(codeOf(bounded, '2028-01-01')).toBe('out_of_range');
    expect(codeOf(bounded, '2027-01-01')).toBeNull();
    expect(codeOf(bounded, '2027-12-31')).toBeNull();
    expect(codeOf(bounded, '2027-07-15')).toBeNull();
  });

  test('checks only the bound that is set', () => {
    expect(codeOf(dateQuestion(1, { min: '2027-01-01' }), '2026-01-01')).toBe('out_of_range');
    expect(codeOf(dateQuestion(1, { min: '2027-01-01' }), '2099-01-01')).toBeNull();
    expect(codeOf(dateQuestion(1, { max: '2027-01-01' }), '2027-01-02')).toBe('out_of_range');
    expect(codeOf(dateQuestion(1, { max: '2027-01-01' }), '1999-01-01')).toBeNull();
  });

  test('treats an empty text as not answered', () => {
    expect(answerOf(dateQuestion(1), '')).toBeUndefined();
    expect(codeOf(dateQuestion(1, { required: true }), '')).toBe('required');
  });
});

describe('validateAnswers: choices', () => {
  test('gives unknown_option for a key the question lacks', () => {
    expect(codeOf(singleChoice(1), optionKey(9))).toBe('unknown_option');
    expect(codeOf(singleChoice(1), 'free text')).toBe('unknown_option');
    expect(codeOf(multipleChoice(1), [optionKey(1), optionKey(99)])).toBe('unknown_option');
    expect(codeOf(multipleChoice(1), ['free text'])).toBe('unknown_option');
  });

  test('gives the option key of a single choice', () => {
    expect(answerOf(singleChoice(1), optionKey(2))).toBe(optionKey(2));
  });

  test('gives too_few under minSelected and too_many over maxSelected', () => {
    const bounded = multipleChoice(1, { minSelected: 2, maxSelected: 3 });
    expect(codeOf(bounded, [optionKey(1)])).toBe('too_few');
    expect(codeOf(bounded, [optionKey(1), optionKey(2)])).toBeNull();
    expect(codeOf(bounded, [optionKey(1), optionKey(2), optionKey(3)])).toBeNull();
    expect(codeOf(bounded, [optionKey(1), optionKey(2), optionKey(3), optionKey(4)])).toBe(
      'too_many',
    );
    expect(codeOf(bounded, [optionKey(1)], 'draft')).toBe('too_few');
  });

  test('does not ask for minSelected of a question not answered', () => {
    const bounded = multipleChoice(1, { minSelected: 2 });
    expect(codeOf(bounded, [])).toBeNull();
    expect(codeOf(bounded, undefined)).toBeNull();
    expect(answerOf(bounded, [])).toBeUndefined();
  });

  test('gives wrong_type for a repeated key', () => {
    expect(codeOf(multipleChoice(1), [optionKey(1), optionKey(1)])).toBe('wrong_type');
    expect(codeOf(multipleChoice(1), [optionKey(1), optionKey(2), optionKey(1)])).toBe(
      'wrong_type',
    );
  });

  test('gives the options in the order of the question', () => {
    expect(answerOf(multipleChoice(1), [optionKey(4), optionKey(1), optionKey(3)])).toEqual([
      optionKey(1),
      optionKey(3),
      optionKey(4),
    ]);
  });

  test('treats an empty selection and an empty text as not answered', () => {
    expect(answerOf(multipleChoice(1), [])).toBeUndefined();
    expect(answerOf(singleChoice(1), '')).toBeUndefined();
    expect(codeOf(multipleChoice(1, { required: true }), [])).toBe('required');
    expect(codeOf(singleChoice(1, { required: true }), '')).toBe('required');
  });
});

describe('validateAnswers: rating, yes/no, file', () => {
  const stars = rating(1);

  test('gives out_of_range for 0 and for scale + 1', () => {
    expect(codeOf(stars, 0)).toBe('out_of_range');
    expect(codeOf(stars, 6)).toBe('out_of_range');
    expect(codeOf(stars, '0')).toBe('out_of_range');
    expect(codeOf(stars, '6')).toBe('out_of_range');
    expect(codeOf(rating(1, { scale: 10 }), 11)).toBe('out_of_range');
    expect(codeOf(rating(1, { scale: 10 }), 10)).toBeNull();
    expect(codeOf(rating(1, { scale: 3 }), 4)).toBe('out_of_range');
    expect(codeOf(stars, -1)).toBe('out_of_range');
  });

  test('accepts 1 to the scale, as a number or as a text, and gives a number', () => {
    expect(answerOf(stars, 1)).toBe(1);
    expect(answerOf(stars, 5)).toBe(5);
    expect(answerOf(stars, '4')).toBe(4);
    expect(typeof answerOf(stars, '4')).toBe('number');
  });

  test('gives not_integer for 3.5 and for the text 3.5', () => {
    expect(codeOf(stars, 3.5)).toBe('not_integer');
    expect(codeOf(stars, '3.5')).toBe('not_integer');
    expect(codeOf(stars, '3,5')).toBe('not_integer');
  });

  test('gives not_a_number for a text that is no number', () => {
    expect(codeOf(stars, 'good')).toBe('not_a_number');
    expect(codeOf(stars, Number.NaN)).toBe('not_a_number');
  });

  test('treats an empty text as not answered', () => {
    expect(answerOf(stars, '')).toBeUndefined();
    expect(codeOf(rating(1, { required: true }), '')).toBe('required');
  });

  test('gives not_a_file for a value that is not a UUID', () => {
    const question = fileQuestion(1);
    for (const value of [
      'not-a-file',
      '123',
      FILE_ID.slice(1),
      `${FILE_ID}0`,
      `{${FILE_ID}}`,
      FILE_ID.replaceAll('-', ''),
      FILE_ID.replace('0b9f', 'zzzz'),
      `x${FILE_ID}x`,
    ]) {
      expect(codeOf(question, value)).toBe('not_a_file');
    }
  });

  test('gives the id of a stored file', () => {
    expect(answerOf(fileQuestion(1), FILE_ID)).toBe(FILE_ID);
  });

  test('treats an empty text as not answered', () => {
    expect(answerOf(fileQuestion(1), '')).toBeUndefined();
    expect(codeOf(fileQuestion(1, { required: true }), '')).toBe('required');
  });
});

describe('validateAnswers: the names and the shape of the input', () => {
  const definition = parseDefinition(rawDefinition(shortText(1), yesNo(2)));

  test.each(MODES)('gives one unknown_question error with the key "" in %s mode', (mode) => {
    expect(validateAnswers(definition, { [questionKey(1)]: 'x', stranger: 'y' }, mode)).toEqual({
      ok: false,
      errors: [{ key: '', code: 'unknown_question' }],
    });
  });

  test.each(MODES)('gives one error when ten such names are posted, in %s mode', (mode) => {
    const input: Record<string, unknown> = {};
    for (let i = 0; i < 10; i += 1) {
      input[`stranger${i}`] = `value ${i}`;
    }
    expect(validateAnswers(definition, input, mode)).toEqual({
      ok: false,
      errors: [{ key: '', code: 'unknown_question' }],
    });
  });

  test('puts the unknown_question error after the errors of the questions', () => {
    expect(
      validateAnswers(
        definition,
        { stranger: 1, [questionKey(2)]: 'maybe', [questionKey(1)]: ['x'], another: 2 },
        'submit',
      ),
    ).toEqual({
      ok: false,
      errors: [
        { key: questionKey(1), code: 'wrong_type' },
        { key: questionKey(2), code: 'wrong_type' },
        { key: '', code: 'unknown_question' },
      ],
    });
  });

  test('gives at most one error per question, in the order of the questions', () => {
    const many = parseDefinition(
      rawDefinition(
        shortText(1, { required: true }),
        shortText(2, { maxLength: 2 }),
        yesNo(3, { required: true }),
        longText(4),
      ),
    );
    expect(
      validateAnswers(
        many,
        { [questionKey(4)]: '<b>', [questionKey(2)]: 'abcdef\u0000' },
        'submit',
      ),
    ).toEqual({
      ok: false,
      errors: [
        { key: questionKey(1), code: 'required' },
        { key: questionKey(2), code: 'control_character' },
        { key: questionKey(3), code: 'required' },
        { key: questionKey(4), code: 'markup' },
      ],
    });
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['an array', []],
    ['an array of answers', [{ [questionKey(1)]: 'x' }]],
    ['a text', 'answers'],
    ['a number', 7],
    ['true', true],
  ])('gives wrong_type for %s in place of the input', (_name, input) => {
    for (const mode of MODES) {
      expect(validateAnswers(definition, input, mode)).toEqual({
        ok: false,
        errors: [{ key: '', code: 'wrong_type' }],
      });
    }
  });

  test('checks an empty object against a definition with no questions', () => {
    expect(validateAnswers(parseDefinition({ questions: [] }), {}, 'submit')).toEqual({
      ok: true,
      answers: {},
    });
    expect(validateAnswers(parseDefinition({ questions: [] }), { a: 1 }, 'draft')).toEqual({
      ok: false,
      errors: [{ key: '', code: 'unknown_question' }],
    });
  });
});

describe('validateAnswers: the answers it gives', () => {
  const definition = parseDefinition(
    rawDefinition(shortText(1), numberQuestion(2), multipleChoice(3), yesNo(4), dateQuestion(5)),
  );

  test('keeps the order of the questions and leaves out the unanswered ones', () => {
    const result = validateAnswers(
      definition,
      {
        [questionKey(5)]: '2027-07-15',
        [questionKey(4)]: false,
        [questionKey(3)]: [optionKey(3), optionKey(2)],
        [questionKey(2)]: '',
        [questionKey(1)]: '  Example  ',
      },
      'submit',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(Object.keys(result.answers)).toEqual([
      questionKey(1),
      questionKey(3),
      questionKey(4),
      questionKey(5),
    ]);
    expect(result.answers).toEqual({
      [questionKey(1)]: 'Example',
      [questionKey(3)]: [optionKey(2), optionKey(3)],
      [questionKey(4)]: false,
      [questionKey(5)]: '2027-07-15',
    });
  });

  test('gives nothing for a question given as undefined or null', () => {
    const result = validateAnswers(
      definition,
      { [questionKey(1)]: null, [questionKey(2)]: undefined, [questionKey(4)]: true },
      'draft',
    );
    expect(result).toEqual({ ok: true, answers: { [questionKey(4)]: true } });
  });

  test('gives numbers as numbers', () => {
    const result = validateAnswers(definition, { [questionKey(2)]: '12' }, 'submit');
    expect(result).toEqual({ ok: true, answers: { [questionKey(2)]: 12 } });
  });

  test('gives every one of the nine types back', () => {
    const all = parseDefinition(rawDefinition(...allTypes()));
    const keys = all.questions.map((question) => question.key);
    const input = {
      [keys[0] ?? '']: 'short',
      [keys[1] ?? '']: 'long\ntext',
      [keys[2] ?? '']: optionKey(2),
      [keys[3] ?? '']: [optionKey(2), optionKey(1)],
      [keys[4] ?? '']: '7',
      [keys[5] ?? '']: '2027-07-15',
      [keys[6] ?? '']: true,
      [keys[7] ?? '']: '4',
      [keys[8] ?? '']: FILE_ID,
    };
    const result = validateAnswers(all, input, 'submit');
    expect(result).toEqual({
      ok: true,
      answers: {
        [keys[0] ?? '']: 'short',
        [keys[1] ?? '']: 'long\ntext',
        [keys[2] ?? '']: optionKey(2),
        [keys[3] ?? '']: [optionKey(1), optionKey(2)],
        [keys[4] ?? '']: 7,
        [keys[5] ?? '']: '2027-07-15',
        [keys[6] ?? '']: true,
        [keys[7] ?? '']: 4,
        [keys[8] ?? '']: FILE_ID,
      },
    });
  });
});

describe('what an error carries', () => {
  const LEAK = 'LEAKVALUE';

  interface Case {
    code: AnswerErrorCode;
    question: Raw;
    value: unknown;
    mode?: Mode;
    /** Strings a message must not hold besides the value. */
    forbidden?: string[];
  }

  const cases: Case[] = [
    { code: 'too_long', question: shortText(1, { maxLength: 4 }), value: `${LEAK} is long` },
    { code: 'too_long', question: longText(1, { maxLength: 4 }), value: `${LEAK} is long` },
    { code: 'control_character', question: shortText(1), value: 'LEAK\u0000VALUE' },
    { code: 'markup', question: longText(1), value: `<b>${LEAK}</b>` },
    { code: 'not_a_number', question: numberQuestion(1), value: LEAK },
    { code: 'not_integer', question: numberQuestion(1), value: '7,123456789' },
    { code: 'out_of_range', question: numberQuestion(1, { min: 1, max: 9 }), value: '987654321' },
    { code: 'not_a_date', question: dateQuestion(1), value: LEAK },
    {
      code: 'out_of_range',
      question: dateQuestion(1, { min: '2027-01-01' }),
      value: '1999-09-09',
      forbidden: ['1999-09-09'],
    },
    { code: 'unknown_option', question: singleChoice(1), value: LEAK },
    { code: 'unknown_option', question: multipleChoice(1), value: [LEAK] },
    { code: 'not_a_file', question: fileQuestion(1), value: LEAK },
    { code: 'wrong_type', question: shortText(1), value: [LEAK] },
    { code: 'wrong_type', question: yesNo(1), value: LEAK },
    {
      code: 'too_few',
      question: multipleChoice(1, { minSelected: 3 }),
      value: [optionKey(1)],
      forbidden: [optionKey(1)],
    },
    {
      code: 'too_many',
      question: multipleChoice(1, { maxSelected: 1 }),
      value: [optionKey(4), optionKey(5)],
      forbidden: [optionKey(4), optionKey(5)],
    },
    { code: 'not_integer', question: rating(1), value: '4,987654' },
    { code: 'out_of_range', question: rating(1), value: 987654 },
  ];

  test.each(cases.map((c, i) => [`${c.code} #${i}`, c] as const))(
    'holds no refused value for %s',
    (_name, c) => {
      const { definition, question, key } = single(c.question);
      const result = validateAnswers(definition, { [key]: c.value }, c.mode ?? 'submit');
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors).toEqual([{ key, code: c.code }]);
      const error = result.errors[0];
      if (error === undefined) {
        return;
      }
      const raw = typeof c.value === 'string' ? c.value : JSON.stringify(c.value);
      const forbidden = [raw, ...(c.forbidden ?? [])];
      if (typeof c.value === 'string' && c.value.includes(LEAK)) {
        forbidden.push(LEAK);
      }
      const serialised = JSON.stringify(result.errors);
      for (const word of forbidden) {
        expect(serialised).not.toContain(word);
      }
      for (const locale of ['en', 'ro', 'es'] as const) {
        const message = messageFor(question, error, locale);
        expect(message.length).toBeGreaterThan(0);
        for (const word of forbidden) {
          expect(message).not.toContain(word);
        }
        expect(message).not.toContain(LEAK);
        if (c.forbidden !== undefined) {
          for (const word of c.forbidden) {
            expect(message).not.toContain(word);
          }
        }
      }
    },
  );

  test('holds the name of an unknown question in no error', () => {
    const { definition } = single(shortText(1));
    const result = validateAnswers(definition, { [`${LEAK}_name`]: LEAK }, 'submit');
    expect(result).toEqual({ ok: false, errors: [{ key: '', code: 'unknown_question' }] });
    expect(JSON.stringify(result)).not.toContain(LEAK);
  });

  test('holds no value in the FormError of a builder check', () => {
    const base = [parseQuestion(shortText(1))];
    const attempts: (() => unknown)[] = [
      () =>
        addQuestion([], {
          type: 'short_text',
          key: questionKey(2),
          label: { en: `<b>${LEAK}</b>` },
        }),
      () =>
        addQuestion([], {
          type: 'short_text',
          key: questionKey(2),
          label: { en: `${LEAK}${'x'.repeat(LABEL_MAX)}` },
        }),
      () =>
        addQuestion([], {
          type: 'single_choice',
          key: questionKey(2),
          label: { en: 'Pick one' },
          options: [
            { key: optionKey(1), label: { en: `<i>${LEAK}` } },
            { key: optionKey(2), label: { en: 'Fine' } },
          ],
        }),
      () => updateQuestion(base, questionKey(1), { hint: { en: `<u>${LEAK}` } }),
      () => updateQuestion(base, questionKey(1), { label: { en: 'Fine', ro: 'LEAK\u0000VALUE' } }),
      () => updateQuestion(base, questionKey(1), { label: { en: LEAK, fr: LEAK } }),
      () => updateQuestion(base, questionKey(1), { maxLength: LEAK }),
    ];
    for (const attempt of attempts) {
      let thrown: unknown;
      try {
        attempt();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(FormError);
      if (!(thrown instanceof FormError)) {
        continue;
      }
      expect(thrown.code).toBe('invalid');
      expect(thrown.message).toContain('invalid');
      expect(thrown.message).not.toContain(LEAK);
      expect(JSON.stringify(thrown.paths)).not.toContain(LEAK);
      expect(thrown.paths.length).toBeGreaterThan(0);
    }
  });

  test('names the place that failed in the paths of a builder FormError', () => {
    let thrown: unknown;
    try {
      addQuestion([], {
        type: 'short_text',
        key: questionKey(1),
        label: { en: '<b>bold</b>' },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FormError);
    if (thrown instanceof FormError) {
      expect(thrown.paths).toContain('questions.0.label.en');
      expect(thrown.message).toContain('questions.0.label.en');
    }
  });
});

describe('validateAnswer and answersSchema agree with validateAnswers', () => {
  const inputs: [string, Raw, unknown[]][] = [
    [
      'short_text',
      shortText(1, { maxLength: 5 }),
      ['', '  ', 'ok', 'abcdef', 'a\nb', '<b>', 5, ['x'], null, undefined, 'a\u0000b', true],
    ],
    ['long_text', longText(1, { maxLength: 5 }), ['a\nb', 'abcdef', 'a\tb', '<!--', ' ', 'fine']],
    [
      'number',
      numberQuestion(1, { integer: false, min: 0, max: 10 }),
      ['2,5', 'abc', '11', '-1', 5, Number.NaN, '', ' ', true, '1e3', 10, 0, '0,0'],
    ],
    [
      'date',
      dateQuestion(1, { min: '2027-01-01', max: '2027-12-31' }),
      ['2027-07-15', '2027-02-30', '2026-01-01', '2028-01-01', 'x', 5, '', null],
    ],
    ['yes_no', yesNo(1), [true, false, 'yes', null, 0, undefined, 'true']],
    ['rating', rating(1), [0, 3, 6, '3.5', '4', ' ', 'x', 2.5, undefined]],
    [
      'single_choice',
      singleChoice(1),
      [optionKey(1), optionKey(7), ['a'], 7, '', null, optionKey(3)],
    ],
    [
      'multiple_choice',
      multipleChoice(1, { minSelected: 2, maxSelected: 3 }),
      [
        [optionKey(1)],
        [optionKey(1), optionKey(2)],
        [optionKey(1), optionKey(2), optionKey(3), optionKey(4)],
        [optionKey(1), optionKey(1)],
        'x',
        [],
        [optionKey(9)],
        [optionKey(4), optionKey(2)],
        undefined,
      ],
    ],
    ['file', fileQuestion(1), [FILE_ID, 'nope', '', 3, undefined, null]],
  ];

  const required = (raw: Raw): Raw => ({ ...raw, required: true });

  for (const [name, raw, values] of inputs) {
    for (const variant of [raw, required(raw)]) {
      for (const mode of MODES) {
        const label = `${name}${variant === raw ? '' : ' (required)'} in ${mode} mode`;
        test(`validateAnswer gives the error validateAnswers gives: ${label}`, () => {
          const { definition, question, key } = single(variant);
          for (const value of values) {
            const whole = validateAnswers(definition, { [key]: value }, mode);
            const one = validateAnswer(question, value, mode);
            if (whole.ok) {
              expect(one).toBeNull();
            } else {
              expect(whole.errors).toHaveLength(1);
              expect(one).toEqual(whole.errors[0]);
            }
          }
        });

        test(`answersSchema succeeds exactly where validateAnswers does: ${label}`, () => {
          const { definition, key } = single(variant);
          const schema = answersSchema(definition, mode);
          for (const value of values) {
            const input = { [key]: value };
            const whole = validateAnswers(definition, input, mode);
            const parsed = schema.safeParse(input);
            expect(parsed.success).toBe(whole.ok);
            if (parsed.success && whole.ok) {
              expect(parsed.data).toEqual(whole.answers);
              expect(Object.keys(parsed.data)).toEqual(Object.keys(whole.answers));
            }
          }
        });
      }
    }
  }

  test('validateAnswer gives the key of the question in its error', () => {
    const question = parseQuestion(shortText(3, { required: true }));
    expect(validateAnswer(question, '', 'submit')).toEqual({
      key: questionKey(3),
      code: 'required',
    });
    expect(validateAnswer(question, 'ok', 'submit')).toBeNull();
    expect(validateAnswer(question, '', 'draft')).toBeNull();
  });

  describe('answersSchema over a whole definition', () => {
    const definition: Definition = parseDefinition(
      rawDefinition(
        shortText(1, { required: true }),
        numberQuestion(2),
        multipleChoice(3),
        yesNo(4),
      ),
    );

    const sets: [string, unknown][] = [
      ['a complete set', { [questionKey(1)]: 'x', [questionKey(2)]: '3', [questionKey(4)]: true }],
      ['an empty set', {}],
      ['a set with an unknown name', { [questionKey(1)]: 'x', other: 1 }],
      ['a set with a wrong value', { [questionKey(1)]: 'x', [questionKey(2)]: 'abc' }],
      ['a set with several errors', { [questionKey(1)]: '<b>', [questionKey(4)]: 'yes' }],
      [
        'a selection out of order',
        { [questionKey(1)]: 'x', [questionKey(3)]: [optionKey(3), optionKey(1)] },
      ],
      ['null', null],
      ['an array', []],
      ['a text', 'x'],
    ];

    for (const mode of MODES) {
      test.each(sets)(`agrees on %s in ${mode} mode`, (_name, input) => {
        const whole = validateAnswers(definition, input, mode);
        const parsed = answersSchema(definition, mode).safeParse(input);
        expect(parsed.success).toBe(whole.ok);
        if (parsed.success && whole.ok) {
          expect(parsed.data).toEqual(whole.answers);
          expect(Object.keys(parsed.data)).toEqual(Object.keys(whole.answers));
        }
      });
    }

    test('differs between the modes only on a required question', () => {
      expect(answersSchema(definition, 'draft').safeParse({}).success).toBe(true);
      expect(answersSchema(definition, 'submit').safeParse({}).success).toBe(false);
    });
  });
});
