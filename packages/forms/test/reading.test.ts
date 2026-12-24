import { afterEach, describe, expect, test } from 'vitest';

import type { Definition, Question, QuestionType } from '../src/definition.ts';
import { FormError } from '../src/errors.ts';
import { readAnswers } from '../src/form-data.ts';
import { formatAnswer } from '../src/format.ts';
import { clientPayload, messageFor, payloadJson } from '../src/messages.ts';
import { splitByClass } from '../src/split.ts';
import { validateAnswers, type AnswerErrorCode } from '../src/validate.ts';
import { LOCALES, translator } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import {
  at,
  dateQuestion,
  definitionOf,
  expectFormError,
  fileQuestion,
  longText,
  multipleChoice,
  numberQuestion,
  oneOfEach,
  optionKey,
  questionKey,
  rating,
  shortText,
  singleChoice,
  text,
  thrownBy,
  yesNo,
} from './support/store.ts';

function formData(entries: [string, string | Blob][]): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

describe('readAnswers (18)', () => {
  const definition = definitionOf(
    shortText(1),
    numberQuestion(2, { integer: false }),
    yesNo(3),
    multipleChoice(4),
    singleChoice(5),
    fileQuestion(6),
  );
  const [short, number, yesNoKey, multiple, single, file] = definition.questions.map(
    (question) => `q.${question.key}`,
  ) as [string, string, string, string, string, string];

  test('gives a number field as the text that was posted', () => {
    const answers = readAnswers(definition, formData([[number, '2,5']]));
    expect(answers[questionKey(2)]).toBe('2,5');
  });

  test('turns yes and no into booleans and leaves another value as posted', () => {
    expect(readAnswers(definition, formData([[yesNoKey, 'yes']]))[questionKey(3)]).toBe(true);
    expect(readAnswers(definition, formData([[yesNoKey, 'no']]))[questionKey(3)]).toBe(false);
    expect(readAnswers(definition, formData([[yesNoKey, 'maybe']]))[questionKey(3)]).toBe('maybe');
  });

  test('gives a multiple choice as the array of its values, empty strings left out', () => {
    const two = readAnswers(
      definition,
      formData([
        [multiple, optionKey(2)],
        [multiple, ''],
        [multiple, optionKey(1)],
      ]),
    );
    expect(two[questionKey(4)]).toEqual([optionKey(2), optionKey(1)]);
    const one = readAnswers(definition, formData([[multiple, optionKey(3)]]));
    expect(one[questionKey(4)]).toEqual([optionKey(3)]);
    const none = readAnswers(definition, formData([[multiple, '']]));
    expect(none[questionKey(4)]).toEqual([]);
  });

  test('gives a name posted once as its value and a name posted twice as an array', () => {
    const answers = readAnswers(
      definition,
      formData([
        [short, 'Ana'],
        [single, optionKey(1)],
        [single, optionKey(2)],
      ]),
    );
    expect(answers[questionKey(1)]).toBe('Ana');
    expect(answers[questionKey(5)]).toEqual([optionKey(1), optionKey(2)]);
  });

  test('a name posted twice for a single answer is refused by validateAnswers with wrong_type', () => {
    const answers = readAnswers(
      definition,
      formData([
        [single, optionKey(1)],
        [single, optionKey(2)],
      ]),
    );
    const result = validateAnswers(definition, answers, 'draft');
    expect(result).toEqual({ ok: false, errors: [{ key: questionKey(5), code: 'wrong_type' }] });
  });

  test('passes over names ending in .file and names without the prefix', () => {
    const upload = new File(['x'], 'upload.pdf', { type: 'application/pdf' });
    const answers = readAnswers(
      definition,
      formData([
        [`${file}.file`, upload],
        [file, '3f6c1e0a-5b0e-4d6a-8a53-0c2f6d6f7a11'],
        ['other', 'x'],
        [`x.${questionKey(1)}`, 'Ana'],
        [short, 'Bea'],
      ]),
    );
    expect(answers).toEqual({
      [questionKey(6)]: '3f6c1e0a-5b0e-4d6a-8a53-0c2f6d6f7a11',
      [questionKey(1)]: 'Bea',
    });
  });

  test('reads under another prefix when one is given', () => {
    const answers = readAnswers(
      definition,
      formData([
        [short, 'ignored'],
        [`extra.${questionKey(1)}`, 'Ana'],
      ]),
      'extra.',
    );
    expect(answers).toEqual({ [questionKey(1)]: 'Ana' });
  });

  test('gives a name the definition lacks as posted, once or as an array', () => {
    const answers = readAnswers(
      definition,
      formData([
        ['q.qunknown001', 'one'],
        ['q.qunknown002', 'a'],
        ['q.qunknown002', 'b'],
      ]),
    );
    expect(answers['qunknown001']).toBe('one');
    expect(answers['qunknown002']).toEqual(['a', 'b']);
    expect(validateAnswers(definition, answers, 'draft')).toEqual({
      ok: false,
      errors: [{ key: '', code: 'unknown_question' }],
    });
  });

  test('leaves a value that is not a string as posted', () => {
    const upload = new File(['x'], 'upload.txt');
    const answers = readAnswers(definition, formData([[short, upload]]));
    expect(answers[questionKey(1)]).toBeInstanceOf(File);
  });
});

