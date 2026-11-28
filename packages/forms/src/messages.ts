/**
 * The words of a refused answer, in a language (docs/slices/P1-11.md, docs/plan/05-design.md §6), and what a
 * page hands the browser script so that it shows the same words without loading `@platform/i18n`
 * (decision 13 of the slice).
 *
 * A hole is filled from the question's settings: the largest length of a text, the bounds of a number or a
 * date, the scale of a rating, the bounds of a multiple choice. An `AnswerError` carries no value, and no
 * hole is ever filled from an answer (docs/plan/04-security-privacy.md §7, point 3).
 */
import { translate, type Locale, type MessageKey } from '@platform/i18n';

import { type Definition, type Question, type QuestionType } from './definition.ts';
import { formatDate } from './format.ts';
import { RATING_SCALE_DEFAULT, SHORT_TEXT_DEFAULT } from './limits.ts';
import { type AnswerError, type AnswerErrorCode } from './validate.ts';

/** The message of each code; `out_of_range` has variants by which bounds the question has. */
const ERROR_KEYS: Readonly<Record<AnswerErrorCode, MessageKey>> = {
  required: 'forms.error.required',
  too_long: 'forms.error.too_long',
  control_character: 'forms.error.control_character',
  markup: 'forms.error.markup',
  not_a_number: 'forms.error.not_a_number',
  not_integer: 'forms.error.not_integer',
  out_of_range: 'forms.error.out_of_range',
  not_a_date: 'forms.error.not_a_date',
  unknown_option: 'forms.error.unknown_option',
  too_few: 'forms.error.too_few',
  too_many: 'forms.error.too_many',
  not_a_file: 'forms.error.not_a_file',
  unknown_question: 'forms.error.unknown_question',
  wrong_type: 'forms.error.wrong_type',
};

/** The codes `validateAnswer` can give for a question of each type, in the order of `ANSWER_ERROR_CODES`. */
const CODES_OF_TYPE: Readonly<Record<QuestionType, readonly AnswerErrorCode[]>> = {
  short_text: ['required', 'too_long', 'control_character', 'markup', 'wrong_type'],
  long_text: ['required', 'too_long', 'control_character', 'markup', 'wrong_type'],
  single_choice: ['required', 'unknown_option', 'wrong_type'],
  multiple_choice: ['required', 'unknown_option', 'too_few', 'too_many', 'wrong_type'],
  number: ['required', 'not_a_number', 'not_integer', 'out_of_range', 'wrong_type'],
  date: ['required', 'out_of_range', 'not_a_date', 'wrong_type'],
  yes_no: ['required', 'wrong_type'],
  rating: ['required', 'not_a_number', 'not_integer', 'out_of_range', 'wrong_type'],
  file: ['required', 'not_a_file', 'wrong_type'],
};

/**
 * A setting as it stands in a message: in the locale's way of writing decimals (`2,5` in Romanian and
 * Spanish), without a thousands separator, so that a limit reads as the digits the author typed.
 */
function written(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 20 }).format(
    value,
  );
}

/** The key and the holes of an `out_of_range` message, from the bounds as they are written. */
function rangeMessage(
  min: string | undefined,
  max: string | undefined,
): { key: MessageKey; values: Record<string, string> } {
  if (min !== undefined && max !== undefined) {
    return { key: 'forms.error.out_of_range.between', values: { min, max } };
  }
  if (min !== undefined) return { key: 'forms.error.out_of_range.atLeast', values: { min } };
  if (max !== undefined) return { key: 'forms.error.out_of_range.atMost', values: { max } };
  return { key: 'forms.error.out_of_range', values: {} };
}

function outOfRange(
  question: Question,
  locale: Locale,
): { key: MessageKey; values: Record<string, string> } {
  switch (question.type) {
    case 'number':
      return rangeMessage(
        question.min === undefined ? undefined : written(question.min, locale),
        question.max === undefined ? undefined : written(question.max, locale),
      );
    case 'date':
      return rangeMessage(
        question.min === undefined ? undefined : formatDate(question.min, locale),
        question.max === undefined ? undefined : formatDate(question.max, locale),
      );
    case 'rating':
      return rangeMessage(written(1, locale), written(question.scale, locale));
    default:
      return rangeMessage(undefined, undefined);
  }
}

/**
 * The holes of a message. A code that the question's type cannot give still gets words with every hole
 * filled, from the nearest setting there is, so that no `{name}` ever reaches a reader.
 */
function holes(question: Question, code: AnswerErrorCode, locale: Locale): Record<string, string> {
  switch (code) {
    case 'too_long': {
      const max = 'maxLength' in question ? question.maxLength : SHORT_TEXT_DEFAULT;
      return { max: written(max, locale) };
    }
    case 'too_few': {
      const min = question.type === 'multiple_choice' ? (question.minSelected ?? 1) : 1;
      return { min: written(min, locale) };
    }
    case 'too_many': {
      const max =
        question.type === 'multiple_choice'
          ? (question.maxSelected ?? question.options.length)
          : question.type === 'rating'
            ? question.scale
            : RATING_SCALE_DEFAULT;
      return { max: written(max, locale) };
    }
    default:
      return {};
  }
}

export function messageFor(question: Question, error: AnswerError, locale: Locale): string {
  if (error.code === 'out_of_range') {
    const { key, values } = outOfRange(question, locale);
    return translate(locale, key, values);
  }
  return translate(locale, ERROR_KEYS[error.code], holes(question, error.code, locale));
}

/** The codes whose words hold a hole that only a question's settings fill. */
const CODES_WITH_HOLES: ReadonlySet<AnswerErrorCode> = new Set([
  'too_long',
  'too_few',
  'too_many',
  'out_of_range',
]);

/**
 * The words of an error that belongs to no question (`key: ''`), drawn above the fields (decision 29 of the
 * slice). `validateAnswers` gives two such codes, `unknown_question` (an answer to a question the definition
 * lacks) and `wrong_type` (an input that is no set of answers), and their words hold no hole. A code whose
 * words need a question's settings gets the words of `wrong_type`, so that no `{name}` reaches a reader.
 */
export function formErrorMessage(error: AnswerError, locale: Locale): string {
  const code = CODES_WITH_HOLES.has(error.code) ? 'wrong_type' : error.code;
  return translate(locale, ERROR_KEYS[code]);
}

export interface ClientPayload {
  mode: 'draft' | 'submit';
  definition: Definition;
  /** By question key, the words of every code that question can be refused with. */
  messages: Record<string, Partial<Record<AnswerErrorCode, string>>>;
}

export function clientPayload(
  definition: Definition,
  locale: Locale,
  mode: 'draft' | 'submit',
): ClientPayload {
  const messages: ClientPayload['messages'] = {};
  for (const question of definition.questions) {
    const words: Partial<Record<AnswerErrorCode, string>> = {};
    for (const code of CODES_OF_TYPE[question.type]) {
      words[code] = messageFor(question, { key: question.key, code }, locale);
    }
    messages[question.key] = words;
  }
  return { mode, definition, messages };
}

/**
 * The payload as JSON, with every `<` written as the escape `\u003c`, which `JSON.parse` reads back as `<`.
 * `FormFields.astro` puts it in the attribute `data-form-payload`, which Astro escapes as it escapes every
 * value, so the attribute needs no such escape; it is kept so that the text holds no `<` wherever it is
 * later put.
 */
export function payloadJson(payload: ClientPayload): string {
  return JSON.stringify(payload).replace(/</g, '\\u003c');
}