describe('splitByClass (19)', () => {
  const definition = definitionOf(
    shortText(1),
    longText(2, { class: 'C3' }),
    numberQuestion(3),
    yesNo(4, { class: 'C3' }),
    singleChoice(5),
  );
  const answers = {
    [questionKey(5)]: optionKey(1),
    [questionKey(4)]: true,
    [questionKey(3)]: 12,
    [questionKey(2)]: 'private text',
    [questionKey(1)]: 'Ana',
  };

  test('puts each answer under the class of its question, in the order of the questions', () => {
    const { c2, c3 } = splitByClass(definition, answers);
    expect(c2).toEqual({
      [questionKey(1)]: 'Ana',
      [questionKey(3)]: 12,
      [questionKey(5)]: optionKey(1),
    });
    expect(c3).toEqual({ [questionKey(2)]: 'private text', [questionKey(4)]: true });
    expect(Object.keys(c2)).toEqual([questionKey(1), questionKey(3), questionKey(5)]);
    expect(Object.keys(c3)).toEqual([questionKey(2), questionKey(4)]);
  });

  test('every answer lands in exactly one part', () => {
    const { c2, c3 } = splitByClass(definition, answers);
    const keys = [...Object.keys(c2), ...Object.keys(c3)].sort();
    expect(keys).toEqual(Object.keys(answers).sort());
    expect(Object.keys(c2).filter((key) => key in c3)).toEqual([]);
  });

  test('leaves out the questions that have no answer and gives two empty parts for none', () => {
    expect(splitByClass(definition, {})).toEqual({ c2: {}, c3: {} });
    expect(splitByClass(definition, { [questionKey(2)]: 'x' })).toEqual({
      c2: {},
      c3: { [questionKey(2)]: 'x' },
    });
  });

  test('an answer under an unknown key throws invalid, with the key as the path', () => {
    const error = thrownBy(() => splitByClass(definition, { ...answers, qunknown001: 'x' }));
    expect(error).toBeInstanceOf(FormError);
    const formError = expectFormError(error, 'invalid');
    expect(formError.paths).toContain('qunknown001');
  });
});

describe('formatAnswer (20)', () => {
  const originalZone = process.env['TZ'];
  afterEach(() => {
    if (originalZone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = originalZone;
  });

  const colour = singleChoice(1, {
    options: [
      { key: optionKey(1), label: text('Red', { ro: 'Roșu', es: 'Rojo' }) },
      { key: optionKey(2), label: text('Blue') },
      { key: optionKey(3), label: text('Green', { ro: 'Verde' }) },
    ],
  });

  test('gives an option as its label in the locale', () => {
    expect(formatAnswer(colour, optionKey(1), 'ro')).toBe('Roșu');
    expect(formatAnswer(colour, optionKey(1), 'es')).toBe('Rojo');
    expect(formatAnswer(colour, optionKey(1), 'en')).toBe('Red');
  });

  test('gives the English label when the locale has none', () => {
    expect(formatAnswer(colour, optionKey(2), 'ro')).toBe('Blue');
    expect(formatAnswer(colour, optionKey(3), 'es')).toBe('Green');
  });

  test('joins the labels of a multiple choice in the order of the question', () => {
    const question = multipleChoice(2, {
      options: colour.options,
    });
    expect(formatAnswer(question, [optionKey(3), optionKey(1)], 'en')).toBe('Red, Green');
    expect(formatAnswer(question, [optionKey(3), optionKey(1)], 'ro')).toBe('Roșu, Verde');
  });

  test.each(['Etc/GMT+1', 'Etc/GMT-1', 'UTC'])(
    'reads the date 2027-07-15 as the 15th in every locale with the time zone %s',
    (zone) => {
      process.env['TZ'] = zone;
      for (const locale of LOCALES) {
        const written = formatAnswer(dateQuestion(3), '2027-07-15', locale);
        expect(written).toMatch(/\b15\b/);
        expect(written).toMatch(/2027/);
        expect(written).not.toMatch(/\b(14|16)\b/);
      }
    },
  );

  test('writes a date in the long form, not as the digits it was given', () => {
    for (const locale of LOCALES) {
      expect(formatAnswer(dateQuestion(3), '2027-07-15', locale)).not.toBe('2027-07-15');
    }
  });

  test('writes a rating as value of scale', () => {
    expect(formatAnswer(rating(4), 4, 'en')).toBe('4 of 5');
    expect(formatAnswer(rating(4, { scale: 10 }), 7, 'en')).toBe('7 of 10');
    const t = translator('ro');
    expect(formatAnswer(rating(4), 4, 'ro')).toBe(t('forms.rating', { value: '4', scale: '5' }));
  });

  test('writes yes and no as the words of the locale', () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      expect(formatAnswer(yesNo(5), true, locale)).toBe(t('forms.yes'));
      expect(formatAnswer(yesNo(5), false, locale)).toBe(t('forms.no'));
    }
    expect(formatAnswer(yesNo(5), true, 'ro')).not.toBe(formatAnswer(yesNo(5), true, 'en'));
  });

  test('writes a number in the way of the locale', () => {
    const question = numberQuestion(6, { integer: false });
    for (const locale of LOCALES) {
      expect(formatAnswer(question, 1234.5, locale)).toBe(
        new Intl.NumberFormat(locale).format(1234.5),
      );
    }
  });

  test('writes a text as it is and a file as the words forms.fileAttached', () => {
    expect(formatAnswer(shortText(7), 'Ana', 'ro')).toBe('Ana');
    expect(formatAnswer(longText(8), 'one\ntwo', 'es')).toBe('one\ntwo');
    for (const locale of LOCALES) {
      expect(formatAnswer(fileQuestion(9), '3f6c1e0a-5b0e-4d6a-8a53-0c2f6d6f7a11', locale)).toBe(
        translator(locale)('forms.fileAttached'),
      );
    }
  });

  test('returns plain text: markup in an answer or a label is not interpreted', () => {
    const hostile = shortText(10);
    expect(formatAnswer(hostile, '<img src=x onerror=alert(1)>', 'en')).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });
});

const CODES_BY_TYPE: Record<QuestionType, AnswerErrorCode[]> = {
  short_text: ['required', 'too_long', 'control_character', 'markup', 'wrong_type'],
  long_text: ['required', 'too_long', 'control_character', 'markup', 'wrong_type'],
  number: ['required', 'not_a_number', 'not_integer', 'out_of_range', 'wrong_type'],
  date: ['required', 'not_a_date', 'out_of_range', 'wrong_type'],
  yes_no: ['required', 'wrong_type'],
  rating: ['required', 'not_a_number', 'not_integer', 'out_of_range', 'wrong_type'],
  single_choice: ['required', 'unknown_option', 'wrong_type'],
  multiple_choice: ['required', 'unknown_option', 'wrong_type', 'too_few', 'too_many'],
  file: ['required', 'not_a_file', 'wrong_type'],
};

describe('messageFor and clientPayload (21)', () => {
  const questions = oneOfEach();

  test.each(LOCALES)(
    'gives words for every code of every type in %s, with no hole left',
    (locale) => {
      for (const question of questions) {
        for (const code of CODES_BY_TYPE[question.type]) {
          const message = messageFor(question, { key: question.key, code }, locale);
          expect(message.trim(), `${question.type} ${code}`).not.toBe('');
          expect(message, `${question.type} ${code}`).not.toMatch(/\{\w+\}/);
        }
      }
    },
  );

  test.each(['ro', 'es'] as const)('words in %s differ from the English ones', (locale) => {
    for (const question of questions) {
      for (const code of CODES_BY_TYPE[question.type]) {
        const error = { key: question.key, code };
        expect(messageFor(question, error, locale), `${question.type} ${code}`).not.toBe(
          messageFor(question, error, 'en'),
        );
      }
    }
  });

  test.each(LOCALES)('fills the holes from the limits of the question in %s', (locale) => {
    const error = (question: Question, code: AnswerErrorCode) =>
      messageFor(question, { key: question.key, code }, locale);
    expect(error(shortText(1, { maxLength: 137 }), 'too_long')).toContain('137');
    expect(error(longText(2, { maxLength: 3333 }), 'too_long')).toContain('3333');
    const between = error(numberQuestion(3, { min: 3, max: 9 }), 'out_of_range');
    expect(between).toContain('3');
    expect(between).toContain('9');
    const atLeast = error(numberQuestion(3, { min: 41 }), 'out_of_range');
    expect(atLeast).toContain('41');
    const atMost = error(numberQuestion(3, { max: 87 }), 'out_of_range');
    expect(atMost).toContain('87');
    expect(new Set([between, atLeast, atMost]).size).toBe(3);
    expect(error(rating(4, { scale: 7 }), 'out_of_range')).toContain('7');
    expect(error(multipleChoice(5, { minSelected: 2, maxSelected: 4 }), 'too_few')).toContain('2');
    expect(error(multipleChoice(5, { minSelected: 2, maxSelected: 4 }), 'too_many')).toContain('4');
    const dates = error(dateQuestion(6, { min: '2027-01-01', max: '2027-12-31' }), 'out_of_range');
    expect(dates).not.toMatch(/\{\w+\}/);
  });

  test.each(LOCALES)(
    "a date question's out_of_range message holds both bounds as %s writes dates",
    (locale) => {
      const written = (year: number, month: number, day: number) =>
        new Intl.DateTimeFormat(siteDateLocale(locale), {
          dateStyle: 'long',
          timeZone: 'UTC',
        }).format(new Date(Date.UTC(year, month - 1, day)));
      const message = (extra: { min?: string; max?: string }) =>
        messageFor(dateQuestion(6, extra), { key: questionKey(6), code: 'out_of_range' }, locale);
      const between = message({ min: '2027-01-05', max: '2027-11-23' });
      expect(between).toContain(written(2027, 1, 5));
      expect(between).toContain(written(2027, 11, 23));
      expect(between).not.toContain('2027-01-05');
      expect(between).not.toContain('2027-11-23');
      expect(message({ min: '2027-03-14' })).toContain(written(2027, 3, 14));
      expect(message({ max: '2027-09-30' })).toContain(written(2027, 9, 30));
    },
  );

  test.each(['ro', 'es'] as const)(
    'the %s words for markup put no comma before the word for "or"',
    (locale) => {
      const words = messageFor(shortText(1), { key: questionKey(1), code: 'markup' }, locale);
      expect(words).toContain('<');
      expect(words).not.toMatch(/<,/);
    },
  );

  test.each(LOCALES)(
    'clientPayload holds the mode, the definition and a message per code in %s',
    (locale) => {
      const definition: Definition = definitionOf(...questions);
      for (const mode of ['draft', 'submit'] as const) {
        const payload = clientPayload(definition, locale, mode);
        expect(payload.mode).toBe(mode);
        expect(payload.definition).toEqual(definition);
        expect(Object.keys(payload.messages).sort()).toEqual(questions.map((q) => q.key).sort());
        for (const question of questions) {
          const messages = payload.messages[question.key] ?? {};
          for (const code of CODES_BY_TYPE[question.type]) {
            expect(messages[code], `${question.type} ${code}`).toBe(
              messageFor(question, { key: question.key, code }, locale),
            );
          }
        }
      }
    },
  );

  test('clientPayload of an empty definition has no messages', () => {
    expect(clientPayload(definitionOf(), 'en', 'submit')).toEqual({
      mode: 'submit',
      definition: { questions: [] },
      messages: {},
    });
  });

  test('payloadJson contains no < and parses back to the payload', () => {
    const hostile = definitionOf(
      shortText(1, { label: text('a < b'), hint: text('</script><img src=x>') }),
      singleChoice(2),
    );
    const payload = clientPayload(hostile, 'en', 'submit');
    const json = payloadJson(payload);
    expect(json).not.toContain('<');
    expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(payload)));
    expect(at(hostile.questions, 0).label.en).toBe('a < b');
  });
});
